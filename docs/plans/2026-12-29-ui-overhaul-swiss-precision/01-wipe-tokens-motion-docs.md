---
status: done
module: ui-system
tags: [plan, wave-1, tokens, motion]
updated: 2026-12-29
---

# Slice 01 — Clean-Slate Wipe, OKLCH Tokens, Motion Core & Docs

- [x] Uninstall `three`, `@types/three`; install `motion`.
- [x] Delete 11 obsolete seasonal, Three.js, and legacy convention files.
- [x] Update `vite.config.ts` (`motion-vendor` chunk + SW shell precache), `index.html` (`Plus Jakarta Sans` + `JetBrains Mono`), `public/manifest.webmanifest`, `public/tool.svg`.
- [x] Clean `uiStore.ts` (remove seasonal, add `sidebarCollapsed` + `commandPaletteOpen`), `userPrefsHelpers.ts`, `userPrefsStore.ts`, `authService.ts`, `ProfileSettingsTab.tsx`.
- [x] Rewrite `src/index.css` & `tailwind.config.js` with Swiss Precision OKLCH tokens + transitional aliases for Waves 4–6.
- [x] Build `src/shared/motion/` (`tokens.ts`, `MotionProvider.tsx`, `primitives.tsx`, `index.ts`) and wire into `App.tsx` + style `Toaster` in `main.tsx`.
- [x] Remove dead `glass-card-pro` / `animate-stagger-*` references in unmigrated files.
- [x] Create `PRODUCT.md`, `DESIGN.md`, `docs/wiki/design-system.md`, `scripts/design-system-guard.test.mjs`; update `docs/00-Index.md`, `docs/wiki/conventions.md`, `AGENTS.md` §4.
- [x] Verify: guard test + all Node tests + `npm.cmd run build`.
