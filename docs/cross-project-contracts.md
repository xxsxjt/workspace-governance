# 跨项目纯格式契约（项目 2 唯一规则源）

> 状态：v1.1 N6 对齐定稿（2026-12-20）｜归属：项目 2「文件管理规范」｜契约目录：`schemas/`、`rules/`、`lib/`、`docs/`
>
> 本文说明跨项目接口契约的单一真源、文件路径、版本字段、兼容性承诺、变更流程，以及给 `bot-agent-cluster`（`xxsx-redact-kit` 与后续 `pi-memory-mcp` 改造）的复用方式。本仓库不实现真实保险库/账号库/记忆库，也不包含任何真实凭据、私域数据或真实个人信息。

## 1. 权威边界

- **项目 2 是跨项目纯格式契约的唯一规则源**。项目 3（隐私数据与调用：vault / 指纹查询实现）和项目 1（智能体集群打包、同步与脱敏执行器）只消费这些 Schema/规则文件，不得反向定义第二套规则或复制规则数据。
- 三层分离：
  - **规则（项目 2）**：`rules/redaction-ruleset.v1.json` + `schemas/*.schema.json`；
  - **凭据/高敏 PII 命中查询（项目 3）**：仅按 `schemas/fingerprint-query-contract.schema.json` 返回最小命中信息；
  - **执行/打包（项目 1）**：只读取项目 2 规则并执行 reject 熔断或 placeholder 替换。
- 契约文件不含敏感数据；所有示例、测试夹具均为运行时拼接的合成样本。

## 2. 契约与规则文件清单

| 文件（仓库相对路径） | 类型 | 版本字段 | 用途 |
| --- | --- | --- | --- |
| `schemas/tool-catalog.schema.json` | JSON Schema Draft 2020-12 | 规范字段 `schema_version: "1.0.0"`（字符串 SemVer）；迁移窗口内兼容 legacy alias `schemaVersion: 1`（二选一、互斥） | 统一工具目录 `tool-catalog.json` 对外契约，完整保留 `xxsx-cluster-kit` 既有约束 |
| `schemas/redaction-ruleset.schema.json` | JSON Schema Draft 2020-12 | 顶层 `schema_version: "1.0.0"`、`ruleset_version: "1.0.0"`（SemVer） | 统一脱敏规则集格式；约束 reject / placeholder 双轨、匹配器、`__RKT_...__` 占位符语法与本地映射表策略 |
| `rules/redaction-ruleset.v1.json` | 规则数据（唯一真源） | `schema_version: "1.0.0"`、`ruleset_version: "1.0.0"` | 统一脱敏规则数据；`pre-commit` / `pre-push` 钩子与各消费方必须直接读取本文件 |
| `schemas/fingerprint-query-contract.schema.json` | JSON Schema Draft 2020-12 | 每条记录含 `schema_version: "1.0.0"`、`contract_version: "fingerprint-query-v1"` | 项目 3 本地指纹查询的 request / response / error / audit 抽象契约（零明文） |
| `schemas/memory-session-read-contract.schema.json` | JSON Schema Draft 2020-12 | 每条记录含 `schema_version: "1.0.0"`、`contract_version: "memory-session-read-v1"` | 记忆分层与 `session_read` 分级读取契约，默认 `redacted` |
| `lib/redaction-ruleset.mjs` | 零第三方依赖实现 | 读取 `schema_version` / `ruleset_version` | 规则集结构与编译校验、扫描器、占位符格式与旧格式诊断、受控白名单校验（钩子与测试共用） |
| `lib/memory-session-read-contract.mjs` | 零第三方依赖实现 | 同上记忆契约版本 | `session_read` 请求校验/归一化（默认 `redacted`）与响应内容拒绝项扫描 |
| `hooks/pre-commit` | 可执行 Node ESM 钩子 | 复用 `ruleset_version` / `schema_version` | 全局 `core.hooksPath` 提交前拦截脚本（扫描暂存区，仅防手滑） |
| `hooks/pre-push` | 可执行 Node ESM 钩子 | 复用 `ruleset_version` / `schema_version` | 全局 `core.hooksPath` 推送前拦截脚本（扫描待推送新增提交的新增行/新文件，仅防手滑） |
| `docs/git-pre-commit-hook.md` | 文档 | — | `pre-commit` / `pre-push` 行为、白名单、`--no-verify` 限制与 GitHub 服务端兜底、启用/灰度/回滚命令（待主人拍板后执行） |

### 2.1 `tool-catalog` 向后兼容与迁移策略

