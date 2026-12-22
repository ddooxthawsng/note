import {
  JIRA_EXTENSIONS_BUILT_AT,
  JIRA_EXTENSIONS_META,
  type ExtensionBuildMeta,
} from './extensionsMeta.generated'

export type BrowserTarget = 'all' | 'chrome' | 'firefox'
export type JiraToolId = 'exporter' | 'bulkUpdater'

export interface JiraToolDef {
  id: JiraToolId
  name: string
  subtitle: string
  badge: string
  targets: string[]
  highlights: string[]
  chrome: ExtensionBuildMeta
  firefox: ExtensionBuildMeta
}

export interface BrowserShortcut {
  id: string
  browser: 'chrome' | 'edge' | 'firefox'
  label: string
  url: string
  note: string
}

export interface CompatRow {
  feature: string
  chromeEdge: string
  firefox: string
  firefoxSupported: 'full' | 'partial'
}

export interface GuideStep {
  title: string
  detail: string
  code?: string
}

export interface FaqItem {
  question: string
  answer: string
}

export { JIRA_EXTENSIONS_BUILT_AT }

export const JIRA_TOOLS: JiraToolDef[] = [
  {
    id: 'exporter',
    name: 'Jira / Workhub Full Exporter',
    subtitle: 'Export toàn bộ issues, comments theo dòng thời gian, custom fields & toàn bộ ảnh/file đính kèm thành bộ báo cáo offline.',
    badge: 'MV3 · Content Script + Proxy Fetch',
    targets: [
      'https://jira.viettelsoftware.com/issues/?jql=...',
      'https://dpm.viettelsoftware.com/pms/workhub/issues?...',
    ],
    highlights: [
      'Hỗ trợ 2 chế độ: Tự động theo trang hiện tại hoặc Gộp & cứu chéo Workhub + Jira cũ (đối chiếu key -JIRA).',
      'Tải toàn bộ attachments, ảnh inline, ảnh MinIO & Lightshot (prnt.sc) với 4–64 luồng song song.',
      'Xuất đầy đủ index.html (có tìm kiếm & Lightbox ảnh), issues.csv (UTF-8 BOM), issues.json và tách lẻ từng project/issue (.html/.md/.json).',
      'Giao diện 2 cột theo dõi trực tiếp các luồng đang chạy & nhật ký (live telemetry), kèm timeout/watchdog, hedged GET chống treo và tự mở rộng luồng tải song song.',
      'Firefox MV3: tự động ẩn/khóa chế độ ghi thư mục trực tiếp (chỉ dùng .ZIP) và nhắc cấp quyền trang web nếu thiếu.',
    ],
    chrome: JIRA_EXTENSIONS_META.exporter.chrome,
    firefox: JIRA_EXTENSIONS_META.exporter.firefox,
  },
  {
    id: 'bulkUpdater',
    name: 'Jira Bulk Updater',
    subtitle: 'Cập nhật hàng loạt Budget/ULNL (MM), đổi tiêu đề bị trùng theo pool & đồng bộ Description trên Jira Server & DPM Workhub.',
    badge: 'MV3 · Side Panel / Firefox Sidebar',
    targets: [
      'https://jira.viettelsoftware.com/*',
      'https://dpm.viettelsoftware.com/*',
    ],
    highlights: [
      'Rule 1 (Budget): lọc theo Thời gian log (==, >=, <=, >) & Budget cũ rồi tự nâng lên Budget mới.',
      'Rule 2 (Tiêu đề trùng): phát hiện nhóm tiêu đề trùng, giữ nguyên prefix [Tag] [Key] và cấp tên mới từ Pool (không lặp).',
      'Rule 3 (Description): đồng bộ mẫu chuẩn hoặc tìm & thay thế theo tên task trích xuất từ tiêu đề.',
      'Xem trước Diff chi tiết trước khi chạy, hỗ trợ sửa tay từng dòng & chạy trên Side Panel (Chrome/Edge) hoặc Sidebar (Firefox).',
    ],
    chrome: JIRA_EXTENSIONS_META.bulkUpdater.chrome,
    firefox: JIRA_EXTENSIONS_META.bulkUpdater.firefox,
  },
]

