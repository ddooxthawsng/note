---
name: addy-constraint-driven-dev
profile: core
description: Codify project quality bars in CONSTRAINTS.md and run scripts/quality-gate.mjs so diffs never silently weaken types, lint rules, coverage, or assertions.
references:
  - references/upstream-full.md
---

# Constraint-Driven Development (Core Checklist)

## Available Scripts (`scripts/`)
- `scripts/quality-gate.mjs` — Audits git diffs and repo checks to catch weakened thresholds or newly added suppressions.

## Core Workflow
1. **Detect Existing Bar First:** Inspect `tsconfig`, linter configs, test runners, CI workflows, and `CONSTRAINTS.md` before asking questions.
2. **Lock Floor Invariants (Never Lowered):** Zero new `@ts-ignore` / `@ts-expect-error` / `eslint-disable` without documented justification; never delete, `.skip`, or hollow out failing tests to get green; never lower coverage/bundle/perf budgets silently.
3. **Ratchet Thresholds:** Record enforced vs measured numbers in `CONSTRAINTS.md` and wire `scripts/quality-gate.mjs` into verification.

> **Deep Reference:** Sane numeric defaults, 4-question setup interview, and ratchet patterns are in [references/upstream-full.md](references/upstream-full.md).
