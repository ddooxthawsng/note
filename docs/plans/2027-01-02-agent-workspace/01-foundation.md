---
status: in-progress
module: agent-workspace
tags: [faro, agent-workspace, runtime, api]
updated: 2027-01-02
---

# 01 · Bộ khung thực thi

> [Bộ khung đã triển khai ở M0/M1](../../changes/2027-01-02-agent-workspace-m0-m1.md) dùng một mock workflow chỉ đọc và snapshot tổng hợp. Các hợp đồng còn lại là thiết kế cho những mốc tiếp theo.

[Quay về kế hoạch](00-master.md) · [Tiếp theo — Agent Team](02-agent-team.md)

## 1. Phân lớp và tích hợp vào FARO

```mermaid
flowchart LR
    subgraph Web["Desktop và mobile"]
      UI["Agent Workspace"]
    end
    subgraph CF["Cloudflare"]
      W["Worker Rust · Auth và điều phối"]
      DB[("D1 · Cấu hình, yêu cầu, trạng thái")]
      DO["ChatRoomDO · Báo có thay đổi"]
    end
    subgraph Local["Máy A"]
      L["Workspace Agent · chủ Run"]
      S[("Journal JSON và kho checkpoint")]
      P["Kiểm tra chính sách và cô lập"]
      AI["Codex qua stdio"]
      G["Bản làm việc riêng và test"]
    end
    UI <-->|"HTTPS"| W
    W <--> DB
    W --> DO
    DO -. "Sự kiện tài khoản" .-> UI
    L -->|"HTTPS và WSS outbound"| W
    DO -. "Đánh thức đúng máy" .-> L
    L <--> S
    L --> P
    P --> AI
    P --> G
```

**Nguyên tắc** · D1 giữ ý định của chủ tài khoản. Máy được chỉ định giữ bằng chứng thực thi. WebSocket báo có dữ liệu mới. Thông báo bị mất, lặp hoặc đến sai thứ tự không được trực tiếp kích hoạt một thao tác ghi.

| Thành phần đã có | Cách dùng trong kế hoạch |
|---|---|
| [Local Build Agent 2.6.0](../../../public/tool-build-agent.mjs) và [Build Hub](../../../cloudflare/src/build/mod.rs) | Dùng lại quy ước cấp danh tính máy, kết nối đi ra ngoài và thu hồi. Tách tiến trình thực thi AI cùng token chỉ dành cho Workspace. Không cấp shell/K8s cho token này. |
| [Quy tắc Build một phiên](../../changes/2026-12-31-build-single-session-background-sync.md) | Giữ nguyên khóa Build, bộ đếm và quy tắc đóng tab. AI không phát `build_exec`, `build_run` hay `build_stop`. Không đăng ký AI vào `BuildBackgroundHost`. |
| [ChatRoomDO](../../../cloudflare/src/chat_room_do.rs) | Dùng lớp SQLite hiện tại, thêm loại phòng `workspace-hub:{uid}` cho máy. Phân biệt thiết bị bằng danh tính đã xác thực, dùng Hibernation, không gửi log qua phòng Build. |
| [Events](../../../cloudflare/src/events.rs), [parser](../../../src/shared/lib/realtimeEventParser.ts), [realtimeEvents](../../../src/shared/lib/realtimeEvents.ts) | Trình duyệt dùng lại `/api/events/ws` qua `resolveWsUrl`, ticket 30 giây đúng path. Sự kiện `workspace_changed` chỉ báo cần tải lại dữ liệu. |
| [Phân quyền frontend](../../../src/shared/utils/permissions.ts) và [Rust](../../../cloudflare/src/domain.rs) | Chỉ `admin` mặc định có và được cấp/thu hồi `agentWorkspace`. `sub_admin` giữ nguyên 12 quyền cũ. `sub_admin` và `user` cần `permissions_json.agentWorkspace === true`. Mọi thao tác đều kiểm tra owner. |
| [Projects và navigation](../../../src/app/navigation/toolsRegistry.ts) | `/tools/agent-workspace/*` lazy-load qua `App.tsx`, `workspaceNavModel.ts`, registry và FeatureGuard. Dùng `@/shared/ui`. Giữ nguyên Tasks Pro, có thể tham chiếu `sourceTaskId` thuộc cùng chủ tài khoản. |

