---
status: done
date: 2026-12-29
module: platform
type: architecture-security-performance
tags: [security, preferences, performance, responsive, cloudflare, rust, build-agent]
updated: 2026-12-29
---

# Account Preferences Sync, Performance Overhaul, Responsive/Radix UI & Security Hardening (`2026-12-29`)

## Summary of Contract, Schema & Infrastructure Changes
- **D1 Migration `cloudflare/migrations/0015_user_preferences_and_perf_indexes.sql`:**
  - Added `users.preferences_json TEXT` and `users.preferences_updated_at INTEGER`.
  - Added 4 composite performance indexes (`idx_tasks_user_created`, `idx_users_status_created`, `idx_build_shell_scope_user_pinned`, `idx_storage_files_user_deleted_at`).
  - Existing `0013` indexes (including `idx_file_chunks_key_idx`) remain intact.
- **Account Preferences Sync (`/api/preferences`, `user_preferences_changed`):**
  - Added `GET /api/preferences` and `PATCH /api/preferences` (`merge_user_preferences` with 10-section allowlist, 2-level JSON object merge, `null` deletion, 64 KB cap, `USER_CACHE` invalidation, and `user_preferences_changed` DO broadcast).
  - Implemented `src/shared/store/userPrefsHelpers.ts` + `useUserPrefsStore` (`localStorage` L1 cache + debounced `PATCH` + `pagehide` keepalive + `BroadcastChannel` cross-tab sync + dirty-path conflict preservation).
  - Wired account-portable settings across `ui`, `workspaceNav`, `notes` (incl. `collapsedFolderIds`), `storage` (incl. `storageScope`), `build`, `podApi`, `logs` (incl. `appPackagePrefix`, `k8sHistory`), `ai`, `skills` (incl. `deletedCustomSlugs` & vault builder options), and `trending` — only triggered on explicit user actions (never passive mount effects).
- **Security & ATTT Hardening (Local Build Agent `v2.5.0` & Rust Worker):**
  - `public/tool-build-agent.mjs` bumped to `v2.5.0`: removed wildcard `*.thangdo-note.pages.dev` preview origin; added `checkPairRateLimit` & `verifyPairCloudIdentity` requiring `X-Tool-Note-User-Jwt` verified via Cloud `/api/auth/me` (`approved` + `buildTool`/`admin` + matching `pairedUid`); blocked `exec`/`auth-provider`/`tokenFile` in `hasDangerousKubeconfigPlugin`; blocked `::1`, `::`, `0.0.0.0`, `[::ffff:169.254.*]`, `kubernetes.default*` in `isBlockedPodHttpHost` (keeping `127.0.0.1`/`localhost` for self-service Pod calls); restricted `curl`/`wget` protocols & redirects.
  - Worker API secret redaction: `GET/PUT/PATCH /api/config/ai` redacts `apiKey`/`providerKeys` (returning `hasExternalKey` + `hasKeyByProvider`); `/api/build/bootstrap` & `/api/build/env` redact `is_secret` values for non-admins (`hasValue`); `check_config_material_access` enforces Owner/Edit/Admin; browser WebSocket upgrades validate `Origin` via `resolve_allowed_cors_origin`; `authenticate()` enforces `must_change_password` server-side; `POST /api/ai/chat` fixes cross-user `sessionId` IDOR and removes `@cf/` allowlist bypass; `POST /api/notes/reorder` & `is_variables_only_build_content_change` prevent collaborator build-step tampering; `ChatRoomDO` supports `/kick-user` (`4003`); `src-tauri/tauri.conf.json` sets `"withGlobalTauri": false`.
  - Download/preview XSS hardening: `isTrustedApiUrl` token guard, `%PDF-` magic check, raster image check, and `sandbox=""` preview iframes.
- **Backend & Frontend Performance:**
  - Worker: `USER_CACHE_TTL_MS = 60_000`, `ETag`/`304` on `/api/bootstrap`, `/api/users/approved`, `/api/skills`, `/api/tasks`, `/api/build/env`; disjoint `UNION ALL` + `escape_sql_like`; slim projections omitting `history_json`/`cached_skill_md` by default; `Cargo.toml` `opt-level = 3` for `serde_json`, `base64`, `image`.
  - Frontend: Vite `icons-vendor` chunk + SW slim `shellAssets` precache (`9` files vs `114`, excluding `_headers`, `_redirects`, `tool-build-agent.mjs`) + persistent `tool-immutable-assets-v1`; eliminated `/api/auth/me` -> `/api/bootstrap` waterfall; offscreen glow sprite cache in `SeasonalEffects.tsx`; `useShallow` narrowing (`SeasonalThemeModal`, `BuildToolPage`, `PodApiToolPage`, `LogAnalyzerPage`); `WeakMap` rect cache in `ToolsDashboardPage`; cached marquee rects in `StorageDriveView`; isolated `<ElapsedDurationBadge />` in `AnsiTerminalPanel`; `O(N)` `collectMatchingPaths` + 400-line paging in `JsonResponseViewer`; `useDeferredValue(search)` in `LogAnalyzerPage`; `O(1)` `messageById` map in `ChatToolPage`; memoized `sanitizeRichHtml` in `DocumentToMarkdownPage`.
- **Responsive UI & Radix Core Compliance:**
  - Fixed mobile scroll containers on `UserManagementPage`, `LogAnalyzerPage`, and `AiCodeEditorPanel`.
  - Replaced hand-rolled pill toggles with Radix `<Switch />` in `PermissionsSettingsTab`, `AiSettingsTab`, `StorageTelegramSettingsTab`, and `UserManagementPage` (+ `sticky left-0 z-10` identity columns).
  - Updated `MobileLiveRunBar` (`z-40` above `MobileBottomNav`), `TiptapEditor` (`z-20`, single-row `<sm` scroll toolbar, `85dvh`), `NotesList` (`--note-cols`), `NoteCard`, `NotesSidebar`, `NotesQuickChat`, `ShareNotePage`, `TasksPage`, `TrashPage`, `AuthShell`, `WorkspaceNavConfigModal`, `NewChatModal`, `StorageDriveView` (hide duplicate `<sm` row icons), `ChatToolPage` (touch-visible actions), `BuildToolPage` (terminal `Sheet` `85dvh` + safe-area), `SkillsToolPage` (`min-w-[680px]` table), `ConflictTreePanel`, `GithubTrendingImportModal`, `JiraToolsPage` (`break-all` SHA-256), and `CloudflareMonitorPage`.
