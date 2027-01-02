---
status: done
module: multi
date: 2027-01-01
tags: [notes, tasks, rbac, sub_admin, storage, arke, d1, rust]
---

# Change Shard: Note Links, Tasks Pro, Role `sub_admin`, & Arke Storage

## Summary
- **Notes Clickable Links (`src/tools/notes/`):** Added pure URL utility `noteLinks.ts`, custom Tiptap `LinkMark` (zero new npm packages), paste/space/enter auto-linking (`hardBreak`-safe), edit-mode `FloatingPopover` (`Mở`, `Copy`, `Sửa`, `Bỏ link`) + `Ctrl/Cmd+Click` new tab, read-only & `ShareNotePage` new-tab enforcement, `NoteCard` domain chip, and closed protocol-relative `//` bypass in `src/shared/utils/sanitizeHtml.ts`.
- **Tasks Pro (`cloudflare/migrations/0020_tasks_pro.sql`, `cloudflare/src/tasks.rs`, `src/tools/notes/tasks/`):** Added `status` (`todo|in_progress|done`), `description` (clickable links), `subtasks_json`, `tags_json`, `recurrence` (`daily|weekly|monthly` spawning next sibling on completion), `linked_note_id`, `sort_order`, `completed_at`, `POST /api/tasks/batch` (chunked 200), `POST /api/tasks/reorder`, rolling-deploy fallbacks, plus modular **List / Kanban / Calendar** views, `TaskDetailDrawer` (`Sheet` + Focus Timer + Subtasks + Linked Note), `TaskQuickAdd` (AI parser enriched), and `TaskBulkBar`.
- **Role `sub_admin` RBAC (`cloudflare/src/domain.rs`, `auth.rs`, `src/shared/utils/permissions.ts`, UI):** Added 3-tier role (`admin | sub_admin | user`) with strict anti-escalation (`validate_staff_user_mutation`, `authenticate_staff`, cache bypass). **Admin-only (`admin`)** locks Cloudflare Monitor, System Metrics, global config/API keys (`analytics.rs`, `telegram.rs`, `config.rs`, `auth.rs:/api/admin/metrics`, `ai/mod.rs:/api/ai/test-model`, `/api/ai/retention`, private AI chat sessions), and role assignment. **Staff (`admin|sub_admin`)** grants 12 perms, managing regular `user` accounts, Build/Pod API shared resources, Chat groups, Skills, and Storage overrides.
- **Arke-Inspired Storage (`cloudflare/migrations/0021_storage_tags_and_folders.sql`, `cloudflare/src/storage/`, `src/tools/storage/`):** Added `storage_files.tags_json`, single-file name validation parity (`validate_single_file_name`), `batch_rename`, `set_tags`/`add_tag`/`remove_tag`, zero-dependency ZIP reader (`zipArchive.ts`, 50 MB zip-bomb cap + streaming guard), pure `arkeQuery.ts` (search syntax `ext:/type:/size:/dm:/tag:/is:starred`, recursive folder stats, ReDoS-guarded batch rename + Undo, duplicates/insights, photos timeline), `AuthStorageImage` (header-only 401 fix w/ bounded LRU cache), **Tabs & Dual-Pane**, **Photos / Miller Columns**, **The Shelf**, **Quick Look (`Space` + `←/→` + ZIP Inspector)**, **Split Preview Pane (WebCrypto SHA-256 inlined into `storageService.ts`)**, **Batch Rename Modal**, and **Duplicates/Insights Modal**. *(Un-wired `storage_folders.color` trimmed during ponytail cleanup.)*
- **Ponytail Audit Cleanup (2027-01-01):** Removed 4 untracked trending leftovers (`0017`–`0019`, `2026-12-31-trending-v2.md`); removed un-wired `storage_folders.color` (`0021`, Rust, TS); unified D1 helpers (`build_in_placeholders`, `dedup_trim_ids`, `is_missing_column_error`) in `cloudflare/src/http.rs`; pruned `#[allow(dead_code)]` from 12 → 1 (only macro-required `ChatRoomDO::env`); removed `class-variance-authority` dependency (plain variant records in `Button.tsx`/`Badge.tsx`); unified `isSafeLinkHref` → `isSafeAnchorHref`; removed `formatStorageBytes`, `saveStorageBlob`, duplicate `getFileMimeIcon`, `utils/sha256.ts`, and verified dead exports.

## Pending Remote D1 Migrations (Manual Deploy Step)
- `cloudflare/migrations/0020_tasks_pro.sql`
- `cloudflare/migrations/0021_storage_tags_and_folders.sql`
*(Apply via `node scripts/deploy-production.mjs` before deploying Worker; rolling-deploy fallbacks protect existing endpoints meanwhile.)*

## Contract Impact
- **D1 Schema:** Added columns & index in `0020_tasks_pro.sql` and `storage_files.tags_json` in `0021_storage_tags_and_folders.sql`.
- **Auth/RBAC:** New role `'sub_admin'`; `GET/PATCH/DELETE /api/admin/users*` accept staff scoped to `'user'` targets for `sub_admin`.
- **APIs:** Added `POST /api/tasks/batch`, `POST /api/tasks/reorder`; extended `/api/tasks*`, `PATCH /api/storage/files/:id`, `PATCH /api/storage/folders/:id`, `POST /api/storage/files/batch`.
- **Prefs (`users.preferences_json`):** Extended `notes` (`taskViewMode`, `taskSortBy`, `taskGroupBy`) and `storage` (`iconZoom`, `splitPreviewOpen`, `pinnedTabs`, `viewLayout`).
