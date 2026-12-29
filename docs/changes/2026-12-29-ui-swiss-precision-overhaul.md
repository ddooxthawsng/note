---
date: 2026-12-29
module: ui-system
type: redesign
tags: [ui, design-system, motion, swiss-precision, impeccable, taste-skill]
---

# Swiss Precision UI & Motion Overhaul

## Summary
Complete clean-slate replacement of `tool-note`'s visual theme, CSS tokens, typography, navigation shell, and motion layer following **Impeccable v4.13.22** (`Operate Mode` + `Craft Floor`) and **Taste Skill v2.6** (`Dashboard` + `Motion` + `Craft`).

## Breaking Design Changes
- **Removed legacy systems:**
  - All 11 seasonal themes, garlands, Canvas 2D effects, click bursts, and Studio modal (`src/shared/theme/seasonal*`, `src/shared/components/Season*`, `scripts/seasonal-theme.test.mjs`).
  - `ThreeBackground.tsx` and `three` / `@types/three` packages.
  - `glass-card-pro` tilt/spotlight styles, decorative `backdrop-blur-*` on panels/headers/menus, `Cormorant Garamond` / `font-serif`, and decorative loop/stagger animations.
  - Legacy top `Navbar.tsx` (1,007 lines), `docs/wiki/rules-ui-core.md`, `scripts/ui-core-convention.test.mjs`.
- **Removed legacy Tailwind aliases:** Deleted `LEGACY-COMPAT` tokens (`primary`, `canvas*`, `dark*`, `hairline*`, `accent-teal`, `accent-amber`, `error`, `success`, `warning`) from `src/index.css` and `tailwind.config.js`.
- **Account Preferences backward compatibility:** `uiStore.applyRemoteUiPrefs` safely ignores legacy `ui.seasonal` fields from existing D1 `users.preferences_json` rows and now syncs `ui.sidebarCollapsed` alongside `ui.theme`.

## New Architecture
- **Authoritative specs:** `PRODUCT.md`, `DESIGN.md`, `docs/wiki/design-system.md`.
- **OKLCH Semantic Tokens (`src/index.css`, `tailwind.config.js`):** Light (Cool Alabaster) & Dark (Obsidian Slate) LCH channel custom properties (`*-lch`) with full Tailwind v3 `<alpha-value>` opacity modifier support (`ground`, `rail`, `panel`, `subtle`, `active`, `line`, `ink`, `accent`, `status`).
- **Typography (`index.html`):** `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums` for code/data/metrics).
- **Motion Core (`src/shared/motion/`):** `motion/react` v15.0.3 (`<LazyMotion features={domAnimation} strict>` + `<MotionConfig reducedMotion="user">`) exporting `MotionProvider`, `RouteStage`, `PresencePanel`, `SharedIndicator`, `StateCrossfade`, and `tokens.ts`. Emitted as dedicated `motion-vendor` chunk precached in `dist/offline-manifest.json`.
- **UI Core (`src/shared/ui/`):** Rebuilt all headless `radix-ui` + `cva` primitives (`Button`, `Input`, `Textarea`, `Badge`, `Dialog`, `Sheet`, `AlertDialog`/`GlobalDialogHost`, `DropdownMenu`, `Popover`/`FloatingPopover`, `Select`, `Switch`, `Tabs` with optional shared-element `layoutId` pill, `Tooltip`, `Portal`) plus new `Skeleton` and `EmptyState`.
- **App Shell (`src/app/layout/`):**
  - `AppSidebarRail.tsx` (`228px ↔ 56px`, `[` / `Ctrl+B`, isolated `<LayoutGroup id="sidebar-rail">`, signature `layoutId="nav-active-indicator"` bar).
  - `TopCommandBar.tsx` (`min-h-11` safe-area safe, breadcrumb, `Ctrl+K` trigger, sync telemetry, theme toggle, account `DropdownMenu`).
  - `CommandPalette.tsx` (global `Ctrl+K` / `Cmd+K` Vietnamese diacritic-insensitive search + quick actions).
  - `MobileBottomBar.tsx` (bottom bar + `Sheet` drawer).
- **Guardrail Test:** `scripts/design-system-guard.test.mjs` enforces global bans on `font-serif`, legacy tokens, `backdrop-blur` outside `src/shared/ui/`, removed legacy systems, OKLCH `<alpha-value>` config, CSP inline-script safety, and all Radix portal/a11y invariants.

## Verification
- `node --test scripts/design-system-guard.test.mjs`: **14/14 pass**
- `node --test scripts/*.test.mjs`: **213/213 pass**
- `npm.cmd run build`: **exit 0 (4.96s)**; CSS bundle **`111.61 kB` (19.11 kB gzip)**; `motion-vendor` **`85.28 kB` (32.37 kB gzip)**; `three` chunk eliminated.
- Live browser audit (`http://localhost:5174` fresh dev server + `http://localhost:5173` authenticated Admin session):
  - `5174` verified `/login` (Light & Dark), `/signup` (password strength bar), `/forgot-password`, and Mobile (`390×844`) with `0` console/page errors and zero horizontal overflow.
  - `5173` confirmed authenticated Admin layout structure (`AppSidebarRail` `228px ↔ 56px`, `TopCommandBar` `44px`, `Ctrl+K` Command Palette, `MobileBottomBar`, all 10 tool/admin routes, `0` console errors) and caught 3 layout polish defects now fixed: `BuildTargetCard` badge/version-pill overflow & truncation, `UserManagementPage` `"Default PW"` badge wrapping, and mobile `NotesList` bottom padding under `NotesQuickChat` FAB.
  - **Action required on user's local dev server:** restart `npm.cmd run dev` on port `5173` so PostCSS reloads the updated `tailwind.config.js` and emits `.bg-panel`/`.bg-ground`/`.bg-accent`/`.text-ink` OKLCH utilities instead of the stale pre-overhaul cache.
