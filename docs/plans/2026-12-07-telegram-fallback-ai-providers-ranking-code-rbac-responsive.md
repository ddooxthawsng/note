---
status: done
module: storage, ai, permissions, infra
tags: [plan, telegram-fallback, multi-provider-ai, ranking, code-editor, retention, rbac, responsive]
---

# Plan: Telegram >X MB Fallback, Multi-Provider AI, Ranking, AI Code Editor, Per-Machine Sync, RBAC & Full-Screen UI

Liên kết: [[00-Index]] · [[runbook]]

## Phạm vi triển khai
1. **D1 Schema (`0007_telegram_ai_sync_rbac_quota.sql`):** Bổ sung `storage_provider`, `machine_id`, `machine_name`, `upload_scope` cho Kho lưu trữ; bảng `file_chunks` & `telegram_upload_sessions`; bảng `ai_chat_sessions`, `ai_chat_messages`, `daily_quota_usage`, cấu hình `ai_retention`.
2. **Telegram Fallback > X MB (cấu hình được, mặc định 5 MB):** Cắt chunk ~15 MB, upload `sendDocument` + xử lý `429 retry_after`, stream tải nối chunk, xóa best-effort `deleteMessage`, tách riêng Upload thủ công vs Đồng bộ từng máy.
3. **AI Đa Nhà Cung Cấp, Ranking, Code Editor & Retention:** Cloudflare, Gemini, Groq, OpenRouter, Cerebras, Mistral, NVIDIA NIM; load model theo key kèm tag `Chat / Ảnh / Video / Audio`; bảng xếp hạng + tab lọc Free; sửa code trực tiếp trên thư mục đồng bộ; thùng rác chỉ giữ text 7–30 ngày + lưu Telegram.
4. **Phân quyền (RBAC), Giới hạn Free (80% cảnh báo / 95% chặn) & Cache:** `aiCodeEditor`, `aiRanking`, `telegramStorage`, Cache API blob LRU + TTL snapshot.
5. **Full-Screen, Responsive & Gỡ Firebase:** Bỏ `max-w-*` gò bó, sửa tab Settings bị cắt, audit responsive toàn trang, xóa `.firebase/` & `export-firestore-to-d1.mjs`.

## Trạng thái thực hiện
- [x] Phase 1: Plan doc, Migration `0007`, `error.rs`, `domain.rs`
- [x] Phase 2: `telegram.rs` & `storage.rs` (Telegram >X MB + per-machine isolation + quota)
- [x] Phase 3: `ai.rs` (7 providers, model loader, ranking, retention/trash Telegram, quota 80/95%)
- [x] Phase 4: Frontend cache (`localCache.ts`), RBAC (`permissions.ts`), `storageService.ts`, `windowsSyncService.ts`, `ai.ts`
- [x] Phase 5: Full-screen & Responsive UI (`SettingsPage`, `AiChatToolPage`, `AiCodeEditorPanel`, `Storage*`, `Dashboard`, `Users`, `DownloadApp`, `CloudflareMonitor`, `Trending`)
- [x] Phase 6: Firebase cleanup, `runbook.md`, remote D1 `0007`, `cargo test`, `npm run build`, deploy Worker & Pages