export const BROWSER_SHORTCUTS: BrowserShortcut[] = [
  {
    id: 'chrome-ext',
    browser: 'chrome',
    label: 'Chrome Extensions',
    url: 'chrome://extensions/',
    note: 'Bật Developer mode & Load unpacked',
  },
  {
    id: 'edge-ext',
    browser: 'edge',
    label: 'Edge Extensions',
    url: 'edge://extensions/',
    note: 'Bật Developer mode & Load unpacked',
  },
  {
    id: 'ff-debug',
    browser: 'firefox',
    label: 'Firefox Debugging',
    url: 'about:debugging#/runtime/this-firefox',
    note: 'Nạp tiện ích tạm thời (.zip hoặc manifest.json)',
  },
  {
    id: 'ff-addons',
    browser: 'firefox',
    label: 'Firefox Add-ons & Permissions',
    url: 'about:addons',
    note: 'Kiểm tra / bật Quyền hạn cho Jira & DPM',
  },
  {
    id: 'ff-config',
    browser: 'firefox',
    label: 'Firefox Config (Dev/ESR)',
    url: 'about:config',
    note: 'Đặt xpinstall.signatures.required = false (cài vĩnh viễn trên Dev/ESR)',
  },
]

export const COMPAT_MATRIX: CompatRow[] = [
  {
    feature: 'Export 1 tệp .ZIP offline (HTML / CSV / JSON / MD + Attachments)',
    chromeEdge: 'Hỗ trợ đầy đủ',
    firefox: 'Hỗ trợ đầy đủ (Firefox 128+)',
    firefoxSupported: 'full',
  },
  {
    feature: 'Ghi trực tiếp vào thư mục máy tính (showDirectoryPicker)',
    chromeEdge: 'Hỗ trợ đầy đủ',
    firefox: 'Không hỗ trợ (Firefox không có File System Access API; dùng chế độ .ZIP)',
    firefoxSupported: 'partial',
  },
  {
    feature: 'Giao diện bảng điều khiển Bulk Updater',
    chromeEdge: 'Side Panel (cạnh phải trình duyệt)',
    firefox: 'Sidebar (sidebar_action — mở bằng icon hoặc Ctrl+B / Alt+Shift)',
    firefoxSupported: 'full',
  },
  {
    feature: 'Tự động bắt JWT token & bộ lọc khi bấm "Lọc" trên DPM Workhub',
    chromeEdge: 'Hỗ trợ đầy đủ (webRequest + MAIN world hook)',
    firefox: 'Hỗ trợ đầy đủ (Firefox 128+)',
    firefoxSupported: 'full',
  },
  {
    feature: 'Lưu cài đặt extension qua các lần mở lại trình duyệt',
    chromeEdge: 'Vĩnh viễn với Load unpacked (Developer mode)',
    firefox: 'Tạm thời qua about:debugging (nạp lại khi restart Firefox) hoặc vĩnh viễn trên Developer Edition / Nightly / ESR',
    firefoxSupported: 'partial',
  },
]

export const CHROME_INSTALL_STEPS: GuideStep[] = [
  {
    title: 'Bước 1 — Tải và giải nén bản Chrome / Edge (.zip)',
    detail: 'Nhấn nút "Tải bản Chrome / Edge (.zip)" ở thẻ tool muốn dùng, sau đó giải nén tệp .zip ra một thư mục cố định trên máy (ví dụ D:\\Tools\\jira-full-exporter). Không xóa thư mục này sau khi cài.',
  },
  {
    title: 'Bước 2 — Mở trang quản lý Extension',
    detail: 'Mở tab mới và truy cập chrome://extensions/ (trên Chrome) hoặc edge://extensions/ (trên Microsoft Edge). Bật công tắc "Developer mode" (Chế độ dành cho nhà phát triển) ở góc trên.',
    code: 'chrome://extensions/',
  },
  {
    title: 'Bước 3 — Load unpacked',
    detail: 'Bấm nút "Load unpacked" (Tải tiện ích đã giải nén) → chọn đúng thư mục vừa giải nén có chứa tệp manifest.json.',
  },
  {
    title: 'Bước 4 — Ghim icon lên thanh công cụ',
    detail: 'Bấm biểu tượng mảnh ghép (Extensions) cạnh thanh địa chỉ → ghim Jira Full Exporter / Jira Bulk Updater để mở nhanh khi đang xem Jira hoặc DPM Workhub.',
  },
]

