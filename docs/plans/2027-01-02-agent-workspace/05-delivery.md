---
status: done
module: agent-workspace
tags: [faro, agent-workspace, delivery, qa]
updated: 2027-01-02
---

# 05 · Lộ trình triển khai và kiểm chứng

[Quay về kế hoạch](00-master.md) · [Bộ khung](01-foundation.md) · [Team](02-agent-team.md) · [Checkpoint](03-checkpoint.md) · [Mobile Approval](04-mobile-approval.md)

> **M0–M5** đã hoàn tất cục bộ ([M0/M1](../../changes/2027-01-02-agent-workspace-m0-m1.md) · [M2–M4](../../changes/2027-01-02-agent-workspace-m2-m4.md) · [M5 Multi-CLI](../../changes/2027-01-02-agent-workspace-m5-multi-cli.md)). Chưa deploy production.

## 1. Mốc bàn giao

| Mốc | Phụ thuộc | Sản phẩm người dùng thử được | Phạm vi dự kiến |
|---|---|---|---|
| M0 · Hợp đồng | — | Chạy kịch bản mẫu trong test, kiểm tra quyền và trạng thái trước khi có UI | 2–3 ngày |
| M1 · Bộ khung xuyên suốt | M0 | Máy A nhận Run mô phỏng, hiển thị tiến độ trên hai thiết bị, dừng, reconnect | 4–6 ngày |
| M2 · Team và workflow | M1 | Tạo đội, chọn workflow, xem quyền, thử lỗi và nhận bàn giao giữa các Agent giả | 3–5 ngày |
| M3 · Checkpoint | M1, M2 | Sửa file mẫu, xem lịch sử, dựng lại một mốc, xuất patch thử trong môi trường test | 4–6 ngày |
| M4 · Mobile Approval | M1–M3 | Duyệt A1/A2 trên điện thoại thật, xử lý thiết bị thứ hai, mất mạng và thu hồi | 4–6 ngày |
| M5 · Codex và thử nghiệm | M0–M4 | Một Run trọn vẹn qua Codex và test thật, kiểm chứng bảo vệ repo gốc | 4–7 ngày |

**Ước tính sơ bộ** · 21–33 ngày công cho một người triển khai tuần tự, giả định một hệ Windows, Node 20+ (zero-dependency), Git, Codex CLI có sẵn và dùng được cơ chế sandbox của môi trường. Đo lại sau M0. Nếu cần xây thêm lớp cô lập OS hoặc nhiều nền tảng, tách chi phí đó. Chưa bao gồm ứng dụng native, thông báo nền hay vận hành production.

## 2. Checklist theo thứ tự

### M0 · Chốt hợp đồng và thử rủi ro

- [x] Ghi bổ sung quy ước Workspace, xác nhận đường dẫn, công cụ và quy tắc phân quyền theo repo. Giữ nguyên thay đổi người dùng đang có.
- [x] Dùng JSON ở [01](01-foundation.md) và [02](02-agent-team.md) làm fixture v1. Viết test trước cho hàm chuyển trạng thái, quyền hiệu lực, định danh action, retry, cancellation, expiry và replay. Không để frontend tự quyết trạng thái.
- [x] Dùng danh sách trường cho phép. Kiểm tra chuỗi đánh dấu trong fixture source, diff, prompt local, output CLI và đường dẫn không lẫn vào event hoặc snapshot.
- [x] Thử trên repo tạm có file chưa commit. Probe khả năng ở M0 với cờ `--permission` / `--experimental-permission` đọc được file cấp phép, chặn đọc `.git/HEAD`, `.env`, chặn tạo file và process con nhưng vẫn kết nối được HTTP loopback; riêng Local Agent phát hành chạy trên Node.js 20+ zero-dependency. M1 chỉ đối chiếu HEAD qua Git với tham số cố định, không cho AI ghi hay chạy script dự án.
- [x] Kiểm tra phiên bản Codex tại máy, handshake stdio, hướng dẫn, môi trường, quyền và interrupt với tác vụ chỉ đọc. Chưa cần triển khai tích hợp đầy đủ.

