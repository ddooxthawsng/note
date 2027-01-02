---
status: active
tags: [runbook, ops, cloudflare, rust]
updated: 2026-12-31
---

# Runbook, Reusable Scripts & Gotchas

## Frontend Commands (Windows PowerShell: use `.cmd`)
- **Install:** `npm.cmd install`
- **Dev server:** `npm.cmd run dev`
- **Build:** `npm.cmd run build` (`tsc -p tsconfig.json --noEmit && tsc -p tsconfig.node.json --noEmit && vite build`)
- **Deploy Pages:** `.\cloudflare\node_modules\.bin\wrangler.cmd pages deploy dist --project-name thangdo-note --branch main`

## Agent Workspace
- [[2027-01-02-agent-workspace-m0-m1]] covers migration `0022`, one-use pairing, Node 24 CLI setup, local-only Worker smoke tests (`node scripts/workspace-smoke.mjs`) and the optional Codex stdio probe (`node scripts/workspace-codex-smoke.mjs`). All M1 Runs are read-only simulations.

## Rust Client WASM Core (`rust-core/`)
- **Unit tests:** `cd rust-core && cargo test`
- **Build WASM package:** `cd rust-core && wasm-pack.cmd build --target web --out-dir ../src/shared/wasm/tool_core`

## GitHub Trending v2

- From the repo root, run `node --test scripts/trending-query.test.mjs` for the filters, ranking, personal library, export, summary input and SQLite migrations.
- For integration testing, run `Push-Location cloudflare; worker-build --release; Pop-Location` then `node scripts/trending-smoke.mjs`. The script uses the local Worker build, Miniflare from `cloudflare/node_modules`, temporary D1 and mocked GitHub responses. It exercises two accounts, manual pins, quota errors, metadata, library access, 200 repo samples and a repeated scheduled event.
- Release with the normal D1 → Worker → Pages sequence. Migrations `0017`–`0019` remove the untouched legacy pin, add samples and add the user library. The Worker samples twice per run (created and pushed) at 00, 06, 12 and 18 UTC. Growth needs matching observations 24 hours or 7 days apart. A delayed run never fills missing windows with zeros.
- If collection fails, inspect Worker logs for `Trending sample failed`. To pause sampling, remove the cron expression from `[triggers]` and release through the approved deployment workflow. Existing discovery and library requests can continue. See [[2026-12-31-trending-v2]].

## Pure Rust Cloudflare Worker (`cloudflare/`)
- **Unit tests (Windows GNU host):**
  `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; cd cloudflare && cargo test --lib`
- **Build WASM Worker:** `cd cloudflare && worker-build --release`
- **Apply D1 migrations (remote):** `cd cloudflare && .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --remote --file=migrations/0007_telegram_ai_sync_rbac_quota.sql`
- **Apply NotebookLM migration (`0008`):** `cd cloudflare && .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --remote --file=migrations/0008_notebooklm_kb.sql`
- **Apply DM 7-day retention & perf indexes (`0011`):** `Push-Location cloudflare; .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --remote --file=migrations/0011_chat_dm_retention_and_perf_indexes.sql; Pop-Location`
- **Apply Build Tool v2 accounts/env/K8s/shell (`0012`):** `Push-Location cloudflare; .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --remote --file=migrations/0012_build_tool_accounts_env_shell.sql; Pop-Location`
- **Apply Security Hardening (`0013` — `users.token_version` & file/chunk indexes):** `Push-Location cloudflare; .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --remote --file=migrations/0013_security_token_version_and_indexes.sql; Pop-Location`
- **Apply Pod API & Token Presets DDL (`0014`):** `Push-Location cloudflare; npx.cmd wrangler d1 execute tool-note-db --remote --yes --file=migrations/0014_build_pod_api_and_token_presets.sql; Pop-Location`
- **Apply Normalized Share Tables (`0016` — `note_shares`, `folder_shares`, idempotent backfill):** `Push-Location cloudflare; npx.cmd wrangler d1 execute tool-note-db --remote --yes --file=migrations/0016_note_shares_and_perf.sql; Pop-Location`
- **Seed 8-Project CDT Integration Pod APIs (SIT + UAT split, live K8s configs/secrets, auto-sealed to `v1:` on first bootstrap):** `node scripts/seed-cdt-pod-apis.mjs --remote --from-k8s` (offline synthetic check: `--dry-run`)
- **Dedicated At-Rest Encryption Key (`BUILD_K8S_ENC_KEY`) & `v2:` Key Rotation (`BUILD_K8S_ENC_KEY_PREV`, `BUILD_K8S_ENC_KEY_ID`, `PRIMARY_ADMIN_EMAIL`):**
  - `Push-Location cloudflare; .\node_modules\.bin\wrangler.cmd secret put BUILD_K8S_ENC_KEY; Pop-Location` *(set before re-saving encrypted secrets; existing `v1:` data encrypted under `JWT_SECRET` should be migrated before rotating `JWT_SECRET`)*
  - Zero-downtime rotation: copy old key to `BUILD_K8S_ENC_KEY_PREV`, set new key in `BUILD_K8S_ENC_KEY`, bump `BUILD_K8S_ENC_KEY_ID` (e.g. `k2`), deploy Worker; `decrypt_secret_with_aad` tries current key then `prev_key` and transparently decrypts legacy `v1:` rows.
  - Optional: set `PRIMARY_ADMIN_EMAIL` env/var to override the default bootstrap admin email; set `ALLOWED_ORIGINS = "https://custom.domain"` in `cloudflare/wrangler.toml` `[vars]` if serving extra domains.
