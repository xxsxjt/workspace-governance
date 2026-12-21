import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { loadRuleset } from "../lib/redaction-ruleset.mjs";
import {
  DEFAULT_READ_LEVEL,
  normalizeSessionReadRequest,
  scanSessionReadResponseForRejectedContent,
  SessionReadContractError,
  validateSessionReadRequest,
} from "../lib/memory-session-read-contract.mjs";

const schemaRoot = new URL("../schemas/", import.meta.url);
const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const [toolCatalogSchema, fingerprintSchema, memorySchema] = await Promise.all([
  readJson(new URL("tool-catalog.schema.json", schemaRoot)),
  readJson(new URL("fingerprint-query-contract.schema.json", schemaRoot)),
  readJson(new URL("memory-session-read-contract.schema.json", schemaRoot)),
]);
const validateToolCatalog = ajv.compile(toolCatalogSchema);
const validateFingerprint = ajv.compile(fingerprintSchema);
const validateMemory = ajv.compile(memorySchema);

function chunks(parts) {
  return parts.join("");
}

function toolCatalogFixture() {
  return {
    $schema: "./tool-catalog.schema.json",
    schema_version: "1.0.0",
    description: "Synthetic catalog mirroring the real xxsx-cluster-kit structure.",
    placement: {
      description: "Discoverable by default; tags control residency; permissions never locked.",
      discoverableByDefault: true,
      permissionLocked: false,
      tags: {
        core: { description: "Primary orchestrator tooling.", residentByDefault: true, mountOnDemand: true, defaultBots: ["zero"] },
        shared: { description: "Shared cluster utilities.", residentByDefault: false, mountOnDemand: true, defaultBots: [] },
        domain: { description: "Specialist domain tooling.", residentByDefault: false, mountOnDemand: true, defaultBots: [] },
        "opt-in": { description: "Explicit opt-in only.", residentByDefault: false, mountOnDemand: true, defaultBots: [] },
      },
    },
    tools: [
      {
        name: "muse-mcp",
        description: "Synthetic declarative tool entry with args and deprecated path.",
        enabled: true,
        transport: "stdio",
        mode: "rw",
        sideEffects: ["account_writes", "generation"],
        entry: "runtime:workspace/muse-mcp/server.mjs",
        deprecatedPaths: ["runtime:legacy/muse-mcp/server.mjs"],
        requiresExternal: ["--config", "--vault-runtime"],
        args: [
          { flag: "--config", value: "${configDir}/muse.json", required: true, description: "External config." },
          { flag: "--vault-runtime", value: "${vaultRuntime}", required: true, description: "Local runtime." },
        ],
        tags: ["core", "shared"],
        discoverable: true,
        residency: "tagged",
        notes: "Synthetic notes.",
      },
      {
        name: "pi-memory-mcp",
        description: "Synthetic read-only memory tool with disabled write switch.",
        enabled: true,
        transport: "stdio",
        mode: "ro",
        sideEffects: [],
        entry: "runtime:workspace/pi-memory-mcp/server.mjs",
        requiresExternal: ["--memory-dir"],
        args: [{ flag: "--memory-dir", value: "${piMemoryDir}", required: true }],
        writeSwitch: {
          flag: "--allow-write",
          defaultEnabled: false,
          defaultState: "readonly",
          tool: "memory_save",
          description: "Write switch disabled by default.",
        },
        tags: ["core", "shared"],
        discoverable: true,
        residency: "tagged",
      },
      {
        name: "vault-mcp",
        description: "Synthetic delegated installer entry with config override forbidden.",
        enabled: false,
        transport: "stdio",
        mode: "ro",
        entry: null,
        delegateInstaller: "runtime:workspace/vault-kit/installer/setup.mjs",
        constraint: "CONFIG_OVERRIDE_FORBIDDEN",
        tags: ["shared", "domain", "opt-in"],
        discoverable: true,
        residency: "disabled",
      },
    ],
  };
}