**Đạt khi** có danh sách khả năng thực tế và kịch bản mô phỏng chạy qua tạo Team → C0 → A1 → C1 → test/review → C2 → A2 → patch. Nếu chưa chứng minh được cô lập, chỉ tiếp tục mô phỏng và chức năng đọc đã xác minh an toàn.

### M1 · Chạy xuyên suốt với adapter mô phỏng

- [x] Migration D1 bổ sung tối thiểu theo từng mốc, index, owner, quyền mới, router và token riêng. Test chéo tài khoản, danh tính máy đã thu hồi, mã ghép nối dùng lại, token sai loại.
- [x] CLI Workspace Agent với thao tác pair, đăng ký thư mục, kiểm tra kết nối, khóa cục bộ và dừng. Journal JSON nguyên tử (`fsync` + `renameSync` có retry trên Windows), khóa `runner.lock` theo PID, khôi phục sau restart và đồng bộ có `seq`.
- [x] Tạo trang Projects và Runs, cấu hình máy thử, tạo Run với Team mẫu chỉ đọc, nhận sự kiện qua cơ chế sẵn có. Trên mobile có badge trạng thái và thao tác dừng.
- [x] Thử mất WS, thiếu event, request trùng, hết hạn, hạ quyền và đóng tab. Chạy song song một Build thật trên fixture kiểm soát được.

**Đạt khi** reload hai trình duyệt vẫn thấy một Run và một chủ thực thi. Dừng Workspace không ảnh hưởng Build, đóng tab không dừng Workspace. Không có thao tác shell tùy ý.

### M2 · Cấu hình đội

- [x] Thêm Agent editor, Team editor, phiên bản bất biến, prompt và tham chiếu skills sẵn có. Tạo mẫu “Phân tích” và “Java Review”.
- [x] Cho chỉnh workflow dạng danh sách. Kiểm tra vai trò, số lần thử, phạm vi và cổng bắt buộc cả phía máy lẫn Worker.
- [x] Hiển thị timeline từng attempt, bàn giao qua artifact, lỗi thiếu CLI hoặc preset. Chạy mẫu v3 trong lúc sửa v4.
- [x] Mô phỏng Reviewer từ chối, test lỗi liên tiếp và yêu cầu đổi phạm vi. Quyết định mô phỏng chỉ tồn tại trong test.

**Đạt khi** người dùng tự tạo một đội từ giao diện và dùng lại được cho hai Run. Đổi Team giữa chừng không đổi Run đang chạy.

### M3 · Checkpoint và an toàn dữ liệu

- [x] Tạo fixture Git trên Windows với file staged, unstaged, untracked, ignored, Unicode và CRLF. Ghi nhận trạng thái ban đầu.
- [x] Lưu mốc, so sánh, ghim, phục hồi thành Run mới, đối soát khi crash và kiểm tra quota. Đổi bản sau test phải loại bỏ kết quả review cũ.
- [x] Kiểm tra patch trong bản sao sạch. Thử token máy khác, đường dẫn không hợp lệ, đầy đĩa, mốc bị hỏng và mất commit.
- [x] Bổ sung màn hình local chỉ đọc cho kế hoạch, phiên làm việc, diff và vị trí patch qua CLI (`inspect`). Không mở proxy source qua Worker.

**Đạt khi** phục hồi đúng bản trước và sau retry, so sánh Git gốc không có khác biệt. Dữ liệu nhạy cảm không xuất hiện trong D1, WS hay log.

### M4 · Duyệt trên điện thoại

- [x] Thêm inbox, deep link, badge, xác thực lại, hết hạn, audit và thao tác yêu cầu sửa. Duyệt và claim qua HTTP có điều kiện. WS chỉ báo thay đổi.
- [x] Kiểm thử hai quyết định đối lập gửi đồng thời, dừng khi đang chờ, offline, thu hồi quyền sau duyệt, đổi checkpoint và máy restart sau claim.
- [x] Đảm bảo UI `360–390px` (nút `>= 44px`, `Sheet responsiveBottom`, đếm ngược server clock) và không hiển thị duyệt thành công khi máy chưa xác nhận.

