# Git 客户端钩子（`pre-commit` / `pre-push`）部署与回滚说明

> 状态：方案与脚本已交付；**本轮未执行任何全局启用**，也未写入任何现有仓库的 `.git/hooks`。启用必须等待主人验收拍板，并在主分支合并回 canonical 主仓后使用稳定路径。

## 1. 目标与边界

- **脚本**：
  - `hooks/pre-commit`（Node.js ESM，可执行文件，`#!/usr/bin/env node`）：提交前扫描暂存区；
  - `hooks/pre-push`（Node.js ESM，可执行文件，`#!/usr/bin/env node`）：推送前扫描待推送的新增提交。
- **共享实现与唯一真源**：共享实现位于 `lib/redaction-ruleset.mjs`，规则唯一真源为 `rules/redaction-ruleset.v1.json`；两个钩子只读取该规则文件，不复制规则数据。
- **运行时依赖**：仅 Node.js >= 20 内置模块与 `git` 可执行文件；不 import 仓库 npm 依赖（`ajv` 等只用于测试）。
- **用途**：本机所有仓库在 `git commit` / `git push` 前拦截凭据/高敏 PII 被误提交或误推送；它是**防手滑**的本地防线，不防恶意本机用户或恶意进程。
- **重要安全边界（必须如实理解）**：
  - **客户端钩子只防手滑，`git commit --no-verify` / `git push --no-verify` 都可以绕过**；本方案不声称、不尝试阻止 `--no-verify`，也不通过修改 Git 配置来“强制”；
  - **真正的安全网是服务端兜底**：在 GitHub 私有仓启用 **secret scanning + push protection**（并配合分支保护 / 必需检查），即使本地钩子被绕过或缺失，服务端仍会拦截含已知凭据的推送并告警；本地钩子不能替代服务端保护；
  - 本机其他进程、直接写 `.git` 对象、或未安装钩子的环境都不在本钩子防御范围内；
  - 二进制文件按策略跳过内容扫描（见 §2.3 与 §3.3），嵌入二进制资产的秘密不由钩子发现；
  - 自由格式高熵检测器为启发式，存在已文档化的漏报/误报边界（见 `docs/cross-project-contracts.md` §3.2）。
- 所有规则拒绝项绝不在 stdout/stderr 回显命中明文或可重建片段；仅输出规则 ID、类别、严重度、文件路径、行/列号与静态安全提示。

## 2. `pre-commit` 扫描行为

### 2.1 扫描范围（以 index 为准）

- 钩子以 Git 暂存区（index）为唯一输入：
  - 已有 `HEAD` 时：`git diff --cached --name-only -z --diff-filter=ACMR --no-renames` 得到新增/修改/复制/重命名的暂存路径；
  - 初始提交（unborn `HEAD`）时：`git ls-files --stage -z` 的全部 stage 0 条目；
  - 通过 `git cat-file blob <index-sha>` 读取暂存 blob 内容，不读取工作区未暂存内容。
- 删除（`D`）不扫描；重命名按新路径内容扫描；含空格、Unicode、引号等路径使用 NUL 分隔参数数组，不经过 shell 拼接。
- 子模块 gitlink（mode `160000`）跳过；存在未合并 index 条目（stage != 0）时 fail-closed 阻断。
- 规则命中位置计算为暂存内容中的行号/列号（1 起始）。

### 2.2 拒绝与告警策略

- 任意 `reject` 规则命中（凭据/高敏 PII）：输出 `pre-commit: BLOCKED ...` 并以非零退出码（1）拒绝提交。
- 任意 `placeholder` 规则命中（私域域名、内网 IP、本机/项目路径、内部代号）：输出 `pre-commit: WARN ...` 告警，但**不阻断提交**（退出码 0）。
- 规范占位符 token `__RKT_<DOM|IP|PATH|CODE>_<12HEX>__` 词法安全、不会触发阻断；旧格式 `[[WSG:{category}:{token}]]` 已弃用，命中时仅输出 `pre-commit: WARN deprecated_placeholder ...`（不阻断，提示迁移到 `__RKT_...__`）。
- 未命中或仅告警时退出码 0。

### 2.3 二进制与边界处理

