---
status: active
module: build
tags: [design, build, cloudflare, durable-objects, k8s, shell, android-apk]
updated: 2026-12-23
---

# Thiết kế Kỹ thuật: Build Tool v2 (Multi-Account Relay, Layout Mới, Auto-K8s, Shell/API & Android APK)

> [!NOTE]
> Tài liệu thiết kế này được lập sau khi chốt toàn bộ yêu cầu với chủ dự án:
> - **Tuỳ chọn A:** Env dùng chung toàn bộ account có quyền `buildTool`; Shell / API (`curl`) chia 2 ngăn Cá nhân & Dùng chung.
> - **Bố cục:** Bỏ cột trái 40%; hỗ trợ chuyển đổi **Dọc (Trên/Dưới)** ↔ **Ngang (2 bên)** cho vùng Service Cards & Terminal; Service Card hỗ trợ chế độ **Gọn (Compact)** ↔ **Đầy đủ (Full)**.
> - **Kubeconfig:** **Admin upload lên Cloud** dùng chung theo `(configId, envId)` (mã hoá AES-256-GCM at rest).
> - **Đồng bộ 2 máy build cùng 1 version:** Realtime WebSocket + tự check config mới nhất trước khi build + đẩy K8s idempotent (*"Ver đã đồng bộ K8s ✓"*).
> - **Kiến trúc:** Phương án 1 — tái sử dụng Cloudflare Durable Object `ChatRoomDO` (WebSocket Hibernation), 1 D1 migration `0012_build_tool_accounts_env_shell.sql`, nâng cấp `public/tool-build-agent.mjs` v2.0 (0 dependency), chống lỗi bảo mật và leak connection.

---

## 1. Mục tiêu, Phạm vi & Điều kiện Thất bại

### 1.1 Ý định & Lý do (Intent & Why)
Biến **Build Tool** (`/tools/build`) thành bảng điều khiển thống nhất xuyên suốt **PC (Desktop)** và **điện thoại Android (APK Tauri v2)**:
- Mỗi tài khoản quản lý một đội máy / profile riêng đồng bộ trên Cloudflare D1, không còn phụ thuộc `localStorage` cục bộ của từng trình duyệt.
- Giải phóng không gian màn hình trên desktop và tối ưu thao tác cảm ứng trên mobile/APK.
- Từ Android (hoặc bất kỳ trình duyệt nào) có thể bấm **Build / Quét K8s / Update K8s / chạy Shell & `curl`** trực tiếp lên **PC đang Online** của chính account đó mà không cần mở port mạng hay cài VPN/Tunnel ngoài.
- Khi 2 máy cùng thao tác trên 1 template/version, hệ thống đồng bộ realtime, tự lấy version mới nhất trước khi chạy và cập nhật K8s idempotent — không double-bump version, không restart pod thừa.
- Bổ sung công cụ **Shell & Kho API (`curl`) đã lưu** để test nhanh API nội bộ VPN/LAN qua PC Agent mà không bị chặn CORS.

### 1.2 Mục tiêu (Goals)
1. **Account-scoped Multi-Machine Profiles (D1):** 1 account có nhiều máy / nhiều profile, lưu đồng bộ `workspaceRoot` và `pathOverrides` theo `(account, profile, configId)`.
2. **Tối ưu Layout & Responsive:**
   - Gỡ cột trái cố định 40% (`lg:col-span-2` trên `grid-cols-5`).
   - Thanh điều khiển gọn trên cùng + Drawer cho K8s, Chuẩn bị (Setup) và Cài đặt profile.
   - Chuyển đổi **Dọc (Trên/Dưới)** ↔ **Ngang (2 bên)** cho 2 vùng Service Cards & Terminal.
   - Chế độ hiển thị Service Card **Gọn (Compact)** ↔ **Đầy đủ (Full)**.
   - Responsive mượt cho điện thoại & APK (sticky PC bar, bottom-sheet Terminal & K8s Drawer, touch target `>= 40px`).
3. **Android APK Sync & Remote PC Online Build:** Cập nhật APK Tauri v2 lên `v2.2.0` với toàn bộ tính năng web mới nhất; trên Android khi bấm Build/K8s/Shell sẽ chọn **PC đang Online** của account để chạy từ xa và nhận log realtime.
4. **Checkbox "Tự động đẩy K8s":** Khi bật, ngay sau bước build & push thành công, hệ thống tự động gọi cập nhật image tương ứng lên K8s (không cần bấm nút thứ 2).
5. **Tách rõ phạm vi dữ liệu:**
   - **Env dùng chung** (`build_shared_env`): mọi account có quyền `buildTool` đều dùng & cập nhật giá trị; riêng **Admin** được xoá key.
   - **Path riêng** (`WORKSPACE_ROOT`, `PATH_*`): riêng theo từng `(account, profile, configId)`.
   - **Kubeconfig / YAML dùng chung** (`build_k8s_configs`): chỉ **Admin** upload/cập nhật/xoá theo `(configId, envId)`; các profile có thể giữ override cục bộ nếu cần.
6. **Đồng bộ 2 máy build cùng 1 version (3 lớp):**
   - Lớp 1: Realtime WebSocket broadcast trạng thái đang build / version mới / trạng thái K8s đã đồng bộ.
   - Lớp 2: Tự fetch config & `sharedEnv` mới nhất từ server trước khi render lệnh build.
   - Lớp 3: Bump version đơn điệu (không double-bump) + K8s `set-image` idempotent: nếu máy sau thấy K8s đã có đúng version đó thì báo **"Ver đã đồng bộ K8s ✓"**, không báo lỗi, không PATCH đè gây restart pod.
7. **Shell & Kho API (`curl`) đã lưu:** Tab `Shell / API` với 2 ngăn **Cá nhân (theo account)** và **Dùng chung (team)**, thực thi qua PC Agent (local hoặc PC online từ xa), hỗ trợ chèn `{{ENV}}` chung & `{{PATH_*}}`, parse phản hồi HTTP cho `curl` (status, latency, headers, Pretty JSON), lưu lịch sử 10 lần chạy gần nhất (đã che secret).

### 1.3 Không thuộc phạm vi (Non-Goals)
- Không tích hợp đường hầm mạng bên thứ 3 (`cloudflared`, Tailscale, WireGuard, ngrok).
- Không lưu toàn bộ log build/terminal vào D1 (chỉ stream trực tiếp qua Durable Object WebSocket).
- Không cho phép user chưa được cấp quyền `buildTool` truy cập bất kỳ API build/k8s/shell/relay nào.
- Không hỗ trợ chia sẻ quyền điều khiển PC Agent sang tài khoản khác (mỗi PC Agent gắn chặt với `user_id` đã ghép nối).

### 1.4 Điều kiện thất bại (Anti-Goals)
- Rò rỉ Kubeconfig, Machine Token, hoặc Secret Env ra log terminal, query string URL, `localStorage` công khai, file export JSON mặc định, hoặc user không có quyền.
- Leak kết nối WebSocket, hiển thị sai trạng thái "PC Online" (ghost online), hoặc để timer / `AbortController` / tiến trình con / file temp kubeconfig mồ côi khi đóng tab, chuyển app Android sang nền, laptop sleep hoặc mạng chập chờn.
- Double-bump version template hoặc PATCH đè image giống hệt nhau gây restart pod khi 2 máy cùng build 1 version.

---

## 2. Các Phương án Kiến trúc Đã Cân nhắc

| Phương án | Cơ chế chính | Ưu điểm | Nhược điểm / Lý do chọn hoặc loại |
|---|---|---|---|
| **Phương án 1 (Đã chọn)** | Tái sử dụng `ChatRoomDO` (WebSocket Hibernation) với room `build-hub:{uid}` & `build-template:{noteId}` + 1 D1 migration `0012` + `tool-build-agent.mjs` v2.0 (0-dep outbound WS client). | Zero dependency, cài 1-click `.bat`/`.sh`, stream log `< 50ms`, nút `Stop` tức thì, **0 D1 write** cho log terminal, **không cần tạo DO class mới** trong `wrangler.toml`. | Cần chạy lại bộ cài 1-click 1 lần trên từng PC để lên Agent v2.0 hỗ trợ kết nối cloud. |
| **Phương án 2 (Loại)** | D1 Job Queue + HTTP Polling mỗi 2–3 giây từ PC Agent và Android. | Code phía Agent chỉ dùng HTTP thuần. | Tốn hàng trăm lượt ghi D1 cho mỗi build (dễ chạm giới hạn Free tier), log trễ 2–4s, nút `Stop` chậm, trạng thái Online/Offline không tức thì. |
| **Phương án 3 (Loại)** | Cloudflare Tunnel / Tailscale để Android gọi thẳng HTTP vào PC; hoặc tách DO class mới. | Không đi qua relay DO. | Phải cài & đăng nhập thêm phần mềm mạng ngoài trên cả PC và Android, dễ bị chặn bởi firewall/policy công ty; thêm DO class tăng độ phức tạp migration. |

**Quyết định:** Chọn **Phương án 1**.

---

