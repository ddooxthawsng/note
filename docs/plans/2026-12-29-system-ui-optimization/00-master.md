---
status: done
module: ui-system
tags: [plan, ui, radix, ux, sdd]
updated: 2026-12-29
---

# System-Wide UI Optimization Epic (`tool-note`)

> [!IMPORTANT] Resume Here
> - Branch: `feat/system-ui-optimization` (`0add466c..69580a92`, plus this plan commit)
> - Status: **ALL 6 WAVES + FINAL WHOLE-BRANCH REVIEW COMPLETE & APPROVED**
> - Completed: Wave 0 (Gọi API Pod), Wave 1 (`0add466c..77a71c26`), Wave 2 (`77a71c26..d5ef69b2`), Wave 3 (`d5ef69b2..044eb26c`), Wave 4 (`044eb26c..b8024c27`), Wave 5 (`b8024c27..9c23d090`), Wave 6 (`9c23d090..d75a1043`), Final Fix Wave (`d75a1043..69580a92`).
> - Verification (`69580a92`): `ui-core-convention.test.mjs` **8/8 pass**, `scripts/*.test.mjs` **211/211 pass**, `npm.cmd run build` **pass (6.11s)**.
> - Deploy note: External mid-session commit `784310ba chore: build and sync` sits on this branch and includes `cloudflare/migrations/0015_user_preferences_and_perf_indexes.sql` + Rust Worker changes — apply D1 migration `0015` before deploying Worker if shipping this branch as-is.

## Global Constraints (Binding on Every Wave)
- **GC-1 (Radix UI Core — `docs/wiki/rules-ui-core.md`):** All popovers, dropdowns, context menus, tabs, switches, dialogs, and tooltips MUST use `@/shared/ui` (`Popover`, `DropdownMenu`, `FloatingPopover`, `Tabs`, `Switch`, `Dialog`, `Sheet`, `Tooltip`) and `@/shared/components/CustomSelect`. Zero native `<select>`, zero `createPortal`, zero `fixed inset-0 ... bg-black/`, zero non-portaled `absolute top-full/bottom-full z-*`, zero manual `role="dialog"` or `role="switch"`. Always pass `modal={false}` on `Popover`, `DropdownMenu`, and `FloatingPopover`.
- **GC-2 (Right-Click Context Menus & Mandatory Confirm on Delete):** Use `FloatingPopover` (`point={{ x, y }}`, `modal={false}`) for right-click context menus. Always close the context menu synchronously (`setCtxMenu(null)`) **BEFORE** invoking `confirmDialog(...)` or `promptDialog(...)`. Every destructive Delete action MUST be guarded by `confirmDialog(...)` from `@/shared/utils/dialog`.
- **GC-3 (Calm Color Hierarchy):** At most **1 solid primary CTA** per screen/panel. Tabs, segmented controls, filter triggers, secondary actions, and status pills use neutral surfaces (`bg-canvas`, `border-hairline`) with 6px semantic status dots (`bg-emerald-500`, `bg-sky-500`, `bg-amber-500`, `bg-red-500`).
- **GC-4 (Zero Feature Loss & Backward Compatibility):** Preserve 100% of existing functionality, keyboard shortcuts, preference sync (`useUserPrefsStore`), permission checks, and mobile responsiveness. Move secondary/rare controls into `Popover` / `DropdownMenu` / `Tabs` without removing capability.
- **GC-5 (Surgical Git Staging — CRITICAL):** The working tree has pre-existing unrelated uncommitted changes. NEVER run `git add -A` or `git add .`. Always stage ONLY the exact files modified for the current task (`git add <file1> <file2> ...`).
- **GC-6 (Mandatory Verification — Windows PowerShell 5.1, use `;` never `&&`):**
  ```powershell
  node --test scripts/ui-core-convention.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; node --test scripts/*.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm.cmd run build
  ```
  All tests and `tsc -b && vite build` must pass with exit code 0 and zero unused-import/TS errors.

