---
status: done
module: multi
tags: [notes, tasks, rbac, storage, arke]
updated: 2027-01-01
---

# Master Plan — Note Links, Tasks Pro, Role `sub_admin`, & Arke Storage

> [!IMPORTANT] Resume Here
> **Current Slice:** **Completed (2027-01-01)** — All 4 slices implemented, reviewed (`Spec ✅ PASS, Quality ✅ APPROVED`), and verified (`cargo check --target wasm32-unknown-unknown`: 0 warnings; `node --test scripts/*.test.mjs`: 277/277 pass; `npm.cmd run build`: exit 0).
> **Approved Decisions:**
> - **A1 (Sub Admin vs Admin):** Admin-only = Cloudflare Monitor, System Metrics, global API Keys / Telegram Bot / AI Providers / Storage global config, and role hierarchy (only `admin` can grant/revoke `admin`/`sub_admin` or mutate `admin`/`sub_admin` targets). Staff (`admin` + `sub_admin`) = all 12 perms, managing regular `user` accounts, Build/Pod API shared resources, Chat groups, Skills, storage/AI non-config staff overrides.
> - **A2 (Note Links UX):** Edit mode normal click opens compact FloatingPopover (`Mở link`, `Copy URL`, `Sửa`, `Bỏ link`), `Ctrl/Cmd+Click` opens immediately in new tab; Read-only & ShareNotePage normal click opens immediately in new tab (`rel="noopener noreferrer"`).
> - **A3 (Workspace):** Implement directly in current workspace, preserving all pre-existing uncommitted/untracked changes.

## Slices Checklist
- [x] [[01-note-links]] — Clickable links in Notes (Tiptap `LinkMark`, `noteLinks.ts`, `ShareNotePage`, `NoteCard`, `sanitizeHtml` `//` fix, tests) — Spec ✅, Quality ✅ (36/36 tests + build)
- [x] [[02-tasks-pro]] — Tasks Pro upgrade (migration `0020_tasks_pro.sql`, Rust API + recurring + batch/reorder, List/Kanban/Calendar, Detail Drawer, Focus Timer, tests) — Spec ✅, Quality ✅ (wasm check + 36/36 tests + build)
- [x] [[03-sub-admin-rbac]] — Role `sub_admin` RBAC (Rust `is_staff`/`authenticate_staff`/anti-escalation, TS helpers, Admin-only locks, `UserManagementPage`, tests) — Spec ✅, Quality ✅ (wasm check + 31/31 tests + build)
- [x] [[04-storage-arke]] — Arke-inspired Storage upgrade (migration `0021_storage_tags_and_folders.sql`, `AuthStorageImage` 401 fix, Tabs/Dual-Pane, Photos/Columns views, Quick Look + ZIP Inspector + WebCrypto SHA-256, The Shelf, Power Search, Batch Rename + Undo, Tags, Duplicates/Insights, tests) — Spec ✅, Quality ✅ (wasm check + 37/37 tests + build)
- [x] Final Verification & Docs Sync (`cargo check --target wasm32-unknown-unknown`: 0 warnings, `node --test scripts/*.test.mjs`: 277/277 pass, `npm.cmd run build`: exit 0, change shard `docs/changes/2027-01-01-notes-tasks-subadmin-storage-arke.md`, wiki updated)

## SDD Ledger
- Plan created: 2027-01-01
- Working directly on `main` per user choice A3 (preserving existing dirty state; no git resets/reverts).
- Pending remote D1 migrations (do NOT run automatically): `cloudflare/migrations/0020_tasks_pro.sql`, `cloudflare/migrations/0021_storage_tags_and_folders.sql`.