- `schemas/tool-catalog.schema.json` 完整保留 `xxsx-cluster-kit/tool-catalog.schema.json` 的既有语义：
  - `placement` 必填且 `discoverableByDefault: true`、`permissionLocked: false`、四个标签 `core` / `shared` / `domain` / `opt-in` 必需；
  - 每个工具保留 `delegateInstaller` 条件约束：出现时必须有 `constraint: "CONFIG_OVERRIDE_FORBIDDEN"`，且 `enabled: false`、`entry: null`、`args`/`requiresExternal`/`deprecatedPaths` 为空；
  - `writeSwitch.defaultEnabled: false`、`defaultState: "readonly"` 为常量；
  - 其余字段、枚举、`additionalProperties: false` 与既有 Schema 一致。
- **规范版本字段**：`schema_version: "1.0.0"`（字符串 SemVer）。新建或迁移后的 `tool-catalog.json` 必须使用该字段。
- **过渡兼容（legacy alias）**：现有 `xxsx-cluster-kit/tool-catalog.json` 仍使用数字 `schemaVersion: 1`；在迁移窗口内 Schema 将其作为**已弃用的 legacy alias** 接受，保证现有 5 个工具无需改写即可继续通过校验。`schema_version` 与 `schemaVersion` 互斥且必须二选一：同时出现、同时缺失或取值不符均被 Schema 拒绝。
- **后续项目 1 对齐**：Wave 2 由项目 1 将 `tool-catalog.json` 顶层迁移为 `schema_version: "1.0.0"`（并同步 `sync.mjs` / `installer` 读取逻辑），完成后在下一版 Schema 移除 legacy alias `schemaVersion`。
- **同一仓库不双轨**：跨项目契约统一使用字符串 `schema_version: "1.0.0"`；仓库内既有的内部治理记录格式（`schemas/inventory-summary.schema.json` 与 `wsg-secondary-index` 输出）保留历史 `schemaVersion: 1`，已明确归类为**内部 legacy 记录格式**，不属于跨项目契约、不对项目 1/3/4 暴露，后续如需变更另行版本化迁移。
- 后续若需破坏性升级，必须先新增版本化 Schema 与转换说明，再迁移消费者；不得直接收紧 v1 约束。

### 2.2 版本字段统一规则（N6）

- 所有跨项目契约文件的顶层版本字段统一为字符串 SemVer `"1.0.0"`：`schema_version: "1.0.0"`（规则集另含 `ruleset_version: "1.0.0"`，指纹/记忆契约另含 `contract_version`）；白名单文件同样使用 `schema_version: "1.0.0"`。
- 不再新增数字 `schema_version` / `schemaVersion: 1` 的跨项目契约；唯一保留的数字兼容项是 `tool-catalog` 的 legacy alias `schemaVersion: 1`（迁移窗口限定，见 §2.1）与内部治理记录格式（见 §2.1 末条）。

## 3. 统一脱敏规则集（reject 与 placeholder 双轨）

### 3.1 两类动作与边界

- **`reject`（高敏拒写，fail-closed，绝不替换/还原）**：仅允许 `category` 为 `credential` 或 `pii`。命中即拒绝提交/打包，不生成占位符，不保留原文，不回显命中明文。
  - 凭据覆盖面：密码/Token/API Key 赋值形态、`Authorization` 头、`Bearer` 令牌、`Cookie` 头、PEM 私钥、GitHub token（`ghp_` 等与 `github_pat_`）、OpenAI 风格 `sk-`、AWS `AKIA` / `ASIA` 访问密钥、JWT（`eyJ` 三段式）、以及无关键词/无分隔符的自由格式高熵密钥（独立检测器）。
  - 高敏 PII 覆盖面（至少）：居民身份证件号形态（`pii.cn_id_card`）、带标签学号/学生证号（`pii.student_id_labeled`、`pii.student_card_labeled`）、无标签学号数字串启发式（`pii.student_id_bare`）。
- **`placeholder`（可逆占位符，仅非凭据配置类敏感项）**：仅允许 `category` 为 `private_domain`、`internal_ip`、`local_path`、`codename`。命中只产生安全告警（不阻断提交），由需要脱敏执行的工具按占位符语法替换。
- 规则数据字段：每条规则含 `id`、`category`、`action`、`severity`、`matcher`（`type: "regex"` 或 `type: "high_entropy_token"` + `params`）、`message`；顶层含 `schema_version`、`ruleset_version`。`message` 为静态说明文本且禁止 `$` / `{` / `}` 模板语法，不得回显明文或变量。Schema 通过条件约束强制 reject/placeholder 与类别配对。

### 3.2 自由格式高熵密钥检测器（零第三方依赖）

