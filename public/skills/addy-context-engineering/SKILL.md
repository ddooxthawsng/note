---
name: addy-context-engineering
profile: core
description: Structure agent context hierarchy (AGENTS.md -> specs -> surgical files -> error logs) and session handoffs to prevent context rot.
references:
  - references/upstream-full.md
---

# Context Engineering (Core Checklist)

## 5-Level Context Hierarchy
1. **Level 1 — Concise Rules (`AGENTS.md`):** Keep always-on root instructions short, concrete, and enforceable (commands, architecture boundaries, hard guardrails).
2. **Level 2 — Scoped Specs & ADRs:** Store task designs, schemas, and decisions in indexed project docs loaded on demand.
3. **Level 3 — Surgical Source Slices:** Load call-graph entrypoints, public types, and touched files — avoid dumping unrelated folders into context.
4. **Level 4 — High-Signal Command Output:** Filter verbose test/build logs down to failing assertions and stack frames.
5. **Level 5 — Clean Handoffs:** Checkpoint progress and decisions to disk before compacting or switching tasks so fresh sessions resume without drift.

> **Deep Reference:** Rules-file templates, context packing strategies, and anti-rot diagnostics are in [references/upstream-full.md](references/upstream-full.md).
