---
date: 2026-12-31
module: build
type: behavior-and-ws-contract
status: done
tags: [build, durable-object, websocket, agent, background-runtime]
---

# Build Tool: Single-Session Account Lock, Multi-Browser Sync & Background Runtime (A-B-A)

## Summary
- **Single-session lock (`Q1 = A`):** Strictly 1 active `build_run` (`!isExec`) per account across all tabs, browsers, and PCs, coordinated atomically by `ChatRoomDO` (`build-hub:{uid}`) via `account_build_session_v1`. Conflicting `build_run` requests are rejected with `code: "ACCOUNT_BUILD_BUSY"` and `activeSession`.
- **Unload warning & stop (`Q2 = B`):** Owner tab (or sole remaining open web tab) prompts native `beforeunload` warning during an active build; confirming Leave triggers `pagehide` stop via both WS `build_stop` and keepalive `POST /api/build/session/stop` (or `POST /api/runs/:id/stop` on local offline HTTP). Secondary observer tabs close silently without stopping the build.
- **Scoped lock (`Q3 = A`):** Quick commands (`build_exec`), K8s scans/deploy (`k8s_collect`, `k8s_set_image`), Pod API (`k8s_pod_http`), and Pod Logs (`k8s_logs_start`) remain unblocked concurrently.
- **Background SPA persistence & multi-browser sync:** Extracted build runtime state, Hub WS lifecycle, buffered log flushing (rAF when visible, `setTimeout(150ms)` when hidden), and background WS keepalive into global `useBuildRuntimeStore` + `BuildBackgroundHost` + `GlobalBuildStatusBar` mounted in `AppLayout`. All online browsers auto-attach active builds via `account_session_snapshot` / `account_session_changed` / `agents_online`.

## Contract Changes
- **Durable Object `build-hub:{uid}` (`cloudflare/src/chat_room_do.rs`):**
  - Persists `account_build_session_v1` in DO storage.
  - Emits `account_session_snapshot`, `account_session_changed`, and `web_clients_count` to `"web"` sockets.
  - Enforces single `build_run` lock, mirrors local HTTP `run_start`/`run_end` into the lock, clears stale sessions on `run_end`, `agent_status.activeBuilds === 0` (>5s grace), agent disconnect, or `forceClear`.
  - Adds internal `POST /session-stop` handler.
- **Worker API (`cloudflare/src/build/mod.rs`):**
  - Adds `POST /api/build/session/stop` (authenticated + `BuildTool` permission) forwarding to `CHAT_ROOM` DO `/session-stop`.
- **Local Build Agent (`public/tool-build-agent.mjs` v2.6.0):**
  - Tracks `activeBuildRunId` (rejects 2nd non-exec build with HTTP `409` / WS `run_end` `code: "ACCOUNT_BUILD_BUSY"`; leaves `MAX_AGENT_CONCURRENT_RUNS = 12` for `build_exec`).
  - Reports `activeBuilds` & `activeBuildRunId` in `agent_status`, `GET /api/health`, and `list_runs`.
  - Adds local HTTP `GET /api/runs` and `GET /api/runs/:id`.

## Rollback Notes
- Purely additive WS messages and DO storage key; **0 D1 migrations**.
- Old agents (`< v2.6.0`) remain compatible via DO lock and `list_runs` / `run_attach`.
