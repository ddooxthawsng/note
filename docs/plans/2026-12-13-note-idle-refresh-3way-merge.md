---
status: in-progress
module: notes
tags: [notes, 3-way-merge, idle-refresh, etag, conflict-resolution]
updated: 2026-12-13
---

# Idle Wake Refresh & 3-Way Block Auto-Merge for Notes

Related: [[00-Index]], [[architecture]], [[conventions]], [[2026-12-12-yjs-crdt-realtime-notes]].

## Goals
1. **Idle Wake Refresh (Zero idle D1 burn):** Prevent stale morning-to-afternoon sessions (`Alt+Tab`, second monitor, idle open modal) by refreshing clean notes (`!dirty`) on `window.focus`, `online`, `visibilitychange`, active-viewer 30s heartbeat (auto-sleeping after 2 min of inactivity), and wake-from-idle interaction (`>= 15s` since last check), backed by `ETag`/`304` on `GET /api/notes/:id`.
2. **Automatic 3-Way Merge (`Base` vs `Local` vs `Server`):** Track the base snapshot (`title`, `content`, `color`, `folderId`, `isShared`, `updatedAt`). When `PATCH /api/notes/:id` returns `409 NOTE_CONFLICT` (or a newer server version arrives while dirty), run a deterministic 3-way diff3 merge across note metadata and Tiptap HTML blocks/items (`<p>`, `<h1..h6>`, checklist items, `<li>`, `<pre>` lines, media/copy blocks):
   - **Non-overlapping edits:** Auto-merge cleanly, preserve live edits made while save was in-flight, update editor content while preserving cursor position when possible, advance `baseSnapshot` to `serverNote`, and immediately persist merged state with `expectedUpdatedAt = serverNote.updatedAt`.
   - **Overlapping edits on the exact same block/field:** Surface the conflict banner (`409`) so the user explicitly chooses without corrupting sentences.

## Verification Checklist
- [ ] Pure 3-way merge unit tests (`scripts/note-merge.test.mjs`) covering disjoint paragraphs, checklist toggles, list item insertions, `<pre>` code lines, metadata merge, live edits during in-flight save, and true same-block conflicts.
- [ ] Rust Worker unit/compile check for `GET /api/notes/:id` `ETag`/`304` (`cargo check` / `cargo test` in `cloudflare/`).
- [ ] Frontend TypeScript & production build (`npm.cmd run build`) + existing test suite (`node --test scripts/*.test.mjs`).
- [ ] Sync `docs/wiki/architecture.md`, `docs/changes/2026-12-13-notes-idle-refresh-3way-merge.md`, and mark plan `status: done`.
