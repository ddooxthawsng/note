---
status: done
module: ui-chat-ai
tags: [ui, chat, ai, notes, search]
updated: 2026-12-07
---

# UI Fixes, Admin Chat CRUD, Note AI Fix, Free AI Chat & AI Search

## References
- [[00-Index]]
- [[runbook]]

## Scope
1. UI fixes: dark/light thin scrollbars in `src/index.css`, `animate-stagger-6..7`, `disabled` support on `CustomSelect`, `StorageSettingsTab` overflow fix, replace native `<select>` elements with `CustomSelect`.
2. Backend AI (`cloudflare/src/ai.rs`): fix `GenerateBody` duplicate alias bug (`Invalid JSON body`), add `POST /api/ai/chat` and `POST /api/ai/search` with D1 workspace context + tests.
3. Frontend AI (`src/shared/utils/ai.ts`, `TiptapEditor.tsx`, `NotesToolLayout.tsx`, `AiChatToolPage.tsx`, routing/nav/dashboard): fix Note AI, add "Hỏi AI" custom prompt in Note Editor, add "Tìm AI" in Notes, and add Free AI Chat & Search tab.
4. Admin-only Chat CRUD (`cloudflare/src/chat.rs`, `chatService.ts`, `ChatToolPage.tsx`): only Admin can create rooms, rename/delete rooms, add/remove members, and edit/delete messages with live WebSocket sync.
