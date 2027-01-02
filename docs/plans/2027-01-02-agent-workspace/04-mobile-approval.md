---
status: done
module: agent-workspace
tags: [faro, agent-workspace, mobile, approval]
updated: 2027-01-02
---

# 04 · Mobile Approval

[Quay về kế hoạch](00-master.md) · [Checkpoint](03-checkpoint.md) · [Triển khai](05-delivery.md)

**Quyền duyệt** · Chỉ `admin` có sẵn và được cấp hoặc thu hồi `agentWorkspace`. `sub_admin` và `user` cần được cấp riêng. Chỉ chủ Run được duyệt. Kiểm tra lại quyền khi duyệt và khi máy nhận quyết định, kể cả khi màn hình đang mở. Local Agent dùng Node.js 20+ zero-dependency, lưu quyết định vào journal ở máy.

**Mục tiêu** · Chủ Run dùng trình duyệt điện thoại để biết mình sắp cho phép điều gì, trên máy nào, với bản nào và hệ thống đã thực sự làm gì. Không yêu cầu cài app mới. Desktop và điện thoại sử dụng cùng một quyết định.

## 1. Hai yêu cầu trong luồng chuẩn

| Yêu cầu | Phạm vi chính xác | Sau khi chấp nhận |
|---|---|---|
| A1 · Cho phép sửa | Máy, binding, Run, C0, kế hoạch, vùng ghi đã đăng ký, preset test, thời hạn và số lần sửa lại. | Máy mở một đợt chỉnh sửa có giới hạn. Chỉ áp dụng cho đúng Run và kế hoạch. |
| A2 · Nhận kết quả | Máy, Run, C2, bản thay đổi và bằng chứng test/review, đích xuất local cố định. | Máy tạo một patch đã kiểm chứng. Không sửa checkout gốc hoặc đẩy code đi. |

**Mặc định không cho duyệt qua mobile** các yêu cầu đọc bí mật, mở shell tùy ý, cấp network ngoài chính sách, chạy lệnh chưa đăng ký, push hoặc deploy. Yêu cầu từ CLI nằm ngoài hai loại trên chuyển thành `blocked` và hướng dẫn kiểm tra tại máy. Không tự ánh xạ nút “Duyệt” thành “Cho phép mọi lệnh”.

## 2. Hành trình màn hình 360–390 px

- **Vào inbox** từ badge “Chờ tôi” trên FARO hoặc link `/tools/agent-workspace/approvals/:id`. Link chỉ chứa ID, luôn yêu cầu đăng nhập và tải bản mới từ API. Cập nhật badge khi app mở, reconnect hoặc foreground. Push nền để sau.
- **Đọc quyết định**. Tên máy, project, hành động, lý do chờ, phạm vi, bằng chứng, giới hạn và thời gian còn lại xuất hiện trước nút. Không đưa dữ liệu nhạy cảm vào notification, URL hoặc log.
- **Xác nhận**. Nút chính nói rõ hậu quả. Bấm mở Sheet xác nhận lại hành động và máy. Nếu cần xác thực lại, quay về cùng yêu cầu sau khi thành công và kiểm tra phiên bản lần nữa.
- **Theo dõi**. Hiển thị riêng “Đã ghi nhận”, “Đang chờ máy”, “Máy đang thực hiện” và “Đã hoàn tất”. Khi người dùng quay lại, đọc dữ liệu từ server.

```text
‹ Chờ tôi                                 1 / 2
Banking Service                          Office
R-024 · Java Review v3              Còn 08:41

Nhận bản sửa trên Office
─────────────────────────────────────────────
Mốc                         C2 · lần 2
Thay đổi                      3 file · +42 −18
Kiểm thử                     128 / 128 đạt
Reviewer                     Đồng ý
Đồng bộ                      09:41 · trực tuyến

Tạo một file patch trên Office.
Không thay đổi nhánh bạn đang làm.
Nội dung code chỉ xem được tại máy.

[ Xem tại máy A ]        [ Yêu cầu sửa lại ]

[ Từ chối ]                 [ Tạo patch trên Office ]
```

