---
date: 2026-12-29
module: perf-and-ws
type: optimization
status: done
tags: [cloudflare, workers, d1, durable-objects, websocket, ux]
---

# Forensic Leak Fix & System Speedup

## Summary
Addressed elevated Worker invocations (5,762/24h), D1 reads/writes (576k rows read, 10.2kR + 1.4kW queries), and high CPU latency (P90 40.54ms / P99 110.22ms) observed for a single-user session, and improved navigation responsiveness.

## Backend (`cloudflare/`)
- **Edge WebSocket Auto-Response (`chat_room_do.rs`)**: Configured `WebSocketRequestResponsePair` (`{"type":"ping"}` -> `{"type":"pong"}`) on `ChatRoomDO::new` (`cfg(target_arch = "wasm32")`) so hibernatable keepalive pings never wake the Durable Object isolate.
- **Lazy `history_json` on `PATCH /api/notes/:id` (`domain.rs`, `notes.rs`)**: Added `should_push_note_history_from_latest` using `json_extract(history_json, '$[0].savedAt')` so saves within the 5-minute coalescing window never read, parse, serialize, or rewrite the full `history_json` blob; conflict refetches and PATCH responses omit `history_json` to match `GET /api/notes/:id`.
- **Auth & Build Bootstrap (`auth.rs`, `build/helpers.rs`, `build/mod.rs`)**: Extracted `load_cached_user_by_uid` (60s `USER_CACHE`) and reused it in `authenticate_machine_token`; bumped `SHARED_ENV_CACHE_TTL_MS` to 60s; throttled `build_profiles.last_seen_at` writes to once per 5 minutes; skipped redundant `build_shared_env` and admin `notes` ACL queries in `/api/build/bootstrap`; switched `build_shell_commands` and `build_api_token_presets` queries to index-friendly `UNION ALL`.
- **Guarded DM Purge (`chat.rs`)**: Added a 1-row `SELECT 1 ... LIMIT 1` check before running expired DM attachment scans and `DELETE` batches.

## Frontend & Local Agent (`src/`, `public/tool-build-agent.mjs`)
- **Hidden-tab WebSocket hygiene**: Stopped heartbeats and reconnect storms when `document.hidden` is true across `buildHubSocket.ts` (45s ping / 12s pong timeout, clearing pong timer when hidden), `realtimeEvents.ts`, `chatService.ts`, and `noteLiveRoom.ts`. Default agent keepalive raised to 45s / 12s (`AGENT_VERSION` kept at `2.5.0`).
- **Polling, visibility & hover prefetching**: Raised WS-down fallback polling from 45s to 120s and gated `subscribeToTrash` on `!isRealtimeEventsConnected()`; applied WS-aware visibility cooldowns in `noteService.ts`, `folderService.ts`, and `EditorModal.tsx`; added 150ms hover-intent delay in `NoteCard.tsx` and 120s/IDB check in `prefetchNote`.
- **Cache & effect leak fixes**: Kept `etagCache` intact across `invalidateApiCachePrefix` (enabling `304 Not Modified`), added 20s TTL for `/api/build/bootstrap` (with `{ force: true }` on explicit refreshes), stopped clearing all `memorySnapshots` on cross-tab string broadcasts in `localCache.ts`, and stabilized `PodApiToolPage.tsx` / `LogAnalyzerPage.tsx` effects to depend on `userId` and refs (using `fetchShellCommands()` on shell command updates).
- **Route prefetching & local-time chart**: Added `src/app/navigation/routePrefetch.ts` wired into `App.tsx`, `AppSidebarRail.tsx`, and `ToolsDashboardPage.tsx`; updated `CloudflareMonitorPage.tsx` `formatBucketLabel` to render browser local hour instead of raw UTC.

## Verification
- `node --test scripts/*.test.mjs`: **221/221 passed** (`0` failed, includes `design-system-guard.test.mjs`, `build-realtime-e2e.test.mjs`, `build-tool-v2-sync.test.mjs`, `build-tool-v2-agent.test.mjs`, `security-hardening.test.mjs`, `skills-vault.test.mjs`).
- `npm.cmd run build` (`tsc -b && vite build`): **passed** in 5.04s.
- `cargo check --target wasm32-unknown-unknown --quiet`: **passed** (exit code `0`).
- `cargo test --lib --quiet`: blocked in this local shell (GNU toolchain's `dlltool.exe` fails with `CreateProcess` when invoked without full MinGW binutils/`as.exe`, and MSVC toolchain lacks `link.exe`).
- `cargo check --target wasm32-unknown-unknown --quiet` (re-run after cleanup): **passed** (exit code `0`).
- Production deploy not executed (requires explicit user confirmation via `node scripts/deploy-production.mjs`).
