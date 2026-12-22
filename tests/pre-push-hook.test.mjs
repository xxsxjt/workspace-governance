import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
    cnIdCard: chunks(["999999", "20000101", "001", "X"]),
    studentLabeled: chunks(["学号", "：", "20261234"]),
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
  assert.equal(result.status, 0, "git command failed: " + args.join(" ") + "\n" + combinedOutput(result));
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

function createBareRemote(tempDir, env, name = "remote.git") {
  const remote = path.join(tempDir, name);
  mkdirSync(remote, { recursive: true });
  runGitOk(remote, ["init", "--bare", "-q"], { env });
  return remote;
}

function setupRepoWithRemote(tempDir, env, remote, name = "work") {
  const repo = initRepo(path.join(tempDir, name), env);
  runGitOk(repo, ["remote", "add", "origin", remote], { env });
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

function commitAll(repo, env, message) {
  runGitOk(repo, ["commit", "-q", "-m", message], { env });
  return runGitResult(repo, ["rev-parse", "HEAD"], { env }).stdout.trim();
}

function pushWithHook(repo, hooksPath, remoteRefspec, { env, extraArgs = [] } = {}) {
  return runGitResult(
    repo,
    ["-c", "core.hooksPath=" + hooksPath, "push", ...extraArgs, "origin", remoteRefspec],
    { env },
  );
}

function remoteHead(repo, ref, env) {
  const result = runGitResult(repo, ["ls-remote", "origin", ref], { env });
  if (result.status !== 0) return null;
  const line = result.stdout.trim().split(/\r?\n/)[0];
  if (!line) return null;
  return line.split(/\s+/)[0];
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
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "wsg-prepush-"));
  try {
    return fn(tempDir);
  } finally {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
  }
}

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
  const hookCopy = path.join(toolRoot, "hooks", "pre-push");
  copyFileSync(path.join(repoRoot, "hooks", "pre-push"), hookCopy);
  try {
    chmodSync(hookCopy, 0o755);
  } catch {
    // Permission bits may not apply on Windows; Git still invokes the hook file.
  }
  return toolRoot;
}

test("pre-push blocks pushed commits with synthetic credentials and PII without echoing secrets", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    stageFile(repo, "baseline.txt", "baseline safe content\n", env);
    commitAll(repo, env, "baseline");
    const initialPush = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(initialPush.status, 0, combinedOutput(initialPush));
    const baselineRemote = remoteHead(repo, "refs/heads/main", env);
    assert.ok(baselineRemote);

    const cases = [
      ["secrets/aws.txt", secrets.aws, "cred.aws_access_key"],
      ["secrets/jwt.txt", secrets.jwt, "cred.jwt"],
      ["secrets/openai.txt", secrets.openai, "cred.openai_key"],
      ["secrets/github.txt", secrets.github, "cred.github_token"],
      ["secrets/password.txt", secrets.passwordSample, "cred.password_assignment"],
      ["secrets/pem.txt", secrets.pem, "cred.private_key_pem"],
      ["secrets/freeform.txt", secrets.freeform, "cred.high_entropy_freeform"],
      ["secrets/cn-id.txt", secrets.cnIdCard, "pii.cn_id_card"],
      ["secrets/student-labeled.txt", secrets.studentLabeled, "pii.student_id_labeled"],
    ];
    for (const [filePath, secret] of cases) {
      stageFile(repo, filePath, "sample line\n" + secret + "\n", env);
    }
    commitAll(repo, env, "synthetic secrets");

    const blocked = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.notEqual(blocked.status, 0);
    assert.equal(remoteHead(repo, "refs/heads/main", env), baselineRemote);
    const output = combinedOutput(blocked);
    for (const [, , ruleId] of cases) {
      assert.ok(output.includes(ruleId), "expected rule id in output: " + ruleId);
    }
    assert.ok(output.includes("BLOCKED"));
    assert.ok(output.includes("pre-push: blocked"));
    assertNoEcho(output, secrets);
  });
});

test("pre-push scans only newly added lines for modified files and allows safe pushes", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    stageFile(repo, "history.txt", "line one\n" + secrets.aws + "\n", env);
    commitAll(repo, env, "pre-existing remote content");
    // Simulate pre-existing remote history that predates the hook.
    const seeded = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env, extraArgs: ["--no-verify"] });
    assert.equal(seeded.status, 0, combinedOutput(seeded));
    const seededRemote = remoteHead(repo, "refs/heads/main", env);
    assert.ok(seededRemote);

    writeRepoFile(repo, "history.txt", "line one\n" + secrets.aws + "\nline two safe\n");
    stageFile(repo, "notes/说明 file.md", "ordinary documentation line\n", env);
    commitAll(repo, env, "safe added lines only");
    const passed = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(passed.status, 0, combinedOutput(passed));
    assert.notEqual(remoteHead(repo, "refs/heads/main", env), seededRemote);
    assertNoEcho(combinedOutput(passed), secrets);

    stageFile(repo, "new-secret.txt", "brand new " + secrets.openai + "\n", env);
    commitAll(repo, env, "new file with secret");
    const blocked = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.notEqual(blocked.status, 0);
    const output = combinedOutput(blocked);
    assert.ok(output.includes("cred.openai_key"));
    assert.ok(output.includes("new-secret.txt"));
    assertNoEcho(output, secrets);
  });
});

