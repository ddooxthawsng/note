---
date: 2027-01-02
module: agent-workspace
type: feature
status: verified-local
tags: [faro, agent-workspace, m5, multi-cli, d1, worker, security]
---

# Agent Workspace M5 — Plug-In Multi-CLI Providers, Telemetry & Emergency Stop

## Summary
Implemented Milestone **M5** of **FARO Agent Workspace** with a **plug-in multi-CLI architecture** so any local AI CLI (`codex`, `claude`, `gemini`, `aider`, `opencode`, `qwen`, custom local scripts, or `sim`) can be attached per role while preserving zero-trust boundaries between Cloud and Local.

> [!NOTE]
> Local verification only. No remote D1 migration or live production deploy was executed.

## Schema & Contracts Added
- **Migration:** [`cloudflare/migrations/0024_agent_workspace_m5_providers.sql`](../../cloudflare/migrations/0024_agent_workspace_m5_providers.sql) (fully idempotent `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`):
  - `aw_machine_capabilities` (`machine_id`, `owner`, `agent_version`, `providers_json`, `presets_json`, `write_enabled_bindings_json`, `updated_at`)
  - `aw_metrics_daily` (`owner`, `day` UTC `YYYY-MM-DD`, `runs_created`, `runs_succeeded`, `runs_failed`, `runs_blocked`, `approvals_decided`, `events_processed`, `updated_at`)
- **Cloudflare Worker (`cloudflare/src/workspace/`):**
  - `definitions.rs`: accepts any valid kebab-case slug in `AgentSpec.cli` (plus optional validated `model <= 80` chars, no whitespace or `/\:` chars), adds `cli` & `model` to frozen `ResolvedRole`. Keeps built-in `analyst`, `java-dev`, `code-review` on `"sim"` for zero-CLI demo compatibility and adds starter real-CLI agents: `codex-planner`, `codex-dev`, `claude-reviewer`, `gemini-analyst`.
  - `capabilities.rs`:
    - `POST /api/workspace/machine/capabilities` (strict `deny_unknown_fields`, filters `writeEnabledBindings` strictly to `(owner, machine.id)`).
    - `GET /api/workspace/metrics` (30-day rollup + `quotaBudget: { workerDailyTarget: 5000, d1WritesDailyTarget: 5000 }`).
    - `POST /api/workspace/emergency-stop` (cancels all active `aw_runs` and `pending`/`approved` `aw_approvals` for owner, wakes all active machines via `workspace-hub:{uid}`, records `emergency_stop` audit).
  - `runs.rs`: enforces machine capability readiness (`400` if non-`sim` provider missing/unready) and dual write opt-in (`403` if real CLI writer lacks `supportsWrite` or binding is not registered with `--allow-write`). Adds `delete_binding` (`POST /api/workspace/bindings/:id/delete`) to unlink bindings from UI safely when no active Run exists. Bumps daily metrics on run create and event transitions.
  - `approvals.rs`: bumps `approvals_decided` metric after atomic CAS wins.
  - `mod.rs`: includes `capabilities` and `metrics` in `GET /api/workspace/overview`.

## Local Agent (`tools/workspace-agent/workspace-agent.mjs`)
- Node.js 20+ zero-dependency single file (`node:*` built-ins only).
- Local registries `<stateDir>/providers.json` and `<stateDir>/presets.json` (`0600` atomic writes).
- Four real CLI adapters (`shell: false`, timeout + `AbortSignal`, `1 MiB` output cap, process-tree kill via `taskkill /PID /T /F` on Windows / `-pid` on POSIX):
  - `codex-stdio` (JSON-RPC `initialize` → `initialized` → `thread/start` ephemeral sandbox → `turn/start` → `turn/interrupt`).
  - `claude-cli` (`-p --output-format json --permission-mode plan|acceptEdits [--model]`).
  - `gemini-cli` (`-p --output-format json [-m]`).
  - `generic-cli` (no-shell `{{workingDir}}`, `{{mode}}`, `{{role}}`, `{{promptFile}}`, `{{outputFile}}`, `{{model}}` template expansion, optional JSON `stdin`).
- Hardening: `sanitizeCliEnv()` (strict allowlist stripping `FARO_*`, `NODE_OPTIONS`, `LD_PRELOAD`, proxy/SSH/cloud vars; forces `GIT_CONFIG_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`, `CI=1`), `snapshotOriginRepo()` / `verifyOriginUntouched()` (`ORIGIN_MUTATED`), strict `parseReviewVerdict()` (`SCHEMA_ERROR` on invalid output).
- CLI subcommands: `bind ... [--presets ...] [--allow-write]`, `provider list|add|remove|test`, `preset list|add|remove`. Automatically syncs capabilities on WS `open`, `pair`, `bind`, `provider add/remove`, `preset add/remove`.

