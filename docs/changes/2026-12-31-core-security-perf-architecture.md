---
status: done
module: core
tags: [security, performance, architecture, crypto, d1, refactor]
updated: 2026-12-31
---

# Core Hardening, Performance, `v2:` Crypto, Normalized Shares & Modularity (`2026-12-31`)

## Summary
Completed full P0/P1/P2 audit remediation across the Rust Worker (`cloudflare/`), WASM core (`rust-core/`), React frontend (`src/`), Local Build Agent (`public/tool-build-agent.mjs`), and automated repository guardrails without modifying live remote production state.

## P0 — Security Hardening & Rust Hygiene
- **Header-only file downloads:** `GET /api/files/:key` (`cloudflare/src/storage/mod.rs`) enforces `allow_query_token = false`; `getFileDownloadUrl` (`src/shared/lib/apiClient.ts`) defaults to omitting `?token=` (`options?.includeTokenQuery !== true`).
- **Private ETag caching & faster revocation:** `etag_json_response` (`cloudflare/src/http.rs`) emits `Cache-Control: private, no-cache` on `200`/`304`; `USER_CACHE_TTL_MS` lowered to `5_000ms` with uncached bypass (`should_bypass_user_cache`) on admin and auth-mutation routes (`cloudflare/src/auth.rs`).
- **Short-lived WS tickets:** Added `POST /api/auth/ws-ticket` (`30s` TTL, path-scoped `purpose: "ws"`), rejected on HTTP routes via `claims.purpose.is_some()` in `verify_jwt_at` (`cloudflare/src/crypto.rs`); wired `authenticate_ws` on all 5 Worker WS routes and `resolveWsUrl()` on all 5 FE WS clients (`realtimeEvents.ts`, `buildHubSocket.ts`, `chatService.ts`, `noteLiveRoom.ts`).
- **Zero `.unwrap()` / zero compiler warnings:** Eliminated production `.unwrap()` in `cloudflare/src/build/mod.rs` and `rust-core/src/office_preview.rs` and removed all 24 Rust warnings across `cloudflare/` and `rust-core/`.
- **FE hygiene:** Added `rel="noopener noreferrer"` (`CloudflareMonitorPage.tsx`), typed `ContextMenuItemData` replacing `data?: any` (`uiStore.ts`), commented bare `catch {}` blocks (`StorageDriveView.tsx`).

## P1 — First-Paint Bundle, Shared Agent Core & Agent Hardening
- **Lazy `domMax` & shell modals:** Split `src/shared/motion/motionFeatures.ts` for async `LazyMotion` in `MotionProvider.tsx` and lazy-loaded `CommandPalette` / `WorkspaceNavConfigModal` in `AppLayout.tsx`. Entry chunk `index-*.js` dropped **465.02 kB → 224.62 kB** (`68.46 kB` gzip, **-51.7%**), with zero Vite warnings.
- **Bounded LRU caches:** Added `MAX_CACHE_ENTRIES = 120` in `apiClient.ts` and `MAX_MEMORY_SNAPSHOTS = 100` in `localCache.ts`.
- **Shared cross-tool modules:** Promoted `src/shared/utils/clipboard.ts` (removed `src/tools/pod-api/clipboardCopy.ts`) and `src/shared/agent/agentTransport.ts` (removed `src/tools/build/agentHttp.ts`; eliminated all circular `build -> logs` imports).
- **Local Build Agent hardening (`public/tool-build-agent.mjs`):** Pinned `isAllowedUpdateUrl` localhost ports to `5173`/`4173` gated behind `--allow-dev-update` / `TOOL_AGENT_ALLOW_DEV_UPDATE=1`, added optional constant-time `expectedSha256` verification, and masked `AUTH_TOKEN` on startup unless `--show-token`.

## P2 — `v2:` Crypto, Distributed Rate Limit, Normalized Shares & God Components
- **`v2:` HKDF-SHA256 + AAD + `kid` rotation:** Added RFC 5869 `hkdf_sha256`, `AppEncKeys`, `is_encrypted_secret`, `encrypt_secret_with_aad`, and `decrypt_secret_with_aad` (`BUILD_K8S_ENC_KEY_PREV` rotation + transparent legacy `v1:` fallback) in `cloudflare/src/crypto.rs`, wired across `build/`, `auth.rs`, `config.rs`, `ai/mod.rs`, `analytics.rs`, and `telegram.rs`.
- **Distributed auth rate limiting:** Added `evaluate_sliding_window_rate_limit` + `POST /rate-limit` in `cloudflare/src/chat_room_do.rs` and `check_rate_limit_distributed` in `cloudflare/src/auth.rs` for `/login`, `/signup`, and `/change-password`.
- **Normalized sharing migration (`0016_note_shares_and_perf.sql`):** Created idempotent `note_shares` and `folder_shares` tables + indexes + `json_each` backfill; updated `notes.rs`, `folders.rs`, and `bootstrap.rs` to maintain shares and use indexed joins with graceful pre-migration `no such table` fallback to legacy `LIKE` SQL.
- **Decomposed 4 frontend God components:**
  - `LogAnalyzerPage.tsx` (`2,015 → ~670` lines): `useLogK8sStream.ts`, `useLogAiDiagnosis.tsx`.
  - `PodAuthConfigTab.tsx` (`3,081 → 1,894` lines): `AuthPresetEditorPanel.tsx`, `AuthPresetResultPanel.tsx`.
  - `BuildShellTab.tsx` (`5,009 → 3,947` lines): `ShellResponsePanel.tsx`, `ShellCommandSidebar.tsx`.
  - `BuildToolPage.tsx` (`5,937 → 4,842` lines): `BuildModalsHost.tsx`, `useBuildK8sManager.ts`, `useBuildRunOrchestrator.ts`.

## Guardrails & Test Hygiene
- Fixed leaked HTTP/WS/CONNECT/upstream sockets in `scripts/build-tool-v2-agent.test.mjs` (`trackServerSockets()`); suite now exits cleanly in ~5.9s with 23/23 passing.
- Added `scripts/architecture-security-guard.test.mjs` (12 automated assertions) and codified enforceable rules in `docs/wiki/conventions.md`, `docs/wiki/architecture.md`, `docs/wiki/runbook.md`, and `AGENTS.md` (Section 5).
- Removed 3 stale tracked `extensions/jira-bulk-updater/.vscode/*.json` entries from git index.
