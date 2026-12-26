---
status: done
module: system
tags: [cleanup, ponytail, refactor]
updated: 2026-12-26
---

# Wave 3 — Frontend Monolith Decomposition

Back to [[00-master]].

## Completed (Wave 3A + 3B)

- [x] `src/app/pages/SettingsPage.tsx` (**2,165L → 70L** shell) → split into `settings/{ProfileSettingsTab,AiSettingsTab,StorageTelegramSettingsTab,PermissionsSettingsTab}.tsx`
- [x] `src/tools/build/BuildToolPage.tsx` (**5,430L → 4,998L**, -432L) → extracted `buildRunHelpers.ts`, `components/BuildSetupDrawer.tsx`, `components/BuildPendingGuardModal.tsx`, `components/MobileLiveRunBar.tsx`
- [x] `src/tools/storage/components/StorageDriveView.tsx` (**2,721L → 2,143L**, -578L) → extracted `DriveDetailsDrawer.tsx`, `DriveModals.tsx`, `FileActionDropdown.tsx`
- [x] `src/tools/skills/SkillsToolPage.tsx` (**2,354L → 1,986L**, -368L) → extracted `vaultTreeHelpers.ts`, `components/ManageCustomSkillsModal.tsx`, `components/GithubTrendingImportModal.tsx`

## Intentionally Kept Cohesive (Ponytail Rationale)

- `public/tool-build-agent.mjs` (4,125L): kept as a single zero-dep downloadable `.mjs` script; adding a bundler pipeline adds build complexity without runtime or code benefit.
- `BuildStructuredEditor.tsx`, `BuildShellTab.tsx`, `EditorModal.tsx`, and remaining `BuildToolPage.tsx` hooks: kept cohesive instead of introducing high prop-drilling overhead across tightly coupled editor/runner state. Revisit only when a sub-tab grows into an independent module.

## Verification Evidence

- `npm.cmd run build` — exit 0 (`tsc -b && vite build`, **1,839 modules**)
- `node --test scripts/*.test.mjs` — **145/145 pass, 0 fail**