- 在文件前 8192 字节内检测到 NUL 字节即判定为二进制：跳过内容扫描，输出 `pre-commit: INFO skipped binary ...`（只包含路径），不崩溃、不回显内容；提交可继续（已知限制：二进制内秘密不由本钩子覆盖）。
- 非 UTF-8 文本按 UTF-8 解码扫描；规则匹配均为数据驱动，无第三方依赖。

### 2.4 fail-closed 条件

以下任一项失败均输出 `pre-commit: blocked (fail-closed): <安全错误码>` 并退出 1，不继续提交：

- 规则文件缺失、不可读、JSON 损坏、Schema 结构/语义非法（含非法正则、零长度正则、非法动作/类别配对、未知匹配器、占位符模板不是 `__RKT_<DOM|IP|PATH|CODE>_<12HEX>__`）；
- 受控白名单文件（仓库根 `.wsg-redaction-allowlist.json`）存在但非法：未知字段、不是对象、版本非法、通配符路径、绝对路径、`..`、未知规则 ID、重复条目、缺少/过短理由、缺少/非法/已过期到期时间；
- 读取 index 或暂存 blob 的 git 命令失败、未合并 index 条目、index 条目缺失。

错误路径只输出白名单内的安全错误码，不输出底层异常消息、文件内容或规则/匹配片段。

## 3. `pre-push` 扫描行为

### 3.1 输入与待扫描提交范围

- Git 通过 stdin 传入多行记录，每行格式为 `<local_ref> <local_sha> <remote_ref> <remote_sha>`（以空白分隔）；格式非法时 fail-closed 阻断。
- 删除远端分支/标签时 `local_sha` 为全零（如 40 个 `0`）：直接跳过，不扫描也不阻断。
- 对每个待推送引用计算新增提交范围（按从旧到新扫描）：
  - 更新已有远端引用（`remote_sha` 非零）：`git rev-list <local_sha> --not <remote_sha>`；
  - 新建远端引用（`remote_sha` 全零）：`git rev-list <local_sha> --not --remotes`，只扫描尚未存在于远端跟踪引用的提交；
  - 若提交范围无法解析（如远端对象缺失），fail-closed 阻断。
- 对范围内每个提交与其第一父提交（根提交则对比空树）做 diff，仅扫描**新增内容**：
  - 新增文件（`A`）：扫描该提交中文件全文；
  - 修改文件（`M`）：仅扫描 diff 中新增的文本行（`+` 行，按新文件行号定位），不重扫历史已有行；
  - 删除（`D`）不扫描；重命名按 `--no-renames` 视为新增路径全文扫描；子模块 gitlink（非 blob）跳过。
- 路径含空格、Unicode 时通过参数数组传递，不拼 shell；二进制文件（前 8192 字节含 NUL）跳过内容扫描并输出 `pre-push: INFO skipped binary ...`。

### 3.2 拒绝、告警与 fail-closed

- 任意 `reject` 规则命中：输出 `pre-push: BLOCKED rule=... commit=... file=... line=... column=...` 并退出 1 拒绝推送，远端引用保持不变；绝不回显命中明文。
- 任意 `placeholder` 规则命中：仅 `pre-push: WARN ...` 告警，不阻断推送。
- 旧格式 `[[WSG:{category}:{token}]]` 命中：仅 `pre-push: WARN deprecated_placeholder ...` 告警，提示迁移到 `__RKT_<DOM|IP|PATH|CODE>_<12HEX>__`，不阻断。
- 规范 `__RKT_...__` 占位符 token 不会触发阻断或告警。
- 规则文件缺失/不可读/JSON 损坏/契约非法、白名单非法或过期、git 读取提交/diff/blob 失败、stdin 格式非法，均输出 `pre-push: blocked (fail-closed): <安全错误码>` 并退出 1。
- 与 `pre-commit` 共用同一受控白名单（仓库根 `.wsg-redaction-allowlist.json`，精确相对路径 + 精确规则 ID）。

### 3.3 `--no-verify` 限制

