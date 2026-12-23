---
status: done
module: build
tags: [plan, epic, build, cloudflare, android, k8s, shell]
updated: 2026-12-23
---

# Build Tool v2 Implementation Plan (Master)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nâng cấp Build Tool thành hệ thống multi-account đồng bộ D1 + Durable Object WebSocket relay (`build-hub:{uid}` & `build-template:{noteId}`), bố cục responsive Dọc/Ngang + Card Gọn/Đầy đủ, tự đẩy K8s idempotent, xử lý triệt để đồng bộ 2 máy & huỷ/hoàn tác version, tối ưu tốc độ 1000x, kho Shell/API `curl` (Cá nhân & Dùng chung), và đóng gói lại Android APK Tauri v2 (`v2.2.0`).

**Architecture:** Tái sử dụng `ChatRoomDO` (WebSocket Hibernation) của Cloudflare Worker Rust hiện có kết hợp 1 migration D1 (`0012_build_tool_accounts_env_shell.sql`), nâng cấp `public/tool-build-agent.mjs` lên v2.0 (0 npm dependency, outbound RFC 6455 WS client + K8s keep-alive + ring buffer), và xây dựng tầng frontend tách rõ `buildSyncEngine.ts` (logic thuần), `buildApiClient.ts` (SWR + ETag/304), `buildHubSocket.ts` (ref-counted singleton WS) cùng các component UI code-split.

**Tech Stack:** Rust (`worker 0.9.0`, `aes-gcm 0.10`, D1 SQLite, Durable Objects WebSocket Hibernation), Node.js 18+ (0-dep `.mjs` agent), React 18 + TypeScript + Tailwind + Vite, Tauri v2 Android APK (`aarch64`).

