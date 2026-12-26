---
status: done
module: security
tags: [security, production, cloudflare, rust, xss, auth, build-agent]
updated: 2026-12-26
---

# Security & Production Stability Hardening (`2026-12-26`)

## Summary of Contract, Schema & Infrastructure Changes
- **D1 Migration `cloudflare/migrations/0013_security_token_version_and_indexes.sql`:** Added `users.token_version INTEGER NOT NULL DEFAULT 1` and indexes `idx_storage_files_file_key`, `idx_chat_attachments_r2_key`, and `idx_file_chunks_key_idx`.
- **XSS, File Serving & CSP (`src/shared/utils/sanitizeHtml.ts`, `public/_headers`, `index.html`, `src-tauri/tauri.conf.json`, `cloudflare/src/storage.rs`):**
  - Added `DOMPurify` allowlist sanitizer (`sanitizeRichHtml`) across all 4 `dangerouslySetInnerHTML` sinks (`ShareNotePage.tsx`, `EditorModal.tsx`, `TiptapEditor.tsx`, `DocumentToMarkdownPage.tsx`).
  - Removed inline `onload` script in `index.html`, added strict CSP + security headers to `public/_headers` and `src-tauri/tauri.conf.json`.
  - Restricted `is_inline_mime()` in `storage.rs` to safe raster images + PDF (forces `image/svg+xml` as `attachment`), added `sanitize_header_filename`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `sandbox` CSP on file downloads.
- **Auth, JWT Revocation, Rate Limiting & Secrets (`crypto.rs`, `domain.rs`, `auth.rs`, `bootstrap.rs`, `config.rs`, `telegram.rs`, `analytics.rs`):**
  - Added `tv` (`token_version`) claim to JWTs (missing `tv` defaults to `1` for zero-downtime rollout), added `POST /api/auth/logout`, incremented `token_version` & kicked active DO sockets (`/kick-all`) on logout, password change/reset, status revocation, and delete.
  - Added per-isolate rate limiting on `/api/auth/login` and `/api/auth/signup`, enforced 8–256 char password policy, switched to async WebCrypto PBKDF2-SHA256 (`100000` iter) on Workers with Rust fallback, blocked `rejected` users from profile/password mutations, protected `PRIMARY_ADMIN_EMAIL` from edits/resets by other admins, replaced hardcoded `"12345678"` reset password with CSPRNG 12-char `temporaryPassword`, and removed live hash from `crypto.rs` tests.
  - Stopped returning `geminiApiKey` from `/api/bootstrap` and `GET /api/admin/users`; converted `GET /api/config/:docId` to a strict allowlist (`storage`, `ai`, `ai_retention`); encrypted stored AI, Telegram, Cloudflare Analytics, and user Gemini keys at rest (`v1:...`) with backward-compatible plaintext read.
- **Cross-Tenant Isolation & P1 Stability (`storage.rs`, `chat.rs`, `notes.rs`, `folders.rs`, `ai.rs`, `compress.rs`, `skills.rs`, `http.rs`, `error.rs`, `lib.rs`, `events.rs`, `chat_room_do.rs`, `wrangler.toml`):**
  - Added `verify_file_key_ownership()` in `storage.rs` and enforced on `chat.rs` message attachments and `notes.rs` create/patch/delete (plus D1 `EXISTS` guard on `file_blob_chunks` deletion).
  - Added `strip_note_for_public_share()` to hide `userId`, `sharedWith`, `sharedPermissions`, `lastEditedBy`, and `history` from unauthenticated public note reads; enforced `last_edited_by = user.email` and `folders.owner_email = user.email`.
  - Fixed `build.rs` `PUT /api/build/k8s-configs/:configId/:envId` 500 bug (`K8sEncOnlyRow`), admin-only `PUT /api/build/env/:key`, forbidden env blocklist, secret masking for non-admins in bootstrap, `admin`/`owner`/`edit` check for K8s material, and profile PK collision avoidance.
  - Isolated all 6 WebSocket upgrade paths via `build_internal_ws_headers()`, blocked internal DO room prefixes in `chat.rs`, added WS message size caps and `active_builds_v1` field allowlist/ownership guards in `chat_room_do.rs`.
  - Chunked all D1 `IN (...)` queries to `<= 80` params (`storage.rs`, `chat.rs`, `notes.rs`).
  - Hardened `ai.rs` (`session_id` ownership check, `is_valid_gemini_model_id`, model allowlist for non-admins, permission-gated workspace search), `compress.rs` (`image::Limits` anti-decompression-bomb), `storage.rs` (folder/parent ownership + self-cycle + telegram chunk dedup), `telegram.rs` (token validation + CRLF stripping), and `skills.rs` (strict `https://`, no custom port, no `..`/`.`).
  - Added `2 MB` JSON body cap, CORS origin allowlist (`ALLOWED_ORIGINS` env extends defaults), `Cache-Control: no-store` on sensitive endpoints, HTTP 500 error redaction, and enabled `[observability]` + traces and `compatibility_date = "2026-12-01"` in `cloudflare/wrangler.toml`.
- **Local Build Agent v2.2.0 (`public/tool-build-agent.mjs`) & Frontend Hygiene:**
  - Enforced `Host` loopback check (DNS rebinding guard), narrowed `isAllowedOrigin` (removed retired Firebase domains & wildcard localhost ports), restricted `isValidCloudApiBase()`, added `DANGEROUS_ENV_KEYS` filtering, and rejected cloud kubeconfigs with `exec`/`auth-provider` plugins.
  - Updated `logOut()` (`POST /api/auth/logout`, clear IndexedDB/cache, close WebSockets, scrub local build agent tokens), `public/sw.js` (bypass cache-first for `/tool-build-agent.mjs`, `/extensions/`, `/skills/`), `validators.ts` / `SettingsPage.tsx` (8–256 char passwords), `UserManagementPage.tsx` (one-time random temp password), and `windowsSyncService.ts` (`sanitizePsComment`, safe quoting, `$env:TOOL_NOTE_TOKEN` fallback).

## Verification Evidence
- Rust Worker unit tests: `cargo test --lib --quiet` -> **76/76 passed** (`1.23s`).
- Rust Worker WASM check: `cargo check --target wasm32-unknown-unknown --quiet` -> **exit 0**.
- Node test suite: `node --test scripts/*.test.mjs` -> **134/134 passed** (`2.20s`, includes `build-tool-v2-agent.test.mjs`, `log-analyzer.test.mjs`, `security-hardening.test.mjs`).
- Frontend build: `npm.cmd run build` -> **exit 0** (`4.23s`).
- No remote mutations executed; deploy following the order in `docs/wiki/runbook.md`.
