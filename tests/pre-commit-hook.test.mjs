import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const hookDir = path.join(repoRoot, "hooks");
const DEV_NULL = process.platform === "win32" ? "NUL" : "/dev/null";

function chunks(parts) {
  return parts.join("");
}

function syntheticSecrets() {
  return {
    aws: chunks(["AKIA", "ABCDEFGHIJKLMNOP"]),
    jwt: chunks([
      "eyJ",
      "hbGciOiJIUzI1NiJ9",
      ".",
      "eyJzdWIiOiJz",
      "eW50aGV0aWMtbGFiZWwifQ",
      ".",
      "c3ludGhldGljLXNpZ25hdHVyZQ",
    ]),
    openai: chunks(["sk-", "synthetic", "KeyAbCdEf12345678"]),
    github: chunks(["ghp_", "A1b2C3d4E5f6G7h8I9j0K1l2"]),
    passwordSample: chunks(["pass", "word", "=", "SyntheticValue123"]),
    pem: chunks(["-----BEGIN ", "PRIVATE KEY", "-----"]),
    authHeader: chunks(["Authorization", ": ", "Bearer ", "AbCdEfGh12345678"]),
    cookieHeader: chunks(["Cookie", ": ", "sessionid", "=Synthetic123"]),
    cnIdCard: chunks(["999999", "20000101", "001", "X"]),
    studentLabeled: chunks(["学号", "：", "20261234"]),
    studentCardLabeled: chunks(["学生证号", "：", "S20261234"]),
    studentBare: chunks(["2026", "123456"]),
    freeform: chunks([
      "Q7mZ2vK9",
      "pX4rT8wY",
      "3nB6cF1hJ5",
      "dL0sG2aE7u",
      "V9kM4qR8tZ",
      "xW3yN6bC",
    ]),
    privateDomain: chunks(["service", ".internal"]),
    internalIp: chunks(["10", ".", "20", ".", "30", ".", "40"]),
    localPath: chunks(["D:", "/Users", "/synthetic", "/notes.txt"]),
    codename: chunks(["内部代号", ": ", "Orion"]),
  };
}

function isolatedEnv(isolationHome, extra = {}) {
  return {
    ...process.env,
    HOME: isolationHome,
    USERPROFILE: isolationHome,
    GIT_CONFIG_GLOBAL: DEV_NULL,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: "Synthetic Tester",
    GIT_AUTHOR_EMAIL: "synthetic@example.invalid",
    GIT_COMMITTER_NAME: "Synthetic Tester",
    GIT_COMMITTER_EMAIL: "synthetic@example.invalid",
    ...extra,
  };
}

