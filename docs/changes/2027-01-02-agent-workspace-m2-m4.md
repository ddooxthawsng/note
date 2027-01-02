---
status: done
module: agent-workspace
updated: 2027-01-02
tags: [workspace, m2, m3, m4, teams, checkpoints, mobile-approval]
---

# FARO Agent Workspace · M2, M3 và M4

**Phạm vi hoàn tất cục bộ (chưa deploy production).** Triển khai trọn vẹn 3 mốc trên nền M0/M1 (migration [0023_agent_workspace_m2_m4.sql](../../cloudflare/migrations/0023_agent_workspace_m2_m4.sql), Rust module `cloudflare/src/workspace/`, Local Agent Node.js 20+ zero-dependency và UI 4 tab tại `/tools/agent-workspace`). Bước **M5** (cắm suy luận Codex CLI thật để sửa code dự án) vẫn được tách riêng.

## 1. Kiến trúc & Thay đổi chính

- **D1 Schema (`0023_agent_workspace_m2_m4.sql`, 100% idempotent):** Thêm 6 bảng `aw_binding_meta`, `aw_definitions`, `aw_run_specs`, `aw_checkpoints`, `aw_approvals` (kèm unique index cổng duyệt đang hoạt động), và `aw_audit` (unique theo `(owner, event_kind, request_id)`).
- **Backend Rust (`cloudflare/src/workspace/`):**
  - `definitions.rs`: Mẫu mặc định bất biến (`analyst`, `java-dev`, `code-review`, `analysis-only`, `java-review`, `analyze-only`, `feature`, `bugfix`), API `GET/POST /definitions`, `POST /definitions/publish`, và bộ kiểm tra `validate_bundle()` chặn bước ghi trước duyệt, thiếu test/export approval, writer tự làm Reviewer, và `maxReworks > 2`.
  - `runs.rs`: Hỗ trợ đồng thời payload M1 (`mock-review-v1`, giữ nguyên 8 field `inbox`) và M2–M4 (`team`/`workflow`/`input` gồm `registeredRevision` hoặc `checkpoint`), kiểm tra `tasks` theo owner, yêu cầu `manual` checkpoint (`POST /runs/:id/checkpoint-requests`), cập nhật trạng thái pin/availability.
  - `approvals.rs`: Giao dịch CAS cho `A1` (`edit_workspace`) và `A2` (`export_patch`), idempotency `clientRequestId`, HTTP `410 Gone` khi hết hạn 15 phút, kiểm tra lại digest checkpoint (`superseded` -> `409`), xác thực lại mật khẩu cho `A1` khi JWT quá 5 phút, và chỉ ghi `aw_audit` khi CAS thắng.
- **Local Agent Node.js 20+ (`tools/workspace-agent/workspace-agent.mjs`):**
  - **Cô lập Git trên Windows (`decision G2`):** Dùng `git clone --local --no-hardlinks --no-checkout` kèm `core.hooksPath` rỗng, `core.autocrlf=false`, xóa remote `origin` và checkout detached `HEAD` thay vì `git worktree` dùng chung `.git` gốc.
  - **Checkpoint & Patch (`M3`):** Quét 2 lượt ổn định, chặn path traversal / tên thiết bị Windows / symlink / file bí mật (`.env`, `*.key`, `*.pem`) / nhị phân / vượt `allowedAreas` / vượt `10 MiB/mốc` hoặc `1 GiB/dự án`. `C2` tham chiếu `sourceC1Id` không nhân đôi file. `exportVerifiedPatch` kiểm chứng `git apply --check` + đối chiếu `treeDigest` trên bản sao sạch thứ hai. Bổ sung lệnh CLI `inspect`, `pin`, `unpin`, `clean`.
- **Frontend (`src/tools/agent-workspace/`):**
  - `RunsTab.tsx`: Cảnh báo checkout sửa dở + `Switch` xác nhận rõ ràng, chọn nhanh từ `Tasks Pro`, chọn Team/Workflow, thẻ Run mở rộng 4 sub-tab (`Timeline`, `Team`, `Checkpoints` với so sánh 2 mốc & **"Tạo Run từ đây"**, `Review`).
  - `TeamsWorkflowsTab.tsx`: Thư viện & dialog tạo/xuất bản `Agent` (gắn skills từ `STATIC_SKILLS_MANIFEST` có cảnh báo xung đột), `Team`, `Workflow` và kiểm tra tương thích với máy.
  - `ApprovalsTab.tsx`: Hộp thư di động `360–390px`, đếm ngược theo đồng hồ server, nút `>= 44px`, `Sheet responsiveBottom` xác nhận (kèm ô mật khẩu khi `REAUTH_REQUIRED`), khóa nút cấp quyền khi máy hoặc trình duyệt offline.
