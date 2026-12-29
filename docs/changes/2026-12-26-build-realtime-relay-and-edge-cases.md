---
date: 2026-12-26
module: build
type: contract-update
tags: [build, realtime, websocket, durable-object, agent, testing]
---

# Build Tool: Realtime Relay Fixes, Agent v2.3.0 & E2E Edge-Case Suite

## Root Causes & Contract/Flow Changes
1. **Cloudflare Durable Object (`cloudflare/src/chat_room_do.rs`):**
   - Fixed `build_started` broadcast missing `"type": "build_started"`.
   - Excluded closing/kicked/replaced sockets when computing `collect_online_agents`, `remaining_web` (`web_clients_empty`), and `broadcast_presence`, and deduped online agents by highest `connected_at`.
   - Persisted `active_runs` on `agent_status` attachment updates and re-broadcast `agents_online` when agent metadata changes.
   - Replied with synthetic `build_event` `run_end` (`"PC Agent đang Offline"`) when `build_run`/`build_exec` targets an offline agent (no `reqId`), preventing infinite spinner UI states.
   - Raised `MAX_WS_HUB_MSG_BYTES` from `256 KB` to `1 MB`.
2. **Cloudflare Worker (`cloudflare/src/build/mod.rs`):**
   - Broadcast `profiles_changed` on profile CRUD / `pair-token` / `revoke-token` and `shell_commands_changed` on shell command CRUD / `record-run` to `build-hub:{uid}`.
3. **Local Build Agent v2.3.0 (`public/tool-build-agent.mjs`):**
   - Added `--config <path>` / `TOOL_NOTE_AGENT_CONFIG` support for isolated testing.
   - Mirrored local HTTP runs (`POST /api/runs`, `/api/exec`) over Cloud Relay WS (`build_event` + `agent_status`) with `originClientId`, `title`, `isExec`, and `steps`.
   - Upgraded `createRunBufferStore` to track `steps` (`setSteps`/`updateStep`) and added byte-capped `getAttachPayload` (`200 KB`, `linesTruncated`).
   - Added `createSleepWakeDetector`, `secureConnect` + `setNoDelay(true)` + `setKeepAlive`, `pingNow()` watchdog, `fragChunks` reset on `0x1`, RFC 6455 Close echo, `onOpen`-close guard, duplicate `runId` rejection, empty `build_exec` rejection, safe `isExistingDirectory`, Windows `taskkill` error listener, `/api/cloud-pair` initial connect wait, and `/api/health` reconnect wake-up.
4. **Frontend Realtime & Edge-Case Guards (`buildSyncEngine.ts`, `buildHubSocket.ts`, `localBuildAgentClient.ts`, `k8sLogClient.ts`, `BuildToolPage.tsx`, `AnsiTerminalPanel.tsx`, `OnlinePcPickerModal.tsx`, `LocalAgentTab.tsx`):**
   - Added `isCloudAuthError` & `shouldTriggerAutoCloudPair` to avoid rotating valid machine tokens during temporary reconnects.
   - Added 25s/8s pong watchdog, 4s visibility/online wake probe, backoff cancellation, `lastOnlineAgents`/`lastActiveBuilds` snapshot replay, `actorClientId` injection, `profiles_changed`/`shell_commands_changed`/`agent_status` handlers, and `k8sLogClient` WS-drop termination.
   - Wired desktop local-agent visibility/focus/online re-probe + 15s connected heartbeat, live `Cloud ✓` badge, mid-build reconnect re-attach (`pendingOutputRef` flush + step restore), `activeLocalAgentRunIdsRef` dedup, `activeRemoteRunsRef` stop routing, `OnlinePcPickerModal` stale-closure fix & `activeRuns` badge, and `AnsiTerminalPanel` `lastLineId` auto-scroll after hitting 4000-line cap.

## Tests Added
- Rust unit tests in `cloudflare/src/chat_room_do.rs` (`build_started_broadcast_payload`, `dedupe_online_agents`, `build_offline_delivery_reply`, `MAX_WS_HUB_MSG_BYTES`).
- Agent unit tests in `scripts/build-tool-v2-agent.test.mjs` (sleep/wake detector, step-aware byte-capped ring buffer, fragmented UTF-8 + ping, bundled 101+frame, immediate `onOpen` close, `pingNow` timeout).
- Sync/socket/log-stream tests in `scripts/build-tool-v2-sync.test.mjs` (`shouldTriggerAutoCloudPair`, hub/template replay, watchdog/wake probe, `actorClientId`, `k8sLogClient` close handling).
- Real child-process E2E suite `scripts/build-realtime-e2e.test.mjs` (E2E-1..E2E-5 covering local-to-cloud mirror, remote stop, mid-build disconnect/reconnect recovery, >250 KB masked output capping, security guards, duplicate `runId`, empty exec, bad cwd, 4001/4002 close, `/api/health` wake, `/api/cloud-unpair`).

