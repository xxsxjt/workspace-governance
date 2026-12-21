import { scanText } from "./redaction-ruleset.mjs";

export const MEMORY_CONTRACT_VERSION = "memory-session-read-v1";
export const MEMORY_SCHEMA_VERSION = "1.0.0";
export const MEMORY_TIERS = Object.freeze(["global", "domain", "personal", "session"]);
export const SESSION_READ_LEVELS = Object.freeze(["redacted", "summary", "full"]);
export const DEFAULT_READ_LEVEL = "redacted";
export const PURPOSE_CODES = Object.freeze([
  "owner_review",
  "task_repair",
  "user_requested_read",
]);
export const RESPONSE_SOURCE_KINDS = Object.freeze([
  "memory_store",
  "session_index",
  "work_record",
  "unknown",
]);

const TOP_LEVEL_KEYS = new Set([
  "contract_type",
  "contract_version",
  "schema_version",
  "request_id",
  "tier",
  "domain_ref",
  "bot_ref",
  "query",
  "read_level",
  "authorization",
  "requested_at_utc",
]);
const QUERY_KEYS = new Set(["kind", "query_ref", "limit"]);
const QUERY_KINDS = new Set(["recent", "search", "by_ref"]);
const AUTH_KEYS = new Set([
  "authorization_ref",
  "purpose_code",
  "approved_by_ref",
  "expires_at_utc",
  "scope_ref",
]);
const REF_PATTERN = /^[a-z][a-z0-9-]*:[A-Za-z0-9][A-Za-z0-9._:-]{2,254}$/;
const REQUEST_ID_PATTERN = /^mreq:[A-Za-z0-9][A-Za-z0-9._:-]{2,254}$/;
const AUTHORIZATION_REF_PATTERN = /^authorization:[A-Za-z0-9][A-Za-z0-9._:-]{2,254}$/;
const APPROVED_BY_PATTERN = /^actor:[A-Za-z0-9][A-Za-z0-9._:-]{2,254}$/;
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export class SessionReadContractError extends Error {
  constructor(code) {
    super(code);
    this.name = "SessionReadContractError";
    this.code = code;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function addError(errors, path, code) {
  errors.push({ path, code });
}

function validDateTime(value) {
  return (
    typeof value === "string" &&
    ISO_DATE_TIME_PATTERN.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function validateAuthorization(authorization, path, errors, nowMs) {
  if (!isPlainObject(authorization)) {
    addError(errors, path, "authorization_not_object");
    return;
  }
  for (const key of Object.keys(authorization)) {
    if (!AUTH_KEYS.has(key)) addError(errors, path + "/" + key, "unknown_property");
  }
  if (
    typeof authorization.authorization_ref !== "string" ||
    !AUTHORIZATION_REF_PATTERN.test(authorization.authorization_ref)
  ) {
    addError(errors, path + "/authorization_ref", "invalid_authorization_ref");
  }
  if (!PURPOSE_CODES.includes(authorization.purpose_code)) {
    addError(errors, path + "/purpose_code", "invalid_purpose_code");
  }
  if (
    typeof authorization.approved_by_ref !== "string" ||
    !APPROVED_BY_PATTERN.test(authorization.approved_by_ref)
  ) {
    addError(errors, path + "/approved_by_ref", "invalid_approved_by_ref");
  }
  if (!validDateTime(authorization.expires_at_utc)) {
    addError(errors, path + "/expires_at_utc", "invalid_authorization_expiry");
  } else if (Date.parse(authorization.expires_at_utc) <= nowMs) {
    addError(errors, path + "/expires_at_utc", "authorization_expired");
  }
  if (authorization.scope_ref !== undefined) {
    if (typeof authorization.scope_ref !== "string" || !REF_PATTERN.test(authorization.scope_ref)) {
      addError(errors, path + "/scope_ref", "invalid_scope_ref");
    }
  }
}

export function validateSessionReadRequest(request, { nowMs = Date.now() } = {}) {
  const errors = [];
  if (!isPlainObject(request)) {
    addError(errors, "/", "request_not_object");
    return { valid: false, errors, normalized: null, default_applied: false };
  }
  for (const key of Object.keys(request)) {
    if (!TOP_LEVEL_KEYS.has(key)) addError(errors, "/" + key, "unknown_property");
  }
  if (request.contract_type !== "session_read_request") {
    addError(errors, "/contract_type", "invalid_contract_type");
  }
  if (request.contract_version !== MEMORY_CONTRACT_VERSION) {
    addError(errors, "/contract_version", "unsupported_contract_version");
  }
  if (request.schema_version !== MEMORY_SCHEMA_VERSION) {
    addError(errors, "/schema_version", "unsupported_schema_version");
  }
  if (typeof request.request_id !== "string" || !REQUEST_ID_PATTERN.test(request.request_id)) {
    addError(errors, "/request_id", "invalid_request_id");
  }
  if (!MEMORY_TIERS.includes(request.tier)) {
    addError(errors, "/tier", "invalid_tier");
  }
  for (const refField of ["domain_ref", "bot_ref"]) {
    if (request[refField] !== undefined) {
      if (typeof request[refField] !== "string" || !REF_PATTERN.test(request[refField])) {
        addError(errors, "/" + refField, "invalid_ref");
      }
    }
  }
  if (!isPlainObject(request.query)) {
    addError(errors, "/query", "invalid_query");
  } else {
    for (const key of Object.keys(request.query)) {
      if (!QUERY_KEYS.has(key)) addError(errors, "/query/" + key, "unknown_property");
    }
    if (!QUERY_KINDS.has(request.query.kind)) {
      addError(errors, "/query/kind", "invalid_query_kind");
    }
    if (request.query.query_ref !== undefined) {
      if (typeof request.query.query_ref !== "string" || !REF_PATTERN.test(request.query.query_ref)) {
        addError(errors, "/query/query_ref", "invalid_query_ref");
      }
    }
    if (request.query.limit !== undefined) {
      if (
        !Number.isInteger(request.query.limit) ||
        request.query.limit < 1 ||
        request.query.limit > 100
      ) {
        addError(errors, "/query/limit", "invalid_query_limit");
      }
    }
  }
  if (!validDateTime(request.requested_at_utc)) {
    addError(errors, "/requested_at_utc", "invalid_requested_at_utc");
  }

  let defaultApplied = false;
  let effectiveReadLevel = request.read_level;
  if (effectiveReadLevel === undefined) {
    effectiveReadLevel = DEFAULT_READ_LEVEL;
    defaultApplied = true;
  } else if (!SESSION_READ_LEVELS.includes(effectiveReadLevel)) {
    addError(errors, "/read_level", "invalid_read_level");
  }

  if (request.authorization !== undefined) {
    validateAuthorization(request.authorization, "/authorization", errors, nowMs);
  }
  if (
    (effectiveReadLevel === "summary" || effectiveReadLevel === "full") &&
    request.authorization === undefined
  ) {
    addError(errors, "/authorization", "non_redacted_requires_authorization");
  }

  if (errors.length > 0) {
    return { valid: false, errors, normalized: null, default_applied: defaultApplied };
  }
  const normalized = structuredClone(request);
  normalized.read_level = effectiveReadLevel;
  return { valid: true, errors: [], normalized, default_applied: defaultApplied };
}

export function normalizeSessionReadRequest(request, options = {}) {
  const result = validateSessionReadRequest(request, options);
  if (!result.valid) {
    throw new SessionReadContractError(result.errors[0]?.code ?? "invalid_request");
  }
  return { normalized: result.normalized, default_applied: result.default_applied };
}

export function scanSessionReadResponseForRejectedContent(response, compiled) {
  if (!isPlainObject(response) || !Array.isArray(response.items)) {
    throw new SessionReadContractError("invalid_response_shape");
  }
  const findings = [];
  for (const item of response.items) {
    if (!isPlainObject(item) || typeof item.content !== "string") {
      throw new SessionReadContractError("invalid_response_item");
    }
    const contentFindings = scanText(item.content, compiled);
    for (const finding of contentFindings) {
      if (finding.action !== "reject") continue;
      findings.push({
        entry_ref: typeof item.entry_ref === "string" ? item.entry_ref : "mem:unknown",
        rule_id: finding.rule_id,
        category: finding.category,
        severity: finding.severity,
        line: finding.line,
        column: finding.column,
        message: finding.message,
      });
    }
  }
  return findings;
}
