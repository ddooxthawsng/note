---
status: done
module: security
tags: [security, production, cloudflare, rust, xss, auth, build-agent]
updated: 2026-12-26
---

# Plan: Production Security & Stability Hardening (`tool-note`)

> [!IMPORTANT] Scope & Non-Destructive Rules
> - Preserves all pre-existing uncommitted Build Tool v2 changes in the working tree.
> - Performs local verification only (no remote `wrangler deploy`, `pages deploy`, or `d1 execute --remote`).
> - No new Rust crates added to `cloudflare/Cargo.toml`.

## Checklist

### P0 — Critical Security Fixes
- [x] Install `dompurify` & `@types/dompurify`
- [x] Create `src/shared/utils/sanitizeHtml.ts` (strict DOMPurify allowlist + hooks preserving Tiptap check-item/copy-block)
- [x] Sanitize all `dangerouslySetInnerHTML` sinks (`ShareNotePage.tsx`, `EditorModal.tsx`, `TiptapEditor.tsx`, `DocumentToMarkdownPage.tsx`)
- [x] Remove inline `onload` script from `index.html` and add strict CSP + security headers to `public/_headers` and `src-tauri/tauri.conf.json`
- [x] Harden `cloudflare/src/storage.rs` file serving (`is_inline_mime` blocks SVG, `sanitize_header_filename`, `nosniff`, `sandbox` CSP, `Referrer-Policy: no-referrer`)
- [x] Harden `public/tool-build-agent.mjs` (`v2.2.0`: `DANGEROUS_ENV_KEYS`, strict `isAllowedOrigin` removing retired Firebase domains & wildcard ports, `Host` header DNS-rebinding check, strict `isValidCloudApiBase`, reject cloud kubeconfig `exec:` plugin)
- [x] Harden `cloudflare/src/build.rs` (admin-only `PUT /api/build/env/:key`, forbidden env blocklist, mask secret `sharedEnv` for non-admins, require `admin`/`owner`/`edit` for K8s material, fix `K8sEncOnlyRow` 500 bug, prevent profile PK collision oracle)
- [x] Update Build Tool UI (`buildApiClient.ts`, `BuildEnvTab.tsx`, `BuildToolPage.tsx`) for admin-only `sharedEnv` writes and masked secrets
- [x] Create D1 migration `cloudflare/migrations/0013_security_token_version_and_indexes.sql` (`users.token_version` + indexes on `storage_files.file_key`, `chat_attachments.r2_key`, `file_chunks(file_key, chunk_index)`)
- [x] Fix Cross-Tenant File Read IDOR in `cloudflare/src/chat.rs` (`verify_file_key_ownership` + attachment/text caps + block internal DO room prefixes)
- [x] Fix Cross-Tenant File Delete IDOR in `cloudflare/src/notes.rs` (validate attachment ownership on create/patch, verify ownership before R2/D1 delete, enforce `last_edited_by = user.email`)
- [x] Fix Public Note PII & 30-version history leak in `cloudflare/src/notes.rs` (`strip_note_for_public_share`, authenticate first in `GET /api/notes/:id`)
- [x] Harden `crypto.rs`, `domain.rs`, `auth.rs` (remove live password hash from tests, JWT `tv` claim, random temp password on reset, protect `PRIMARY_ADMIN_EMAIL`, async WebCrypto PBKDF2, login/signup rate limits, password bounds, `POST /api/auth/logout`, encrypt `users.gemini_api_key`, strip `gemini_api_key` from admin users list)
- [x] Remove `geminiApiKey` from `bootstrap.rs` and convert `config.rs` `GET /api/config/:docId` to strict allowlist + encrypt AI secrets at rest

### P1 — Production Stability & Isolation Fixes
- [x] Harden `cloudflare/src/http.rs`, `error.rs`, `lib.rs` (2 MB JSON body cap, CORS origin allowlist, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` on sensitive routes, redact 500 error details, `build_internal_ws_headers`)
- [x] Isolate WebSocket upgrade headers in all 6 endpoints (`events.rs`, `notes.rs`, `chat.rs`, `build.rs` x3) and harden `chat_room_do.rs` (`POST /kick-all`, WS message size caps, `active_builds_v1` allowlist & ownership check on `build_finished`)
- [x] Fix D1 100-param `IN (...)` limits across `storage.rs`, `chat.rs`, `notes.rs` (chunk `<= 80`)
- [x] Harden `cloudflare/src/ai.rs` (`session_id` ownership check, `is_valid_gemini_model_id`, model allowlist for non-admins, permission-gated workspace search, transparent decryption of `"v1:"` keys)
- [x] Harden `storage.rs` (folder/parent ownership + self-cycle check, telegram chunk dedup, cross-isolate quota cache invalidation)
- [x] Harden `compress.rs` (ImageReader `Limits` anti-decompression-bomb)
- [x] Harden `folders.rs` (ignore client `ownerEmail`), `telegram.rs` (token validation, CRLF strip, encrypt token at rest), `analytics.rs` (encrypt token at rest), `skills.rs` (strict `https://`, no custom port, no `..`/`.`)
- [x] Enable `[observability]` + traces and bump `compatibility_date` in `cloudflare/wrangler.toml`

### P2 — Client Auth Hygiene, SW, PowerShell, Validators & Extension
- [x] Add `clearAllLocalCache()` in `src/shared/lib/localCache.ts` and update `logOut()` / `changeEmailPassword()` / remove shared `gemini_api_key` in `authService.ts` & `authStore.ts`
- [x] Update `src/shared/utils/validators.ts` password min 8 / max 256 (and align `SettingsPage.tsx`)
- [x] Update `src/app/pages/UserManagementPage.tsx` for one-time random temp password & primary admin protection
- [x] Update `public/sw.js` to bypass cache-first for `/tool-build-agent.mjs`, `/extensions/`, `/skills/`
- [x] Harden PowerShell script generator in `src/tools/storage/windowsSyncService.ts` (`sanitizePsComment`, safe quoting, `$env:TOOL_NOTE_TOKEN` fallback)
- [x] Checked `extensions/jira-full-exporter/content.js` — confirmed all dynamic `innerHTML` interpolations already pass through `escapeHtmlText()`

### Verification & Docs Sync
- [x] Add focused Rust unit tests & update/add Node security tests (`scripts/build-tool-v2-agent.test.mjs`, `scripts/log-analyzer.test.mjs`, `scripts/security-hardening.test.mjs`)
- [x] Pass `cargo test --lib` (`76/76`), `cargo check --target wasm32-unknown-unknown` (exit 0), `node --test scripts/*.test.mjs` (`134/134`), and `npm.cmd run build` (exit 0)
- [x] Sync `docs/changes/2026-12-26-security-production-hardening.md`, `docs/wiki/conventions.md`, `docs/wiki/runbook.md`, and mark this plan `done`

## Verification Evidence
- Rust Worker unit tests: **76/76 passed** (`1.23s`).
- Rust Worker WASM check: `cargo check --target wasm32-unknown-unknown --quiet` -> **exit 0**.
- Node test suite: **134/134 passed** (`2.20s`).
- Frontend production build: `npm.cmd run build` -> **exit 0** (`4.23s`).
