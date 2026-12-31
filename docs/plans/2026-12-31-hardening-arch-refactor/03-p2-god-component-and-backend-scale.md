---
status: done
module: architecture
tags: [p2, crypto, rate-limit, d1, refactor, god-components]
updated: 2026-12-31
---

# Slice 3 (P2) — Backend Scale & God Component Decomposition

- [x] Implement RFC 5869 `hkdf_sha256` + `v2:<kid>:<nonce>:<ct+tag>` AAD encryption (`encrypt_secret_with_aad`, `decrypt_secret_with_aad`, `get_app_enc_keys`) with `prev_key` rotation and `v1:` backward compat in `cloudflare/src/crypto.rs` + unit tests.
- [x] Wire `v2:` AAD encryption across `build/{mod,helpers}.rs`, `config.rs`, `analytics.rs`, `telegram.rs`, `auth.rs`, `ai/mod.rs`.
- [x] Add sliding-window `POST /rate-limit` endpoint + pure helper/unit test in `cloudflare/src/chat_room_do.rs` and `check_rate_limit_distributed` in `cloudflare/src/auth.rs` for login/signup/change-password.
- [x] Add D1 migration `cloudflare/migrations/0016_note_shares_and_perf.sql` (`note_shares` + `folder_shares` + idempotent `json_each` backfill).
- [x] Sync `note_shares`/`folder_shares` and use indexed share joins (with legacy fallback pre-migration) in `notes.rs`, `folders.rs`, and `bootstrap.rs`.
- [x] Decompose `src/tools/logs/LogAnalyzerPage.tsx` (`2,015 → ~670` lines): `hooks/useLogK8sStream.ts`, `hooks/useLogAiDiagnosis.tsx`.
- [x] Decompose `src/tools/pod-api/PodAuthConfigTab.tsx` (`3,081 → 1,894` lines): `components/AuthPresetEditorPanel.tsx`, `components/AuthPresetResultPanel.tsx`.
- [x] Decompose `src/tools/build/components/BuildShellTab.tsx` (`5,009 → 3,947` lines): `components/ShellResponsePanel.tsx`, `components/ShellCommandSidebar.tsx`.
- [x] Decompose `src/tools/build/BuildToolPage.tsx` (`5,937 → 4,842` lines): `components/BuildModalsHost.tsx`, `hooks/useBuildK8sManager.ts`, `hooks/useBuildRunOrchestrator.ts`.

## Evidence
- `cloudflare/`: `cargo test --lib` → **98 passed, 0 failed, 0 warnings**; `cargo check --target wasm32-unknown-unknown` → **exit 0, 0 warnings**.
- `node scripts/deploy-production.mjs --dry-run` discovers `0016_note_shares_and_perf.sql` (`tables=2, indexes=2`).
