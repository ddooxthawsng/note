---
date: 2026-12-22
module: notes
type: contract-and-perf
related: [architecture, conventions, runbook]
---

# Notes: Fast Initial Load & Realtime Live Room with 3-Way Block Merge

## Summary
Implemented **Plan A** to dramatically speed up initial workspace load and enable multi-user realtime note collaboration without Yjs CRDT overhead or D1 migrations.

## Backend API & Realtime Protocol Changes
- **`GET /api/bootstrap` (`cloudflare/src/bootstrap.rs`):**
  - Removed `compute_storage_quota()` aggregate query from bootstrap (returns `"storageQuota": null`). Storage/Chat tools continue fetching quota lazily via `/api/storage/quota`.
- **`NOTE_LIST_COLUMNS` (`cloudflare/src/notes.rs`, `cloudflare/src/domain.rs`):**
  - List queries (`/api/bootstrap`, `GET /api/notes`) now truncate `content` to 800 characters (`SUBSTR(content, 1, 800)`) and emit `contentTruncated: true` (omitted when `false`) alongside `'[]' AS history_json`.
  - Public share endpoint `GET /api/notes/shared/:id` uses `NOTE_SHARED_PUBLIC_COLUMNS` (full `content`, `0 AS content_truncated`, `'[]' AS history_json`).
- **`GET /api/notes/:id/ws` (`cloudflare/src/notes.rs`, `cloudflare/src/chat_room_do.rs`):**
  - Reuses existing `CHAT_ROOM` Durable Object (`note-live:{noteId}`) with WebSocket Hibernation — zero new DO classes or D1 migrations.
  - Enforces JWT (query token allowed), `Notes` feature permission, non-deleted status, and collaborator ACL (`owner` / `edit` / `view` / `admin`).
  - `SocketAttachment` adds optional `email` and `role` (`#[serde(default)]`).
  - `presence` broadcasts now include `peers: [{ userId, displayName, email, role }]` while keeping `onlineUserIds` and `count`.
  - Supports client `{ type: "editing", active, field }` broadcast and server-pushed `note_saved` (with inline `content` up to 200 KB or `refetch: true`), `acl_changed`, and `note_deleted`.

## Frontend Changes
- **Initial Load Optimization:**
  - `authService.ts`: single-flight `bootstrapWorkspace()` + `waitForActiveBootstrap()` and deferred `refreshCurrentUser()` to eliminate duplicate boot requests.
  - `noteService.ts`, `folderService.ts`, `taskService.ts`: reuse active bootstrap result instead of firing duplicate `/api/notes`, `/api/folders`, `/api/tasks` requests; added `prefetchNote()` on `NoteCard` hover/focus.
  - `main.tsx` + `stackExporter.ts`: removed eager `initRustCore()` (1.09 MB WASM loads on-demand).
  - `App.tsx`, `NotesToolLayout.tsx`, `AppLayout.tsx`, `index.html`: lazy-loaded Notes routes, `EditorModal` (`tiptap`), and `NotesQuickChat`; deferred `ThreeBackground`; non-blocking trimmed Google Fonts.
- **Realtime Collaboration & Anti-Overwrite:**
  - `src/tools/notes/utils/noteBlockMerge.ts`: pure 3-way HTML block merge + title merge.
  - `src/tools/notes/services/noteLiveRoom.ts`: on-demand WS client connected only for collaborative/shared notes.
  - `EditorModal.tsx` + `TiptapEditor.tsx`: guards truncated notes from editing/saving until hydrated, preserves cursor on remote sync, displays collaborator avatars & `"đang sửa..."` badge, auto-merges non-overlapping edits (and simultaneous appends), and adds **"Gộp giữ cả 2"** on same-block conflicts.
