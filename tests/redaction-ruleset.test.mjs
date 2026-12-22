import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import {
  compileRuleset,
  findDeprecatedPlaceholders,
  isAllowlisted,
  isCanonicalPlaceholderToken,
  loadAllowlist,
  loadRuleset,
  RedactionContractError,
  scanText,
  shannonEntropy,
  validateAllowlist,
  validateRuleset,
} from "../lib/redaction-ruleset.mjs";

const schemaRoot = new URL("../schemas/", import.meta.url);
const rulesUrl = new URL("../rules/redaction-ruleset.v1.json", import.meta.url);
const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));

const schema = await readJson(new URL("redaction-ruleset.schema.json", schemaRoot));
const ruleset = await readJson(rulesUrl);
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateRulesetSchema = ajv.compile(schema);
const compiled = compileRuleset(ruleset);

function syntheticChunks(parts) {
  return parts.join("");
}

function syntheticSecrets() {
  return {
    aws: syntheticChunks(["AKIA", "ABCDEFGHIJKLMNOP"]),
    jwt: syntheticChunks([
      "eyJ",
      "hbGciOiJIUzI1NiJ9",
      ".",
      "eyJzdWIiOiJz",
      "eW50aGV0aWMtbGFiZWwifQ",
      ".",
      "c3ludGhldGljLXNpZ25hdHVyZQ",
    ]),
    openai: syntheticChunks(["sk-", "synthetic", "KeyAbCdEf12345678"]),
    github: syntheticChunks(["ghp_", "A1b2C3d4E5f6G7h8I9j0K1l2"]),
    passwordSample: syntheticChunks(["pass", "word", "=", "SyntheticValue123"]),
    pem: syntheticChunks(["-----BEGIN ", "PRIVATE KEY", "-----"]),
    authHeader: syntheticChunks(["Authorization", ": ", "Bearer ", "AbCdEfGh12345678"]),
    cookieHeader: syntheticChunks(["Cookie", ": ", "sessionid", "=Synthetic123"]),
    cnIdCard: syntheticChunks(["999999", "20000101", "001", "X"]),
    studentLabeled: syntheticChunks(["学号", "：", "20261234"]),
    studentCardLabeled: syntheticChunks(["学生证号", "：", "S20261234"]),
    studentBare: syntheticChunks(["2026", "123456"]),
    freeform: syntheticChunks([
      "Q7mZ2vK9",
      "pX4rT8wY",
      "3nB6cF1hJ5",
      "dL0sG2aE7u",
      "V9kM4qR8tZ",
      "xW3yN6bC",
    ]),
    privateDomain: syntheticChunks(["service", ".internal"]),
    internalIp: syntheticChunks(["10", ".", "20", ".", "30", ".", "40"]),
    localPath: syntheticChunks(["D:", "/Users", "/synthetic", "/notes.txt"]),
    codename: syntheticChunks(["内部代号", ": ", "Orion"]),
  };
}

test("Draft 2020-12 redaction ruleset schema compiles and validates the single authoritative rules file", () => {
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(ruleset.schema_version, "1.0.0");
  assert.equal(typeof ruleset.ruleset_version, "string");
  assert.equal(ruleset.placeholder_syntax.template, "__RKT_<DOM|IP|PATH|CODE>_<12HEX>__");
  assert.deepEqual(ruleset.placeholder_syntax.kind_tags, {
    private_domain: "DOM",
    internal_ip: "IP",
    local_path: "PATH",
    codename: "CODE",
  });
  assert.equal(ruleset.placeholder_syntax.token_pattern, "__RKT_(?:DOM|IP|PATH|CODE)_[0-9A-F]{12}__");
  assert.equal(ruleset.placeholder_syntax.legacy_template, "[[WSG:{category}:{token}]]");
  assert.equal(isCanonicalPlaceholderToken("__RKT_PATH_0123456789AB__"), true);
  assert.equal(isCanonicalPlaceholderToken("__RKT_DOM_0123456789AB__"), true);
  assert.equal(isCanonicalPlaceholderToken("__RKT_IP_0123456789AB__"), true);
  assert.equal(isCanonicalPlaceholderToken("__RKT_CODE_0123456789AB__"), true);
  assert.equal(isCanonicalPlaceholderToken("__RKT_PATH_0123456789ab__"), false);
  assert.equal(isCanonicalPlaceholderToken("__RKT_PATH_0123456789A__"), false);
  assert.equal(isCanonicalPlaceholderToken(["[[WSG:", "local_path", ":", "abcd1234", "]]"].join("")), false);
  assert.equal(validateRulesetSchema(ruleset), true, JSON.stringify(validateRulesetSchema.errors));
  assert.deepEqual(validateRuleset(ruleset), []);
  assert.equal(compiled.schema_version, ruleset.schema_version);
  assert.equal(compiled.ruleset_version, ruleset.ruleset_version);
  const ruleIds = ruleset.rules.map((rule) => rule.id);
  assert.equal(new Set(ruleIds).size, ruleIds.length);
  for (const expected of [
    "cred.aws_access_key",
    "cred.jwt",
    "cred.openai_key",
    "cred.github_token",
    "cred.high_entropy_freeform",
    "pii.cn_id_card",
    "pii.student_card_labeled",
    "pii.student_id_bare",
    "placeholder.private_domain",
    "placeholder.internal_ip",
    "placeholder.local_path",
    "placeholder.internal_codename",
  ]) {
    assert.ok(ruleIds.includes(expected), expected);
  }
});

