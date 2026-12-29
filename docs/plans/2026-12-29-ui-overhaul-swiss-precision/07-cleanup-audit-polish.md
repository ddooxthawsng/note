---
status: done
module: ui-system
tags: [plan, wave-7, audit, polish]
updated: 2026-12-29
---

# Slice 07 — Legacy Alias Removal, Full Audit & Polish

- [x] Fix last `text-primary` in `src/shared/components/CustomSelect.tsx:208` and eliminate all `accent-teal`/`accent-amber` usages (14 files) + dark-mode HEAD badge contrast (`BuildShellTab.tsx`, `PodApiSourceTreeView.tsx`) + `EditorModal.tsx` placeholder.
- [x] Remove all `LEGACY-COMPAT` aliases from `src/index.css` and `tailwind.config.js`.
- [x] Tighten `scripts/design-system-guard.test.mjs` to global strict bans (`font-serif`, legacy tokens, `backdrop-blur` outside `src/shared/ui/`). Fixed 2 caught lines in `NotesQuickChat.tsx`.
- [x] Live browser visual audit on fresh Vite server (`http://localhost:5174`): `/login` (Light & Dark), `/signup`, `/forgot-password`, Mobile (`390×844`) — `0` console errors, `0` horizontal overflow.
- [x] Update `docs/wiki/adr-log.md` (`ADR-008`) & `docs/wiki/architecture.md`; create `docs/changes/2026-12-29-ui-swiss-precision-overhaul.md`.
- [x] Verify: `design-system-guard.test.mjs` **14/14 pass**, `scripts/*.test.mjs` **213/213 pass**, `npm.cmd run build` **exit 0 (4.96s)**.
- [x] Authenticated Admin audit on `localhost:5173`: fixed 3 layout polish defects (`BuildTargetCard` header/version pill overflow, `UserManagementPage` `"Default PW"` badge nowrap, mobile `NotesList` bottom padding below `NotesQuickChat` FAB). Confirmed user's pre-existing `5173` Vite process still serves stale pre-overhaul `tailwind.config.js` cache until restarted.