function runGitResult(cwd, args, { env } = {}) {
  return spawnSync("git", args, {
    cwd,
    env: env ?? isolatedEnv(cwd),
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function runGitOk(cwd, args, { env } = {}) {
  const result = runGitResult(cwd, args, { env });
  assert.equal(result.status, 0, "git command failed: " + args[0]);
  return result;
}

function initRepo(repo, env) {
  mkdirSync(repo, { recursive: true });
  runGitOk(repo, ["init", "-q"], { env });
  runGitOk(repo, ["config", "user.name", "Synthetic Tester"], { env });
  runGitOk(repo, ["config", "user.email", "synthetic@example.invalid"], { env });
  runGitOk(repo, ["config", "core.autocrlf", "false"], { env });
  return repo;
}

function writeRepoFile(repo, relPath, content) {
  const full = path.join(repo, ...relPath.split("/"));
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

function stageFile(repo, relPath, content, env) {
  writeRepoFile(repo, relPath, content);
  runGitOk(repo, ["add", "--", relPath], { env });
}

function headSha(repo, env) {
  const result = runGitResult(repo, ["rev-parse", "--verify", "--quiet", "HEAD"], { env });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

function commitWithHook(repo, hooksPath, message, { extraArgs = [], env } = {}) {
  return runGitResult(repo, ["-c", "core.hooksPath=" + hooksPath, "commit", ...extraArgs, "-m", message], {
    env,
  });
}

function combinedOutput(result) {
  return (result.stdout ?? "") + "\n" + (result.stderr ?? "");
}

function assertNoEcho(output, secrets) {
  for (const [name, value] of Object.entries(secrets)) {
    assert.equal(output.includes(value), false, "output must not echo synthetic secret: " + name);
  }
}

function withTempDir(fn) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "wsg-precommit-"));
  try {
    return fn(tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  }
}

function setupRepo(tempDir, env, name = "repo") {
  const repo = initRepo(path.join(tempDir, name), env);
  return repo;
}

function validAllowlist(entries) {
  return {
    schema_version: "1.0.0",
    allowlist_version: "1.0.0",
    entries,
  };
}

test("pre-commit blocks staged synthetic credentials and PII without echoing secret values", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "baseline.txt", "baseline safe content\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });
    const baseline = headSha(repo, env);
    assert.ok(baseline);

    const cases = [
      ["secrets/aws.txt", secrets.aws, "cred.aws_access_key"],
      ["secrets/jwt.txt", secrets.jwt, "cred.jwt"],
      ["secrets/openai.txt", secrets.openai, "cred.openai_key"],
      ["secrets/github.txt", secrets.github, "cred.github_token"],
      ["secrets/password.txt", secrets.passwordSample, "cred.password_assignment"],
      ["secrets/pem.txt", secrets.pem, "cred.private_key_pem"],
      ["secrets/auth-header.txt", secrets.authHeader, "cred.authorization_header"],
      ["secrets/cookie.txt", secrets.cookieHeader, "cred.cookie_header"],
      ["secrets/freeform.txt", secrets.freeform, "cred.high_entropy_freeform"],
      ["secrets/cn-id.txt", secrets.cnIdCard, "pii.cn_id_card"],
      ["secrets/student-labeled.txt", secrets.studentLabeled, "pii.student_id_labeled"],
      ["secrets/student-card-labeled.txt", secrets.studentCardLabeled, "pii.student_card_labeled"],
      ["secrets/student-bare.txt", secrets.studentBare, "pii.student_id_bare"],
    ];
    for (const [filePath, secret] of cases) {
      stageFile(repo, filePath, "sample line\n" + secret + "\n", env);
    }

    const result = commitWithHook(repo, hookDir, "must be blocked", { env });
    assert.notEqual(result.status, 0);
    assert.equal(headSha(repo, env), baseline);
    const output = combinedOutput(result);
    for (const [, , ruleId] of cases) {
      assert.ok(output.includes(ruleId), "expected rule id in output: " + ruleId);
    }
    assert.ok(output.includes("BLOCKED"));
    assertNoEcho(output, secrets);
  });
});

test("pre-commit allows safe commits with spaces, Unicode, multiple files, and ignores unstaged content", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });
    const baseline = headSha(repo, env);

    stageFile(repo, "docs dir/说明 文档.md", "safe documentation with ordinary prose\n", env);
    stageFile(repo, "src/app file.js", "export const answer = 42;\n", env);
    stageFile(repo, "partial.txt", "staged safe line\n", env);
    writeRepoFile(repo, "partial.txt", "staged safe line\nunstaged " + secrets.aws + "\n");

    const result = commitWithHook(repo, hookDir, "safe commit", { env });
    assert.equal(result.status, 0, combinedOutput(result));
    assert.notEqual(headSha(repo, env), baseline);
    const output = combinedOutput(result);
    assert.equal(output.includes("BLOCKED"), false);
    assertNoEcho(output, secrets);
  });
});

test("pre-commit scans renamed staged files at paths with spaces and Unicode", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "old-name.txt", "safe old content\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });
    const baseline = headSha(repo, env);

    mkdirSync(path.join(repo, "新 目录"), { recursive: true });
    runGitOk(repo, ["mv", "old-name.txt", "新 目录/renamed 文件.txt"], { env });
    writeRepoFile(repo, "新 目录/renamed 文件.txt", "renamed content\n" + secrets.aws + "\n");
    runGitOk(repo, ["add", "--", "新 目录/renamed 文件.txt"], { env });

    const result = commitWithHook(repo, hookDir, "renamed secret must be blocked", { env });
    assert.notEqual(result.status, 0);
    assert.equal(headSha(repo, env), baseline);
    const output = combinedOutput(result);
    assert.ok(output.includes("cred.aws_access_key"));
    assert.ok(output.includes("新 目录/renamed 文件.txt"));
    assertNoEcho(output, secrets);
  });
});

test("pre-commit handles deleted files and skips binary files without crashing or echoing content", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "to-delete.txt", "temporary safe file\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });
    const baseline = headSha(repo, env);

    runGitOk(repo, ["rm", "-q", "to-delete.txt"], { env });
    const binaryContent = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d]),
      Buffer.from(secrets.aws, "utf8"),
    ]);
    const binaryPath = writeRepoFile(repo, "assets/blob.bin", binaryContent);
    assert.ok(existsSync(binaryPath));
    runGitOk(repo, ["add", "--", "assets/blob.bin"], { env });

    const result = commitWithHook(repo, hookDir, "binary and deletion should pass", { env });
    assert.equal(result.status, 0, combinedOutput(result));
    assert.notEqual(headSha(repo, env), baseline);
    const output = combinedOutput(result);
    assert.ok(output.includes("skipped binary"));
    assert.ok(output.includes("assets/blob.bin"));
    assertNoEcho(output, secrets);
  });
});

