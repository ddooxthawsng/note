---
status: done
module: platform-migration
updated: 2026-12-07
tags: [plan, cloudflare, migration, skills, chat]
---

# Plan: 100% Cloudflare Migration + Agent Skills Builder + Realtime Chat

> [!success] Live Deployment Active (2026-12-07)
> - **Frontend (Cloudflare Pages):** https://thangdo-note.pages.dev
> - **API & WebSockets (Cloudflare Workers + D1 + Durable Objects):** https://tool-note-api.thangdo-note.workers.dev
> - **Super Admin:** `ddooxthawsng@gmail.com` / `12345678` (D1 `tool-note-db`, ID `6abb30b3-3b88-46e1-8ff7-11a1da7bcdb3`)
> - **File Storage:** D1 chunked blob fallback (`<= 10 MB`) + Telegram Drive (`> 10 MB`); switch to R2 (`<= 25 MB`) anytime after enabling R2 in Cloudflare Dashboard and uncommenting `[[r2_buckets]]` in `cloudflare/wrangler.toml`.

> [!note] Related Wiki Docs
> [[00-Index]] · [[architecture]] · [[conventions]] · [[adr-log]] · [[runbook]]

## Requirements Locked
1. **100% Cloudflare Stack:** Migrate Hosting, Auth, Database, Storage, and Realtime off Firebase onto Cloudflare (`Pages` + `Workers` + `D1` + `R2` + `Durable Objects`). Remove Python `markitdown` backend (`backend/`).
2. **Domain:** Use free `*.pages.dev` + `*.workers.dev` first (custom domain attachable later without code changes).
3. **Custom Auth & Data Preservation:**
   - Remove Google OAuth; keep Email/Password auth only.
   - Migrate **all** existing Firestore accounts into D1 with default password `12345678` (`must_change_password = 1`).
   - Preserve `ddooxthawsng@gmail.com` as `role = 'admin'`, `status = 'approved'`.
   - Preserve **100%** of existing notes (`id`, `userId`, `title`, `content`, `folderId`, `tags`, `isPinned`, `isFavorite`, `type`, `wordCount`, `color`, `isDeleted`, `isShared`, `sharedWith`, `sharedPermissions`, `lastEditedBy`, `order`, `history`, `attachments`, timestamps) plus `folders`, `tasks`, `appConfig`, `telegramFiles`, `telegramFolders`.
4. **Screen 1 — Agent Stack & Skills Builder (`/tools/skills`):**
   - Store and manage GitHub skill links, fetch `SKILL.md` & metadata from GitHub, select base docs + matching skills, and export in `agent-global-stack-and-wiki-v2` layout (`SYSTEM_PROMPT.md`, `docs/`, `scripts/ensure-global-stack.{ps1,sh}`, `.agents/skills/<slug>/SKILL.md`).
   - Dual export: `.zip` (`fflate`) + direct local directory write (`window.showDirectoryPicker()`).
5. **Screen 2 — Realtime Chat & Quick File Drop (`/tools/chat`):**
   - Personal **Quick Drop (Saved Messages)** + Direct Messages + Group rooms over Durable Object WebSockets (`ChatRoomDO`).
   - Fast file transfer (drag-and-drop, `Ctrl+V` image/file paste, multi-file queue, progress bar, inline preview): **R2** primary (`<= 25 MB`) + **Telegram Drive** fallback (`> 25 MB`).

---

## Phase 0 — Firestore → D1 Export & Seed (`scripts/export-firestore-to-d1.mjs`)

### Files
- `scripts/export-firestore-to-d1.mjs`
- `.gitignore` (ensure local service account JSON & export dumps are ignored)
- Output: `scripts/firestore-backup.json` (local only, gitignored) + `cloudflare/migrations/0002_seed_from_firestore.sql`

