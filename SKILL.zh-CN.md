[English](SKILL.md) | [简体中文](SKILL.zh-CN.md) | [小白与 AI 上手指南](docs/quickstart.zh-CN.md)

# Workspace Governance（模块化薄路由入口 · 简体中文）

> Agent Skills 协议标准加载入口为同目录 [`SKILL.md`](SKILL.md)；本文件为同步中文镜像，所有版本与协议字段以 `SKILL.md` 为准。

本框架定位为 **「Core 必选底线 + Optional 按需选配模块」** 的通用协作与工作区治理规范库。请将本页作为**薄路由总索引**：仅在命中对应触发条件时按需读取具体模块文档，避免未触发模块占用常驻上下文。接入 MCP 时可先调用 `wsg_get_policy(section="modules")` 读取宿主外置 `preferences_file` 的选配开关。

移动或删除文件只是按授权触发的有界动作，从不是治理目标本身；启用执行器前请先阅读 [架构定位与边界](docs/architecture.md)。

## 模块总索引（Core 必选 + Optional 选配）

| 模块名 | 分级 | 触发条件 | 对应文档 / 工具入口 |
| :--- | :---: | :--- | :--- |
| `workspace-topology` | **Core** | 多端项目布局、`project_groups` 关联、目录异味主动提议、完整路径与回滚句柄交付、纠偏沉淀与上游外置改造 | [通用六大行为规范](docs/agent-governance-rules.md)（[English](docs/agent-governance-rules.en.md)） · `wsg_get_policy` |
| `artifact-isolation` | **Core** | 新建/分类 8 类逻辑产物（临时、中间、交付、证据、回滚、缓存、私有索引、清单）与临时脚本三档分诊 | [产物生命周期与落点](docs/artifact-lifecycle.md) · [命名与分类判据](docs/naming-and-classification.md) |
| `repo-preflight` | **Core** | 任意公开/私有仓库 `git commit` / `git push` 前的泄密、产物越界与膨胀安检 | [仓库预检指南](docs/repo-preflight.zh-CN.md)（[English](docs/repo-preflight.md)） · `wsg-validate --repo` · `wsg_repo_preflight` |
| `managed-write-and-tidy` | **Core** | 授权范围内的文档锁写、多文件原子批量写、或有界迁移与回滚（`plan -> apply -> rollback`） | [通用 stdio MCP 指南](docs/mcp-server.md)（[English](docs/mcp-server.en.md)） · `wsg_managed_write*` · `wsg-tidy` |
| `bounded-scanner` | **Core** | 只读控 Token 扫盘、两阶段重复簇审查（`REVIEW_ONLY`）、截断覆盖率报告与源码外索引输出 | [安全扫盘说明](docs/scanner.md)（[English](docs/scanner.en.md)） · `wsg-scan` · `wsg_scan` |
| `milestone-waterline` | **Optional** | 新建项目、规划完整版本里程碑（`v0.1` / `MVP`）或跨多模块功能阶段（防偏科水位线与 Gate 1/2 零容忍反敷衍） | [里程碑水位线规范](docs/modules/milestone-waterline.md)（[English](docs/modules/milestone-waterline.en.md)） |
| `project-handoff` | **Optional** | 多轮/长期项目交接、新会话接续基线恢复或构建源迁移 | [项目交接规范](docs/modules/project-handoff.md)（[English](docs/modules/project-handoff.en.md)）· [HANDOFF 模板](docs/modules/HANDOFF.template.md) |
| `human-gui` | **Optional** | 普通用户需要零 AI 的 `127.0.0.1` 本地浏览器控制台做检索、复核与一键回滚 | [本地人类控制台](docs/human-gui.md)（[English](docs/human-gui.en.md)） · `wsg-ui` |
| `vault-credential-contract` | **Optional** | 通过本机受控凭据库适配器发起无明文外部服务调用 | [非明文凭据使用](docs/credential-use.md) · [Vault Schema](schemas/vault-adapter-contract.schema.json) |
| `enterprise-controls` | **Optional** | RBAC 角色映射、哈希审计链、保留期/法务冻结与 SLO 摘要 | [企业控制骨架](docs/enterprise-controls.md) |
| `platform-profiles` | **Optional** | 涉及特定操作系统或 Downloads 收件箱边界约束时 | [Windows](profiles/windows.md) · [Linux Server](profiles/linux-server.md) · [Downloads](scenarios/downloads.md) |

## 首次接入（单一事实源）

首次将本仓库接入当前 Agent 时，将其视为**唯一事实源**：仅在当前 Agent 的持久自动加载指令中登记指向本仓库的路径指针，**严禁复制/拷贝正文到 Agent 私有目录**，且仅配置当前收到请求的 Agent（详见 [Agent 首次接入指南](docs/agent-onboarding.md)）。

## Core 必选底线（常驻生效）

1. **先定范围再只读盘点**：确认 `authorized_roots`、链接/重解析点与隐私边界；默认不跟随软链接/联接点越界，路径存在不等于拥有权限。
2. **先提议与演练，再经确认执行**：主动嗅探异味只做提议，未经确认绝不擅自物理迁移或删除；有界变更须绑定 dry-run 摘要（`plan_sha256`），收尾附完整绝对路径对照与回滚句柄。
3. **Downloads 根目录特别边界**：全根目录列举或检索仅限本地隐私管家 Agent 在受信任渠道且任务明确授权全根范围时执行；其他 Agent/非受信任渠道不得枚举或搜索 Downloads 根目录，只可操作任务明确给出的精确子路径，且路径本身不等于读取或外发正文的授权（详见 [Downloads 场景](scenarios/downloads.md)）。
4. **凭据零明文底线**：绝不将密钥、Token、Cookie 写入模型上下文、公开索引、日志或示例文件；无已部署本地适配器时如实标为“规范已定义、部署未验证”。
5. **推仓安检与用户辅导**：推仓前必跑 `wsg-validate --repo`；辅导普通用户时遵循 [小白上手指南](docs/quickstart.zh-CN.md)——先翻译术语，每次先说清「改没改盘 / 具体路径 / 如何回滚」，绝不教用户关闭安全门禁。

## 其他参考文档

- [治理模型](docs/governance-model.md) · [索引权威性与新鲜度](docs/index-freshness-and-authority.md) · [成熟度与验收指标](docs/maturity-criteria.md) · [逐步执行清单](docs/implementation-plan.md)
- [宿主常驻触发模板](adapters/examples/host-triggers/AGENTS-snippet.zh-CN.md)（[English](adapters/examples/host-triggers/AGENTS-snippet.md)） · [普通用户入口](docs/user-guide.md)（[English](docs/user-guide.en.md)）
