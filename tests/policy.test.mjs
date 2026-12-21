import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { createMcpDispatcher } from "../lib/mcp-server.mjs";
import { DEFAULT_GOVERNANCE_POLICY, POLICY_VERSION, isModuleEnabled, resolveEffectivePolicy } from "../lib/policy.mjs";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));

test("resolveEffectivePolicy returns built-in defaults for all 6 modules when no preferences file is given", async () => {
  const res = await resolveEffectivePolicy();
  assert.equal(res.ok, true);
  assert.equal(res.policyVersion, POLICY_VERSION);
  assert.equal(res.sources.preferencesLoaded, false);
  assert.deepEqual(res.policy, DEFAULT_GOVERNANCE_POLICY);
  assert.equal(res.policy.path_delivery.require_full_paths, true);
  assert.equal(res.policy.temp_scripts.cooldown_days, 7);
  assert.equal(res.policy.correction_reflection.max_proposal_lines, 2);
});

test("resolveEffectivePolicy deep-merges external preferences JSON without mutating defaults or leaking prototype keys", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wsg-policy-test-"));
  try {
    const prefPath = path.join(dir, "prefs.json");
    const raw =
      '{"workspace_topology":{"project_groups":{"sample-suite":{"mode":"split_linked","related_paths":["/srv/suite/app","/srv/suite/docs"]}}},"temp_scripts":{"cooldown_days":3},"__proto__":{"polluted":true}}';
    await writeFile(prefPath, raw, "utf8");

    const res = await resolveEffectivePolicy({ preferencesFile: prefPath });
    assert.equal(res.ok, true);
    assert.equal(res.sources.preferencesLoaded, true);
    assert.equal(res.policy.temp_scripts.cooldown_days, 3);
    assert.equal(res.policy.temp_scripts.require_three_line_header, true);
    assert.deepEqual(res.policy.workspace_topology.project_groups["sample-suite"].related_paths, [
      "/srv/suite/app",
      "/srv/suite/docs",
    ]);
    assert.equal({}.polluted, undefined);
    assert.equal(DEFAULT_GOVERNANCE_POLICY.temp_scripts.cooldown_days, 7);

    const groupRes = await resolveEffectivePolicy({
      preferencesFile: prefPath,
      section: "workspace_topology",
      projectGroup: "sample-suite",
    });
    assert.equal(groupRes.ok, true);
    assert.equal(groupRes.matchedProjectGroup.mode, "split_linked");

    await writeFile(prefPath, JSON.stringify({ scanner: { exclude_dirs: ["custom-dist"] } }), "utf8");
    const scanPolicyRes = await resolveEffectivePolicy({ preferencesFile: prefPath, section: "scanner" });
    assert.equal(scanPolicyRes.ok, true);
    assert.deepEqual(scanPolicyRes.policy.scanner, { exclude_dirs: ["custom-dist"] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveEffectivePolicy fails closed on missing or invalid section/preferences file", async () => {
  const badSection = await resolveEffectivePolicy({ section: "nonexistent" });
  assert.equal(badSection.ok, false);
  assert.equal(badSection.reason, "unknown_policy_section");

  const missingFile = await resolveEffectivePolicy({ preferencesFile: path.join(os.tmpdir(), "missing-wsg-prefs-xyz.json") });
  assert.equal(missingFile.ok, false);
  assert.equal(missingFile.reason, "preferences_file_not_found");
});

test("modules policy supports Core + Optional toggles, shorthand overrides, immutable core, and MCP wsg_get_policy", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wsg-policy-modules-"));
  try {
    const schema = JSON.parse(await readFile(path.join(repoRoot, "schemas/governance-policy.schema.json"), "utf8"));
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    assert.equal(validate(DEFAULT_GOVERNANCE_POLICY), true, JSON.stringify(validate.errors));

    const prefPath = path.join(dir, "wsg-preferences.json");
    const userPrefs = {
      modules: {
        core: [],
        "milestone-waterline": false,
        optional: {
          "enterprise-controls": { enabled: true, load_mode: "on_demand" },
          "human-gui": false,
        },
      },
    };
    assert.equal(validate(userPrefs), true, JSON.stringify(validate.errors));
    await writeFile(prefPath, JSON.stringify(userPrefs), "utf8");

    const res = await resolveEffectivePolicy({
      preferencesFile: prefPath,
      section: "modules",
      moduleName: "milestone-waterline",
    });
    assert.equal(res.ok, true);
    // Core modules remain mandatory even if preferences attempt to clear modules.core
    assert.deepEqual(res.policy.modules.core, DEFAULT_GOVERNANCE_POLICY.modules.core);
    assert.equal(res.matchedModule.known, true);
    assert.equal(res.matchedModule.tier, "optional");
    assert.equal(res.matchedModule.enabled, false);
    assert.equal(res.matchedModule.load_mode, "on_demand");
    assert.equal(res.matchedModule.doc, "docs/modules/milestone-waterline.md");
    assert.equal(res.policy.modules.optional["enterprise-controls"].enabled, true);
    assert.equal(res.policy.modules.optional["human-gui"].enabled, false);
    assert.equal(isModuleEnabled(res.policy, "repo-preflight").tier, "core");
    assert.equal(isModuleEnabled(res.policy, "repo-preflight").enabled, true);
    assert.equal(isModuleEnabled(res.policy, "unknown-mod").known, false);

    // Verify wsg_get_policy MCP tool exposes section="modules" and moduleName cleanly
    const handler = createMcpDispatcher({ preferencesFile: prefPath });
    const mcpRes = await handler({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "wsg_get_policy", arguments: { section: "modules", moduleName: "enterprise-controls" } },
    });
    assert.equal(mcpRes.result.isError, false);
    assert.equal(mcpRes.result.structuredContent.matchedModule.enabled, true);
    assert.equal(mcpRes.result.structuredContent.policy.modules.optional["milestone-waterline"].enabled, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SKILL.md and SKILL.zh-CN.md expose Core + Optional module router including milestone-waterline", async () => {
  const [en, zh] = await Promise.all([
    readFile(path.join(repoRoot, "SKILL.md"), "utf8"),
    readFile(path.join(repoRoot, "SKILL.zh-CN.md"), "utf8"),
  ]);
  for (const doc of [en, zh]) {
    assert.match(doc, /\*\*Core\*\*/);
    assert.match(doc, /\*\*Optional\*\*/);
    assert.match(doc, /milestone-waterline/);
    assert.match(doc, /docs\/modules\/milestone-waterline/);
    assert.match(doc, /wsg_get_policy/);
  }
});