test("pre-commit reports placeholder warnings without blocking a commit", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    const content =
      "domain " +
      secrets.privateDomain +
      "\naddress " +
      secrets.internalIp +
      "\npath " +
      secrets.localPath +
      "\n" +
      secrets.codename +
      "\n";
    stageFile(repo, "config-notes.txt", content, env);

    const result = commitWithHook(repo, hookDir, "placeholder warnings only", { env });
    assert.equal(result.status, 0, combinedOutput(result));
    assert.ok(headSha(repo, env));
    const output = combinedOutput(result);
    for (const ruleId of [
      "placeholder.private_domain",
      "placeholder.internal_ip",
      "placeholder.local_path",
      "placeholder.internal_codename",
    ]) {
      assert.ok(output.includes(ruleId), "expected placeholder warning: " + ruleId);
    }
    assert.ok(output.includes("WARN"));
    assert.ok(output.includes("passed with"));
    assert.equal(output.includes("BLOCKED"), false);
    assertNoEcho(output, secrets);
  });
});

test("pre-commit accepts canonical __RKT_ placeholders silently and warns on deprecated [[WSG:...]] syntax", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const repo = setupRepo(tempDir, env);
    const canonical = ["__RKT_", "PATH", "_", "0123456789AB", "__"].join("");
    const legacy = ["[[WSG:", "local_path", ":", "abcd1234", "]]"].join("");
    stageFile(repo, "canonical.txt", "path " + canonical + "\n", env);
    const canonicalResult = commitWithHook(repo, hookDir, "canonical placeholder allowed", { env });
    assert.equal(canonicalResult.status, 0, combinedOutput(canonicalResult));
    const canonicalOutput = combinedOutput(canonicalResult);
    assert.equal(canonicalOutput.includes("BLOCKED"), false);
    assert.equal(canonicalOutput.includes("deprecated_placeholder"), false);
    assert.ok(headSha(repo, env));

    stageFile(repo, "legacy.txt", "path " + legacy + "\n", env);
    const legacyResult = commitWithHook(repo, hookDir, "legacy placeholder warns only", { env });
    assert.equal(legacyResult.status, 0, combinedOutput(legacyResult));
    const legacyOutput = combinedOutput(legacyResult);
    assert.ok(legacyOutput.includes("WARN deprecated_placeholder"));
    assert.ok(legacyOutput.includes("__RKT_<DOM|IP|PATH|CODE>_<12HEX>__"));
    assert.ok(legacyOutput.includes("passed with"));
    assert.equal(legacyOutput.includes("BLOCKED"), false);
    assert.equal(legacyOutput.includes(legacy), false);
  });
});

test("pre-commit handles unborn HEAD initial commits with fail-closed blocking and safe pass", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env, "unborn");
    stageFile(repo, "secret.txt", "initial " + secrets.aws + "\n", env);
    const blocked = commitWithHook(repo, hookDir, "initial must be blocked", { env });
    assert.notEqual(blocked.status, 0);
    assert.equal(headSha(repo, env), null);
    const blockedOutput = combinedOutput(blocked);
    assert.ok(blockedOutput.includes("cred.aws_access_key"));
    assertNoEcho(blockedOutput, secrets);

    const safeRepo = setupRepo(tempDir, env, "safe-initial");
    stageFile(safeRepo, "safe.txt", "safe initial content\n", env);
    const passed = commitWithHook(safeRepo, hookDir, "safe initial commit", { env });
    assert.equal(passed.status, 0, combinedOutput(passed));
    assert.ok(headSha(safeRepo, env));
  });
});

test("--no-verify bypasses the client hook as documented while a normal commit is blocked", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });
    const baseline = headSha(repo, env);
    stageFile(repo, "secret.txt", "bypass sample " + secrets.aws + "\n", env);

    const blocked = commitWithHook(repo, hookDir, "normal blocked", { env });
    assert.notEqual(blocked.status, 0);
    assert.equal(headSha(repo, env), baseline);
    assertNoEcho(combinedOutput(blocked), secrets);

    const bypassed = commitWithHook(repo, hookDir, "documented bypass", {
      env,
      extraArgs: ["--no-verify"],
    });
    assert.equal(bypassed.status, 0, combinedOutput(bypassed));
    assert.notEqual(headSha(repo, env), baseline);
  });
});

