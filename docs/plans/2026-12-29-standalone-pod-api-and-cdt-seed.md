---
status: done
module: pod-api
tags: [pod-api, k8s, sit, uat, iam, d1-seed, deploy]
updated: 2026-12-29
---

# Standalone `Pod API` Tool (`/tools/pod-api`) — Live K8s SIT/UAT Split & Production Deploy

## Summary
- Separated API testing into standalone top-level tool **`Pod API`** (`/tools/pod-api`, `ToolId = 'podApi'`), added a **`SIT` / `UAT` / `Tất cả`** switcher in `BuildShellTab` (`mode="api-only"`), and sorted `ApiTokenPresetBar` presets by active environment (`[SIT]` / `[UAT]`).
- Hardened BusyBox `wget` fallback in `public/tool-build-agent.mjs` (v2.4.0): empty-body `POST` always passes `--post-data=`, and `normalizeWgetOutputToHttp` parses `wget: server returned error: HTTP/1.1 4xx/5xx` lines.
- Added automatic at-rest sealing in `cloudflare/src/build/mod.rs` (`get_bootstrap`): non-`v1:` secret values in `build_shared_env` and `build_api_token_presets` seeded directly into D1 are automatically encrypted to `v1:<nonce>:<ciphertext+HMAC>` on the first `/api/build/bootstrap` request.
- Upgraded `scripts/seed-cdt-pod-apis.mjs` (`--remote --from-k8s`) to read live **SIT (`117.5.149.26:6443`)** and **UAT (`117.5.149.133:6443`)** K8s Secrets/ConfigMaps in memory (zero secrets committed or logged) and seeded **270** integration APIs (**135 SIT + 135 UAT**), **44** IAM S2S token presets (**22 SIT + 22 UAT**), and **70** shared env entries (**42 URLs + 28 secrets**), bound to real curl-capable pods (`Deployment/iam-be`, `Deployment/qlts-service`) and exact `CONTEXT_PATH` / `VTIT_IAM_CLIENT_ID` differences per cluster.
- Deployed Worker (`tool-note-api`) + Pages (`thangdo-note`) via `node scripts/deploy-production.mjs --skip-verify --yes`.
- **Phase 3 (Scroll, 3-Column Density & Anti-Hairpin Update):**
  - Fixed desktop scroll inside `AppLayout`'s `lg:overflow-hidden` `<main>` (`PodApiToolPage.tsx` full-width `lg:h-full lg:min-h-0 lg:overflow-hidden`, `BuildToolPage.tsx` `min-h-0`).
  - Merged duplicate top headers into 1 compact line in `PodApiToolPage.tsx` (`hideExecutionBar` on `BuildShellTab`).
  - Collapsed `PodApiTargetBar` and `ApiTokenPresetBar` into 1-line summary bars (auto-expand only when unset/error/missing secret) and collapsed 70 `{{BIẾN}}` chips behind an env-filtered accordion.
  - Upgraded `BuildShellTab` (`mode="api-only"`) to a **3-column widescreen layout** (API Library with `CustomSelect` group filter | Request card with sticky top Run/Save buttons | Full-height live `Kết quả` / `JsonResponseViewer` pane with History tab, guided empty state, wide & stack/side toggles) and auto-selected the first API command.
  - Moved `IAM` commands to `Deployment/qlts-service` and `QLTS` commands to `Deployment/qldthd-service` in `scripts/seed-cdt-pod-apis.mjs` (eliminating self-ClusterIP hairpin timeouts) + added an anti-hairpin assertion to `scripts/pod-api-token-json.test.mjs`, then re-seeded Remote D1 `tool-note-db`.
- **Phase 4 (Stale SWR Sync, Loopback Hairpin Auto-Bypass & Full `wget` Support):**
  - Fixed `BuildShellTab.tsx` SWR cache race via `loadedCmdSnapshotRef` so fresh `/api/build/bootstrap` updates replace stale IndexedDB `podTarget` metadata when the editor is clean.
  - Added `rewriteSelfServicePodHttpSpec` (`podHttpValidator.ts`) to automatically rewrite self-Service HTTP URLs to `http://127.0.0.1:<port>` (preserving `Host`), with automatic fallback on `exitCode === 7 / Connection refused`.
  - Added safe `wget` command parsing (`compileWgetTokensToPodHttpSpec`), `curlParser.ts` `wget` recognition, `preferTool?: 'auto' | 'curl' | 'wget'` toggle in `PodApiTargetBar.tsx`, and `--noproxy` + bidirectional `curl ↔ wget` fallback in `public/tool-build-agent.mjs`.