### Behavior
1. Authenticate locally with `firebase-admin` using a local Service Account JSON (`GOOGLE_APPLICATION_CREDENTIALS` or CLI path arg).
2. Read all documents from Firestore collections: `users`, `notes`, `folders`, `tasks`, `appConfig`, `telegramFiles`, `telegramFolders`.
3. Convert every Firestore `Timestamp` to epoch milliseconds (`number | null`), preserving exact document `id`s and JSON arrays/objects (`tags`, `sharedWith`, `sharedPermissions`, `history`, `attachments`, `manifest`, `source`).
4. For each user:
   - Generate random 16-byte salt + PBKDF2-SHA256 (`100000` iterations, `32` bytes) hash of `12345678` (matching Cloudflare Workers Web Crypto limit).
   - Set `must_change_password = 1`.
   - Normalize `email = email.toLowerCase()`. If `email === 'ddooxthawsng@gmail.com'`, force `role = 'admin'`, `status = 'approved'`.
5. Emit deterministic `INSERT OR REPLACE INTO ...` SQL statements into `cloudflare/migrations/0002_seed_from_firestore.sql` using properly escaped SQL literals.
6. Emit a parity verification summary comparing Firestore collection counts against parsed SQL insert counts.

### Verification
- Focused unit test (`scripts/export-firestore-to-d1.test.mjs` or self-check): verifies `NoteDoc` with `history`, `attachments`, `sharedPermissions`, and `Timestamp` maps losslessly and produces valid PBKDF2 hash verifiable in Web Crypto.
- Run against real Firestore export and verify row counts match 1:1 with zero dropped notes.

---

## Phase 1 — Cloudflare Backend (`cloudflare/`)

### Files
- `cloudflare/package.json`, `cloudflare/tsconfig.json`, `cloudflare/wrangler.toml`
- `cloudflare/migrations/0001_init.sql`
- `cloudflare/src/index.ts` — Router, CORS, JSON helpers, global error handler
- `cloudflare/src/auth.ts` — PBKDF2-SHA256 (`100000` iter), HMAC-SHA256 JWT, auth middleware (`requireAuth`, `requireApproved`, `requireAdmin`)
- `cloudflare/src/notes.ts` — Notes CRUD, soft delete/restore, 30-entry history, ACL parity (`owner`, `isShared`, `sharedWith`/`sharedPermissions` `view` vs `edit` with immutable fields)
- `cloudflare/src/folders.ts` — Folders CRUD & sharing ACL parity
- `cloudflare/src/tasks.ts` — Tasks CRUD (owner/admin)
- `cloudflare/src/config.ts` — `appConfig` (`telegram`, `gemini` read for approved users, write for admin)
- `cloudflare/src/telegram.ts` — `telegramFiles` & `telegramFolders` CRUD
- `cloudflare/src/skills.ts` — Skills catalog CRUD + GitHub URL parser & `SKILL.md` / repo metadata fetcher (`/api/skills/fetch-github`)
- `cloudflare/src/r2.ts` — R2 upload (`<= 25 MB`), authenticated stream download (`Content-Disposition: inline` for images/PDF, safe fallback for others), delete
- `cloudflare/src/chat.ts` & `cloudflare/src/chatRoomDO.ts` — Chat rooms, membership checks, D1 message persistence, and Durable Object WebSocket Hibernation broadcast

### D1 Schema (`0001_init.sql`)
- `users (uid PK, email UNIQUE, password_hash, password_salt, must_change_password, display_name, photo_url, role, status, gemini_api_key, created_at, updated_at)`
- `folders (id PK, user_id, owner_email, name, parent_id, sort_order, shared_with_json, shared_permissions_json, created_at)`
- `notes (id PK, user_id, title, content, folder_id, tags_json, is_pinned, is_favorite, type, word_count, color, is_deleted, is_shared, shared_with_json, shared_permissions_json, last_edited_by, sort_order, history_json, attachments_json, created_at, updated_at, deleted_at)`
- `tasks (id PK, user_id, title, is_completed, due_date, priority, created_at, updated_at)`
- `app_config (doc_id PK, data_json, updated_by, updated_at)`
- `telegram_files (id PK, user_id, manifest_json, source_json, folder_id, saved_at)`
- `telegram_folders (id PK, user_id, name, parent_id, created_at)`
- `skills (id PK, slug UNIQUE, name, repo_url, skill_md_url, description, category, tags_json, cached_skill_md, default_selected, created_by, created_at, updated_at)`
- `chat_rooms (id PK, type, name, owner_id, created_at, updated_at)` (`type`: `'quick_drop' | 'dm' | 'group'`)
- `chat_members (room_id, user_id, role, joined_at, PRIMARY KEY (room_id, user_id))`
- `chat_messages (id PK, room_id, sender_id, sender_name, text, reply_to_id, created_at)`
- `chat_attachments (id PK, message_id, room_id, storage_type, r2_key, telegram_manifest_json, file_name, mime_type, size_bytes, created_at)`
- Indexes: `idx_notes_user_deleted (user_id, is_deleted, updated_at)`, `idx_notes_deleted (user_id, is_deleted, deleted_at)`, `idx_tasks_user (user_id)`, `idx_chat_msg_room (room_id, created_at)`.

