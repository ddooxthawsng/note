---
status: done
module: logs
tags: [logs, k8s, ai, relay, agent]
updated: 2026-12-26
---

# K8s Pod Log & Stack Trace Analyzer AI (`/tools/logs`)

## Summary of Contract & Integration Changes
- **`ChatRoomDO` WebSocket Relay (`cloudflare/src/chat_room_do.rs`):**
  - Added Web → Agent relay message types: `k8s_list_pods`, `k8s_pod_events`, `k8s_logs_start`, `k8s_logs_stop` (returns `AGENT_OFFLINE` via `rpc_result` or `k8s_log_event` `log_error` when target PC Agent is offline).
  - Added Agent → Web event type `k8s_log_event` inside `should_forward_agent_event` (strictly blocks web spoofing, overwrites `profileId` from socket attachment).
  - Added zombie-stream cleanup in `on_socket_disconnected`: when the last `web` socket leaves `build-hub:{uid}`, broadcasts `{ "type": "web_clients_empty" }` to all connected agents so lingering pod log streams abort immediately.
- **Local Build Agent v2.1.0 (`public/tool-build-agent.mjs`, zero npm dependencies):**
  - Dedicated `k8sLogStreamHttpsAgent` / `k8sLogStreamHttpAgent` (`maxSockets: 8`, `keepAliveMsecs: 30000`) isolated from Build Tool's `k8sHttpsAgent` so long-lived log tailing cannot starve `k8s_collect` / `k8s_set_image`.
  - Added DNS-1123 validator (`isValidK8sDnsName`), `clampTailLines` (`1..5000`), `normalizePodSummary` (`CrashLoopBackOff`, `OOMKilled`, `ImagePullBackOff`, `ownerWorkload` stripping ReplicaSet hash), and `normalizePodEvent`.
  - Added HTTP routes (`POST /api/k8s/pods`, `POST /api/k8s/pod-events`, `POST /api/k8s/pod-logs` NDJSON stream, `POST /api/k8s/pod-logs/:streamId/stop`) and WS handlers (`k8s_list_pods`, `k8s_pod_events`, `k8s_logs_start`, `k8s_logs_stop`, `web_clients_empty`) with `MAX_CONCURRENT_LOG_STREAMS = 4`, `LOG_STREAM_TIMEOUT_MS = 30m`, `StringDecoder('utf8')`, `80ms / 16KB` batching, and temp kubeconfig cleanup.
- **Frontend Tool & Ecosystem Integration (`src/tools/logs/*`, `src/app/*`, `src/tools/build/*`):**
  - Added lazy-loaded `/tools/logs` guarded by `ai || buildTool` (zero D1 migration). Paste/Drop (`.log`/`.txt`/`.out` up to 10 MB) + demo Spring Boot/Oracle log; Live K8s Pod Explorer/Tail/Events gated by `buildTool`; AI Diagnosis/Follow-up Q&A gated by `ai`.
  - Pure testable engine (`types.ts`, `logParser.ts`, `logRedactor.ts`, `logPromptBuilder.ts`): multi-line Java/Spring/Oracle stack trace grouping, deepest `Caused by:` extraction, `ORA-xxxxx` & HTTP `4xx/5xx` badges, app vs framework frame separation, noise filter (`/actuator/health`, `/metrics`, `kube-probe`, `DEBUG`), error clustering, safe regex search, mandatory secret redaction (PEM key, JWT, Bearer/Basic, Oracle JDBC, DB URL, Cookie, `tnm_...`, secret KV), `<= 14,000`-char prompt budget, HTML-escaped Notes export (`createNote`), Chat alert sharing (`sendMessage`), and Jira Markdown copy.
  - Deep-link **Log Pod** buttons added to `BuildTargetCard.tsx` and `K8sCheckPanel.tsx` navigating to `/tools/logs?configId=...&envId=...&ns=...&workload=...`.
  - `buildHubSocket.ts` extended with `RelayedK8sLogEvent` / `onK8sLogEvent`.

## Verification Evidence
- Rust Worker: `cargo test --lib` → **69 passed, 0 failed** (including updated `test_should_forward_agent_event_blocks_web_spoofing`); `cargo check --target wasm32-unknown-unknown` → **exit 0**.
- Node suite: `node --test scripts/log-analyzer.test.mjs scripts/build-tool-v2-agent.test.mjs scripts/build-tool-v2-sync.test.mjs scripts/k8s-version-check.test.mjs` → **44 passed, 0 failed**.
- Frontend build: `npm.cmd run build` → **exit 0** (`4.32s`, `LogAnalyzerPage` chunk `78.35 kB`, gzip `25.28 kB`).
- Local only (not deployed to Cloudflare Worker/Pages yet).
