---
name: addy-performance-optimization
profile: core
description: Measure-first performance optimization workflow across CWV, bundle size, CPU hot paths, and N+1 SQL queries with keep-or-revert verification.
references:
  - references/upstream-full.md
---

# Performance Optimization (Core Checklist)

## 5-Step Measure-First Loop
1. **Measure Baseline First:** Never optimize from intuition alone. Capture concrete baseline numbers (LCP `<= 2.5s`, INP `<= 200ms`, CLS `<= 0.1`, p95 API latency, SQL `EXPLAIN ANALYZE`, bundle bytes).
2. **Isolate the Dominant Bottleneck:** Profile network waterfalls, JS main-thread flamegraphs, memory allocations, or DB query plans to find the top bottleneck.
3. **Apply One Targeted Fix:** Fix the highest-leverage bottleneck first (eliminate waterfall/N+1, add missing index, code-split heavy chunk, memoize hot loop).
4. **Verify — Keep or Revert:** Re-measure under identical conditions; if metrics do not measurably improve, **revert** the added complexity.
5. **Guard Against Regression:** Add bundle/latency/query-count budget checks (`@lhci/cli`, benchmark assertion, or CI size check).

> **Deep Reference:** Full profiling commands, CWV diagnostics, and anti-rationalization checks are in [references/upstream-full.md](references/upstream-full.md).