test("redaction ruleset schema rejects invalid action/category pairing, templates, and matchers", () => {
  const badAction = structuredClone(ruleset);
  badAction.rules[0].action = "redact";
  assert.equal(validateRulesetSchema(badAction), false);

  const badPairing = structuredClone(ruleset);
  badPairing.rules[0].category = "private_domain";
  assert.equal(validateRulesetSchema(badPairing), false);
  assert.ok(validateRuleset(badPairing).some((error) => error.code === "reject_rule_requires_sensitive_category"));

  const templateMessage = structuredClone(ruleset);
  templateMessage.rules[0].message = "leaked ${secret}";
  assert.equal(validateRulesetSchema(templateMessage), false);
  assert.ok(validateRuleset(templateMessage).some((error) => error.code === "invalid_message"));

  const badMatcher = structuredClone(ruleset);
  badMatcher.rules[0].matcher = { type: "unknown_detector" };
  assert.equal(validateRulesetSchema(badMatcher), false);
  assert.ok(validateRuleset(badMatcher).some((error) => error.code === "unsupported_matcher_type"));

  const duplicateId = structuredClone(ruleset);
  duplicateId.rules[1].id = duplicateId.rules[0].id;
  assert.ok(validateRuleset(duplicateId).some((error) => error.code === "duplicate_rule_id"));

  const zeroLength = structuredClone(ruleset);
  zeroLength.rules[0].matcher = { type: "regex", pattern: "a*" };
  assert.ok(validateRuleset(zeroLength).some((error) => error.code === "zero_length_pattern"));

  const badRegex = structuredClone(ruleset);
  badRegex.rules[0].matcher = { type: "regex", pattern: "(" };
  assert.ok(validateRuleset(badRegex).some((error) => error.code === "uncompilable_pattern"));

  const legacyTemplate = structuredClone(ruleset);
  legacyTemplate.placeholder_syntax.template = "[[WSG:{category}:{token}]]";
  assert.equal(validateRulesetSchema(legacyTemplate), false);
  assert.ok(validateRuleset(legacyTemplate).some((error) => error.code === "invalid_placeholder_template"));

  const badKindTag = structuredClone(ruleset);
  badKindTag.placeholder_syntax.kind_tags.local_path = "P";
  assert.equal(validateRulesetSchema(badKindTag), false);
  assert.ok(validateRuleset(badKindTag).some((error) => error.code === "invalid_placeholder_kind_tag"));
});

test("legacy [[WSG:...]] placeholder tokens are detected only for migration warnings without echo", () => {
  const legacy = ["[[WSG:", "local_path", ":", "abcd1234", "]]"].join("");
  const text = "first line\n" + legacy + " tail\n" + legacy;
  const hits = findDeprecatedPlaceholders(text);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0], { line: 2, column: 1 });
  assert.deepEqual(hits[1], { line: 3, column: 1 });
  assert.equal(JSON.stringify(hits).includes("abcd1234"), false);
  assert.deepEqual(findDeprecatedPlaceholders("canonical __RKT_PATH_0123456789AB__"), []);
});

