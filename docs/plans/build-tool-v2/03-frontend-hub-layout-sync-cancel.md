---
status: done
module: build
tags: [plan, slice, frontend, react, sync, ux]
updated: 2026-12-23
---

# Slice 3: Frontend Sync Engine, Hub Socket, Layout Overhaul, Auto-K8s & Cancel/Revert

> Part of [[00-master]]. Spec: [2026-12-23-build-tool-v2-design.md](file:///c:/Users/NEO/Desktop/Work/note/docs/plans/2026-12-23-build-tool-v2-design.md).

## Tasks

### Task 3.1: Pure 3-Layer Sync & Cancel/Revert Engine (`buildSyncEngine.ts`)
**Files:**
- Create: `src/tools/build/buildSyncEngine.ts`
- Modify: `src/tools/build/buildTemplateSchema.ts` (add optional `versionStrategy?: VersionBumpStrategy` on `BuildTemplateSchema`)
- Modify: `src/tools/build/k8sVersionCheck.ts` (add `'build-cancel-revert'` to `K8sVersionLogEntry.action` union)
- Test: `scripts/build-tool-v2-sync.test.mjs`

**Interfaces:**
- Produces in `src/tools/build/buildSyncEngine.ts`:
  - `reconcilePreBuildVersions(opts: { templateVars, freshServerVars, varOverrides, versionStrategy })` -> `{ effectiveVars, updatedKeys, overrideConflicts }`
  - `computeMonotonicVersionPatch(opts: { serverVars, plannedUpdates, forceRevert?: boolean })` -> `{ patch, skippedAlreadyAtOrAhead }`
  - `evaluatePendingDeployGuard(opts: { projectId, envId, varKey, recentBuild?, drift? })` -> `{ shouldPrompt: boolean, previousValue?, builtValue?, k8sTag? }`
  - `shouldOwnRunSideEffects(eventOriginClientId: string | undefined, thisClientId: string): boolean`
  - `resolveTargetedK8sFastPath(drift: K8sDriftItem | undefined): { canSkipScan: boolean, workload?: string, namespace?: string, container?: string }`
  - `mapLegacyLocalStoreToCloudPayload(legacyState: BuildToolStoreState)` -> `{ profiles, legacyEnvVars, hasSecretEnvKeys }` (strips loopback `token`!)

- [ ] **Step 1: Write failing tests in `scripts/build-tool-v2-sync.test.mjs` (`TC-CONC-01..12`, `TC-CANCEL-01..07`, `TC-PERF-04`)**
  - Covers: realtime version update reconciliation, stale WS pre-build fresh update (`1.0.4` → `1.0.5` → build `1.0.6`), manual `varOverride` precedence + conflict warning, non-numeric tags (`sha-a1b2c3`, `rc-hotfix`), monotonic bump skipping when server already `>= savedValue` (both `bump-then-build` & `build-then-bump`), intentional `forceRevert: true` allowing `1.0.5 → 1.0.4`, different-service merge preserving peer's key, `evaluatePendingDeployGuard` returning `shouldPrompt: true` for `pending-deploy`, `shouldOwnRunSideEffects` gating to exact `originClientId`, `resolveTargetedK8sFastPath`, and `mapLegacyLocalStoreToCloudPayload` stripping loopback tokens.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs`
  - Expected: FAIL (`buildSyncEngine.ts` not found).
- [ ] **Step 3: Implement `src/tools/build/buildSyncEngine.ts`, add `versionStrategy` on `BuildTemplateSchema`, and `'build-cancel-revert'` on `K8sVersionLogEntry.action`**
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs scripts/build-template-schema.test.mjs scripts/k8s-version-check.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add src/tools/build/buildSyncEngine.ts src/tools/build/buildTemplateSchema.ts src/tools/build/k8sVersionCheck.ts scripts/build-tool-v2-sync.test.mjs`
  - `git commit -m "feat(build): add 3-layer sync engine, monotonic bump, forceRevert, and pre-build guard"`

---

### Task 3.2: Cloud API Client (`buildApiClient.ts`) & Ref-Counted Hub Socket (`buildHubSocket.ts`)
**Files:**
- Create: `src/tools/build/buildApiClient.ts`
- Create: `src/tools/build/buildHubSocket.ts`
- Modify: `src/tools/build/localBuildAgentClient.ts` (add `revertNoteEnvVarSafely`, monotonic retry merge in `updateNoteEnvVarsSafely`, `isMobileOrTauriAndroid()`, `cloudPairLocalAgent`, `cloudUnpairLocalAgent`)
- Test: `scripts/build-tool-v2-sync.test.mjs`

**Interfaces:**
- Produces:
  - `buildApiClient.ts`: `fetchBuildBootstrap()` (SWR cached in IndexedDB for metadata only, never caches `fileContent`/secrets), `createCloudProfile`, `patchCloudProfile` (debounced helper `250ms`), `deleteCloudProfile`, `issueProfilePairToken`, `revokeProfileToken`, `upsertSharedEnv`, `deleteSharedEnv`, `upsertCloudK8sConfig`, `deleteCloudK8sConfig`, `fetchCloudK8sMaterialFallback`, `fetchTemplateVersionsFast(noteId, lastEtag)` (`ETag` / `304`), CRUD for `shell-commands` + `recordShellRun`.
  - `buildHubSocket.ts`: `connectBuildHub(userId, handlers)` -> unsubscribe fn (reference-counted singleton, `250ms` grace timer, `visibilitychange` + `online` + `AUTH_EXPIRED_EVENT`, `sendBuildRpc(targetProfileId, payload, timeoutMs = 35000)`, `sendRunAttach(targetProfileId, runId)`), `connectBuildTemplateLive(noteId, handlers)` -> unsubscribe fn.

- [ ] **Step 1: Write failing lifecycle tests in `scripts/build-tool-v2-sync.test.mjs` (`TC-LEAK-07`, `TC-PERF-01`)**
  - Test ref-counted grace disconnect (`250ms`) keeps 1 socket during rapid unmount/remount.
  - Test `pendingRpcMap` rejects cleanly on socket close and on `35s` timeout.
  - Test `fetchTemplateVersionsFast` returns `{ notModified: true }` on HTTP `304`.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement `buildApiClient.ts`, `buildHubSocket.ts`, and `localBuildAgentClient.ts` updates**
  - Mirror `src/shared/lib/realtimeEvents.ts` lifecycle patterns strictly (no dangling timers/listeners, clear timeouts in `finally`).
  - Pass `originClientId = CLIENT_TAB_ID` on every relayed `build_run`/`build_exec`.
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs scripts/build-profiles.test.mjs`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add src/tools/build/buildApiClient.ts src/tools/build/buildHubSocket.ts src/tools/build/localBuildAgentClient.ts scripts/build-tool-v2-sync.test.mjs`
  - `git commit -m "feat(build): add cloud API client, ETag version check, and ref-counted build hub WS"`

---

### Task 3.3: Layout Overhaul, Compact/Full Cards, Vertical/Horizontal Split, Auto-K8s & Drawers
**Files:**
- Create: `src/tools/build/components/BuildTopControlStrip.tsx`
- Create: `src/tools/build/components/OnlinePcPickerModal.tsx`
- Modify: `src/tools/build/BuildToolPage.tsx`
- Modify: `src/tools/build/components/BuildTargetCard.tsx`
- Modify: `src/tools/build/components/K8sCheckPanel.tsx`
- Modify: `src/tools/build/components/AnsiTerminalPanel.tsx`
- Remove: `src/tools/build/components/BuildDeploySidebar.tsx`

**Interfaces:**
- Consumes: Task 3.1 `buildSyncEngine.ts`, Task 3.2 `buildApiClient.ts` & `buildHubSocket.ts`
- Features delivered:
  - Full-width layout replacing the 40% left sidebar with `BuildTopControlStrip.tsx`: PC Online/Profile selector, inline Workspace Root + Path Check, **`☑ Tự đẩy K8s`** checkbox, **K8s Drawer** button (badge diff count), **Chuẩn bị Drawer** button, **`⚙` Settings** popover (create/rename/delete profile, `versionStrategy` shared on template, `maxConcurrentRuns`), **Cards: Gọn | Đầy đủ** toggle, **Dọc | Ngang 2 bên** layout toggle.
  - Desktop Vertical: `grid-cols-1 sm:grid-cols-2 xl:grid-cols-3` cards + Terminal below.
  - Desktop Horizontal (`lg+`): `grid-cols-12` (`col-span-7` scrollable cards, `col-span-5` sticky terminal).
  - Mobile/APK: stacked single-column cards (`>= 40px` touch targets), bottom-sheet Terminal & K8s Drawer, auto-open `OnlinePcPickerModal` when tapping Build with no online PC selected.
  - `BuildTargetCard`: `density: 'compact' | 'full'`, live badge `"💻 Máy X đang build..."`, **Update K8s** + **Hoàn tác ver** (`Cancel/Revert`) buttons on `pending-deploy`, 3-option Pre-build Guard modal when un-deployed version exists.
  - `K8sCheckPanel`: Admin Cloud Kubeconfig/YAML/Web-API upload & delete + per-profile local override toggle + slide-over/bottom-sheet drawer container.
  - Auto-K8s targeted fast-path after each `completedEnv` (only when `shouldOwnRunSideEffects`), displaying `"Ver <tag> đã đồng bộ K8s ✓"` on `already-synced` and warning on `cluster-ahead`.
  - Code-split `BuildStructuredEditor`, `LocalAgentTab`, `BuildShellTab` with `React.lazy`.

- [ ] **Step 1: Create `BuildTopControlStrip.tsx` and `OnlinePcPickerModal.tsx`**
- [ ] **Step 2: Update `BuildTargetCard.tsx` (Compact/Full, live badge, Hoàn tác ver button)**
- [ ] **Step 3: Update `K8sCheckPanel.tsx` (Admin Cloud upload/delete + drawer mode) and `AnsiTerminalPanel.tsx` (bottom-sheet mobile support, observer-tab badge, "Lưu lệnh" action)**
- [ ] **Step 4: Wire `BuildToolPage.tsx` (Cloud bootstrap + SWR + Hub WS + Template WS + Pre-build Check + Auto-K8s + Cancel/Revert + Legacy migration banner + `layoutMode`/`cardDensity`) and delete `BuildDeploySidebar.tsx`**
- [ ] **Step 5: Run tests & production build**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs scripts/build-profiles.test.mjs scripts/build-template-schema.test.mjs scripts/build-tool-parser.test.mjs scripts/k8s-version-check.test.mjs; npm.cmd run build`
  - Expected: All tests PASS and `vite build` succeeds with 0 TypeScript errors.
- [ ] **Step 6: Commit**
  - `git add src/tools/build/`
  - `git commit -m "feat(build): overhaul responsive layout, auto-K8s, live sync, and cancel/revert UX"`