- `git push --no-verify` 可完全跳过 `pre-push` 钩子；本方案不声称、不尝试阻止该行为，也不通过改 Git 配置“强制”。测试专门验证了该已文档化限制。
- 因此本地钩子只能防手滑；服务端必须在 GitHub 私有仓启用 **secret scanning + push protection** 作为真正兜底（见 §1 与 §7）。

## 4. 受控白名单（精确路径 + 规则 ID）

- 固定读取目标仓库根目录的 `.wsg-redaction-allowlist.json`（可用仓库本地受审文件提交）；**不提供环境变量关闭扫描或通配全部规则的开关**。
- 白名单只对**精确相对路径 + 精确规则 ID**生效；不支持 `*` / `?` / `[]` / `{}` 通配、绝对路径或目录级豁免；其他路径或其他规则仍正常拦截/告警。
- 顶层字段：`schema_version: "1.0.0"`、`allowlist_version`（SemVer）、`entries`（数组，最多 1000 条）。
- 每条 `entries` 必须包含：
  - `path`：仓库相对 POSIX 路径（不含反斜杠、不以 `/` 开头、不含盘符、无 `.`/`..`/空段、无通配符）；
  - `rule_id`：必须存在于规则集；
  - `reason`：至少 8 个字符且无控制字符的说明；
  - `expires_at_utc`：ISO-8601 时间且必须晚于当前时间（过期条目按 fail-closed 阻断）；
  - 可选 `approved_by`（建议 `actor:` 引用）。
- 示例：

```json
{
  "schema_version": "1.0.0",
  "allowlist_version": "1.0.0",
  "entries": [
    {
      "path": "tests/fixtures/synthetic-student-sample.txt",
      "rule_id": "pii.student_id_bare",
      "reason": "Synthetic fixture reserved for redaction rule tests",
      "expires_at_utc": "2099-01-01T00:00:00Z",
      "approved_by": "actor:synthetic-owner"
    }
  ]
}
```

- 白名单不能削弱 `--no-verify` 限制：任何有本机提交/推送权限的人都可以用 `--no-verify` 跳过钩子；白名单只用于已审计的合成夹具/误报，必须设到期时间并定期清理。

## 5. 本地自检与自动化测试（不修改全局配置）

在目标仓库暂存改动后，可直接运行：

```bash
node <WORKSPACE_GOVERNANCE_REPO>/hooks/pre-commit
```

`pre-push` 由 Git 通过 stdin 传参，通常用临时指定钩子路径的推送验证（不改全局配置）：

```bash
git -c core.hooksPath=<WORKSPACE_GOVERNANCE_REPO>/hooks push <remote> <refspec>
```

自动化端到端测试位于 `tests/pre-commit-hook.test.mjs` 与 `tests/pre-push-hook.test.mjs`，全部在 `os.tmpdir()` 的一次性临时 Git 仓库/裸仓（bare remote）内运行，显式隔离全局配置（`GIT_CONFIG_GLOBAL` 指向空设备、`GIT_CONFIG_NOSYSTEM=1`），并清理临时目录：

```bash
node --test tests/pre-commit-hook.test.mjs tests/pre-push-hook.test.mjs
```

`pre-push` 测试覆盖：拦截（合成凭据/PII）、放行（仅新增行/新文件）、不回显明文、占位符与旧格式仅告警、分支删除跳过、二进制跳过、白名单精确豁免与非法白名单 fail-closed、规则缺失/损坏/非法 fail-closed、`--no-verify` 绕过限制。

## 6. 启用、灰度与回滚（等待主人拍板后执行）

> 以下命令本轮**均未执行**。执行前提：本分支已合并到 canonical `workspace-governance` 主仓，主仓工作树干净，`<CANONICAL_REPO>/hooks/pre-commit` 与 `<CANONICAL_REPO>/hooks/pre-push` 存在且具备可执行权限，Node.js >= 20 与 Git 在 PATH 中。本文不写死本机绝对路径；实际 canonical 仓库绝对路径记录在项目 2 交付报告中。

### 6.1 记录原值（启用前必须）

```bash
git config --global --get core.hooksPath
```

若命令退出码为 0，记下输出值 `<ORIGINAL_HOOKS_PATH>`；若退出码为 1（未设置），标记为“原先未设置”。

### 6.2 全局启用（等待主人验收拍板）