export const FIREFOX_INSTALL_STEPS: GuideStep[] = [
  {
    title: 'Yêu cầu phiên bản trình duyệt',
    detail: 'Sử dụng Mozilla Firefox 128 trở lên (Firefox chuẩn, Firefox Developer Edition, Nightly hoặc ESR đều hỗ trợ MV3 + MAIN world script).',
  },
  {
    title: 'Cách 1 (Khuyên dùng cho Firefox thường) — Load Temporary Add-on',
    detail: 'Tải tệp bản Firefox (.zip) bên trên. Mở tab mới vào about:debugging#/runtime/this-firefox → bấm "Load Temporary Add-on..." → chọn trực tiếp tệp .zip vừa tải (hoặc giải nén rồi chọn manifest.json). Lưu ý: Firefox thường sẽ gỡ add-on tạm thời khi bạn tắt hẳn trình duyệt, chỉ cần nạp lại 5 giây khi cần dùng.',
    code: 'about:debugging#/runtime/this-firefox',
  },
  {
    title: 'Bước QUAN TRỌNG trên Firefox — Cấp quyền truy cập trang web (MV3 Host Permissions)',
    detail: 'Theo chính sách MV3 của Firefox, host_permissions không tự bật mặc định. Nếu chưa cấp quyền, extension sẽ báo thiếu quyền khi gọi API Jira/DPM:',
    code: 'about:addons',
  },
  {
    title: '3 cách cấp quyền nhanh trên Firefox',
    detail: '• Bulk Updater: mở Sidebar → nếu thấy banner vàng "Firefox chưa cấp quyền...", bấm nút "Cấp quyền" ngay.\n• Full Exporter: bấm trực tiếp icon Extension trên thanh công cụ Firefox (popup xin quyền sẽ bật ra).\n• Hoặc vào about:addons → chọn tên Extension → tab Quyền hạn (Permissions) → bật quyền truy cập jira.viettelsoftware.com, dpm.viettelsoftware.com, api-dpm.viettelsoftware.com, minio.viettelsoftware.com.',
  },
  {
    title: 'Cách 2 (Cài vĩnh viễn không mất khi tắt Firefox) — Developer Edition / ESR',
    detail: 'Trên Firefox Developer Edition, Nightly hoặc ESR: mở about:config → tìm xpinstall.signatures.required → đổi thành false. Sau đó vào about:addons → bấm icon bánh răng → "Install Add-on From File..." → chọn tệp .zip bản Firefox.',
    code: 'xpinstall.signatures.required',
  },
]

export const EXPORTER_USAGE_STEPS: GuideStep[] = [
  {
    title: '1. Mở màn hình danh sách issue đã đăng nhập',
    detail: 'Mở Jira Server (jira.viettelsoftware.com/issues/?jql=...) hoặc DPM Workhub (dpm.viettelsoftware.com/pms/workhub/issues?...). Nút "Export Full (ZIP)" sẽ tự xuất hiện trên thanh toolbar, hoặc bạn bấm icon Extension trên thanh công cụ.',
  },
  {
    title: '2. Chọn Nguồn export phù hợp',
    detail: '• Tự động theo trang hiện tại: lấy đúng bộ lọc JQL hoặc Workhub hiện hành.\n• Cả Workhub + Jira Server cùng lúc (Gộp & cứu chéo): tự đối chiếu ticket Workhub sang Jira cũ (VTHVTS0509-359-JIRA <-> VTHVTS0509-359) để gộp comments, custom fields và cứu các ảnh bị thiếu trên MinIO.',
  },
  {
    title: '3. Đồng bộ bộ lọc Workhub (nếu dùng DPM)',
    detail: 'Nếu mở từ Workhub, extension tự bắt Authorization token & bộ lọc khi bạn bấm "Lọc". Có thể bấm "Đồng bộ lại bộ lọc" trong modal nếu bạn vừa đổi điều kiện lọc.',
  },
  {
    title: '4. Chọn Đích xuất dữ liệu & Tùy chọn',
    detail: '• Trên Firefox: chọn "Tải 1 tệp .ZIP" (hệ thống tự khóa tùy chọn thư mục vì Firefox không có showDirectoryPicker).\n• Trên Chrome / Edge: có thể chọn .ZIP hoặc "Ghi trực tiếp vào thư mục" để chạy incremental, bỏ qua file đã hợp lệ và chỉ tải lại file lỗi.\n• Chọn số luồng tải (mặc định 32 luồng) rồi bấm "Bắt đầu Export".',
  },
  {
    title: '5. Xem báo cáo offline sau khi tải',
    detail: 'Bắt buộc giải nén (Extract All) tệp .zip ra thư mục trước khi mở index.html hoặc issue.html để trình duyệt nạp được đầy đủ ảnh cục bộ trong attachments/.',
  },
]

export const EXPORTER_OUTPUT_TREE = `workhub-export-YYYYMMDD-HHMMSS.zip
├── index.html                   # Báo cáo tổng hợp offline (tìm kiếm, lọc, Lightbox ảnh)
├── issues.csv                   # Bảng Excel UTF-8 BOM (Project, fields, comments theo thời gian)
├── issues.json                  # Dữ liệu JSON tổng hợp + meta.projects + danh sách lỗi
└── projects/
    └── <PROJECT-KEY>/
        ├── index.html           # Báo cáo riêng của dự án
        ├── issues.csv           # Bảng CSV riêng của dự án
        └── <ISSUE-KEY>/
            ├── issue.html       # Trang HTML độc lập của từng issue
            ├── issue.md         # Bản Markdown sạch kèm metadata, mô tả & comments
            ├── issue.json       # JSON chi tiết riêng của issue
            └── attachments/     # Toàn bộ file đính kèm & ảnh inline/Lightshot`

