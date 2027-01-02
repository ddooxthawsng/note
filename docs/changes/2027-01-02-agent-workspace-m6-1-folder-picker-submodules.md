---
date: 2027-01-02
module: agent-workspace
tags:
  - change
  - agent-workspace
  - m6-1
  - folder-picker
  - submodule
---

# Agent Workspace M6.1 — Native OS Folder Picker & Git Submodule Support

## Summary
Upgraded Local Workspace Agent to **`m6.1`** and `BindProjectDialog` to support native OS folder selection (`POST /local/fs/pick`), unrestricted in-modal folder selection with Git top-level detection, and end-to-end **Git Submodule** support for both superprojects and direct submodule bindings.

## Contract & Behavior Changes
- **Local Workspace Agent (`tools/workspace-agent/workspace-agent.mjs`, bumped to `m6.1`):**
  - **Native OS Folder Picker (`POST /local/fs/pick`):** Single-flight async `pickLocalDirectory(initialPath)` using `spawn` (`shell: false`, `env.FARO_PICK_INIT_DIR`, zero string interpolation): Windows `System.Windows.Forms.FolderBrowserDialog` (`-Sta`, topmost owner form), macOS `osascript`, Linux `zenity` with `kdialog` fallback. Returns `{ cancelled, path, name, isGitRepo, isSubmodule, hasSubmodules, gitTopLevel }`.
  - **Enhanced Directory Browser (`POST /local/fs/browse`):** Returns `currentIsGitRepo`, `currentIsSubmodule`, `currentHasSubmodules`, `gitTopLevel`, plus per-entry `isSubmodule` and `hasSubmodules`.
  - **Git Submodule Support (`repository.mjs`, `checkpoints.mjs`):**
    - Removed `UNSUPPORTED_SUBMODULE` blocker in `inspectRepoState`; returns `{ commit, dirtyCount, branch, isSubmodule, hasSubmodules, submoduleCount }`.
    - Added `listCommitTreeEntries` to separate `160000` gitlinks from regular blobs and `hydrateLocalSubmodules` (100% offline, depth <= 4, `no-hooks` inside `.git/no-hooks`).
    - Updated `createIsolatedClone`, `createGitWorktree`, `removeGitWorktree` (`--force --force`), `walkWorkingFiles`, and `scanWorkingTree` (throws `SUBMODULE_MODIFIED` on unexpected submodule mutations; ignores pre-existing dirty submodules in `direct` mode via `c0Paths`).
    - `exportVerifiedPatch` passes `{ hydrateSubmodules: false }` for fast scratch patch generation/verification.
    - Extended `/local/status` bindings with `isSubmodule`, `hasSubmodules`, and `submoduleCount`.
- **Frontend UI (`src/tools/agent-workspace/`):**
  - `localWorkspaceClient.ts`: bumped `EXPECTED_LOCAL_AGENT_VERSION` to `'m6.1'`, added `PickDirResponse`, `pickLocalDir`, and optional submodule/top-level metadata fields.
  - `LocalMachineModals.tsx` (`BindProjectDialog`): added inline agent update banner (`m6.1`), **`Chọn thư mục...`** native picker button, **`Enter`** path navigation, **`Dùng gốc Git`** helper banner, **`Chọn thư mục này`** header button, **`Chọn`** / **`Đã chọn`** button on every directory row, and `Submodule` badges.
  - `ProjectsTab.tsx`: wired `onPickDir`, `needsAgentUpdate`, `onUpdateAgent`, and `Submodule` / `Submodules: N` badges on bound project rows.
  - `LocalRunReportDialog.tsx`: updated fallback version hint text to `m6.1`.
