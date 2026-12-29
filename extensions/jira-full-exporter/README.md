# Jira / Workhub Full Exporter (Chrome Extension MV3)

Extension Chrome hỗ trợ export toàn bộ danh sách issue từ cả **Jira Server** (`https://jira.viettelsoftware.com/issues/?jql=...`) lẫn **Workhub** (`https://dpm.viettelsoftware.com/pms/workhub/issues?...`) — bao gồm **nội dung chi tiết**, **custom fields**, **toàn bộ comments sắp xếp chuẩn theo thời gian (cũ -> mới)**, và **toàn bộ attachments + ảnh inline + ảnh Lightshot (`prnt.sc` / `prntscr.com`)**, đóng gói thành 1 tệp `.zip` offline **chia thư mục theo từng dự án** (có sẵn Lightbox phóng to ảnh khi click).

> **Lưu ý khi xem báo cáo HTML**: Hãy **giải nén (Extract All)** tệp `.zip` ra thư mục trước khi mở `index.html` hoặc `issue.html` để trình duyệt load được đầy đủ ảnh cục bộ trong `attachments/`.

## Cài đặt (Load Unpacked)

1. Mở Chrome và truy cập `chrome://extensions/`
2. Bật **Developer mode** (góc trên bên phải)
3. Nhấn **Load unpacked** -> chọn thư mục `jira-chrome-exporter` (nếu đã cài bản trước đó, nhấn nút **Reload**).

## Cách sử dụng

1. Mở màn hình tìm kiếm **Jira** hoặc **Workhub** khi đã đăng nhập.
2. Nhấn nút **Export Full (ZIP)** trên thanh toolbar (cạnh nút *Xuất dữ liệu* trên Workhub) hoặc bấm icon extension trên thanh công cụ Chrome.
3. Chọn **Nguồn export**:
   - *Tự động theo trang hiện tại*
   - *Cả Workhub + Jira Server cùng lúc (Gộp & cứu chéo)*: tự đối chiếu ticket Workhub sang Jira cũ (`VTHVTS0509-359-JIRA` <-> `VTHVTS0509-359`) để gộp comment, custom fields và cứu ảnh thiếu trên MinIO; có thể nhập thêm JQL Jira riêng nếu muốn lấy cả ticket chỉ có bên Jira.
4. Chọn **Đích xuất dữ liệu**:
   - *Tải 1 tệp .ZIP*
   - *Ghi trực tiếp vào thư mục*: ghi thẳng ra thư mục trên máy (không cần giải nén), tự bỏ qua ảnh/file đã hợp lệ và chỉ tải lại + ghi đè các file bị lỗi/thiếu ở lần chạy lại.
5. Kiểm tra tùy chọn (mặc định bật **Tạm dừng trước khi tải Lightshot (chờ tắt VPN rồi bấm tiếp)** để kéo xong toàn bộ issue/comment/đính kèm nội bộ trước khi tắt VPN tải ảnh Lightshot hoặc bỏ qua) và nhấn **Bắt đầu Export**.

## Cấu trúc tệp ZIP đầu ra

- `index.html`: Báo cáo tổng hợp offline (tìm kiếm, lọc theo dự án / status / đính kèm, xem ảnh inline, link tới trang riêng từng dự án và từng issue).
- `issues.csv`: Bảng Excel tổng hợp (UTF-8 BOM hỗ trợ tiếng Việt) gồm cột Project, cột chuẩn, comments đã sắp xếp thời gian và custom fields.
- `issues.json`: Dữ liệu JSON tổng hợp kèm `meta.projects` và danh sách lỗi (nếu có).
- `projects/<PROJECT-KEY>/`: Thư mục riêng cho từng dự án:
  - `index.html`: Báo cáo offline riêng của dự án đó.
  - `issues.csv`: Bảng CSV riêng của dự án đó.
  - `<ISSUE-KEY>/`: Thư mục độc lập cho từng issue:
    - `issue.html`: Trang HTML offline (link quay lại dự án và danh sách tổng).
    - `issue.md`: Bản Markdown sạch kèm metadata, mô tả, ảnh/file đính kèm và comments theo thứ tự thời gian.
    - `issue.json`: Dữ liệu JSON chi tiết riêng của issue.
    - `attachments/<filename>`: Toàn bộ file đính kèm & ảnh inline trong mô tả/comment.
