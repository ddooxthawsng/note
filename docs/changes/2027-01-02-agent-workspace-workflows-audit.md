---
date: 2027-01-02
module: agent-workspace
tags:
  - change
  - agent-workspace
  - workflows
  - audit
---

# Agent Workspace M5.3 — 7 Built-in Workflows & End-to-End Audit Fixes

## Summary
Upgraded the Agent Workspace workflow catalog from 3 templates (where `bugfix` duplicated `feature`) to **7 distinct built-in workflows** with step-level instructions, and resolved all critical/high end-to-end audit defects across the Cloudflare Worker, Local Workspace Agent (`m5.3`), and Web UI. Zero D1 schema migration required (`#[serde(default)]` backward-compatible JSON extensions).

## Contract & API Changes
- **`cloudflare/src/workspace/definitions.rs`:**
  - `WorkflowSpec.description?: string` (`<= 240` chars, no control chars except `\n`/`\t`).
  - `WorkflowStepSpec.instruction?: string` (`<= 240` chars, no control chars except `\n`/`\t`).
  - `ResolvedRole.promptSummary: string` (default `""`) propagated into `ResolvedManifest`.
  - Built-in workflows expanded to 7: `analyze-only`, `code-review-audit`, `security-audit` (read-only), `feature`, `bugfix`, `tdd-feature`, `refactor-safe` (write-guarded with A1/A2).
- **`cloudflare/src/workspace/runs.rs` & `capabilities.rs`:**
  - `CreateRunBody.testPreset?: string` (kebab-case slug): overrides `presetId` on test steps and validates against the union of `aw_binding_meta.presets_json` and `aw_machine_capabilities.presets_json`.
  - `GET /api/workspace/machine/inbox` now returns `goal` and `createdAt` for V2 runs while strictly preserving the exact 8-key contract for `mock-review-v1`.
- **`tools/workspace-agent/workspace-agent.mjs` (`m5.3`):**
  - Added loopback endpoint `POST /local/runs/artifacts` (auth/origin/header-guarded, local-only, never pushed to Cloud).
  - Upgraded `buildRolePrompt` with goal, workflow summary, `promptSummary`, `skills`, `step.instruction`, Planner artifact handoff, Rework diagnostics (`lastTestFailure`, `lastReviewFeedback`, `ownerFeedback`), and Reviewer `git diff` + test evidence.
  - Fixed read-only `verdict` workflows (no `C2` crash when `!state.c1Id`).
  - Fixed A2 `changes_requested` to jump directly to the Developer write step with `ownerFeedback`.
  - Wired `AbortController` to abort active CLI/test child processes on Web Stop / Emergency Stop.
  - Enforced `maxActiveMinutes` active execution budget (excluding approval wait time).
  - Removed silent synthetic pass on `unit` preset for real CLI runs (throws `PRESET_MISSING`).
  - CLI `bind` now supports `--mode <direct|worktree|isolated-clone>` and persists `alias`/`workspaceMode`/`branch`.
- **`src/tools/agent-workspace/`:**
  - Added `workflowUtils.ts` (`WORKFLOW_TEMPLATES`, `checkTeamWorkflowCompatibility`, `isWorkflowReadOnly`).
  - Added `LocalRunReportDialog.tsx` reading artifacts directly from `127.0.0.1:17421` with terminal `inspect` fallback on mobile/offline.
  - Updated `RunsTab.tsx` (compatibility guard + quick-switch, workflow preview, per-run test preset override, idempotency key fix, local report button), `TeamsWorkflowsTab.tsx` (all 7 templates), and `ApprovalsTab.tsx` (uses `LocalRunReportDialog`).