test("pre-push allows package-lock integrity SRI hashes without weakening other checks", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    const digest = createHash("sha512").update("synthetic-lockfile-tarball").digest("base64");
    const lockfile = JSON.stringify(
      {
        name: "synthetic-package",
        lockfileVersion: 3,
        packages: {
          "node_modules/synthetic-dependency": {
            version: "1.0.0",
            integrity: "sha512-" + digest,
          },
        },
      },
      null,
      2,
    ) + "\n";
    stageFile(repo, "package-lock.json", lockfile, env);
    commitAll(repo, env, "lockfile with integrity hashes");

    const result = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(result.status, 0, combinedOutput(result));
    assert.equal(combinedOutput(result).includes("BLOCKED"), false);
    assert.ok(remoteHead(repo, "refs/heads/main", env));
  });
});

test("pre-push warns on placeholder values and deprecated placeholder syntax without blocking", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    const legacy = chunks(["[[WSG:", "local_path", ":", "abcd1234", "]]"]);
    const canonical = chunks(["__RKT_", "PATH", "_", "0123456789AB", "__"]);
    const content =
      "domain " +
      secrets.privateDomain +
      "\naddress " +
      secrets.internalIp +
      "\npath " +
      secrets.localPath +
      "\n" +
      secrets.codename +
      "\nlegacy " +
      legacy +
      "\ncanonical " +
      canonical +
      "\n";
    stageFile(repo, "config-notes.txt", content, env);
    commitAll(repo, env, "placeholder warnings only");

    const result = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(result.status, 0, combinedOutput(result));
    const output = combinedOutput(result);
    for (const ruleId of [
      "placeholder.private_domain",
      "placeholder.internal_ip",
      "placeholder.local_path",
      "placeholder.internal_codename",
    ]) {
      assert.ok(output.includes(ruleId), "expected placeholder warning: " + ruleId);
    }
    assert.ok(output.includes("WARN deprecated_placeholder"));
    assert.ok(output.includes("__RKT_<DOM|IP|PATH|CODE>_<12HEX>__"));
    assert.ok(output.includes("passed with"));
    assert.equal(output.includes("BLOCKED"), false);
    assertNoEcho(output, secrets);
    assert.ok(remoteHead(repo, "refs/heads/main", env));
  });
});

test("pre-push skips branch deletion and binary files without crashing or echoing content", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    commitAll(repo, env, "baseline");
    const baseline = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(baseline.status, 0, combinedOutput(baseline));

    runGitOk(repo, ["checkout", "-q", "-b", "feature"], { env });
    stageFile(repo, "feature.txt", "feature safe\n", env);
    commitAll(repo, env, "feature commit");
    const pushedFeature = pushWithHook(repo, hookDir, "HEAD:refs/heads/feature", { env });
    assert.equal(pushedFeature.status, 0, combinedOutput(pushedFeature));
    assert.ok(remoteHead(repo, "refs/heads/feature", env));

    const deleted = pushWithHook(repo, hookDir, ":refs/heads/feature", { env });
    assert.equal(deleted.status, 0, combinedOutput(deleted));
    assert.equal(remoteHead(repo, "refs/heads/feature", env), null);

    runGitOk(repo, ["checkout", "-q", "-"], { env });
    const binaryContent = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d]),
      Buffer.from(secrets.aws, "utf8"),
    ]);
    const binaryPath = writeRepoFile(repo, "assets/blob.bin", binaryContent);
    assert.ok(existsSync(binaryPath));
    runGitOk(repo, ["add", "--", "assets/blob.bin"], { env });
    commitAll(repo, env, "binary asset");
    const binaryPush = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(binaryPush.status, 0, combinedOutput(binaryPush));
    const output = combinedOutput(binaryPush);
    assert.ok(output.includes("skipped binary"));
    assert.ok(output.includes("assets/blob.bin"));
    assertNoEcho(output, secrets);
  });
});

