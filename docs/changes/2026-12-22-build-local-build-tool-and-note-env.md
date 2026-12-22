---
date: 2026-12-22
module: build
tags: [change, build, terminal, note-env, local-agent]
---

# Build Tool, Local Terminal Agent & Shared Note Env

## Summary
- Added the standalone **Build Tool** tab (`/tools/build`) with cloud-synced **Build Templates** (`type: 'build'` filtered out of regular Notes views/counts). The original build note `4c65d753-b7ea-42e8-b12f-d3fa75eb5476` keeps `type: 'note'` so it stays visible in Notes for manual copy-paste builds while Build Tool manages its Env variables and versions directly in sync.
- Restricted `#`, `+ 1`, `Copy +1`, and the right-side **Env / Biến** sidebar (`BuildEnvSidebar`) **strictly to Build Tool's `Template / Sửa` tab** via `CopyBlockNode.configure({ enableEnvTools })` and `TiptapEditor` `enableBuildEnvTools` prop — regular Notes stay clean with only `Copy`.
- Supports both pre-configured **Docker SIT/UAT** targets (`Build SIT`, `Build UAT`, `Build SIT + UAT`) and **dynamic custom script templates** (`Run`, `Run +1`, `+ Template` presets, quick snippet insert buttons, and in-place `ShareModal` + `CollaboratorPicker`).
- Added zero-dependency Local Build Agent (`public/tool-build-agent.mjs`, npm script `npm.cmd run build-agent`) listening strictly on `127.0.0.1:17420` with Bearer pairing token (`~/.tool-note-build-agent.json`), Origin allowlist, Private Network Access CORS header, shell auto-detection (Git Bash / PowerShell / WSL / Bash / Zsh), NDJSON log streaming, and process-tree kill on stop.

## Contracts Changed
- **Local Agent HTTP API (`http://127.0.0.1:17420`):**
  - `POST /api/pair` (Origin-verified 1-click auto-pair; requires allowed `Origin` + `X-Tool-Note-Pair: 1`; disabled when started with `--strict-pair`).
  - Authenticated (`Authorization: Bearer <token>`):
    - `GET /api/health`
    - `POST /api/check-paths`
    - `POST /api/k8s/collect` (Local Agent v1.3.0: calls K8s HTTPS API directly from `.kubeconfig` via `node:https` with zero `kubectl` requirement, falling back to `kubectl` for exec plugins/auth providers; also scans `.yml`/`.yaml` manifests/Helm values recursively up to depth 4 / 200 files)
    - `POST /api/k8s/set-image` (Local Agent v1.3.0: updates `Deployment`/`StatefulSet`/`DaemonSet` container image via strategic merge `PATCH` over `node:https`, falling back to `kubectl set image`; logs `k8s-deploy` snapshot entries locally)
    - `POST /api/runs` (NDJSON stream: `run_start`, `step_start`, `output`, `step_end`, `run_end`)
    - `POST /api/runs/:runId/stop`
    - `POST /api/exec`
- **OS Protocol Launcher (`toolnote-agent://start`):**
  - Zero-Admin Windows `.bat` installer (`downloadWindowsOneClickInstaller`) stops any existing agent, registers `HKCU\Software\Classes\toolnote-agent` and `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\ToolNoteBuildAgent` pointing to `start-agent-hidden.vbs` so the agent runs silently in the background with no visible terminal window; Unix `.sh` installer restarts cleanly too.
- **Structured Build Template Schema v1/v2 (`src/tools/build/buildTemplateSchema.ts`):**
  - Explicit JSON schema supporting backward-compatible `schemaVersion: 1 | 2` with dynamic `tabs[]` (`id`, `label`, `configType: 'docker-build' | 'script-runner' | 'one-time-setup' | 'k8s-ops'`, `color`), `environments[]`, `projects[]` (`name`, `group`, `kind`, `tabId`, `configType`, `relativePath`, `envs[]`, `combos[]`), `setupItems[]`, `variables[]`, and optional `linkedNoteId`.
  - Profiles bind to their blueprint via `BuildMachineProfile.defaultTemplateId`.
  - K8s check supports **both** Local Agent mode (`auto`/`kubeconfig`/`manifest`) and Web-direct mode (`web-api` direct browser fetch with local Bearer token stripped from exports by default, and `web-file` browser `.yml` picker requiring no agent).
  - Visual configurator (`BuildStructuredEditor.tsx`) with 1-click conversion from legacy HTML Note, inline Environment/Project/Combo/Variable CRUD, and JSON mode.
- **Modular Layout (`src/tools/build/components/`):**
  - Split into `AnsiTerminalPanel.tsx`, `BuildDeploySidebar.tsx`, `BuildEnvSidebar.tsx`, `BuildEnvTab.tsx`, `BuildStructuredEditor.tsx`, `BuildTargetCard.tsx`, `BuildTemplateEditor.tsx`, `K8sCheckPanel.tsx`, and `LocalAgentTab.tsx`, replacing all native `<select>` elements with shared `@/shared/components/CustomSelect`.