Cho A1, thay thống kê diff bằng vùng ghi có tên dễ hiểu do chủ máy định nghĩa, giới hạn thời gian, số lần thử, preset test và chính sách mạng. Nếu các alias không đủ để quyết định, tắt duyệt từ xa và chuyển sang xem chi tiết local. “Xem tại máy A” hiển thị cách mở đúng Run trên máy, không tự đánh dấu đã xem.

Dùng `Sheet`, `Button` và `confirmDialog` của FARO. Tối thiểu 44 px cho vùng bấm, phân tách rõ hai hành động đối lập, hỗ trợ safe area, bàn phím, focus và trình đọc màn hình. Không chỉ dùng màu để báo rủi ro. Không hỗ trợ duyệt hàng loạt, vuốt để duyệt hay duyệt từ thông báo khóa màn hình.

## 3. Giao thức đề xuất

```mermaid
sequenceDiagram
    participant M as Máy A
    participant W as Worker và D1
    participant P as Điện thoại
    M->>W: Đăng ký yêu cầu cho hành động bất biến
    W-->>P: Báo inbox thay đổi
    P->>W: Tải yêu cầu và quyền hiện hành
    P->>W: Gửi quyết định kèm version và requestId
    W->>W: Kiểm tra chủ sở hữu, hạn, trạng thái và cập nhật có điều kiện
    W-->>P: Đã ghi nhận quyết định
    W-->>M: Báo có thay đổi
    M->>W: Xin nhận quyết định đúng phạm vi
    W-->>M: Xác nhận quyền thực thi cho đúng actionId
    M->>M: Kiểm tra lại mốc, policy, khóa và ghi journal
    M->>W: Báo hoàn tất hoặc cần xử lý
    W-->>P: Tải lại trạng thái
```

| Route dưới `/api/workspace` | Chủ thể | Hành vi |
|---|---|---|
| `POST /machine/runs/:id/approvals` | Máy được giao | Tạo một yêu cầu từ trạng thái chờ hợp lệ. Worker tự suy ra owner và đối chiếu phiên bản Run. |
| `GET /approvals`, `GET /approvals/:id` | Chủ Run | Trả summary và thời hạn hiện tại, không cache. |
| `POST /approvals/:id/decision` | Chủ Run | Nhận `approve`, `request_changes` hoặc `reject` có điều kiện. Không nhận tham số mới cho lệnh. |
| `POST /machine/approvals/:id/claim` | Máy được giao | Chuyển quyết định còn hiệu lực sang đã nhận đúng một hành động. |
| `POST /machine/approvals/:id/result` | Máy đã nhận | Xác nhận kết quả theo actionId, không thực hiện lại khi gửi trùng. |

Ví dụ body từ điện thoại. Nội dung hành động đã nằm trong yêu cầu trên server, điện thoại chỉ chọn quyết định.

```json
{
  "decision": "approve",
  "expectedVersion": 3,
  "actionId": "act-024-export-2",
  "clientRequestId": "phone-976"
}
```

**Dữ liệu ràng buộc** · Worker lưu owner, machineId và generation, bindingId, runId, stepId, attempt, loại hành động, actionId, checkpointId, mã phiên bản của nội dung và bằng chứng, phiên bản policy/manifest, phạm vi, số lần thử, expiresAt, version và actor. Máy giữ ánh xạ bất biến từ actionId tới nội dung đầy đủ, kiểm tra lại ngay trước tác động. Không nhận đường dẫn, source hoặc diff qua API duyệt.

### Quy tắc quyết định

