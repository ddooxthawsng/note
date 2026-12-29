---
date: 2026-12-29
module: ui-design-system
status: done
tags: [change, ui, theme, castagneto-nocturne, audit]
---

# Castagneto Nocturne Theme Upgrade & 15-Screen Audit Fixes

## Summary
Upgraded the frontend design system from Swiss Precision Cobalt to **Castagneto Nocturne** (inspired by *Villa Castagneto*) and resolved all 8 P0/P1 visual/layout defects found during the live 15-screen authenticated Admin audit.

## Key Changes
1. **Design Tokens & Brand Assets (`index.html`, `src/index.css`, `tailwind.config.js`, `public/manifest.webmanifest`, `public/tool.svg`):**
   - **Dark (*Midnight Sea*):** `#081326` deep navy ground, `#f3ead8` Moonlight Ivory ink, `#e04a2b` Burnt Vermilion accent, `#d8b46c` Antique Brass micro-accent.
   - **Light (*Daylight Coastal Villa*):** `#f6f1e7` Warm Limestone ground, deep maritime navy ink, Burnt Vermilion accent, Burnished Brass micro-accent.
   - Loaded `Oswald:wght@500;600;700` alongside `Plus Jakarta Sans` and `JetBrains Mono` (strict CSP preserved; no inline scripts or `onload=`).
   - Added HMR-safe `@layer utilities` rules for `.font-display`, `.text-brass`, `.bg-brass`, `.bg-brass-soft`, `.border-brass`.
   - Updated `theme-color`, `manifest.webmanifest`, and `tool.svg` stroke to Burnt Vermilion / Midnight Navy.
2. **Typography & CTA Silhouette (`Button.tsx`, `AuthShell.tsx`, page `h1` heroes):**
   - Pill-shaped (`rounded-full`) `Button variant="primary"` text CTAs while keeping `icon`/`icon-sm` and non-primary variants `rounded-md`.
   - Applied `font-display` (`Oswald`, Title Case) strictly to main page `h1` hero titles and Auth title.
   - Added Antique Brass accents on `Pin` icons (`ToolsDashboardPage`, `AppSidebarRail`) and top `2px` hairline trim inside `AuthShell`.
3. **8 Authenticated Audit Fixes:**
   - **P0-1 (`BuildToolPage.tsx`, `BuildTargetCard.tsx`):** Added `CARD_GRID_COLS_SPLIT_CLASS` when right terminal is open + `min-w-0` on primary Build CTA so cards and `⋯` never collide or clip.
   - **P0-2 (`PermissionsSettingsTab.tsx`):** Added `min-w-0 overflow-hidden` on section, `min-w-[1080px]` on table, `whitespace-nowrap` on `<th>` headers and quick-action buttons.
   - **P1-3 (`LocalAgentTab.tsx`):** Switched hero flex layout to `xl:flex-row`, added `min-w-0 flex-1` on copy column, removed `shrink-0` on button container with `xl:max-w-[460px] xl:justify-end` and `whitespace-nowrap` on buttons.
   - **P1-4 (`AppSidebarRail.tsx`):** Removed duplicate expanded `Tìm nhanh Ctrl K` button (kept compact icon trigger when collapsed only); suppressed active styling on grouped duplicate link when tool is pinned.
   - **P1-5 (`noteCore.ts`, `note-core-fast.test.mjs`, `NotesToolLayout.tsx`):** Decoded HTML entities (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&apos;`) in `extractHtmlPreview`; shortened mobile search placeholder to `"Tìm ghi chú... (Ctrl+Enter: AI)"`.
   - **P1-6 (`UserManagementPage.tsx`):** Added `shrink-0 whitespace-nowrap` on `Reset PW` button.
   - **P1-7 (`SkillsToolPage.tsx`):** Shortened `/skills/manifest.json` pill label (detail moved to `title` tooltip).
   - **P1-8 (`ChatToolPage.tsx`):** Deduped rooms by `id` and disambiguated secondary `quick_drop` rooms returned by D1 (`room.name · <last4>`) without hiding user messages.
4. **Docs & Guardrail Tests:**
   - Updated `DESIGN.md`, `docs/wiki/design-system.md`, `docs/wiki/adr-log.md` (`ADR-009`), `AGENTS.md` §4, and `scripts/design-system-guard.test.mjs`.

## Verification
- `node --test scripts/design-system-guard.test.mjs`: **14/14 pass**
- `node --test scripts/*.test.mjs`: **213/213 pass**
- `npm.cmd run build`: **exit 0 (6.21s)**, CSS `112.57 kB` (`19.30 kB` gzip), `motion-vendor` `85.28 kB` (`32.37 kB` gzip)
- Live authenticated re-verification on `http://localhost:5173/` (`1440×900`): **PASS** across Dashboard (Dark & Light), `/tools/build` (Terminal open), `/settings` (`Phân quyền chức năng` & `Local Agent & PC`), `/tools/notes`, `/users`, `/tools/skills`, and `/tools/chat`; **0** console errors, **0** failed requests, **0** clipping/overlap issues.
