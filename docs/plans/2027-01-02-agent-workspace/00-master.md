---
status: in-progress
module: agent-workspace
tags: [faro, agent-workspace, plan, architecture]
updated: 2027-01-02
---

# FARO Agent Workspace — Kế hoạch v1

> **Mục tiêu** · Từ điện thoại, chọn dự án trên máy A, giao việc cho một đội AI, duyệt phạm vi sửa và lấy kết quả tại máy A. Nếu kết quả sai, chạy lại từ một mốc đã lưu mà không đụng vào phần việc đang làm dở.
>
> **Trạng thái** · M0 và M1 đã triển khai, kiểm chứng cục bộ. [Hướng dẫn chạy và phạm vi thực tế](../../changes/2027-01-02-agent-workspace-m0-m1.md). Chưa deploy production. Phần còn lại mô tả mục tiêu đầy đủ sau M2–M5.
>
> **Quyền truy cập** · Chỉ `admin` có sẵn `agentWorkspace` và được cấp hoặc thu hồi quyền này. `sub_admin` giữ 12 quyền cũ. Cả `sub_admin` và `user` chỉ vào Workspace khi được cấp rõ ràng, chỉ quản lý dữ liệu của chính mình.
>
> **Local Agent** · Một tệp `workspace-agent.mjs`, Node.js 20+ zero-dependency và Git. Máy kết nối ra ngoài qua HTTPS/WSS. Source, token máy và journal nằm tại máy.

> [!IMPORTANT] Resume Here
> - **Checkpoint hiện tại:** `[x] M0`–`[x] M5.3` và **`[x] M6 (M6.1–M6.4)`** + **`[x] M6.1` (Folder Picker & Git Submodules)** + **`[x] M6.2` (Offline Mode & Auto-Resync)** đã hoàn tất & verify cục bộ (`2027-01-02`, migration D1 `0022`–`0025`, Local Agent `m6.2`). Xem [M6 Plan](06-m6-live-diff-git-skills.md), [M6.1 Change Shard](../../changes/2027-01-02-agent-workspace-m6-1-folder-picker-submodules.md), và [M6.2 Change Shard](../../changes/2027-01-02-agent-workspace-m6-2-offline-autosync.md).
> - **Slice tiếp theo:** Triển khai production (M5.2 + M5.3 + M6, áp migration `0025_agent_workspace_mode.sql` trước khi deploy Worker) khi chủ dự án xác nhận.
> - **Decision Gates:** (G1 · M2) `[x]` Mẫu workflow cố định có kiểm tra invariant; (G2 · M3) `[x]` Chốt `git clone --local --no-hardlinks` tách rời `.git` gốc trên Windows; (G3 · M5) `[x]` Kiểm chứng cô lập môi trường (`sanitizeCliEnv`), khóa origin (`verifyOriginUntouched`), dual opt-in `--allow-write` và custom `generic-cli` E2E thật.

## 1. Quyết định về bộ khung

| Câu hỏi | Quyết định đề xuất cho v1 |
|---|---|
| Đâu là đơn vị theo dõi? | Một **Run** cho mỗi lần thực thi. Một Task có thể có nhiều Run. Mỗi Run ghi rõ phiên bản Team, workflow, quyền, máy và mốc Git đầu vào. |
| Ai điều phối? | Tiến trình trên máy A giữ trạng thái thực thi, kiểm tra quyền và gọi CLI. Web đóng, Run vẫn tồn tại. Worker giữ yêu cầu, quyết định và trạng thái đồng bộ gần nhất. |
| Đội được cấu hình thế nào? | **Agent Team** do người dùng tạo, gán Agent vào từng vai trò của workflow. Có thể chỉ dùng một Codex cho nhiều vai trò với các phiên độc lập. |
| Khi nào được ghi file? | Sau khi có Checkpoint đầu vào, phê duyệt đúng phạm vi và môi trường cô lập đã được kiểm tra. Một người ghi trong mỗi workspace. |
| Khi nào cần con người? | Trước bước ghi, khi vượt chính sách, khi cần làm lại và khi nhận kết quả. **Mobile Approval** nằm trong luồng chính của v1. |
| Kết quả nhận ở đâu? | Một bản thay đổi có thể xem và xuất thành patch trên máy A, kèm bằng chứng test và review. Checkout đang dùng được giữ nguyên. |
| Cách phục hồi? | Chọn **Checkpoint** để tạo Run mới. Lịch sử và dữ liệu của Run cũ vẫn còn. |
| Mô hình sử dụng? | Cá nhân, một chủ sở hữu, nhiều máy đã ghép nối. Mỗi Run gắn với một máy và một repo Git. |