- **Phase 5 (Bidirectional API ↔ Token Linking & Resizable Multi-Line Left Sidebar):**
  - Added `src/tools/build/podApiTokenLinks.ts` (token endpoint detection, compact labels, short endpoint path extraction, matching token endpoint lookup, smart preset suggestions).
  - Upgraded `ApiTokenPresetBar.tsx` with 1-click jump & return breadcrumb (`↗ API Token gốc` ↔ `← Quay lại API đó`), inline `🔗 N API ▾` sibling explorer, Token Provider dashboard on `/oauth2/token`, smart 1-click link suggestions for unlinked APIs, and auto-persist on preset selection (`patchShellCommand`).
  - Widened left API sidebar to `380px` default (drag-to-resize `320..620px`, persisted to `localStorage`, plus `⇔` toggle `380↔490px`), added Token linkage `CustomSelect` filter alongside Group filter, switched cards to 2-line readable titles with endpoint sub-lines + clickable `🔑` badges + hover actions, and rebalanced Col 3 response width (`37%/40%`, wide `50%/52%`).
- **Phase 6 (`QLKSGTC → QLDTXDCB` Token Presets, SIT `/qldtxdcb-be` Fix & `initContainer` Filter):**
  - Added `preset_sit_ksgtc_dtxdcb` (`APP_012 → GSGDCK`), `preset_uat_ksgtc_dtxdcb` (`app_012 → GDTCK`), `IAM_BASIC_KSG_SIT`/`UAT`, and `iam_token_ksg_dtxdcb` commands in `scripts/seed-cdt-pod-apis.mjs` (reading live K8s secrets in-memory, zero secrets committed), plus `readDeploymentEnvMapSafe` so SIT `CONTEXT_PATH=/qldtxdcb-be` on `Deployment/qldtxdcb-service` is applied.
  - Relinked all 5 `[QLDTXDCB] External:*` commands (`dtxdcb_ext_*`) to `ksgtc_dtxdcb` and changed `dtxdcb_ext_repair_periods` query from `periodType=ANNUAL` to `periodType=INITIAL`.
  - Updated `podApiTokenLinks.ts` to suggest `ksgtc_dtxdcb` for `/external/*` URLs, filtered `initContainers` out of `PodApiTargetBar.tsx`, and moved Preset Name/Scope above the fold when creating in `ApiTokenPresetBar.tsx`.
  - Remote D1 re-seeded live.
- **Phase 7 (Separate `Gọi API Pod` vs `Cấu hình Authen` Top-Level Tabs & JWT Claims Inspector):**
  - Split `/tools/pod-api` (`PodApiToolPage.tsx`) into 2 explicit top-level tabs synced via `?tab=auth`: **`Gọi API Pod`** (`call`) and **`Cấu hình Authen`** (`auth`).
  - Added pure client-side JWT helper (`src/tools/pod-api/jwtPreview.ts`: `decodeJwtPayloadSafe`, `maskTokenMiddle`) with no runtime imports so Node 24 tests import it directly.
  - Updated `ApiTokenPresetBar.tsx` + `BuildShellTab.tsx` with `onOpenAuthConfigTab` / `externalSelectCommandId` so the **`Gọi API Pod`** tab never expands an inline Secret/Endpoint form and instead shows a crisp 1-line Authen picker + `App gửi → App nhận` + Header badge + `[⚙ Cấu hình Authen →]` jump link.
  - Built dedicated full-height 3-column `src/tools/pod-api/PodAuthConfigTab.tsx`: Preset List (scope + `SIT`/`UAT` + linked API counts) | Step-by-step Auth Editor (Identity & App Pair, Endpoint & Pod target with auto-default `spec-finance-asset · Deployment/qlts-service`, live masked cURL preview, `Switch` SSL `-k`, Token extraction & Header rules, Linked APIs attach/detach manager with 1-click jump back to `Gọi API Pod`) | Live Test Output & JWT Claims Inspector (`client_id/sub`, `aud`, `iss`, `exp` TTL, masked token copy, `JsonResponseViewer` for Body & JWT Payload).
  - Deployed zero-downtime to production via `node scripts/deploy-production.mjs --skip-verify --yes` (applying `0015_user_preferences_and_perf_indexes.sql` -> Worker `tool-note-api` -> Pages `e0dd7da3.thangdo-note.pages.dev` -> `/api/health` OK).
