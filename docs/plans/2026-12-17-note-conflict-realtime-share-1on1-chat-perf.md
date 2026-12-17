---
status: done
module: notes-chat-perf
tags: [notes, chat, realtime, performance, cloudflare, tdd]
updated: 2026-12-17
---

# Note Conflict Hygiene, Realtime Auto-Refresh, 1-on-1 DM Chat & Whole-System Performance

Related: [[00-Index]], [[architecture]], [[runbook]], [[2026-12-17-notes-chat-realtime-dm-perf]].

## Summary of Completed Workstreams

### 1. Note Save Coordinator & Backend Conflict Hygiene
- Added pure TypeScript `NoteSaveCoordinator` (`src/tools/notes/utils/noteSaveCoordinator.ts`) to serialize note saves, external metadata mutations, optimistic `baseUpdatedAt` tracking, and close flushing so concurrent actions never race into false `409 NOTE_CONFLICT` errors.
- Wired `EditorModal.tsx`, `noteService.ts`, and `noteStore.ts` to coordinate autosave, force-overwrite, metadata mutations, and conflict recovery through `NoteSaveCoordinator`.
- Hardened backend optimistic concurrency in `cloudflare/src/notes.rs` and `cloudflare/src/domain.rs`: added `is_untouched_owned_note` + `is_noop_content_patch`, atomic `UPDATE ... RETURNING id` checks, and metadata-only `build_notes_etag_seed` for low-cost `ETag` / `304` responses.

### 2. Realtime Auto-Refresh (`/api/events/ws`)
- Added `cloudflare/src/events.rs` exposing `GET /api/events/ws` (authenticated WebSocket upgrade) reusing the existing `CHAT_ROOM` Durable Object binding via per-user room key `user-events:{uid}` — zero extra DO bindings.
- Added collaborator diffing (`diff_collaborator_emails`, `collect_affected_emails`) and fan-out (`notify_users_by_uids`, `notify_users_by_emails`) triggered by note, folder, and chat mutations so shared notes/folders and DM updates push immediately to connected peers.
- Added frontend event client & parser (`src/shared/lib/realtimeEvents.ts`, `src/shared/lib/realtimeEventParser.ts`) hooked into `noteService.ts`, `folderService.ts`, and `chatService.ts`.

### 3. 1-on-1 DM Chat with 7-Day Retention & Fail-Safe Auto-Purge
- Added D1 migration `cloudflare/migrations/0011_chat_dm_retention_and_perf_indexes.sql` with retention/query indexes on `chat_messages`, `chat_attachments`, `chat_members`, `chat_rooms`, and `notes`.
- Updated `cloudflare/src/chat.rs` with strict 1-on-1 DM ACL & privacy (`deterministic_dm_room_id`, `can_create_chat_room`, `can_access_chat_room`, `can_mutate_chat_message`, `require_group_room_for_admin_manage`, `is_valid_chat_room_id` rejecting `user-events:` spoofing).
- Enforced 7-day DM retention (`CHAT_DM_RETENTION_DAYS = 7`, `CHAT_DM_RETENTION_MS`, `retentionDays: 7` API payload) with throttled 15-minute fail-safe auto-purge that cleans expired DM messages and chat-only attachments/blobs without touching Drive/Notes blobs.
- Updated `ChatToolPage.tsx`, `NewChatModal.tsx`, `chatService.ts`, `chatHelpers.ts`, and `types.ts` for 1-on-1 DM creation, privacy UX, and 7-day retention indicators.

### 4. Whole-System Performance & Bug Fixes
- Fixed control-character splitting in `cloudflare/src/trending.rs` (`sanitize_free_query` maps control chars to spaces before collapsing whitespace) and cleaned unused analytics/AI paths (`cloudflare/src/analytics.rs`, `cloudflare/src/ai.rs`).
- Upgraded `src/shared/lib/localCache.ts` to memory-first snapshot reads backed by IndexedDB with `BroadcastChannel` cross-tab invalidation/eviction.
- Added zero-serialization fast paths (`src/tools/notes/utils/noteCoreFast.ts`) wired into `noteCore.ts` for hot access-role, filtering, and sorting loops.
- Optimized `NotesSidebar.tsx`, `NotesList.tsx`, and `NotesQuickChat.tsx` rendering/subscription paths.
- Code-split 12 secondary routes in `src/app/App.tsx` via `React.lazy` + `Suspense`, and deferred/capped `ThreeBackground.tsx` (`AppLayout.tsx`, `AuthShell.tsx`) to idle initialization and 30fps rendering.

## Verification
- [x] Node unit tests: `node --test scripts/*.test.mjs` (includes new `note-save-coordinator`, `realtime-events`, `chat-dm`, and `note-core-fast` suites).
- [x] Rust Worker unit tests & WASM target check (`cargo test --lib` + `cargo check --target wasm32-unknown-unknown`).
- [x] Frontend TypeScript & Vite production build (`npm.cmd run build`).
- [x] Synced `docs/wiki/architecture.md`, `docs/wiki/runbook.md`, and `docs/changes/2026-12-17-notes-chat-realtime-dm-perf.md`.
