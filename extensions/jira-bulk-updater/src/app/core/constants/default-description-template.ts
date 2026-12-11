export const DEFAULT_DESCRIPTION_TEMPLATE = `*Requirement:*
{mappedName}

*Scope:*
* Module: Khảo sát chung phân hệ Khảo sát giá
* Chức năng: {mappedName}
* Giới hạn: Không làm ảnh hưởng đến các chức năng độc lập khác trong hệ thống.

*Technical Solution:*
* Phân tích kịch bản use case (UC), rà soát các luồng xử lý chính và các trường hợp ngoại lệ;
* Viết thuyết minh chi tiết cấu trúc dữ liệu, quy tắc ràng buộc nghiệp vụ và luồng xử lý;
* Bóc tách khối lượng công việc và lập bảng tính dự toán chi tiết theo định mức quy định.

*Output:*
Trước cập nhật:
* {mappedName}
Sau cập nhật:
{afterUpdate}

*Acceptance Criteria:*
* Tài liệu mô tả đầy đủ các luồng xử lý nghiệp vụ, không bỏ sót trường hợp biên.
* Bảng dự toán tính toán chính xác số liệu theo đúng định mức quy định của công ty.
* Tài liệu được BA, PM và Quản lý dự án phê duyệt nghiệm thu PASS.`;

export const DEFAULT_DPM_DESCRIPTION_TEMPLATE = `<p><strong>Requirement:</strong><br>{mappedName}</p>
<p><strong>Scope:</strong></p>
<ul>
  <li>Module: Khảo sát chung phân hệ Khảo sát giá</li>
  <li>Chức năng: {mappedName}</li>
  <li>Giới hạn: Không làm ảnh hưởng đến các chức năng độc lập khác trong hệ thống.</li>
</ul>
<p><strong>Technical Solution:</strong></p>
<ul>
  <li>Phân tích kịch bản use case (UC), rà soát các luồng xử lý chính và các trường hợp ngoại lệ;</li>
  <li>Viết thuyết minh chi tiết cấu trúc dữ liệu, quy tắc ràng buộc nghiệp vụ và luồng xử lý;</li>
  <li>Bóc tách khối lượng công việc và lập bảng tính dự toán chi tiết theo định mức quy định.</li>
</ul>
<p><strong>Output:</strong></p>
<p>Trước cập nhật:</p>
<ul>
  <li>{mappedName}</li>
</ul>
<p>Sau cập nhật:</p>
{afterUpdate}
<p><strong>Acceptance Criteria:</strong></p>
<ul>
  <li>Tài liệu mô tả đầy đủ các luồng xử lý nghiệp vụ, không bỏ sót trường hợp biên.</li>
  <li>Bảng dự toán tính toán chính xác số liệu theo đúng định mức quy định của công ty.</li>
  <li>Tài liệu được BA, PM và Quản lý dự án phê duyệt nghiệm thu PASS.</li>
</ul>`;
