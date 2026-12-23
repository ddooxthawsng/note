---
status: done
module: build-tool
tags: [build-tool, cloudflare, d1, relay, k8s, shell, apk]
updated: 2026-12-23
---

# Build Tool v2 — Account Profiles, Cloud Relay, Idempotent K8s, Shell/API & APK v2.2.0

## Summary of Contract, Schema & Infrastructure Changes
- **D1 Migration `cloudflare/migrations/0012_build_tool_accounts_env_shell.sql`:** Added 4 tables (`build_profiles`, `build_shared_env`, `build_k8s_configs`, `build_shell_commands`) + 3 indexes (`tool-note-db` now has 29 tables).
- **Zero-Dep Secret Encryption (`cloudflare/src/crypto.rs`):** Ruling to avoid offline-blocked `aes-gcm` crate by implementing Encrypt-then-MAC (`HMAC-SHA256-CTR` with 16-byte CSPRNG nonce + domain-separated `enc`/`mac` keys + constant-time `HMAC-SHA256` verification, format `v1:<nonce_b64>:<ct_and_tag_b64>`).
- **Worker API & Durable Object Relay (`cloudflare/src/build.rs`, `cloudflare/src/chat_room_do.rs`, `cloudflare/src/notes.rs`):**
  - Account-scoped profiles (`/api/build/bootstrap`, `/api/build/profiles`, machine token issue/revoke with header-only `tnm_...` auth + constant-time SHA-256 hash comparison).
  - Global shared env (`/api/build/env/:key`) with 15s Worker cache + immediate invalidation; any `buildTool` user can add/edit, only Admin can delete or downgrade `is_secret: 1 -> 0`. Unreadable ciphertexts surface `hasDecryptError: true` instead of silent overwrite.
  - Admin Cloud K8s configs (`/api/build/k8s-configs/:configId/:envId`, max `512 KB`, encrypted at rest, raw content omitted from bootstrap; `/material` guarded by note read ACL + `Cache-Control: no-store`).
  - Fast pre-build version check (`GET /api/build/template/:noteId/versions` with `ETag`/`304`).
  - Saved Shell / API (`curl`) library (`/api/build/shell-commands` + fail-closed masked `record-run` history capped at 10 entries / `4 KB` snippet).
  - Reused `ChatRoomDO` WebSocket Hibernation for `build-hub:{uid}` (1 agent socket per `profileId`, duplicate evicted with close code `4002`, 20 web socket cap, spoof-proof `profileId` overwrite, live `agent_status` attachment updates) and `build-template:{noteId}` (`active_builds_v1` 30m TTL, 100-entry cap, `X-Access-Role` blocks read-only Viewers from mutating presence/sync state).
- **Local Build Agent v2.0.0 (`public/tool-build-agent.mjs`):**
  - Zero npm deps, pinned allowed origins (removed wildcard `*.web.app` / `*.firebaseapp.com`), RFC 6455 outbound WS client with 15s handshake timeout + 25s ping/10s pong watchdog + 16 MB fragmented cap + reconnect stop on `4001`/`4002`.
  - Keep-alive HTTP/HTTPS agents + LRU 16 kubeconfig parse cache + default TLS verification (`rejectUnauthorized: true`) on `web-api` + `readKubeTlsAsset` empty-baseDir guard + leading-`-` kubectl arg guard.
  - Idempotent K8s `set-image` (`already-synced` / `cluster-ahead` / RFC 6902 `test` op with single `409`/`422` re-GET retry).
  - Unified loopback HTTP & WS relay handlers (`handleK8sCollectPayload`, `handleK8sSetImagePayload`), `MAX_AGENT_CONCURRENT_RUNS = 12`, `30m`/`2m` timeouts (exit `124`), HTTP client-disconnect kill, 50ms/16KB output batching, 500-line/10m ring buffer (`run_attach`).
- **Frontend & Android APK v2.2.0 (`src/tools/build/*`, `src-tauri/tauri.conf.json`, `src/app/pages/DownloadAppPage.tsx`):**
  - Replaced permanent left sidebar (`BuildDeploySidebar.tsx`) with `BuildTopControlStrip.tsx` + slide-over/bottom-sheet drawers, **Dọc / Ngang 2 bên** split, **Gọn / Đầy đủ** card density, **Tự đẩy K8s** checkbox, **Online PC Picker** modal, and `Shell / API` tab (`BuildShellTab.tsx` + `curlParser.ts`).
  - 3-layer concurrent build sync (`buildSyncEngine.ts`, `buildApiClient.ts`, `buildHubSocket.ts` with `250ms` grace timer, `35s` RPC timeout, `sendRunAttach` reconnect replay), monotonic bump, `forceRevert: true` (**Hoàn tác ver**), and 3-option Pre-build Pending-Deploy Guard.

## Verification Evidence
- Rust Worker: `cargo test --lib --offline` -> **69/69 passed**, `cargo check --target wasm32-unknown-unknown --offline` -> **0 errors, 0 warnings**.
- Node suite: `50/50 passed` across `build-tool-v2-{agent,sync}.test.mjs`, `build-profiles.test.mjs`, `build-template-schema.test.mjs`, `build-tool-parser.test.mjs`, `k8s-version-check.test.mjs`, `realtime-events.test.mjs`.
- Frontend build: `npm.cmd run build` -> **exit 0** (`3.73s`).
- D1 migration `0012`: applied remotely to `tool-note-db` (`num_tables: 29`).
- Worker deploy: `https://tool-note-api.thangdo-note.workers.dev` (Version ID `b13a2c9a-8bf4-456c-b5cc-1632635d7e4c`, startup `2 ms`, gzip `907.45 KiB`).
- Pages deploy: `https://bf2925b1.thangdo-note.pages.dev` (`main`).
- Android APK v2.2.0: `npx.cmd tauri android build --apk --debug --target aarch64` -> **exit 0** (`54s`), copied to `Tool-debug.apk`.
