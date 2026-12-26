---
date: 2026-12-26
module: build
type: contract-update
tags: [build, mobile, remote, relay, apk]
---

# Build Tool: Mobile Remote Auto-Pair, 2-Way Profile Sync, `list_runs` & APK v2.3.0

## Contract / Flow Changes
1. **`build-hub:{uid}` Durable Object Relay (`cloudflare/src/chat_room_do.rs`):**
   - Added `list_runs` to the Web → Target Agent message allowlist (requires `sender_kind == "web"`, returns `AGENT_OFFLINE` `rpc_result` if target agent is offline).
2. **Local Build Agent v2.1.0 (`public/tool-build-agent.mjs`):**
   - Extended `createRunBufferStore` with `start(runId, meta)` and `list()` (max 20 runs, 10-min TTL after completion, 500 lines/run) and wired metadata/output recording into both local HTTP `executeRun` and WS `executeRelayRun`.
   - Added `list_runs` RPC handler and enriched `run_attach` payload with `title`, `cwd`, `shell`, `status`, `active`, `startedAt`, and `durationMs`.
3. **2-Way Cloud Profile Sync & Auto Cloud-Pair (`src/tools/build/buildSyncEngine.ts`, `BuildToolPage.tsx`):**
   - Hydrates D1 `build_profiles` into client state on bootstrap while strictly preserving local-only `token`, `envVars`, and `k8sConfigs[].fileContent`/`token` (never uploaded to D1).
   - Debounces `patchCloudProfile` / `createCloudProfile` / `deleteCloudProfile` on profile mutations.
   - Auto-pairs PC Local Agent `>= 2.0.0` with a unique `prof_*` (or matching `hostname + platform`) profile on login so turning on PC makes it immediately Online on mobile.
4. **Mobile UX & APK v2.3.0 (`OnlinePcPickerModal.tsx`, `BuildToolPage.tsx`, `DownloadAppPage.tsx`, `src-tauri/tauri.conf.json`):**
   - Remote `handleRunQuickCommand`, mobile top bar PC Status Pill + refresh button, Online + Offline PCs list (`lastSeenAt`), mobile floating live bar + bottom-sheet Terminal overlay, touch targets `>= 36px`, `cloudError` & Agent upgrade banners.
   - Bumped Tauri Android APK to `v2.3.0` with non-blocking GitHub Releases latest version check in `DownloadAppPage.tsx`.