- **Zero-Downtime Security Deploy Order (automated via `scripts/deploy-production.mjs`, skill `.agents/skills/production-deploy/SKILL.md`, and `build-commit-push.bat`):**
  `1) verify (Rust tests + WASM check + Node tests + frontend build)` → `2) d1 execute pending DDL --remote (explicit --file, never 0003_*)` → `3) secret list audit (JWT_SECRET required, BUILD_K8S_ENC_KEY advisory)` → `4) wrangler deploy` (Worker) → `5) wrangler pages deploy dist` (Pages) → `6) GET /api/health` + Local Build Agent update checklist.
  - Preview safely: `node scripts/deploy-production.mjs --dry-run` (or `npm.cmd run deploy:dry-run`)
  - Local verify gate only: `node scripts/deploy-production.mjs --verify-only` (or `npm.cmd run deploy:verify`)
  - Live deploy (with confirmation): `node scripts/deploy-production.mjs` (or `npm.cmd run deploy:prod`, or `build-commit-push.bat`)
- **Telegram Fallback >X MB Secrets (Worker hoặc Admin UI):**
  - Nhập trực tiếp tại **Settings → Kho, Nén ảnh & Telegram** (Admin) hoặc set secret CLI ưu tiên cao hơn:
  - `cd cloudflare && .\node_modules\.bin\wrangler.cmd secret put TELEGRAM_BOT_TOKEN`
  - `cd cloudflare && .\node_modules\.bin\wrangler.cmd secret put TELEGRAM_CHAT_ID`
  *(Ghi chú: Channel Private cần thêm Bot làm Admin với quyền Post & Delete Messages; `CHAT_ID` dạng `-100xxxxxxxxxx`.)*
- **Cloudflare GraphQL Analytics (`/admin/cloudflare`):** Tạo API Token quyền `Account · Account Analytics · Read` tại CF Dashboard và lưu cùng `Account ID` trong phần **Cấu hình GraphQL API** (hoặc secret `CF_ACCOUNT_ID` / `CF_API_TOKEN`).
- **Deploy Worker API:** `$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cd cloudflare && .\node_modules\.bin\wrangler.cmd deploy`

## Gỡ App Firebase Hosting cũ
- Các tệp Firebase sót trong repo (`.firebase/`, `scripts/export-firestore-to-d1.mjs`, `pnpm-lock.yaml`, route `/admin/firebase`) đã được gỡ bỏ.
- Legacy Firebase Hosting (`https://thangdo-note.web.app/` và `https://random-note-6c0e3.web.app/`, đều thuộc project `random-note-6c0e3`) chỉ giữ 1 trang HTML tĩnh thông báo ngừng hoạt động, tự hủy Service Worker cũ và dẫn link sang `https://thangdo-note.pages.dev/`.
- Để tắt hoàn toàn Firebase Hosting nếu cần: `npx.cmd firebase-tools hosting:disable --project random-note-6c0e3`

