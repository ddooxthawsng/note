---
name: executing-plans
profile: core
description: Execute an implementation plan inline task-by-task using scripts/task-start, scripts/task-done, verification gates, and final review.
references:
  - references/upstream-full.md
---

# Executing Plans (Core Checklist)

## When to Use
Use when executing a multi-step plan directly in the current session (instead of dispatching per-task subagents).

## Available Scripts
- `scripts/task-start` — Claims and logs the next active task from the plan.
- `scripts/task-done` — Marks the current task completed after verification.

## Execution Loop
1. **Setup & Review Plan:** Read the plan critically; raise blocking ambiguities before editing. Verify repo baseline passes.
2. **Take Task:** Run `scripts/task-start` and check exact touched files and acceptance checks.
3. **Implement & Verify:** Write minimal tests/code matching the task scope; run exact verification commands.
4. **Completion Contract:** Never mark done without fresh passing check output; run `scripts/task-done`.
5. **Final Review:** Run full build/test suite and review git diff against the whole plan before handoff.

> **Deep Reference:** For full workflow details, blocker rules, and anti-rationalization table, read [references/upstream-full.md](references/upstream-full.md).
