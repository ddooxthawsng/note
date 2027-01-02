---
status: done
module: agent-workspace
updated: 2027-01-02
tags: [workspace, m0, m1, local-agent]
---

# FARO Agent Workspace · M0 và M1

**Có thể dùng ngay trên môi trường thử đã có migration 0022.** Tại `/tools/agent-workspace`, ghép một máy, đăng ký repo Git, chạy thử Planner → Reviewer, theo dõi từ hai thiết bị, dừng hoặc thu hồi máy. Trình duyệt đóng không hủy Run. Chưa triển khai production.

M1 chỉ đối chiếu commit hiện tại của repo đã đăng ký bằng `git rev-parse`. “Lập kế hoạch” và “Rà soát” là các trạng thái mô phỏng. Không phân tích nội dung code, gọi model, thực thi lệnh do web cung cấp, chạy test dự án hay sửa file. M0 có một mô hình kiểm thử riêng cho Team, các mốc C0–C2 và hai bước duyệt. Các tính năng người dùng tương ứng nằm ở M2–M4.

## 1. Chạy thử

1. Cần Node.js 20+ (zero-dependency), Git và FARO có frontend, Worker và D1 cùng phiên bản. Với database local đã có schema FARO, bổ sung [0022_agent_workspace.sql](../../cloudflare/migrations/0022_agent_workspace.sql) trước khi dùng. Chỉ chạy các lệnh sau khi đang ở thư mục `cloudflare` của môi trường phát triển.

   ```powershell
   .\node_modules\.bin\wrangler.cmd d1 execute tool-note-db --local --file=migrations/0022_agent_workspace.sql
   ```

2. Chỉ `admin` mặc định có sẵn `agentWorkspace` và được cấp hoặc thu hồi quyền này. `sub_admin` (giữ nguyên 12 quyền cũ) và `user` chỉ dùng được Workspace khi được `admin` cấp rõ ràng; khi bị thu hồi quyền hoặc khóa tài khoản, Worker đóng ngay kết nối `workspace-hub` và hủy Run đang chờ. Quyền Build hoạt động riêng.
3. Trong **Máy & dự án**, tải [workspace-agent.mjs](../../tools/workspace-agent/workspace-agent.mjs), đặt tên máy, tạo mã một lần. Mở terminal trong thư mục chứa file vừa tải. Đối chiếu địa chỉ API trên giao diện trước khi ghép. Mã hết hạn sau 5 phút.
4. Chạy các lệnh sau cho API local trên cùng máy. Với môi trường khác dùng đúng origin HTTPS của Worker. Dán mã khi CLI hỏi. Không thêm mã vào lệnh.

   ```powershell
   node workspace-agent.mjs pair http://127.0.0.1:8787
   node workspace-agent.mjs bind "Demo" "D:\Projects\Demo"
   node workspace-agent.mjs start
   ```

5. Chọn **Phiên chạy**, chọn đúng dự án và máy, nhập mục tiêu không chứa dữ liệu riêng tư và bấm **Chạy mô phỏng**. Dùng một phiên đăng nhập khác của cùng tài khoản để theo dõi. Điện thoại cần truy cập được cùng frontend và API, địa chỉ loopback trên điện thoại chỉ tới chính điện thoại.
6. Bấm **Dừng** trên web hoặc chạy `node workspace-agent.mjs stop` trong terminal thứ hai. Đợi máy xác nhận trạng thái. `Ctrl+C` dừng tiến trình local. Khởi động `start` lại để đối soát và tiếp tục. Nếu máy bị mất, dùng **Thu hồi máy**. Muốn ghép lại, dừng tiến trình cũ, thu hồi đăng ký cũ, chạy `pair` và `bind` lại.

| Triệu chứng | Kiểm tra |
|---|---|
| Không thấy công cụ | Xác nhận quyền và cấu hình công cụ ẩn, kiểm tra phiên bản đang triển khai. |
| Máy ngoại tuyến | Kiểm tra CLI `start`, API origin, kết nối WebSocket và trạng thái tài khoản. Agent Build không thay thế Workspace Agent. |
| Không thể chạy | Repo cần có commit. Nếu đổi HEAD, đăng ký lại cùng alias bằng `bind` khi Run trước đã đóng. |
| Đợi máy nhận | Yêu cầu chưa claim hết hạn sau 5 phút. Khi đã claim, nếu máy mất mạng, hệ thống chờ đúng máy quay lại hoặc chủ thu hồi. |
| Máy đang bận | Mỗi máy chạy một Run. Dừng Run hiện tại hoặc chờ hoàn tất. Thiếu journal hoặc khóa máy không còn hợp lệ thì thu hồi và ghép lại. |

## 2. Bộ khung đã triển khai