## 2. Đường đi của một yêu cầu

```mermaid
flowchart TD
    A["Chọn dự án, máy, Team và workflow"] --> B["Máy A kiểm tra Git, quyền, CLI và dung lượng"]
    B --> C["C0 · Đóng băng đầu vào trong workspace riêng"]
    C --> D["Planner lập kế hoạch cục bộ"]
    D --> E{"Điện thoại duyệt phạm vi sửa?"}
    E -->|Yêu cầu sửa kế hoạch| D
    E -->|Từ chối| X["Dừng và giữ mốc an toàn"]
    E -->|Duyệt| F["Developer sửa trong phạm vi đã cấp"]
    F --> G["C1 · Lưu bản sửa"]
    G --> H["Test trên bản sao và review chỉ đọc"]
    H -->|Lỗi còn lượt sửa| F
    H -->|Hết lượt| Y["Bị chặn · Chờ chủ Run xử lý"]
    H -->|Đạt| I["C2 · Gắn bằng chứng vào bản đã kiểm tra"]
    I --> J{"Điện thoại nhận kết quả?"}
    J -->|Nhận| K["Máy A xuất patch cục bộ"]
    J -->|Yêu cầu sửa| D
    J -->|Từ chối| X
    X --> L["Tùy chọn tạo Run khác từ C0, C1 hoặc C2"]
    Y --> L
```

**Ví dụ xuyên suốt** · Trên máy Office, repo Banking đang có file bạn sửa dở. Chọn commit đã lưu và Team “Java Review” để sửa lỗi báo cáo quý. FARO chỉ rõ phần sửa dở bị loại khỏi đầu vào. Bạn duyệt cho Developer ghi vào workspace riêng. Test lỗi một lần, Developer sửa lại, Reviewer duyệt bản mới. Điện thoại hiển thị số file, kết quả test và loại hành động. Nhận kết quả tạo một patch trên Office. Mở lại checkout ban đầu vẫn thấy nguyên phần sửa dở.

Nếu cần kiểm tra nội dung kế hoạch hay diff, chọn **Xem tại máy A**. Bản mặc định chỉ cho phép duyệt từ xa những hành động mà thông tin tóm tắt đủ để quyết định. Có thể bắt buộc xem diff local trước khi nhận kết quả.

## 3. Màn hình cần có ngay

Một mục **Agent Workspace** trong FARO. Không thêm 14 mục vào sidebar chính.

| Khu vực | Việc làm chính | Trạng thái quan trọng |
|---|---|---|
| **Runs** · mặc định | Tạo lần chạy, chọn Task có sẵn hoặc nhập mục tiêu, xem timeline, dừng | Đang chạy, chờ tôi, mất liên lạc, cần xử lý, hoàn thành |
| **Projects** | Ghép máy, cấp quyền thư mục tại máy đó, chọn nguồn và chính sách | Chưa đăng ký, máy offline, CLI thiếu, code chưa commit, chính sách đổi |
| **Teams** | Tạo Agent, chọn prompt và skills, ghép đội, thử cấu hình, xuất bản phiên bản | Bản nháp, thiếu vai trò, có xung đột, sẵn sàng |
| **Workflows** | Chọn mẫu, đổi thứ tự bước hợp lệ, gắn vai trò, điều kiện và giới hạn | Bản nháp, cấu hình lỗi, phiên bản đang dùng |
| **Approvals** | Hộp thư yêu cầu duyệt, lịch sử quyết định, trạng thái máy đã nhận | Còn hạn, đã xử lý ở thiết bị khác, cần duyệt lại |