test("allowlist exempts only exact path and rule id; other paths or rules still block", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });

    const allowlist = validAllowlist([
      {
        path: "allowed/aws.txt",
        rule_id: "cred.aws_access_key",
        reason: "Synthetic fixture for exact allowlist verification",
        expires_at_utc: "2099-01-01T00:00:00Z",
        approved_by: "actor:synthetic-owner",
      },
    ]);
    stageFile(repo, ".wsg-redaction-allowlist.json", JSON.stringify(allowlist, null, 2) + "\n", env);
    stageFile(repo, "allowed/aws.txt", "allowed sample " + secrets.aws + "\n", env);
    const allowedResult = commitWithHook(repo, hookDir, "allowlisted exact match", { env });
    assert.equal(allowedResult.status, 0, combinedOutput(allowedResult));
    const afterAllowed = headSha(repo, env);
    assert.ok(afterAllowed);
    assertNoEcho(combinedOutput(allowedResult), secrets);

    stageFile(repo, "other/aws.txt", "other path " + secrets.aws + "\n", env);
    const otherResult = commitWithHook(repo, hookDir, "other path must block", { env });
    assert.notEqual(otherResult.status, 0);
    assert.equal(headSha(repo, env), afterAllowed);
    const otherOutput = combinedOutput(otherResult);
    assert.ok(otherOutput.includes("BLOCKED rule=cred.aws_access_key"));
    assert.ok(otherOutput.includes("other/aws.txt"));
    assertNoEcho(otherOutput, secrets);

    runGitOk(repo, ["reset", "-q"], { env });
    rmSync(path.join(repo, "other", "aws.txt"), { force: true });
    stageFile(repo, "allowed/aws.txt", "allowed " + secrets.aws + " plus " + secrets.jwt + "\n", env);
    const mixedResult = commitWithHook(repo, hookDir, "other rule in allowed path must block", { env });
    assert.notEqual(mixedResult.status, 0);
    assert.equal(headSha(repo, env), afterAllowed);
    const mixedOutput = combinedOutput(mixedResult);
    assert.ok(mixedOutput.includes("BLOCKED rule=cred.jwt"));
    assert.equal(mixedOutput.includes("BLOCKED rule=cred.aws_access_key"), false);
    assertNoEcho(mixedOutput, secrets);
  });
});

test("invalid or expired allowlist fails closed without echoing staged secret content", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    runGitOk(repo, ["commit", "-q", "-m", "baseline"], { env });
    const baseline = headSha(repo, env);
    stageFile(repo, "secret.txt", "staged " + secrets.aws + "\n", env);

    const variants = [
      ["{ malformed-json", "allowlist_invalid_json"],
      [
        JSON.stringify(
          validAllowlist([
            {
              path: "*",
              rule_id: "cred.aws_access_key",
              reason: "Wildcard path must be rejected",
              expires_at_utc: "2099-01-01T00:00:00Z",
            },
          ]),
        ),
        "wildcard_not_allowed",
      ],
      [
        JSON.stringify(
          validAllowlist([
            {
              path: "secret.txt",
              rule_id: "cred.aws_access_key",
              reason: "Expired entry must fail closed",
              expires_at_utc: "2000-01-01T00:00:00Z",
            },
          ]),
        ),
        "allowlist_entry_expired",
      ],
      [
        JSON.stringify(
          validAllowlist([
            {
              path: "secret.txt",
              rule_id: "cred.aws_access_key",
              reason: "Missing expiry field must fail closed",
            },
          ]),
        ),
        "invalid_allowlist_expiry",
      ],
      [
        JSON.stringify(
          validAllowlist([
            {
              path: "secret.txt",
              rule_id: "cred.unknown_rule",
              reason: "Unknown rule id must fail closed",
              expires_at_utc: "2099-01-01T00:00:00Z",
            },
          ]),
        ),
        "unknown_allowlist_rule_id",
      ],
    ];

    for (const [allowlistContent, expectedCode] of variants) {
      writeRepoFile(repo, ".wsg-redaction-allowlist.json", allowlistContent);
      runGitOk(repo, ["add", "--", ".wsg-redaction-allowlist.json"], { env });
      const result = commitWithHook(repo, hookDir, "invalid allowlist must block", { env });
      assert.notEqual(result.status, 0);
      assert.equal(headSha(repo, env), baseline);
      const output = combinedOutput(result);
      assert.ok(output.includes("fail-closed"));
      assert.ok(output.includes(expectedCode), "expected " + expectedCode + " in output");
      assertNoEcho(output, secrets);
    }
  });
});

