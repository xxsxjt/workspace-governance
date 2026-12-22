import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { resolveEffectivePolicy } from "../lib/policy.mjs";

const readText = (relativePath) => readFile(new URL("../" + relativePath, import.meta.url), "utf8");

test("HANDOFF template contains all five required anchors and hard rules", async () => {
  const template = await readText("docs/modules/HANDOFF.template.md");
  const headings = template
    .split(/\r?\n/)
    .filter((line) => line.startsWith("## "))
    .join("\n");

  for (const anchor of [
    "唯一接续基线",
    "真实构建源绝对路径",
    "已否决反例",
    "历史目录定性",
    "未验证项与限制",
    "只读复现",
    "验收探针",
  ]) {
    assert.ok(headings.includes(anchor), "template missing required anchor heading: " + anchor);
  }

  assert.ok(
    template.includes("严禁把长期项目的唯一构建源长期留在 `runtime/scratch/`"),
    "template must forbid keeping the only build source in runtime/scratch",
  );
  assert.ok(
    template.includes("不要按版本号、修改时间或自动评分选择底稿"),
    "template must forbid blind baseline selection by version or mtime",
  );
  assert.ok(
    template.includes("旁路排查得出基线结论须回写 `HANDOFF.md` + 主 Bot `MEMORY.md`/Item"),
    "template must require writing side-path conclusions back to HANDOFF.md and MEMORY.md/Item",
  );
  assert.ok(template.includes("<ABS_BASELINE_PATH>"), "template must keep placeholder paths instead of real machine paths");
  assert.doesNotMatch(template, /\b[A-Za-z]:[/\\]/, "template must not contain machine-specific drive paths");
});

test("project-handoff module docs, SKILL router, and policy registration stay aligned", async () => {
  const [zhDoc, enDoc, skill, skillZh] = await Promise.all([
    readText("docs/modules/project-handoff.md"),
    readText("docs/modules/project-handoff.en.md"),
    readText("SKILL.md"),
    readText("SKILL.zh-CN.md"),
  ]);

  for (const phrase of [
    "唯一接续基线",
    "真实构建源绝对路径",
    "已否决反例",
    "历史目录定性",
    "未验证项与限制",
    "只读复现",
    "验收探针",
    "严禁把长期项目的唯一构建源长期留在 `runtime/scratch/`",
    "严禁按版本号、修改时间盲选底稿",
    "旁路排查得出基线结论须回写 `HANDOFF.md` + 主 Bot `MEMORY.md`/Item",
  ]) {
    assert.ok(zhDoc.includes(phrase), "project-handoff.md missing phrase: " + phrase);
  }
  for (const phrase of [
    "Single continuation baseline",
    "Real build-source absolute paths",
    "Rejected examples",
    "historical directory dispositions",
    "Unverified items & limits",
    "Read-only reproduction",
    "acceptance probe",
    "runtime/scratch/",
  ]) {
    assert.ok(enDoc.includes(phrase), "project-handoff.en.md missing phrase: " + phrase);
  }

  for (const router of [skill, skillZh]) {
    assert.ok(router.includes("project-handoff"), "SKILL router must index project-handoff");
    assert.ok(router.includes("docs/modules/project-handoff"), "SKILL router must link project-handoff docs");
    assert.ok(router.includes("docs/modules/HANDOFF.template.md"), "SKILL router must link HANDOFF template");
  }

  const res = await resolveEffectivePolicy({ section: "modules", moduleName: "project-handoff" });
  assert.equal(res.ok, true);
  assert.equal(res.matchedModule.known, true);
  assert.equal(res.matchedModule.tier, "optional");
  assert.equal(res.matchedModule.enabled, true);
  assert.equal(res.matchedModule.load_mode, "on_demand");
  assert.equal(res.matchedModule.doc, "docs/modules/project-handoff.md");
});
