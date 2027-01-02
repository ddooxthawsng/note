---
status: done
module: navigation
tags: [navigation, settings, trending, android]
updated: 2026-12-31
---

# Remove GitHub Trending, Android Taskbar Shortcut & Admin Pages Inside Settings (`2026-12-31`)

## Summary
- **Removed GitHub Trending** across frontend, Skills Vault importer, permissions, account preferences, API client, and Rust Cloudflare Worker (routes + 6-hour cron trigger). Historical D1 migrations (`0005`, `0017`–`0019`) were kept intact.
- **Android APK taskbar icon:** Removed `android` from `TOOLS_REGISTRY` / `workspaceNavModel` groups (dropped the empty legacy `utilities` group during sanitization) and added a compact `Smartphone` icon `<Link to="/download">` shortcut in `TopCommandBar` (plus Command Palette entry).
- **Cleaned menus:** Removed `"Tùy chỉnh menu"` / `"Tùy chỉnh workspace"` and standalone admin links from the `AppSidebarRail` footer and `TopCommandBar` account dropdown. Customization remains accessible via Settings → Hồ sơ & Giao diện, Dashboard, Command Palette, and sidebar edit mode.
- **Admin pages in Settings:** Embedded `UserManagementPage` and `CloudflareMonitorPage` as lazy-loaded admin tabs inside `SettingsPage` (`?tab=users`, `?tab=cloudflare`), with legacy `/users` and `/admin/cloudflare` redirecting cleanly for admins.

## Files Touched
- Deleted: `src/tools/trending/`, `src/tools/skills/components/GithubTrendingImportModal.tsx`, `cloudflare/src/trending.rs`, `cloudflare/src/trending/`, `scripts/trending-query.test.mjs`, `scripts/trending-smoke.mjs`.
- Updated FE: `src/app/App.tsx`, `src/app/layout/{TopCommandBar,AppSidebarRail,CommandPalette}.tsx`, `src/app/navigation/{toolsRegistry,workspaceNavModel,routePrefetch}.ts`, `src/app/pages/{SettingsPage,UserManagementPage,CloudflareMonitorPage}.tsx`, `src/tools/skills/{SkillsToolPage.tsx,skillService.ts}`, `src/shared/{lib/apiClient.ts,store/userPrefsHelpers.ts,utils/permissions.ts}`.
- Updated BE: `cloudflare/src/{lib,auth,domain}.rs`, `cloudflare/wrangler.toml`.
- Updated Tests & Docs: `scripts/workspace-nav-config.test.mjs`, `docs/00-Index.md`, `docs/wiki/{architecture,conventions}.md`.
