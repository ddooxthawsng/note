---
name: subagent-driven-development
profile: core
description: Execute multi-task plans or independent parallel faults with isolated subagents, spec/quality review gates, and a persistent progress ledger.
references:
  - references/upstream-full.md
---

# Subagent-Driven & Parallel Agent Development (Core Checklist)

## Core Principle
Dispatch a **fresh isolated subagent per task or independent fault domain** -> **task review (spec compliance + code quality)** -> **final whole-branch review**. Never let subagents inherit full session history.

## Parallel Fan-Out vs Sequential Dispatch
- **Parallel Fan-Out:** Dispatch concurrently ONLY when tasks/failures touch disjoint files and share no mutable state. Give each worker an explicit file ownership boundary.
- **Sequential Dispatch:** Run one subagent at a time when tasks build on prior interfaces or shared schemas.

## Continuous Execution & Escalation Gate
- Execute tasks without pausing for "Should I continue?"; log minor spec rulings as `Ruling: <decision> — <why> — <risk>`.
- **Stop and ask ONLY for:** (1) irreversible/destructive actions, (2) security-sensitive operations, (3) external side-effects (merge, push, publish), or (4) a broken plan where every path is a guess.

## Execution Loop
1. **Setup:** Work in an isolated worktree/branch; create a persistent ledger (`progress.md`) so recovery survives context compaction; read Spec + Plan once.
2. **Dispatch Implementer:** Record `BASE` (`git rev-parse HEAD`). Pass only task brief, touched interfaces, global constraints, and report path.
3. **Verify & Review:** Require both **spec compliance** and **code quality** verdicts using diff files (`BASE..HEAD`). Never skip re-review after fixes.
4. **Complete:** Append `Task <N>: complete (<base7>..<head7>)` to the ledger, run final whole-branch review, and clean up.

> **Deep Reference:** For full DOT process graphs, prompt templates, fix-loop circuit breakers, and rationalization tables, read [references/upstream-full.md](references/upstream-full.md).