**RBAC** · `PATCH /api/admin/users/:uid` trả 403 nếu `sub_admin` thay đổi `agentWorkspace` của người khác, kể cả qua thao tác hàng loạt. Có quyền sử dụng không đồng nghĩa với được cấp lại. PATCH thiếu field này giữ nguyên giá trị khi sửa các quyền khác. Trình duyệt gọi `/api/workspace/*` bỏ qua cache user 5 giây. API máy cũng đọc lại quyền chủ máy. Không cho staff duyệt thay chủ Run.

**Đánh đổi về cài đặt** · Workspace chạy một tiến trình Node.js 20+ zero-dependency, phát hành một tệp `.mjs` riêng. Máy đã cài Build cần bật và ghép Workspace một lần. Đổi lại, thiết bị chỉ chạy AI có thể tắt quyền Build. Nếu cả hai tiến trình có cùng quyền OS và Build cho phép shell, người có quyền shell vẫn có thể tác động file ngoài workflow. Muốn tách quyền thực sự, dùng tài khoản OS hoặc sandbox riêng, không chia sẻ thư mục trạng thái với Build.

## 2. Đặt mã nguồn khi bắt đầu triển khai

| Vị trí dự kiến | Trách nhiệm |
|---|---|
| `src/tools/agent-workspace/` | `AgentWorkspacePage.tsx`, các màn hình, `workspaceApi.ts`, `workspaceStore.ts`. Store giữ UI và dữ liệu gần nhất, không lập lịch. |
| `src/shared/agent/` | Chỉ đưa helper thực sự dùng chung với Build/Logs tại đây. Không import xuyên các trang tool. |
| `cloudflare/src/workspace.rs` | Router, DTO, auth, cập nhật có điều kiện trong D1 và gửi thông báo. Tách module khi đủ lớn. |
| `cloudflare/src/lib.rs`, `chat_room_do.rs` | Gắn router, giới hạn dữ liệu nhạy cảm, phân loại đúng machine WS, dùng `build_internal_ws_headers()` và xử lý phòng Workspace. |
| `tools/workspace-agent/` | M1 có `workspace-agent.mjs` chạy độc lập. Client RFC 6455 dùng HTTP/HTTPS của Node, gửi Bearer trong header khi nâng cấp kết nối. Test trên Node 20, 22 và 24. Adapter Codex và checkpoint thuộc mốc sau. |
| `scripts/` | Fixture Git tạm, mô phỏng provider, test chuyển trạng thái, quyền, lỗi kết nối và hợp đồng JSON giữa Rust/TS/Node. |

Chỉ tạo file khi có hành vi thật. Không cần framework plugin, Redis hay hàng đợi ngoài. Khi triển khai, ghi bổ sung quy ước mới vào wiki theo quy trình repo trước khi viết code.

## 3. Dữ liệu và quyền sở hữu

**Các quan hệ** · Một Project có nhiều liên kết máy. Team sử dụng phiên bản Agent và ánh xạ vai trò của Workflow. Một Task có nhiều Run. Một Run có nhiều lần thử bước, các phiên AI, checkpoint và yêu cầu duyệt. Một lần thử được định danh bằng `(runId, stepId, attempt)`, một lần chạy lại từ checkpoint luôn có `runId` mới.