function createTempToolRoot(tempDir) {
  const toolRoot = path.join(tempDir, "tool");
  mkdirSync(path.join(toolRoot, "hooks"), { recursive: true });
  mkdirSync(path.join(toolRoot, "lib"), { recursive: true });
  mkdirSync(path.join(toolRoot, "rules"), { recursive: true });
  copyFileSync(path.join(repoRoot, "package.json"), path.join(toolRoot, "package.json"));
  copyFileSync(
    path.join(repoRoot, "lib", "redaction-ruleset.mjs"),
    path.join(toolRoot, "lib", "redaction-ruleset.mjs"),
  );
  const hookCopy = path.join(toolRoot, "hooks", "pre-commit");
  copyFileSync(path.join(repoRoot, "hooks", "pre-commit"), hookCopy);
  try {
    chmodSync(hookCopy, 0o755);
  } catch {
    // Permission bits may not apply on Windows; Git still invokes the hook file.
  }
  return toolRoot;
}

test("missing, corrupt, or invalid rules files fail closed before any commit is created", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const toolRoot = createTempToolRoot(tempDir);
    const hooksPath = path.join(toolRoot, "hooks");
    const repo = setupRepo(tempDir, env, "rules-repo");
    stageFile(repo, "safe.txt", "safe staged content\n", env);

    const rulesFile = path.join(toolRoot, "rules", "redaction-ruleset.v1.json");
    assert.equal(existsSync(rulesFile), false);
    const missing = commitWithHook(repo, hooksPath, "missing rules", { env });
    assert.notEqual(missing.status, 0);
    assert.ok(combinedOutput(missing).includes("rules_file_unreadable"));
    assert.equal(headSha(repo, env), null);

    writeFileSync(rulesFile, "{ corrupt", "utf8");
    const corrupt = commitWithHook(repo, hooksPath, "corrupt rules", { env });
    assert.notEqual(corrupt.status, 0);
    assert.ok(combinedOutput(corrupt).includes("rules_file_invalid_json"));
    assert.equal(headSha(repo, env), null);

    const sourceRules = JSON.parse(
      readFileSync(path.join(repoRoot, "rules", "redaction-ruleset.v1.json"), "utf8"),
    );
    const invalidRules = {
      ...sourceRules,
      rules: [
        {
          id: "cred.bad_regex",
          category: "credential",
          action: "reject",
          severity: "high",
          matcher: { type: "regex", pattern: "(" },
          message: "invalid regex sample",
        },
      ],
    };
    writeFileSync(rulesFile, JSON.stringify(invalidRules), "utf8");
    const invalid = commitWithHook(repo, hooksPath, "invalid rules", { env });
    assert.notEqual(invalid.status, 0);
    assert.ok(combinedOutput(invalid).includes("ruleset_invalid_contract"));
    assert.equal(headSha(repo, env), null);
  });
});

test("hook runs do not depend on or modify global git config", () => {
  withTempDir((tempDir) => {
    const fakeGlobal = path.join(tempDir, "fake-global.gitconfig");
    const originalContent =
      "[user]\n\tname = Global Synthetic\n\temail = global@example.invalid\n[core]\n\tautocrlf = false\n";
    writeFileSync(fakeGlobal, originalContent, "utf8");
    const env = isolatedEnv(tempDir, { GIT_CONFIG_GLOBAL: fakeGlobal });
    const secrets = syntheticSecrets();
    const repo = setupRepo(tempDir, env, "global-isolation-repo");
    stageFile(repo, "safe.txt", "safe content under fake global config\n", env);
    const safe = commitWithHook(repo, hookDir, "safe with fake global", { env });
    assert.equal(safe.status, 0, combinedOutput(safe));
    assert.ok(headSha(repo, env));
    assert.equal(readFileSync(fakeGlobal, "utf8"), originalContent);

    stageFile(repo, "secret.txt", "blocked " + secrets.aws + "\n", env);
    const blocked = commitWithHook(repo, hookDir, "blocked with fake global", { env });
    assert.notEqual(blocked.status, 0);
    assert.equal(readFileSync(fakeGlobal, "utf8"), originalContent);
    const configCheck = runGitResult(tempDir, ["config", "--file", fakeGlobal, "--get", "core.hooksPath"], {
      env,
    });
    assert.notEqual(configCheck.status, 0);
  });
});
