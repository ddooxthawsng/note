---
status: done
module: notes
tags: [notes, optimistic-locking, cache-fix, performance]
updated: 2026-12-12
---

# Note Edit Conflict Protection & Zero-Lag Rollback

Updated per user feedback (Yjs/DO realtime caused typing jank and required unapplied `collab_seq` D1 migration). Related: [[00-Index]], [[architecture]], [[conventions]], [[runbook]].

## Implemented Solution (Zero D1 Migration Required)
- **Removed Yjs CRDT & `NoteRoomDO`:**
  - Uninstalled `yjs`, `y-protocols`, `y-prosemirror`, `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-cursor`.
  - Removed `NoteRoomDO` (`cloudflare/wrangler.toml` keeps `v1`..`v2` and appends `v3` with `deleted_classes = ["NoteRoomDO"]` so Cloudflare cleans up the DO cleanly on deploy).
  - Removed `0011_note_collab_seq.sql` and all `collab_seq` references — compatible with existing D1 `notes` table immediately.
- **Fixed Cache & Self-Race Bugs (`noteService.ts`):**
  - `getNote(..., { bypassCache: true })` uses `cache: 'no-store'` on note open and tab refocus (`visibilitychange`).
  - `updateNote` no longer fires `notifyDataChanged` before `PATCH` completes when online, preventing stale `GET` overwrite races.
- **Serialized Save Queue + Atomic Optimistic Concurrency Control (`409 NOTE_CONFLICT`):**
  - `EditorModal.tsx` serializes saves (`saveInFlightRef` + `saveQueuedRef`) and tracks `baseUpdatedAtRef`.
  - `PATCH /api/notes/:id` in `cloudflare/src/notes.rs` validates `expectedUpdatedAt` via `has_note_version_conflict` and executes guarded `UPDATE notes ... WHERE id = ? AND updated_at = ?` with strictly monotonic `updated_at = now_ms().max(existing + 1)`.
  - On `409 NOTE_CONFLICT`, `EditorModal` pauses autosave and displays a conflict banner (`Tải bản mới nhất` / `Giữ bản của tôi` / `Xem bản mới`) instead of silently overwriting.