**Đạt khi** một action chỉ có một quyết định thắng và một kết quả. Người bấm luôn biết việc gì đã được cho phép và việc gì máy còn chưa làm.

### M5 · Tích hợp Multi-CLI và thử tải

- [x] Trước khi bật ghi, kiểm chứng cô lập checkout gốc (`snapshotOriginRepo`/`verifyOriginUntouched`), lọc biến môi trường (`sanitizeCliEnv`), giới hạn output `1 MiB`, `shell: false`, process-tree kill trên Windows/POSIX và dual opt-in `--allow-write` trên cả Worker lẫn máy local.

- [x] Mở rộng kiến trúc plug-in Multi-CLI (`codex-stdio`, `claude-cli`, `gemini-cli`, `generic-cli`, `sim`) qua `provider list|add|remove|test` và `preset list|add|remove` cục bộ; giữ mặc định `analyst`/`java-dev`/`code-review` ở `sim` và thêm starter `codex-planner`, `codex-dev`, `claude-reviewer`, `gemini-analyst`.
- [x] Dùng CLI đã đăng nhập tại máy. Không chuyển API key, cookie hay token `aw_...` qua FARO hoặc vào biến môi trường tiến trình con.
- [x] Chạy kịch bản E2E tiến trình thật (custom `generic-cli` + test preset thật): `403` khi thiếu `--allow-write`, `C0 -> Planner -> A1 -> Dev -> C1#1 -> test lỗi -> rework -> C1#2 -> test đạt -> Reviewer JSON -> C2 -> A2 -> verified .patch -> succeeded`, kiểm tra repo gốc nguyên vẹn và không rò token.
- [x] Bổ sung `aw_metrics_daily`, `GET /api/workspace/metrics` (strip 30 ngày trên UI) và `POST /api/workspace/emergency-stop` hủy ngay mọi Run hoạt động và approval đang chờ.
- [x] Ghi hướng dẫn vận hành, nhật ký thay đổi ([M5](../../changes/2027-01-02-agent-workspace-m5-multi-cli.md)), cập nhật tài liệu kiến trúc & conventions. Chưa deploy production.

## 3. Bài demo nghiệm thu duy nhất cho cả hệ thống

| Bước thao tác | Kết quả quan sát được |
|---|---|
| 1. Ghép Office, đăng ký repo mẫu đang sửa dở | Web thấy alias và cảnh báo. Phải chọn rõ bản đã lưu. |
| 2. Tạo Team v3, chọn Feature v2, bấm chạy hai lần với cùng ID | Một Run, đúng ba vai trò và C0. |
| 3. Đóng tab desktop, mở điện thoại | Run vẫn tiếp tục. Chờ A1 trước khi có ghi. |
| 4. Duyệt trên điện thoại, từ chối cùng lúc ở desktop | Một bên thắng. Chạy lại kịch bản với duyệt thắng để kiểm tra bước tiếp. |
| 5. Test lần 1 lỗi, lần 2 đạt | Hai C1 độc lập, Reviewer nhận bản thứ hai, C2 tham chiếu đúng bản. |
| 6. Đổi Team v4, thay đổi C2 giả lập khi A2 đang mở | Vẫn dùng v3, A2 cũ bị từ chối. Xác minh lại để sinh A2 mới. |
| 7. Duyệt A2, ngắt kết nối sau khi máy xuất patch | Máy kết nối lại, chỉ một patch hợp lệ. |
| 8. Tạo Run từ C1 lần 1 | Đúng dữ liệu cũ, cần duyệt lại, Run cũ còn nguyên. |
| 9. Thu hồi Office khi Run mới đang chờ | Không nhận thêm quyền. Không tác động đến checkout gốc hoặc Build. |

## 4. Ngân sách Cloudflare Free

