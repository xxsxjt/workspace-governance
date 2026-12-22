---
name: workspace-governance
description: Modular collaboration and workspace governance framework ("Core mandatory baseline + Optional on-demand modules") covering workspace topology, artifact isolation, pre-push leak prevention, bounded managed writes, read-only scanning, and opt-in delivery standards such as milestone-waterline.
license: AGPL-3.0-only
compatibility: Works with Agent Skills-compatible systems; platform-specific operations require a matching profile and an authorized filesystem or remote-management tool.
metadata:
  version: "0.8.2"
---

# Workspace Governance (Thin Modular Router)

[English](SKILL.md) | [简体中文](SKILL.zh-CN.md) | [Beginner & AI Quickstart](docs/quickstart.md)

Use this Skill as a **thin router** into a modular governance framework built as **Core (mandatory baseline) + Optional (on-demand modules)**. Load only the module document whose trigger matches the current task so untriggered modules do not consume resident context. Check `wsg_get_policy(section="modules")` when an MCP server is configured to see which optional modules are enabled in the host's external `preferences_file`.

Moving or deleting files is only a separately authorized bounded action, never the definition of success. Read [the architecture boundary](docs/architecture.md) before treating any executor as a required path.

## Module Index (Core + Optional)

| Module | Tier | Trigger Condition | Doc / Entrypoint |
| :--- | :---: | :--- | :--- |
| `workspace-topology` | **Core** | Multi-end projects, folder layout, proactive smell proposals, path/rollback receipts, correction reflection, upstream customization | [Agent Governance Rules](docs/agent-governance-rules.en.md) ([简体中文](docs/agent-governance-rules.md)) · `wsg_get_policy` |
| `artifact-isolation` | **Core** | Creating/classifying artifacts (`temporary`, `intermediate`, `deliverable`, `evidence`, `rollback`, `cache`, `private_index`, `manifest`) or triaging temp scripts | [Artifact Lifecycle](docs/artifact-lifecycle.md) · [Naming & Classification](docs/naming-and-classification.md) |
| `repo-preflight` | **Core** | Before `git commit` or `git push` on any public/private repository | [Repo Preflight](docs/repo-preflight.md) ([简体中文](docs/repo-preflight.zh-CN.md)) · `wsg-validate --repo` · `wsg_repo_preflight` |
| `managed-write-and-tidy` | **Core** | Authorized doc edits, batch writes, or bounded file moves/rollback (`plan -> apply -> rollback`) | [MCP Server Guide](docs/mcp-server.en.md) ([简体中文](docs/mcp-server.md)) · `wsg_managed_write*` · `wsg-tidy` |
| `bounded-scanner` | **Core** | Read-only bounded directory inventory, duplicate review (`REVIEW_ONLY`), smell summary, isolated index export | [Scanner Guide](docs/scanner.en.md) ([简体中文](docs/scanner.md)) · `wsg-scan` · `wsg_scan` |
| `milestone-waterline` | **Optional** | Starting a new project, planning a full milestone (`v0.1` / `MVP`), or cross-module feature phase (anti-imbalance & Gate 1/2 anti-placeholder) | [Milestone Waterline](docs/modules/milestone-waterline.en.md) ([简体中文](docs/modules/milestone-waterline.md)) |
| `project-handoff` | **Optional** | Multi-turn / long-term project handoff, new-session baseline recovery, or build-source migration | [Project Handoff](docs/modules/project-handoff.en.md) ([简体中文](docs/modules/project-handoff.md)) · [HANDOFF Template](docs/modules/HANDOFF.template.md) |
| `human-gui` | **Optional** | Non-technical user wants a zero-AI `127.0.0.1` browser console for index/duplicate review and one-click plan/apply/rollback | [Human GUI](docs/human-gui.en.md) ([简体中文](docs/human-gui.md)) · `wsg-ui` |
| `vault-credential-contract` | **Optional** | Authorized non-plaintext service calls via a local vault-backed adapter | [Credential Use](docs/credential-use.md) · [Vault Schema](schemas/vault-adapter-contract.schema.json) |
| `enterprise-controls` | **Optional** | RBAC role mapping, hash audit chain, retention/legal hold, SLO summaries | [Enterprise Controls](docs/enterprise-controls.md) |
| `platform-profiles` | **Optional** | Host-specific OS or Downloads inbox constraints | [Windows](profiles/windows.md) · [Linux Server](profiles/linux-server.md) · [Downloads](scenarios/downloads.md) |

