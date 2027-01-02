---
status: done
module: agent-workspace
tags: [faro, agent-workspace, teams, workflows]
updated: 2027-01-02
---

# 02 · Agent Team và workflow

[Quay về kế hoạch](00-master.md) · [Bộ khung](01-foundation.md) · [Checkpoint](03-checkpoint.md)

**Quyền cấu hình đội** · Chỉ `admin` có sẵn và được cấp hoặc thu hồi `agentWorkspace`. `sub_admin` và `user` cần được cấp riêng trước khi cấu hình đội của mình. Vai trò trong đội không thay đổi RBAC của FARO. Local Agent vẫn là một tệp Node.js 20+ zero-dependency. CLI của provider được cài riêng tại máy.

**Kết quả người dùng nhận được** · Tạo đội “Java Review” một lần, dùng cho cả Bug Fix và Feature. Thay Developer mà không cần viết lại workflow. Mở một Run bất kỳ biết ai đã làm bước nào, nhận đầu vào gì, được cấp quyền gì và vì sao dừng.

## 1. Bốn khái niệm

| Thành phần | Quyết định | Ví dụ |
|---|---|---|
| Agent | Cách làm việc của một vai trò. Chọn CLI, prompt, skills, giới hạn quyền. | Java Developer v5 |
| Team | Ai nhận mỗi vai trò, vai trò điều phối và giới hạn tài nguyên. | Java Review v3 |
| Workflow | Thứ tự, đầu vào, đầu ra, điều kiện, giới hạn thử lại và điểm cần duyệt. | Feature v2 |
| Run | Phiên bản cấu hình đã chốt gắn với một máy, mục tiêu và đầu vào cụ thể. | R-024 |

Team có thể có một người làm. Với mẫu chỉ phân tích, một Agent chỉ đọc là đủ. Với mẫu có review độc lập, yêu cầu hai Agent khác nhau và hai phiên tách biệt. Cùng model vẫn có thể mắc cùng một lỗi, vì vậy giữ test độc lập với đánh giá của AI.

## 2. Trải nghiệm tạo đội

1. **Teams → Tạo đội**. Bắt đầu trống, nhân bản hoặc dùng mẫu. Điền tên, mô tả, dự án mặc định. Không bắt buộc gắn máy cho đến lúc chạy.
2. **Thêm thành viên**. Chọn từ thư viện hoặc tạo Agent tại chỗ. Gán vai trò, CLI, cấu hình model được hỗ trợ, prompt, skills, quyền tối đa. Leader chỉ lập kế hoạch và đề xuất phân công.
3. **Gắn workflow**. Hiển thị vai trò còn trống, input/output thiếu, bước có thể ghi và cổng duyệt. Có thể thay thành viên theo project và lưu thành phiên bản mới.
4. **Kiểm tra trên máy**. Kiểm tra đăng nhập CLI mà không lộ token, phiên bản adapter, skill cần dùng, test preset, sandbox và tài nguyên. Trình bày đúng quyền hiệu lực của từng bước. Kiểm tra cấu hình không gọi model hoặc thực thi lệnh dự án.
5. **Xuất bản**. Lưu snapshot phiên bản bất biến. Cho phép so sánh, nhân bản, lưu trữ và dùng lại phiên bản cũ. Không xóa dữ liệu cần cho Run đang hoạt động.

```text
Java Review · Bản nháp                         [Kiểm tra với Office]  [Xuất bản]
Vai trò      Agent                  Quyền tối đa          Đầu ra bắt buộc
Planner      Analyst v2             Đọc                   Kế hoạch
Developer    Java Developer v5      Ghi workspace         Bản sửa
Reviewer     Code Reviewer v4       Đọc                   Kết luận + vấn đề
                                    [Thêm thành viên]
Workflow     Feature v2             3/3 vai trò đủ        2 lần sửa lại
Máy Office   Codex sẵn sàng         Thiếu test preset     [Cấu hình tại máy]
```

**Giao diện Agent** cho xem thứ tự ghép hướng dẫn, phiên bản prompt, skills đã chọn, ước lượng context nếu CLI hỗ trợ và phần bị chính sách máy từ chối. Xem toàn bộ prompt có dữ liệu local chỉ tại máy. Không ghi đè `AGENTS.md` hay cấu hình cá nhân của CLI.

## 3. Định nghĩa mẫu cho kiểm thử

```json
{
  "schemaVersion": 1,
  "team": {
    "id": "java-review",
    "version": 3,
    "lead": "planner",
    "members": [
      {"role": "planner", "agent": "analyst", "version": 2, "maxAccess": "read"},
      {"role": "developer", "agent": "java-dev", "version": 5, "maxAccess": "workspace-write"},
      {"role": "reviewer", "agent": "code-review", "version": 4, "maxAccess": "read"}
    ]
  },
  "workflow": {
    "id": "feature",
    "version": 2,
    "maxReworks": 2,
    "maxActiveMinutes": 60,
    "steps": [
      {"id": "plan", "kind": "agent", "role": "planner", "out": "plan"},
      {"id": "allowEdit", "kind": "approval", "action": "edit_workspace"},
      {"id": "edit", "kind": "agent", "role": "developer", "out": "candidate"},
      {"id": "test", "kind": "test", "presetId": "unit", "onFail": "edit"},
      {"id": "review", "kind": "agent", "role": "reviewer", "out": "verdict", "onReject": "edit"},
      {"id": "accept", "kind": "approval", "action": "export_patch"},
      {"id": "export", "kind": "exportPatch"}
    ]
  }
}
```

