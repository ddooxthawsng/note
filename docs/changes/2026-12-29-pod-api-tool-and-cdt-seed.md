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
8. **Phase 6 — `QLKSGTC → QLDTXDCB` Token Presets, `/qldtxdcb-be` SIT Fix, `periodType=INITIAL` & `initContainer` Filter:**
   - Added `preset_sit_ksgtc_dtxdcb` (`APP_012 → GSGDCK`), `preset_uat_ksgtc_dtxdcb` (`app_012 → GDTCK`), `IAM_BASIC_KSG_SIT`/`UAT`, and `iam_token_ksg_dtxdcb` commands in `scripts/seed-cdt-pod-apis.mjs` (zero secrets committed; live K8s secrets read in-memory via `--from-k8s`), plus `readDeploymentEnvMapSafe` so SIT `CONTEXT_PATH=/qldtxdcb-be` on `Deployment/qldtxdcb-service` is picked up.
   - Relinked all 5 `[QLDTXDCB] External:*` commands (`dtxdcb_ext_*`) from `dtxdcb_self` to `ksgtc_dtxdcb` and fixed `dtxdcb_ext_repair_periods` query to `periodType=INITIAL`.
   - Updated `podApiTokenLinks.ts` (`ksgtc_dtxdcb` suggestion for `/external/*`), excluded `initContainers` from `PodApiTargetBar.tsx`, and surfaced Preset Name/Scope above the fold when creating in `ApiTokenPresetBar.tsx`.

9. **Phase 7 — Separate `Gọi API Pod` & `Cấu hình Authen` Tabs + JWT Claims Inspector:**
   - Added `src/tools/pod-api/jwtPreview.ts` (`decodeJwtPayloadSafe`, `maskTokenMiddle`) for safe client-side Base64URL/UTF-8 JWT inspection and token masking.
   - Added `onOpenAuthConfigTab` / `externalSelectCommandId` hooks in `ApiTokenPresetBar.tsx` and `BuildShellTab.tsx` so the `Gọi API Pod` tab keeps Auth as a compact 1-line picker (never expanding inline Secret/Endpoint forms) with `[⚙ Cấu hình Authen →]` and `[+ Tạo Authen]` jumps.
   - Created `src/tools/pod-api/PodAuthConfigTab.tsx` (3-column full-height workspace: Preset List | Explicit 4-step Editor + masked cURL preview + Linked APIs attach/detach | Live Pod/PC Token Test + JWT Claims Inspector + `JsonResponseViewer`).
   - Wired top-level 2-tab switcher (`Gọi API Pod` | `Cấu hình Authen`) in `src/tools/pod-api/PodApiToolPage.tsx` synced via `?tab=auth`.
10. **Phase 8 — `Copy cURL` & `Copy wget` External Export (Full Params, Credentials & Tokens):**
    - Added `posixShellQuote`, `formatPodHttpSpecAsCurl`, `formatPodHttpSpecAsWget` (BusyBox `wget -qO-` compatible), and `buildResolvedExternalHttpCommands` in `src/tools/build/podHttpValidator.ts`.
    - Created async-safe `src/tools/pod-api/clipboardCopy.ts`.
    - Added **`Copy cURL`** and **`Copy wget`** buttons (plus preview `cURL | wget` and `Ẩn Secret / Hiện đủ value` toggles) to `BuildShellTab.tsx` (auto-reuses cached or fetches live Bearer Token before copying unmasked command) and `PodAuthConfigTab.tsx` (copies full unmasked Token curl/wget command while masking preview on screen by default).
11. **Phase 9 — Default Key-Value Parameter Editor (`Gọi API Pod` & `Cấu hình Authen`):**
    - Upgraded `src/tools/build/curlParser.ts` (`parseCurlToStructured` & `buildCurlFromStructured`) for `-u` Basic Auth, multiple `-d`, `--data-urlencode`, `-G`, `-A`/`-e`/`-b`, and `wget` commands.
    - Created pure `src/tools/build/httpParamsCodec.ts` for lossless Query Params, Form Urlencoded KV, and typed JSON KV serialization while preserving `{{VAR}}` tokens.
    - Built `src/tools/build/components/StructuredHttpParamsEditor.tsx` (default `Key-Value` mode in `Pod API`, sticky across API switches) and upgraded `PodAuthConfigTab.tsx` Step 2 Body Params to `Key-Value | Raw`.
12. **Phase 10 — Source-Based (`src`) Explorer Tree Sidebar:**
    - Created pure `src/tools/pod-api/podApiSourceTree.ts` separating all APIs across the 8 CDT repos (`qldmtc`, `qldmtc-fe`, `qldtxdcb`, `qldtxdcb-fe`, `qlksgtc`, `qlksgtc-fe`, `qlnvkhsk`, `qlnvkhsk-fe`) and partner/platform services (`iam-be`, `fis`, `qlvb-be`, `qldthd`, `qlcb`, `qlts`, `dmdc-khv`, `platform`), plus caller-grouped mode and Auth Preset source tree.
    - Created `src/tools/build/components/PodApiSourceTreeView.tsx` and wired **`Theo Source (src)` | `Theo App gọi`** + Expand/Collapse All into `BuildShellTab.tsx` (`mode="api-only"`) and collapsible `src` folders into `PodAuthConfigTab.tsx`.
13. **Phase 11 — Unified `SIT / UAT` Global Environment Switcher & Dedicated `Quản lý Env` Tab:**
    - Created pure `src/tools/pod-api/podEnvVariables.ts` (SIT/UAT pairing, source classification, active-env `{{BASE_KEY}}` alias expansion, twin lookup, reference counting).
    - Replaced the cramped Env modal with full-height `src/tools/pod-api/PodEnvManagerTab.tsx` (`?tab=env`: `Môi trường SIT`, `Môi trường UAT`, `So sánh SIT ↔ UAT`, `Biến Cá nhân`, K8s status strip, left `src` filter, inline row editing, create both SIT & UAT, Secret reveal/copy, `🔗 N API` jump links).
    - Moved `SIT | UAT | Tất cả` into one global switcher in `PodApiToolPage.tsx` header, auto-switching open API/Preset twins across SIT ↔ UAT and removing duplicate sidebar env bars.

## Verification
- `cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet` passed (exit `0`).
- `node --test scripts/ui-core-convention.test.mjs` passed (`8/8`).
- `node --test scripts/*.test.mjs` passed (`210/210`, incl. `podEnvVariables` tests).
- `npm.cmd run build` passed (exit `0`).
- Live production deploy passed:
  - D1 `0015_user_preferences_and_perf_indexes.sql` applied cleanly (`15.92ms`).
  - Worker `tool-note-api` deployed (`e434a716-a130-42ce-8f15-434d063336fb`).
  - Pages `thangdo-note` deployed (`https://91d23922.thangdo-note.pages.dev`).
  - Health check `GET https://tool-note-api.thangdo-note.workers.dev/api/health` returned OK (`service=tool-note-api`).
