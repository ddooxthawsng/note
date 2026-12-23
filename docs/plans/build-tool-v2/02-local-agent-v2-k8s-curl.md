---
status: done
module: build
tags: [plan, slice, agent, k8s, websocket, curl]
updated: 2026-12-23
---

# Slice 2: Local Build Agent v2.0 (0-Dep WS Relay, Idempotent K8s, Ring Buffer & Turbo Cache)

> Part of [[00-master]]. Spec: [2026-12-23-build-tool-v2-design.md](file:///c:/Users/NEO/Desktop/Work/note/docs/plans/2026-12-23-build-tool-v2-design.md).

## Tasks

### Task 2.1: Pure Helpers & Testable Exports in `public/tool-build-agent.mjs`
**Files:**
- Modify: `public/tool-build-agent.mjs`
- Test: `scripts/build-tool-v2-agent.test.mjs`

**Interfaces:**
- Produces (named exports guarded by `isMainModule` check so CLI run behavior is unchanged):
  - `AGENT_VERSION = '2.0.0'`
  - `encodeWsClientFrame(opcode, payloadBuffer, maskKey)` / `parseWsFrames(buffer)` (RFC 6455, supports text, ping, pong, close, fragmented frames)
  - `maskSecretValuesInCommand(command, maskedValues)`
  - `normalizeMultilineCommand(command)` (handles Bash `\` and Windows `^` continuations)
  - `parseCurlHttpResponse(rawOutput, durationMs)` -> `{ statusCode, statusText, headers, body, sizeBytes, durationMs, isJson }`
  - `createKubeconfigParseCache(maxEntries = 16)` -> `{ get(content, context), size() }` (keyed by `sha256(content + '\0' + context)`)
  - `classifyK8sSyncOutcome(currentImage, targetImage)` -> `{ action: 'patch' | 'already-synced' | 'cluster-ahead' | 'repo-mismatch', currentTag, targetTag }`
  - `createOutputBatcher({ flushMs: 50, maxBytes: 16384, onFlush })`

- [ ] **Step 1: Write failing tests in `scripts/build-tool-v2-agent.test.mjs` (`TC-CONC-03`, `TC-CONC-05`, `TC-SEC-09..10`, `TC-LEAK-06`, `TC-PERF-03`, `TC-PERF-05`)**
  - Test RFC 6455 masked client frame roundtrip and fragmented text reassembly.
  - Test `classifyK8sSyncOutcome`: equal tag → `'already-synced'`, cluster `1.0.6` vs target `1.0.5` → `'cluster-ahead'`, cluster `1.0.4` vs target `1.0.5` → `'patch'`, different repo → `'repo-mismatch'`.
  - Test `createKubeconfigParseCache`: second lookup with identical content hits cache (`hits === 1`), 17th unique entry evicts oldest (`size() === 16`).
  - Test `maskSecretValuesInCommand`, `normalizeMultilineCommand` (`\` and `^`), `parseCurlHttpResponse` (HTTP/1.1 & HTTP/2 `200`, JSON detection, header splitting).
  - Test `createOutputBatcher`: spamming 50,000 lines flushes chunks `<= 16384` bytes without losing text.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test scripts/build-tool-v2-agent.test.mjs`
  - Expected: FAIL (exports undefined).
- [ ] **Step 3: Implement pure helpers & `isMainModule` guard in `public/tool-build-agent.mjs`**
  - Keep **0 npm dependencies** (only `node:*` built-ins).
  - Bump `AGENT_VERSION = '2.0.0'`.
  - Add `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost` to `isAllowedOrigin`.
- [ ] **Step 4: Run test to verify GREEN**
  - Run: `node --test scripts/build-tool-v2-agent.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add public/tool-build-agent.mjs scripts/build-tool-v2-agent.test.mjs`
  - `git commit -m "feat(build-agent): add v2 pure WS, K8s sync, LRU cache, batcher, and curl helpers"`

---

### Task 2.2: Idempotent K8s `set-image`, Keep-Alive Agent & Cloud Kubeconfig Direct-Pull
**Files:**
- Modify: `public/tool-build-agent.mjs`
- Test: `scripts/build-tool-v2-agent.test.mjs`

**Interfaces:**
- Consumes: Task 2.1 `classifyK8sSyncOutcome`, `createKubeconfigParseCache`
- Produces:
  - Shared `k8sHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 30000 })`
  - `activeTempFiles = new Set()` + `cleanupAllTempFiles()`
  - `fetchCloudK8sMaterial(cloudCfg, configId, envId)` -> calls `GET <apiBaseUrl>/api/build/agent/k8s-material/:configId/:envId` with `Authorization: Bearer <machineToken>`
  - `updateWorkloadImageDirectApi(...)` returns `{ ok: true, alreadySynced: boolean, syncState: 'updated' | 'already-synced' | 'cluster-ahead', workload, namespace, container, image, transport }`

- [ ] **Step 1: Write failing tests in `scripts/build-tool-v2-agent.test.mjs` (`TC-CONC-03`, `TC-CONC-04`, `TC-CONC-05`, `TC-SEC-10`)**
  - Spin up a mock Node `http.createServer` acting as K8s API:
    - Exact match `1.0.5 == 1.0.5`: asserts `PATCH` count is `0`, response has `alreadySynced: true, syncState: 'already-synced'`.
    - Cluster ahead `1.0.6 > 1.0.5`: asserts `PATCH` count is `0`, response has `syncState: 'cluster-ahead'`.
    - Race `409 Conflict` on first PATCH followed by re-GET returning `1.0.5`: asserts returns `{ ok: true, alreadySynced: true, syncState: 'already-synced' }`.
    - Repo mismatch or wildcard `*` container: asserts rejected cleanly.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test scripts/build-tool-v2-agent.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement keep-alive agent, LRU parse cache wiring, idempotent `set-image`, cloud direct-pull & `activeTempFiles` cleanup in `public/tool-build-agent.mjs`**
  - Update `withTempKubeconfig` to register/unregister in `activeTempFiles` with mode `0o600`.
  - Support `cloudK8sRef: { configId, envId }` in both `/api/k8s/collect` and `/api/k8s/set-image` (and WS handlers).
- [ ] **Step 4: Run test to verify GREEN**
  - Run: `node --test scripts/build-tool-v2-agent.test.mjs scripts/k8s-version-check.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add public/tool-build-agent.mjs scripts/build-tool-v2-agent.test.mjs`
  - `git commit -m "feat(build-agent): add idempotent K8s set-image, keep-alive agent, and cloud kubeconfig pull"`

---

### Task 2.3: 1-Click Cloud Pair, Outbound RFC 6455 Relay, Ring Buffer & Graceful Shutdown
**Files:**
- Modify: `public/tool-build-agent.mjs`
- Test: `scripts/build-tool-v2-agent.test.mjs`

**Interfaces:**
- Produces:
  - Loopback endpoints: `POST /api/cloud-pair` (`{ apiBaseUrl, machineToken, profileId, profileName }`), `POST /api/cloud-unpair`, extended `GET /api/health` (`cloudConnected`, `cloudProfileId`, `cloudProfileName`, `cloudError`).
  - `createNodeWsClient(wsUrl, headers, handlers)` using `node:tls`/`node:http` + `node:crypto` (works identically on Node 18/20/22+ with `Authorization: Bearer tnm_...` header).
  - Constants: `MAX_AGENT_CONCURRENT_RUNS = 12`, `BUILD_RUN_TIMEOUT_MS = 30 * 60 * 1000`, `EXEC_RUN_TIMEOUT_MS = 2 * 60 * 1000`, `RING_BUFFER_MAX_LINES = 500`, `RING_BUFFER_TTL_MS = 10 * 60 * 1000`, `RING_BUFFER_MAX_RUNS = 20`.
  - `computeReconnectDelayMs(attempt, randFn)` -> `min(30000, 2000 * 2^attempt) * (1 ± 0.2)`.
  - `recentRunBuffers` + `run_attach` replay handler (replays buffered lines + `pendingCompletion` if `run_end` fired while client offline).
  - Graceful shutdown hook on `SIGINT`, `SIGTERM`, `exit`: closes HTTP server, closes `cloudWs` (`1000`), kills all `activeRuns` process trees, calls `cleanupAllTempFiles()`.

- [ ] **Step 1: Write failing tests in `scripts/build-tool-v2-agent.test.mjs` (`TC-CANCEL-01`, `TC-CANCEL-08`, `TC-LEAK-04..05`, `TC-LEAK-08`)**
  - Test `createNodeWsClient` sends `Authorization: Bearer tnm_...` header against mock WS upgrade server, exchanges text/ping/pong frames, and destroys socket when pong misses timeout.
  - Test `computeReconnectDelayMs` stays within `[1600, 36000]` jitter bounds and stops retry on `401`/`403`/`4001`.
  - Test ring buffer keeps at most 500 lines, expires after 10 min, and replays full `pendingCompletion` on `run_attach`.
  - Test `MAX_AGENT_CONCURRENT_RUNS = 12` rejects the 13th run cleanly and `cleanupAllTempFiles()` removes registered temp files.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test scripts/build-tool-v2-agent.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement `POST /api/cloud-pair`, `/api/cloud-unpair`, `createNodeWsClient`, relay command router (`build_run`, `build_exec`, `build_stop`, `check_paths`, `k8s_collect`, `k8s_set_image`, `run_attach`), output batcher, ring buffer, timeouts & shutdown hooks in `public/tool-build-agent.mjs`**
  - Validate `apiBaseUrl` is `https://` (or `http://127.0.0.1` / `http://localhost`) and `machineToken.startsWith('tnm_')`.
  - Persist cloud config to `~/.tool-note-build-agent.json` with mode `0o600`.
- [ ] **Step 4: Run test to verify GREEN**
  - Run: `node --test scripts/build-tool-v2-agent.test.mjs scripts/k8s-version-check.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add public/tool-build-agent.mjs scripts/build-tool-v2-agent.test.mjs`
  - `git commit -m "feat(build-agent): add cloud WS relay, ring-buffer attach, timeouts, and graceful shutdown"`
