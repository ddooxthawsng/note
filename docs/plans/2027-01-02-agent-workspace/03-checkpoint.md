---
status: done
module: agent-workspace
tags: [faro, agent-workspace, checkpoint, git]
updated: 2027-01-02
---

# 03 · Checkpoint và khôi phục

[Quay về kế hoạch](00-master.md) · [Agent Team](02-agent-team.md) · [Mobile Approval](04-mobile-approval.md)

**Cam kết với người dùng** · Chọn mốc để xem lại, so sánh hoặc bắt đầu một lần chạy khác. Thao tác này không ghi đè checkout đang làm, không đổi branch của bạn và không xóa kết quả lần chạy trước.

## 1. Chọn đầu vào trên máy A

| Trạng thái repo | Hành vi |
|---|---|
| Có commit, checkout sạch | Hiển thị commit đã đăng ký. Ghim đúng commit khi bắt đầu. |
| Có file đã stage, sửa dở hoặc file mới | Hiển thị cảnh báo và số lượng. Phải chọn rõ “Chỉ dùng commit đã lưu” hoặc quay lại máy A để chuẩn bị đầu vào. Không tự stash hay mang code dở vào Run. |
| Cần dùng code chưa commit | V1 cho phép người dùng chuẩn bị một commit riêng trong bản làm việc do họ quản lý rồi đăng ký lại revision. Nhập từng thay đổi chưa commit từ màn hình local là mở rộng sau v1. |
| Đang merge/rebase, thiếu object, repo chưa có commit, submodule hoặc LFS chưa hỗ trợ | Dừng trước khi tạo workspace và nêu điều kiện cần khắc phục. |
| Chọn checkpoint cũ | Kiểm tra chủ sở hữu, binding, project, máy, repo identity, commit gốc, tính toàn vẹn và dung lượng. Không tự chuyển sang HEAD mới nếu thiếu bản gốc. |

**Quyết định đã chốt tại M3 trên Windows** · Sử dụng `git clone --local --no-hardlinks --no-checkout` tách rời `.git` gốc (kèm `core.hooksPath` rỗng, `core.autocrlf=false`, xóa `remote.origin` và checkout detached `HEAD`) thay cho `git worktree` dùng chung metadata Git gốc. Kiểm chứng `git apply --check` và SHA-256 `treeDigest` trên bản sao sạch trước khi công bố `.patch`.

**Phạm vi truy cập** · Chỉ `admin` có sẵn và được cấp hoặc thu hồi `agentWorkspace`. `sub_admin` và `user` cần được cấp riêng. Quyền này không cho phép phục hồi checkpoint của chủ khác. Local Agent dùng Node.js 20+ zero-dependency.

## 2. Mốc cần lưu

| Mốc | Lúc tạo | Nội dung và cách sử dụng |
|---|---|---|
| **C0 · Đầu vào** | Trước mọi thay đổi | Commit gốc, manifest file hợp lệ và phiên bản cấu hình. Khi phục hồi, lưu cả nguồn checkpoint đã chọn. |
| **C1 · Bản sửa** | Sau mỗi lần Developer hoàn tất | Nội dung bất biến của bản sửa so với gốc, bao gồm file thêm, sửa, xóa. Mỗi lần thử có một ID mới. |
| **C2 · Đã kiểm tra** | Test và review cùng đạt trên C1 | Tham chiếu đúng nội dung C1, thêm bằng chứng test, review, phiên bản preset và chính sách. Không nhân đôi file. |
| **Thủ công** | Người dùng chọn “Lưu mốc” | Gắn nhãn tại ranh giới an toàn tiếp theo. Trong khi còn writer, UI hiển thị “Đang đợi bước kết thúc”. Không coi là đã kiểm thử. |

C0/C1/C2 là **loại mốc**. Mỗi bản có một `checkpointId` duy nhất. Bước retry tham chiếu bản sửa gần nhất được xác minh, ví dụ `C1 · lần 2`. Nếu process hỏng giữa bước, giữ thư mục lỗi để kiểm tra và chỉ đề xuất mốc hoàn chỉnh gần nhất.

## 3. Lưu tại local

```text
<app-data>/faro/workspace/
  identity.json
  runner.lock
  binding-<id>.json
  run-<runId>.json
  runs/<runId>/
    working/
    artifacts/
    checkpoints/<checkpointId>/
      manifest.json
      changes/
    exports/
```

- **Manifest** lưu ID cha, owner, binding, repo identity, commit, Run, bước, attempt, thời gian, phiên bản Agent/Team/workflow/policy, trạng thái xác minh và danh sách thay đổi. Mỗi file gồm đường dẫn tương đối, thao tác, mode được hỗ trợ, kích thước và digest nội dung. Chỉ máy lưu chi tiết.
- **Phạm vi v1** lưu thay đổi file text thông thường trong phạm vi cho phép so với commit gốc. File mới phải nằm trong danh sách được phép. Xóa được biểu diễn bằng bản ghi xóa. Đổi tên có thể biểu diễn bằng xóa và thêm. Nếu file không được hỗ trợ, báo rõ và khóa export, tránh mất thay đổi âm thầm.
- **Loại trừ** không lưu secrets, file ignored, dữ liệu CLI, cache, dependency, output build hoặc thư mục quản trị. Chặn traversal, đường dẫn tuyệt đối, symlink, junction, hardlink ngoài phạm vi, thiết bị đặc biệt và xung đột tên trên Windows. Chạy test ở bản sao riêng để dữ liệu phát sinh không vào bản sửa.
- **Giới hạn mặc định thử nghiệm** 10 MiB thay đổi/mốc và 1 GiB mỗi project. Kiểm tra trước ghi, thiếu chỗ thì `blocked`. Không cắt bớt checkpoint để vừa quota.
- **Cloud** chỉ giữ ID mờ, loại mốc, Run, số lượng thay đổi, giờ và trạng thái khả dụng gần nhất. Dùng mã tham chiếu bất biến để duyệt. Mất ổ cứng local sẽ mất các bản chưa sao lưu.

