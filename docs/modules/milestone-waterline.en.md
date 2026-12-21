[English](milestone-waterline.en.md) | [简体中文](milestone-waterline.md)

# Milestone Waterline (Anti-Imbalance & Anti-Placeholder Delivery Standard)

> Module Tier: **Optional (on-demand engineering standard)** | Policy Switch: `modules.optional["milestone-waterline"]` (query via `wsg_get_policy(section="modules")` or override in an external `preferences_file`)

This module prevents multi-module projects and milestone releases from over-investing in core logic while leaving user-facing entry shells, closed user journeys, error handling, or persistence incomplete or stubbed.

---

## 1. Trigger Boundary

- **Mandatory trigger**: Starting a new project, planning a complete milestone (`v0.1`, `MVP`, first usable release), or entering a cross-module feature phase.
- **Do not trigger**: Single-file fixes, tightly scoped bugfixes, small one-off scripts, or pure Q&A.

---

## 2. Maturity Scale (No Vague Self-Ratings)

| Level | Label | Criteria |
| :---: | :--- | :--- |
| **L0** | Missing | Does not exist, or only empty folders / TODO comments. |
| **L1** | Placeholder Prototype | Barely runs, no basic interaction feedback or error handling, or a blank-canvas single-button screen. |
| **L2** | Usable Closed Loop | Functionally complete with basic visual/interaction feedback and fault tolerance; completes the full user journey independently. |
| **L3** | Commercial-Grade Polish | Details, transitions, edge-case UX, performance, and maintainability deliberately polished to production grade. |
| **L4** | Deep Extension | Multi-run modes, plugin architectures, advanced subsystems, or major content expansions. |

---

## 3. Core Iron Rule: Waterline Cap

- **Until every P0 module reaches `L2`, no single module may expand into `L3` or `L4`.**
- Extreme sophistication in core logic never excuses or offsets missing, half-finished, or placeholder peripheral P0 modules.

---

## 4. Mandatory Category Shell Checklists (No Silent Omissions)

Check every item during planning. If an item is intentionally omitted for the current milestone, the user must explicitly mark it `WAIVED`; the Agent may never silently drop it:

- **Games**:
  1. Title & entry screen (title, basic layout/visuals, Start / Continue / Settings / Quit — never a blank single-button page);
  2. Complete primary loop (start -> play -> win/loss summary -> replay / return to title);
  3. Pause menu & in-session controls;
  4. Basic settings & save/persistence state;
  5. Minimal onboarding controls & status feedback;
  6. Window resize, empty save, and invalid-input fallbacks.
- **Web / Desktop Applications**:
  1. Landing view & navigation skeleton;
  2. Core business closed loop;
  3. Empty / loading / error states;
  4. Basic settings or data persistence;
  5. Auth / input validation fallbacks.
- **CLI / Automation Tools**:
  1. `--help` and clear argument contract;
  2. Normal execution closed loop;
  3. Non-zero exit codes & readable error messages;
  4. Dry-run / backup or idempotency protection;
  5. Minimal end-to-end smoke verification.

---

## 5. Directed High-Pressure Execution & Anti-Placeholder Rules

- **Zero tolerance on baseline shells (while coding)**: Treat every P0 shell module as a baseline experience delivered directly to real users. **Even a single blank-canvas button, unresponsive fake entry, empty callback, or unwaived omission fails the entire milestone at 0 score for rework** — never accept "stub now, fix later".
- **No premature "100x optimization"**: Before all P0 modules stand firmly at `L2`, forbid show-off micro-optimizations or premature abstractions in one module; direct all effort to raising the lowest waterline.
- **Full-throttle polish phase (L3 / Stabilization only)**: Once the entire milestone reaches `L2` parity and explicitly enters polish/refactoring, switch to a **10x commercial UX bar** and eliminate rough edges, visual clashes, bottlenecks, and boundary defects thoroughly.
- **Hostile QA audit (at verification)**: Switch to a strict fault-finding QA perspective during verification; actively hunt fake data, dead buttons, broken journeys, and UI overlap. Reject strictly rather than rubber-stamping.

---

## 6. Dual-Gate Workflow

### Gate 1: Pre-Coding Admission (Plan Gate)

Before writing business code, output a **Milestone Waterline Contract Table** and wait for user (or coordinator) approval:

| Module | Priority | Floor | Ceiling | Anti-Placeholder DoD |
| :--- | :---: | :---: | :---: | :--- |
| Title & Entry Screen | P0 | L2 | L2 | Title, background, 4 entries, keyboard/mouse & resize safe, zero blank stubs |
| Core Gameplay Loop | P0 | L2 | L2 | Complete 1-stage closed loop; no premature multi-run or extra subsystems |

### Gate 2: Post-Coding Strict Audit (Audit Gate)

Before delivery, assign a four-state verdict per module backed by hard evidence (end-to-end user-journey test; for UI apps, include key screen captures or full UI tree verification):

- `PASS`: Meets floor, stays within ceiling, passes journey test and visibility checks.
- `MISSING`: Required shell is absent without an explicit user `WAIVED`.
- `STUB_DETECTED`: Blank stub, dead button, empty callback, or existence-only check without a working journey.
- `OVERBUILT`: Expanded to `L3+` while another P0 module has not reached `L2`.

**Veto Red Line**: Any single `MISSING` or `STUB_DETECTED` verdict fails the entire milestone at **0 score**; fill the gap and re-run Gate 2.

---

## 7. Policy Configuration (External `preferences_file`)

Enable or disable this module in a host-side preferences JSON without touching the upstream repository:

```json
{
  "modules": {
    "optional": {
      "milestone-waterline": {
        "enabled": true,
        "load_mode": "on_demand"
      }
    }
  }
}
```

Shorthand toggle is also supported: `"modules": { "milestone-waterline": false }`. Agents can query the active state via `wsg_get_policy(section="modules", moduleName="milestone-waterline")`.