## 3. Mô hình Dữ liệu & D1 Migration (`cloudflare/migrations/0012_build_tool_accounts_env_shell.sql`)

```sql
-- 1. Profile máy & đường dẫn riêng theo từng account
CREATE TABLE IF NOT EXISTS build_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  agent_url TEXT NOT NULL DEFAULT 'http://127.0.0.1:17420',
  shell TEXT NOT NULL DEFAULT 'auto',
  buildkit_plain INTEGER NOT NULL DEFAULT 1,
  max_concurrent_runs INTEGER NOT NULL DEFAULT 2,
  auto_deploy_k8s INTEGER NOT NULL DEFAULT 0,
  default_template_id TEXT,
  hostname TEXT,
  platform TEXT,
  machine_token_hash TEXT,
  -- Chỉ lưu Path & override K8s cục bộ theo từng configId:
  -- { [configId]: { workspaceRoot: string, pathOverrides: Record<string, string>, localK8sOverrides?: Record<string, { path?: string, sourceType?: string, namespace?: string, context?: string, token?: string }> } }
  config_bindings_json TEXT NOT NULL DEFAULT '{}',
  -- Tuỳ chọn giao diện theo account/profile: { layoutMode: 'vertical' | 'horizontal', cardDensity: 'compact' | 'full', activeNoteId?: string }
  ui_prefs_json TEXT NOT NULL DEFAULT '{}',
  is_default INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_build_profiles_user
  ON build_profiles(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_build_profiles_token_hash
  ON build_profiles(machine_token_hash);

-- 2. Kho biến Env dùng chung toàn hệ thống (mọi account có buildTool)
CREATE TABLE IF NOT EXISTS build_shared_env (
  env_key TEXT PRIMARY KEY,
  env_value TEXT NOT NULL DEFAULT '',
  is_secret INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 3. Kubeconfig / Manifest YAML / Web-API dùng chung do Admin upload (mã hoá AES-256-GCM)
CREATE TABLE IF NOT EXISTS build_k8s_configs (
  config_id TEXT NOT NULL,
  env_id TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'kubeconfig',
  file_name TEXT,
  -- Format: "v1:<iv_b64>:<ct_b64>" (AES-256-GCM).
  -- Với kubeconfig/manifest: lưu nội dung file. Với web-api: lưu Bearer Token.
  file_content_enc TEXT,
  -- Với kubeconfig/manifest: gợi ý đường dẫn file; với web-api: K8s API URL (https://...)
  file_path_hint TEXT,
  namespace TEXT,
  context TEXT,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (config_id, env_id)
);

-- 4. Thư viện lệnh Shell & API (curl) đã lưu (Cá nhân & Dùng chung)
CREATE TABLE IF NOT EXISTS build_shell_commands (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
  user_id TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  group_tag TEXT NOT NULL DEFAULT 'GENERAL',
  kind TEXT NOT NULL CHECK (kind IN ('curl', 'shell')),
  command TEXT NOT NULL,
  cwd_override TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  last_status TEXT,
  last_duration_ms INTEGER,
  last_run_at INTEGER,
  -- Tối đa 10 lần chạy gần nhất; snippet response/output đã che secret và cắt <= 4 KB mỗi entry
  history_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_build_shell_scope_user
  ON build_shell_commands(scope, user_id, updated_at DESC);
```

### Quy tắc ánh xạ & Di trú dữ liệu cũ (One-time Client Migration)
- **Tất cả cột nullable trong Rust D1 struct** dùng `Option<T>` + `#[serde(default)]` (theo `docs/wiki/runbook.md`).
- **Di trú từ `localStorage` cũ (`tool_build_agent_config_v1` / `tool_build_agent_config_v1:<uid>`):**
  - Lần đầu mở Build Tool v2 khi tài khoản có `0` profile trên cloud và có dữ liệu legacy trong `localStorage`:
    - Tự động tạo profile trên D1 và chuyển `workspaceRoot`, `pathOverrides`, `shell`, `buildkitPlain`, `maxConcurrentRuns`, `defaultTemplateId`.
    - **Không bao giờ** upload loopback `token` cục bộ lên D1 (mỗi PC sẽ ghép nối `machineToken` riêng qua 1-click).
    - Nếu phát hiện legacy `envVars` không rỗng, hiện banner cho người dùng bấm chọn **"Di trú Env sang Env dùng chung"** (chỉ chuyển key không trùng, tôn trọng trạng thái `is_secret` tự đoán theo regex `/TOKEN|SECRET|PASSWORD|PASS|KEY/i`).
- **Đánh dấu hoàn tất migration:** Lưu cờ `tool_build_cloud_migrated_v2:<uid>` cục bộ để không import lặp.

---

## 4. Backend API & Durable Object Realtime Relay

### 4.1 Bổ sung Crypto (`cloudflare/src/crypto.rs`, 0 dependency mới)
> **Ruling (2026-12-23):** Do môi trường offline không truy cập được `index.crates.io` để tải `aes-gcm`, giữ **0 dependency mới** và triển khai authenticated encryption **Encrypt-then-MAC (`HMAC-SHA256-CTR` + `HMAC-SHA256` tag)** dùng trực tiếp `sha2`, `hmac`, `subtle`, `getrandom`, `base64`, `hex` đã có trong `Cargo.lock` (hoạt động giống hệt trên cả native `cargo test --lib` và `wasm32-unknown-unknown`).
- Helper mới trong `cloudflare/src/crypto.rs`:
  - `sha256_hex(input: &str) -> String` (dùng `sha2::Sha256` + `hex`).
  - `constant_time_eq_hex(a: &str, b: &str) -> bool` (dùng `subtle::ConstantTimeEq`).
  - `derive_k8s_enc_key(secret_material: &str) -> [u8; 32]`: `SHA-256("tool-note:build-k8s:v1:enc:" || secret_material)` (và `mac_key` riêng từ `...:mac:`), trong đó `secret_material` lấy ưu tiên từ `env.secret("BUILD_K8S_ENC_KEY")`, fallback `env.secret("JWT_SECRET")`.
  - `encrypt_secret(plaintext: &str, key_material: &str) -> Result<String, AppError>`: nonce ngẫu nhiên 16 bytes qua `getrandom`, trả `"v1:<nonce_b64>:<ct_and_tag_b64>"`.
  - `decrypt_secret(ciphertext: &str, key_material: &str) -> Result<String, AppError>`: kiểm tra prefix `v1:`, verify HMAC-SHA256 tag constant-time trước khi giải mã và trả lỗi nếu tampered.

### 4.2 REST & WebSocket Endpoints (`cloudflare/src/build.rs`, đăng ký trong `lib.rs`)
Mọi endpoint (trừ endpoint Agent dùng `machineToken`) yêu cầu **JWT hợp lệ + tài khoản `approved` + quyền `FeaturePermission::BuildTool`**.

