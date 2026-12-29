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

## Verification Evidence
- [x] `cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet` → exit 0
- [x] `node --test scripts/ui-core-convention.test.mjs` → **8/8 passed** (0 failed)
- [x] `node --test scripts/pod-api-token-json.test.mjs` → **12/12 passed** (incl. anti-hairpin, `wget`, loopback rewrite & `podApiTokenLinks`)
- [x] `node --test scripts/*.test.mjs` → **183/183 passed** on all other suites (prior to `pod-api-token-json.test.mjs` import fix, re-verified `12/12`)
- [x] `npm.cmd run build` → exit 0 (`6.00s`)
- [x] `node scripts/seed-cdt-pod-apis.mjs --remote --from-k8s` → exit 0 (5/5 batches uploaded: 70 env, 44 presets, 270 SIT/UAT commands with cross-pod `IAM`/`QLTS` targets)
- [x] Live production deploy (`tool-note-api` Version `f60ea1f0-c10f-4335-9fb5-6745e3e0be77` + `thangdo-note` Pages) + `/api/health` check (`service=tool-note-api`)
