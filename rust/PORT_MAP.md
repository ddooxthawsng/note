# Port map: note

1 of 32 units have a Rust port; no original changed since it was recorded.

## Ports

| Unit | Crate | In Rust | Kept in the original | Cases | Last diff | Original |
| --- | --- | --- | --- | ---: | ---: | --- |
| `src/tools/notes/utils/noteCorePure.ts` | `rust/note-core-rs` | `normalizeEmail`, `canEditRole`, `canDeleteRole`, `canManageShareRole`, `resolveAccessRoleJson`, `normalizeSharePayloadJson`, `buildInheritedFolderShareJson`, `extractHtmlPreview`, `countWordsPure`, `filterAndSortNoteIdsJson`, `sortFolderIdsJson`, `computeFolderInsertOrder` | - | 1872 | 1872/1872 | unchanged |

## Not ported yet

In the order `analyze` suggests.

| Unit | Status | Lines | Exports | Readiness |
| --- | --- | ---: | ---: | ---: |
| `src/shared/wasm/` | ready | 63 | 10 | 89 |
| `src/tools/notes/tasks/services/` | ready | 86 | 5 | 76 |
| `src/shared/wasm/tool_core/tool_core.js` | ready | 277 | 10 | 68 |
| `src/shared/services/` | ready | 228 | 17 | 55 |
| `backend/venv/Lib/site-packages/urllib3/contrib/emscripten/` | ready | 92 | 0 | 90 |
| `backend/venv/Lib/site-packages/werkzeug/debug/shared/` | ready | 292 | 0 | 86 |
| `src/app/` | keep | 76 | 0 | 93 |
| `src/tools/notes/types/` | ready | 81 | 0 | 90 |
| `scripts/` | ready | 38 | 0 | 97 |
| `src/features/auth/components/` | keep | 34 | 0 | 94 |
| `src/shared/types/` | ready | 19 | 0 | 97 |
| `src/tools/notes/store/` | caution | 103 | 1 | 79 |
| `src/tools/notes/tasks/components/` | keep | 172 | 0 | 80 |
| `src/tools/notes/tasks/types/` | ready | 17 | 0 | 95 |
| `src/app/layout/` | keep | 164 | 0 | 78 |
| `src/tools/notes/tasks/store/` | caution | 44 | 1 | 85 |
| `src/features/auth/pages/` | keep | 303 | 0 | 74 |
| `src/main.tsx` | keep | 16 | 0 | 88 |
| `src/shared/lib/` | ready | 36 | 0 | 83 |
| `src/tools/notes/` | keep | 299 | 0 | 73 |
| `src/shared/hooks/` | keep | 104 | 0 | 65 |
| `src/tools/notes/tasks/pages/` | keep | 587 | 0 | 63 |
| `src/shared/store/` | ready | 135 | 0 | 62 |
| `src/shared/components/` | keep | 346 | 0 | 58 |
| `src/tools/notes/pages/` | keep | 480 | 0 | 54 |
| `src/tools/notes/services/` | caution | 414 | 19 | 45 |
| `src/shared/utils/` | caution | 236 | 12 | 41 |
| `src/app/pages/` | keep | 837 | 0 | 43 |
| `src/tools/notes/components/` | keep | 1792 | 0 | 2 |
| `src/tools/notes/components/Editor/` | keep | 2150 | 0 | 0 |
| `src/tools/telegram/` | keep | 1664 | 0 | 0 |

15 of these units have no port on purpose (0 blocked, 15 kept in the original), so 16 units are left to port:

- `src/app/`: keep, UI code: keep in the original language
- `src/features/auth/components/`: keep, UI code: keep in the original language
- `src/tools/notes/tasks/components/`: keep, UI code: keep in the original language
- `src/app/layout/`: keep, UI code: keep in the original language
- `src/features/auth/pages/`: keep, UI code: keep in the original language
- `src/main.tsx`: keep, UI code: keep in the original language
- `src/tools/notes/`: keep, UI code: keep in the original language
- `src/shared/hooks/`: keep, UI code: keep in the original language
- `src/tools/notes/tasks/pages/`: keep, UI code: keep in the original language
- `src/shared/components/`: keep, UI code: keep in the original language
- `src/tools/notes/pages/`: keep, UI code: keep in the original language
- `src/app/pages/`: keep, UI code: keep in the original language
- `src/tools/notes/components/`: keep, UI code: keep in the original language
- `src/tools/notes/components/Editor/`: keep, UI code: keep in the original language
- `src/tools/telegram/`: keep, UI code: keep in the original language

Regenerate with `rust-anything map --write`. Commit this file: when the original changes upstream, the next map marks every port whose recording it outdated.
