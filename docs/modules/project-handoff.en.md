[English](project-handoff.en.md) | [简体中文](project-handoff.md)

# Project Handoff (Multi-Turn & Long-Term Project Continuation Standard)

> Module Tier: **Optional (on-demand handoff standard)** | Policy Switch: `modules.optional["project-handoff"]` (query via `wsg_get_policy(section="modules")` or override in an external `preferences_file`)

This module defines the standard structure and hard rules for a project-root `HANDOFF.md` in multi-turn or long-term projects. It prevents a new session from picking the wrong baseline by version number, modification time, or side-path trial-and-error, and prevents the only build source from living indefinitely in a temporary directory.

---

## 1. Trigger Boundary

- **Mandatory trigger**: Multi-turn or long-term projects (continued across sessions or Agents), new-session takeover, baseline or build-source changes, a rejected candidate that must stay documented, or side-path investigation that changes the continuation baseline.
- **Do not trigger**: One-off small scripts, single-turn local fixes, or pure Q&A.

---

## 2. Five Required Anchors

`HANDOFF.md` must contain the following five anchors and make them directly discoverable to a new session. Missing any one of them means the handoff is incomplete:

| # | Required Anchor | Minimum Content |
| :---: | :--- | :--- |
| 1 | **Single continuation baseline** | Name/path and read-write status of the only valid continuation baseline; state that version numbers, modification times, or automatic scoring must not be used to pick a baseline. |
| 2 | **Real build-source absolute paths** | Absolute paths of scripts, inputs, and tools required to regenerate deliverables, plus rebuild limits; if a temporary directory is still required, record an explicit migration/archival plan. |
| 3 | **Rejected examples / historical directory dispositions** | Table classifying every rejected candidate, intermediate draft, and historical snapshot, with usage restrictions, reasons, and dates. |
| 4 | **Unverified items & limits** | Outstanding runtime/device/release verification, known limitations, and what offline checks cannot prove. |
| 5 | **Read-only reproduction / acceptance probe** | A directly runnable read-only command or script with absolute path and expected output; the probe must not write into deliverable directories. |

---

## 3. Hard Rules

1. **No permanent build source in scratch**: Never keep the only build source of a long-term project in `runtime/scratch/` indefinitely. Move it into a version-controlled project build-source directory once stable, or record traceable absolute paths and a migration plan in `HANDOFF.md`.
2. **No blind baseline selection**: Never select a baseline by version number or modification time, and do not substitute automatic scoring for confirmation; only the single baseline named in `HANDOFF.md` is valid.
3. **Write back side-path findings**: Any baseline conclusion reached through side-path investigation must be written back to `HANDOFF.md` plus the main Bot `MEMORY.md`/Item; unrecorded conclusions must not guide later sessions.

---

## 4. Standard Template

Copy [HANDOFF.template.md](HANDOFF.template.md) into the project root and rename it to `HANDOFF.md`, then replace placeholders with real absolute paths and verification results. The template itself contains placeholders only; never commit real machine paths, usernames, credentials, or private data to a public repository. Keep the real `HANDOFF.md` under the project's privacy rules (usually local/restricted or ignored by the host and kept out of public Git).

---

## 5. Maintenance & Acceptance

- Update the `HANDOFF.md` "last updated" field whenever the baseline, build source, rejected-candidate disposition, unverified items, or probe changes, and sync the main Bot's `MEMORY.md` / Item.
- New-session order: read `HANDOFF.md` → run the read-only reproduction/acceptance probe → read the project README and related docs; if the probe fails, record the difference first instead of editing deliverable directories.
- At acceptance, verify that all five anchors are present, the probe is reproducible, and rejected directories were not reused.

---

## 6. Policy Switch

Enable or disable this module in a host-side external preferences JSON (for example `wsg-preferences.json`):

```json
{
  "modules": {
    "optional": {
      "project-handoff": {
        "enabled": true,
        "load_mode": "on_demand"
      }
    }
  }
}
```

Shorthand disable is also supported: `"modules": { "project-handoff": false }`. Agents can query the active state via `wsg_get_policy(section="modules", moduleName="project-handoff")`.
