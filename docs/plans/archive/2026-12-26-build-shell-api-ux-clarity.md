---
status: done
module: build
tags: [plan, build, shell, curl, responsive, android-apk]
updated: 2026-12-26
---

# Plan: Nâng cấp toàn diện tab `Shell/API` (Build Tool) + Responsive Mobile + Rebuild Android APK v2.3.0

## Mục tiêu
Làm tab **Shell/API** trong `Build Tool` tường minh, dễ hiểu ngay từ lần đầu nhìn vào, fix toàn bộ 9 lỗi UX/logic hiện có, tối ưu responsive trên Desktop/Mobile/Android APK, và rebuild Android Debug APK (`Tool-debug.apk`).

Không thay đổi D1 schema hoặc Cloudflare Rust Worker API (`build_shell_commands` và `build_exec` / `build_stop` đã sẵn sàng).

## Checklist
- [x] Khảo sát hiện trạng `BuildShellTab.tsx`, `curlParser.ts`, `BuildToolPage.tsx`, `src-tauri/`.
- [x] **Step 2:** Bổ sung hàm thuần trong `src/tools/build/curlParser.ts` (`extractTemplateVarKeys`, `resolveCommandVariables`, `extractCurlUrl`, `parseCurlToStructured`, `buildCurlFromStructured`) + unit tests trong `scripts/build-tool-v2-sync.test.mjs`.
- [x] **Step 3:** Nâng cấp `handleRunShellApiCommand` (streaming chunk, `AbortSignal` / `stopBuildRun` / `build_stop`, mở PC Picker mượt) và truyền đầy đủ biến/actions trong `src/tools/build/BuildToolPage.tsx`.
- [x] **Step 4:** Thiết kế lại `src/tools/build/components/BuildShellTab.tsx` (Execution Bar, mode switch `Test API` / `Lệnh Shell`, responsive mobile switcher, empty state + 4 mẫu 1-click, lọc nhóm, `cURL gốc` ↔ `Form nhanh`, đủ 4 nguồn biến + chèn tại con trỏ + cảnh báo thiếu biến + preview mask secret, live stream + Stop + `streamedRawRef`, khôi phục lịch sử chuẩn).
- [x] **Step 5:** Rebuild `Tool-debug.apk` (`aarch64`, đồng bộ phiên bản **`v2.3.0`** từ `src-tauri/tauri.conf.json` và `src/app/pages/DownloadAppPage.tsx` — giữ nguyên nâng cấp `v2.3.0` của nhánh mobile-remote song song, không hạ về `v2.2.1`).
- [x] **Step 6:** Chạy full Build Tool test suite, `npm.cmd run build`, xác minh `Tool-debug.apk`, cập nhật `status: done`.

## Verification Notes
- **Unit tests:** `node --test scripts/build-tool-v2-sync.test.mjs scripts/build-tool-v2-agent.test.mjs scripts/build-profiles.test.mjs scripts/build-template-schema.test.mjs scripts/build-tool-parser.test.mjs scripts/k8s-version-check.test.mjs` — **55/55 PASS (0 fail)**.
- **Frontend build:** `npm.cmd run build` (`tsc -b && vite build`) — **PASS (0 errors)**, `BuildShellTab` chunk built (`52.71 kB`).
- **Android Debug APK:** `npx.cmd tauri android build --apk --debug --target aarch64` (NDK `27.1.12297006`, isolated `dlltool.exe` + `as.exe` temp dir) — **PASS (58s)**. Copied `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk` → `Tool-debug.apk` (`137,562,172` bytes, `2026-12-26 16:44:31`).
- **Wiki sync:** no contract/flow impact.