| Method & Path | Quyền / Auth | Mô tả |
|---|---|---|
| `GET /api/build/bootstrap` | JWT + `buildTool` | 1 D1 batch + query DO `/online-agents` → trả `{ profiles, sharedEnv, k8sConfigs (metadata only, lọc theo quyền đọc `configId` hoặc Admin), shellCommands, onlineAgents }`. |
| `POST /api/build/profiles` | JWT + `buildTool` | Tạo profile mới cho chính `user.uid`. |
| `PATCH /api/build/profiles/:id` | JWT + `buildTool` + Owner | Cập nhật tên, shell, `autoDeployK8s`, `maxConcurrentRuns` (clamp `1..=8`), `configBindings` (Path), `uiPrefs`. |
| `DELETE /api/build/profiles/:id` | JWT + `buildTool` + Owner | Xoá profile (giữ ít nhất 1 profile; gọi `/kick-agent` nếu đang online). |
| `POST /api/build/profiles/:id/pair-token` | JWT + `buildTool` + Owner | Sinh `tnm_<64-hex>`, lưu `sha256_hex` vào `machine_token_hash`, trả raw token **1 lần duy nhất** để Web đẩy sang Agent cục bộ `POST /api/cloud-pair`. Token cũ tự hết hiệu lực và kick socket cũ. |
| `POST /api/build/profiles/:id/revoke-token` | JWT + `buildTool` + Owner | Set `machine_token_hash = NULL` và POST `/kick-agent` tới `build-hub:{uid}`. |
| `PUT /api/build/env/:key` | JWT + `buildTool` | Validate key `^[A-Z_][A-Z0-9_]*$`, upsert giá trị/mô tả/`isSecret` vào `build_shared_env`. **Không cho phép non-admin hạ `is_secret` từ `1 → 0`** (trả `403`). Broadcast `shared_env_changed` qua DO `user-events` / `build-hub`. |
| `DELETE /api/build/env/:key` | JWT + `Admin` | Chỉ Admin được xoá key khỏi `build_shared_env`. |
| `PUT /api/build/k8s-configs/:configId/:envId` | JWT + `Admin` | Upload/cập nhật Kubeconfig/YAML/Web-API (tối đa **512 KB**); mã hoá AES-256-GCM trước khi lưu; trả metadata (không echo raw content/token). |
| `DELETE /api/build/k8s-configs/:configId/:envId` | JWT + `Admin` | Xoá cấu hình K8s dùng chung. |
| `GET /api/build/agent/k8s-material/:configId/:envId` | `Authorization: Bearer tnm_...` | Xác thực `machine_token_hash` (constant-time) + kiểm tra owner vẫn `approved` & có `buildTool` + kiểm tra quyền đọc `configId` (note ACL hoặc owner là Admin hoặc `is_shared = 1`); trả `{ fileContent, fileName, sourceType, filePathHint, namespace, context }` kèm header `Cache-Control: no-store`. Raw kubeconfig **không đi qua trình duyệt / Android**. |
| `POST /api/build/k8s-configs/:configId/:envId/material` | JWT + `buildTool` + Note Read ACL | Fallback khi máy local chưa ghép nối cloud relay hoặc khi dùng `web-api` (bắt buộc kiểm tra cùng ACL đọc `configId` như endpoint Agent ở trên, HTTPS POST, `Cache-Control: no-store`, frontend **không bao giờ** lưu `fileContent`/token vào `localStorage`/IndexedDB). |
| `GET /api/build/shell-commands` | JWT + `buildTool` | Trả danh sách lệnh `scope = 'personal' AND user_id = me` + `scope = 'shared'`. |
| `POST /api/build/shell-commands` | JWT + `buildTool` | Tạo lệnh mới (`personal` hoặc `shared`). Validate độ dài command `<= 16 KB`. |
| `PATCH /api/build/shell-commands/:id` | JWT + `buildTool` + Owner (hoặc Admin nếu `shared`) | Sửa lệnh/nhóm/pin. Lệnh `personal` chỉ owner sửa; lệnh `shared` chỉ owner hoặc Admin sửa. |
| `DELETE /api/build/shell-commands/:id` | JWT + `buildTool` + Owner (hoặc Admin nếu `shared`) | Xoá lệnh. |
| `POST /api/build/shell-commands/:id/record-run` | JWT + `buildTool` + Run ACL | Lưu metadata lần chạy (status, duration, snippet đã che secret `<= 4 KB`, tối đa 10 entry FIFO). |
| `GET /api/build/ws` | JWT (query hoặc header theo `getWsUrl`) + `buildTool` | Nâng cấp WebSocket vào `ChatRoomDO` phòng `build-hub:{user.uid}` với `X-Client-Kind: web`. |
| `GET /api/build/agent/ws` | `Authorization: Bearer tnm_...` **HEADER ONLY** | Từ chối token trên query string! Verify hash trong D1, verify owner `approved` + `buildTool`, cập nhật `last_seen_at`, nâng cấp WS vào `build-hub:{owner.uid}` với `X-Client-Kind: agent` + metadata profile (`profileId`, `machineName`, `hostname`, `platform`, `agentVersion`, `defaultShell`, `detectedShells`). |
| `GET /api/build/template/:noteId/ws` | JWT + `buildTool` + Note Read ACL | Nâng cấp WS vào `ChatRoomDO` phòng `build-template:{noteId}` để đồng bộ live trạng thái build giữa 2 máy. |

> **Quyết định kỹ thuật đề xuất (Minor):**
> - Trên `GET /api/build/ws` và `GET /api/build/template/:noteId/ws` dùng cơ chế JWT giống `events.rs` (`allow_query_token = true`) vì Browser WebSocket API không gửi được header `Authorization`. Riêng `GET /api/build/agent/ws` bắt buộc `Authorization: Bearer tnm_...` qua header (không nhận query param) để tránh lộ `machineToken` trong access log.
> - **Ghi chú về `build_shared_env` secret:** Trường `env_value` của biến có `is_secret = 1` vẫn được mã hoá AES-256-GCM at rest trong D1 (tái sử dụng `encrypt_secret`/`decrypt_secret`), giải mã khi cấp cho `bootstrap` của user có quyền `buildTool` hoặc runtime Agent; trên UI mặc định ẩn `••••••`, khi log/history/export tự động mask.

### 4.3 Giao thức Durable Object (`cloudflare/src/chat_room_do.rs`)
Mở rộng `SocketAttachment` hoàn toàn tương thích ngược (mọi field mới đều `#[serde(default)]`):
```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SocketAttachment {
    user_id: String,
    display_name: String,
    #[serde(default)] email: Option<String>,
    #[serde(default)] role: Option<String>,
    #[serde(default)] client_kind: Option<String>,       // "web" | "agent" | None (legacy chat/notes)
    #[serde(default)] profile_id: Option<String>,
    #[serde(default)] machine_name: Option<String>,
    #[serde(default)] hostname: Option<String>,
    #[serde(default)] platform: Option<String>,
    #[serde(default)] agent_version: Option<String>,
    #[serde(default)] default_shell: Option<String>,
    #[serde(default)] detected_shells: Option<Vec<Value>>,
    #[serde(default)] connected_at: Option<i64>,
}
```
Phân biệt route nội bộ trong `ChatRoomDO`:
- `GET /online-agents`: Trả JSON `{ agents: [...] }` lọc `client_kind == "agent"`.
- `POST /kick-agent`: Body `{ profileId }` — đóng ngay socket agent có `profile_id` tương ứng (`code: 4001, reason: "token_revoked"`) và phát lại `agents_online`.
- `POST /broadcast`: Giữ nguyên hành vi hiện tại (tương thích chat/notes/events).
- **Trong `build-hub:{uid}`:**
  - WebSocket deduplication: khi Agent mới kết nối cùng `profile_id`, đóng socket agent cũ (`code: 1000, reason: "replaced_by_new_connection"`) trước khi ghi attachment mới.
  - Cap `MAX_WEB_SOCKETS_PER_USER = 20`: nếu vượt quá khi web mới kết nối, đóng socket web cũ nhất (`connected_at` nhỏ nhất).
  - **Web → Agent** (yêu cầu `targetProfileId` + `originClientId`): forward JSON tới đúng socket agent mang `profile_id == targetProfileId`:
    - `build_run` (`reqId`, `originClientId`, `runId`, `cwd`, `shell`, `steps`, `env`, `allowHomeFallback`, `templateNoteId?`)
    - `build_exec` (`reqId`, `originClientId`, `runId`, `cwd`, `shell`, `command`, `env`, `parseHttpMeta?`)
    - `build_stop` (`runId`)
    - `check_paths` (`reqId`, `workspaceRoot`, `paths`)
    - `k8s_collect` (`reqId`, `envCfg`, `cloudK8sRef?`)
    - `k8s_set_image` (`reqId`, `envCfg`, `cloudK8sRef?`, `target`)
    - Nếu `targetProfileId` không online, DO trả ngược ngay cho web sender `{ type: "rpc_result", reqId, ok: false, error: "PC Agent đang Offline", code: "AGENT_OFFLINE" }`.
  - **Agent → Web** (chỉ cho phép `client_kind == "agent"` phát; forward tới mọi socket `client_kind == "web"`):
    - `build_event` (chứa `originClientId` + batch event NDJSON: `run_start`, `step_start`, `output`, `step_end`, `run_end`) — **chỉ tab có `clientId === originClientId` được thực thi side effects sau build** (`updateNoteEnvVarsSafely`, `autoDeployK8s`, `record-run`); các tab còn lại của cùng account hiển thị log live & nút `Stop` ở chế độ quan sát (*"Chạy từ thiết bị khác"*).
    - `rpc_result` (`reqId`, `ok`, `data?`, `error?`)
    - `agent_status` (`activeRuns`, `hostname`, `platform`, `version`)
  - **DO → Web** tự động khi agent connect/close/error/kick:
    - `agents_online` (`agents: [{ profileId, machineName, hostname, platform, agentVersion, defaultShell, detectedShells, connectedAt }]`).
- **Trong `build-template:{noteId}`:**
  - Theo dõi danh sách `activeBuilds` theo `buildKey = "${projectId}::${envId}"` bằng DO storage hoặc map trong bộ nhớ kết hợp **TTL cứng 30 phút** (tự động lọc bỏ entry hết hạn mỗi khi có read/write/alarm).
  - Nhận & broadcast:
    - `build_started` (`projectId`, `envId`, `versionValue`, `machineName`, `userName`, `startedAt`, `expiresAt`)
    - `build_finished` (`projectId`, `envId`, `status`, `machineName`, `userName`)
    - `template_version_updated` (Worker POST `/broadcast` sau khi update thành công note template trên D1, hoặc client notify kèm `updatedAt` để máy kia refetch)
    - `k8s_synced` (`projectId`, `envId`, `versionTag`, `syncState`: `'updated' | 'already-synced' | 'cluster-ahead'`, `machineName`, `userName`)
  - Khi kết nối mới vào `build-template:{noteId}`, DO gửi ngay `active_builds_snapshot` (đã prune entry quá 30 phút).

---

## 5. Local Build Agent v2.0 (`public/tool-build-agent.mjs`)

Giữ nguyên triết lý **1 file `.mjs` độc lập, 0 npm dependency, tương thích Node 18+**.
Cập nhật `AGENT_VERSION = '2.0.0'`.

