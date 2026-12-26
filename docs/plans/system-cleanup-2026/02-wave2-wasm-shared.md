---
status: done
module: system
tags: [cleanup, ponytail, refactor]
updated: 2026-12-26
---

# Wave 2 — Rust/WASM Slimdown & Shared Utils

Back to [[00-master]].

## Completed Checklist

- [x] Removed 22 unused/trivial exports from `src/shared/wasm/rustCore.ts` and deleted `rust-core/src/{chat,history,skills}.rs` + `sha2` dep from `rust-core/Cargo.toml`
- [x] Kept only 3 binary WASM engines (`preview_office_json`, `convert_document_to_markdown_json`, `compress_image_json`) and rebuilt `src/shared/wasm/tool_core/`
- [x] Moved `src/tools/storage/zipArchive.ts` → `src/shared/utils/zipArchive.ts` and unified Storage + Skills ZIP export on pure TS
- [x] Collapsed `noteCore.ts` / `noteCorePure.ts` / `noteCoreFast.ts` into a single pure-TS `src/tools/notes/utils/noteCore.ts` (re-exporting `countWords` from `noteService.ts`)
- [x] Created `src/shared/utils/format.ts` (zero `@/` imports) and `src/shared/utils/download.ts`; deduplicated `escapeHtml` (7 files), `formatBytes` (4 files), `saveBlob` (3 files), `formatDateTime` (2 files), and `escapePsSingleQuoted` (2 files)
- [x] Replaced `zod` (`validators.ts`), `date-fns` (`Intl` helpers in `format.ts`), and `sweetalert2` (native `<dialog>` in `dialog.ts`); removed all 3 from `package.json`
- [x] **Decision gate honored:** Kept `ThreeBackground.tsx` (`three`, `@types/three`)
- [x] Rebuilt `rust-core` WASM and verified `cargo test`, `npm.cmd run build`, and 14 Node test suites

## Deferred / Optional

- Tiny wrappers (`customSeedSkills.ts`, `defaultSkills.ts`, `FavoritesPage.tsx`, `registerServiceWorker.ts`) left untouched to avoid test/router churn.
- `domain.rs` helper cleanup deferred to [[04-wave4-backend-docs]].

## Verification Evidence

- `cargo test` (`rust-core/`) — **13/13 pass, 0 fail** (0.04s)
- `wasm-pack.cmd build --target web` — exit 0; `tool_core_bg.wasm`: **1,093.86 kB → 810.92 kB (-282.94 kB / -25.9%)**
- `npm.cmd run build` — exit 0 (`tsc -b && vite build`; **2,138 → 1,825 modules, -313 modules**)
- `node --test` (14 suites) — **107/107 pass, 0 fail** (2.4s)
