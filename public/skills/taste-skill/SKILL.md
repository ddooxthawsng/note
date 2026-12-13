---
name: taste-skill
profile: stack-specific
stack: ui
description: Art-directed frontend taste rules and scripts/*.mjs checks (copy-lint, gate, icons, perf, effects) to eliminate generic AI UI patterns.
references:
  - references/upstream-full.md
---

# Taste Skill — Frontend Art Direction (Core Checklist)

## Available Scripts (`scripts/`)
- `scripts/start.mjs` & `scripts/gate.mjs` — Initialize and run visual/structural quality gates.
- `scripts/copy-lint.mjs`, `scripts/icons.mjs`, `scripts/perf.mjs`, `scripts/effects.mjs`, `scripts/moments.mjs`, `scripts/shoot.mjs` — Lint UI copy, icon consistency, motion restraint, performance, and browser screenshots.

## Core Art-Direction Rules
1. **Business Kind Decides Layout:** Tailor density, hierarchy, and tone to the actual product category (developer tool, SaaS workspace, editorial, commerce) — never default to generic 3-card hero templates.
2. **Typography & Surface Discipline:** Establish clear typographic rhythm, restrained accent colors, crisp hairline borders, and real domain microcopy (run `scripts/copy-lint.mjs`).
3. **Browser Verification:** Run `scripts/gate.mjs` / visual checks to verify alignment, overflow, responsive breakpoints, and interaction states.

> **Deep Reference:** Complete page plans by business type and ”Never” list are in [references/upstream-full.md](references/upstream-full.md).