| Lớp | Mã nguồn | Trách nhiệm |
|---|---|---|
| UI | [AgentWorkspacePage.tsx](../../src/tools/agent-workspace/AgentWorkspacePage.tsx) | Hai tab, CTA theo trạng thái, tải CLI và hướng dẫn ghép, hiển thị tối đa 60 Run gần nhất. |
| Dữ liệu web | [workspaceApi.ts](../../src/tools/agent-workspace/workspaceApi.ts), [useWorkspace.ts](../../src/tools/agent-workspace/useWorkspace.ts) | API typed, snapshot trong RAM, hủy phản hồi cũ, tải lại khi online, foreground hoặc có invalidation. |
| Điều phối | [workspace.rs](../../cloudflare/src/workspace.rs) | Auth mới cho từng request, kiểm tra ownership, trạng thái và chuyển tiếp có điều kiện. |
| Realtime | [chat_room_do.rs](../../cloudflare/src/chat_room_do.rs) | `workspace-hub:{uid}` đánh thức máy đích. Web dùng `/api/events/ws` và `workspace_changed`. Không dùng khóa Build. |
| Local | [Workspace Agent](../../tools/workspace-agent/workspace-agent.mjs) | Git HEAD, WebSocket đi ra (RFC 6455 Node 20+), Atomic JSON journal (`fsync` + `renameSync` có retry trên Windows), khóa runner theo PID, retry và xử lý dừng. |
| Kiểm tra thiết kế | [scenario.mjs](../../tools/workspace-agent/scenario.mjs), [fixture](../../scripts/fixtures/agent-workspace.json) | Mô hình chính sách và ví dụ workflow của M0. Không đóng gói cùng CLI. |

**Thay đổi so với [kế hoạch đầy đủ](../plans/2027-01-02-agent-workspace/01-foundation.md)** · M1 dùng 3 bảng `aw_machines`, `aw_bindings` và `aw_runs`. Mỗi binding tương ứng một dự án trên một máy. Mỗi lần ghép cấp danh tính máy mới, không tái sử dụng token cũ. Chỉ có mẫu `mock-review-v1`. `GET /api/workspace/overview` trả danh sách máy, dự án, trạng thái trực tuyến và các Run. UI không cần store toàn cục. Sau reconnect, `GET /api/workspace/machine/inbox` trả đủ trạng thái của Run duy nhất để đối soát.

```text
queued → preflight → planning → reviewing → succeeded
  ├→ expired          các bước máy đã nhận → failed
  └→ cancelled        stop=1 → máy xác nhận → cancelled
```

- `POST /api/workspace/runs` nhận `schemaVersion: 1`, `clientRequestId`, `bindingId`, `revisionId`, `goal`. Cùng owner và requestId chỉ tạo một Run. Payload khác với cùng ID trả 409. D1 khóa duy nhất một Run hoạt động trên mỗi máy.
- `POST /api/workspace/machine/runs/:id/claim` nhận claimId cục bộ. Mỗi sự kiện tại `.../events` chỉ nhận claimId, seq và phase. Không nhận raw output. Mất ACK thì đối chiếu inbox với journal trước khi tiếp tục. Dừng có ưu tiên cao hơn tiến trình thông thường.
- Mã ghép dùng một lần. Token máy chỉ đi trong Authorization header. D1 lưu hash. Bảo vệ `~/.faro/workspace/identity.json` (cùng các tệp `binding-*.json`, `run-*.json`) như thông tin xác thực vì token gốc nằm ở đó. Có thể đặt `FARO_WORKSPACE_HOME` vào thư mục riêng chỉ chủ máy truy cập, ngoài mọi repo đồng bộ.
- Web lưu mục tiêu và alias tại FARO. Dữ liệu từ máy gửi lên chỉ có alias đã chọn, ID mờ và trạng thái. Không gửi SHA commit, thư mục, source, diff, transcript, token CLI AI hay stdout.
- Thử trong process test riêng với Node 24 `--permission`. Chỉ đọc được file được cấp, chặn đọc `.git/HEAD`, `.env`, tạo file và process con nhưng vẫn truy cập được HTTP loopback. Không coi cơ chế này là sandbox đủ cho script lạ. Thử nghiệm Codex chỉ xác nhận giao thức với endpoint giả cục bộ. Phải kiểm chứng riêng sandbox, egress, secret, process và metadata Git trước khi bật thực thi AI ở M5.

## 3. Xác minh lặp lại

Từ root repo, dùng Node 20+, Rust WASM, worker-build và dependency đã cài ở root và cloudflare.

```powershell
rtk proxy node --test "scripts/*.test.mjs"
rtk proxy npm.cmd run build
$savedFlags = $env:RUSTFLAGS
try {
    $env:RUSTFLAGS = "-C dlltool=$env:LOCALAPPDATA\w64devkit\bin\dlltool.exe"
    rtk proxy cargo test --manifest-path cloudflare/Cargo.toml --lib --quiet
} finally { $env:RUSTFLAGS = $savedFlags }
rtk proxy cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet
Push-Location cloudflare
try { rtk proxy worker-build --release } finally { Pop-Location }
rtk proxy node scripts/workspace-smoke.mjs
```

[Smoke test](../../scripts/workspace-smoke.mjs) dùng Miniflare, Worker WASM thật, D1 tạm, hai client WS, CLI khởi động lại và repo Git tạm. Không dùng tài khoản hay database production. Lệnh đặt RUSTFLAGS chỉ dành cho toolchain Windows GNU có w64devkit. Giữ nguyên cấu hình môi trường cá nhân bằng cách chạy trong phiên PowerShell riêng.

Kiểm tra tùy chọn giao thức Codex bằng `node scripts/workspace-codex-smoke.mjs <đường-dẫn-codex.exe>`. Script dùng CODEX_HOME tạm, mock provider tại loopback, thread read-only và turn/interrupt. Không cần credential hay inference thật.

**Kết quả local** · 283 test Node, 110 test Rust, WASM check, Worker build, frontend build và hai smoke test đều qua. Có kiểm tra render React và hai WebSocket client. Chưa thử thao tác trên trình duyệt hoặc điện thoại thật. Chưa đo hạn mức Free trong 24 giờ. Chưa áp dụng migration lên production.