test("tool-catalog schema compiles as Draft 2020-12 and accepts canonical and legacy-aliased catalogs", () => {
  assert.equal(toolCatalogSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  const fixture = toolCatalogFixture();
  assert.equal(validateToolCatalog(fixture), true, JSON.stringify(validateToolCatalog.errors));
  const legacyFixture = toolCatalogFixture();
  delete legacyFixture.schema_version;
  legacyFixture.schemaVersion = 1;
  assert.equal(validateToolCatalog(legacyFixture), true, JSON.stringify(validateToolCatalog.errors));
});

test("tool-catalog schema preserves backward-compatible constraints and rejects violations", () => {
  const invalidCases = [];
  const add = (label, mutate) => {
    const fixture = toolCatalogFixture();
    mutate(fixture);
    invalidCases.push([label, fixture]);
  };
  add("canonical schema_version must be 1.0.0", (catalog) => {
    catalog.schema_version = "2.0.0";
  });
  add("legacy schemaVersion alias must stay 1", (catalog) => {
    delete catalog.schema_version;
    catalog.schemaVersion = 2;
  });
  add("canonical and legacy version fields are mutually exclusive", (catalog) => {
    catalog.schemaVersion = 1;
  });
  add("version field is required", (catalog) => {
    delete catalog.schema_version;
  });
  add("placement required", (catalog) => {
    delete catalog.placement;
  });
  add("discoverableByDefault must stay true", (catalog) => {
    catalog.placement.discoverableByDefault = false;
  });
  add("permissionLocked must stay false", (catalog) => {
    catalog.placement.permissionLocked = true;
  });
  add("missing placement tag", (catalog) => {
    delete catalog.placement.tags.core;
  });
  add("delegateInstaller requires constraint", (catalog) => {
    delete catalog.tools[2].constraint;
  });
  add("delegateInstaller must stay disabled", (catalog) => {
    catalog.tools[2].enabled = true;
  });
  add("delegateInstaller entry must be null", (catalog) => {
    catalog.tools[2].entry = "runtime:should-not-launch";
  });
  add("delegateInstaller forbids args", (catalog) => {
    catalog.tools[2].args = [{ flag: "--config", value: "runtime:x" }];
  });
  add("delegateInstaller forbids deprecatedPaths", (catalog) => {
    catalog.tools[2].deprecatedPaths = ["runtime:old"];
  });
  add("writeSwitch defaultEnabled must stay false", (catalog) => {
    catalog.tools[1].writeSwitch.defaultEnabled = true;
  });
  add("writeSwitch defaultState must stay readonly", (catalog) => {
    catalog.tools[1].writeSwitch.defaultState = "rw";
  });
  add("unknown root property rejected", (catalog) => {
    catalog.unexpected_root_field = "x";
  });
  add("tool name pattern enforced", (catalog) => {
    catalog.tools[0].name = "BadName";
  });
  add("tools array must not be empty", (catalog) => {
    catalog.tools = [];
  });
  for (const [label, fixture] of invalidCases) {
    assert.equal(validateToolCatalog(fixture), false, label);
  }
});

function fingerprintRequestOpaque() {
  return {
    contract_type: "fingerprint_query_request",
    contract_version: "fingerprint-query-v1",
    schema_version: "1.0.0",
    request_id: "fpreq:test-001",
    category: "credential",
    subject: { kind: "opaque_ref", opaque_ref: "fp:test-ref-001" },
    requested_at_utc: "2026-12-20T00:00:00Z",
    authorization_ref: "authorization:test-auth-001",
    max_results: 10,
  };
}

function fingerprintHmacDigest() {
  return chunks(["dGVz", "dC1k", "aWdl", "c3Qt", "c2Vj", "cmV0", "LTAw", "MDEw"]);
}

function fingerprintRequestHmac() {
  return {
    ...fingerprintRequestOpaque(),
    request_id: "fpreq:test-002",
    subject: {
      kind: "local_hmac",
      algorithm: "HMAC-SHA-256",
      key_handle_ref: "localkey:test-handle-001",
      hmac_digest: fingerprintHmacDigest(),
    },
  };
}

function fingerprintResponse() {
  return {
    contract_type: "fingerprint_query_response",
    contract_version: "fingerprint-query-v1",
    schema_version: "1.0.0",
    request_id: "fpreq:test-001",
    responded_at_utc: "2026-12-20T00:00:01Z",
    status: "completed",
    hit: true,
    category: "credential",
    matches: [
      {
        hit: true,
        category: "credential",
        location: { location_ref: "loc:test-ref-001", line: 3, column: 5 },
        count: 1,
      },
    ],
    match_count: 1,
    result_privacy: "minimal_no_plaintext",
    audit_ref: "audit:test-audit-001",
  };
}

function fingerprintError() {
  return {
    contract_type: "fingerprint_query_error",
    contract_version: "fingerprint-query-v1",
    schema_version: "1.0.0",
    request_id: "fpreq:test-001",
    error_class: "unsafe_response",
    error_code: "WSG_E_FP_UNSAFE_RESPONSE",
    message_code: "unsafe_response_blocked",
    fail_closed: true,
    occurred_at_utc: "2026-12-20T00:00:01Z",
    audit_ref: "audit:test-audit-001",
  };
}

function fingerprintAudit() {
  return {
    contract_type: "fingerprint_query_audit",
    contract_version: "fingerprint-query-v1",
    schema_version: "1.0.0",
    audit_id: "audit:test-audit-001",
    request_id: "fpreq:test-001",
    category: "credential",
    decision: "completed",
    hit: true,
    match_count: 1,
    actor_ref: "actor:tester-001",
    timestamp_utc: "2026-12-20T00:00:01Z",
  };
}

test("fingerprint query contract accepts minimal opaque/HMAC requests, hit metadata, errors, and audit records", () => {
  assert.equal(fingerprintSchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  for (const record of [
    fingerprintRequestOpaque(),
    fingerprintRequestHmac(),
    fingerprintResponse(),
    fingerprintError(),
    fingerprintAudit(),
  ]) {
    assert.equal(validateFingerprint(record), true, JSON.stringify(validateFingerprint.errors));
  }
  const rejected = {
    ...fingerprintResponse(),
    status: "rejected",
    hit: false,
    matches: [],
    match_count: 0,
    error_class: "query_denied",
  };
  assert.equal(validateFingerprint(rejected), true, JSON.stringify(validateFingerprint.errors));
});

test("fingerprint query contract rejects plaintext, raw hash, snippet, and database fields", () => {
  const invalidResponses = [
    { ...fingerprintResponse(), plaintext: "synthetic-value" },
    { ...fingerprintResponse(), raw_hash: "synthetic-raw-hash" },
    { ...fingerprintResponse(), snippet: "synthetic-match-context" },
    { ...fingerprintResponse(), fingerprint_database: ["entry-one", "entry-two"] },
    { ...fingerprintResponse(), hmac_digest: fingerprintHmacDigest() },
    {
      ...fingerprintResponse(),
      matches: [
        {
          hit: true,
          category: "credential",
          location: { location_ref: "loc:test-ref-001", snippet: "synthetic-match-context" },
        },
      ],
    },
    { ...fingerprintResponse(), result_privacy: "full_plaintext" },
    { ...fingerprintError(), fail_closed: false },
    { ...fingerprintError(), plaintext: "synthetic-value" },
  ];
  for (const record of invalidResponses) {
    assert.equal(validateFingerprint(record), false);
  }
  const invalidRequests = [
    { ...fingerprintRequestOpaque(), plaintext: "synthetic-value" },
    {
      ...fingerprintRequestOpaque(),
      subject: { kind: "opaque_ref", opaque_ref: "raw:test-ref-001" },
    },
    {
      ...fingerprintRequestHmac(),
      subject: {
        ...fingerprintRequestHmac().subject,
        hmac_digest: "short-digest",
      },
    },
    {
      ...fingerprintRequestHmac(),
      subject: {
        ...fingerprintRequestHmac().subject,
        key_value: "synthetic-key-value",
      },
    },
  ];
  for (const record of invalidRequests) {
    assert.equal(validateFingerprint(record), false);
  }
  const rejectedAudit = { ...fingerprintAudit(), decision: "rejected" };
  assert.equal(validateFingerprint(rejectedAudit), false);
});

function memoryRequestBase() {
  return {
    contract_type: "session_read_request",
    contract_version: "memory-session-read-v1",
    schema_version: "1.0.0",
    request_id: "mreq:test-001",
    tier: "domain",
    domain_ref: "domain:tester",
    query: { kind: "recent", limit: 5 },
    requested_at_utc: "2026-12-20T00:00:00Z",
  };
}

function memoryAuthorization(overrides = {}) {
  return {
    authorization_ref: "authorization:test-auth-001",
    purpose_code: "task_repair",
    approved_by_ref: "actor:tester-001",
    expires_at_utc: "2099-01-01T00:00:00Z",
    ...overrides,
  };
}

function memoryRequestWithLevel(level) {
  return {
    ...memoryRequestBase(),
    request_id: "mreq:test-002",
    read_level: level,
    authorization: memoryAuthorization(),
  };
}

function memoryResponseRedacted() {
  return {
    contract_type: "session_read_response",
    contract_version: "memory-session-read-v1",
    schema_version: "1.0.0",
    request_id: "mreq:test-001",
    tier: "domain",
    applied_read_level: "redacted",
    default_applied: true,
    redaction_status: "redacted",
    items: [
      {
        entry_ref: "mem:entry-001",
        tier: "domain",
        source_kind: "memory_store",
        content_kind: "redacted",
        redaction_status: "redacted",
        content: "redacted summary text",
        truncated: false,
      },
    ],
    total_count: 1,
    returned_count: 1,
    generated_at_utc: "2026-12-20T00:00:01Z",
    audit_ref: "audit:test-audit-001",
  };
}

function memoryResponseAuthorized() {
  return {
    ...memoryResponseRedacted(),
    request_id: "mreq:test-002",
    applied_read_level: "full",
    default_applied: false,
    redaction_status: "authorized_projection",
    items: [
      {
        entry_ref: "mem:entry-001",
        tier: "domain",
        source_kind: "memory_store",
        content_kind: "authorized_full",
        redaction_status: "authorized_projection",
        content: "authorized projection text",
        truncated: false,
      },
    ],
  };
}

test("memory/session_read schema compiles and validates tiered requests and responses", () => {
  assert.equal(memorySchema.$schema, "https://json-schema.org/draft/2020-12/schema");
  for (const record of [
    memoryRequestBase(),
    memoryRequestWithLevel("redacted"),
    memoryRequestWithLevel("summary"),
    memoryRequestWithLevel("full"),
    memoryResponseRedacted(),
    memoryResponseAuthorized(),
  ]) {
    assert.equal(validateMemory(record), true, JSON.stringify(validateMemory.errors));
  }
  const invalidRequests = [
    { ...memoryRequestBase(), tier: "public" },
    { ...memoryRequestBase(), read_level: "admin" },
    { ...memoryRequestBase(), raw_credential: "synthetic-value" },
    { ...memoryRequestBase(), plaintext: "synthetic-value" },
    {
      ...memoryRequestBase(),
      read_level: "summary",
    },
    {
      ...memoryRequestBase(),
      read_level: "full",
      authorization: { ...memoryAuthorization(), purpose_code: "unapproved_reason" },
    },
  ];
  for (const record of invalidRequests) {
    assert.equal(validateMemory(record), false);
  }
  const invalidResponses = [
    { ...memoryResponseRedacted(), raw_pii: "synthetic-value" },
    { ...memoryResponseRedacted(), raw_credential: "synthetic-value" },
    { ...memoryResponseRedacted(), plaintext: "synthetic-value" },
    {
      ...memoryResponseRedacted(),
      items: [{ ...memoryResponseRedacted().items[0], content_kind: "authorized_full" }],
    },
    { ...memoryResponseAuthorized(), default_applied: true },
    { ...memoryResponseAuthorized(), redaction_status: "redacted" },
    { ...memoryResponseRedacted(), redaction_status: undefined },
  ];
  for (const record of invalidResponses) {
    assert.equal(validateMemory(record), false);
  }
});

test("zero-dependency session_read normalizer defaults to redacted and rejects illegal escalation", () => {
  assert.equal(DEFAULT_READ_LEVEL, "redacted");
  const base = memoryRequestBase();
  const defaultResult = validateSessionReadRequest(base);
  assert.equal(defaultResult.valid, true);
  assert.equal(defaultResult.default_applied, true);
  assert.equal(defaultResult.normalized.read_level, "redacted");
  assert.equal(validateMemory(defaultResult.normalized), true, JSON.stringify(validateMemory.errors));
  const normalizedDefault = normalizeSessionReadRequest(base);
  assert.equal(normalizedDefault.normalized.read_level, "redacted");
  assert.equal(normalizedDefault.default_applied, true);
  assert.equal(Object.hasOwn(base, "read_level"), false);

  const explicitRedacted = { ...base, read_level: "redacted" };
  const explicitResult = normalizeSessionReadRequest(explicitRedacted);
  assert.equal(explicitResult.default_applied, false);
  assert.equal(explicitResult.normalized.read_level, "redacted");

  const escalationWithoutAuth = { ...base, request_id: "mreq:test-002", read_level: "summary" };
  const rejected = validateSessionReadRequest(escalationWithoutAuth);
  assert.equal(rejected.valid, false);
  assert.ok(rejected.errors.some((error) => error.code === "non_redacted_requires_authorization"));
  assert.equal(validateMemory(escalationWithoutAuth), false);
  assert.throws(
    () => normalizeSessionReadRequest(escalationWithoutAuth),
    (error) => error instanceof SessionReadContractError && error.code === "non_redacted_requires_authorization",
  );

  const authorized = normalizeSessionReadRequest(memoryRequestWithLevel("summary"), {
    nowMs: Date.parse("2026-12-20T00:00:00Z"),
  });
  assert.equal(authorized.default_applied, false);
  assert.equal(authorized.normalized.read_level, "summary");

  const expired = {
    ...memoryRequestWithLevel("summary"),
    authorization: memoryAuthorization({ expires_at_utc: "2000-01-01T00:00:00Z" }),
  };
  const expiredResult = validateSessionReadRequest(expired, { nowMs: Date.parse("2026-12-20T00:00:00Z") });
  assert.equal(expiredResult.valid, false);
  assert.ok(expiredResult.errors.some((error) => error.code === "authorization_expired"));
  assert.throws(
    () => normalizeSessionReadRequest(expired, { nowMs: Date.parse("2026-12-20T00:00:00Z") }),
    (error) => error instanceof SessionReadContractError && error.code === "authorization_expired",
  );
});

test("session_read response content scanner flags credentials/PII without echoing content", () => {
  const compiled = loadRuleset(new URL("../rules/redaction-ruleset.v1.json", import.meta.url));
  const syntheticAws = chunks(["AKIA", "ABCDEFGHIJKLMNOP"]);
  const response = memoryResponseRedacted();
  response.items[0].content = "leaked note " + syntheticAws + " end";
  const findings = scanSessionReadResponseForRejectedContent(response, compiled);
  assert.ok(findings.length >= 1);
  assert.ok(findings.some((finding) => finding.rule_id === "cred.aws_access_key"));
  assert.equal(findings[0].entry_ref, "mem:entry-001");
  assert.equal(JSON.stringify(findings).includes(syntheticAws), false);

  const placeholderOnly = memoryResponseRedacted();
  placeholderOnly.items[0].content = "host " + chunks(["service", ".internal"]);
  assert.deepEqual(scanSessionReadResponseForRejectedContent(placeholderOnly, compiled), []);
});