**Trong mỗi Run** có 4 tab. *Timeline* ghi người thực hiện và bước tiếp theo. *Team* hiển thị vai trò và quyền thực tế. *Checkpoints* cho so sánh và tạo Run mới. *Review* hiển thị yêu cầu duyệt, test và đầu ra. Trên máy A có thêm chi tiết phiên AI và diff. Trên điện thoại ưu tiên việc cần quyết định. Hiển thị alias máy và thời điểm đồng bộ ở mọi màn hình điều khiển.

**Tạo Run** gồm ba bước. Bước đầu chọn máy, project, revision và mục tiêu. Bước hai chọn Team, workflow và đọc danh sách quyền thực tế. Bước cuối kiểm tra đầu vào, phần thông tin gửi qua FARO, giới hạn thử lại và hai hành động cần duyệt. Nếu máy offline, bản đầu chỉ cho lưu nháp. Yêu cầu đã gửi mà máy vừa mất kết nối có thời hạn nhận đề xuất 5 phút, sau đó người dùng phải gửi mới.

```text
Agent Workspace / Runs / R-024                         Office · Đã đồng bộ 09:41
Báo cáo quý                         Java Review v3   · Feature v2   · [Dừng]
──────────────────────────────────────────────────────────────────────────────
Timeline                 Team                 Checkpoints             Review
09:12   Planner          Đã lập kế hoạch                               C0
09:18   Chủ dự án        Duyệt sửa trong workspace riêng               A1
09:32   Developer        3 file thay đổi                               C1
09:40   Test + Review    128/128 đạt · Reviewer đồng ý                 C2
09:41   Chờ bạn          Nhận patch trên Office                  [Xem yêu cầu]
```

## 4. Thứ tự đọc và triển khai

| Tài liệu | Quyết định cần kiểm chứng |
|---|---|
| [01 · Bộ khung](01-foundation.md) | Phân lớp local/cloud, dữ liệu, trạng thái, API, đồng bộ và quyền |
| [02 · Agent Team](02-agent-team.md) | Tạo đội, workflow có phiên bản, chuyển giao, retry và giới hạn |
| [03 · Checkpoint](03-checkpoint.md) | Lưu, so sánh, khôi phục, bảo vệ Git và xử lý sự cố |
| [04 · Mobile Approval](04-mobile-approval.md) | UX điện thoại, giao dịch duyệt, cạnh tranh giữa thiết bị và thu hồi |
| [05 · Kế hoạch triển khai](05-delivery.md) | Công việc theo thứ tự, test, chi phí, triển khai thử và điều kiện phát hành |

## 5. Giới hạn của bản đầu

- **Bao gồm** tạo đội thật, chỉnh workflow theo mẫu, checkpoint tự động và thủ công, tạo Run từ mốc cũ, duyệt bằng trình duyệt điện thoại, một adapter Codex và đầu ra local kiểm chứng được.
- **Để sau** nhiều agent cùng ghi và hợp nhất branch, chuyển Run giữa các máy, duyệt theo nhóm người, push notification nền, raw terminal từ xa, lịch chạy, trình kéo thả và thêm provider. Mở rộng qua dữ liệu đã có thay vì thêm loại Run mới.
- **Giữ ở local** source, đường dẫn, diff, transcript, secrets, checkpoint và nội dung bàn giao. Task và cấu hình bạn chủ động lưu trên web đi qua FARO. Nếu dùng model từ xa, CLI có thể gửi ngữ cảnh tới nhà cung cấp AI. [OpenAI mô tả luồng suy luận](https://openai.com/index/unrolling-the-codex-agent-loop/).
- **Quyền ngoài v1** tự sửa checkout gốc, commit vào branch người dùng, push, deploy, lệnh shell tự do và mở rộng quyền OS từ điện thoại. Nếu phát triển sau, mỗi hành động phải có chính sách và phê duyệt riêng.

## 6. Kiểm chứng đầu tiên

Dùng repo mẫu, một máy, một trình duyệt desktop và một điện thoại. Chạy thử toàn bộ chu trình với adapter mô phỏng trước khi kết nối Codex. Tắt tab, đổi phiên bản Team, bấm duyệt hai lần và ngắt mạng tại bước nhận kết quả. Chỉ tính đạt khi có đúng một kết quả, Run giữ nguyên cấu hình đã chốt và người dùng khôi phục được bản cũ.