- **Phase 8 (`Copy cURL` & `Copy wget` External Export With Resolved Params, Credentials & Tokens):**
  - Added pure builders in `src/tools/build/podHttpValidator.ts`: `posixShellQuote`, `formatPodHttpSpecAsCurl`, `formatPodHttpSpecAsWget` (BusyBox-compatible `wget -qO-`, emits `--post-data=''` on empty `POST`), and `buildResolvedExternalHttpCommands`.
  - Created async-safe `src/tools/pod-api/clipboardCopy.ts` (`navigator.clipboard.writeText` with temporary `<textarea>` `execCommand('copy')` fallback).
  - Wired **`Copy cURL`** and **`Copy wget`** buttons + format/mask preview toggles (`cURL | wget`, `Ẩn Secret / Hiện đủ value`) into both `BuildShellTab.tsx` (auto-reuses RAM-cached or fetches live Bearer token via connected Agent before copying full unmasked command) and `PodAuthConfigTab.tsx` (copies real URL, Basic Auth/Secret & params unmasked for external pasting while keeping on-screen preview masked by default).
  - Deployed Pages update via `node scripts/deploy-production.mjs --skip-verify --skip-d1 --skip-secrets --skip-worker --yes` (`https://ff38215e.thangdo-note.pages.dev`).
- **Phase 9 (Default Key-Value Parameter Editor for Query, Form Body, Typed JSON Body, Basic Auth & Auth Config):**
  - Extended `src/tools/build/curlParser.ts` (`parseCurlToStructured` & `buildCurlFromStructured`) with `CurlBasicAuth`, `-u` / `--user`, `--data-urlencode`, `-G` / `--get`, `-A` / `-e` / `-b`, safe runtime flags, and full `wget` parsing (keeping `-F` & shell operators flagged unsupported).
  - Created pure self-contained `src/tools/build/httpParamsCodec.ts` (`splitUrlAndQueryParams`, `buildUrlWithQueryParams`, `detectHttpBodyMode`, `parseFormUrlencodedRows`/`buildFormUrlencodedBody`, `parseJsonObjectRows`/`buildJsonObjectBody`) preserving `{{VAR}}` placeholders without percent-encoding.
  - Created Postman-style `src/tools/build/components/StructuredHttpParamsEditor.tsx` (using `CustomSelect` + `Switch` from `@/shared/ui`) with Query Params `[✓][Key][Value][🗑]`, Basic Auth `-u` (with Eye toggle), Body Params (`Không | Form KV | JSON KV | Raw`), collapsible Headers, smart paste-cURL/URL auto-splitting, and caret insertion for `{{VAR}}` chips.
  - Switched `BuildShellTab.tsx` (`mode="api-only"`) default to **`Key-Value`** (preserving mode across API clicks) and upgraded `PodAuthConfigTab.tsx` Step 2 Body Template to **`Key-Value | Raw`**.
  - Deployed Pages update via `node scripts/deploy-production.mjs --skip-verify --skip-d1 --skip-secrets --skip-worker --yes` (`https://d430f9a2.thangdo-note.pages.dev`).