### 5.1 Ghép nối Cloud 1-Click
- Endpoint loopback mới `POST /api/cloud-pair` (yêu cầu Bearer local token):
  - Body: `{ apiBaseUrl, machineToken, profileId, profileName }`.
  - Validate `apiBaseUrl` phải là `https://` (hoặc `http://127.0.0.1` / `http://localhost` khi dev) và `machineToken` bắt đầu bằng `tnm_`.
  - Lưu vào `~/.tool-note-build-agent.json` (`mode: 0o600`).
  - Khởi động lại outbound WebSocket relay ngay lập tức (đóng socket cũ nếu có).
- Endpoint loopback mới `POST /api/cloud-unpair`: xoá `cloud` config khỏi `~/.tool-note-build-agent.json`, đóng WS relay (`1000`).
- Bổ sung vào `GET /api/health`: `{ cloudConnected, cloudProfileId, cloudProfileName, cloudError }`.
- Cập nhật Origin allowlist: thêm `tauri://localhost`, `http://tauri.localhost`, `https://tauri.localhost`.

### 5.2 Outbound WebSocket Client (Node 18/20/22+ thuần)
- Viết hàm `createNodeWsClient(url, headers)` (~120 dòng) dùng `node:tls` / `node:http` + `node:crypto` theo chuẩn **RFC 6455** (client masking, ping/pong, text frame, fragmented frame reassembly, close frame, TLS verify mặc định `true`) — nhờ vậy header `Authorization: Bearer tnm_...` hoạt động ổn định trên **mọi phiên bản Node 18/20/22+** (không phụ thuộc flag riêng của global `WebSocket` trên Node).
- Singleton `cloudWs` + biến đếm `cloudSeq` chống race condition khi reconnect song song.
- Heartbeat: gửi `ping` mỗi `25s`; nếu không thấy `pong` trong `10s` thì `destroy()` socket và schedule reconnect.
- Reconnect backoff: exponential `2s → 4s → 8s → 16s → 30s` kèm jitter `±20%`. Nếu nhận HTTP `401`/`403` hoặc close code `4001` (`token_revoked`), dừng reconnect tự động và ghi `cloudError = "Token đã bị thu hồi — hãy ghép nối lại trên web"`.

### 5.3 Kubeconfig Direct-Pull từ Cloud
- Khi xử lý `k8s_collect` hoặc `k8s_set_image`:
  - Nếu có `localOverride` (`envCfg.path` hoặc `envCfg.fileContent` được user chỉ định cục bộ) → dùng ưu tiên.
  - Nếu có `cloudK8sRef: { configId, envId }` → Agent gọi trực tiếp `GET <apiBaseUrl>/api/build/agent/k8s-material/:configId/:envId` với `Authorization: Bearer <machineToken>`.
  - Giải mã/đọc trong bộ nhớ RAM (gọi direct K8s HTTPS API bằng `node:https`).
  - Chỉ ghi file temp `0o600` khi cần fallback sang `kubectl`; track mọi đường dẫn temp trong `Set` `activeTempFiles` và xoá chắc chắn trong `finally` + shutdown hook.

### 5.4 Idempotent K8s `set-image` (Chống race condition 2 máy)
Áp dụng cho cả `direct-api` và `kubectl` fallback (và `web-api` client):
1. GET live workload (`Deployment` / `StatefulSet` / `DaemonSet`), tìm đúng container (từ chối wildcard `*`).
2. So sánh `currentImage` / `currentTag` với `targetImage` / `targetTag` (kiểm tra cùng repository):
   - **Bằng nhau (`==`):** KHÔNG gửi PATCH. Trả `{ ok: true, alreadySynced: true, syncState: 'already-synced', workload, namespace, container, image: currentImage, transport }`.
   - **K8s đang mới hơn (`currentVer > targetVer`):** KHÔNG downgrade! Trả `{ ok: true, alreadySynced: true, syncState: 'cluster-ahead', workload, namespace, container, image: currentImage, transport }`.
   - **K8s cũ hơn (`currentVer < targetVer`):** Gửi RFC 6902 JSON Patch (`test` name + `test` image + `replace` image).
3. Nếu PATCH trả HTTP `409 Conflict` hoặc `422` (do `test` op thất bại vì máy khác vừa PATCH xong ngay tích tắc trước đó):
   - Tự **GET lại 1 lần**.
   - Nếu `currentImage === targetImage` → trả `{ ok: true, alreadySynced: true, syncState: 'already-synced', ... }`.
   - Nếu `currentVer > targetVer` → trả `{ ok: true, alreadySynced: true, syncState: 'cluster-ahead', ... }`.
   - Ngược lại trả lỗi rõ ràng kèm giá trị thực tế trên cluster.

### 5.5 Batching Log, Chạy `curl` thông minh & Shutdown an toàn
- **Output batching qua WS relay:** Gom chunk stdout/stderr mỗi `50ms` hoặc khi đủ `16 KB` / frame (thấp hơn rất nhiều so với giới hạn 1 MB message của Cloudflare DO).
- **Giới hạn đồng thời & timeout phía Agent:** `MAX_AGENT_CONCURRENT_RUNS = 12`; timeout cứng `30 phút` cho `build_run` và `2 phút` cho `build_exec` (nếu hết giờ tự kill process tree và trả `exitCode: 124`).
- **Smart `curl` parser (`parseHttpMeta: true`):** Khi user bấm chạy API loại `curl`, Agent chèn tạm `-i` / `-w` qua wrapper tạm hoặc parse stdout từ output trả về (`-i` / status line + headers + body + durationMs) **không làm thay đổi lệnh gốc đã lưu**, đồng thời che giá trị mọi secret env được truyền trong `maskedValues[]` trước khi echo dòng `$ <command>`.
- **Graceful Shutdown (`SIGINT`, `SIGTERM`, `exit`):** Đóng HTTP server, đóng `cloudWs` với code `1000`, gọi `killProcessTree` trên toàn bộ `activeRuns`, `unlinkSync` mọi file trong `activeTempFiles`.
- **Auto-start installer:** Giữ nguyên cài 1-click `.bat` (Windows hidden VBS + `HKCU\...\Run` + `toolnote-agent://`) và `.sh` (macOS/Linux), nâng cấp ghi đè version v2.0.0 và restart sạch process cũ.

---

## 6. Ma trận Bảo mật & Chống Leak Connection (Bắt buộc)

### 6.1 Bảo mật
| Hạng mục | Cơ chế phòng vệ |
|---|---|
| **RBAC server-side** | Mọi API `/api/build/*` bắt buộc `authenticate` + `approved` + `FeaturePermission::BuildTool`. Xoá `build_shared_env` và CRUD `build_k8s_configs` bắt buộc `role == "admin"`. |
| **Cô lập tài khoản** | `user_id` luôn lấy từ JWT hoặc lookup `machine_token_hash`, **tuyệt đối không tin** `userId` từ body/query client. |
| **Machine Token** | Sinh ngẫu nhiên `tnm_<64-hex>`; lưu **SHA-256 hash** trong D1; so sánh constant-time; WS Agent chỉ chấp nhận header `Authorization: Bearer tnm_...` (cấm query string); xoay/thu hồi 1-click + `/kick-agent` tức thì. |
| **Kubeconfig at-rest & in-transit** | Mã hoá **AES-256-GCM** (`v1:<iv>:<ct>`) trong D1; `bootstrap` chỉ trả metadata; PC Agent pull trực tiếp qua HTTPS `Cache-Control: no-store`; fallback web không bao giờ lưu vào `localStorage`/IndexedDB; file temp `kubectl` có mode `0o600` và xoá trong `finally`. |
| **Secret Env** | Che `••••••` trên UI, che giá trị secret khi echo `$ command` trên terminal, mask trước khi cắt snippet `<= 4 KB` lưu vào `history_json`, loại bỏ secret trên default export JSON. |
| **K8s Safety** | Chỉ cho phép đổi tag trong cùng repository, validate workload regex `(Deployment|StatefulSet|DaemonSet)/name`, cấm container wildcard `*`. |
| **Local Agent HTTP** | Bind cứng `127.0.0.1`, Origin allowlist chặt, header `X-Tool-Note-Pair: 1` cho auto-pair cục bộ, Bearer token timing-safe. |