- 检测器参数（位于规则数据中）：候选 Token 长度 32–512；Shannon 熵 ≥ 4.2 bit/字符；不同字符数 ≥ 12；必须同时包含小写字母、大写字母、数字；排除纯十六进制串（避免 Git SHA/摘要哈希误报）与 UUID。
- 阈值调校目标：正常代码、文档、长标识符、十六进制哈希、UUID 不触发；连续随机 base62/base64 形态（无关键词、无分隔符）触发。
- 已知残余风险（如实记录，不夸大保证）：
  - 纯十六进制高熵密钥、纯大写 Base32/仅字母数字两类字符的密钥可能漏报（由 `AKIA`/`sk-`/JWT/赋值规则或项目 3 指纹查询兜底）；
  - 超长无空格 Base64 数据块（如内联媒体）可能误报；
  - 二进制文件由钩子按策略跳过，嵌入二进制的密钥不在钩子扫描范围。
- 规则数据是唯一真源；任何消费方不得复制调整后的阈值。

### 3.3 占位符语法与本地映射表契约（N6 对齐）

- **规范占位符语法**：`__RKT_<DOM|IP|PATH|CODE>_<12HEX>__`（抗碰撞、词法安全，与 `xxsx-redact-kit` 完全一致）。
  - 类别标签映射（`placeholder_syntax.kind_tags`）：`private_domain` → `DOM`、`internal_ip` → `IP`、`local_path` → `PATH`、`codename` → `CODE`；
  - 机器正则（`placeholder_syntax.token_pattern`）：`__RKT_(?:DOM|IP|PATH|CODE)_[0-9A-F]{12}__`；
  - `12HEX` 为 12 位大写十六进制（48 bit），由消费方以带密钥派生（`xxsx-redact-kit` 使用 `HMAC-SHA256(pack_key, "<KIND>\0<明文>")` 前 6 字节大写 hex）以避免碰撞并防止离线字典反推；
  - `__RKT_` 前缀为保留命名空间：输入中已存在 `__RKT_...__` 形状的 token 时，脱敏执行器必须拒绝打包（防二次打包/伪造混淆）。
- **旧格式弃用与迁移说明**：`[[WSG:{category}:{token}]]` 已弃用，不再作为新输出格式；Schema 与规则数据仅保留 `legacy_template` 字段用于迁移诊断。`pre-commit` / `pre-push` 对旧格式只输出 `WARN deprecated_placeholder`（不阻断）；历史本地映射表/旧包若仍需还原，只能在本地临时迁移窗口按旧 token 查表，不得再生成新的旧格式 token；迁移完成后旧格式说明将在下一版本移除。
- 本地映射表契约（仅在本地临时区保存，**不入 Git、不同步、不上传**）：
  - 存储范围 `local_temporary_only`，`committed: false`；建议临时目录权限仅当前用户可读写，任务完成后按治理流程清理；
  - 字段至少包含 `placeholder`、`category`、`original`、`created_at_utc`、`ruleset_version`，可选 `session_ref`；
  - 仅 `placeholder` 规则类别允许进入映射表；`reject` 类别（凭据/高敏 PII）永远不得进入映射表或被还原。

## 4. 项目 3 指纹查询契约（抽象、无明文返回）

- `schemas/fingerprint-query-contract.schema.json` 仅定义纯格式契约，不实现/连接真实 vault、账号库或密钥库；仓库中不出现任何真实密钥与真实存储路径。
- **request**：只允许携带本地 opaque 引用（`opaque_ref`，`fp:` 前缀）或带本地密钥句柄的 HMAC 指纹（`local_hmac`：算法固定 `HMAC-SHA-256`、`key_handle_ref` 为 `localkey:` opaque 引用、`hmac_digest` 为有限长度摘要）；必须带 `authorization_ref` 与 `category`。禁止明文字段、凭据值、裸哈希指纹库。
- **response**：只允许最小信息：`hit` 布尔、`category`、位置（`location_ref`、可选 `line` / `column`）、`count` / `match_count`、`result_privacy: "minimal_no_plaintext"`、`audit_ref`。`additionalProperties: false` 在所有层级拒绝 `plaintext`、`raw_hash`、`snippet`、`fingerprint_database` 等非法字段；响应中不出现任何 HMAC 摘要、明文或可重建秘密的内容。
- **error**：`fail_closed: true` 为常量，错误仅含稳定 `error_class`、`error_code`（`WSG_E_FP_` 前缀）、`message_code`、时间与可选审计引用；错误类别包括无效请求、版本不支持、指纹不可用、查询被拒、缺少授权、HMAC 密钥不可用、主机身份失败、响应不安全、审计不可用、超时、内部错误。
- **audit**：只记录 `audit_id`、`request_id`、`category`、`decision`、`hit`、`match_count`、`actor_ref`、`timestamp_utc`、可选 `error_class`，不记录查询明文或原始输入。

