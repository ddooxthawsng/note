---
status: done
module: system
tags: [cleanup, ponytail, refactor]
updated: 2026-12-26
---

# System Cleanup & Refactoring 2026 (`system-cleanup-2026`)

> [!IMPORTANT] Resume Here
> **Status:** All 4 Waves **done** and verified green (`CF_TEST=0`, `CF_WASM=0`, `RC_TEST=0`, `npm.cmd run build` exit 0, `145/145` Node tests pass).
> **Follow-up before live deploy:** Review the short list of remaining P1 security-hardening checks documented in [[04-wave4-backend-docs]].

## Summary of All 4 Waves

| Wave | Slice | Scope | Status |
| :--- | :--- | :--- | :--- |
| 1 | [[01-wave1-hygiene]] | Delete dead files (`rust/`, 4 `src/` orphans, scratch docs, old APK), untrack `.tsbuildinfo`, clean manifests, dedupe `FeatureGuard` | `done` |
| 2 | [[02-wave2-wasm-shared]] | Slim `rust-core` WASM (3 engines), collapse `noteCore*`, unify `zipArchive`, shared `format.ts`/`download.ts`, remove `zod`/`date-fns`/`sweetalert2` | `done` |
| 3 | [[03-wave3-frontend-monoliths]] | Split `SettingsPage` (2,165→70L), `BuildToolPage` (5,430→4,998L), `StorageDriveView` (2,721→2,143L), `SkillsToolPage` (2,354→1,986L) | `done` |
| 4 | [[04-wave4-backend-docs]] | Split `cloudflare/src/{ai,storage,build}.rs` into directory modules, tighten `domain.rs`, archive 16 done plans, sync wiki & restore core P0 security hardening | `done` |

## Key Before → After Metrics

- **`tool_core_bg.wasm`:** `1,093.86 kB → 810.92 kB` (**-282.94 kB / -25.9%**)
- **Vite transformed modules:** `2,138 → 1,839` (**-299 modules**)
- **Removed npm dependencies:** `date-fns`, `sweetalert2`, `zod`, `@vitejs/plugin-react`, `@cloudflare/workers-types`, `typescript` (`cloudflare/`)
- **Decision Gates:** `ThreeBackground` (`three` / `@types/three`) **KEPT**; `sweetalert2` **REMOVED** (native `<dialog>`)
- **Verification:** `cloudflare` `cargo test --lib` 76/76 + `wasm32` exit 0 · `rust-core` `cargo test` 13/13 · `npm.cmd run build` exit 0 · `node --test scripts/*.test.mjs` 145/145
