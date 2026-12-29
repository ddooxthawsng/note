---
status: done
module: preferences
tags: [preferences, sync, bootstrap, websocket]
updated: 2026-12-29
---

# Slice 02 — Account-Synced User Preferences

- [x] Worker `UserRow`/`AuthUser` (`preferences_json`, `preferences_updated_at`) + `GET/PATCH /api/preferences` with allowlist, 2-level merge, 64 KB cap, `USER_CACHE` invalidation, and `user_preferences_changed` DO broadcast.
- [x] Frontend `userPrefsStore.ts` + `userPrefsHelpers.ts`, `AppUser` types, `realtimeEventParser.ts`, `realtimeEvents.ts`, `BroadcastChannel` cross-tab sync, `pagehide`/`visibilitychange` `keepalive` flush.
- [x] Connected `uiStore` (pruned dead `showMicControls`), `workspaceNavStore`, `NotesToolLayout`/`TasksPage`, `StorageDriveView`/`windowsSyncService`, `BuildShellTab` (`splitLayout`/`sidebarWidth`), `LogAnalyzerPage` (removed passive mount overwrite).
