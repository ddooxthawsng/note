---
status: done
module: platform
tags: [cloudflare, workers-ai, squoosh, rust, drive, permissions, trending]
updated: 2026-12-07
---

# Free Workers AI, Notes Lazy Load, Drive Storage, Granular ACL, Per-User Sync, Squoosh Rust Compression & GitHub Trending

> [!success] Implemented & Verified (2026-12-07)
> - **Live Web:** https://thangdo-note.pages.dev
> - **Live Rust Worker API:** https://tool-note-api.thangdo-note.workers.dev
> - Related: [[architecture]], [[system-topology.canvas]], [[2026-12-07-cloudflare-migration-skills-chat]]

## Scope Completed
1. **Free AI Provider (Cloudflare Workers AI `[ai] binding = "AI"`):** Replaced dead Gemini default with `POST /api/ai/generate` & `GET /api/ai/config` (`cloudflare/src/ai.rs`), defaulting to free `@cf/meta/llama-3.1-8b-instruct-fast` (with optional Groq / OpenRouter keys configured by Admin in [[SettingsPage]]).
2. **Notes Progressive Lazy Load:** Updated `src/tools/notes/components/NotesList.tsx` with `IntersectionObserver` incremental batch rendering (`BATCH_SIZE = 24`) and scroll/button load more.
3. **Google Drive-Grade Kho lưu trữ & Settings Separation:** Refactored `src/tools/storage/` into `StorageSidebar`, `StorageDriveView` (Kho của tôi, Gần đây, Gắn sao, Thùng rác, Grid/List, multi-select batch ops, drag-drop folders, details drawer, preview modal) + separated sync/compression/quota controls into `StorageSettingsTab`.
4. **Granular Per-Feature Permissions (`permissions_json`):** Added 8-feature ACL (`notes`, `chat`, `skills`, `storage`, `storageUpload`, `windowsSync`, `githubTrending`, `ai`) in D1 migration `0005_permissions_drive_trending.sql`, Rust Worker guards (`require_feature_permission`), and Admin matrix UI in Settings & User Management.
5. **Per-User Profile Isolation (Windows Folder Sync):** Scoped IndexedDB handles (`win-sync-dir:<uid>`), sync logs (`win-sync-history:<uid>`), Windows local folders (`Documents\KhoLuuTru\<email-slug>`), `.ps1` scripts, and `GET /api/storage/*` + `GET /api/files/:key` access strictly per logged-in user (`X-Sync-Client: windows`).
6. **Rust Squoosh-Style Image Compression:** Pure-Rust `image 0.25` compressor in both client WASM (`rust-core/src/compress.rs`) and Worker API (`cloudflare/src/compress.rs`, `POST /api/images/compress` + auto-compress hook before storing uploads), recording `compressed_from_bytes` savings.
7. **GitHub Trending (`/tools/trending`):** `cloudflare/src/trending.rs` + `src/tools/trending/TrendingToolPage.tsx` with `h4ckf0r0day/obscura` permanently pinned `#1` via `trending_pins`, language/since filters, and 1-click Save to Notes.
