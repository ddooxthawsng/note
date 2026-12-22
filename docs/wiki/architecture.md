---
status: active
tags: [architecture, cloudflare, rust, notes, chat, skills, storage]
updated: 2026-12-22
---

# Architecture Overview

> [!success] Live 100% Cloudflare + Rust Architecture
> - **Frontend:** https://thangdo-note.pages.dev (Cloudflare Pages + Capacitor Android APK)
> - **API & WebSockets:** https://tool-note-api.thangdo-note.workers.dev (Pure Rust `worker 0.9.0` + D1 + Durable Objects)
> - See [[adr-log]] and [[system-topology.canvas]].

## System Type
- **Frontend (`src/`):** React 18 + Vite + TypeScript + Zustand + Tiptap + Three.js (`ThreeBackground`, idle-deferred & 30fps-capped) + Tailwind + Rust/WASM client core (`rust-core`), with 12 secondary routes code-split via `React.lazy`.
- **Backend (`cloudflare/`):** Pure Rust Cloudflare Worker (`tool-note-api`, `worker 0.9.0` + `worker-build 0.9.0`) with Smart Placement, D1 SQLite (`tool-note-db`), optional R2 (`FILES_BUCKET`) with D1 chunked blob fallback, and Durable Object WebSocket Hibernation (`ChatRoomDO`).

## Core Modules
- `features/auth` — Custom Email/Password authentication (`PBKDF2-SHA256` 100k iter + `HS256` JWT Bearer, 8 granular feature permissions).
- `tools/notes` — Notes (lazy-loaded 24/batch), folders, tasks, sharing ACLs (`owner` / `edit` / `view` / public), 30-entry history, and `NotesQuickChat`.
- `tools/storage` — **Kho lưu trữ (Drive UI)** 100% Cloudflare: `StorageSidebar`, `StorageDriveView` (My Drive / Recent / Starred / Trash, batch move/star/delete, drag-drop, details drawer), `StorageSettingsTab`, Rust Squoosh compression (`rust-core` WASM + `/api/images/compress`), and per-user **Windows Folder Sync** (`win-sync-dir:<uid>` + per-user `.ps1`).
- `tools/trending` — **GitHub Trending**: `/api/github/trending` with `h4ckf0r0day/obscura` pinned #1 (`trending_pins`), language/since filters, and Save to Note.
- `tools/build` — **Build Tool & Local Terminal Agent**: Standalone `/tools/build` tab powered by explicit **Structured Build Template Schema v1** (`buildTemplateSchema.ts`: `environments`, `projects`, `combos`, `setupItems`, `variables` with `{{KEY}}` interpolation; legacy HTML note `4c65d753-b7ea-42e8-b12f-d3fa75eb5476` stays visible in Notes and auto-syncs via `linkedNoteId` when converted). Modular UI in `src/tools/build/components/` (`BuildStructuredEditor`, `BuildTargetCard`, `BuildEnvTab`, `LocalAgentTab`, `AnsiTerminalPanel`, `BuildTemplateEditor`, `BuildEnvSidebar`), multi-machine Profiles (`buildProfiles.ts`), and zero-dep `public/tool-build-agent.mjs` (`127.0.0.1:17420`, Origin-verified `POST /api/pair` + `toolnote-agent://` 1-click launcher, dynamic `completesEnv`).
- `tools/skills` — Agent-Native 2-Tier Skills Vault & Exporter (`public/skills/`, 30 static skills across 5 branches: `core-baseline`, `superpowers`, `frontend`, `backend-java`, `arch-security` + user-defined `custom`), `route-skill.mjs`, `ConflictTreePanel`, pure-Rust `.zip` & local folder export (`showDirectoryPicker()`).
- `tools/chat` — Realtime chat rooms (`Quick Drop`, private 1-on-1 DM with strict member-only ACL & 7-day retention + fail-safe chat-blob auto-purge, and admin-managed groups) over `ChatRoomDO` WebSockets with Cloudflare file attachments (`Ctrl+V` / drag-drop).
- `cloudflare/src/*.rs` — Rust router (`lib.rs`), `auth.rs` (5s `USER_CACHE`), `bootstrap.rs`, `events.rs` (`/api/events/ws` reusing `CHAT_ROOM` DO `user-events:{uid}`), `notes.rs` (800-char list preview + `contentTruncated`, `/api/notes/:id/ws` reusing `CHAT_ROOM` DO `note-live:{noteId}`, metadata `ETag`/`304`, `UPDATE ... RETURNING id`, `is_untouched_owned_note`), `folders.rs`, `tasks.rs`, `config.rs`, `skills.rs`, `storage.rs`, `compress.rs`, `ai.rs` (Cloudflare Workers AI `[ai]`), `trending.rs`, `chat.rs` (DM 7-day retention & privacy ACL), `chat_room_do.rs` (`peers` + `editing` broadcasts).

## Key Data Flows
1. **SPA / APK → Pure Rust Worker & Realtime Push:** `GET /api/bootstrap` hydrates `user`, slim `notes` (800-char preview + `contentTruncated`), `folders`, and `tasks` in 1 D1 batch (no storage quota query; `authService` single-flights bootstrap so list services never double-fetch). Heavy UI (`EditorModal`/`tiptap`, `NotesToolLayout`, `NotesQuickChat`) is `React.lazy` and `rust-core` WASM loads on-demand. Authenticated clients connect to `GET /api/events/ws` (`user-events:{uid}` on `CHAT_ROOM` DO) for instant cross-user share/note/folder/DM invalidation. Collaborative/shared notes also open `GET /api/notes/:id/ws` (`note-live:{noteId}` on `CHAT_ROOM` DO) for live presence, `"đang sửa..."` indicators, and `note_saved` push merged via 3-way HTML block merge (`noteBlockMerge.ts`) with atomic `UPDATE ... RETURNING id` OCC as the final guard.
2. **Offline Notes/Tasks & Fast Client Paths:** Memory-first IndexedDB `localCache` with `BroadcastChannel` cross-tab invalidation/eviction emits cached snapshots immediately and queues offline writes; hot note/folder access, filter, and sort loops use zero-serialization helpers (`noteCoreFast.ts`).
3. **Storage & Squoosh Uploads:** Client Rust WASM pre-compresses raster images (zero Worker CPU cost for large files) or Worker `compress.rs` auto-compresses `<= 2.5 MB` images before storing in R2 (`<= 25 MB`) or D1 `file_blobs` (`<= 10 MB`), enforcing per-user isolation + `storageUpload`/`windowsSync` ACLs.
4. **Free AI:** `POST /api/ai/generate` invokes Cloudflare Workers AI (`env.ai("AI")`, `@cf/meta/llama-3.1-8b-instruct-fast`) free tier or optional Groq/OpenRouter fallback.
5. **Skills Vault & Export Pipeline:** `scripts/sync-static-skills.mjs` builds the flat `agentskills.io` 2-tier vault (`public/skills/manifest.json <= 2.5 KB` → `branches/{core-baseline,superpowers,frontend,backend-java,arch-security}.json <= 3 KB` → `<slug>/{SKILL.md, references/upstream-full.md, scripts/}` + `_scripts/`). `vaultGenerator.ts` packages `AGENTS.md`, `docs/`, and `.agents/skills/` in either `single` root layout or `split-fe-be` layout (`frontend/` + `backend/` independent vaults) across `java`, `oracle`, `angular`, `react`, `typescript`, `architecture`, and `security` presets; Rust WASM (`rust-core`) builds `.zip` archives in memory or `showDirectoryPicker()` writes directly to disk.
