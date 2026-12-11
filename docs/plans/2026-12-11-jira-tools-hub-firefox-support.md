---
status: done
module: jira-tools
tags: [jira, firefox, extensions, ui]
updated: 2026-12-11
---

# Jira & Workhub Tools Hub + Firefox MV3 Support

Liên kết: [[00-Index]] · [[conventions]] · [[runbook]] · [[Task-Board.base]]

## Tóm tắt
- Đưa 2 bộ extension Jira/Workhub vào repo tại `extensions/jira-full-exporter/` và `extensions/jira-bulk-updater/`.
- Bổ sung đầy đủ hỗ trợ **Firefox 128+ MV3** cho cả 2 extension (`manifest.firefox.json`, `browser` / `chrome` namespace fallback, `sidebar_action` thay `sidePanel`, `permissions.request` theo user-gesture và kiểm tra quyền trên Firefox, khóa `showDirectoryPicker` trên Firefox).
- Tạo script đóng gói ZIP chuẩn POSIX (`scripts/build-jira-extensions.mjs`) xuất 4 gói `.zip` vào `public/extensions/` cùng metadata `src/tools/jira/extensionsMeta.generated.ts` và test kiểm chứng `scripts/jira-extensions.test.mjs`.
- Tạo màn hình `/tools/jira` (`src/tools/jira/JiraToolsPage.tsx` + `src/tools/jira/jiraToolsData.ts`) tích hợp vào `App.tsx`, `ToolsDashboardPage.tsx`, `Navbar.tsx` kèm link tải cho Chrome/Edge & Firefox, bảng tương thích và hướng dẫn cài đặt + sử dụng đầy đủ.