### 6.2 Chống Leak Connection & Tài nguyên
| Tầng | Cơ chế chống leak |
|---|---|
| **Durable Object `build-hub:{uid}`** | Dùng WebSocket Hibernation (`state.accept_web_socket`); deduplicate 1 socket agent / `profileId` (đóng socket cũ `1000`); giới hạn `MAX_WEB_SOCKETS_PER_USER = 20` (evict cũ nhất); cleanup & broadcast `agents_online` trong `websocket_close` & `websocket_error`. |
| **Durable Object `build-template:{noteId}`** | `activeBuilds` có TTL cứng **30 phút**; tự prune khi connect/disconnect/event; đóng tab/agent lỗi không để nhãn "đang build" treo vĩnh viễn. |
| **PC Agent v2.0** | Singleton `cloudWs` + `cloudSeq`; ping `25s` / pong timeout `10s`; jittered backoff `2s..30s ± 20%`; dừng retry khi `401`/`403`/`4001`; `SIGINT`/`SIGTERM`/`exit` đóng WS + kill all child process trees + unlink temp files; cap `12` runs đồng thời + run timeout; batch output `50ms` / `16 KB`. |
| **Frontend `buildHubSocket.ts`** | Reference-counted singleton (tái sử dụng pattern từ `src/shared/lib/realtimeEvents.ts`); `250ms` grace timer tránh flapping StrictMode; pause/resume theo `visibilitychange` & `online` (cực kỳ quan trọng trên Android APK khi khoá màn hình); teardown ngay khi `AUTH_EXPIRED_EVENT`; `pendingRpcMap` có timeout `35s` và reject sạch toàn bộ khi socket close; mọi `fetch` có `AbortController` + `clearTimeout` trong `finally`. |
| **Memory UI** | Giữ giới hạn `MAX_TERMINAL_LINES = 4000` và tối đa `10` finished tabs; flush log qua `requestAnimationFrame`. |

---

## 7. Thiết kế UX/UI & Luồng Nghiệp vụ

### 7.1 Bố cục Mới & Responsive (Bỏ cột trái 40%)
```text
┌────────────────────────────────────────────────────────────────────────────┐
│ Build Tool │ [Build] [Shell/API] [Cấu hình] [Env] [Agent] │ Template ▾ [+] │
├────────────────────────────────────────────────────────────────────────────┤
│ [● PC: Máy Cty (Online) ▾] │ Root: C:\Work\a1 [✓] │ [☑ Tự đẩy K8s]         │
│ [K8s (2 lệch)] [Chuẩn bị] [⚙]        [Cards: Gọn|Đầy đủ] [Dọc|Ngang 2 bên] │
├────────────────────────────────────────────────────────────────────────────┤
│ [Tất cả] [FE] [BE] [Tìm nhanh...]                                          │
│                                                                            │
│  Chế độ DỌC:  Lưới Service Cards 100% (1/2/3 cột) → Terminal phía dưới    │
│  Chế độ NGANG: Trái 7/12 Service Cards cuộn độc lập │ Phải 5/12 Terminal  │
└────────────────────────────────────────────────────────────────────────────┘
```
- **Chế độ Card:**
  - **Gọn (Compact):** 1–2 dòng tối giản — tên project, badge loại/nhóm, tag hiện tại → dự kiến + badge K8s nhỏ, nút Build từng env & Combo + menu `⋯` (Copy lệnh, Xem lệnh, Override path).
  - **Đầy đủ (Full):** Như card hiện tại (pill từng env kèm `+/-` tăng giảm nhanh, nút Update K8s riêng, xem lệnh inline).
- **Chế độ Bố cục (`layoutMode`):**
  - **Dọc (Trên / Dưới):** Lưới Service Cards 100% chiều rộng (`sm:grid-cols-2 xl:grid-cols-3`), Terminal bên dưới (thu gọn/mở rộng được).
  - **Ngang (2 bên):** Trên `lg+` chia `grid-cols-12` (7 cột Service Cards có scroll riêng, 5 cột Terminal sticky bên phải bám chiều cao viewport). Trên màn hình `< lg` tự động stack dọc để không bị chật.
- **Drawer trượt (slide-over trên Desktop, bottom-sheet trên Mobile/APK):**
  - **Drawer K8s / YAML:** Quản lý file Kubeconfig dùng chung (Admin upload/xoá) + override cục bộ theo profile + nút Quét từng env / Quét tất cả + mở modal đối chiếu & lịch sử rollback.
  - **Drawer Chuẩn bị (Setup):** Các lệnh setup 1 lần (`docker login`, git submodule...).
  - **Popover Cài đặt (`⚙`):** Đổi/tạo/xoá profile nhanh, quy tắc nâng version, giới hạn terminal chạy đồng thời.
- **Lưu preference:** `layoutMode` và `cardDensity` lưu vào `build_profiles.ui_prefs_json` (và mirror tạm `localStorage` để không giật layout lúc F5).

### 7.2 Luồng Checkbox "Tự động đẩy K8s"
- Lưu theo từng profile (`build_profiles.auto_deploy_k8s`, mặc định `false`).
- Khi bấm **Build / Combo**:
  1. Kích hoạt theo từng `completedEnv` ngay khi bước push của env đó kết thúc với `exitCode === 0` (đồng nhất với cơ chế `completedEnvs` hiện tại của `BuildToolPage.tsx` — ví dụ combo tuần tự `SIT → UAT`, nếu `SIT` push thành công còn `UAT` lỗi thì `SIT` vẫn được cập nhật version & tự đẩy K8s sạch, còn `UAT` **tuyệt đối không** đẩy K8s và **không** bump version):
     - Cập nhật version template an toàn (xem 7.3).
     - Nếu `autoDeployK8s` đang **tick**: tìm image/workload khớp của `(project, env)` (từ kết quả quét cache; nếu chưa có cache thì tự chạy `k8s_collect` nhanh cho đúng env đó trước).
     - Nếu tìm thấy duy nhất 1 workload khớp → tự gọi `k8s_set_image` (idempotent!) với tag vừa build.
     - Ghi log `k8s-deploy` snapshot (nếu thực sự patch) hoặc hiện toast thông tin:
       - `updated` → `Đã tự đẩy K8s: <workload> → <tag> ✓`
       - `already-synced` → `Ver <tag> đã đồng bộ K8s ✓ (không patch lại)`
       - `cluster-ahead` → `K8s đang chạy bản mới hơn (<k8sTag>), bỏ qua tự đẩy để tránh hạ ver!`
     - Nếu không tìm thấy workload hoặc khớp nhiều hơn 1 workload → không tự đoán; hiện toast cảnh báo + nút mở Drawer K8s để người dùng chọn tay.
  2. Chỉ tab khởi chạy (`originClientId`) thực hiện tự đẩy K8s để tránh gọi trùng từ nhiều thiết bị đang mở cùng account.

### 7.3 Luồng Đồng bộ 2 Máy Build Cùng 1 Version (3 Lớp)
1. **Lớp 1 — Nhận biết Realtime (`build-template:{noteId}` WS):**
   - Khi Máy A bấm build `FE SIT` với `v1.0.5`, card trên Máy B hiện badge live: `💻 Máy A đang build SIT (v1.0.5)...` (không khoá cứng nút bấm, vẫn cho user quyết định).
   - Khi Máy A cập nhật version template hoặc đẩy K8s xong, Máy B nhận event tức thì → tự refresh template & cập nhật badge K8s mà không cần F5.
2. **Lớp 2 — Pre-build Fresh Check (Trước khi chạy lệnh):**
   - Ngay khi user bấm Build (local hoặc từ Android), client gọi nhanh `getNote(activeNoteId, { bypassCache: true })` + fetch `sharedEnv` mới nhất nếu cache quá `5s`.
   - Nếu user **chưa override tay** trên card và phát hiện version trên server **đã tăng** so với UI đang hiển thị → tự tính lại version kế tiếp từ bản mới nhất, cập nhật UI và hiện toast `"Đã tự cập nhật config mới nhất trước khi build (SIT: 1.0.5 → 1.0.6)"`.
   - Nếu user **đã override tay** (`varOverrides[key]`): ưu tiên giữ giá trị override của user nhưng hiện cảnh báo toast nếu server vừa tăng version.
3. **Lớp 3 — Monotonic Version Bump & Idempotent K8s:**
   - Khi bước build thành công, `updateNoteEnvVarsSafely` dùng **OCC `expectedUpdatedAt`** + kiểm tra đơn điệu:
     - Với **tag số** (`compareVersions` trả số): nếu server đã có `serverVal >= savedValue` (do máy khác vừa nâng trước) → giữ nguyên `serverVal`, **không double-bump**.
     - Với **tag không phải số** (`compareVersions` trả `null`, ví dụ `sha-abc123` hoặc `rc1`): chỉ kiểm tra khớp chuỗi chính xác, không tự động `+1` và không tự so sánh hơn/kém.
   - Nếu 2 máy cùng build & push cùng `v1.0.5`: máy đẩy K8s sau gọi `k8s_set_image` → gặp nhánh `already-synced` (hoặc sau retry HTTP `409`) → chỉ hiện **`"Ver 1.0.5 đã đồng bộ K8s ✓"`**, không báo lỗi đỏ và không PATCH đè.

### 7.3.1 Trường hợp Build xong Huỷ / Chưa Xoá Version / Hoàn tác & Mất kết nối giữa chừng
- **Case 1 — Huỷ giữa chừng (Abort / Stop khi đang `docker build` hoặc `docker push`, hoặc lỗi mạng):**
  - `completesEnv` chưa đạt `exitCode === 0` → tuyệt đối **KHÔNG** bump version template, **KHÔNG** đẩy K8s, **KHÔNG** ghi `recentBuild`.
