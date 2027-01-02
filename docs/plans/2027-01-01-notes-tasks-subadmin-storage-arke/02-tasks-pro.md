---
status: done
module: tasks
tags: [tasks, d1, rust, kanban, calendar]
updated: 2027-01-01
---

# Slice 2 — Tasks Pro Upgrade

## Checklist
- [x] Create `cloudflare/migrations/0020_tasks_pro.sql`
- [x] Update `cloudflare/src/domain.rs` (`TaskSubtask`, extend `TaskRow`/`TaskDto`/`map_task_row`)
- [x] Update `cloudflare/src/tasks.rs` (status/subtasks/tags/recurrence/linkedNoteId/sortOrder/completedAt, recurring spawn on complete, `/api/tasks/batch` w/ strict `set_status` validation & migration check, `/api/tasks/reorder`, rolling-deploy fallback, unit tests)
- [x] Update `src/shared/store/userPrefsHelpers.ts` & `src/shared/services/authService.ts` (notes task view & filter prefs)
- [x] Update `src/shared/utils/ai.ts` (enrich `askGeminiToParseTasks` with optional `priority`/`tags`/`subtasks`)
- [x] Update `src/tools/notes/tasks/types/task.ts`, `taskService.ts` (w/ rollback & chunking), `taskStore.ts`
- [x] Create `src/tools/notes/tasks/utils/taskHelpers.ts` & `taskDisplay.ts`
- [x] Create modular components: `TaskQuickAdd.tsx`, `TaskListView.tsx`, `TaskKanbanView.tsx`, `TaskCalendarView.tsx`, `TaskDetailDrawer.tsx`, `TaskFocusTimer.tsx`, `TaskSubtasksSection.tsx`, `TaskBulkBar.tsx`
- [x] Refactor `src/tools/notes/tasks/pages/TasksPage.tsx` (436 lines)
- [x] Create `scripts/tasks-pro.test.mjs`
- [x] Verify: `cargo check --target wasm32-unknown-unknown --quiet` exit 0, `36/36` Node tests pass (`tasks-pro` 9/9, `design-system-guard` 15/15, `architecture-security-guard` 12/12), `npm.cmd run build` exit 0; Reviewer Verdict: **Spec ✅ PASS, Quality ✅ APPROVED**. (Note: native `cargo test` linker unavailable on this Windows host; unit test math traced & verified.)
