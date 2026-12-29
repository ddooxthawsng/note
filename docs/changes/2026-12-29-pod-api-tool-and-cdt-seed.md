---
date: 2026-12-29
module: pod-api
tags: [pod-api, k8s, sit, uat, secrets, deploy]
---

# Change Shard: Live K8s SIT/UAT Split, Secret Auto-Sealing, BusyBox `wget` Fix & Production Rollout

## What Changed
1. **BusyBox `wget` fallback hardening (`public/tool-build-agent.mjs`):**
   - Empty-body `POST` requests emit `--post-data=` so BusyBox `wget` does not downgrade them to `GET`.
   - `normalizeWgetOutputToHttp` parses `wget: server returned error: HTTP/1.1 <status>` so HTTP 4xx/5xx codes surface accurately.
2. **At-rest auto-sealing (`cloudflare/src/build/mod.rs`):**
   - `get_bootstrap` encrypts any non-empty, non-`v1:` secrets in `build_shared_env` (`is_secret = 1`) and `build_api_token_presets` (`secret_enc`) via `encrypt_secret` (up to 64 statements per batch) without exposing `JWT_SECRET` outside Workers.
3. **SIT/UAT UI separation (`src/tools/build/components/BuildShellTab.tsx`, `src/tools/build/components/ApiTokenPresetBar.tsx`):**
   - Added `SIT` / `UAT` / `Tất cả` switcher pills inside `Pod API` (`mode="api-only"`), filtering commands & group chips per environment and prioritizing matching `[SIT]`/`[UAT]` token presets.
4. **Live K8s SIT/UAT seed (`scripts/seed-cdt-pod-apis.mjs`):**
   - Replaced un-split seed with live `--from-k8s` loader reading SIT & UAT clusters in memory (zero secrets in git/logs).
   - Seeded directly to Remote D1 `tool-note-db`: **70** `build_shared_env` (42 URLs + 28 secrets), **44** `build_api_token_presets` (22 SIT + 22 UAT), **270** `build_shell_commands` (135 SIT + 135 UAT across 13 groups), matching real `CONTEXT_PATH` (`/qldtxdcb` vs `/qldtxdcb-be`, `/qldthd-be` vs `/qldthd`) and curl-capable workloads (`Deployment/iam-be`, `Deployment/qlts-service`).
   - Cleaned up legacy un-split seed IDs (`cdt_api_*`, `preset_cdt_*`, old env keys).
5. **Phase 3 — 3-Column Scrollable Widescreen Workspace & Anti-Hairpin Pod Targets:**
   - Fixed desktop scroll inside `AppLayout`'s `lg:overflow-hidden` `<main>` (`PodApiToolPage.tsx`, `BuildToolPage.tsx`, `BuildShellTab.tsx`, `JsonResponseViewer.tsx`).
   - Merged duplicate top headers into 1 compact line (`hideExecutionBar`), collapsed `PodApiTargetBar` & `ApiTokenPresetBar` to 1 line by default, replaced multi-row group chips with `CustomSelect`, hid irrelevant PC `CWD` in Pod mode, collapsed 70 `{{BIẾN}}` chips behind an env-filtered accordion, and moved Run/Save buttons sticky to the top of the Request card alongside a full-height live `Kết quả` / JSON Viewer column (with Wide/Stack toggles + History tab).
   - Updated `scripts/seed-cdt-pod-apis.mjs` so `IAM` commands execute from `Deployment/qlts-service` and `QLTS` commands execute from `Deployment/qldthd-service` (avoiding K8s self-ClusterIP hairpin timeout), enforced via `scripts/pod-api-token-json.test.mjs`, and re-seeded Remote D1 `tool-note-db`.
6. **Phase 4 — SWR Cache Sync, Loopback Hairpin Auto-Bypass & Safe `wget` Support:**
   - Fixed `BuildShellTab.tsx` SWR cache race (`loadedCmdSnapshotRef`) so fresh `/api/build/bootstrap` payloads replace stale IndexedDB `podTarget` metadata when the draft is unmodified.
   - Added `rewriteSelfServicePodHttpSpec` (`src/tools/build/podHttpValidator.ts`) to rewrite self-Service HTTP URLs to `http://127.0.0.1:<port>` (preserving `Host`), with automatic fallback on `exitCode === 7 / Connection refused`.
   - Added safe `wget` compilation (`compileWgetTokensToPodHttpSpec`), `curlParser.ts` `wget` support, `preferTool?: 'auto' | 'curl' | 'wget'` toggle in `PodApiTargetBar.tsx`, and `--noproxy` + bidirectional `curl ↔ wget` fallback in `public/tool-build-agent.mjs`.
7. **Phase 5 — Bidirectional API ↔ Token Linking & Resizable Multi-Line Left Sidebar:**
   - Added `src/tools/build/podApiTokenLinks.ts` for token endpoint detection, compact labels, short endpoint paths, matching token provider lookup, and smart preset suggestions.
   - Enhanced `ApiTokenPresetBar.tsx` with jump/return breadcrumb (`↗ API Token gốc` ↔ `← Quay lại API đó`), inline `🔗 N API ▾` sibling list, Token Provider overview on `/oauth2/token`, smart 1-click suggestions, and auto-persisting token links (`patchShellCommand`).
   - Upgraded `BuildShellTab.tsx` left API library to `380px` default (drag-resize `320..620px` + `⇔` toggle `380↔490px`, persisted in `localStorage`), Token `CustomSelect` filter, 2-line readable cards with endpoint path + clickable `🔑` badges + hover actions, and rebalanced Col 3 width (`37%/40%`, wide `50%/52%`).

## Verification
- `cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet` passed (`0`).
- `node --test scripts/ui-core-convention.test.mjs` passed (`8/8`).
- `node --test scripts/pod-api-token-json.test.mjs` passed (`12/12`).
- `npm.cmd run build` passed (`0`, `6.00s`).
- Remote D1 re-seeded (`5/5` batches): `env_total=70 (env_secrets=28)`, `preset_total=44 (22 sit / 22 uat)`, `SIT=135`, `UAT=135`.