## 5. 记忆分层与 `session_read` 分级读取契约（默认 `redacted`）

- `schemas/memory-session-read-contract.schema.json` 定义四层记忆与分级读取请求/响应：
  - 记忆层 `tier`：`global`（跨项目共享事实）、`domain`（领域/专员共享）、`personal`（个人/Bot 私有）、`session`（单会话临时上下文）。
  - 读取级别 `read_level`：`redacted`（默认）、`summary`、`full`。
- **默认 `redacted`**：请求缺失 `read_level` 时，零依赖归一化函数 `normalizeSessionReadRequest()` 会补全为 `redacted` 且返回 `default_applied: true`；显式 `redacted` 也是允许基线。
- **非 redacted 为显式升级**：`summary` / `full` 必须显式提供 `authorization`，包含 `authorization_ref`、`purpose_code`（`owner_review` / `task_repair` / `user_requested_read`）、`approved_by_ref`、未过期的 `expires_at_utc`，可选 `scope_ref`。缺失、非法、过期授权均被 Schema 与零依赖校验拒绝（非法升级 fail-closed）。
- **响应约束**：必须带 `tier`、`applied_read_level`、`default_applied`、`redaction_status`、`audit_ref`、`source_kind`/`tier`/`entry_ref` 等来源与层级元数据；`redacted` 级别下所有条目必须 `content_kind: "redacted"` 且 `redaction_status: "redacted"`；非 `redacted` 响应为 `authorized_projection`。响应字段封闭（`additionalProperties: false`），不允许 `raw_credential`、`raw_pii`、`plaintext` 等原始字段；返回正文前必须过滤原始凭据与高敏 PII，可用 `scanSessionReadResponseForRejectedContent()` 按统一规则集做拒绝项扫描。
- 本仓库不读取、不写入真实 `memories.jsonl`、会话库或任何私人记忆；只提供抽象契约、合成样本与纯函数校验。

## 6. 兼容性承诺与变更流程

1. **先改 Schema / 规则数据，再改实现与消费方**；Schema 是评审入口。
2. 新增字段必须可选或提供默认语义；禁止在未升版本时收紧既有必填/枚举/`additionalProperties` 约束。
3. 任何破坏性变更（删除字段、改变动作语义、收紧枚举、改变默认读取级别）必须新增版本化 Schema/规则文件（例如 `*.v2.json`）并保留旧版本，由主人/治理会话批准迁移。
4. 规则集版本遵循 SemVer：新增规则或阈值调整至少提升 `ruleset_version` 次版本/修订号，并在 `CHANGELOG` 或项目 2 报告中记录；消费方在包/审计中记录所用 `ruleset_version` 与 `schema_version`。
5. 每次修改后运行 `npm test`（含 Schema 编译、正反样本、`pre-commit` 与 `pre-push` 钩子端到端测试）。

## 7. 给 `bot-agent-cluster` 的复用说明

- **`xxsx-redact-kit`**：直接读取本仓库 `rules/redaction-ruleset.v1.json` 与 `schemas/redaction-ruleset.schema.json`，记录打包 manifest 中的 `schema_version` 与 `ruleset_version`；按 `action` 分流：
  - `reject`：命中凭据/高敏 PII 立即熔断拒打包并返回规则 ID/位置，不写占位符、不复刻明文；
  - `placeholder`：仅使用 `private_domain` / `internal_ip` / `local_path` / `codename` 的规范占位符语法 `__RKT_<DOM|IP|PATH|CODE>_<12HEX>__`（旧 `[[WSG:...]]` 已弃用），本地临时映射表按 §3.3 字段与不落库约束管理。
- **后续 `pi-memory-mcp` 改造**：`session_read` 默认使用 `read_level: "redacted"`，缺失时按默认处理；非 `redacted` 必须校验显式授权/用途字段；响应按 `memory-session-read-contract` 返回层级、来源、脱敏状态与审计引用，并对正文运行拒绝项扫描；记忆分层采用 `global` / `domain` / `personal` / `session`。
- **指纹查询对接**：`xxsx-redact-kit` 只需向项目 3 提交 `fingerprint-query-contract` 的 request（opaque 引用或本地 HMAC），读取 `hit` / `category` / 位置 / 计数，不要求也禁止返回明文或裸指纹库。