## Progress Checklist
- [x] Wave 0 — Pod API: Gọi API Pod tab (done prior to branch)
- [x] Wave 1 — K8s Pod Log & Stack Trace Analyzer AI (`0add466c..77a71c26`)
- [x] Wave 2 — Pod API: Authen & Env tabs (`77a71c26..d5ef69b2`)
- [x] Wave 3 — Global Navbar declutter (`d5ef69b2..044eb26c`)
- [x] Wave 4 — Build Tool v2 declutter & card right-click (`044eb26c..b8024c27`)
- [x] Wave 5 — Skills Vault, GitHub Trending & Jira Hub (`b8024c27..9c23d090`)
- [x] Wave 6 — AI Chat, Realtime Chat, Storage & AI Settings (`9c23d090..d75a1043`)
- [x] Final Whole-Branch Review & Verification (`d75a1043..69580a92`, approved)

## Task 1 — Wave 1: K8s Pod Log & Stack Trace Analyzer AI
**Files:**
- `src/tools/logs/LogAnalyzerPage.tsx`
- `src/tools/logs/components/K8sPodPickerBar.tsx`
- `src/tools/logs/components/LogViewerPanel.tsx`
- `src/tools/logs/components/AiDiagnosisDrawer.tsx`

Requirements:
1. Collapse 8 stacked chrome rows down to 3 clean rows (~265px vertical recovery):
   - Row 1 (Unified Page Header in `LogAnalyzerPage.tsx`): Concise `Pod Log AI` title (long description in `title` tooltip), calm neutral mode switch (`Live K8s | Dán file`), merged connection/config/namespace `Popover` pill in `k8s` mode (`● Local v2.4 · BUILD SIT+UAT · spec-finance ▾`), compact `SIT | UAT` pill switcher (calm neutral + 6px dot), refresh pods icon button `↻`, and AI Drawer Toggle button (`✨ AI`). Default AI drawer state: collapsed when empty/no focus/no diagnosis; auto-opens when user clicks `AI` on a log line/cluster or toggles button.
   - Row 2 (Slim `K8sPodPickerBar.tsx`, max 2 compact lines): Line 1 = Searchable Pod `CustomSelect` + Container `CustomSelect` (only when >1) + inline pod health summary (`● Running 1/1 · 2h`, no duplicate `Đã ghim`) + `Tuỳ chọn log ▾` `Popover` (`Số dòng`, `Từ`, `Trước crash --previous`) + Split Primary CTA `[▶ Live Tail ▾]` (main click = `Live Tail`/`Dừng Tail`; caret `DropdownMenu` = Snapshot, Tải K8s Events). Line 2 = 1 unified Pinned Pods strip + `🕒 Gần đây ▾` `Popover` (deduplicated by `(envId, namespace, workload || podName)`, with `Xóa tất cả`) + `+ Quản lý` pin manager `Popover`.
   - Row 3 (`LogViewerPanel.tsx`): `Logs (N) | Events (N)` calm neutral tabs (clicking `Events` auto-triggers `onLoadEvents()` when `events.length === 0 && !loadingEvents`, plus reload button inside Events tab) + `Mức log ▾` `Popover` (FATAL/ERROR/WARN/INFO/DEBUG + quick presets) + Search input (`.*` Regex + clear `X`) + `Lọc & Hiển thị ▾` `Popover` (`Ẩn noise`, `Gập framework`, `Package prefix`, `Wrap`, `Auto-scroll`) + `⋯` `DropdownMenu` (Tải `.log`, Xoá log guarded by `confirmDialog`).
   - `AiDiagnosisDrawer.tsx`: Optional `onClose?: () => void` button (`X`); `Gần đây (N)` as clean `Popover`; compact `ShieldCheck · Xem payload` 1-line row.