export const BULK_UPDATER_USAGE_STEPS: GuideStep[] = [
  {
    title: '1. Mở Side Panel (Chrome/Edge) hoặc Sidebar (Firefox)',
    detail: 'Mở tab Jira hoặc DPM Workhub đã đăng nhập, sau đó bấm icon Jira Bulk Updater. Trên Firefox, bảng điều khiển mở trong Sidebar (có thể bấm lại icon hoặc Ctrl+B để bật/tắt).',
  },
  {
    title: '2. Kiểm tra kết nối & cấp quyền (nếu dùng Firefox)',
    detail: 'Header sẽ hiển thị tên user đang đăng nhập và tab kết nối. Nếu trên Firefox thấy thông báo vàng "Firefox chưa cấp quyền...", bấm nút "Cấp quyền" ngay trong panel. Với DPM Workhub, hãy bấm nút "Lọc" trên web DPM 1 lần nếu extension báo chưa bắt được token.',
  },
  {
    title: '3. Nạp nguồn dữ liệu & Quét bản ghi',
    detail: 'Bấm "Lấy JQL từ tab trình duyệt" / "Lấy bộ lọc vừa bấm Lọc trên DPM" (hoặc dán link/JQL trực tiếp) → bấm "Quét & Xem trước" để tải danh sách issue và editmeta.',
  },
  {
    title: '4. Cấu hình 3 quy tắc cập nhật hàng loạt',
    detail: '• Rule 1 (Cập nhật Budget): chọn trường Budget (Jira tự nhận diện custom field, DPM dùng SYSTEM:BUDGET_MM), điều kiện Thời gian log, Budget cũ → Budget mới.\n• Rule 2 (Đổi tiêu đề bị trùng): chọn đổi toàn bộ nhóm trùng hay giữ 1 bản ghi, chọn kiểu giữ prefix [Tag] [Key] và chỉnh sửa Pool tên task.\n• Rule 3 (Cập nhật Description): áp dụng cho tất cả hoặc chỉ ticket đổi tiêu đề/thiếu mô tả; chọn chế độ đồng bộ theo section mẫu hoặc tìm & thay thế {mappedName}.',
  },
  {
    title: '5. Kiểm tra Diff, sửa tay (nếu muốn) & Thực thi',
    detail: 'Lọc theo tab "Cần cập nhật / Trùng tiêu đề / Lỗi", tick chọn các ticket muốn sửa (có thể sửa inline tiêu đề hoặc description từng dòng), rồi bấm "Thực thi cập nhật" và theo dõi tiến độ từng bản ghi.',
  },
]

export const JIRA_FAQ: FaqItem[] = [
  {
    question: 'Firefox báo lỗi CORS / 403 / "Firefox chưa cấp quyền truy cập..." khi chạy tool?',
    answer: 'Firefox MV3 mặc định để host_permissions ở trạng thái chưa cấp. Với Bulk Updater, bấm nút "Cấp quyền" màu vàng ở đầu Sidebar. Với Full Exporter, bấm trực tiếp vào icon Extension trên thanh công cụ Firefox hoặc vào about:addons → chọn Extension → tab Quyền hạn (Permissions) và bật tất cả domain vietelsoftware.com.',
  },
  {
    question: 'Bấm "Quét & Xem trước" trên DPM Workhub báo chưa bắt được token?',
    answer: 'DPM Workhub lưu JWT trong bộ nhớ ứng dụng/header request. Hãy mở tab dpm.viettelsoftware.com đã đăng nhập, bấm nút "Lọc" một lần (hoặc nhấn F5 tải lại trang), extension sẽ tự bắt Bearer token và bộ lọc JSON ngay lập tức.',
  },
  {
    question: 'Mở index.html trong file ZIP sau khi export không thấy ảnh?',
    answer: 'Windows cho phép xem trước file bên trong .zip nhưng trình duyệt không load được ảnh tương đối từ attachments/ khi chưa giải nén. Hãy chuột phải vào tệp .zip → Extract All (Giải nén toàn bộ) rồi mới mở index.html.',
  },
  {
    question: 'Trên Firefox bị mất extension sau khi tắt và mở lại trình duyệt?',
    answer: 'Do Firefox bản chuẩn chỉ cho phép nạp extension chưa ký qua about:debugging dưới dạng Temporary Add-on cho phiên hiện tại. Để cài vĩnh viễn, hãy dùng Firefox Developer Edition hoặc Firefox ESR và đặt xpinstall.signatures.required = false trong about:config.',
  },
]
