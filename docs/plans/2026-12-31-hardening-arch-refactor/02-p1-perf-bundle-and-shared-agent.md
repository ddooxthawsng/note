---
status: done
module: perf
tags: [p1, bundle, performance, shared-agent, build-agent]
updated: 2026-12-31
---

# Slice 2 (P1) — First-Paint Bundle Optimization, Shared Agent Core & Agent Hardening

- [x] Switch `src/shared/motion/MotionProvider.tsx` to async `LazyMotion` loader (`src/shared/motion/motionFeatures.ts`) and update `vite.config.ts` so `domMax` is not eagerly preloaded on first paint.
- [x] Lazy-load `WorkspaceNavConfigModal` and `CommandPalette` in `src/app/layout/AppLayout.tsx` (preserving all open triggers & `Ctrl+K`).
- [x] Bound `responseCache`/`etagCache` in `src/shared/lib/apiClient.ts` (`MAX_CACHE_ENTRIES = 120`) and `memorySnapshots` in `src/shared/lib/localCache.ts` (`MAX_MEMORY_SNAPSHOTS = 100`) with LRU eviction.
- [x] Promote `copyTextToClipboard` to `src/shared/utils/clipboard.ts`, update all callers (`BuildShellTab`, `PodAuthConfigTab`, `PodEnvManagerTab`, `JsonResponseViewer`, `JiraToolsPage`), and delete `src/tools/pod-api/clipboardCopy.ts`.
- [x] Create `src/shared/agent/agentTransport.ts` (HTTP helpers + shared transport types + canonical `isAgentVersionAtLeast`), migrate `build/` & `logs/` callers (0 `build -> logs` circular imports), and delete `src/tools/build/agentHttp.ts`.
- [x] Harden `public/tool-build-agent.mjs`: pin `isAllowedUpdateUrl` localhost ports to `5173`/`4173`, gate localhost updates behind `--allow-dev-update` / `TOOL_AGENT_ALLOW_DEV_UPDATE=1`, add optional `expectedSha256` verification on `/api/self-update`, and mask `AUTH_TOKEN` on startup unless `--show-token` is passed.
- [x] Add `isAllowedUpdateUrl` port-restriction & update tests in `scripts/build-tool-v2-agent.test.mjs`.

## Evidence
- `npm.cmd run build` exit 0 in `4.89s` with **zero Vite warnings**:
  - `dist/assets/index-C5Et7NlW.js`: `224.62 kB` (`68.45 kB` gzip) — down from `465.02 kB` (**-51.7%!**)
  - `dist/assets/motionFeatures-BLfIV4Af.js`: `126.55 kB` (`44.46 kB` gzip) — true lazy chunk
  - `dist/assets/CommandPalette-CwTZW_uS.js`: `5.77 kB` (`2.68 kB` gzip) — lazy chunk
  - `dist/assets/WorkspaceNavConfigModal-BCwhsQo_.js`: `20.03 kB` (`5.51 kB` gzip) — lazy chunk
- `dist/index.html` preloads only `react-vendor`, `radix-vendor`, `icons-vendor` (no `motion-vendor`).
- `node --test scripts/design-system-guard.test.mjs scripts/build-tool-v2-sync.test.mjs scripts/jira-extensions.test.mjs scripts/log-analyzer.test.mjs`: 54/54 passed.
