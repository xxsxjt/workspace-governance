import { readFileSync } from "node:fs";

export const REDACTION_RULESET_SCHEMA_VERSION = "1.0.0";
export const ALLOWLIST_SCHEMA_VERSION = "1.0.0";
export const ALLOWLIST_FILENAME = ".wsg-redaction-allowlist.json";
export const RULE_ACTIONS = Object.freeze(["reject", "placeholder"]);
export const RULE_CATEGORIES = Object.freeze([
  "credential",
  "pii",
  "private_domain",
  "internal_ip",
  "local_path",
  "codename",
]);
export const REJECT_CATEGORIES = Object.freeze(["credential", "pii"]);
export const PLACEHOLDER_CATEGORIES = Object.freeze([
  "private_domain",
  "internal_ip",
  "local_path",
  "codename",
]);
export const RULE_SEVERITIES = Object.freeze(["low", "medium", "high", "critical"]);
export const REQUIRED_ENTROPY_CLASSES = Object.freeze(["lower", "upper", "digit", "symbol"]);
export const PLACEHOLDER_TEMPLATE = "__RKT_<DOM|IP|PATH|CODE>_<12HEX>__";
export const PLACEHOLDER_KIND_TAGS = Object.freeze({
  private_domain: "DOM",
  internal_ip: "IP",
  local_path: "PATH",
  codename: "CODE",
});
export const PLACEHOLDER_TOKEN_PATTERN = "__RKT_(?:DOM|IP|PATH|CODE)_[0-9A-F]{12}__";
export const LEGACY_PLACEHOLDER_TEMPLATE = "[[WSG:{category}:{token}]]";
export const LEGACY_PLACEHOLDER_TOKEN_PATTERN =
  "\\[\\[WSG:(?:private_domain|internal_ip|local_path|codename):[A-Za-z0-9_-]{8,64}\\]\\]";
const PLACEHOLDER_TOKEN_REGEX = new RegExp("^" + PLACEHOLDER_TOKEN_PATTERN + "$");
const LEGACY_PLACEHOLDER_TOKEN_REGEX = new RegExp(LEGACY_PLACEHOLDER_TOKEN_PATTERN, "g");

const ALLOWED_TOP_KEYS = new Set([
  "schema_version",
  "ruleset_version",
  "description",
  "placeholder_syntax",
  "rules",
]);
const ALLOWED_RULE_KEYS = new Set(["id", "category", "action", "severity", "matcher", "message"]);
const ALLOWED_REGEX_KEYS = new Set(["type", "pattern", "flags"]);
const ALLOWED_ENTROPY_KEYS = new Set(["type", "params"]);
const ALLOWED_ENTROPY_PARAM_KEYS = new Set([
  "token_pattern",
  "min_length",
  "max_length",
  "min_entropy_bits",
  "min_distinct_chars",
  "required_classes",
  "exclude_pure_hex",
  "exclude_uuid",
]);
const ALLOWED_ALLOWLIST_KEYS = new Set(["schema_version", "allowlist_version", "entries"]);
const ALLOWED_ALLOWLIST_ENTRY_KEYS = new Set([
  "path",
  "rule_id",
  "reason",
  "expires_at_utc",
  "approved_by",
]);