### API Endpoints
- **Auth & Admin:** `POST /api/auth/login`, `POST /api/auth/signup`, `GET /api/auth/me`, `POST /api/auth/change-password`, `PATCH /api/auth/profile`, `GET /api/admin/users`, `PATCH /api/admin/users/:uid`, `DELETE /api/admin/users/:uid`, `GET /api/admin/metrics`
- **Notes / Folders / Tasks:** `GET/POST /api/notes`, `GET /api/notes/trash`, `GET /api/notes/shared/:id` (public when `isShared = 1`), `PATCH/DELETE /api/notes/:id`, `POST /api/notes/batch-move`, `GET/POST /api/folders`, `PATCH/DELETE /api/folders/:id`, `GET/POST /api/tasks`, `PATCH/DELETE /api/tasks/:id`
- **Config & Telegram:** `GET/PUT /api/config/:docId`, `GET/POST /api/telegram/files`, `PATCH/DELETE /api/telegram/files/:id`, `GET/POST /api/telegram/folders`, `DELETE /api/telegram/folders/:id`
- **Skills:** `GET/POST /api/skills`, `PATCH/DELETE /api/skills/:id`, `POST /api/skills/fetch-github`
- **R2 & Chat:** `POST /api/files/upload`, `GET/DELETE /api/files/:key`, `GET/POST /api/chat/rooms`, `GET/POST /api/chat/rooms/:roomId/messages`, `GET /api/chat/rooms/:roomId/ws` (WebSocket upgrade)

---

## Phase 2 — Frontend Migration (`src/` → Cloudflare API)

### Files
- **New:** `src/shared/lib/apiClient.ts` (JWT storage, Bearer header, 401 handling), `src/shared/lib/localCache.ts` (IndexedDB store for offline Notes/Folders/Tasks + queued writes synced via `networkStore.ts`)
- **Update Auth:** `src/shared/services/authService.ts`, `src/shared/store/authStore.ts`, `src/shared/hooks/useAuth.ts`, `src/shared/types/user.ts`, `src/features/auth/pages/LoginPage.tsx`, `src/features/auth/pages/SignupPage.tsx`, `src/features/auth/pages/ForgotPasswordPage.tsx`, `src/app/pages/SettingsPage.tsx` (add Change Password form + notice when `mustChangePassword` is true; remove Google sign-in button)
- **Update Tools & Admin:** `src/tools/notes/services/{noteService,folderService}.ts`, `src/tools/notes/tasks/services/taskService.ts`, `src/tools/notes/pages/ShareNotePage.tsx`, `src/tools/notes/types/{note,folder}.ts`, `src/tools/notes/tasks/types/task.ts`, `src/tools/telegram/{telegramApi,telegramLibraryService}.ts`, `src/app/pages/UserManagementPage.tsx`, replace `src/app/pages/FirebaseMonitorPage.tsx` with `CloudflareMonitorPage.tsx`
- **Architecture Diagram:** Create `docs/architecture/system-topology.canvas`
- **Cleanup (only after D1 data & auth parity verified):** Remove `firebase` & `firebase-tools` from `package.json`, delete `src/shared/lib/firebase.ts`, `src/shared/lib/offlineWrite.ts`, `backend/`, `firebase.json`, `firestore.rules`, `firestore.indexes.json`, `.firebaserc`.

---