1. Chỉ chủ Run có phiên đăng nhập hợp lệ, quyền hiện hành và máy chưa thu hồi được quyết định. Kiểm tra lại trực tiếp, không dựa vào thông tin đã cache. Dùng xác thực lại cho lần cấp quyền ghi khi phiên không còn mới. Đề xuất giới hạn 5 phút cho xác thực gần nhất, gắn xác nhận với đúng hành động và phiên. Nếu thiếu cơ chế xác thực lại, giữ bước ghi ở local.
2. Yêu cầu chờ tối đa **15 phút** theo đồng hồ server. Đây là hạn để máy nhận quyền. Đợt sửa sau khi đã nhận có ngân sách riêng, tối đa 60 phút hoạt động và hai lượt làm lại theo mẫu. Hết hạn trước khi nhận thì không tự gia hạn.
3. Cập nhật với điều kiện đồng thời đúng owner, trạng thái `pending`, version, actionId, chưa hết hạn, Run chưa dừng và binding còn hợp lệ. Chỉ thành công nếu đúng một hàng thay đổi. Quyết định và audit ghi cùng giao dịch, bản ghi audit phụ thuộc vào lần cập nhật thắng. [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/) cần kiểm tra cả trường hợp câu lệnh hợp lệ nhưng cập nhật 0 hàng.
4. `request_changes` vô hiệu yêu cầu hiện tại, trả về Planner và yêu cầu duyệt mới trước khi ghi. Chủ có thể nhập phản hồi trên web sau cảnh báo dữ liệu chuyển qua cloud, hoặc chỉ chọn lý do có sẵn. `reject` dừng Run, giữ mốc cũ. `approve` chỉ cho phép máy **nhận quyền** sau kiểm tra lần cuối.
5. Trước khi claim, kiểm tra lại quyền chủ, phiên/generation chưa thu hồi, thời hạn, trạng thái Run và không có lệnh dừng. Trước tác động, máy kiểm tra trạng thái local, bản hiện tại và chính sách dưới khóa. Nếu sai, đánh dấu `superseded` và xin duyệt lại. Không chuyển quyền sang kế hoạch khác.
6. Máy lưu journal khóa duy nhất theo actionId. A1 mở đúng một phạm vi ghi và ghi lại từng attempt đã dùng. A2 xuất tới một đích xác định, kiểm tra artifact trước khi báo xong. Nếu máy khởi động lại sau claim, tra cứu claim cũ và journal, không tự phát lại hành động khi chưa rõ kết quả.
7. Audit tách sự kiện chấp nhận, claim, hoàn tất, lỗi hoặc thu hồi. Sau khi đã thực thi, thao tác dừng chỉ chặn bước tiếp theo. Không hiển thị cho người dùng rằng tác động trước đó đã được hoàn tác.

Tham chiếu [OWASP Transaction Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html) cho ràng buộc hành động, thời hạn và kiểm tra phía server.

## 4. Các ca dễ sai

| Tình huống | Kết quả mong đợi |
|---|---|
| Màn hình cũ hoặc điện thoại offline | Khóa nút duyệt. Không lưu quyết định để tự gửi sau. Trở lại ứng dụng phải tải lại. |
| Máy A offline, điện thoại online | Hiện trạng thái chưa thể áp dụng. Mặc định tắt nút cấp quyền, cho phép từ chối. Nếu máy rớt mạng sau quyết định, đợi claim tới hạn. |
| Điện thoại và desktop quyết định trái nhau | Một giao dịch thắng. Thiết bị còn lại nhận `409` và hiển thị kết quả thực tế. |
| Double tap hoặc HTTP timeout | Gửi lại cùng requestId và payload trả kết quả cũ. Cùng ID khác payload trả `409`. Không tự tạo lần duyệt thứ hai. |
| Quá hạn hoặc checkpoint thay đổi | `410` nếu hết hạn, `409` nếu nội dung đã đổi. Chỉ máy mới tạo được yêu cầu thay thế sau khi kiểm tra lại. |
| Phiên bị thu hồi, logout, hạ quyền hoặc mất máy | Từ chối claim chưa thực hiện, đóng kết nối không hợp lệ, yêu cầu duyệt lại khi cần. Không thể đảm bảo hủy tức thì một bước đã chạy offline. |
| URL của người khác hoặc máy khác thử nhận | Trả lỗi không tiết lộ nội dung. Không có tác động hoặc quyền mới. |
| Đã tạo patch nhưng mất ACK | Xác minh patch và báo lại kết quả hiện có. Không tạo thêm bản. |

**Nghiệm thu** · Thử trên 360 px và 390 px, cùng một Run mở ở hai thiết bị. Một thao tác logic chỉ tạo một quyền được nhận. Không hiển thị “Hoàn tất” trước khi máy chứng minh kết quả.