**Cách đọc** · Đi theo thứ tự danh sách khi thành công. C0, C1 và C2 do engine tạo tại điểm an toàn theo [quy tắc checkpoint](03-checkpoint.md). Người thiết kế không thể xóa các điểm bảo vệ bắt buộc. Bước test dùng preset đăng ký tại máy, không cần một phiên AI làm QA. Khi cần, bổ sung vai trò QA để đề xuất test riêng.

## 4. Luật chạy và bàn giao

| Bước | Nhận tại máy | Điều kiện để qua bước |
|---|---|---|
| Planner | Mục tiêu, tiêu chí nghiệm thu, C0, quy tắc repo đã kiểm tra | Kế hoạch có phạm vi, test dự kiến, rủi ro và danh sách vùng được phép sửa. Nội dung chưa rõ thì hỏi chủ Run. |
| Duyệt sửa | C0 và kế hoạch đã chốt | Người dùng cấp một phạm vi hữu hạn cho bước edit và tối đa hai lần làm lại trong cùng Run. |
| Developer | Kế hoạch và phản hồi liên quan, không nhận lịch sử riêng của Agent khác | Không vượt phạm vi. Đóng quyền ghi, lưu C1 cho lần thử hiện tại. |
| Test | Bản sao từ C1, preset và môi trường được phép | Lệnh trả thành công và có bằng chứng chạy đúng bộ test. Thiếu preset, timeout hoặc không chạy test không được tính là pass. |
| Reviewer | C0, C1, tiêu chí, kết quả test cùng phiên bản | Trả `pass` hoặc `changes_requested` kèm lý do. Kết quả sai schema, thiếu dữ liệu hoặc không cùng bản sửa phải dừng. |
| Nhận kết quả | C2 gồm bản đã test và review | Duyệt riêng cho C2, xuất patch trên máy. Bản mới phải kiểm tra lại và tạo yêu cầu mới. |

- **Bàn giao** qua artifact local có `artifactId, runId, stepId, attempt, inputRevision, type, digest`. Chỉ truyền bản cần thiết, kiểm tra nguồn, kích thước và định dạng. Coi nội dung repo, log, kết quả model và skill là đầu vào không tin cậy.
- **Quyền** là giao giữa chính sách máy, project, Agent, bước và phê duyệt. Agent không tự cấp thêm quyền, thay người duyệt hay tự khai báo test thành công. Có thể siết chính sách ngay giữa Run. Nới quyền phải có cấu hình mới và phê duyệt mới.
- **Thử lại** dùng chung ngân sách hai lần sửa cho test và review. Không tự lặp vô hạn. Bản sửa mới làm mất hiệu lực test, review và yêu cầu nhận bản cũ. Nếu thay đổi kế hoạch, phạm vi, máy hoặc hết hạn cấp phép, quay lại xin duyệt. Không dùng lại quyết định cũ để mở đợt ghi mới.
- **Tài nguyên** tuần tự trước, khóa ghi theo repo, hiển thị thời gian hoạt động riêng với thời gian chờ người dùng. Hết 60 phút hoạt động thì `blocked`. Hạn token/chi phí chỉ hiển thị khi đo được, tránh coi con số ước lượng là giới hạn cứng.
- **CLI** thử đầu tiên với [Codex App Server](https://developers.openai.com/codex/app-server/) qua stdio. Ánh xạ `thread/start`, `turn/start`, `turn/interrupt` và resume khi tương thích. Hướng dẫn theo cấu hình runtime, yêu cầu người dùng là input riêng. Mọi yêu cầu tăng quyền ngoài chính sách bị từ chối. Agent không tự điều khiển terminal đã mở thủ công.
- **Phiên bản** chốt Team, workflow, Agent, skill và prompt tại lúc nhận Run. Nếu máy thiếu đúng bản, báo thiếu hoặc buộc tạo Run mới. Không tự dùng bản mới nhất. Khi khôi phục checkpoint, mở phiên model mới từ artifact đã kiểm chứng.

## 5. Các trường hợp bắt buộc chặn trước khi chạy

- Thiếu vai trò, trùng ID, thiếu đường đi đến kết thúc hoặc vòng lặp ngoài quy tắc thử lại.
- Bước ghi xuất hiện trước duyệt, thiếu kiểm tra sau sửa hoặc có thể xuất patch chưa duyệt.
- Người viết tự làm Reviewer ở mẫu yêu cầu độc lập. Hai bước có thể ghi cùng lúc trên một bản làm việc.
- CLI thiếu khả năng cần thiết, skill xung đột, test preset lạ hoặc Agent đòi quyền project cấm.
- Workflow chứa lệnh, URL thực thi, đường dẫn trên máy, biến môi trường hoặc mã điều kiện tùy ý. V1 chỉ hỗ trợ các loại bước hữu hạn trong mẫu.

**Nghiệm thu** · Tạo và nhân bản đội qua UI. Chạy v3, xuất bản v4 trong lúc chờ duyệt, Run cũ vẫn dùng v3. Mô phỏng test lỗi rồi review từ chối. Lượt lỗi thứ ba dừng ở `blocked`. Không có lần sửa ngoài ngân sách hoặc phát sinh tự động một Team khác.
