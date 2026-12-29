---
status: done
module: platform
tags: [security, preferences, performance, responsive, cloudflare]
updated: 2026-12-29
---

# Master Plan: Account-Synced Preferences, Performance Overhaul, Responsive UI & Security Hardening

> [!IMPORTANT] Resume Here
> **Status:** All 5 slices implemented and verified (`204/204` Node tests, `cargo check --target wasm32-unknown-unknown --quiet` EXIT 0, `npm.cmd run build` EXIT 0 in `5.12s`, `node scripts/deploy-production.mjs --dry-run` EXIT 0).
> Note: `cargo test --lib --quiet` is blocked locally only by missing `dlltool.exe` on Windows host (`x86_64-pc-windows-gnu`).
> Do **not** run live remote D1 migrations or `wrangler deploy` without explicit user confirmation.

## Slices
- [x] [[01-security-attt]] — Local Build Agent `v2.5.0`, Worker auth/ACL/AI/Build/Storage/Skills hardening, PDF/Image blob XSS guard, WS Origin check, Tauri `withGlobalTauri: false`.
- [x] [[02-account-preferences-sync]] — `users.preferences_json` + `GET/PATCH /api/preferences` + `user_preferences_changed` WS + `userPrefsStore` across all UI & tool settings.
- [x] [[03-backend-d1-performance]] — `ctx.wait_until(...)`, `/api/bootstrap` `ETag`/`304`, disjoint `UNION ALL`, slim projections, N+1 batching, isolate caching, `Cargo.toml` release profile.
- [x] [[04-frontend-perf-and-sw]] — Smart SW shell precache + immutable asset cache, ambient WebGL/Canvas2D gating, Zustand selector isolation, incremental log parsing, virtualization/windowing, slim IDB snapshots & WS-aware polling pause.
- [x] [[05-responsive-ui-and-radix-core]] — `interactive-widget=resizes-content`, Android safe-area insets on `Sheet`/`EditorModal`, Radix `<Switch />`, z-index ladder fixes, mobile `360px` grids/toolbars/tables/touch targets.

## Guardrails
- Keep `idx_file_chunks_key_idx` intact (`0013` migration probe compatibility).
- Never add inline `onload=` attributes to `index.html`.
- Keep `127.0.0.1` / `localhost` allowed in `podHttpValidator.ts` for self-service Pod healthchecks.
- Never wire passive mount `useEffect`s to `PATCH /api/preferences`.
- On Windows PowerShell 5.1, use `npm.cmd` and `;` (never `&&`).