| D1 · bảng đề xuất | Dữ liệu tối thiểu và ràng buộc |
|---|---|
| `aw_machines` | Owner, machineId, alias, token hash, generation, revokedAt, phiên bản giao thức và khả năng đã xác nhận. Khi chờ ghép chỉ lưu hash mã ghép và hạn. Tiêu thụ mã một lần bằng cập nhật có điều kiện. Token gốc ở máy. |
| `aw_projects`, `aw_bindings` | Owner, projectId, tên hiển thị. Binding gồm projectId, machineId, bindingId và policyRevision. Không đồng bộ đường dẫn. |
| `aw_definitions` | Owner, kind (agent/team/workflow), id, version, JSON có schema, trạng thái. Bản đã xuất bản bất biến. Prompt dùng lại nằm trong phiên bản Agent. |
| `aw_runs` | Owner, taskId, runId, parentRunId, sourceCheckpointId, bindingId, machineId, generation, mục tiêu nhập trên web, manifest đã chốt, desiredState, lastSeq, trạng thái local gần nhất, summary, timestamps. Unique `(owner, clientRequestId)`. |
| `aw_checkpoints` | Chỉ mục mốc để hiển thị trên web. Owner, runId, checkpointId, loại, attempt, tổng thay đổi, createdAt, availability. Chỉ máy của Run được cập nhật. Nội dung và tên file ở local. |
| `aw_approvals` | Định danh hành động và trạng thái tiêu thụ theo [đặc tả duyệt](04-mobile-approval.md). Chỉ một yêu cầu hiện hành cho mỗi cổng duyệt và lần thử. |
| `aw_audit` | Sự kiện quản trị và duyệt, actor, runId, kết quả, thời gian, requestId. Không có nội dung lệnh hoặc transcript. |

Index cho danh sách Run theo `(owner, updatedAt)`, công việc máy theo `(machineId, desiredState, updatedAt)` và inbox theo `(owner, status, expiresAt)`. Kiểm tra query plan bằng dữ liệu thử. Chọn số migration tiếp theo lúc triển khai, không ghi đè migration đang soạn.

Migration `0022` đặt `generation` mặc định 1 trên máy và Run. Thu hồi máy tăng generation một lần. CHECK và index `aw_one_active` đã bao gồm `running`, `waiting_approval`, `blocked` và `stopping` để giữ chỗ cho M2–M4. M1 chỉ cho chuyển bước theo `mock-review-v1`. Trước khi bật trạng thái mới cần cập nhật đồng thời Worker, UI và Agent.

**Máy A** lưu đường dẫn thực, repo identity, danh sách lệnh test đã đăng ký, ánh xạ CLI, journal Run/step, sessionId của provider, artifact, checkpoint, quyết định đã dùng và hàng đợi đồng bộ. M1 lưu `identity.json`, binding và journal từng Run ngoài repo. Ghi tệp tạm cùng thư mục, `fsync` rồi `renameSync`. Ghi `claimId` và `seq` trước khi gửi, đối soát inbox khi mất ACK. `runner.lock` mở với `wx` chứa PID, chỉ thu hồi khóa hợp lệ khi xác nhận PID đã chết. Lệnh `stop` ghi cờ riêng để tránh ghi đè journal. Hạn chế quyền đọc cho user chạy agent. Không sao chép token của CLI vào D1 hoặc prompt.

**Quy tắc dữ liệu** · UI ghi rõ phần nào được lưu đám mây trước khi bấm chạy. Cho chọn tham chiếu prompt, skill và task local bằng ID nếu có nội dung riêng tư. Chế độ metadata chỉ nhận enum, ID mờ, số liệu và chuỗi người dùng đã cho phép. Loại bỏ stdout, stderr, tên file, stack trace và văn bản tự do từ model ngay tại máy. Kiểm thử cả HTTP, WebSocket, log lỗi và analytics.

## 4. Vòng đời thực thi

