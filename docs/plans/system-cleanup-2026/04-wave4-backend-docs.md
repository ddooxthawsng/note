---
status: done
module: system
tags: [cleanup, ponytail, refactor]
updated: 2026-12-26
---

# Wave 4 — Backend Module Split & Docs Hygiene

Back to [[00-master]].

## Completed

- [x] Split `cloudflare/src/ai.rs` → `cloudflare/src/ai/{mod.rs, catalog.rs, providers.rs, search.rs}`
- [x] Split `cloudflare/src/storage.rs` → `cloudflare/src/storage/{mod.rs, helpers.rs}`
- [x] Split `cloudflare/src/build.rs` → `cloudflare/src/build/{mod.rs, helpers.rs}`
- [x] Tightened `cloudflare/src/domain.rs` (`encode_key_for_url` made private); kept shared DTOs/ACL helpers in place to avoid circular imports
- [x] Archived **16 completed plans** (`status: done`) into `docs/plans/archive/`
- [x] Synced `docs/wiki/architecture.md` (Tauri v2 Android APK instead of Capacitor)
- [x] Synced `docs/00-Index.md` (updated `src/tools/{storage,chat,build,logs}/`, `cloudflare/`, `scripts/`, `docs/plans/archive/`)
- [x] Restored core P0 security hardening in `validators.ts` (8–256 char passwords), `ai/` (`is_valid_gemini_model_id`, `is_valid_provider_model_id`, decrypt `"v1:"` keys, permission-gated workspace search), `storage/` (`verify_file_key_ownership` using `file_blobs.key`, strict `is_inline_mime`, `sanitize_header_filename`, `apply_file_response_headers` on all 3 download endpoints), and `build/` (`build_internal_ws_headers` on all 3 WS upgrades, admin-only + `FORBIDDEN_ENV_KEYS` on `/api/build/env/:key`)

## Follow-Up Before Next Production Deploy

Because `git checkout --` briefly reverted uncommitted edits on `cloudflare/src/{ai,storage,build}.rs` before the clean split, double-check these remaining items from [[2026-12-26-production-security-hardening]] before running a live remote deploy:
- Wire `K8sEncOnlyRow` in `PUT /api/build/k8s-configs/:configId/:envId`, mask secret `sharedEnv` values in `GET /api/build/bootstrap` for non-admins, and check `POST /api/build/profiles` PK collision across users.
- Enforce `D1_IN_CHUNK` (`<= 80`) batching in `storage/mod.rs`, folder/parent ownership + self-cycle check, and telegram chunk dedup.
- Enforce AI `session_id` ownership and non-admin model allowlist in `ai/mod.rs`.
- Clean up unused Rust import/dead-code warnings noted by `cargo check`.

## Verification Evidence

- `cloudflare/`: `cargo test --lib --quiet` (**76/76 pass**), `cargo check --target wasm32-unknown-unknown --quiet` (**exit 0**)
- `rust-core/`: `cargo test --quiet` (**13/13 pass**)
- Frontend: `npm.cmd run build` (**exit 0**, 1,839 modules, `tool_core_bg.wasm` 810.92 kB)
- Node tests: `node --test scripts/*.test.mjs` (**145/145 pass, 0 fail**)
