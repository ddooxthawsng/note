---
status: done
module: build
tags: [build, k8s, pod-api, auth-token, json-viewer]
updated: 2026-12-29
---

# K8s Pod API Execution, App Token Presets & JSON Response Viewer

> [!success] Completed (Local Build & Test Verified — Not Deployed Remotely)
> See change shard: [[2026-12-29-build-pod-api-token-json-viewer]].

## Checklist
- [x] **Step 1:** Create plan doc (`docs/plans/2026-12-29-pod-api-token-json-viewer.md`).
- [x] **Step 2:** D1 migration `0014_build_pod_api_and_token_presets.sql` + Rust Worker (`build/helpers.rs`, `build/mod.rs`, `chat_room_do.rs`) + Rust tests.
- [x] **Step 3:** Shared HTTP-Only Pod Validator (`src/tools/build/podHttpValidator.ts`) + Local Build Agent `v2.4.0` (`public/tool-build-agent.mjs`).
- [x] **Step 4:** Frontend API client & WS handlers (`buildApiClient.ts`, `buildHubSocket.ts`, `podHttpClient.ts`) + `JsonResponseViewer.tsx`, `PodApiTargetBar.tsx`, `ApiTokenPresetBar.tsx`.
- [x] **Step 5:** Integrate Pod target, Auto Get Token 2-step flow, and JSON Viewer into `BuildShellTab.tsx` & `BuildToolPage.tsx`.
- [x] **Step 6:** Write `scripts/pod-api-token-json.test.mjs`, update `AGENT_VERSION` assertions, verify Rust WASM/Node tests/`npm.cmd run build`/`deploy-production.mjs --dry-run`, sync `docs/wiki/*` & `docs/changes/*`.

## Notes
- `cargo test --lib` could not link locally (no `dlltool.exe` or MSVC `link.exe` installed); `cargo check --target wasm32-unknown-unknown` passed with exit 0.
- Pending user confirmation before any live D1 migration `0014` or Worker/Pages deploy.