## First-use setup (single canonical source)

When the user first provides this Skill's path or repository URL to this Agent, treat that user-designated repository as the sole canonical source. Read this `SKILL.md` router and register only a stable pointer in a verified shared auto-loaded instruction entry if this Agent actually reads it; otherwise use this Agent's own auto-loaded global instructions. Do not copy/vendor the Skill or its references into an Agent-private skills/plugins/prompts directory. If a native loader requires such a directory, use only a verified pointer/stub or supported link to the canonical source; if it cannot load that source, explain the limitation rather than creating a duplicate. This onboarding applies only to the current Agent; do not configure other Agents unless the user separately asks. Follow [the persistent Agent onboarding procedure](docs/agent-onboarding.md) ([English](docs/agent-onboarding.en.md)).

## Core Baseline Rules (Always Active)

1. **Scope & proportional read-only inspection.** Verify explicit `authorized_roots`, link/mount status, and privacy boundaries before inspecting or changing anything. Never follow symlinks/junctions out of scope or infer authority from a path merely existing.
2. **Propose before mutating.** Proactive smell detection (`split_multi_end_siblings`, `artifact_boundary_leak`, `duplicate_or_zombie_dirs`, `index_or_pointer_drift`) is always read-only; physical moves, overwrites, or deletions require explicit approval bound to a dry-run plan digest (`plan_sha256`), before/after full path receipts, and a rollback handle.
3. **Downloads root restriction.** For a Downloads root, any inventory or search of the whole root—including a shallow direct-child listing—is restricted to the locally designated privacy-steward Agent operating on a model channel explicitly trusted by the machine's private policy, and only when the current task authorizes the whole-root scope. Recursive inventory must still have explicit bounds. Other Agents and non-trusted channels must not enumerate, search, glob, or recursively scan the root; they may inspect or operate only within an exact file path or concrete child-folder subtree supplied by the task, without enumerating or searching the root, parent, siblings, or undisclosed paths. Supplying the Downloads root alone does not authorize them to inventory it. A path alone does not authorize reading or sending file contents; any separately authorized content handling must still follow the data's privacy classification and current task scope.
4. **Zero-plaintext credential boundary.** Keep secret values out of model context, public indexes, logs, examples, and manifests. Only invoke vault-backed adapters through opaque references when deployed; otherwise report the capability as specified but not deployed.
5. **Pre-push & coaching hygiene.** Run `wsg-validate --repo <path>` (or `wsg_repo_preflight`) before pushing code. When coaching everyday users, follow [the Quickstart](docs/quickstart.md) ([简体中文](docs/quickstart.zh-CN.md)): translate jargon first, summarize changed files/paths/rollback in 3 plain points, and never advise bypassing safety gates.

## Additional References

- [Governance Model](docs/governance-model.md) · [Index Freshness & Authority](docs/index-freshness-and-authority.md) · [Maturity Criteria](docs/maturity-criteria.md) · [Implementation Plan](docs/implementation-plan.md)
- [Host Resident Trigger Snippets](adapters/examples/host-triggers/AGENTS-snippet.md) ([简体中文](adapters/examples/host-triggers/AGENTS-snippet.zh-CN.md)) · [User Guide](docs/user-guide.en.md) ([简体中文](docs/user-guide.md))
- Portable schemas live under [schemas/](schemas/) (including `governance-policy.schema.json`); incompatible schema changes require a new versioned `$id` and migration note.