const RULE_ID_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const SEMVER_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const MESSAGE_PATTERN = /^[^{}$]+$/;
const ISO_DATE_TIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export class RedactionContractError extends Error {
  constructor(code) {
    super(code);
    this.name = "RedactionContractError";
    this.code = code;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function unknownKeys(value, allowed) {
  return Object.keys(value).filter((key) => !allowed.has(key));
}

function addError(errors, path, code) {
  errors.push({ path, code });
}

function validateRegexMatcher(matcher, rulePath, errors) {
  if (!isPlainObject(matcher)) {
    addError(errors, rulePath + "/matcher", "matcher_not_object");
    return;
  }
  const extra = unknownKeys(matcher, ALLOWED_REGEX_KEYS);
  for (const key of extra) addError(errors, rulePath + "/matcher/" + key, "unknown_property");
  if (matcher.type !== "regex") {
    addError(errors, rulePath + "/matcher/type", "unsupported_matcher_type");
    return;
  }
  if (typeof matcher.pattern !== "string" || matcher.pattern.length < 1 || matcher.pattern.length > 1000) {
    addError(errors, rulePath + "/matcher/pattern", "invalid_pattern");
    return;
  }
  if (matcher.flags !== undefined) {
    if (typeof matcher.flags !== "string" || !/^[ims]*$/.test(matcher.flags)) {
      addError(errors, rulePath + "/matcher/flags", "invalid_flags");
      return;
    }
  }
  try {
    const flags = (matcher.flags ?? "") + "g";
    const regex = new RegExp(matcher.pattern, flags);
    const empty = regex.exec("");
    if (empty && empty[0].length === 0) {
      addError(errors, rulePath + "/matcher/pattern", "zero_length_pattern");
    }
  } catch {
    addError(errors, rulePath + "/matcher/pattern", "uncompilable_pattern");
  }
}

function validateHighEntropyMatcher(matcher, rulePath, errors) {
  if (!isPlainObject(matcher)) {
    addError(errors, rulePath + "/matcher", "matcher_not_object");
    return;
  }
  const extra = unknownKeys(matcher, ALLOWED_ENTROPY_KEYS);
  for (const key of extra) addError(errors, rulePath + "/matcher/" + key, "unknown_property");
  if (matcher.type !== "high_entropy_token") {
    addError(errors, rulePath + "/matcher/type", "unsupported_matcher_type");
    return;
  }
  if (!isPlainObject(matcher.params)) {
    addError(errors, rulePath + "/matcher/params", "invalid_params");
    return;
  }
  const params = matcher.params;
  const extraParams = unknownKeys(params, ALLOWED_ENTROPY_PARAM_KEYS);
  for (const key of extraParams) {
    addError(errors, rulePath + "/matcher/params/" + key, "unknown_property");
  }
  if (typeof params.token_pattern !== "string" || params.token_pattern.length < 1 || params.token_pattern.length > 512) {
    addError(errors, rulePath + "/matcher/params/token_pattern", "invalid_pattern");
  } else {
    try {
      const tokenRegex = new RegExp(params.token_pattern, "g");
      const probe = tokenRegex.exec("ab12AB34");
      if (probe && probe[0].length === 0) {
        addError(errors, rulePath + "/matcher/params/token_pattern", "zero_length_pattern");
      }
    } catch {
      addError(errors, rulePath + "/matcher/params/token_pattern", "uncompilable_pattern");
    }
  }
  if (!Number.isInteger(params.min_length) || params.min_length < 16 || params.min_length > 1024) {
    addError(errors, rulePath + "/matcher/params/min_length", "invalid_min_length");
  }
  if (!Number.isInteger(params.max_length) || params.max_length < 16 || params.max_length > 4096) {
    addError(errors, rulePath + "/matcher/params/max_length", "invalid_max_length");
  }
  if (
    Number.isInteger(params.min_length) &&
    Number.isInteger(params.max_length) &&
    params.min_length > params.max_length
  ) {
    addError(errors, rulePath + "/matcher/params", "min_length_exceeds_max_length");
  }
  if (
    typeof params.min_entropy_bits !== "number" ||
    !Number.isFinite(params.min_entropy_bits) ||
    params.min_entropy_bits < 3 ||
    params.min_entropy_bits > 8
  ) {
    addError(errors, rulePath + "/matcher/params/min_entropy_bits", "invalid_entropy_threshold");
  }
  if (!Number.isInteger(params.min_distinct_chars) || params.min_distinct_chars < 4 || params.min_distinct_chars > 256) {
    addError(errors, rulePath + "/matcher/params/min_distinct_chars", "invalid_distinct_threshold");
  }
  if (!Array.isArray(params.required_classes) || params.required_classes.length < 1) {
    addError(errors, rulePath + "/matcher/params/required_classes", "invalid_required_classes");
  } else {
    const seen = new Set();
    for (const cls of params.required_classes) {
      if (!REQUIRED_ENTROPY_CLASSES.includes(cls)) {
        addError(errors, rulePath + "/matcher/params/required_classes", "unknown_character_class");
      }
      if (seen.has(cls)) {
        addError(errors, rulePath + "/matcher/params/required_classes", "duplicate_character_class");
      }
      seen.add(cls);
    }
  }
  if (typeof params.exclude_pure_hex !== "boolean") {
    addError(errors, rulePath + "/matcher/params/exclude_pure_hex", "invalid_boolean");
  }
  if (typeof params.exclude_uuid !== "boolean") {
    addError(errors, rulePath + "/matcher/params/exclude_uuid", "invalid_boolean");
  }
}

export function validateRuleset(ruleset) {
  const errors = [];
  if (!isPlainObject(ruleset)) {
    addError(errors, "/", "ruleset_not_object");
    return errors;
  }
  for (const key of unknownKeys(ruleset, ALLOWED_TOP_KEYS)) {
    addError(errors, "/" + key, "unknown_property");
  }
  if (ruleset.schema_version !== REDACTION_RULESET_SCHEMA_VERSION) {
    addError(errors, "/schema_version", "unsupported_schema_version");
  }
  if (typeof ruleset.ruleset_version !== "string" || !SEMVER_PATTERN.test(ruleset.ruleset_version)) {
    addError(errors, "/ruleset_version", "invalid_ruleset_version");
  }
  if (
    typeof ruleset.description !== "string" ||
    ruleset.description.length < 1 ||
    ruleset.description.length > 2000
  ) {
    addError(errors, "/description", "invalid_description");
  }
  const syntax = ruleset.placeholder_syntax;
  if (!isPlainObject(syntax)) {
    addError(errors, "/placeholder_syntax", "invalid_placeholder_syntax");
  } else {
    if (syntax.template !== PLACEHOLDER_TEMPLATE) {
      addError(errors, "/placeholder_syntax/template", "invalid_placeholder_template");
    }
    if (!isPlainObject(syntax.kind_tags)) {
      addError(errors, "/placeholder_syntax/kind_tags", "invalid_placeholder_kind_tags");
    } else {
      const tagEntries = Object.entries(PLACEHOLDER_KIND_TAGS);
      if (Object.keys(syntax.kind_tags).length !== tagEntries.length) {
        addError(errors, "/placeholder_syntax/kind_tags", "invalid_placeholder_kind_tags");
      }
      for (const [category, tag] of tagEntries) {
        if (syntax.kind_tags[category] !== tag) {
          addError(errors, "/placeholder_syntax/kind_tags/" + category, "invalid_placeholder_kind_tag");
        }
      }
    }
    if (syntax.token_pattern !== PLACEHOLDER_TOKEN_PATTERN) {
      addError(errors, "/placeholder_syntax/token_pattern", "invalid_placeholder_token_pattern");
    }
    if (syntax.legacy_template !== LEGACY_PLACEHOLDER_TEMPLATE) {
      addError(errors, "/placeholder_syntax/legacy_template", "invalid_legacy_placeholder_template");
    }
    const policy = syntax.mapping_table_policy;
    if (!isPlainObject(policy)) {
      addError(errors, "/placeholder_syntax/mapping_table_policy", "invalid_mapping_policy");
    } else {
      if (policy.storage_scope !== "local_temporary_only") {
        addError(errors, "/placeholder_syntax/mapping_table_policy/storage_scope", "invalid_storage_scope");
      }
      if (policy.committed !== false) {
        addError(errors, "/placeholder_syntax/mapping_table_policy/committed", "mapping_table_must_not_be_committed");
      }
      if (!Array.isArray(policy.fields) || policy.fields.length < 4) {
        addError(errors, "/placeholder_syntax/mapping_table_policy/fields", "invalid_mapping_fields");
      } else {
        const allowedFields = new Set([
          "placeholder",
          "category",
          "original",
          "created_at_utc",
          "ruleset_version",
          "session_ref",
        ]);
        const seen = new Set();
        for (const field of policy.fields) {
          if (!allowedFields.has(field)) {
            addError(errors, "/placeholder_syntax/mapping_table_policy/fields", "unknown_mapping_field");
          }
          if (seen.has(field)) {
            addError(errors, "/placeholder_syntax/mapping_table_policy/fields", "duplicate_mapping_field");
          }
          seen.add(field);
        }
      }
    }
  }
  if (!Array.isArray(ruleset.rules) || ruleset.rules.length < 1) {
    addError(errors, "/rules", "rules_must_be_non_empty_array");
    return errors;
  }
  const seenIds = new Set();
  for (const [index, rule] of ruleset.rules.entries()) {
    const rulePath = "/rules/" + index;
    if (!isPlainObject(rule)) {
      addError(errors, rulePath, "rule_not_object");
      continue;
    }
    for (const key of unknownKeys(rule, ALLOWED_RULE_KEYS)) {
      addError(errors, rulePath + "/" + key, "unknown_property");
    }
    if (typeof rule.id !== "string" || !RULE_ID_PATTERN.test(rule.id)) {
      addError(errors, rulePath + "/id", "invalid_rule_id");
    } else if (seenIds.has(rule.id)) {
      addError(errors, rulePath + "/id", "duplicate_rule_id");
    } else {
      seenIds.add(rule.id);
    }
    if (!RULE_CATEGORIES.includes(rule.category)) {
      addError(errors, rulePath + "/category", "invalid_category");
    }
    if (!RULE_ACTIONS.includes(rule.action)) {
      addError(errors, rulePath + "/action", "invalid_action");
    }
    if (!RULE_SEVERITIES.includes(rule.severity)) {
      addError(errors, rulePath + "/severity", "invalid_severity");
    }
    if (
      typeof rule.message !== "string" ||
      rule.message.length < 4 ||
      rule.message.length > 240 ||
      !MESSAGE_PATTERN.test(rule.message)
    ) {
      addError(errors, rulePath + "/message", "invalid_message");
    }
    if (rule.action === "reject" && !REJECT_CATEGORIES.includes(rule.category)) {
      addError(errors, rulePath + "/category", "reject_rule_requires_sensitive_category");
    }
    if (rule.action === "placeholder" && !PLACEHOLDER_CATEGORIES.includes(rule.category)) {
      addError(errors, rulePath + "/category", "placeholder_rule_requires_config_category");
    }
    if (!isPlainObject(rule.matcher)) {
      addError(errors, rulePath + "/matcher", "matcher_not_object");
      continue;
    }
    if (rule.matcher.type === "regex") {
      validateRegexMatcher(rule.matcher, rulePath, errors);
    } else if (rule.matcher.type === "high_entropy_token") {
      validateHighEntropyMatcher(rule.matcher, rulePath, errors);
    } else {
      addError(errors, rulePath + "/matcher/type", "unsupported_matcher_type");
    }
  }
  return errors;
}

export function compileRuleset(ruleset) {
  const errors = validateRuleset(ruleset);
  if (errors.length > 0) throw new RedactionContractError("ruleset_invalid_contract");
  const compiledRules = ruleset.rules.map((rule) => {
    if (rule.matcher.type === "regex") {
      const flags = (rule.matcher.flags ?? "") + "g";
      return {
        rule,
        matcherType: "regex",
        regex: new RegExp(rule.matcher.pattern, flags),
      };
    }
    const params = { ...rule.matcher.params };
    return {
      rule,
      matcherType: "high_entropy_token",
      tokenRegex: new RegExp(params.token_pattern, "g"),
      uuidRegex: UUID_PATTERN,
      hexRegex: /^[0-9a-fA-F]+$/,
      params,
    };
  });
  return {
    schema_version: ruleset.schema_version,
    ruleset_version: ruleset.ruleset_version,
    ruleset,
    compiledRules,
  };
}

export function loadRuleset(filePath) {
  let raw;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw new RedactionContractError("rules_file_unreadable");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RedactionContractError("rules_file_invalid_json");
  }
  return compileRuleset(parsed);
}

function makeLineLocator(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return (index) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: index - starts[lo] + 1 };
  };
}