- **Case 2 — Build xong nhưng Huỷ / Muốn Hoàn tác version (`Cancel / Revert Version`):**
  - Ngay sau khi build xong (hoặc khi card đang ở trạng thái `Chờ deploy` / `pending-deploy`), hiển thị nút **Hoàn tác ver (`<previousValue>`)** bên cạnh **Update K8s**.
  - Khi bấm hoàn tác:
    1. Ghi snapshot log `action: 'build-cancel-revert'` **trước khi** ghi đè.
    2. Gọi `revertNoteEnvVarSafely(noteId, varKey, previousValue, expectedUpdatedAt)` với cờ `forceRevert: true` (cho phép hạ version có chủ đích, bỏ qua monotonic guard).
    3. Xoá `recentBuild` của `(noteId, varKey)` và broadcast `template_version_updated { reason: 'revert', varKey, previousValue, nextValue }` qua `build-template:{noteId}` tới toàn bộ các máy khác.
- **Case 3 — Build xong nhưng CHƯA delete/revert version và CHƯA đẩy K8s (Pending Deploy tồn đọng):**
  - K8s check phân loại chính xác là `pending-deploy` (`Chờ deploy`), cung cấp 2 thao tác nhanh: **Update K8s ngay** (đẩy bản đã build sẵn mà không cần build lại) hoặc **Hoàn tác về ver cũ**.
  - **Pre-build Un-deployed Version Guard:** Nếu user bấm **Build mới** cho một `(project, env)` đang có bản vừa build chưa deploy K8s (`recentBuild` còn hiệu lực hoặc K8s scan mới nhất là `pending-deploy`), hiện hộp thoại xác nhận rõ 3 hướng:
    1. **Đẩy K8s bản đã build (`1.0.5`)**
    2. **Build bản mới (`1.0.6`)**
    3. **Hoàn tác ver về `1.0.4` rồi build lại `1.0.5`**
    → Tránh tạo hàng loạt tag rác chưa từng deploy.
- **Case 4 — Máy A build xong `1.0.5` rồi Huỷ/Revert về `1.0.4` khi Máy B đang mở màn hình hoặc chuẩn bị build:**
  - Máy B nhận realtime `template_version_updated (reason: 'revert')` → lập tức cập nhật UI về `1.0.4`.
  - Nếu WS của Máy B bị lỡ, **Pre-build Fresh Check** (`GET /api/build/template/:noteId/versions`) lấy `1.0.4` mới nhất trước khi chạy.
  - Nếu Máy B đang build `1.0.5` song song rồi xong sau khi Máy A vừa revert về `1.0.4`: Máy B push `1.0.5` thành công → `updateNoteEnvVarsSafely` dùng `expectedUpdatedAt` phát hiện server bị sửa trong lúc chạy → retry đọc bản mới nhất (`1.0.4`), nâng lên `1.0.5` hợp lệ và nếu `autoDeployK8s` bật sẽ đẩy `1.0.5` lên K8s đồng bộ sạch.
- **Case 5 — Combo build nhiều env bị huỷ giữa chừng (`SIT` xong, `UAT` bị Stop/lỗi):**
  - `SIT` giữ cập nhật (và có nút Hoàn tác riêng cho `SIT`); `UAT` không bump version, không đẩy K8s.
- **Case 6 — Huỷ lúc đang ở hàng đợi (`queued` → `Huỷ chờ`):**
  - Gỡ khỏi queue, không phát `build_started`, không chạm version/K8s.
- **Case 7 — Mất mạng / Khoá màn hình Android khi PC đang build dở:**
  - PC Agent **KHÔNG** huỷ tiến trình build khi điện thoại mất sóng.
  - Agent giữ ring buffer **500 dòng log cuối + trạng thái run** trong RAM trong **10 phút** (`recentRunBuffers`, tối đa `20` run).
  - Khi Android/Web kết nối lại `build-hub:{uid}`, client gửi `run_attach` và nhận lại trọn vẹn log & trạng thái kết quả (nếu `run_end` xảy ra lúc client offline, Agent lưu `pendingCompletion` để client reconnect nhận ngay `run_end` và hoàn tất).

### 7.4 Tab `Env` (Tách rõ Dùng chung vs Path riêng)
- **Phần 1 — Env Dùng Chung (Tất cả Account có `buildTool`):**
  - Nhóm 1A: Biến version/cấu hình thuộc Template đang mở (giữ nguyên tính năng +/- số, rename key).
  - Nhóm 1B: Bảng `build_shared_env` toàn hệ thống (thêm/sửa key, toggle `is_secret` ẩn/hiện, mô tả, tìm kiếm; **Admin** có nút xoá).
- **Phần 2 — Path Riêng Theo Profile (`<Profile Name>` — Account hiện tại):**
  - Bảng `WORKSPACE_ROOT` và các biến `PATH_*` theo từng dự án của cấu hình đang mở (giống hiện tại nhưng đồng bộ lên D1 `config_bindings_json`).
- **Thứ tự ưu tiên khi nội suy `{{KEY}}` (cao → thấp):**
  1. Override tay tại card lúc build
  2. Biến Template đang mở
  3. Biến Path của Profile (`WORKSPACE_ROOT`, `PATH_*`)
  4. Biến Env Dùng Chung (`build_shared_env`)

### 7.5 Tab `Shell / API` (`BuildShellTab.tsx`)
- **Cột trái (Danh sách đã lưu):**
  - Segmented tab: **Cá nhân** | **Dùng chung**.
  - Ô tìm kiếm, lọc nhóm/tag, ghim (pin), badge `CURL GET/POST/PUT/DELETE` hoặc `SHELL`, trạng thái lần chạy cuối (`200 · 142ms` / `exit 0` / lỗi).
  - Nút **Chạy ngay** (1-click) trên từng item.