- **Phase 10 (Source-Based `src` Collapsible Tree Sidebar for `Gọi API Pod` & `Cấu hình Authen`):**
  - Created pure `src/tools/pod-api/podApiSourceTree.ts` (`buildPodApiSourceTree`, `buildAuthPresetSourceTree`) partitioning APIs strictly 1-to-1 across the 8 CDT repos (`qldmtc`, `qldmtc-fe`, `qldtxdcb`, `qldtxdcb-fe`, `qlksgtc`, `qlksgtc-fe`, `qlnvkhsk`, `qlnvkhsk-fe`) plus partner/platform services (`iam-be`, `fis`, `qlvb-be`, `qldthd`, `qlcb`, `qlts`, `dmdc-khv`, `platform`), with sub-folder grouping and clean stripped leaf titles.
  - Created `src/tools/build/components/PodApiSourceTreeView.tsx` with collapsible Level-1 `src` / Level-2 sub-folder / compact Level-3 API leaf rows, auto-opening the active selection, hover `+` create-in-source action, search/filter auto-expand, and quick-run/pin/copy/delete actions.
  - Wired **`Theo Source (src)` | `Theo App gọi`** tree mode switcher + Expand/Collapse All button into `BuildShellTab.tsx` (`mode="api-only"`), and collapsible `src` folder grouping (`qldmtc`, `qlksgtc`, `qldtxdcb`, `qlnvkhsk`, `qlts`, `qldthd`) into `PodAuthConfigTab.tsx`.
  - Deployed Pages update via `node scripts/deploy-production.mjs --skip-verify --skip-d1 --skip-secrets --skip-worker --yes` (`https://59f8dbcb.thangdo-note.pages.dev`).
- **Phase 11 (Unified `SIT / UAT` Global Environment Switcher & Dedicated `Quản lý Env` Workspace):**
  - Created pure `src/tools/pod-api/podEnvVariables.ts` (`parseEnvKeySuffix`, `classifyEnvBaseKeySource`, `buildLogicalEnvPairs`, `expandSharedEnvWithActiveAliases`, `countEnvVarReferences`, `findEnvTwinCommand`, `findEnvTwinPreset`).
  - Built dedicated full-height 3rd top-level tab `src/tools/pod-api/PodEnvManagerTab.tsx` replacing the cramped `Biến Env dùng chung` modal: 4 views (`🟢 Môi trường SIT`, `🔵 Môi trường UAT`, `⚖️ So sánh SIT ↔ UAT` diff matrix, `👤 Biến Cá nhân` editable by all users), K8s cluster status strip per env, left `src`/type filter sidebar, inline row editing (no scroll jump), 1-click create for both `SIT & UAT`, Show/Hide Secret, Copy `{{BASE_KEY}}` / exact key / value, and `🔗 N API` jump badges.
  - Wired single global **`SIT | UAT | Tất cả`** Environment Switcher in `PodApiToolPage.tsx` header (`?tab=env`), removed duplicate sidebar `SIT/UAT` bars when controlled (`BuildShellTab.tsx`, `PodAuthConfigTab.tsx`), enabled automatic twin switching (`cdt_sit_*` ↔ `cdt_uat_*`, `preset_sit_*` ↔ `preset_uat_*`), and expanded active-env `{{BASE_KEY}}` aliases (`{{QLDTXDCB_K8S_URL}}` -> `*_SIT` or `*_UAT`) while passing raw `cloudSharedEnv` to `PodEnvManagerTab`.
  - Deployed Pages update via `node scripts/deploy-production.mjs --skip-verify --skip-d1 --skip-secrets --skip-worker --yes` (`https://91d23922.thangdo-note.pages.dev`).

## Verification Evidence
- [x] `cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet` → exit 0
- [x] `node --test scripts/ui-core-convention.test.mjs` → **8/8 passed** (0 failed)
- [x] `node --test scripts/*.test.mjs` → **210/210 passed** (incl. `podEnvVariables` pairing, alias expansion, twin lookup & ref counting tests)
- [x] `npm.cmd run build` → exit 0 (`PodApiToolPage-B24bY-gI.js`, `PodEnvManagerTab-CCd4s9n9.js`, `podEnvVariables-DQZJEX62.js`)
- [x] `node scripts/deploy-production.mjs --skip-verify --skip-d1 --skip-secrets --skip-worker --yes` → exit 0 (Pages `https://91d23922.thangdo-note.pages.dev`, `/api/health` OK; D1 `0015` + Worker `e434a716-a130-42ce-8f15-434d063336fb` live from Phase 7)
- [x] Note: `cargo test --lib` on host Windows GNU target failed with missing `dlltool.exe` (environment toolchain limitation; wasm32 check & release build succeeded cleanly).
