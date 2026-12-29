---
status: done
module: build
tags: [build, k8s, pod-api, auth-token, json-viewer, agent]
updated: 2026-12-29
---

# K8s Pod API Execution, App Token Presets & JSON Response Viewer

## Summary of Contract & Integration Changes
- **D1 Migration (`cloudflare/migrations/0014_build_pod_api_and_token_presets.sql`):**
  - Additive column `build_shell_commands.meta_json TEXT NOT NULL DEFAULT '{}'` storing `{ targetMode, podTarget, tokenMode, tokenPresetId }`.
  - New table `build_api_token_presets` (`id`, `scope` `'personal'|'shared'`, `user_id`, `owner_name`, `name`, `sender_app`, `receiver_app`, `secret_enc` AES-256-GCM/Encrypt-then-MAC `v1:...`, `config_json`, `created_at`, `updated_at`) + index `idx_build_token_presets_scope_user`.
- **Pure Rust Cloudflare Worker & DO Relay (`cloudflare/src/build/{helpers.rs,mod.rs}`, `cloudflare/src/chat_room_do.rs`):**
  - `GET /api/build/bootstrap` includes `tokenPresets` in the existing single D1 batch (appended at index 5) and `meta` on each `CloudShellCommand`.
  - Added Token Preset CRUD routes (`GET/POST /api/build/token-presets`, `PATCH/DELETE /api/build/token-presets/:id`) with `BuildTool` permission, `personal`/`shared` ACL checks, `Cache-Control: no-store`, encrypted `secret_enc`, and `token_presets_changed` broadcast via `build-hub`.
  - `POST /api/build/shell-commands/:id/record-run` also redacts decrypted `build_api_token_presets` secrets before saving `history_json`.
  - `ChatRoomDO` `build-hub` Web → Agent relay whitelists `k8s_pod_http` (auto-returns `rpc_result` `AGENT_OFFLINE` when target PC Agent is offline).
- **Local Build Agent v2.4.0 (`public/tool-build-agent.mjs`) & Frontend Validator (`src/tools/build/podHttpValidator.ts`):**
  - Added strict HTTP-only Pod execution (`POST /api/k8s/pod-http` and WS RPC `k8s_pod_http`): never invokes `sh -c`, enforces separate `argv` arrays, forces `--data-raw` (blocks `@file` reads), blocks shell operators/subshells/file flags/SSRF hosts (`169.254.169.254`, `kubernetes.default*`, `metadata.google.internal`)/CRLF headers, `<= 256 KB` body, `<= 30s` timeout, `<= 1 MB` output, max 4 concurrent requests.
  - Supports **Workload Auto-Discovery** (`pickBestRunningPod`: picks healthiest `Running` & `Ready` pod on each run), **Direct K8s Exec WebSocket (`v4.channel.k8s.io`)** (omitting TLS SNI for IP literals) with `spawn(kubectl, ['exec', ...])` fallback and safe `wget -q -S -O -` fallback when containers lack `curl`.
- **Frontend UX (`src/tools/build/`):**
  - `buildApiClient.ts` strips `secret: ''` from `tokenPresets` in IndexedDB SWR snapshots (`safeCacheSnapshot`); session bearer tokens live strictly in an in-memory `Map`.
  - New components: `JsonResponseViewer.tsx` (Tree View with collapse/expand, item counts, array pagination, nested JSON string unfolding, Copy Value/Path, Pretty syntax highlight, in-JSON search), `PodApiTargetBar.tsx`, `ApiTokenPresetBar.tsx`, and `podHttpClient.ts`, integrated into `BuildShellTab.tsx` & `BuildToolPage.tsx`.

## Verification Evidence
- Rust WASM check: `cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet` → **exit 0** (pre-existing unused-import warnings only).
- Rust unit tests: `cargo test --lib` could **not** link on this Windows host because neither `dlltool.exe` (GNU toolchain) nor `link.exe` (MSVC Build Tools) is installed on PATH. New unit tests were added in `cloudflare/src/build/mod.rs` and `cloudflare/src/chat_room_do.rs` for execution in CI/local host with a linker.
- Node tests: `node --test scripts/pod-api-token-json.test.mjs scripts/build-tool-v2-agent.test.mjs scripts/log-analyzer.test.mjs scripts/deploy-production.test.mjs scripts/build-tool-v2-sync.test.mjs` → **61 passed, 0 failed**.
- Added BOM test re-run: `node --test scripts/pod-api-token-json.test.mjs` → **7 passed, 0 failed**.
- Frontend production build: `npm.cmd run build` → **exit 0** (`4.11s`, `BuildShellTab` chunk `116.26 kB`, gzip `32.55 kB`).
- Deploy dry-run: `node scripts/deploy-production.mjs --dry-run` → **exit 0** (detected `0014_build_pod_api_and_token_presets.sql` and Agent `v2.4.0`). No live remote deploy performed.