- **Cột phải (Trình soạn thảo & Kết quả):**
  - Chọn **Ngăn lưu** (`Cá nhân` / `Dùng chung`), tên, nhóm, loại (`curl` / `shell`).
  - Editor lệnh đa dòng (hỗ trợ cả nối dòng `\` Bash và `^` Windows CMD/PowerShell).
  - Thanh chip chèn nhanh `{{ENV}}` (shared env) & `{{PATH_*}}` (profile path).
  - Chọn **PC thực thi** (Local / PC Online) + thư mục `cwd`.
  - **Khu vực kết quả:**
    - Với `curl`: thanh tổng quan **HTTP Status badge** (`2xx` xanh / `4xx` vàng / `5xx` đỏ) + **Thời gian (ms)** + **Kích thước**, kèm 3 sub-tab: `Body (Pretty JSON)` | `Headers` | `Raw Output`.
    - Với `shell`: hiển thị output ANSI giống terminal.
  - **Lịch sử 10 lần chạy gần nhất** (thời gian, PC chạy, status, latency, snippet đã mask secret).
  - Tích hợp từ Terminal chính: nút **"Lưu lệnh"** cạnh thanh quick-command để lưu nhanh 1 câu lệnh/curl vừa test vào kho.

### 7.6 Android APK (`src-tauri/` & `DownloadAppPage.tsx`)
- Helper `isMobileOrTauriAndroid()` nhận diện WebView Android / màn hình hẹp không có localhost agent → tự bỏ qua probe `http://127.0.0.1:17420`, kết nối thẳng `build-hub:{uid}` WS.
- Thanh ghim đầu màn trên Mobile: hiện PC đang chọn (`● Máy Cty · Online` hoặc `Không có PC online`).
- Khi bấm **Build / Quét K8s / Update K8s / Chạy Shell/API**:
  - Nếu chưa chọn PC hoặc PC đang chọn bị Offline → tự bật **Modal chọn PC đang Online** (hiển thị tên profile, hostname, OS, shell, số task đang chạy).
  - Khi chọn xong → gửi lệnh ngay qua WS relay và mở **Bottom-Sheet Terminal** stream log realtime.
- Nâng `src-tauri/tauri.conf.json` `version` lên `2.2.0`; cập nhật `src/app/pages/DownloadAppPage.tsx` phản ánh đầy đủ tính năng mới; build lại `dist/` và `Tool-debug.apk`.

### 7.7 Chiến lược Tối ưu Tốc độ 1000x (Performance Architecture)
- **P1 — Single-Shot Bootstrap & SWR Local Cache (`< 16ms` FCP):** `GET /api/build/bootstrap` gom toàn bộ D1 queries trong 1 `db.batch([...])` chạy song song (`futures_util::join!`) với DO `/online-agents` (1 RTT thay vì 6 RTT). Frontend cache metadata không nhạy cảm (`profiles`, non-secret `sharedEnv`, `k8sConfigs` metadata, `shellCommands`) trong IndexedDB/memory → mở `/tools/build` render tức thì `< 16ms`, refresh nền không giật.
- **P2 — Ultra-Fast Pre-Build Version Check (`< 15ms`, ~300 bytes / `304 Not Modified`):** Endpoint mới `GET /api/build/template/:noteId/versions` kèm `ETag` (`updatedAt`) chỉ đọc `updated_at` & parse biến version (~300B thay vì 100 KB full note + 30 history). Nếu WS đồng bộ gần nhất trùng `ETag` → server trả `304 Not Modified` (0 bytes body!).
- **P3 — Worker Thread-Local Cache cho `build_shared_env` (15s TTL) + Covering Indexes:** Giảm D1 reads gần như về 0 cho các lượt pre-build check và bootstrap liên tục; invalidate ngay lập tức khi `PUT`/`DELETE`.
- **P4 — K8s API Turbo trên Local Agent:**
  - Tái sử dụng `https.Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 30000 })` cho mọi call Direct K8s API (bỏ TLS handshake lặp lại → nhanh gấp 5–10x).
  - Cache kết quả parse Kubeconfig (CA/cert/key/contexts) trong RAM theo `SHA-256` (LRU tối đa `16` entry) — không re-parse YAML & decode base64 mỗi lần quét.
  - **Auto-K8s Targeted Fast-Path:** Khi `workload`, `namespace`, `container` đã biết từ cache scan, bỏ qua quét toàn cluster và gọi thẳng `GET + PATCH` 1 workload duy nhất (~80ms thay vì 3–5s!).
- **P5 — Terminal 60fps Zero-Jank:** Agent batch output `50ms / 16 KB`; Frontend flush qua `requestAnimationFrame` + `MemoTerminalLine` cache + giới hạn `MAX_TERMINAL_LINES = 4000`, tránh re-diff React khi Docker xuất hàng chục nghìn dòng log trên Android.
- **P6 — Optimistic 0ms UI + Debounced Sync (`250ms`):** Mọi thao tác UI (`layoutMode`, `cardDensity`, `autoDeployK8s`, `pathOverrides`, đổi profile) phản hồi 0ms và gom ghi D1 sau `250ms`.
- **P7 — Code Splitting & Render Isolation:** `React.lazy` cho `BuildStructuredEditor`, `BuildShellTab`, `LocalAgentTab`, `K8sCheckPanel` Modal; `React.memo` cho `BuildTargetCard` và `BuildTopControlStrip` với callback ổn định để cập nhật 1 card live badge không làm re-render 20 card còn lại.

---

## 8. Các Quyết định Kỹ thuật Đã Chốt Sau Builder Check
*(Các điểm đã được rà soát để lập kế hoạch không phải đoán — bạn có thể phản hồi chỉnh sửa nếu muốn đổi)*

1. **ACL cho user chỉ có `buildTool = true` (`notes = false`) & `build_k8s_configs`:**
   - *Quyết định kỹ thuật đề xuất:* Bổ sung kiểm tra `configId` note read ACL trên cả `GET /api/build/bootstrap` (lọc `k8sConfigs` metadata), `GET /api/build/agent/k8s-material/:configId/:envId`, và `POST /api/build/k8s-configs/:configId/:envId/material`. Với `notes.rs`, mở quyền đọc/list/patch tối thiểu cho các bản ghi `type = 'build'` đối với user có `FeaturePermission::BuildTool` (vẫn giữ chặt owner/edit share ACL, Admin vẫn là người duy nhất tạo/sửa cấu trúc/xoá template `type = 'build'`).
2. **Phạm vi lưu `versionStrategy` (`bump-then-build` vs `build-then-bump`):**
   - *Quyết định kỹ thuật đề xuất:* Lưu **`versionStrategy` chung trên chính Build Template** (`BuildTemplateSchema.versionStrategy`, mặc định `'bump-then-build'`) thay vì theo profile máy — đảm bảo 2 máy cùng build 1 template luôn thống nhất cùng 1 quy tắc tăng version.
3. **Chủ sở hữu duy nhất của side effects sau build & Transport trên Desktop:**
   - *Quyết định kỹ thuật đề xuất:* Gắn `originClientId` vào mọi lệnh `build_run`/`build_exec` qua `ChatRoomDO`. **Chỉ tab khởi chạy (`clientId === originClientId`)** chạy `updateNoteEnvVarsSafely`, `autoDeployK8s`, và `record-run`. Các tab khác cùng account chỉ nhận stream log & nút `Stop` ở chế độ quan sát. Trên Desktop, khi Local Agent đã ghép nối cloud thì đi thống nhất qua WS relay (`build-hub:{uid}`); loopback HTTP (`127.0.0.1:17420`) chỉ dùng cho health probe ban đầu, 1-click `POST /api/cloud-pair`, và fallback khi mất kết nối cloud.
4. **Hỗ trợ `web-api` K8s config trên Cloud:**
   - *Quyết định kỹ thuật đề xuất:* Hỗ trợ trong `build_k8s_configs` với `source_type = 'web-api'` (`file_path_hint` lưu API URL, `file_content_enc` lưu Bearer Token mã hoá AES-256-GCM). Khi chạy qua PC Agent, Agent tự pull URL + token về gọi trực tiếp (tránh CORS/VPN). `localK8sOverrides` vẫn hỗ trợ override cục bộ không đồng bộ nếu cần.
5. **Thứ tự `autoDeployK8s` trên Combo build tuần tự bị lỗi giữa chừng:**
   - *Quyết định kỹ thuật đề xuất:* Kích hoạt theo từng `completedEnv` ngay khi bước push của env đó exit `0` (khớp cơ chế `completedEnvs` hiện có) — nếu `SIT` xong và `UAT` lỗi thì `SIT` vẫn được đẩy K8s sạch, còn `UAT` không đẩy và không bump.
6. **Chống hạ cấp `is_secret` trên `build_shared_env`:**
   - *Quyết định kỹ thuật đề xuất:* Chỉ **Admin** được đổi `is_secret` từ `1 → 0`; backend trả `403` và UI khoá toggle nếu user thường cố hạ cờ secret.

---

## 9. Những Gì Để Lại Cho Người Triển Khai (Explicit Discretion)
- Tên class Tailwind chi tiết, khoảng cách spacing, icon Lucide cụ thể (giữ đồng bộ design token `canvas`, `hairline`, `primary`, `ink` hiện có).
- Cách tách hàm helper nội bộ trong `cloudflare/src/build.rs` và `src/tools/build/` (tuân thủ `docs/wiki/conventions.md`, tránh over-abstraction/boilerplate).
- Bố trí unit test cụ thể (`cloudflare/src/build.rs` `#[cfg(test)]` cho crypto/ACL/token hash/idempotent logic; `scripts/build-tool-v2.test.mjs` cho agent WS client, idempotent K8s, curl parser, migration, secret masking).
- Thứ tự chia phase trong kế hoạch thực thi (`writing-plans`), khuyến nghị:
  1. D1 Migration + Rust Crypto + Worker API & DO Relay (`cargo test --lib`).
  2. Local Build Agent v2.0 + Unit Tests (`node --test`).
  3. Frontend Client Sync + Hub Socket + Layout/Card/Drawer Overhaul + Auto-K8s + 2-Machine Sync + Env Tab + Shell/API Tab (`npm.cmd run build`).
  4. Android APK v2.2.0 Build + Download Page Update + Deploy (`wrangler`).

---

## 10. Ma trận Test Cases Đầy đủ (43 Test Cases)

### Nhóm A — Nhiều người / Nhiều máy cùng build (`TC-CONC-01` .. `TC-CONC-12`)
| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| `TC-CONC-01` | 2 máy (Account A & B) cùng mở template ở `v1.0.4`; Máy A build xong trước (`1.0.5`). | Máy B nhận realtime `template_version_updated`, tự nhảy UI lên `1.0.5`. |
| `TC-CONC-02` | Máy B mất WS (đang mở tab cũ `1.0.4`), bấm Build. | Pre-build fresh check (`/versions`) tự cập nhật lên `1.0.5` → build ra `1.0.6` (không đè `1.0.5` của Máy A). |
| `TC-CONC-03` | 2 máy bấm Build cùng 1 tích tắc cùng tag `1.0.5` (`bump-then-build`). | Máy A lưu template `1.0.5` & đẩy K8s `1.0.5`; Máy B xong sau thấy template đã `1.0.5` (không double-bump thành `1.0.6`) và đẩy K8s nhận `already-synced` → `"Ver 1.0.5 đã đồng bộ K8s ✓"`. |
| `TC-CONC-04` | 2 máy cùng build `1.0.5` và gọi K8s PATCH cùng 1 millisecond. | Máy B gặp HTTP `409`/`422` từ RFC 6902 `test` op → Agent tự re-GET 1 lần, thấy K8s đã là `1.0.5` → trả `already-synced` (không báo lỗi đỏ). |
| `TC-CONC-05` | Máy B build chậm `1.0.5` xong sau khi Máy A đã build & đẩy `1.0.6` lên K8s. | Máy B không hạ ver template (`monotonic` guard giữ `1.0.6`) và K8s `set-image` trả `cluster-ahead` (không downgrade cluster về `1.0.5`). |
| `TC-CONC-06` | 2 máy cùng chạy chế độ `build-then-bump` ở `1.0.4`. | Cả 2 build `1.0.4` và đều muốn lưu `1.0.5`; máy sau gặp server đã `1.0.5` → không bump lố lên `1.0.6`, K8s trả `already-synced`. |
| `TC-CONC-07` | User A & B cùng build 2 service khác nhau (`portal-fe` & `portal-be`) trên cùng 1 template cùng lúc. | Máy sau gặp `409 NOTE_CONFLICT` do `expectedUpdatedAt` lệch → tự retry re-read fresh note + merge riêng `varKey` của mình, không mất cập nhật của người kia. |
| `TC-CONC-08` | User tự chỉnh tay override tag (`varOverrides`) trên card rồi bấm Build khi server vừa tăng version. | Tôn trọng override tay nhưng hiện cảnh báo toast rõ ràng. |
| `TC-CONC-09` | Tag không phải số (ví dụ `sha-a1b2c3` / `rc-hotfix`). | Chỉ so khớp chuỗi chính xác, không auto `+1`, không lỗi `NaN`. |
| `TC-CONC-10` | Android kích hoạt build trên PC A khi PC A cũng đang mở trình duyệt cùng account. | Chỉ Android (`originClientId`) chạy auto-bump & auto-K8s (không chạy trùng 2 lần); tab PC A xem live & bấm Stop được. |
| `TC-CONC-11` | Badge live `"💻 Máy A đang build SIT (v1.0.5)..."` trên Máy B. | Hiện khi A bắt đầu và tự biến mất ngay khi A kết thúc; nếu A mất điện/crash thì tự xoá sau TTL 30 phút. |
| `TC-CONC-12` | Nhất quán `versionStrategy` giữa 2 máy. | Không thể xảy ra lệch strategy vì `versionStrategy` đồng bộ chung trên Template Schema. |

### Nhóm B — Build xong Huỷ / Chưa xoá Version / Hoàn tác / Mất sóng (`TC-CANCEL-01` .. `TC-CANCEL-08`)
| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| `TC-CANCEL-01` | Bấm **Stop/Huỷ** giữa bước `docker build` hoặc `docker push`. | `exitCode != 0`, `completedEnvs = []` → KHÔNG bump version, KHÔNG đẩy K8s, KHÔNG ghi `recentBuild`. |
| `TC-CANCEL-02` | Huỷ lệnh đang trong hàng đợi (`queued` → `Huỷ chờ`). | Gỡ khỏi queue, không phát `build_started`, không chạm version/K8s. |
| `TC-CANCEL-03` | Combo tuần tự `SIT → UAT`: `SIT` push thành công (`exit 0`), `UAT` bị Stop/lỗi. | Chỉ `SIT` được bump version & auto-deploy K8s (nếu bật); `UAT` giữ nguyên version cũ và không đẩy K8s. |
| `TC-CANCEL-04` | Build xong `1.0.5` (chưa đẩy K8s) → bấm **Hoàn tác ver (`1.0.4`)**. | Lưu log `build-cancel-revert`, hạ version template về `1.0.4` (`forceRevert: true`), xoá `recentBuild`, broadcast realtime tới máy khác. |
| `TC-CANCEL-05` | Build xong `1.0.5` nhưng chưa xoá/hoàn tác version và chưa đẩy K8s. | K8s check báo `pending-deploy` (`Chờ deploy`), KHÔNG báo nhầm `Nghi revert`. |
| `TC-CANCEL-06` | Đang có bản `1.0.5` `pending-deploy` chưa đẩy K8s mà user bấm Build mới. | Hộp thoại Pre-build Guard hiện rõ 3 lựa chọn (Đẩy K8s `1.0.5` / Build mới `1.0.6` / Hoàn tác về `1.0.4` rồi build lại `1.0.5`). |
| `TC-CANCEL-07` | Máy A build xong `1.0.5` rồi hoàn tác về `1.0.4`; ngay sau đó Máy B bấm Build. | Pre-build Fresh Check lấy `1.0.4` mới nhất và build lại đúng `1.0.5` (không nhảy cóc lên `1.0.6`). |
| `TC-CANCEL-08` | Android kích hoạt build trên PC A rồi khoá màn hình / rớt mạng 2 phút. | PC A vẫn chạy build tới khi xong, giữ ring buffer 500 dòng / 10 phút; khi Android mở lại tự `run_attach` nhận đủ log & trạng thái hoàn tất. |

### Nhóm C — Bảo mật & Phân quyền (`TC-SEC-01` .. `TC-SEC-10`)
| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| `TC-SEC-01` | User không có `buildTool` gọi mọi endpoint `/api/build/*`. | `403 Forbidden`. |
| `TC-SEC-02` | User chỉ có `buildTool = true, notes = false`. | Đọc/patch được template `type = 'build'` có share edit, nhưng bị `403` khi gọi `GET /api/notes` thông thường. |
| `TC-SEC-03` | Non-admin gọi `PUT/DELETE /api/build/k8s-configs/...`, `DELETE /api/build/env/:key`, hoặc hạ `is_secret: 1 → 0`. | `403 Forbidden`. |
| `TC-SEC-04` | User A thao tác `build_profiles`, `personal` shell commands, hoặc `build-hub` của User B (IDOR). | `403`/`404`, cô lập tuyệt đối. |
| `TC-SEC-05` | `GET /api/build/agent/ws?token=tnm_...` (token trong query string). | Từ chối `401`; chỉ chấp nhận `Authorization: Bearer tnm_...` qua header. |
| `TC-SEC-06` | `POST /api/build/profiles/:id/revoke-token`. | Xoá hash trong D1, DO kick socket agent (`4001`), agent dừng reconnect tự động. |
| `TC-SEC-07` | Lưu trữ mã hoá `build_k8s_configs` & secret `build_shared_env`. | Ciphertext `v1:<iv>:<ct>`; giải mã roundtrip khớp, sửa 1 byte bị từ chối; `bootstrap` không trả raw `fileContent`. |
| `TC-SEC-08` | Gọi `GET /api/build/agent/k8s-material/:configId/:envId` hoặc `POST .../material` không có quyền đọc `configId`. | `403 Forbidden`. |
| `TC-SEC-09` | Giá trị biến `is_secret = 1`. | Bị che trong dòng `$ command` terminal, trong `history_json` (snippet `<= 4 KB`), và bị loại khỏi file export JSON mặc định. |
| `TC-SEC-10` | K8s `set-image` với repository khác, container wildcard `*`, hoặc tên workload không hợp lệ. | Từ chối với lỗi rõ ràng. |

### Nhóm D — Chống Leak Connection & Tài nguyên (`TC-LEAK-01` .. `TC-LEAK-08`)
| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| `TC-LEAK-01` | PC Agent kết nối lại cùng `profileId`. | DO đóng socket cũ `1000`, `agents_online` chỉ có đúng 1 entry. |
| `TC-LEAK-02` | Mở 25 tab web cùng account. | DO giới hạn `20` socket, đóng 5 socket cũ nhất. |
| `TC-LEAK-03` | Đóng/mất mạng PC Agent. | `websocket_close` cập nhật `agents_online` loại PC ngay lập tức. |
| `TC-LEAK-04` | Agent ping 25s / pong timeout 10s (blackhole TCP). | Agent tự `destroy()` socket và backoff reconnect (`2s..30s ± 20%`). |
| `TC-LEAK-05` | Agent nhận `SIGTERM` khi có run đang chạy + temp kubeconfig. | Giết toàn bộ process tree con, xoá sạch file temp `0o600`, đóng WS `1000`. |
| `TC-LEAK-06` | Output spam 50,000 dòng / 5 MB. | Agent gom chunk `<= 16 KB` mỗi `50ms`, UI giữ cap `4000` dòng không OOM. |
| `TC-LEAK-07` | Frontend `buildHubSocket.ts` mount/unmount StrictMode, `AUTH_EXPIRED_EVENT`, `document.hidden`. | `250ms` grace timer giữ nguyên 1 socket; đóng/tạm dừng sạch, `pendingRpcMap` reject sạch khi disconnect hoặc quá `35s`. |
| `TC-LEAK-08` | Quá `MAX_AGENT_CONCURRENT_RUNS = 12` hoặc vượt run timeout. | Từ chối rõ ràng / kill tiến trình (exit `124`) và luôn giải phóng khỏi `activeRuns` trong `finally`. |

### Nhóm E — Tối ưu Tốc độ (`TC-PERF-01` .. `TC-PERF-05`)
| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| `TC-PERF-01` | `GET /api/build/template/:noteId/versions` với `If-None-Match` trùng `updatedAt`. | Trả `304 Not Modified` (0 bytes), và `< 1 KB` khi có thay đổi. |
| `TC-PERF-02` | `build_shared_env` thread-local cache `15s`. | Hit không query lại D1 trong `15s`, invalidate tức thì sau `PUT`/`DELETE`. |
| `TC-PERF-03` | Agent Kubeconfig parse cache (LRU `16`). | Hit trên lần gọi thứ 2 với cùng SHA-256 (không parse lại YAML). |
| `TC-PERF-04` | Auto-K8s targeted fast-path. | Bỏ qua `k8s_collect` toàn cluster khi workload/ns/container đã có trong cache. |
| `TC-PERF-05` | Smart `curl` parser. | Tách chính xác HTTP status, latency, headers, Pretty JSON và chuẩn hoá nối dòng `\` / `^` trong `< 2ms`. |
