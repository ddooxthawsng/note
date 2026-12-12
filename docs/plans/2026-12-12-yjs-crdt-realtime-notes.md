---
status: done
module: notes
tags: [notes, yjs, crdt, durable-objects, realtime]
updated: 2026-12-12
---

# Realtime Note Co-Editing (Yjs CRDT + Cloudflare Durable Object)

Plan execution record for Google Docs-style collaborative editing in [[00-Index]], adhering to [[conventions]] and [[architecture]].

## Architecture Overview
- **Authoritative CRDT Room (`NoteRoomDO`):** One SQLite-backed Durable Object instance per `noteId` (`NOTE_ROOM` binding, migration `v2`).
  - Stores incremental Yjs binary updates in `y_updates (seq INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB, created_at INTEGER)`.
  - Uses WebSocket Hibernation (`accept_web_socket`) with serialized `NoteSocketAttachment` (`socketId`, `userId`, `displayName`, `email`, `role`, `canEdit`, `awarenessClientId`).
  - Binary wire protocol: `0x01` `SYNC_UPDATE`, `0x02` `SYNC_COMPLETE`, `0x03` `AWARENESS`, `0x04` `COMPACT`, `0x05` `SEED_UPDATE`, `0x06` `UPDATE_ACK`, `0x07` `COMPACT_NEEDED`.
  - Atomic single-seeder lease in `note_meta` (`seed_claim`) prevents duplicate HTML-to-CRDT seeding races.
- **Worker API (`cloudflare/src/notes.rs`):**
  - `GET /api/notes/:id/ws` upgrades authenticated & ACL-checked WebSockets into `NoteRoomDO`.
  - `PATCH /api/notes/:id` enforces monotonic `collabSeq` (`0011_note_collab_seq.sql`) so stale HTTP snapshots never overwrite newer content, and notifies `NoteRoomDO` on metadata/ACL/delete changes.
- **Frontend (`src/tools/notes/`):**
  - `YjsNoteProvider` handles binary WS framing, 40ms `Y.mergeUpdates` micro-batching, 80ms throttled Awareness cursors, unsent offline queue in IndexedDB, and exponential backoff reconnect.
  - `TiptapEditor` binds `@tiptap/extension-collaboration` (`history: false` on `StarterKit`) and `@tiptap/extension-collaboration-cursor`.
  - `EditorModal` coordinates single-seeder hydration, `Y.Text` title diffing with caret preservation, `Y.Map` color sync, presence avatars, and serialized D1 snapshot persistence.
  - `noteService` fixes the `updateNote` self-race and `apiClient` 60s RAM cache bypass (`no-store`).

## Verification Targets
- `node scripts/note-collab.test.mjs`
- `node scripts/storage-selection.test.mjs`
- `npm.cmd run build`
- `cargo test --lib` (in `cloudflare/`, see [[runbook]])
- `worker-build --release` (in `cloudflare/`)
