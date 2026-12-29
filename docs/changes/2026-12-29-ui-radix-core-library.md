---
date: 2026-12-29
module: ui-core
tags: [ui, radix-ui, cva, conventions, a11y]
---

# Adopt Radix UI + CVA Frontend Core Library (`src/shared/ui/`)

## Summary
Standardized the entire frontend UI overlay/control layer on **`radix-ui` + `class-variance-authority`** wrapped inside `src/shared/ui/`, fixing the stacking-context clipping bug where `Navbar` dropdowns were painted over by `NotesToolLayout`'s `z-30` toolbar.

## Key Changes
- **Dependencies & Chunking:** Added `radix-ui` and `class-variance-authority` in `package.json`; added `radix-vendor` manual chunk in `vite.config.ts`.
- **Core Primitives (`src/shared/ui/`):** Added `Button`, `Input`, `Textarea`, `Badge`, `Portal`, `Dialog`, `Sheet`, `AlertDialog` (+ `GlobalDialogHost`), `DropdownMenu`, `Popover` (+ `FloatingPopover`), `Select`, `Switch`, `Tabs`, `Tooltip`, and barrel `index.ts`.
- **Global Hooks/Services:** Added `src/shared/hooks/useMediaQuery.ts`; refactored `src/shared/utils/dialog.ts` from `document.createElement('dialog')` to a queued imperative API served by `GlobalDialogHost`; wrapped `src/app/App.tsx` in `<TooltipProvider>` + `<GlobalDialogHost />`; refactored `CustomSelect.tsx` onto Radix `Popover`.
- **System-Wide Migration:** Migrated `Navbar`, `WorkspaceNavConfigModal`, `AiSettingsTab`, `NotesToolLayout` (toolbar `z-30` -> `z-20`), `ContextMenu`, `ShareModal`, `NotesSidebar`, `EditorModal`, `TiptapEditor`, `StorageSidebar`, `FileActionDropdown`, `DriveModals`, `DriveDetailsDrawer`, `StorageToolPage`, `StorageDriveView`, `StorageSettingsTab`, `AiPathDetectModal`, `BuildPendingGuardModal`, `BuildSetupDrawer`, `OnlinePcPickerModal`, `K8sCheckPanel`, `BuildToolPage`, `NewChatModal`, `AttachmentPreviewModal`, `ChatToolPage`, `AiChatToolPage`, `SkillModal`, `GithubTrendingImportModal`, and `ManageCustomSkillsModal`.
- **Guardrails & Docs:** Codified mandatory rules in `AGENTS.md` §4, `docs/wiki/rules-ui-core.md`, `docs/00-Index.md`, `docs/wiki/conventions.md`, `docs/wiki/architecture.md`, `docs/wiki/adr-log.md` (`ADR-007`), and automated enforcement in `scripts/ui-core-convention.test.mjs`.

## Verification
- `node --test scripts/ui-core-convention.test.mjs`
- `node --test scripts/*.test.mjs`
- `npm.cmd run build`
