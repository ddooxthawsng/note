---
date: 2027-01-02
module: agent-workspace
tags:
  - change
  - agent-workspace
  - m6-2
  - offline
  - autosync
---

# Agent Workspace M6.2 — Offline Mode & Automatic Re-Sync on Network Recovery

## Summary
Added end-to-end **Offline Mode with Automatic Re-Sync** across both the Web/Mobile UI (IndexedDB SWR snapshot cache + persistent `pendingOps` queue + optimistic overlays + instant reconnect flush) and the Local PC Workspace Agent (`m6.2` persistent `outbox.json` + durable `v2RpcQueue` + autonomous offline step continuation + `POST /local/sync`). Zero D1 schema migrations required.

## Contract & Behavior Changes
- **Shared Cache (`src/shared/lib/localCache.ts`):**
  - Exported `listPendingOps(channel?)` and `cancelPendingOp(id, channel?)` reusing internal IDB/memory pending-ops helpers.
- **Local Workspace Agent (`tools/workspace-agent/src/`, bumped to `m6.2`):**
  - `outbox.mjs`: persistent `outbox.json` queueing `bind` (coalesced by alias/id) and `checkpoint_state` mutations plus `capabilitiesDirty`; single-flight `flushLocalOutbox` migrates provisional `binding-local-*.json` files to real Cloud `binding-<cloudId>.json` upon reconnect; exposes `isTransientCloudError` and `getLocalOfflineQueueStatus`.
  - `runs.mjs`: durable `v2RpcQueue` + `cachedRun` persisted atomically in `run-<runId>.json` before sending `events`/`approvals`/`approval_claim`/`approval_result`; autonomous local V2 runs continue offline across consecutive steps (`preflight`/`running`) until a human approval gate or terminal phase; `flushRunRpcQueue` replays FIFO on reconnect and safely drops stale queues on remote `409`/`410`/`404` conflicts. `mock-review-v1` contract stays untouched.
  - `cloud.mjs`: `poll()` flushes outbox before `tick()`; caps retry/reconnect backoff at `15s` when pending offline items exist; adds `syncNow()` to flush immediately and reconnect WS on demand.
  - `local-server.mjs` & `cli.mjs`: added `POST /local/sync`, `offlineQueue` in `/local/status`, `pendingSync` on local bindings, and offline fallback for `POST /local/bindings`, `bind`, `pin`/`unpin`, and `clean`; exported `flushLocalOutbox`, `getLocalOfflineQueueStatus`, `isTransientCloudError`.
- **Frontend UI (`src/tools/agent-workspace/`):**
  - `workspaceOffline.ts`: IndexedDB snapshot cache (`workspace:snapshot:<uid>`), `nextDefinitionVersion`, `describePendingWorkspaceOp`, `applyPendingWorkspaceOps`, and `runOrQueueWorkspaceMutation`.
  - `useWorkspace.ts`: hydrates immediately from IndexedDB cache, overlays `pendingOps`, never locks out UI when offline with a cached snapshot, and flushes `useNetworkStore.syncNow()` + `wakeLocalAgentSync()` **before** reloading `/api/workspace/overview` on `window`'s `online` event.
  - `AgentWorkspacePage.tsx`: removes `!navigator.onLine` submit abort, displays compact Offline & Pending Sync Banner with per-item cancel and **`Đồng bộ ngay`**.
  - `RunsTab.tsx`, `RunCard.tsx`, `TeamsWorkflowsTab.tsx`, `GithubTeamsCatalogPanel.tsx`, `ApprovalsTab.tsx`: queue offline mutations seamlessly with deterministic definition versions and optimistic badges (`Chờ mạng đồng bộ`, `Chờ đồng bộ quyết định`). Step-up password re-auth (`requiresReauth`) stays online-only.
  - `ProjectsTab.tsx` & `localWorkspaceClient.ts`: bumped `EXPECTED_LOCAL_AGENT_VERSION = 'm6.2'`, added `triggerLocalCloudSync` / `wakeLocalAgentSync`, auto-syncs local daemon on browser `online`, shows `Chờ đồng bộ Cloud` + `Chờ đồng bộ: N` + **`Đồng bộ ngay`**.