| Trạng thái | Ai được làm gì | Chuyển tiếp |
|---|---|---|
| `queued` | Worker giữ yêu cầu có thời hạn. Máy đích nhận bằng cập nhật có điều kiện. | `preflight`, `cancelled`, `expired` |
| `preflight` | Máy khóa Run, kiểm tra phiên bản, project, commit, quyền, dung lượng và CLI. | `running` sau khi có C0 hợp lệ, `blocked`, `stopping` hoặc `failed` |
| `running` | Máy thực thi bước đã cho phép, giữ journal trước và sau tác động. | `waiting_approval`, `blocked`, `stopping`, `succeeded`, `failed` |
| `waiting_approval` | Giải phóng process AI khi an toàn, giữ checkpoint. Chỉ chạy tiếp sau khi máy nhận quyết định hợp lệ. | `running`, `blocked`, `stopping`, `cancelled` |
| `blocked` | Chờ sửa điều kiện, duyệt lại hoặc xác minh tác động dang dở. Không tự thử lại thao tác ghi chưa rõ kết quả. | `preflight` để kiểm lại và tiếp tục từ mốc hợp lệ, `waiting_approval`, `failed`, `cancelled` |
| `stopping` | Máy dừng cây tiến trình, không khởi tạo bước tiếp theo. | `cancelled` sau khi xác nhận, `blocked` nếu chưa thể đối soát |
| `succeeded / failed / cancelled / expired` | Kết thúc, lịch sử chỉ đọc. | Chạy lại sinh Run mới |

- `desiredState = stop` có ưu tiên cao hơn cấp quyền mới. Run đang thực thi đi qua `stopping` khi máy nhận được yêu cầu. Giao diện báo “Đã yêu cầu dừng” đến khi nhận xác nhận. Mất mạng không thể bảo đảm dừng tức thì, máy có nút dừng tại chỗ.
- `offline` là trạng thái kết nối, không phải kết quả Run. Nếu mất mạng, chỉ hoàn tất bước đã cấp quyền trong thời gian cho phép. Chặn bước ghi mới, phê duyệt và xuất kết quả đến khi đối soát lại. Đóng trình duyệt không hủy Run.
- Mặc định một Run hoạt động trên mỗi binding. Mỗi máy phục vụ một Run lúc đầu. Tăng giới hạn sau khi đo tải. Khóa theo repo thực để hai alias trỏ cùng thư mục không tạo hai người ghi. Không đổi máy đích giữa chừng.
- Khi restart, đọc journal và kiểm tra process còn sống. Chỉ chạy lại bước an toàn. Nếu đã có artifact hoàn chỉnh, xác minh nó và đồng bộ kết quả. Nếu không xác định được tác động, chuyển `blocked`. Không hứa thực thi đúng một lần trên mạng.

## 5. API v1 dự kiến

Tiền tố `/api/workspace`. Mọi mutation kiểm tra danh tính, quyền hiện tại, owner và phiên bản. ID từ client không xác lập danh tính. Tách auth trình duyệt và auth máy.

| Chủ thể | Hợp đồng HTTP / WS | Ghi chú |
|---|---|---|
| Chủ tài khoản và máy | `POST /pairings`, `POST /machine/enroll`, `POST /machines/:id/revoke` | Mã một lần, hết hạn ngắn, hạn chế thử, hiển thị alias và xác nhận tại máy. Thu hồi đổi generation, vô hiệu quyền đang chờ và ngắt socket. |
| Chủ tài khoản | `GET/POST /projects`, `GET/POST /definitions`, `POST /definitions/:id/publish` | Chỉ cấu hình hợp lệ mới được phát hành. Máy đăng ký binding sau khi người dùng chọn thư mục tại local. |
| Chủ tài khoản | `POST /runs`, `GET /runs`, `GET /runs/:id`, `POST /runs/:id/stop` | Tạo, quan sát, hủy. Tạo từ checkpoint dùng cùng POST cùng thông tin nguồn. |
| Chủ tài khoản | `GET /runs/:id/checkpoints`, `POST /runs/:id/checkpoint-requests` | Xem metadata và yêu cầu lưu ở ranh giới bước. Ghi một ID yêu cầu trong trạng thái mong muốn của Run, trả lại cùng ID nếu đã chờ lưu. Ghim và xóa chỉ thực hiện tại máy. |
| Máy | `POST /machine/bindings`, `GET /machine/ws`, `GET /machine/inbox`, `POST /machine/runs/:id/claim` | Bearer header máy riêng. WS báo có việc, chỉ máy đúng binding và generation được claim. |
| Máy | `POST /machine/runs/:id/events`, `POST /machine/runs/:id/snapshot` | Batch sự kiện có seq tăng dần, bù phần thiếu hoặc gửi lại trạng thái đã kiểm chứng. |
| Hai phía | [API duyệt](04-mobile-approval.md) | Chủ quyết định, máy xác minh và xác nhận kết quả. |

