---
status: done
module: security
tags: [p0, security, rust, ws-ticket, cache]
updated: 2026-12-31
---

# Slice 1 (P0) — Security Hardening & Zero-Warning Rust Hygiene

- [x] Disable `allow_query_token` on `GET /api/files/:key` (`cloudflare/src/storage/mod.rs`) and default `getFileDownloadUrl` to header-only (`includeTokenQuery = false`) in `src/shared/lib/apiClient.ts`.
- [x] Set `Cache-Control: private, no-cache` on `200` and `304` responses in `etag_json_response` (`cloudflare/src/http.rs`).
- [x] Set `USER_CACHE_TTL_MS = 5_000`, add `load_user_uncached` bypass on admin/auth-mutation routes, and add env override helper for `PRIMARY_ADMIN_EMAIL` (`cloudflare/src/auth.rs`).
- [x] Add `WS_TICKET_TTL_SECONDS = 30`, `sign_ws_ticket*`, `verify_ws_ticket*`, reject `purpose.is_some()` in `verify_jwt_at` (`cloudflare/src/crypto.rs`), plus unit tests.
- [x] Add `POST /api/auth/ws-ticket` + `authenticate_ws` (`cloudflare/src/auth.rs`) and wire all 5 WS upgrade routes (`events.rs`, `chat.rs`, `notes.rs`, `build/mod.rs` x2).
- [x] Add `resolveWsUrl(path)` in `src/shared/lib/apiClient.ts` and update all 5 frontend WS clients (`realtimeEvents.ts`, `buildHubSocket.ts` x2, `chatService.ts`, `noteLiveRoom.ts`) + `scripts/build-tool-v2-sync.test.mjs` mock.
- [x] Eliminate production `.unwrap()` in `cloudflare/src/build/mod.rs` and `rust-core/src/office_preview.rs`.
- [x] Eliminate ALL Rust compiler warnings (`unused_imports`, `dead_code`) in `cloudflare/` and `rust-core/`.
- [x] Fix `rel="noopener noreferrer"` in `src/app/pages/CloudflareMonitorPage.tsx`, `data?: ContextMenuItemData` (0 `any`) in `src/shared/store/uiStore.ts`, and bare empty `catch {}` in `src/tools/storage/components/StorageDriveView.tsx`.

## Evidence
- `cloudflare/`: `cargo test --lib` 95 passed / 0 failed, `cargo check --target wasm32-unknown-unknown` 0 warnings.
- `rust-core/`: `cargo test` 13 passed / 0 failed, 0 warnings.
- `npm.cmd run build`: exit 0 (`5.03s`).
- `node --test scripts/build-tool-v2-sync.test.mjs scripts/realtime-events.test.mjs scripts/security-hardening.test.mjs`: 38 passed / 0 failed.
