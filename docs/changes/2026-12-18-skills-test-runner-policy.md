---
status: active
module: skills
kind: cli
supersedes: ""
updated: 2026-12-18
---

# Dedicated Read-Only `test-runner` Subagent & Test Execution Policy

- **Trước:** Vault xuất ra chỉ có `AGENTS.md` định tuyến skill/CodeGraph/RTK/MarkItDown, chưa có rule kiểm soát phạm vi chạy test hay subagent chuyên trách lọc log test.
- **Sau:**
  - `src/tools/skills/vaultGenerator.ts` xuất thêm `.agents/agents/test-runner.md` (khi bật `includeSystemPrompt`) với chế độ read-only, xác định scope theo `input -> codegraph affected -> git diff --name-only` (chốt chặn `> 5` class hoặc wildcard), cấm pipe làm mất exit code (`| grep`/`| tail`/`| Select-Object`), ưu tiên `rtk`, phân biệt fail pha **Compile / Setup** vs **Test Execution** (không đọc nhầm `target/surefire-reports/` cũ), và format trả về gọn kèm root `Caused by:`.
  - `AGENTS.md` bổ sung mục `## 4. Test Execution Policy` (chạy thẳng với `1` class/spec, giao `test-runner` với `>= 2` class hoặc chốt slice, cấm wildcard/full suite, hard stop sau 2 lần sửa fail liên tiếp — không tính TDD Red) và tự động scope nội dung theo `fullstack` / `frontend` / `backend` cho layout `split-fe-be`.
  - `src/tools/skills/SkillsToolPage.tsx` thêm quick-config pills & cây thư mục mặc định cho `.agents/agents/test-runner.md` (cả single và `split-fe-be`).
- **Lý do:** Giảm phình context khi chạy test Maven/FE, bảo toàn exit code cross-platform (Windows PowerShell 5.1 & Bash), chống vòng lặp sửa mò và chặn việc agent tự ý sửa test.
- **Thay đổi kèm theo:** `src/tools/skills/vaultGenerator.ts`, `src/tools/skills/SkillsToolPage.tsx`, `scripts/skills-vault.test.mjs`.
- **Dữ liệu cũ / Tương thích:** Tương thích ngược hoàn toàn; chế độ `update` tự đồng bộ cả `AGENTS.md` và `.agents/agents/test-runner.md` mà không ghi đè `docs/wiki/*`.