### Quy trình ghi an toàn

1. Dừng cấp quyền ghi, chờ writer kết thúc, xác nhận không còn process con ghi file. Kiểm tra phạm vi và thay đổi qua hai lần đọc ổn định.
2. Ghi bản tạm trên cùng volume. Đọc lại, xác minh nội dung và ghi manifest hoàn chỉnh. Chỉ công bố thư mục cuối sau khi kiểm tra đạt.
3. Ghi một manifest chứa metadata, liên kết với bước và sự kiện chờ đồng bộ vào tệp tạm cùng thư mục. Đồng bộ ra đĩa rồi đổi tên nguyên tử. Chỉ công bố mốc `ready` sau khi xác minh đủ dữ liệu.
4. Nếu crash giữa lúc lưu artifact và công bố manifest, đối soát thư mục mồ côi khi khởi động. Cách ly mốc thiếu dữ liệu. Không quảng bá bản ghi dở lên cloud. Nếu không xác minh được mốc trước bước ghi, không cho bước đó chạy.
5. Với C2, đối chiếu ID và digest bản sửa với bằng chứng test và review. Thay đổi dù chỉ một file cũng buộc tạo C1 và kiểm tra lại.

## 4. UX so sánh và phục hồi

```text
R-024  /  Checkpoints                                Office · Trực tuyến
09:12   C0    Bản gốc                  0 file          [Tạo Run từ đây]
09:24   C1    Lần 1 · 2 test lỗi       2 file          [So sánh]
09:32   C1    Lần 2                    3 file          [So sánh]
09:40   C2    128 test đạt · Đã duyệt  3 file          [Nhận patch]
```

1. Chọn hai mốc cùng repo để so sánh. Điện thoại hiển thị số liệu. Tại máy có diff file, test thay đổi và cảnh báo bản không còn khả dụng.
2. Chọn **Tạo Run từ đây**. Xem máy, nguồn, chế độ chạy, Team nào được giữ lại, việc cần kiểm tra lại và dung lượng ước tính. Chỉ cho phép từ xa với cùng binding đã xác nhận.
3. Tạo Run mới liên kết `parentRunId` và `sourceCheckpointId`. Dựng workspace mới từ commit gốc và bản thay đổi đầy đủ của mốc. Xác minh từng file và dấu vết xóa trước khi cho phép chạy.
4. Tạo C0 mới, lấy chính sách đang hiệu lực và mở phiên AI mới. Không kế thừa quyền duyệt, kết quả test, session model hoặc process cũ. Chạy lại các bước xác minh trước khi nhận kết quả.
5. Khi được duyệt C2, xuất patch trong thư mục riêng theo ID hành động. Kiểm tra khả năng áp dụng trong bản sao sạch và so sánh đầu ra với C2. Nếu checkout gốc đã tiến xa, báo cần xem lại tại máy, không tự áp dụng patch.

**Giới hạn phục hồi** · Chỉ phục hồi nội dung đã lưu và bối cảnh công việc. Không hoàn tác dịch vụ bên ngoài, database, môi trường OS hay cuộc gọi API. Không tự động reset, clean, stash, merge, checkout hoặc xóa file trong thư mục gốc.

## 5. Giữ và dọn mốc

Đề xuất giữ 14 ngày sau khi Run đóng. Cho ghim hoặc xóa thủ công sau khi thông báo tác động. Loại khỏi danh sách dọn mọi mốc đang dùng, mốc được ghim, bản có phê duyệt chờ, C1 được C2 tham chiếu và nguồn còn cần cho Run phục hồi. Chỉ dọn thư mục do Workspace tạo sau khi đối chiếu owner, root chuẩn hóa và manifest. Nếu không xác minh được thì giữ lại và báo lỗi. Đồng bộ `unavailable` khi bản local đã mất.

## 6. Test bắt buộc

- Repo mẫu có thay đổi staged, unstaged và untracked. So sánh HEAD, index, nội dung file và trạng thái Git trước và sau Run, restore, cancel và dọn dẹp.
- Tạo file mới, xóa, đổi tên, file Unicode, CRLF và hai bản sửa liên tiếp. Dựng lại từng mốc phải đúng nội dung đã duyệt.
- Mất điện sau từng bước ghi, lỗi đổi tên nguyên tử, đầy đĩa, manifest hỏng, file mất và hai yêu cầu tạo mốc trùng nhau.
- Thử path ngoài phạm vi, liên kết file, file bí mật, file quá giới hạn và submodule. Dừng an toàn, không xuất patch một phần.
- Phát hiện bản C1 bị thay đổi sau test hoặc sau duyệt. Yêu cầu cũ mất hiệu lực, không sinh kết quả.

**Điều kiện qua bước** · Có thể dựng lại độc lập lần sửa thứ nhất sau khi lần thứ hai đã hoàn thành, chứng minh bản cũ không thay đổi và checkout của người dùng nguyên vẹn.