- **K8s Version Check, Pin YAML & Pre-Overwrite Snapshot Log (`src/tools/build/k8sVersionCheck.ts`):**
  - Compares saved template variables (never bumped build values) against discovered K8s/Helm images (`match`, `k8s-ahead`, `template-ahead` with `isRevertRisk: true`, `diff`, `not-found`).
  - Only auto-ticks `k8s-ahead` rows; `template-ahead` rows require explicit checkbox + `confirmDialog` warning to guard against silently overwriting reverted clusters.
  - Persists mandatory pre-overwrite snapshot logs in `localStorage` (`tool_build_k8s_version_logs_v1`, max 80 entries) **before** calling `updateNoteEnvVarsSafely`, with 1-click rollback (`rollback-restore` snapshot logged before restoring).
  - Full-width Build & Deploy layout: left **2/5** column permanently docks Profile + always-visible `K8sCheckPanel`, right **3/5** column hosts filters, build cards, and Terminal.
  - K8s file upload & tabbed modal: `K8sEnvConfig` stores optional `fileName` & `fileContent` locally per `(profile, configId, envId)` (default exports strip `fileContent` alongside `token`). Local Agent **v1.4.0** accepts in-memory `fileContent` on `POST /api/k8s/collect` & `POST /api/k8s/set-image` (using a `0o600` temp file removed in `finally` only for `kubectl` fallback). Clicking **Quét** / **Quét tất cả** opens a spacious tabbed modal (`Tất cả`, 1 tab per env, and `Lịch sử Log`).
  - Tracks recent successful builds locally (`tool_build_recent_builds_v1`, 7-day TTL) so versions bumped by a build show **`Chờ deploy`** (`pending-deploy`, `isRevertRisk: false`, targeting `builtValue` even under `build-then-bump`) instead of false-positive **`Nghi revert`** — while true rollbacks below `previousValue` still trigger `template-ahead` (`isRevertRisk: true`).
- **Tiptap Mark (`CopyNumberMark`):**
  - Optional HTML attribute `data-env-key` persisted on `<span data-copy-number="true" class="copy-number">`.
- **Routes & Navigation:**
  - New authenticated route `/tools/build` guarded by RBAC feature permission `buildTool` (strict default `false` for non-admin users; Admin always has access) in both Frontend (`src/shared/utils/permissions.ts`, `FeatureGuard`, `Navbar`, `ToolsDashboardPage`) and Rust Worker (`cloudflare/src/domain.rs`, `cloudflare/src/notes.rs` enforcing `BuildTool` on `type: 'build'` create/update).
  - **Admin-only `Bộ cấu hình` (`Cấu hình` tab):** creating, editing structure/title, and deleting `type: 'build'` configs are restricted to `admin` on both Frontend (`BuildToolPage`, `BuildStructuredEditor`, `BuildDeploySidebar`) and Rust Worker (`POST /api/notes`, `PATCH /api/notes/:id` when changing `title`/`type`/`isDeleted`, and `DELETE /api/notes/:id`). Non-admin users with `buildTool` can still run builds and auto-bump versions on shared configs. Admin can delete any excess `type: 'build'` config (including legacy `[Cũ]` HTML configs) via the trash icon on each pill in `Bộ cấu hình` or the banner button, while original `type: 'note'` entries remain protected.
- **Per-Profile Env Vars (`BuildMachineProfile.envVars`):**
  - Stored locally per profile (`localStorage`), interpolated as `{{KEY}}` in commands & `cwd` paths (`resolveTargetCwd`), injected into Local Agent shell runs (`startBuildRun`/`execLocalCommand`), and secret-like keys (`TOKEN`/`SECRET`/`PASSWORD`/`PASS`/`KEY`) are stripped on default profile export.
- **Per-Profile Max Concurrent Terminals (`BuildMachineProfile.maxConcurrentRuns`):**
  - Saved per profile (`localStorage`), default `2`, clamped to `1–8`. Exceeding the active limit automatically places extra build/quick-command clicks into a sequential FIFO queue (`queued` status in `AnsiTerminalPanel`, `Chờ hàng đợi` badge on `BuildTargetCard`, and `Huỷ chờ` button).
- **Per-Profile Per-Config Local Bindings (`BuildMachineProfile.configBindings[configId]`):**
  - Each `(profile, configId)` pair stores independent `workspaceRoot`, `pathOverrides`, `k8sConfigs`, and `envVars` (`getEffectiveProfileForConfig` / `updateProfileConfigBinding`) so multiple configurations on the same machine never collide or leak paths. `exportProfilesJson(state, false)` strips `k8sConfigs[].token` and secret env keys inside `configBindings` too.
  - Exposes `WORKSPACE_ROOT` and `PATH_<PROJECT>` (`buildProfilePathEnvEntries` / `buildProfilePathEnvMap`) as editable **Path Env variables** per `(profile, configId)` in `BuildEnvTab`, `BuildStructuredEditor` (with quick-insert `{{WORKSPACE_ROOT}}` & `{{PATH_*}}` chips and compact top group in the `Biến` panel), command `{{VAR}}` interpolation, and Local Agent terminal env (`$WORKSPACE_ROOT` / `$PATH_*`).
  - `BuildStructuredEditor.tsx` compacted with a per-profile local path bar for the edited config, side-by-side `Tab hiển thị` & `Môi trường` cards, tab/group/search filters with Up/Down reorder buttons, scoped `{{VAR}}` quick-insert chips, inline profile override + resolved `cwd:` preview, and a compact grouped/filterable right-side `Biến` panel.

## Safety & Sync
- Credentials from the live shared note are never stored in repo code or tests; setup login previews mask secrets via `maskSecretCommand`.
- Auto-version bump only updates environments whose push step (or final build step) exited with code `0`; uses fresh `getNote` + `patchNoteEnvVars` + OCC `expectedUpdatedAt` with 1 retry on `409`.
- Workspace paths, shell preferences, K8s YAML/kubeconfig pins (`k8sConfigs: Record<string, K8sEnvConfig>`), and Local Agent pairing tokens are stored strictly in `localStorage` (`tool_build_agent_config_v1`) using the v2 **Multi-Machine Profile** schema (`BuildToolStoreState` / `BuildMachineProfile`) so users can switch between machines (`workspaceRoot`, `pathOverrides`, `k8sConfigs`, `shell`, `agentUrl`, `token`, `buildkitPlain`) and export/import profiles as JSON (tokens stripped by default). Legacy v1 flat configs auto-migrate seamlessly.