## Multi-Account Shared Env & Concurrent Multi-Machine Sync (Follow-up)
1. **Cross-Account Shared Env Fan-Out & D1-Direct ETag Endpoint (`cloudflare/src/build/helpers.rs`, `cloudflare/src/build/mod.rs`):**
   - Added `GET /api/build/env` querying D1 directly (bypassing per-isolate 15s cache) with weak `ETag`/`304` (SHA-256 fingerprint over key/updated_at/is_secret/value/description, never exposing values in headers) and `Cache-Control: no-store`.
   - Added `notify_all_build_users_hub` (`MAX_BUILD_HUB_FANOUT = 40`, deduplicated, prioritizing actor UID, filtering approved `buildTool` users + admins) and replaced single-user notifications on `PUT`/`DELETE /api/build/env/:key` (with `X-Sync-Client`/`clientId` -> `actorClientId`, never leaking `envValue` over WS) and `scope == "shared"` shell command mutations.
2. **Build Template Broadcast for Legacy Notes & Inline Variables (`cloudflare/src/notes.rs`):**
   - Added `should_broadcast_build_template_event` (covers `type = 'build'`, `DEFAULT_BUILD_NOTE_ID`, `notifyBuildTemplate`, or explicit `reason`) and `extract_template_variables_for_broadcast` (inlines structured `variables` map up to `32 KB` into `template_version_updated`).
3. **Resilient Multi-Machine Save & Realtime UI (`src/tools/notes/types/note.ts`, `noteService.ts`, `buildSyncEngine.ts`, `localBuildAgentClient.ts`, `buildApiClient.ts`, `buildHubSocket.ts`, `BuildEnvTab.tsx`, `BuildToolPage.tsx`):**
   - Added `reconcileRemoteTemplateUpdate` (prunes stale `varOverrides`/`envDrafts` while keeping deliberately higher manual overrides), `shouldAcceptLoadedNote` (monotonic `updatedAt` & `activeNoteId` race guard), and `runOptimisticEnvUpdateWithRetry` (5 attempts with jittered backoff on `409 NOTE_CONFLICT`).
   - Upgraded `updateNoteEnvVarsSafely` to retry up to 5 times, enforce `computeMonotonicVersionPatch` on legacy HTML notes and `linkedNoteId` (3 retries), and send `notifyBuildTemplate: true` + `reason`.
   - Added `fetchSharedEnvFast` (`X-Sync-Client` on mutations), typed `SharedEnvChangedEvent`, and inline `variables` parsing on `template_version_updated`.
   - Replaced uncontrolled `defaultValue` in `BuildEnvTab.tsx` with focus-safe controlled `sharedDrafts` so remote updates reflect immediately without clobbering active typing.
   - Updated `BuildToolPage.tsx` so `onSharedEnvChanged` / `onShellCommandsChanged` patch only their slice (no full `applyBootstrap`), reconnects refresh `sharedEnv`, `onVersionUpdated` optimistically patches structured vars + reconciles overrides/drafts + refreshes note, `onBuildFinished` runs a 1.5s fallback version check, and pre-build checks refresh BOTH `/versions` (with legacy HTML fallback) and `/api/build/env` in parallel while fixing the `else if` override conflict bug.
4. **Tests Added:**
   - Rust tests: `test_collect_build_user_uids_filters_dedupes_prioritizes_and_caps`, `test_shared_env_etag_seed_changes_on_any_mutation`, `test_should_broadcast_build_template_event`, `test_extract_template_variables_for_broadcast`.
   - Node tests (`scripts/build-tool-v2-sync.test.mjs`): 5-machine concurrent optimistic-lock convergence, `reconcileRemoteTemplateUpdate`, `shouldAcceptLoadedNote`, and `buildHubSocket` `shared_env_changed` / `template_version_updated` inline `variables` routing.
