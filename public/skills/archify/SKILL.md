---
name: archify
profile: stack-specific
stack: architecture
description: Generate code-backed architecture, sequence, data-flow, state, and ERD diagrams or interactive HTML explainers validated via scripts/*.mjs.
references:
  - references/upstream-full.md
---

# Archify — Code-Backed Architecture & Diagrams (Core Checklist)

## Available Scripts (`scripts/`)
- `scripts/check-render-output.mjs` & `scripts/generate-validators.mjs` — Validate rendered diagram/HTML artifacts.
- `scripts/render-examples.mjs`, `scripts/check-update.mjs`, `scripts/update-contract.mjs` — Render templates and verify artifact contracts.

## Core Workflow
1. **Trace Repository Evidence First:** Inspect actual entrypoints, routes, data stores, and module imports so every node and edge in the diagram reflects real code.
2. **Pick the Right Diagram Type:** Architecture topology, sequence/API call flow, data-flow pipeline, state/lifecycle, ERD schema, or PR walkthrough.
3. **Conclusion First:** Lead explainers with the key architectural diagnosis or coupling finding, keep node counts readable, and validate rendered output with `scripts/check-render-output.mjs`.

> **Deep Reference:** Full 10-diagram type router, standalone HTML specs, and cross-diagram navigation are in [references/upstream-full.md](references/upstream-full.md).
