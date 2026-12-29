---
date: 2026-12-29
module: ui-brand-motion-nav
status: done
tags: [change, branding, faro, motion, sidebar, dnd]
---

# FARO Rebrand, Motion System Upgrade & Interactive Sidebar Rail

## Summary
Renamed the user-facing product to **FARO** with a synchronized geometric Lighthouse icon, upgraded the motion system to centralized GPU-only tokens adhering to `motion-animation-upgrade-guide.md`, and added inline Edit Mode, Drag-and-Drop reordering, right-click Pin/settings context menus, and hover-glide feedback directly inside `AppSidebarRail`.

## Key Changes
1. **FARO Brand & Lighthouse Icon:**
   - Added `public/faro.svg` (mirrored to `public/tool.svg` for cache safety) and `src/shared/components/FaroLogo.tsx` (`FaroMark`, `FaroWordmark`).
   - Updated `index.html`, `public/manifest.webmanifest`, `public/sw.js`, `vite.config.ts`, `src-tauri/tauri.conf.json`, `AppSidebarRail.tsx`, `TopCommandBar.tsx`, `AuthShell.tsx`, `LoginPage.tsx`, `SignupPage.tsx`, `WorkspaceNavConfigModal.tsx`, `ShareNotePage.tsx`, and `DownloadAppPage.tsx`.
   - Kept backend Worker routes, `localStorage` keys, `toolnote-agent://` protocol, Tauri `identifier`, and GitHub APK download URL unchanged.
2. **Motion & Animation Upgrade:**
   - Added centralized CSS tokens `--motion-duration-{instant,fast,base,slow,cinematic}` and `--motion-ease-{out,in-out,editorial,spring}` in `src/index.css` with full `@media (prefers-reduced-motion: reduce)` overrides.
   - Added `.animate-pop-in` for non-centered portaled overlays (`DropdownMenu`, `Popover`, `Select`, `Tooltip`) while keeping centered `Dialog`/`AlertDialog` opacity-only.
   - Added static `.faro-beacon-wash` atmospheric accent on Dashboard and Auth surfaces (zero loops, hidden under `prefers-reduced-motion`).
   - Upgraded `src/shared/motion/{tokens,primitives,index}.ts` with critically damped editorial springs, `EditorialReveal`, and LCP-safe `skipInitialAnimation` on `RouteStage` (wired in `AppLayout.tsx`).
   - Removed layout-thrashing `transition-[width]` on `AppSidebarRail` `<aside>` and converted `SignupPage` password strength bar to GPU `scaleX`.
3. **Interactive Left Sidebar Rail (`src/app/layout/AppSidebarRail.tsx`):**
   - Added inline **Edit Mode** toggle (`Pencil` ↔ `Xong` pill) with inline quick settings (`Hiện Dashboard`, `Thẻ gọn Dashboard`, `+ Nhóm`, `Nâng cao`, `Mặc định`).
   - Added HTML5 Drag-and-Drop reordering for pinned items, groups, and tools plus a hidden-items restore section.
   - Added always-on right-click `FloatingPopover` context menus on tools and groups (`Ghim`/`Bỏ ghim`, `Chuyển sang nhóm`, `Ẩn`, `Đổi tên`, `Chỉnh sửa & Kéo thả menu`, `Cài đặt menu & nhóm...`).
   - Added interruptible `nav-hover-indicator` glide indicator inside `LayoutGroup`.
4. **Docs & Guard Tests:**
   - Updated `PRODUCT.md`, `DESIGN.md`, `docs/wiki/design-system.md`, `docs/wiki/adr-log.md` (`ADR-010`), `AGENTS.md` §4, and `scripts/design-system-guard.test.mjs`.

## Verification
- `node --test scripts/design-system-guard.test.mjs`: **15/15 pass**
- `node --test scripts/*.test.mjs`: **214/214 pass**
- `npm.cmd run build`: **exit 0 (6.11s)**, CSS `114.71 kB` (`19.76 kB` gzip), `motion-vendor` `85.28 kB` (`32.37 kB` gzip), `index` `242.27 kB` (`70.79 kB` gzip)
- Live browser verification on `http://localhost:5173/`: **PASS** — `document.title === "FARO"`, `/faro.svg` favicon, `FARO` lighthouse mark on desktop rail, `/download`, and mobile `390×844` `TopCommandBar`; Edit Mode (`Xong` pill, inline quick settings, drag handles) and right-click `FloatingPopover` context menu (`Bỏ ghim`, `Chuyển sang nhóm`, `Ẩn khỏi menu`, `Chỉnh sửa & Kéo thả menu`, `Cài đặt menu & nhóm...`) both verified cleanly with `Escape` close; `--motion-duration-*`, `--motion-ease-*`, and `.faro-beacon-wash` active; **0** console errors, **0** failed requests.
