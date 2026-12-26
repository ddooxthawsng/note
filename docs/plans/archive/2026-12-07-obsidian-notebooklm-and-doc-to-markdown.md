---
status: done
module: notebook, markdown, permissions
tags: [plan, notebooklm, obsidian, doc-to-markdown, cloudflare-ai, rust-wasm]
---

# Plan: Obsidian NotebookLM Assistant & Document to Markdown (100% Cloudflare Free Tier)

Liên kết: [[00-Index]] · [[runbook]]

## Phạm vi triển khai
1. **Document to Markdown (`/tools/markdown`):** Chuyển đổi đa định dạng (PDF, DOCX, PPTX, XLSX, XLS, CSV, HTML, XML, JSON, TXT, MD, ZIP) dùng **Cloudflare Workers AI `env.AI.toMarkdown()`** + **Rust WASM Local** (`rust-core`), hiển thị rõ engine thực tế (không giả lập Microsoft MarkItDown vốn cần `magika`/`onnxruntime` không tương thích Pyodide/Free Tier).
2. **Obsidian NotebookLM Assistant (`/tools/notebook`):** Đồng bộ & incremental index (SHA-256/mtime) từ thư mục Windows hoặc Kho Cloud vào D1 (`kb_sources`, `kb_chunks`), chọn nguồn theo cây thư mục/file, hỏi đáp bám nguồn có trích dẫn `[S1]..[Sk]` + chế độ chỉ trả lời từ nguồn, và lưu kết quả thành file `.md` chuẩn Obsidian (YAML frontmatter + `[[wikilink]]`) vào `AI Notes/` trong thư mục đồng bộ Windows (+ tùy chọn Cloud Notes).
3. **RBAC & Navigation:** Thêm quyền `notebookLm` & `docToMarkdown` vào Rust Worker, frontend `permissions.ts`, Navbar, Dashboard và Settings.

## Checklist
- [x] Step 1: Plan doc & D1 Migration `0008_notebooklm_kb.sql`
- [x] Step 2: Rust WASM `markdown_convert.rs` + `wasm-pack` + `rustCore.ts`
- [x] Step 3: Cloudflare Worker `markdown.rs`, `notebook.rs`, `domain.rs`, `ai.rs`, `lib.rs`
- [x] Step 4: Frontend `permissions.ts`, `windowsSyncService.ts`, `markdownService.ts`, `notebookService.ts`, `obsidianNoteBuilder.ts`
- [x] Step 5: UI Pages `DocumentToMarkdownPage.tsx`, `NotebookLmPage.tsx`, Navbar/Routes/Dashboard
- [x] Step 6: Tests, `npm run build`, deploy Worker & Pages, live verification
