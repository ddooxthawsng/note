---
status: done
module: build
tags: [plan, slice, cloudflare, rust, d1, durable-objects]
updated: 2026-12-23
---

# Slice 1: Backend D1 Migration, Crypto, Notes ACL & Durable Object Relay

> Part of [[00-master]]. Spec: [2026-12-23-build-tool-v2-design.md](file:///c:/Users/NEO/Desktop/Work/note/docs/plans/2026-12-23-build-tool-v2-design.md).

## Tasks

### Task 1.1: D1 Migration `0012` & AES-256-GCM / SHA-256 Crypto Helpers
**Files:**
- Create: `cloudflare/migrations/0012_build_tool_accounts_env_shell.sql`
- Modify: `cloudflare/Cargo.toml`
- Modify: `cloudflare/src/crypto.rs`

**Interfaces:**
- Produces in `crate::crypto`:
  - `pub fn sha256_hex(input: &str) -> String`
  - `pub fn constant_time_eq_hex(a: &str, b: &str) -> bool`
  - `pub fn derive_k8s_enc_key(secret_material: &str) -> [u8; 32]`
  - `pub fn encrypt_secret(plaintext: &str, key_material: &str) -> Result<String, AppError>` (format `"v1:<iv_b64>:<ct_b64>"`)
  - `pub fn decrypt_secret(ciphertext: &str, key_material: &str) -> Result<String, AppError>`

- [ ] **Step 1: Write failing Rust unit tests in `cloudflare/src/crypto.rs` (`TC-SEC-07`)**
  - `test_sha256_and_constant_time_eq_hex`: verifies known SHA-256 digest and rejects mismatched/different-length hex.
  - `test_encrypt_decrypt_secret_roundtrip_and_tamper`: encrypts sample kubeconfig YAML twice (asserts distinct nonces & `"v1:"` prefix), decrypts to exact original, flips 1 byte in ciphertext and asserts `Err(_)`, rejects wrong key and missing `"v1:"` prefix.
- [ ] **Step 2: Run test to verify RED**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib crypto::tests; Pop-Location`
  - Expected: FAIL (missing `sha256_hex`, `encrypt_secret`, `decrypt_secret`).
- [ ] **Step 3: Create `cloudflare/migrations/0012_build_tool_accounts_env_shell.sql`**
  - Exact 4 tables & 3 indexes from Spec §3: `build_profiles` (`idx_build_profiles_user`, `idx_build_profiles_token_hash`), `build_shared_env`, `build_k8s_configs` (supports `kubeconfig` / `manifest` / `web-api`), `build_shell_commands` (`idx_build_shell_scope_user`).
- [ ] **Step 4: Add `aes-gcm = "0.10"` to `cloudflare/Cargo.toml` and implement helpers in `cloudflare/src/crypto.rs`**
  - Key derivation: `SHA-256("tool-note:build-k8s:v1:" || secret_material)`.
  - Random 12-byte nonce via `getrandom::getrandom`.
- [ ] **Step 5: Run tests to verify GREEN**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib crypto::tests; Pop-Location`
  - Expected: PASS (all existing + new crypto tests).
- [ ] **Step 6: Commit**
  - `git add cloudflare/migrations/0012_build_tool_accounts_env_shell.sql cloudflare/Cargo.toml cloudflare/src/crypto.rs`
  - `git commit -m "feat(build): add D1 migration 0012 and AES-256-GCM crypto helpers"`

---

### Task 1.2: Minimal `buildTool` ACL for `type = 'build'` Notes & Live Broadcast
**Files:**
- Modify: `cloudflare/src/notes.rs`

**Interfaces:**
- Consumes: `crate::domain::{AuthUser, FeaturePermission, NoteDto, AccessRole, resolve_access_role}`
- Produces:
  - `pub fn can_access_build_note_without_notes_perm(user: &AuthUser, note_type: &str, access: AccessRole, is_shared_public: bool) -> bool`
  - `pub async fn broadcast_build_template_event(env: &Env, note_id: &str, event: &Value)` (POSTs to `CHAT_ROOM` DO room `build-template:{noteId}`)

- [ ] **Step 1: Write failing unit tests in `cloudflare/src/notes.rs` (`TC-SEC-02`)**
  - `test_build_tool_only_user_can_read_shared_build_note_but_not_regular_note`: `user.permissions = { build_tool: true, notes: false }` returns `true` for `type = "build"` with `AccessRole::Edit`/`View`/`is_shared_public`, `false` for `type = "note"`, `false` for `AccessRole::None` when not public.
- [ ] **Step 2: Run test to verify RED**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib notes::tests; Pop-Location`
  - Expected: FAIL (`can_access_build_note_without_notes_perm` undefined).
- [ ] **Step 3: Implement helper & wire into `GET /api/notes/:id` and `PATCH /api/notes/:id` in `cloudflare/src/notes.rs`**
  - Keep strict `require_feature_permission(&user, FeaturePermission::Notes)` for `GET /api/notes`, `POST /api/notes` (regular notes), and non-`build` note reads/patches.
  - For `GET`/`PATCH /api/notes/:id` when `note_type == "build"`, allow users with `FeaturePermission::BuildTool` (still enforcing `Owner`/`Edit` ACL & Admin-only title/type/delete).
  - After successful `PATCH /api/notes/:id` on a `build` note, call `broadcast_build_template_event` with `{ type: "template_version_updated", noteId, updatedAt, lastEditedBy, reason }`.
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib notes::tests; Pop-Location`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloudflare/src/notes.rs`
  - `git commit -m "feat(build): allow buildTool-only ACL on build templates and broadcast updates"`

---

### Task 1.3: Extend `ChatRoomDO` for `build-hub:{uid}` & `build-template:{noteId}`
**Files:**
- Modify: `cloudflare/src/chat_room_do.rs`

**Interfaces:**
- Produces (pure helpers + DO routes):
  - `pub const MAX_WEB_SOCKETS_PER_USER: usize = 20;`
  - `pub const ACTIVE_BUILD_TTL_MS: i64 = 30 * 60 * 1000;`
  - `pub fn prune_expired_active_builds(map: &mut BTreeMap<String, Value>, now: i64) -> bool`
  - `pub fn select_web_sockets_to_evict(sockets: &[(usize, i64)], max_allowed: usize) -> Vec<usize>`
  - `pub fn should_forward_agent_event(sender_kind: Option<&str>, msg_type: &str) -> bool`
  - Internal DO endpoints: `GET /online-agents`, `POST /kick-agent` (`{ profileId }`), `POST /broadcast` (unchanged).
  - Room routing via `X-Room-Kind: build-hub | build-template | ""` header:
    - `build-hub`: deduplicate agent socket per `profile_id` (close old with `1000`), cap `20` web sockets, forward `build_run`/`build_exec`/`build_stop`/`check_paths`/`k8s_collect`/`k8s_set_image`/`run_attach` from web → target agent (preserving `originClientId`), reply `AGENT_OFFLINE` if absent, forward `build_event`/`rpc_result`/`agent_status` from agent → all web sockets, broadcast `agents_online` on connect/close/error/kick.
    - `build-template`: track `activeBuilds` by `"${projectId}::${envId}"` with `30m` TTL, send `active_builds_snapshot` on connect, broadcast `build_started`/`build_finished`/`template_version_updated`/`k8s_synced`.

- [ ] **Step 1: Write failing unit tests in `cloudflare/src/chat_room_do.rs` (`TC-LEAK-01..03`, `TC-CONC-10..11`)**
  - `test_prune_expired_active_builds_removes_stale_entries_only`: entry with `expiresAt <= now` removed, fresh entry kept.
  - `test_select_web_sockets_to_evict_caps_at_twenty`: 25 web sockets with ascending `connected_at` returns oldest 5 indices.
  - `test_should_forward_agent_event_blocks_web_spoofing`: `build_event`/`rpc_result`/`agent_status` allowed only when `sender_kind == Some("agent")`.
- [ ] **Step 2: Run test to verify RED**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib chat_room_do::tests; Pop-Location`
  - Expected: FAIL.
- [ ] **Step 3: Extend `SocketAttachment` (all new fields `#[serde(default)]`) and implement DO relay handlers in `cloudflare/src/chat_room_do.rs`**
  - Keep existing chat/note-live/user-events behavior untouched when `room_kind` is `None`.
- [ ] **Step 4: Run tests to verify GREEN**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib chat_room_do::tests; Pop-Location`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add cloudflare/src/chat_room_do.rs`
  - `git commit -m "feat(build): extend ChatRoomDO with build-hub relay and build-template presence"`

---

### Task 1.4: Implement `cloudflare/src/build.rs` REST + WS Routes & Wire in `lib.rs`
**Files:**
- Create: `cloudflare/src/build.rs`
- Modify: `cloudflare/src/lib.rs`

**Interfaces:**
- Consumes: `crate::crypto::{sha256_hex, constant_time_eq_hex, encrypt_secret, decrypt_secret}`, `crate::notes::can_access_build_note_without_notes_perm`, `crate::auth::authenticate`, `CHAT_ROOM` DO binding.
- Produces:
  - `pub async fn handle_build_routes(req: &mut Request, env: &Env, pathname: &str) -> Result<Option<Response>, AppError>`
  - `pub fn validate_shared_env_update(existing_is_secret: bool, requested_is_secret: bool, is_admin: bool) -> Result<(), AppError>`
  - `pub fn extract_machine_token_header_only(req: &Request) -> Option<String>`
  - `pub fn is_valid_env_key(key: &str) -> bool`
  - `pub fn clamp_max_concurrent_runs(val: Option<i64>) -> i64` (`1..=8`, default `2`)
  - `pub fn mask_and_trim_history_snippet(raw: &str, secrets: &[String]) -> String` (`<= 4096` bytes)
  - Routes (exact paths from Spec §4.2 + `GET /api/build/template/:noteId/versions` with `ETag`/`304`):
    - `GET /api/build/bootstrap` (1 `db.batch` + `futures_util::join!` DO `/online-agents`, ACL-filtered `k8sConfigs` metadata only)
    - `POST /api/build/profiles`, `PATCH /api/build/profiles/:id`, `DELETE /api/build/profiles/:id`
    - `POST /api/build/profiles/:id/pair-token`, `POST /api/build/profiles/:id/revoke-token`
    - `PUT /api/build/env/:key`, `DELETE /api/build/env/:key` (Admin only; `15s` thread-local `SHARED_ENV_CACHE` invalidated on write)
    - `PUT /api/build/k8s-configs/:configId/:envId`, `DELETE /api/build/k8s-configs/:configId/:envId` (Admin only, `<= 512 KB`, encrypted)
    - `GET /api/build/agent/k8s-material/:configId/:envId` (header-only `tnm_...` token + owner `approved` + `buildTool` + note read ACL, `Cache-Control: no-store`)
    - `POST /api/build/k8s-configs/:configId/:envId/material` (JWT + `buildTool` + note read ACL, `Cache-Control: no-store`)
    - `GET/POST /api/build/shell-commands`, `PATCH/DELETE /api/build/shell-commands/:id`, `POST /api/build/shell-commands/:id/record-run` (`<= 16 KB` cmd, max `10` history entries)
    - `GET /api/build/template/:noteId/versions` (`ETag` based on `updated_at`, returns `304 Not Modified` on match, otherwise `{ noteId, updatedAt, versionStrategy, variables }` `< 1 KB`)
    - `GET /api/build/ws`, `GET /api/build/agent/ws` (header-only `tnm_...`), `GET /api/build/template/:noteId/ws`

- [ ] **Step 1: Write failing unit tests in `cloudflare/src/build.rs` (`TC-SEC-01`, `TC-SEC-03..06`, `TC-SEC-08..09`, `TC-PERF-01..02`)**
  - `test_validate_shared_env_update_blocks_non_admin_secret_downgrade`
  - `test_machine_token_header_rejects_missing_or_bad_prefix` (also tests query-string `?token=tnm_...` is ignored)
  - `test_env_key_validation_and_concurrency_clamp`
  - `test_mask_and_trim_history_snippet_redacts_secrets_and_caps_4kb`
  - `test_versions_etag_matches_updated_at`
  - `test_shared_env_cache_ttl_and_invalidation`
- [ ] **Step 2: Run test to verify RED**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib build::tests; Pop-Location`
  - Expected: FAIL (`mod build` not found).
- [ ] **Step 3: Implement `cloudflare/src/build.rs` and register in `cloudflare/src/lib.rs`**
  - Use `Option<T>` + `#[serde(default)]` on every nullable D1 row struct field.
  - Reuse `crate::http::etag_json_response`, `json_response`, `d1_str`, `d1_i64`, `d1_opt_str`, `d1_bool`.
- [ ] **Step 4: Run full Rust test suite to verify GREEN**
  - Run: `$env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"; Push-Location cloudflare; cargo test --lib; Pop-Location`
  - Expected: PASS (0 failures, 0 warnings in new code).
- [ ] **Step 5: Commit**
  - `git add cloudflare/src/build.rs cloudflare/src/lib.rs`
  - `git commit -m "feat(build): add Cloudflare build APIs, shared env cache, K8s material ACL, and WS endpoints"`