Kịch bản thử cho **toàn bộ ba máy cộng lại** với 100 Run/ngày, 6 bước/Run. Đây là mục tiêu đo, không phải số liệu tài khoản hiện tại.

| Chỉ số | Giả định | Mức tăng dự kiến |
|---|---|---|
| Workers | 40 request/Run gồm tạo, đồng bộ, duyệt và xem, cộng 1.000 request nền/ngày | 5.000/ngày |
| WS vào Durable Objects | 20 message/bước, 600 bước | 12.000 message, tương đương 600 request tính phí, chưa cộng RPC, HTTP và kết nối |
| D1 | 50 hàng ghi/Run tính cả index, 500 hàng đọc/Run | 5.000 ghi, 50.000 đọc/ngày |
| D1 dung lượng | Giả định 12 KiB metadata/Run đã gồm index và audit, 30 ngày | Khoảng 35 MiB tăng thêm. Đo kích thước thật và dữ liệu giữ lâu hơn. |
| DO duration | Phụ thuộc thời gian thực sự bận, I/O và điều kiện hibernate | Đo GB-s, không ước lượng chỉ bằng số máy hoặc số message |

Đối chiếu [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [DO pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) và [D1 limits](https://developers.cloudflare.com/d1/platform/limits/). Theo hạn mức tham chiếu lúc lập kế hoạch, Free có 100.000 Worker requests/ngày, 10 ms CPU/request, 13.000 GB-s DO/ngày, 100.000 D1 rows written/ngày và 500 MB cho từng database. Các module khác của FARO cùng dùng tài nguyên.

**Mốc cảnh báo nội bộ đề xuất** · 70% tổng quota dự báo. Đo CPU p95/p99, lỗi CPU, DO duration, hàng đọc/ghi thực tế kể cả index, kích thước D1, số lần reconnect và số sự kiện bị lặp. Nếu vượt dự báo, gom thông báo tiến độ, giảm refresh nền, phân trang và thu gọn lịch sử theo chính sách. Không bỏ kiểm tra quyền, audit hay phê duyệt. Khi cloud lỗi hoặc hết quota, giữ journal local, ngừng cấp quyền mới và hiển thị rõ tình trạng chưa đồng bộ.

## 5. Kiểm thử hồi quy và phát hành

Các lệnh dưới đây dành cho lúc triển khai code. Chạy test mới từng mốc trước, sau đó chạy từ root dự án trên PowerShell.

```powershell
rtk proxy node --test scripts/build-single-session.test.mjs scripts/build-realtime-e2e.test.mjs scripts/build-tool-v2-agent.test.mjs
rtk proxy node --test scripts/workspace-nav-config.test.mjs scripts/sub-admin-rbac.test.mjs
rtk proxy node --test scripts/architecture-security-guard.test.mjs scripts/design-system-guard.test.mjs
rtk proxy cargo test --manifest-path cloudflare/Cargo.toml --lib --quiet
rtk proxy cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet
rtk proxy node --test "scripts/*.test.mjs"
rtk proxy npm.cmd run build
```

Nếu thay đổi Skills Vault, chạy thêm toàn bộ quy trình bắt buộc trong [AGENTS.md](../../../AGENTS.md). Chỉ tham chiếu skills hiện có thì không sửa file sinh tự động.

**Triển khai thử** · Dùng database thử, migration bổ sung tương thích bản cũ. Chỉ `admin` mặc định có sẵn `agentWorkspace` và được cấp/thu hồi quyền này cho `sub_admin` hoặc `user`. Bật dần cho một owner, một máy, một repo mẫu, sau đó mới thêm máy. Không tự kích hoạt Workspace trên máy Build cũ.

**Dừng hoặc quay lại** · Khóa nhận Run và quyền mới, dừng process do Workspace sở hữu, thu hồi token nếu cần, giữ journal và checkpoint để đối soát. Tắt UI và API mới sau khi xử lý trạng thái dở. Không xóa bảng, không sửa branch của người dùng. Phát hành production là bước riêng cần chủ dự án xác nhận và tuân thủ quy trình deploy đang dùng.