## Reusable Scripts (`scripts/` & `public/skills/_scripts/`)
- **Zero-downtime Production deploy CLI (6-step Verify -> D1 -> Secrets -> Worker -> Pages -> Health):** `node scripts/deploy-production.mjs [--dry-run|--verify-only|--skip-verify|--migrations 0013|--yes]` (also wrapped by `.agents/skills/production-deploy/SKILL.md` and `build-commit-push.bat`).
- **Verify deploy CLI, rules, skill & `.bat` contract:** `node --test scripts/deploy-production.test.mjs`
- **Sync static coding skills vault (flat `agentskills.io` `<slug>/` + 2-tier tree: Root `manifest.json <= 2.5KB` + 5 `branches/*.json <= 3KB` + 30 static skills + 3 bundled `scripts/` -> `public/skills/`):** `node scripts/sync-static-skills.mjs`
- **Route skills or list scripts:** `node public/skills/_scripts/route-skill.mjs --query "<task>" --json` | `node public/skills/_scripts/route-skill.mjs --list-scripts`
- **Scaffold a new flat custom skill + non-interactive script:** `node public/skills/_scripts/scaffold-skill.mjs --slug <kebab> --scope custom --with-script node`
- **Verify static skills vault & Wiki router:** `node --test scripts/skills-vault.test.mjs`
- **First-time machine init & validate (in exported repos):** `./.agents/skills/_scripts/ensure-global-stack.ps1` (`-ValidateOnly` to validate & refresh `.agents/local-tools.json` for `rtk`, `codegraph`, `markitdown`, `gh`) or `bash ./.agents/skills/_scripts/ensure-global-stack.sh --validate`
- **Build & pack Dev Toolkit (Jira/Workhub extensions + SonarQube CLI):** `node scripts/build-jira-extensions.mjs` (builds `extensions/jira-bulk-updater`, packs 4 extension `.zip` files + `sonar-pull-tool.zip` from `tools/sonar-pull/` into `public/extensions/`, rejects secret `.env.sonar` / leaked tokens, updates `src/tools/jira/extensionsMeta.generated.ts`)
- **Verify Dev Toolkit archives:** `node scripts/jira-extensions.test.mjs` (verifies POSIX ZIP paths, Chrome/Edge + Firefox MV3 manifests, guarded `sidePanel` / `showDirectoryPicker`, sanitized `sonar-pull-tool.zip`, and metadata SHA-256/size match)
- **Verify Build Tool v2 (Agent, Sync Engine, Shell/API Parser, Socket Lifecycle, Realtime):** `node --test scripts/build-tool-v2-agent.test.mjs scripts/build-tool-v2-sync.test.mjs scripts/build-profiles.test.mjs scripts/build-template-schema.test.mjs scripts/build-tool-parser.test.mjs scripts/k8s-version-check.test.mjs scripts/realtime-events.test.mjs`
- **Verify K8s Log & Stack Trace Analyzer AI (Parser, Redactor, Prompt Builder, Agent K8s Pod/Log Helpers):** `node --test scripts/log-analyzer.test.mjs scripts/build-tool-v2-agent.test.mjs scripts/build-tool-v2-sync.test.mjs scripts/k8s-version-check.test.mjs`
- **Verify Architecture, Security & Code Hygiene Guardrails (12 checks):** `node --test scripts/architecture-security-guard.test.mjs`

## Rust Android APK (`src-tauri/`, Tauri v2)
- **Prerequisite:** `rustup target add aarch64-linux-android` + `ANDROID_HOME`, `NDK_HOME`, `JAVA_HOME`.
- **Init Android project (first time):** `npx.cmd tauri android init --ci`
- **Build Debug APK:** `npx.cmd tauri android build --apk --debug --target aarch64`
- **Output artifact:** `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk` (or `arm64-v8a/debug/*.apk`) -> copy to `Tool-debug.apk`.

## Known Gotchas
- **Windows PowerShell Execution Policy:** Always invoke `npm.cmd`, `npx.cmd`, `wasm-pack.cmd`, `gcloud.cmd`, and `wrangler.cmd`.
- **Windows `x86_64-pc-windows-gnu` `cargo test`:** Rustup's bundled `dlltool.exe` lacks `as.exe`; pass `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"` when running host unit tests.
- **Windows `x86_64-pc-windows-gnu` `tauri android build`:** Cross-compiling host build-scripts (`windows-sys`) needs `dlltool.exe` + `as.exe` on `PATH`, while adding full `w64devkit\bin` breaks linking (`cannot find -lgcc_eh`). Prepend an isolated temp directory containing only `dlltool.exe` + `as.exe` (never `gcc`/`ld.exe`) to `PATH` before `tauri.cmd android build`.
- **D1 Nullable Columns in `worker 0.9.0`:** Always map nullable SQLite columns to `Option<T>` (`Option<String>`, `Option<i64>`, `Option<f64>`) with `#[serde(default)]` to avoid D1 row deserialization errors.
- **D1 Statement Size Limit:** D1 remote SQL files cap individual raw SQL statements around 100 KB; `scripts/export-firestore-to-d1.mjs` chunks large `content` / `history_json` fields into `35 KB` `UPDATE ... || ...` statements.
- **Secrets safety:** Never commit `scripts/firestore-backup.json`, `cloudflare/migrations/0003_*.sql`, or `cloudflare/.dev.vars`.
- **Skills Vault validator failures:**
  - *Branch JSON `> 3072B`:* Shorten `summary` (`<= 60` chars) or trim redundant `triggers` in `scripts/sync-static-skills.mjs` and re-sync.
  - *Duplicate trigger / non-reciprocal `conflictsWith`:* Keep every trigger globally unique across all branches and declare conflicts on both slugs.
  - *Broken `[[wikilink]]` in `docs/00-Index.md`:* Ensure target files exist under `docs/`; do not put placeholder `[[...]]` examples inside HTML comments.