function shannonEntropy(token) {
  const counts = new Map();
  for (const ch of token) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / token.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function satisfiesClass(token, className) {
  if (className === "lower") return /[a-z]/.test(token);
  if (className === "upper") return /[A-Z]/.test(token);
  if (className === "digit") return /[0-9]/.test(token);
  if (className === "symbol") return /[^A-Za-z0-9]/.test(token);
  return false;
}

function isHighEntropyCandidate(token, params) {
  if (token.length < params.min_length || token.length > params.max_length) return false;
  const distinct = new Set(token).size;
  if (distinct < params.min_distinct_chars) return false;
  for (const className of params.required_classes) {
    if (!satisfiesClass(token, className)) return false;
  }
  if (params.exclude_pure_hex && /^[0-9a-fA-F]+$/.test(token)) return false;
  if (params.exclude_uuid && UUID_PATTERN.test(token)) return false;
  return shannonEntropy(token) >= params.min_entropy_bits;
}

const SRI_DIGEST_BYTES = new Map([
  ["sha1", 20],
  ["sha256", 32],
  ["sha384", 48],
  ["sha512", 64],
]);

// Subresource Integrity (SRI) values in JSON lockfiles (e.g. npm package-lock.json
// `"integrity": "sha512-..."`) are public content digests, not credentials.
// Exempt only a canonical base64 digest of the algorithm's exact length inside an
// explicit JSON "integrity" field; identical tokens elsewhere stay flagged.
function isSriIntegrityDigest(text, start, end) {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  let lineEnd = text.indexOf("\n", end);
  if (lineEnd < 0) lineEnd = text.length;
  const prefix = text.slice(lineStart, start);
  const suffix = text.slice(end, lineEnd);
  if (!/^\s*"integrity"\s*:\s*"$/.test(prefix)) return false;
  if (!/^",?\s*$/.test(suffix)) return false;
  const candidate = text.slice(start, end);
  const match = /^(sha1|sha256|sha384|sha512)-([A-Za-z0-9+/=]+)$/.exec(candidate);
  if (!match) return false;
  const expectedBytes = SRI_DIGEST_BYTES.get(match[1]);
  const encoded = match[2];
  if (encoded.length % 4 !== 0) return false;
  const decoded = Buffer.from(encoded, "base64");
  if (decoded.length !== expectedBytes) return false;
  return decoded.toString("base64") === encoded;
}

export function isCanonicalPlaceholderToken(token) {
  return typeof token === "string" && PLACEHOLDER_TOKEN_REGEX.test(token);
}

// Returns only locations (line/column) of deprecated pre-N6 placeholder tokens; never echoes token text.
export function findDeprecatedPlaceholders(text) {
  if (typeof text !== "string") throw new RedactionContractError("invalid_scan_input");
  const locate = makeLineLocator(text);
  const hits = [];
  const regex = new RegExp(LEGACY_PLACEHOLDER_TOKEN_REGEX.source, "g");
  let match = regex.exec(text);
  while (match) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
    } else {
      const { line, column } = locate(match.index);
      hits.push({ line, column });
    }
    match = regex.exec(text);
  }
  return hits;
}

export function scanText(text, compiled, { maxFindingsPerRule = 200 } = {}) {
  if (typeof text !== "string") throw new RedactionContractError("invalid_scan_input");
  if (!compiled || !Array.isArray(compiled.compiledRules)) {
    throw new RedactionContractError("invalid_compiled_ruleset");
  }
  const locate = makeLineLocator(text);
  const findings = [];
  for (const compiledRule of compiled.compiledRules) {
    const { rule } = compiledRule;
    let count = 0;
    const pushFinding = (index) => {
      if (count >= maxFindingsPerRule) return false;
      const { line, column } = locate(index);
      findings.push({
        rule_id: rule.id,
        category: rule.category,
        action: rule.action,
        severity: rule.severity,
        message: rule.message,
        line,
        column,
      });
      count += 1;
      return true;
    };
    if (compiledRule.matcherType === "regex") {
      const regex = compiledRule.regex;
      regex.lastIndex = 0;
      let match = regex.exec(text);
      while (match) {
        if (match[0].length === 0) {
          regex.lastIndex += 1;
        } else {
          if (!pushFinding(match.index)) break;
        }
        match = regex.exec(text);
      }
    } else if (compiledRule.matcherType === "high_entropy_token") {
      const tokenRegex = compiledRule.tokenRegex;
      tokenRegex.lastIndex = 0;
      let match = tokenRegex.exec(text);
      while (match) {
        if (match[0].length === 0) {
          tokenRegex.lastIndex += 1;
        } else if (isHighEntropyCandidate(match[0], compiledRule.params)) {
          const end = match.index + match[0].length;
          if (isSriIntegrityDigest(text, match.index, end)) {
            // Skip public lockfile integrity digests; do not suppress real tokens.
          } else if (!pushFinding(match.index)) {
            break;
          }
        }
        match = tokenRegex.exec(text);
      }
    }
  }
  return findings;
}

function validateAllowlistPath(value) {
  if (typeof value !== "string" || value.length < 1 || value.length > 512) return "invalid_allowlist_path";
  if (CONTROL_CHAR_PATTERN.test(value)) return "invalid_allowlist_path";
  if (value.includes("\\")) return "invalid_allowlist_path";
  if (/[*?[\]{}]/.test(value)) return "wildcard_not_allowed";
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value)) return "absolute_path_not_allowed";
  if (value.endsWith("/")) return "invalid_allowlist_path";
  const segments = value.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    return "invalid_allowlist_path";
  }
  return null;
}

