---
date: 2027-01-02
module: agent-workspace
tags:
  - change
  - agent-workspace
  - m6
  - live-log
  - diff
  - git
  - skills
---

# Agent Workspace M6 — Live Streaming Log, Unified Diff Viewer, Git Actions & Real Context

## Summary
Implemented M6.1–M6.3 sequentially with zero D1 schema migrations (`#[serde(default)]` backward-compatible JSON extensions) and preserved 100% zero-trust isolation (live stdout/stderr, unified diffs, and Git actions remain strictly on `127.0.0.1:17421`).

## Contract & API Changes
- **Cloudflare Worker (`cloudflare/src/workspace/`):**
  - `definitions.rs`: added optional `ResolvedManifest.source_note_id`.
  - `runs.rs`: added optional `CreateRunBody.note_id` (validated with `valid_id` + D1 ownership check `user_id = uid AND is_deleted = 0`).
  - `runs.rs`: `GET /api/workspace/machine/inbox` attaches `context: { task, note }` (HTML stripped via `html_to_plain_excerpt`, UTF-8 char-capped) for V2 runs while strictly preserving the exact 8-key `mock-review-v1` contract.
- **Local Workspace Agent (`tools/workspace-agent/workspace-agent.mjs`, bumped to `m6.0`):**
  - Live ring buffer (`MAX_LIVE_RUN_STREAMS = 8`, `MAX_LIVE_CHUNKS = 400`, `MAX_LIVE_BYTES = 128 KiB`, 60s `.unref()` cleanup) + `POST /local/runs/live`.
  - Pure-JS LCS Unified Diff engine (`MAX_DIFF_FILES = 40`, `MAX_DIFF_TOTAL_BYTES = 256 KiB`) + `POST /local/runs/diff`.
  - Safe Git actions executor `POST /local/runs/git-action` (`rollback-c0`, `apply-patch`, `merge-worktree`, `commit-scoped`) with `dryRun`, `filterRunTouchedEntries` isolating pre-existing dirty WIP in `c0Paths`, external-edit `needsForce` guard, zero `git push`, and zero blind `git add -A`.
  - 3-layer `SKILL.md` resolver (`<repo>/.agents/skills/` → `<repo>/public/skills/` → `~/.faro/workspace/skills-cache/`), `cachedSkills` index in `/local/status`, SHA-256-verified `POST /local/skills/sync`, and prompt injection of real `SKILL.md` bodies + `run.context` (`task` subtasks & `note` excerpt).
- **Frontend UI (`src/tools/agent-workspace/`):**
  - Added `LocalDiffPanel.tsx` and `LocalGitActionsBar.tsx`.
  - Upgraded `LocalRunReportDialog.tsx` (`size="3xl"`) to 3 tabs (**Live & Log**, **Diff thay đổi**, **Artifacts & Patch**) with embedded `LocalGitActionsBar` when run is inactive.
  - Updated `RunsTab.tsx` (Task Pro + Note spec pickers, auto-fill linked note, best-effort team `SKILL.md` sync, passes full `run` object to report dialog), `ApprovalsTab.tsx` (opens `diff` tab directly on A2), and `ProjectsTab.tsx` (Skills cache badge + 1-click **Đồng bộ Skills**).