2. Right-click `FloatingPopover` (`modal={false}`):
   - Pinned Pod chip: Live Tail ngay, Snapshot, Xem K8s Events, Bỏ ghim.
   - Log entry row: Phân tích dòng này bằng AI (auto-opens AI drawer + runs), Copy dòng log, Copy cả stack trace (if `hasStack`), Lọc theo Logger này (if `entry.logger`).
   - Error Cluster chip: Lọc cụm lỗi này, Phân tích cụm bằng AI, Copy lỗi mẫu.

## Task 2 — Wave 2: Pod API Authen & Env Tabs
**Files:**
- `src/tools/pod-api/PodAuthConfigTab.tsx`
- `src/tools/pod-api/PodEnvManagerTab.tsx`

Requirements:
1. `PodAuthConfigTab.tsx`: Compact 2-row left preset sidebar (`Cá nhân | Chung` neutral segmented + `+ Mới`, Search + filter `Popover`); remove cramped inline edit/copy/delete buttons from preset cards (keep quick Test icon + hover `⋯` + right-click `FloatingPopover`: Test lấy Token, Nhân bản vào Cá nhân, Lọc API liên kết, Xoá Preset... with `confirmDialog`). Right editor: use `<PodApiTargetBar variant="pill" ... />`, `<JsonResponseViewer compactToolbar hideCopyButton ... />`, calm neutral styling with 1 primary CTA (`Test lấy Token`), `Lưu` + `⋯` `DropdownMenu` (Duplicate, Copy cURL, Delete with `confirmDialog`). Group Step 1/2/3 cleanly with `@/shared/ui` `Tabs` or clean collapsibles.
2. `PodEnvManagerTab.tsx`: Calm neutral segmented view bar (`SIT | UAT | Cá nhân`), compact info strip or `⋯` `DropdownMenu` for secondary actions, declutter row buttons (1-click Copy `{{KEY}}` + hover `⋯`), right-click `FloatingPopover` on shared & personal rows (*Copy `{{TEN_BIEN}}`*, *Copy giá trị*, *Sửa giá trị*, *Xem API đang dùng biến*, *Xoá biến...* with `confirmDialog`).

## Task 3 — Wave 3: Global Navbar Declutter
**Files:**
- `src/app/layout/Navbar.tsx`

Requirements:
1. Preserve 100% of nav links, permissions, seasonal themes, dark/light toggle, workspace customization modal, sync status pill, Admin dropdown, and mobile `Sheet` drawer; keep `DropdownMenu` + `Sheet` imports from `@/shared/ui`.
2. Consolidate loose right-side chrome (`Settings`, `SlidersHorizontal`, `Sun/Moon`, `LogOut`, loose username) into: sync status badge (only when offline/syncing/pending), Admin `DropdownMenu`, compact Seasonal `DropdownMenu`, and Unified Account & Preferences `DropdownMenu` (display name + email header, Sáng/Tối toggle, Tùy chỉnh thanh công cụ & nhóm, Cài đặt hệ thống, Đăng xuất). Expand group label max-width (`max-w-[165px]`).

## Task 4 — Wave 4: Build Tool v2 Declutter & Card Right-Click
**Files:**
- `src/tools/build/components/BuildTopControlStrip.tsx`
- `src/tools/build/components/BuildTargetCard.tsx`
- `src/tools/build/components/LocalAgentTab.tsx`
- `src/tools/build/components/BuildEnvTab.tsx`
- `src/tools/build/BuildToolPage.tsx`

