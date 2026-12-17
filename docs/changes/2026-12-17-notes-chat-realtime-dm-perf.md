---
status: active
module: notes-chat
kind: contract-and-schema
updated: 2026-12-17
---

# Note Save Coordinator, Realtime User Events WS, 1-on-1 DM Retention & Perf Indexes

Related: [[architecture]], [[runbook]], [[2026-12-17-note-conflict-realtime-share-1on1-chat-perf]].

## 1. D1 Schema & Index Migration (`0011`)
- Added `cloudflare/migrations/0011_chat_dm_retention_and_perf_indexes.sql` creating 6 idempotent indexes:
  - `idx_chat_messages_created_at` on `chat_messages(created_at)`
  - `idx_chat_attachments_created_at` on `chat_attachments(created_at)`
  - `idx_chat_members_user_room` on `chat_members(user_id, room_id)`
  - `idx_chat_rooms_type_updated` on `chat_rooms(type, updated_at DESC)`
  - `idx_notes_folder_user` on `notes(folder_id, user_id)`
  - `idx_notes_user_deleted_updated` on `notes(user_id, is_deleted, updated_at DESC)`

## 2. Realtime WebSocket Contract (`GET /api/events/ws`)
- Added `cloudflare/src/events.rs` and wired `GET /api/events/ws` in `cloudflare/src/lib.rs`:
  - Requires authenticated approved user (`authenticate(req, env, true, true, false)`) and `Upgrade: websocket` header (returns `426 Upgrade Required` otherwise).
  - Reuses the existing `CHAT_ROOM` Durable Object namespace with isolated per-user key `user-events:{uid}` (and rejects `user-events:` prefix in `is_valid_chat_room_id` on chat endpoints to prevent room spoofing).
  - Diffs added/removed/kept collaborator emails (`diff_collaborator_emails`, `collect_affected_emails`) and fans out realtime invalidation events via `notify_users_by_uids` / `notify_users_by_emails` when notes, folders, or DM rooms/messages change.
  - Client consumer implemented in `src/shared/lib/realtimeEvents.ts` + `src/shared/lib/realtimeEventParser.ts`.

## 3. 1-on-1 DM ACL, Privacy & 7-Day Retention Contract
- **Room Creation & Privacy (`cloudflare/src/chat.rs`):**
  - Any approved user with Chat permission can open a 1-on-1 DM (`can_create_chat_room`), deterministically keyed as `dm-{uid_a}-{uid_b}` (`deterministic_dm_room_id`). Group room creation/management remains admin-only (`require_group_room_for_admin_manage`).
  - `can_access_chat_room` restricts DM visibility strictly to room members (`is_member`); admins can only bypass membership for `group` rooms, never private 1-on-1 DMs.
  - `can_mutate_chat_message` allows message authors to edit/delete their own messages in `dm` and `quick_drop` rooms (plus admins).
- **7-Day Retention & Fail-Safe Purge:**
  - Enforces `CHAT_DM_RETENTION_DAYS = 7` (`CHAT_DM_RETENTION_MS = 7 * 86_400_000`) and exposes `retentionDays: 7` on DM room metadata (`src/tools/chat/types.ts`).
  - Throttled auto-purge (every 15 minutes via `LAST_DM_PURGE_MS`) filters/deletes DM messages older than `dm_retention_cutoff_ms(now_ms)` and removes only unreferenced chat-scoped attachment blobs (R2 / D1 `file_blobs`), leaving Drive and Notes attachments untouched.

## 4. Note Save Conflict & Coordinator Contract
- **Backend (`cloudflare/src/notes.rs`, `cloudflare/src/domain.rs`):**
  - Uses `is_untouched_owned_note` and `is_noop_content_patch` to avoid spurious `409 NOTE_CONFLICT` rejections on untouched owner notes or no-op content patches.
  - Executes atomic conditional updates via `UPDATE ... RETURNING id` so concurrent writes cannot silently overwrite newer revisions.
  - Generates lightweight metadata-only ETags (`build_notes_etag_seed`) for `GET /api/notes` (`304 Not Modified`).
- **Frontend (`src/tools/notes/utils/noteSaveCoordinator.ts`, `EditorModal.tsx`, `noteService.ts`):**
  - `NoteSaveCoordinator` serializes in-flight saves, queued saves, external metadata mutations (`runSerializedMutation`), and modal close flushes while keeping `baseUpdatedAt` monotonically aligned with server mutations.
