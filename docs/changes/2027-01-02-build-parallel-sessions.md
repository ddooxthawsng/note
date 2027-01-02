---
date: 2027-01-02
module: build
type: behavior-and-ws-contract
status: done
tags: [build, durable-object, websocket, agent, parallel-runs, settings]
---

# Build Tool: Per-Tag Account Lock, Parallel Builds & Optional Pre-Build K8s Check (Agent v2.7.0)

## Summary
- Replaced the global single-build-per-account lock (`ACCOUNT_BUILD_BUSY`) with a **per-tag account lock (`BUILD_TAG_BUSY`)**: each normalized tag `(noteId, projectId, envPart)` can have only **1 active build at a time per account** across all tabs, browsers, mobile devices, and PCs, while different tags/services run in parallel honoring each profile's `maxConcurrentRuns` (`1..8`, default `2`) with automatic per-target queueing.
- Multi-tag combos (e.g. `sit+uat`) lock every constituent env part so `sit+uat` conflicts with `sit`, `uat`, and `sit+uat`.
- Made **pre-build K8s version checking** optional (`checkK8sBeforeBuild`, default `false`), synced via `userPrefsStore` (`prefs.build.checkK8sBeforeBuild`) and editable in both the Build Tool Settings popover and `Settings → Local Agent`.
- Preserved global SPA background persistence, multi-browser auto-attach (up to 12 concurrent runs per profile), quick-command bypass, and owner/sole-tab `beforeunload` / `pagehide` stop semantics.

## Contract Changes
- **Local Build Agent (`public/tool-build-agent.mjs` v2.7.0):**
  - Replaced `activeBuildRunId` single lock with `activeBuildRunIds` `Set` and `activeBuildTagRuns` `Map` (`buildRunTagKeys(noteId, projectId, envId)`).
  - Removed HTTP `409` / WS `ACCOUNT_BUILD_BUSY` global rejections; rejects duplicate/overlapping tags with `code: "BUILD_TAG_BUSY"` and `activeRunId` (HTTP `409` / WS `run_end`). Kept `MAX_AGENT_CONCURRENT_RUNS = 12`.
  - Includes optional `noteId`, `projectId`, `envId` in `run_start` events and reports `activeBuilds`, `activeBuildRunId`, and `activeBuildRunIds`.
- **Durable Object `build-hub:{uid}` (`cloudflare/src/chat_room_do.rs`):**
  - Replaced `account_build_session_v1` with `account_build_sessions_v2` (`BTreeMap<runId, session>`, cap `32`, auto-deletes legacy v1 key on write).
  - Atomically enforces per-tag lock via `build_tag_keys` / `find_conflicting_tag_session` / `build_tag_busy_reply` (`code: "BUILD_TAG_BUSY"` + `activeSession`), stores `tagKeys` per session, and mirrors `noteId`/`projectId`/`envId`/`tagKeys` on local HTTP `run_start`.
  - `account_session_snapshot` and `account_session_changed` emit `sessions` array (plus backward-compatible `session: sessions[0] | null`) and `endedRunIds` (plus `endedRunId`).
  - `POST /session-stop` accepts optional `runIds: string[]` in addition to `runId`, stopping only caller-owned sessions unless `forceClear` or no web tabs remain.
- **Worker API (`cloudflare/src/build/mod.rs`):**
  - `POST /api/build/session/stop` forwards `runIds` to `CHAT_ROOM` DO `/session-stop`.
- **Account Preferences (`src/shared/store/userPrefsHelpers.ts`):**
  - Added optional `build.checkK8sBeforeBuild?: boolean` (default `false`).
- **Frontend (`src/tools/build/`):**
  - Replaced singular `accountSession` / `activeLocalRun` in `useBuildRuntimeStore` with arrays `accountSessions` / `activeLocalRuns` and added per-target queueing driven by `activeProfile.maxConcurrentRuns`.
  - Added `buildTagKeys` / `findConflictingBuildTag` in `buildRuntimeHelpers.ts`; `BuildProjectList.tsx` / `BuildTargetCard.tsx` disable only busy/overlapping env buttons while leaving other envs & services clickable.
  - Wired `checkK8sBeforeBuild` toggle in `BuildTopControlStrip.tsx` and `LocalAgentTab.tsx` / `LocalAgentSettingsTab.tsx`; skipped pre-build K8s scan & `"Đang check K8s…"` state when OFF.
  - Legacy agents (`< v2.7.0`) returning `ACCOUNT_BUILD_BUSY` display an upgrade prompt without locking future runs.

## Rollback Notes
- **0 D1 migrations**.
- Worker emits backward-compatible `session` alongside `sessions`; Agent reports `activeBuildRunId` alongside `activeBuildRunIds`.