test("pre-push fails closed when the rules file is missing, corrupt, or invalid", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    const toolRoot = createTempToolRoot(tempDir);
    const hooksPath = path.join(toolRoot, "hooks");
    const rulesFile = path.join(toolRoot, "rules", "redaction-ruleset.v1.json");

    stageFile(repo, "safe.txt", "safe content\n", env);
    commitAll(repo, env, "safe commit");
    assert.equal(existsSync(rulesFile), false);
    const missing = pushWithHook(repo, hooksPath, "HEAD:refs/heads/main", { env });
    assert.notEqual(missing.status, 0);
    assert.ok(combinedOutput(missing).includes("rules_file_unreadable"));
    assert.equal(remoteHead(repo, "refs/heads/main", env), null);

    writeFileSync(rulesFile, "{ corrupt", "utf8");
    const corrupt = pushWithHook(repo, hooksPath, "HEAD:refs/heads/main", { env });
    assert.notEqual(corrupt.status, 0);
    assert.ok(combinedOutput(corrupt).includes("rules_file_invalid_json"));
    assert.equal(remoteHead(repo, "refs/heads/main", env), null);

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
    const invalid = pushWithHook(repo, hooksPath, "HEAD:refs/heads/main", { env });
    assert.notEqual(invalid.status, 0);
    assert.ok(combinedOutput(invalid).includes("ruleset_invalid_contract"));
    assert.equal(remoteHead(repo, "refs/heads/main", env), null);

    // Restore the real rules and confirm the same repo can push when clean, then block secrets.
    copyFileSync(path.join(repoRoot, "rules", "redaction-ruleset.v1.json"), rulesFile);
    const okPush = pushWithHook(repo, hooksPath, "HEAD:refs/heads/main", { env });
    assert.equal(okPush.status, 0, combinedOutput(okPush));
    const pushed = remoteHead(repo, "refs/heads/main", env);
    assert.ok(pushed);

    stageFile(repo, "secret.txt", "blocked " + secrets.aws + "\n", env);
    commitAll(repo, env, "secret commit");
    writeFileSync(rulesFile, "{ corrupt again", "utf8");
    const blocked = pushWithHook(repo, hooksPath, "HEAD:refs/heads/main", { env });
    assert.notEqual(blocked.status, 0);
    assert.ok(combinedOutput(blocked).includes("rules_file_invalid_json"));
    assert.equal(remoteHead(repo, "refs/heads/main", env), pushed);
    assertNoEcho(combinedOutput(blocked), secrets);
  });
});

test("--no-verify bypasses the pre-push client hook as documented while a normal push is blocked", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    commitAll(repo, env, "baseline");
    assert.equal(pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env }).status, 0);
    const baseline = remoteHead(repo, "refs/heads/main", env);

    stageFile(repo, "secret.txt", "bypass sample " + secrets.aws + "\n", env);
    commitAll(repo, env, "secret commit");
    const blocked = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.notEqual(blocked.status, 0);
    assert.equal(remoteHead(repo, "refs/heads/main", env), baseline);
    assertNoEcho(combinedOutput(blocked), secrets);

    const bypassed = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", {
      env,
      extraArgs: ["--no-verify"],
    });
    assert.equal(bypassed.status, 0, combinedOutput(bypassed));
    assert.notEqual(remoteHead(repo, "refs/heads/main", env), baseline);
  });
});

test("pre-push allowlist exempts only exact path and rule id and invalid allowlist fails closed", () => {
  withTempDir((tempDir) => {
    const env = isolatedEnv(tempDir);
    const secrets = syntheticSecrets();
    const remote = createBareRemote(tempDir, env);
    const repo = setupRepoWithRemote(tempDir, env, remote);
    stageFile(repo, "baseline.txt", "baseline safe\n", env);
    commitAll(repo, env, "baseline");
    assert.equal(pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env }).status, 0);

    const allowlist = {
      schema_version: "1.0.0",
      allowlist_version: "1.0.0",
      entries: [
        {
          path: "allowed/aws.txt",
          rule_id: "cred.aws_access_key",
          reason: "Synthetic fixture for exact allowlist verification",
          expires_at_utc: "2099-01-01T00:00:00Z",
          approved_by: "actor:synthetic-owner",
        },
      ],
    };
    stageFile(repo, ".wsg-redaction-allowlist.json", JSON.stringify(allowlist, null, 2) + "\n", env);
    stageFile(repo, "allowed/aws.txt", "allowed sample " + secrets.aws + "\n", env);
    commitAll(repo, env, "allowlisted exact match");
    const allowedResult = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.equal(allowedResult.status, 0, combinedOutput(allowedResult));
    const afterAllowed = remoteHead(repo, "refs/heads/main", env);
    assert.ok(afterAllowed);
    assertNoEcho(combinedOutput(allowedResult), secrets);

    stageFile(repo, "other/aws.txt", "other path " + secrets.aws + "\n", env);
    commitAll(repo, env, "other path must block");
    const otherResult = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.notEqual(otherResult.status, 0);
    assert.equal(remoteHead(repo, "refs/heads/main", env), afterAllowed);
    const otherOutput = combinedOutput(otherResult);
    assert.ok(otherOutput.includes("BLOCKED rule=cred.aws_access_key"));
    assert.ok(otherOutput.includes("other/aws.txt"));
    assertNoEcho(otherOutput, secrets);

    runGitOk(repo, ["reset", "-q", "--hard", "HEAD~1"], { env });
    stageFile(repo, ".wsg-redaction-allowlist.json", "{ malformed-json", env);
    stageFile(repo, "other/aws.txt", "still " + secrets.aws + "\n", env);
    commitAll(repo, env, "malformed allowlist");
    const invalidResult = pushWithHook(repo, hookDir, "HEAD:refs/heads/main", { env });
    assert.notEqual(invalidResult.status, 0);
    assert.equal(remoteHead(repo, "refs/heads/main", env), afterAllowed);
    const invalidOutput = combinedOutput(invalidResult);
    assert.ok(invalidOutput.includes("fail-closed"));
    assert.ok(invalidOutput.includes("allowlist_invalid_json"));
    assertNoEcho(invalidOutput, secrets);
  });
});
