---
name: vercel-optimize
profile: stack-specific
stack: vercel
description: Metric-backed Vercel cost and performance audit using scripts/*.mjs to collect signals, gate candidates, deep-dive, and verify fixes.
references:
  - references/upstream-full.md
---

# Vercel Optimize (Core Checklist)

## Available Scripts (`scripts/`)
- `scripts/collect-signals.mjs`, `scripts/scan-codebase.mjs`, `scripts/merge-signals.mjs` — Collect Vercel usage/metrics + codebase signals into structured JSON.
- `scripts/gate-investigations.mjs`, `scripts/prepare-investigation-brief.mjs` — Rank metric-backed cost/perf candidates.
- `scripts/deep-dive.mjs`, `scripts/reconcile-candidates.mjs`, `scripts/collect-sub-agent-outputs.mjs` — Run scoped codebase investigations.
- `scripts/verify-finding.mjs`, `scripts/verify-and-regen.mjs`, `scripts/render-report.mjs`, `scripts/budget-summary.mjs` — Verify file citations & render final ranked report.

## Pipeline Rules
1. **Collect Signals First:** Run collection and codebase scan scripts before recommending changes; stop immediately on missing auth/project blockers.
2. **Metric-Backed Only:** Investigate only candidates backed by observed metrics or verified project config (Function Invocations, Build Minutes, FDT, ISR, CWV).
3. **Grounded Citations:** Every recommendation must cite exact verified files and match the project's framework version (Next.js, SvelteKit, Nuxt, Astro).

> **Deep Reference:** Exact CLI flags, gate thresholds, and report schema are in [references/upstream-full.md](references/upstream-full.md).