test("rule loader fails closed with safe error codes for missing and corrupt files", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "wsg-ruleset-test-"));
  try {
    assert.throws(
      () => loadRuleset(path.join(tempDir, "missing.json")),
      (error) => error instanceof RedactionContractError && error.code === "rules_file_unreadable",
    );
    const corruptJson = path.join(tempDir, "corrupt.json");
    writeFileSync(corruptJson, "{ not-json", "utf8");
    assert.throws(
      () => loadRuleset(corruptJson),
      (error) => error instanceof RedactionContractError && error.code === "rules_file_invalid_json",
    );
    const badContract = path.join(tempDir, "bad-contract.json");
    writeFileSync(badContract, JSON.stringify({ schema_version: "1.0.0", rules: [] }), "utf8");
    assert.throws(
      () => loadRuleset(badContract),
      (error) => error instanceof RedactionContractError && error.code === "ruleset_invalid_contract",
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("reject rules detect synthetic credentials and high-sensitivity PII without echoing matches", () => {
  const samples = syntheticSecrets();
  const expectations = [
    ["aws", "cred.aws_access_key"],
    ["jwt", "cred.jwt"],
    ["openai", "cred.openai_key"],
    ["github", "cred.github_token"],
    ["passwordSample", "cred.password_assignment"],
    ["pem", "cred.private_key_pem"],
    ["authHeader", "cred.authorization_header"],
    ["cookieHeader", "cred.cookie_header"],
    ["cnIdCard", "pii.cn_id_card"],
    ["studentLabeled", "pii.student_id_labeled"],
    ["studentCardLabeled", "pii.student_card_labeled"],
    ["studentBare", "pii.student_id_bare"],
    ["freeform", "cred.high_entropy_freeform"],
  ];
  assert.ok(shannonEntropy(samples.freeform) >= 4.2);
  for (const [key, expectedRuleId] of expectations) {
    const payload = "line-one\n" + samples[key] + "\nline-three";
    const findings = scanText(payload, compiled);
    const matched = findings.find((finding) => finding.rule_id === expectedRuleId);
    assert.ok(matched, "expected " + expectedRuleId + " for " + key);
    assert.equal(matched.action, "reject");
    assert.ok(["credential", "pii"].includes(matched.category));
    assert.equal(matched.line, 2);
    assert.ok(matched.column >= 1);
    const serialized = JSON.stringify(findings);
    assert.equal(serialized.includes(samples[key]), false, "finding output must not include matched text");
  }
});

test("placeholder rules classify non-credential configuration values without blocking action", () => {
  const samples = syntheticSecrets();
  const expectations = [
    ["privateDomain", "placeholder.private_domain"],
    ["internalIp", "placeholder.internal_ip"],
    ["localPath", "placeholder.local_path"],
    ["codename", "placeholder.internal_codename"],
  ];
  for (const [key, expectedRuleId] of expectations) {
    const findings = scanText("prefix " + samples[key] + " suffix", compiled);
    const matched = findings.find((finding) => finding.rule_id === expectedRuleId);
    assert.ok(matched, "expected " + expectedRuleId + " for " + key);
    assert.equal(matched.action, "placeholder");
    assert.equal(JSON.stringify(findings).includes(samples[key]), false);
  }
});

test("high-entropy detector and regex rules avoid common false positives", () => {
  const benign = [
    "const total = items.map((item) => item.value + 1);",
    "a".repeat(64),
    ["123e4567", "e89b", "12d3", "a456", "426614174000"].join("-"),
    "workspace-governance-pre-commit-hook-documentation",
    "2026-12-20T12:34:56Z",
    "thisIsANormalLongFunctionNameWithoutSecrets",
    "tokenizer = createTokenizer(options)",
    "config.retryCount = 3; config.timeoutMs = 5000;",
  ];
  for (const line of benign) {
    const findings = scanText(line, compiled);
    assert.deepEqual(findings, [], "unexpected finding for benign line");
  }
});

test("high-entropy detector exempts only canonical JSON integrity SRI digests", () => {
  const sha512Digest = "sha512-" + createHash("sha512").update("synthetic-lockfile-tarball").digest("base64");
  const integrityLine = '      "integrity": "' + sha512Digest + '",';
  assert.deepEqual(scanText(integrityLine, compiled), []);

  const stray = scanText('const digest = "' + sha512Digest + '";', compiled);
  assert.ok(stray.some((finding) => finding.rule_id === "cred.high_entropy_freeform"));

  const wrongAlgorithm = "sha512-" + createHash("sha256").update("synthetic-lockfile-tarball").digest("base64");
  const wrongAlgorithmLine = '      "integrity": "' + wrongAlgorithm + '",';
  assert.ok(
    scanText(wrongAlgorithmLine, compiled).some((finding) => finding.rule_id === "cred.high_entropy_freeform"),
  );
});

test("allowlist validation requires exact path and rule id with reason and future expiry", () => {
  const nowMs = Date.parse("2026-12-20T00:00:00Z");
  const validEntry = {
    path: "tests/fixtures/synthetic-sample.txt",
    rule_id: "pii.student_id_bare",
    reason: "Synthetic fixture reserved for redaction tests",
    expires_at_utc: "2099-01-01T00:00:00Z",
  };
  const validAllowlist = {
    schema_version: "1.0.0",
    allowlist_version: "1.0.0",
    entries: [validEntry],
  };
  assert.deepEqual(validateAllowlist(validAllowlist, compiled, { nowMs }), []);
  assert.equal(isAllowlisted(validAllowlist, validEntry.path, validEntry.rule_id), true);
  assert.equal(isAllowlisted(validAllowlist, validEntry.path, "cred.aws_access_key"), false);
  assert.equal(isAllowlisted(validAllowlist, "other/path.txt", validEntry.rule_id), false);

  const invalidCases = [
    ["wildcard path", { ...validEntry, path: "*" }, "wildcard_not_allowed"],
    ["wildcard rule", { ...validEntry, rule_id: "*" }, "unknown_allowlist_rule_id"],
    ["expired", { ...validEntry, expires_at_utc: "2000-01-01T00:00:00Z" }, "allowlist_entry_expired"],
    ["missing reason", { ...validEntry, reason: "" }, "allowlist_reason_required"],
    ["unknown rule", { ...validEntry, rule_id: "cred.unknown_rule" }, "unknown_allowlist_rule_id"],
    ["absolute path", { ...validEntry, path: "/etc/passwd" }, "absolute_path_not_allowed"],
    ["parent traversal", { ...validEntry, path: "../outside.txt" }, "invalid_allowlist_path"],
    ["missing expiry", { ...validEntry, expires_at_utc: undefined }, "invalid_allowlist_expiry"],
  ];
  for (const [label, entry, expectedCode] of invalidCases) {
    const candidate = { ...validAllowlist, entries: [entry] };
    const errors = validateAllowlist(candidate, compiled, { nowMs });
    assert.ok(
      errors.some((error) => error.code === expectedCode),
      label + " should produce " + expectedCode,
    );
  }
  const duplicate = { ...validAllowlist, entries: [validEntry, { ...validEntry }] };
  assert.ok(validateAllowlist(duplicate, compiled, { nowMs }).some((error) => error.code === "duplicate_allowlist_entry"));
});

test("allowlist loader handles absent, malformed, and invalid files fail-closed", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "wsg-allowlist-test-"));
  try {
    const absent = loadAllowlist(path.join(tempDir, "absent.json"), compiled);
    assert.equal(absent.present, false);

    const corrupt = path.join(tempDir, "corrupt.json");
    writeFileSync(corrupt, "{ nope", "utf8");
    assert.throws(
      () => loadAllowlist(corrupt, compiled),
      (error) => error instanceof RedactionContractError && error.code === "allowlist_invalid_json",
    );

    const invalid = path.join(tempDir, "invalid.json");
    writeFileSync(
      invalid,
      JSON.stringify({
        schema_version: "1.0.0",
        allowlist_version: "1.0.0",
        entries: [{ path: "*", rule_id: "*", reason: "too short", expires_at_utc: "2000-01-01T00:00:00Z" }],
      }),
      "utf8",
    );
    assert.throws(
      () => loadAllowlist(invalid, compiled),
      (error) =>
        error instanceof RedactionContractError &&
        error.code === "allowlist_invalid_contract" &&
        typeof error.firstErrorCode === "string",
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