```json
{
  "schemaVersion": 1,
  "clientRequestId": "req-042",
  "bindingId": "office-banking",
  "taskId": "quarterly-012",
  "goal": "Sửa lỗi báo cáo quý",
  "team": {"id": "java-review", "version": 3},
  "workflow": {"id": "feature", "version": 2},
  "input": {"kind": "registeredRevision", "revisionId": "rev-019"}
}
```

Worker kiểm tra ID thuộc cùng owner và phiên bản công bố. Máy đối chiếu `revisionId` với commit đã đăng ký. Nếu commit thay đổi, trả `INPUT_CHANGED` và yêu cầu chọn lại. Cùng requestId và cùng payload trả Run đã tạo. Cùng ID khác payload trả `409`. Từ chối field điều khiển tùy ý như `cwd`, `command`, `env`, `skipApproval`.

Để tạo từ mốc cũ, thay `input` bằng `{"kind":"checkpoint","parentRunId":"R-024","sourceCheckpointId":"cp-024-1"}` và cấp requestId mới. Đối chiếu binding, lịch sử Run và tình trạng mốc ở cả hai phía. Để chạy một mục tiêu mới không liên kết Tasks Pro, bỏ `taskId` và để Worker cấp ID nhóm các lần chạy. Chọn Task có sẵn chỉ dùng ID và mục tiêu người dùng xác nhận, không tự đồng bộ nội dung note hay attachment.

## 6. Chống mất đồng bộ và lạm dụng

1. Máy ghi sự kiện và trạng thái local vào cùng giao dịch. Chỉ gửi summary tối đa 4 KiB/sự kiện, giới hạn batch. Worker kiểm tra schema và máy trước khi áp dụng.
2. Khi nhận `seq <= lastSeq`, xác nhận lại dữ liệu đã xử lý. Nếu thiếu seq, yêu cầu bù từ mốc gần nhất. Không ghi đè trạng thái cuối bằng dữ liệu cũ. Quyết định duyệt chỉ đọc từ bảng approvals.
3. Khi reconnect, đồng bộ thu hồi, lệnh dừng, quyết định, sau đó mới chạy bước mới. Kiểm tra lại khi mở app, foreground và định kỳ thưa, có backoff. Nếu thiết bị mất kết nối lâu, đánh dấu dữ liệu cũ.
4. Browser dùng `Cache-Control: no-store` cho Run và approvals. Không đẩy mutation điều khiển vào hàng đợi offline của Notes. Không dùng token trên URL. Mọi route máy chỉ nhận token máy ở header, không chấp nhận WS ticket người dùng.
5. Adapter và script test hoạt động trong phạm vi tối thiểu. Chặn ghi ngoài workspace, cấm thông tin xác thực thừa, lệnh tự do, cấu hình plugin tự bật và mạng ngoài nhu cầu được cấp. Nếu không chứng minh được cô lập trên môi trường đích, từ chối thực thi có rủi ro.

**Điều kiện qua bước nền** · Hai trình duyệt nhìn thấy cùng Run, máy khác không nhận được việc, đóng tab không dừng Run, agent cũ hiển thị “Cần cài Workspace Agent”, các test Build một phiên vẫn giữ nguyên.
