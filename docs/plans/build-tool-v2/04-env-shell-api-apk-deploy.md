---
status: done
module: build
tags: [plan, slice, shell, curl, env, android-apk]
updated: 2026-12-23
---

# Slice 4: Shared Env Split, Shell / API (`curl`) Tab, Android APK v2.2.0 & Deploy

> Part of [[00-master]]. Spec: [2026-12-23-build-tool-v2-design.md](file:///c:/Users/NEO/Desktop/Work/note/docs/plans/2026-12-23-build-tool-v2-design.md).

## Tasks

### Task 4.1: Split `BuildEnvTab.tsx` (Shared Global Env vs Profile-Scoped Paths)
**Files:**
- Modify: `src/tools/build/components/BuildEnvTab.tsx`
- Modify: `src/tools/build/BuildToolPage.tsx` (wire shared env CRUD & one-time legacy env migration button)

**Interfaces:**
- Consumes: `buildApiClient.ts` (`upsertSharedEnv`, `deleteSharedEnv`), `buildSyncEngine.ts` (`mapLegacyLocalStoreToCloudPayload`)
- Behavior:
  - Section 1 (**Env Dùng Chung — Tất cả Account**): Template Variables + `build_shared_env` CRUD (`is_secret` toggle locked for non-admin when already `true` — `TC-SEC-03`, search filter, Admin delete).
  - Section 2 (**Path Riêng Theo Profile**): `WORKSPACE_ROOT` + per-project `PATH_*` overrides synced to D1 `config_bindings_json`.
  - Shows explicit precedence banner: Card override > Template var > Profile Path > Shared Global Env.
  - One-time legacy `envVars` migration button if detected in `localStorage`.

- [ ] **Step 1: Update `BuildEnvTab.tsx` and wire handlers in `BuildToolPage.tsx`**
- [ ] **Step 2: Run build check**
  - Run: `npm.cmd run build`
  - Expected: PASS (0 TS errors).
- [ ] **Step 3: Commit**
  - `git add src/tools/build/components/BuildEnvTab.tsx src/tools/build/BuildToolPage.tsx`
  - `git commit -m "feat(build): split Env tab into shared global env and profile-scoped paths"`

---

### Task 4.2: Shell & Saved API (`curl`) Tab + Smart HTTP Parser
**Files:**
- Create: `src/tools/build/curlParser.ts`
- Create: `src/tools/build/components/BuildShellTab.tsx`
- Modify: `src/tools/build/BuildToolPage.tsx` (add `Shell / API` sub-tab + lazy load + quick-save from Terminal)
- Test: `scripts/build-tool-v2-sync.test.mjs`

**Interfaces:**
- Produces in `src/tools/build/curlParser.ts`:
  - `detectCommandKind(command: string): 'curl' | 'shell'`
  - `extractCurlMethod(command: string): string` (`GET` | `POST` | `PUT` | `DELETE` | `PATCH` | `HEAD`)
  - `normalizeMultilineForExec(command: string): string` (handles `\` and `^` continuations)
  - `parseCurlOutput(raw: string, durationMs: number)` -> `{ statusCode, statusText, headers, body, prettyBody, isJson, sizeBytes, durationMs }`
  - `maskSecretsInText(text: string, secretValues: string[]): string`

- [ ] **Step 1: Write failing tests in `scripts/build-tool-v2-sync.test.mjs` (`TC-PERF-05`, `TC-SEC-09`)**
  - Test `detectCommandKind`, `extractCurlMethod` (`-X POST`, `--request PUT`, `-d` implicit POST, default `GET`).
  - Test `normalizeMultilineForExec` for both Bash `\` and Windows `^` multiline `curl`.
  - Test `parseCurlOutput` extracts status `200`, headers, Pretty JSON in `< 2ms`, and handles non-JSON / `100 Continue` proxy headers.
  - Test `maskSecretsInText` redacts all secret env values.
- [ ] **Step 2: Run test to verify RED**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs`
  - Expected: FAIL (`curlParser.ts` not found).
- [ ] **Step 3: Implement `curlParser.ts` and `BuildShellTab.tsx` and wire into `BuildToolPage.tsx`**
  - Left column: `Cá nhân` | `Dùng chung` tabs, search, group filter, pin, method badge, last status/latency, 1-click Run.
  - Right column: scope/name/group/kind editor, multiline command textarea, `{{ENV}}` & `{{PATH_*}}` quick-insert chips, Target PC & CWD selector, HTTP response tabs (`Body (Pretty JSON)` | `Headers` | `Raw Output`), 10-run masked history.
  - Wire "Lưu lệnh" button from `AnsiTerminalPanel` into `BuildShellTab` pre-filled draft.
- [ ] **Step 4: Run tests & build**
  - Run: `node --test scripts/build-tool-v2-sync.test.mjs; npm.cmd run build`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add src/tools/build/curlParser.ts src/tools/build/components/BuildShellTab.tsx src/tools/build/BuildToolPage.tsx scripts/build-tool-v2-sync.test.mjs`
  - `git commit -m "feat(build): add Shell and saved curl API library tab with HTTP parser"`

---

### Task 4.3: Android APK Remote Mode, Cloud Pair UI & APK v2.2.0
**Files:**
- Modify: `src/tools/build/components/LocalAgentTab.tsx` (1-click **Ghép nối Cloud** / **Thu hồi token** buttons, online badge, Agent v2.0.0 update banner)
- Modify: `src-tauri/tauri.conf.json` (bump `version` to `"2.2.0"`)
- Modify: `src/app/pages/DownloadAppPage.tsx` (update version badge to `v2.2.0` and feature list including Remote PC Build, Auto-K8s, Shell/API `curl`, Responsive Build Tool)

- [ ] **Step 1: Update `LocalAgentTab.tsx` with 1-click Cloud Relay pairing (`issueProfilePairToken` → `POST http://127.0.0.1:17420/api/cloud-pair`) and Revoke (`revokeProfileToken` + `cloudUnpairLocalAgent`)**
- [ ] **Step 2: Update `src-tauri/tauri.conf.json` to `2.2.0` and `src/app/pages/DownloadAppPage.tsx`**
- [ ] **Step 3: Run frontend build & verify**
  - Run: `npm.cmd run build`
  - Expected: PASS.
- [ ] **Step 4: Rebuild Android Debug APK (if Android SDK/NDK/Rust aarch64 target installed)**
  - Run: `npx.cmd tauri android build --apk --debug --target aarch64` (using isolated `dlltool.exe` + `as.exe` temp dir on `PATH` per `docs/wiki/runbook.md`).
  - Copy resulting APK to `Tool-debug.apk`.
  - If host lacks Android SDK/NDK prerequisites, record exact blocker in final report instead of guessing.
- [ ] **Step 5: Commit**
  - `git add src/tools/build/components/LocalAgentTab.tsx src-tauri/tauri.conf.json src/app/pages/DownloadAppPage.tsx`
  - `git commit -m "feat(build): add 1-click cloud relay pairing and bump Android APK to v2.2.0"`

---

### Task 4.4: Full Verification, Docs Sync & Cloudflare Deployment
**Files:**
- Create: `docs/changes/2026-12-23-build-tool-v2-relay-k8s-shell-apk.md`
- Modify: `docs/wiki/architecture.md`
- Modify: `docs/wiki/runbook.md`
- Modify: `docs/plans/build-tool-v2/00-master.md` (mark slices `done`)

- [ ] **Step 1: Run FULL verification suite (all Rust, all Node, frontend build)**
  - Run:
    - `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib; Pop-Location`
    - `node --test scripts/build-tool-v2-agent.test.mjs scripts/build-tool-v2-sync.test.mjs scripts/build-profiles.test.mjs scripts/build-template-schema.test.mjs scripts/build-tool-parser.test.mjs scripts/k8s-version-check.test.mjs`
    - `npm.cmd run build`
  - Expected: 100% PASS, 0 build errors.
- [ ] **Step 2: Apply D1 migration `0012` & Deploy Cloudflare Worker + Pages**
  - `Push-Location cloudflare; .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --remote --file=migrations/0012_build_tool_accounts_env_shell.sql; .\node_modules\.bin\wrangler.cmd deploy; Pop-Location`
  - `.\cloudflare\node_modules\.bin\wrangler.cmd pages deploy dist --project-name thangdo-note --branch main`
  - *(Confirm with user before remote production deploy if not already authorized.)*
- [ ] **Step 3: Sync Docs (`docs/changes/2026-12-23-build-tool-v2-relay-k8s-shell-apk.md`, `docs/wiki/architecture.md`, `docs/wiki/runbook.md`) and update plan frontmatter `status: done`**
- [ ] **Step 4: Commit docs sync**
  - `git add docs/`
  - `git commit -m "docs(build): sync Build Tool v2 architecture, runbook, and change shard"`