在已合并的 canonical `workspace-governance` 主仓根目录执行（解析稳定绝对路径）：

```bash
WSG_HOOKS_PATH="$(git rev-parse --show-toplevel)/hooks"
test -x "$WSG_HOOKS_PATH/pre-commit"
test -x "$WSG_HOOKS_PATH/pre-push"
git config --global core.hooksPath "$WSG_HOOKS_PATH"
git config --global --get core.hooksPath
```

最后一条应输出 `$WSG_HOOKS_PATH` 对应的 canonical 主仓绝对路径。启用后所有本地仓库的 `pre-commit` 与 `pre-push` 将执行对应脚本（除非目标仓库用 `--no-verify` 或覆盖钩子）。

### 6.3 灰度验证（不触碰全局配置）

先在 canonical 主仓根目录解析稳定钩子路径（与 §6.2 相同，后续命令假定 `WSG_HOOKS_PATH` 已设置）：

```bash
WSG_HOOKS_PATH="$(git rev-parse --show-toplevel)/hooks"
```

在 `os.tmpdir()` 下的一次性临时仓库验证拦截/放行：

```bash
TMP_REPO="$(mktemp -d)"
git -C "$TMP_REPO" init -q
git -C "$TMP_REPO" config user.name "synthetic-test"
git -C "$TMP_REPO" config user.email "synthetic-test@example.invalid"
printf 'safe content\n' > "$TMP_REPO/safe.txt"
git -C "$TMP_REPO" add safe.txt
git -C "$TMP_REPO" -c core.hooksPath="$WSG_HOOKS_PATH" commit -q -m "safe fixture"
# 该命令应成功；随后在临时仓库中用运行时拼接的合成样本暂存并尝试提交，应被拦截（见 tests/pre-commit-hook.test.mjs，文档不写完整示例秘密）
```

验证规则缺失/白名单非法/二进制/推送拦截等场景可直接运行仓库测试套件（完整套件为 `npm test`）：

```bash
node --test tests/pre-commit-hook.test.mjs tests/pre-push-hook.test.mjs
```

验证结束后清理临时仓库（若未自动清理）：

```bash
rm -rf "$TMP_REPO"
```

### 6.4 一键回滚（恢复启用前状态）

若启用前 `git config --global --get core.hooksPath` 返回了原值：

```bash
git config --global core.hooksPath "<ORIGINAL_HOOKS_PATH>"
git config --global --get core.hooksPath
```

若启用前原先未设置（`--get` 退出码 1）：

```bash
git config --global --unset core.hooksPath
git config --global --get core.hooksPath
```

`--unset` 后 `--get` 应无输出且退出码 1。回滚不修改任何仓库的 `.git/hooks`、不修改分支历史、不删除规则文件。

## 7. 已知限制与 GitHub 服务端兜底

- **`--no-verify` 可绕过客户端钩子**（`commit --no-verify` 与 `push --no-verify` 均适用）；钩子不防恶意，只防手滑。
- **真正安全网是 GitHub 私有仓启用 secret scanning + push protection**：服务端在收到推送时扫描已知凭据/密钥并在 push protection 命中时拒绝推送；建议同时启用分支保护与必需检查，避免本地钩子被绕过或未安装时失守。仓库内的本地规则集负责合成/自定义模式与高敏 PII，服务端 secret scanning 负责已知凭据模式，两者互补而非互相替代。
- `placeholder` 仅告警不阻断（设计选择：可逆、非凭据类，保留正常提交流转，交由脱敏执行环节处理）；规范占位符语法为 `__RKT_<DOM|IP|PATH|CODE>_<12HEX>__`，旧 `[[WSG:...]]` 仅作迁移告警。
- 二进制跳过内容扫描；纯十六进制/低字符类多样性自由格式密钥可能漏报；超长 Base64 数据可能误报；`pre-push` 只扫描新增提交的新增行/新文件，不追溯历史提交或未变更行。
- 白名单为仓库内文件，被篡改可被审查发现；白名单过期或格式非法时 fail-closed 阻断提交/推送。
- 全局 `core.hooksPath` 只对之后调用 Git 的仓库生效，不会追溯改变历史提交，也不会扫描已提交内容。