Requirements:
1. `BuildTopControlStrip.tsx`: Replace permanent view toggle clusters + inline settings tray with Radix `Popover` for Display & Build Settings (Card Density, Split Layout, Profile CRUD, mobile Workspace Root, Version Bump Strategy, Max Concurrent Runs). Calm neutral surfaces (emerald dot when `autoDeployK8s` active/online). Keep Profile/PC, Workspace Root + Check/AI Path, Tự đẩy K8s, K8s, Chuẩn bị on 1 clean line.
2. `BuildTargetCard.tsx` + `BuildToolPage.tsx`: 1 primary `Build` CTA + compact `⋯` trigger per card. Right-click `FloatingPopover`: Build ngay, Build & Đẩy K8s (if available), Xem Logs Pod (if K8s linked), Sửa cấu hình service, Kiểm tra thư mục / Copy path, Nhân bản / Xoá (with `confirmDialog` if deletable).
3. `LocalAgentTab.tsx` & `BuildEnvTab.tsx`: Reduce exposed secondary buttons via `DropdownMenu` / `Popover`, calm neutral pills, right-click `FloatingPopover` on env rows in `BuildEnvTab.tsx` (Copy `{{KEY}}`, Copy value, Sửa, Xoá with `confirmDialog`).

## Task 5 — Wave 5: Dev & Discovery Tools (Skills Vault, GitHub Trending, Jira Hub)
**Files:**
- `src/tools/skills/SkillsToolPage.tsx`
- `src/tools/trending/TrendingToolPage.tsx`
- `src/tools/jira/JiraToolsPage.tsx`

Requirements:
1. `SkillsToolPage.tsx`: Consolidate header & export toolbar (1 primary CTA `Export Vault`/`Tải ZIP`, secondary actions in `Popover`/`DropdownMenu`), calm neutral branch/stack filter pills, right-click `FloatingPopover` on skill cards/rows (Xem SKILL.md, Copy slug, Chọn/Bỏ chọn export, Xoá skill tuỳ chỉnh with `confirmDialog`).
2. `TrendingToolPage.tsx`: Collapse multi-row filters into 1 compact search + primary language/timeframe row + `Bộ lọc nâng cao ▾` `Popover` + `⋯` `DropdownMenu`; right-click `FloatingPopover` on repo cards (Mở GitHub, Copy URL / git clone, Lưu/Bỏ lưu Bookmark, Phân tích AI if supported).
3. `JiraToolsPage.tsx`: Tighten header banner, secondary download/help buttons into `DropdownMenu`, calm neutral styling with 1 primary CTA per active section.

## Task 6 — Wave 6: AI Chat, Realtime Chat, Storage & AI Settings
**Files:**
- `src/tools/ai/AiChatToolPage.tsx`
- `src/tools/chat/ChatToolPage.tsx`
- `src/tools/storage/StorageToolPage.tsx`
- `src/tools/storage/components/StorageSidebar.tsx`
- `src/app/pages/settings/AiSettingsTab.tsx`

Requirements:
1. `AiChatToolPage.tsx`: 1 slim chat header (session title, compact model `CustomSelect`, `+ Mới`, `⋯` `DropdownMenu`). Right-click `FloatingPopover` on conversation sidebar items (Đổi tên... via `promptDialog`, Ghim/Bỏ ghim if supported, Xoá... via `confirmDialog`) and AI messages (Copy, Tạo lại if applicable).
2. `ChatToolPage.tsx`: 1 calm room header (room name, online/member pill, `⋯` `DropdownMenu`). Right-click `FloatingPopover` on chat rooms (Đánh dấu đã đọc/Ghim, Đổi tên if allowed, Rời/Xoá phòng with `confirmDialog`) and message bubbles (Copy, Trả lời/Quote if supported, Xoá with `confirmDialog` if owned/admin).
3. `StorageToolPage.tsx` & `StorageSidebar.tsx`: Calm header & sidebar buttons (secondary actions in `Popover`/`DropdownMenu`, preserve existing Drive context menus & `z-20` toolbar), sidebar folder right-click `FloatingPopover` (`confirmDialog` on delete).
4. `AiSettingsTab.tsx`: Declutter provider/model action rows with calm neutral styling + `DropdownMenu` for secondary provider actions + right-click `FloatingPopover` on provider cards (`confirmDialog` on delete).