export function validateAllowlist(allowlist, compiledOrRuleset, { nowMs = Date.now() } = {}) {
  const errors = [];
  const rules = compiledOrRuleset?.ruleset?.rules ?? compiledOrRuleset?.rules;
  if (!isPlainObject(allowlist)) {
    addError(errors, "/", "allowlist_not_object");
    return errors;
  }
  for (const key of unknownKeys(allowlist, ALLOWED_ALLOWLIST_KEYS)) {
    addError(errors, "/" + key, "unknown_property");
  }
  if (allowlist.schema_version !== ALLOWLIST_SCHEMA_VERSION) {
    addError(errors, "/schema_version", "unsupported_allowlist_schema_version");
  }
  if (typeof allowlist.allowlist_version !== "string" || !SEMVER_PATTERN.test(allowlist.allowlist_version)) {
    addError(errors, "/allowlist_version", "invalid_allowlist_version");
  }
  if (!Array.isArray(allowlist.entries)) {
    addError(errors, "/entries", "entries_must_be_array");
    return errors;
  }
  if (allowlist.entries.length > 1000) {
    addError(errors, "/entries", "too_many_entries");
  }
  if (!Array.isArray(rules)) {
    addError(errors, "/", "rules_unavailable");
    return errors;
  }
  const ruleIds = new Set(rules.map((rule) => rule?.id).filter((id) => typeof id === "string"));
  const seenPairs = new Set();
  for (const [index, entry] of allowlist.entries.entries()) {
    const entryPath = "/entries/" + index;
    if (!isPlainObject(entry)) {
      addError(errors, entryPath, "allowlist_entry_not_object");
      continue;
    }
    for (const key of unknownKeys(entry, ALLOWED_ALLOWLIST_ENTRY_KEYS)) {
      addError(errors, entryPath + "/" + key, "unknown_property");
    }
    const pathError = validateAllowlistPath(entry.path);
    if (pathError) addError(errors, entryPath + "/path", pathError);
    if (typeof entry.rule_id !== "string" || !ruleIds.has(entry.rule_id)) {
      addError(errors, entryPath + "/rule_id", "unknown_allowlist_rule_id");
    }
    if (
      typeof entry.reason !== "string" ||
      entry.reason.trim().length < 8 ||
      entry.reason.length > 500 ||
      CONTROL_CHAR_PATTERN.test(entry.reason)
    ) {
      addError(errors, entryPath + "/reason", "allowlist_reason_required");
    }
    if (typeof entry.approved_by === "string") {
      if (entry.approved_by.length < 1 || entry.approved_by.length > 128 || CONTROL_CHAR_PATTERN.test(entry.approved_by)) {
        addError(errors, entryPath + "/approved_by", "invalid_approved_by");
      }
    } else if (entry.approved_by !== undefined) {
      addError(errors, entryPath + "/approved_by", "invalid_approved_by");
    }
    let expiryMs = NaN;
    if (typeof entry.expires_at_utc !== "string" || !ISO_DATE_TIME_PATTERN.test(entry.expires_at_utc)) {
      addError(errors, entryPath + "/expires_at_utc", "invalid_allowlist_expiry");
    } else {
      expiryMs = Date.parse(entry.expires_at_utc);
      if (!Number.isFinite(expiryMs)) {
        addError(errors, entryPath + "/expires_at_utc", "invalid_allowlist_expiry");
      } else if (expiryMs <= nowMs) {
        addError(errors, entryPath + "/expires_at_utc", "allowlist_entry_expired");
      }
    }
    if (typeof entry.path === "string" && typeof entry.rule_id === "string") {
      const pair = entry.path + "\u0000" + entry.rule_id;
      if (seenPairs.has(pair)) {
        addError(errors, entryPath, "duplicate_allowlist_entry");
      }
      seenPairs.add(pair);
    }
  }
  return errors;
}

export function loadAllowlist(filePath, compiled, { nowMs = Date.now() } = {}) {
  let raw;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && error.code === "ENOENT") {
      return { present: false, allowlist: null };
    }
    throw new RedactionContractError("allowlist_unreadable");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new RedactionContractError("allowlist_invalid_json");
  }
  const errors = validateAllowlist(parsed, compiled, { nowMs });
  if (errors.length > 0) {
    const err = new RedactionContractError("allowlist_invalid_contract");
    err.firstErrorCode = errors[0].code;
    throw err;
  }
  return { present: true, allowlist: parsed };
}

export function isAllowlisted(allowlist, filePath, ruleId) {
  if (!allowlist || !Array.isArray(allowlist.entries)) return false;
  return allowlist.entries.some((entry) => entry.path === filePath && entry.rule_id === ruleId);
}

export { shannonEntropy };
