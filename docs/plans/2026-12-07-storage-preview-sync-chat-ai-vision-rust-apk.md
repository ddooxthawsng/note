---
status: done
module: storage, chat, ai, mobile
tags: [plan, storage-preview, sync, chat, ai-vision, tauri, rust-apk]
---

# Plan: Storage Preview, Multi-Interval Sync, Full-Screen Chat, AI Vision & Rust APK

Liên kết: [[00-Index]] · [[runbook]]

## Mục tiêu
1. **Kho lưu trữ rich preview:** Hỗ trợ xem trước trực tiếp `image`, `pdf`, `video`, `audio`, `text`/`code`, `csv`, `.xlsx`, `.docx` — parse `.xlsx` / `.docx` hoàn toàn local bằng `rust-core` WASM (`preview_office_json`).
2. **Tùy chọn chu kỳ đồng bộ Windows:** Thay toggle `30s` duy nhất bằng `CustomSelect` nhiều khoảng thời gian (`Tắt`, `30s`, `1 phút`, `5 phút`, `15 phút`, `30 phút`, `1 giờ`), lưu theo từng `profileUid`.
3. **Chat full màn & sửa thanh cuộn ngang:** Bỏ `max-w-[1600px]`, thêm `overflow-x-hidden` trên message stream và căn chỉnh hover action bar vào trong bubble.
4. **Đổi tên AI Chat → AI & Dán ảnh nén Vision:** Bỏ chữ `Free` khỏi nhãn điều hướng/tiêu đề; hỗ trợ `Ctrl+V` dán ảnh, kéo thả và chọn ảnh nén qua `rustCompressImage` gửi lên Workers AI multimodal (`@cf/google/gemma-3-12b-it`).
5. **Viết lại Android APK 100% Rust (Tauri v2):** Gỡ bỏ `@capacitor/*`, khởi tạo `src-tauri/` với Tauri v2 Android, build `Tool-debug.apk` qua `aarch64-linux-android`, cập nhật `DownloadAppPage` và `[[runbook]]`.

## Trạng thái thực hiện
- [x] Step 1: Rust WASM `office_preview` + `cargo test` + `wasm-pack.cmd`
- [x] Step 2: Storage Rich Preview UI & Multi-Interval Sync
- [x] Step 3: Full-Screen Chat + Horizontal Scroll Fix
- [x] Step 4: AI Rename + Compressed Image Paste & Vision
- [x] Step 5: 100% Rust Tauri v2 Android APK (`Tool-debug.apk`)
- [x] Step 6: Build, Test, Deploy Worker & Pages