## Frontend (`src/tools/agent-workspace/`)
- Extracted `ProjectsTab.tsx` (machine provider badges, presets, `--allow-write` status, copyable `provider add` / `preset add` / `bind --allow-write` commands).
- `TeamsWorkflowsTab.tsx`: `CustomSelect` for CLI (`sim`, `codex`, `claude`, `gemini`, discovered custom slugs, + custom slug input) and optional `model` field; live compatibility readout.
- `RunsTab.tsx`: preflight warnings when selected machine lacks a required CLI or `--allow-write`; shows `cli`/`model` badges inside Run's `Team` tab.
- `AgentWorkspacePage.tsx`: `M5 · Multi-CLI` badge, `Dừng khẩn cấp` button (confirm dialog → `POST /api/workspace/emergency-stop`), compact 30-day telemetry strip.

## M5.1 — 100% Web UI Control Flow (Loopback `127.0.0.1:17421` + Auto-Bootstrap)
- Added Loopback HTTP Control Server (`http://127.0.0.1:17421`) inside `tools/workspace-agent/workspace-agent.mjs` (`AGENT_VERSION = 'm5.1'`) with `Host` check, `Origin` allowlist, mandatory `X-Faro-Workspace-Local: 1` header, and Cloud-verified `localToken` (`timingSafeEqual`).
- Added Windows npm `.cmd` shim unwrapper (`resolveSpawnCommand`) so `codex.cmd`/`claude.cmd`/`gemini.cmd` run safely with `shell: false`.
- Added `--install` / `--uninstall` / `--daemon` flags (Windows `HKCU\...\Run\FaroWorkspaceAgent` + `faro-workspace://` protocol; POSIX starter script).
- Frontend (`src/tools/agent-workspace/localWorkspaceClient.ts`, `LocalMachineModals.tsx`, `ProjectsTab.tsx`):
  - Auto-detects existing **Local Build Agent (`17420`)** for 1-click zero-download bootstrap (gzip+Base64 chunked steps into `~/.faro/workspace/workspace-agent.mjs`).
  - Provides self-contained 1-click `.bat` (Windows) and `.sh` (macOS/Linux) installers for fresh machines.
  - Full Web UI forms for 1-click Cloud pairing, visual folder browsing (`isGitRepo` badge), binding CRUD & live `--allow-write` Switch, `HEAD` resync, CLI provider templates/testing (`Codex`, `Claude`, `Gemini`, `Aider`, `OpenCode`, `Qwen`, `Custom`), test preset templates, and 1-click Agent self-update.
  - Advanced CLI commands remain inside a collapsed `<details>` accordion for headless SSH servers.

## M5.2 — 3 Explicit Workspace Modes (`direct` | `worktree` | `isolated-clone`)
- **Migration:** [`cloudflare/migrations/0025_agent_workspace_mode.sql`](../../cloudflare/migrations/0025_agent_workspace_mode.sql) (`aw_binding_prefs` storing `workspace_mode` + `branch`, idempotent `CREATE TABLE IF NOT EXISTS`).
- **Rust Worker:** `ResolvedManifest.workspace_mode` frozen per Run (restore-from-checkpoint always forces `isolated-clone`); `machine_bind` / `load_bindings_for_overview` / `load_runs_for_overview` / `delete_binding` support `workspaceMode` and `branch` cleanly.
- **Local Agent (`m5.2`):** Supports `direct` (runs CLI & tests straight on active branch, safely skips `.env`/binary/gitignored files & pre-existing dirty paths during checkpoints, skips `.patch` export), `worktree` (`createGitWorktree` / `removeGitWorktree` / `listLocalWorktrees`, `POST /local/worktrees/remove`, preserves origin dirty files), and `isolated-clone` (full M2–M5 patch isolation).
- **Frontend:** `workspaceModes.ts`, 3-card default selector in `BindProjectDialog`, branch + mode badges & quick switcher + Worktrees list in `ProjectsTab.tsx`, explicit mode selector + impact summary + 1-click "Chuyển sang Git Worktree" dirty warning in `RunsTab.tsx`, and mode-aware `A1`/`A2` wording in `ApprovalsTab.tsx`.

## Usage Example (Local Custom CLI — Headless Fallback)
```powershell
node workspace-agent.mjs provider add aider --kind generic-cli --cmd aider --read-args "[\"--message-file\",\"{{promptFile}}\",\"--yes\"]"
node workspace-agent.mjs preset add npm-test --cmd npm.cmd --args "[\"test\"]"
node workspace-agent.mjs bind "Demo" "D:\Projects\Demo" --presets npm-test --allow-write
node workspace-agent.mjs start
```