## Phase 3 — Agent Stack & Skills Builder (`/tools/skills`)

### Files
- **Dependency:** Add `fflate` (tiny client-side ZIP generator) to `package.json`.
- **Module (`src/tools/skills/`):**
  - `types.ts` — `SkillItem`, `StackExportOptions`, `GeneratedStackFile`
  - `skillService.ts` — CRUD via `/api/skills`, GitHub URL parsing & preview fetch via `/api/skills/fetch-github`
  - `stackTemplates.ts` — Templates matching `c:\Users\NEO\Downloads\agent-global-stack-and-wiki-v2` (`SYSTEM_PROMPT.md`, `docs/00-Index.md`, `docs/wiki/{adr-log,architecture,conventions,runbook,tooling-and-setup}.md`, `scripts/ensure-global-stack.{ps1,sh}`) dynamically injecting selected GitHub skills
  - `stackExporter.ts` — Path sanitization, build virtual file tree (`.agents/skills/<slug>/SKILL.md` + base stack), `.zip` blob export (`fflate`), and direct folder write (`window.showDirectoryPicker()`)
  - `SkillsToolPage.tsx` — Catalog grid with search/tag filter, Add/Edit GitHub Skill modal, base-file & skill checkboxes, live file-tree/Markdown preview, and dual Export buttons (`Download .zip` / `Export to Folder`)
- **Wiring:** Add `/tools/skills` to `src/app/App.tsx`, `src/app/layout/Navbar.tsx`, and `src/app/pages/ToolsDashboardPage.tsx`.

---

## Phase 4 — Realtime Chat & Quick File Drop (`/tools/chat`)

### Files
- **Module (`src/tools/chat/`):**
  - `types.ts` — `ChatRoom`, `ChatMessage`, `ChatAttachment`, `UploadQueueItem`
  - `chatService.ts` — Room list/create (`Quick Drop` auto-provisioned per user, DM, Group), paginated history, WebSocket client with exponential backoff & heartbeat
  - `fileTransferService.ts` — Size router (`<= 25 MB` → `/api/files/upload` on R2 with XHR progress; `> 25 MB` → `uploadTelegramFile` fallback) + inline preview/download helpers
  - `ChatToolPage.tsx` — Room sidebar, message stream with date grouping, drag-and-drop overlay, `Ctrl+V` clipboard paste handler, multi-file upload progress, inline image/PDF preview, `R2`/`Telegram` badge, 1-click download/copy
- **Wiring:** Add `/tools/chat` to `src/app/App.tsx`, `src/app/layout/Navbar.tsx`, and `src/app/pages/ToolsDashboardPage.tsx`.

---

## Phase 5 — Verification & Deployment

1. **Automated checks:**
   - Unit tests for: (a) PBKDF2/JWT & Note/Folder ACL rules, (b) Firestore→D1 note preservation mapper, (c) Skills path sanitizer & virtual export tree generator, (d) Chat R2-vs-Telegram size router.
   - Run `npm run lint` and `npm run build`.
2. **Cloudflare deploy & live smoke test:**
   - `npx wrangler d1 migrations apply tool-note-db --remote` (apply `0001_init.sql` + `0002_seed_from_firestore.sql`).
   - `npx wrangler deploy` (Workers + DO + R2) & `npx wrangler pages deploy dist`.
   - Verify login with `ddooxthawsng@gmail.com` / `12345678`, check admin role + migrated notes count + history + attachments, test password change.
   - Test `/tools/skills` GitHub fetch + `.zip` export + local folder export.
   - Test `/tools/chat` realtime messaging across two tabs + `Ctrl+V` image (`R2`) + `>25 MB` file (`Telegram`).
   - Update `.env` `VITE_API_BASE_URL` for Capacitor Android APK rebuild.

---

## Inputs Needed From User Before Coding Starts
1. Danh sách link GitHub skills muốn seed sẵn vào màn hình `/tools/skills`.
2. File Firebase Service Account JSON (chỉ dùng local để chạy script export Firestore → D1, không commit lên git).
3. Tài khoản Cloudflare đã đăng nhập `npx wrangler login` (để deploy D1/R2/Workers/Pages ở bước cuối).