**Spec:** [2026-12-23-build-tool-v2-design.md](file:///c:/Users/NEO/Desktop/Work/note/docs/plans/2026-12-23-build-tool-v2-design.md)

> [!IMPORTANT] Resume Here
> - **Current phase:** Completed & verified on branch `feat/build-tool-v2` (all 4 slices done; 6 Critical + 12 Important review findings fixed).
> - **Decision Gates:**
>   - `BUILD_K8S_ENC_KEY` optional Worker secret (falls back to `JWT_SECRET` for zero-dep Encrypt-then-MAC `HMAC-SHA256-CTR` + `HMAC-SHA256` key derivation).
>   - D1 migration `0012_build_tool_accounts_env_shell.sql` applied remotely to `tool-note-db`.

## Global Constraints
- `build_k8s_configs` uploaded file / bearer token limit: `512 KB` (`MAX_K8S_FILE_CONTENT_CHARS = 512 * 1024`).
- `build_shell_commands.command` limit: `16 KB`.
- `build_shell_commands.history_json`: max `10` entries FIFO, masked output snippet `<= 4 KB` per entry.
- Agent WS output chunk batching: `50ms` or `16 KB` max per frame (well below Cloudflare DO 1 MB limit).
- Durable Object `build-hub:{uid}` limits: deduplicate `1` agent socket per `profileId`; `MAX_WEB_SOCKETS_PER_USER = 20` (evict oldest).
- Durable Object `build-template:{noteId}` `activeBuilds` TTL: `30 minutes` hard expiry.
- Agent limits: `0` npm dependencies (`public/tool-build-agent.mjs` single file, Node 18+), `MAX_AGENT_CONCURRENT_RUNS = 12`, run timeout `30m` (`build_run`) / `2m` (`build_exec`), exit code `124` on timeout, ring buffer `500` lines / `10 min` TTL (max `20` runs).
- Agent WS heartbeat: `25s` ping / `10s` pong timeout, jittered exponential backoff `2s..30s ± 20%`, stop reconnect on HTTP `401`/`403` or close code `4001`.
- Frontend `buildHubSocket.ts`: `250ms` disconnect grace timer, `35s` RPC timeout, pause on `document.hidden`, teardown on `AUTH_EXPIRED_EVENT`.
- Worker `build_shared_env` thread-local cache TTL: `15s`, immediate invalidation on `PUT`/`DELETE`.
- Kubeconfig parse cache (Agent): LRU max `16` entries keyed by `SHA-256`; HTTP keep-alive `maxSockets: 6`, `keepAliveMsecs: 30000`.
- D1 nullable columns in Rust structs MUST use `Option<T>` + `#[serde(default)]`.
- Windows PowerShell 5.1: use `npm.cmd`, `npx.cmd`, `wrangler.cmd`, and `;` (never `&&`).
- Follow `docs/wiki/conventions.md` minimalist layering (no single-impl interfaces or speculative abstractions).

## Review Focus
1. **Millisecond concurrency race (2 machines on K8s PATCH + different services on same template):** RFC 6902 `test` op fails with HTTP `409`/`422` → Agent re-GETs once and returns `already-synced` / `cluster-ahead`; template bump `409 NOTE_CONFLICT` retries fresh read and merges only its own `varKey`. Pinned in **Task 2.2** (`TC-CONC-04`), **Task 2.4**, and **Task 3.1** (`TC-CONC-07`).
2. **Android backgrounding / network drop mid-build:** PC Agent keeps running, buffers last `500` lines / `10 min`, and replays on `run_attach` when Android reconnects without losing `run_end`. Pinned in **Task 2.3** (`TC-CANCEL-08`) and **Task 3.2**.
3. **Build succeeded then cancelled / reverted or left un-deployed (`pending-deploy`):** Cancel/revert sets `forceRevert: true`, logs `build-cancel-revert`, clears `recentBuild`, broadcasts `reason: 'revert'`; clicking Build again triggers 3-option Pre-build Guard. Pinned in **Task 3.1** (`TC-CANCEL-04..07`) and **Task 3.3**.
4. **Security boundaries (non-admin `is_secret` downgrade, cross-config K8s material pull, query-string `machineToken`, `buildTool`-only users):** Reject `1 → 0` with `403`, enforce note read ACL on all 3 K8s endpoints, reject `?token=tnm_...` with `401`, allow `buildTool` access on `type = 'build'` notes only. Pinned in **Task 1.2** (`TC-SEC-02`) and **Task 1.4** (`TC-SEC-01`, `TC-SEC-03`, `TC-SEC-05`, `TC-SEC-08`).
5. **TCP blackhole & StrictMode socket leaks:** Ping `25s` / pong `10s` destroys dead Agent socket; `250ms` grace timer prevents StrictMode double-connect; `SIGTERM` kills child process trees and unlinks `0o600` temp kubeconfigs. Pinned in **Task 1.3** (`TC-LEAK-01..03`), **Task 2.3** (`TC-LEAK-04..05`), and **Task 3.2** (`TC-LEAK-07`).

## File Structure Map
- **Created:**
  - `cloudflare/migrations/0012_build_tool_accounts_env_shell.sql`
  - `cloudflare/src/build.rs`
  - `scripts/build-tool-v2-agent.test.mjs`
  - `scripts/build-tool-v2-sync.test.mjs`
  - `src/tools/build/buildSyncEngine.ts`
  - `src/tools/build/buildApiClient.ts`
  - `src/tools/build/buildHubSocket.ts`
  - `src/tools/build/curlParser.ts`
  - `src/tools/build/components/BuildTopControlStrip.tsx`
  - `src/tools/build/components/OnlinePcPickerModal.tsx`
  - `src/tools/build/components/BuildShellTab.tsx`
  - `docs/changes/2026-12-23-build-tool-v2-relay-k8s-shell-apk.md`
- **Modified:**
  - `cloudflare/Cargo.toml`
  - `cloudflare/src/crypto.rs`
  - `cloudflare/src/notes.rs`
  - `cloudflare/src/chat_room_do.rs`
  - `cloudflare/src/lib.rs`
  - `public/tool-build-agent.mjs`
  - `src/tools/build/buildProfiles.ts`
  - `src/tools/build/buildTemplateSchema.ts`
  - `src/tools/build/k8sVersionCheck.ts`
  - `src/tools/build/localBuildAgentClient.ts`
  - `src/tools/build/BuildToolPage.tsx`
  - `src/tools/build/components/BuildTargetCard.tsx`
  - `src/tools/build/components/K8sCheckPanel.tsx`
  - `src/tools/build/components/AnsiTerminalPanel.tsx`
  - `src/tools/build/components/BuildEnvTab.tsx`
  - `src/tools/build/components/LocalAgentTab.tsx`
  - `src-tauri/tauri.conf.json`
  - `src/app/pages/DownloadAppPage.tsx`
  - `docs/wiki/architecture.md`
  - `docs/wiki/runbook.md`
- **Retired (removed after migration in Task 3.3):**
  - `src/tools/build/components/BuildDeploySidebar.tsx` (replaced by `BuildTopControlStrip.tsx` + slide-over Drawers)

## Slices
| Slice | File | Focus | Status |
|---|---|---|---|
| 1 | [[01-backend-d1-crypto-relay]] | D1 migration `0012`, Encrypt-then-MAC crypto, `notes.rs` ACL, `ChatRoomDO` relay, `build.rs` APIs & WS | `done` |
| 2 | [[02-local-agent-v2-k8s-curl]] | `tool-build-agent.mjs` v2.0 (RFC 6455 WS, idempotent K8s, keep-alive, LRU cache, ring buffer, tests) | `done` |
| 3 | [[03-frontend-hub-layout-sync-cancel]] | `buildSyncEngine.ts`, `buildApiClient.ts`, `buildHubSocket.ts`, Layout/Cards/Drawers, Auto-K8s, Cancel/Revert | `done` |
| 4 | [[04-env-shell-api-apk-deploy]] | Env split tab, Shell/API `curl` tab, Android APK `v2.2.0`, full verification, docs sync & deploy | `done` |

## 43-Test-Case Traceability Matrix
| Group | IDs | Owning Slice / Test File |
|---|---|---|
| A — Concurrent Multi-User Build | `TC-CONC-01..02`, `07..09`, `12` | Slice 3 (`scripts/build-tool-v2-sync.test.mjs`) |
| A — Concurrent K8s & Relay | `TC-CONC-03..06` | Slice 2 (`scripts/build-tool-v2-agent.test.mjs`) + Slice 3 |
| A — Single Owner & Live Badge | `TC-CONC-10..11` | Slice 1 (`cloudflare/src/chat_room_do.rs`) + Slice 3 |
| B — Build Cancel / Revert / Pending | `TC-CANCEL-01`, `08` | Slice 2 (`scripts/build-tool-v2-agent.test.mjs`) + Slice 3 |
| B — Queue, Partial Combo, Revert, Guard | `TC-CANCEL-02..07` | Slice 3 (`scripts/build-tool-v2-sync.test.mjs`) |
| C — Security & RBAC | `TC-SEC-01..08` | Slice 1 (`cloudflare/src/build.rs`, `notes.rs`, `crypto.rs`) |
| C — Secret Masking & K8s Safety | `TC-SEC-09..10` | Slice 2 (`scripts/build-tool-v2-agent.test.mjs`) + Slice 4 (`curlParser`) |
| D — DO & Agent Leak Prevention | `TC-LEAK-01..03` | Slice 1 (`cloudflare/src/chat_room_do.rs`) |
| D — Agent Heartbeat / Shutdown / Batch / Cap | `TC-LEAK-04..06`, `08` | Slice 2 (`scripts/build-tool-v2-agent.test.mjs`) |
| D — Frontend Socket Lifecycle | `TC-LEAK-07` | Slice 3 (`scripts/build-tool-v2-sync.test.mjs`) |
| E — Performance (`304`, Cache, Fast-path, `curl`) | `TC-PERF-01..02` | Slice 1 (`cloudflare/src/build.rs`) |
| E — Agent LRU Cache | `TC-PERF-03` | Slice 2 (`scripts/build-tool-v2-agent.test.mjs`) |
| E — Auto-K8s Fast-path & `curl` Parser | `TC-PERF-04..05` | Slice 3 & Slice 4 (`scripts/build-tool-v2-sync.test.mjs`) |
