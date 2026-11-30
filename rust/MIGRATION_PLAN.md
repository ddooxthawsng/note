# Rust migration plan: note (TypeScript/JavaScript)

2 packages, 32 source files (11176 lines), 0 test files, 34 UI files, grouped into 32 units.

| Ready | Caution | Blocked | Keep in source language |
| ---: | ---: | ---: | ---: |
| 13 | 4 | 0 | 15 |

## Start here

Best first ports: safe to port (readiness) and worth porting (loops and string work, tests, size).

| # | Unit | Lines | Priority | Readiness | Tests | Bridge | Main risks |
| ---: | --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | `src/tools/notes/utils/` | 243 | 56 | 87 | 0 | wasm-bindgen | Insertion-ordered maps and object keys (3); JSON round-trips (6); Exceptions (2) |
| 2 | `src/shared/wasm/` | 63 | 52 | 89 | 0 | wasm-bindgen | Async and promises (1); JSON round-trips (2) |
| 3 | `src/tools/notes/tasks/services/` | 86 | 48 | 76 | 0 | wasm-bindgen | Async and promises (8); Callback-shaped APIs (2); Exceptions (1) |
| 4 | `src/shared/wasm/tool_core/tool_core.js` | 277 | 46 | 68 | 0 | wasm-bindgen | String offsets and slicing (2); Async and promises (9); Reflection and prototypes (2) |
| 5 | `src/shared/services/` | 228 | 37 | 55 | 0 | wasm-bindgen | Async and promises (30); Callback-shaped APIs (9); Exceptions (7) |

### `src/tools/notes/utils/`

243 lines in 1 file, wave 0, priority 56, readiness 87, bridge **wasm-bindgen**.

- Leaf: imports no other unit.
- No tests found: write characterization tests against the original code first.
- Portable code: wasm-bindgen keeps it running in browsers and Node. It needs the wasm32-unknown-unknown target and wasm-bindgen; `bridge --kind napi` runs with what Node already has.
- Insertion-ordered maps and object keys x3: `src/tools/notes/utils/noteCorePure.ts:48`, `src/tools/notes/utils/noteCorePure.ts:91`, `src/tools/notes/utils/noteCorePure.ts:118`
- JSON round-trips x6: `src/tools/notes/utils/noteCorePure.ts:25`, `src/tools/notes/utils/noteCorePure.ts:35`, `src/tools/notes/utils/noteCorePure.ts:104`
- Exceptions x2: `src/tools/notes/utils/noteCorePure.ts:24`, `src/tools/notes/utils/noteCorePure.ts:34`

### `src/shared/wasm/`

63 lines in 1 file, wave 4, priority 52, readiness 89, bridge **wasm-bindgen**.

- Import cycle with src/tools/telegram/, src/shared/utils/, src/shared/components/: port them together.
- Imports `src/shared/wasm/tool_core/tool_core.js`, `src/tools/telegram/`: port them first, or port them together.
- No tests found: write characterization tests against the original code first.
- Portable code: wasm-bindgen keeps it running in browsers and Node. It needs the wasm32-unknown-unknown target and wasm-bindgen; `bridge --kind napi` runs with what Node already has.
- Async and promises x1: `src/shared/wasm/rustCore.ts:18`
- JSON round-trips x2: `src/shared/wasm/rustCore.ts:49`, `src/shared/wasm/rustCore.ts:59`

### `src/tools/notes/tasks/services/`

86 lines in 1 file, wave 1, priority 48, readiness 76, bridge **wasm-bindgen**.

- 1 npm dependencies not in the crate table: check them by hand.
- Imports `src/shared/lib/`, `src/tools/notes/tasks/types/`: port them first, or port them together.
- No tests found: write characterization tests against the original code first.
- Portable code: wasm-bindgen keeps it running in browsers and Node. It needs the wasm32-unknown-unknown target and wasm-bindgen; `bridge --kind napi` runs with what Node already has.
- Async and promises x8: `src/tools/notes/tasks/services/taskService.ts:63`, `src/tools/notes/tasks/services/taskService.ts:74`, `src/tools/notes/tasks/services/taskService.ts:78`
- Callback-shaped APIs x2: `src/tools/notes/tasks/services/taskService.ts:47`, `src/tools/notes/tasks/services/taskService.ts:48`
- Exceptions x1: `src/tools/notes/tasks/services/taskService.ts:22`

### `src/shared/wasm/tool_core/tool_core.js`

277 lines in 1 file, wave 0, priority 46, readiness 68, bridge **wasm-bindgen**.

- Leaf: imports no other unit.
- No tests found: write characterization tests against the original code first.
- Portable code: wasm-bindgen keeps it running in browsers and Node. It needs the wasm32-unknown-unknown target and wasm-bindgen; `bridge --kind napi` runs with what Node already has.
- String offsets and slicing x2: `src/shared/wasm/tool_core/tool_core.js:199`, `src/shared/wasm/tool_core/tool_core.js:205`
- Async and promises x9: `src/shared/wasm/tool_core/tool_core.js:264`, `src/shared/wasm/tool_core/tool_core.js:272`, `src/shared/wasm/tool_core/tool_core.js:283`
- Reflection and prototypes x2: `src/shared/wasm/tool_core/tool_core.js:308`, `src/shared/wasm/tool_core/tool_core.js:336`
- Dynamic typing x1: `src/shared/wasm/tool_core/tool_core.js:241`
- Exceptions x11: `src/shared/wasm/tool_core/tool_core.js:21`, `src/shared/wasm/tool_core/tool_core.js:39`, `src/shared/wasm/tool_core/tool_core.js:41`
- Number semantics x8: `src/shared/wasm/tool_core/tool_core.js:11`, `src/shared/wasm/tool_core/tool_core.js:67`, `src/shared/wasm/tool_core/tool_core.js:78`

### `src/shared/services/`

228 lines in 2 files, wave 1, priority 37, readiness 55, bridge **wasm-bindgen**.

- 2 npm dependencies not in the crate table: check them by hand.
- Imports `src/shared/lib/`, `src/shared/types/`: port them first, or port them together.
- No tests found: write characterization tests against the original code first.
- Portable code: wasm-bindgen keeps it running in browsers and Node. It needs the wasm32-unknown-unknown target and wasm-bindgen; `bridge --kind napi` runs with what Node already has.
- Async and promises x30: `src/shared/services/authService.ts:40`, `src/shared/services/authService.ts:42`, `src/shared/services/authService.ts:43`
- Callback-shaped APIs x9: `src/shared/services/authService.ts:121`, `src/shared/services/authService.ts:139`, `src/shared/services/authService.ts:180`
- Exceptions x7: `src/shared/services/authService.ts:26`, `src/shared/services/authService.ts:67`, `src/shared/services/authService.ts:86`
- Clock and random numbers x4: `src/shared/services/authService.ts:89`, `src/shared/services/authService.ts:100`, `src/shared/services/authService.ts:163`

## Order by package

Packages come after the workspace packages they use. Inside a package, port by wave: a unit's imports are in earlier waves.

### 1. tool (`.`, portable, 0 test files)

| Wave | Unit | Status | Lines | Readiness | Bridge | Main risks |
| ---: | --- | --- | ---: | ---: | --- | --- |
| 0 | `scripts/` | ready | 38 | 97 | napi-rs | JSON round-trips (5) |
| 0 | `src/shared/types/` | ready | 19 | 97 | wasm-bindgen | - |
| 0 | `src/tools/notes/tasks/types/` | ready | 17 | 95 | wasm-bindgen | - |
| 0 | `backend/venv/Lib/site-packages/urllib3/contrib/emscripten/` | ready | 92 | 90 | wasm-bindgen | Async and promises (3); Insertion-ordered maps and object keys (1) |
| 0 | `src/tools/notes/utils/` | ready | 243 | 87 | wasm-bindgen | Insertion-ordered maps and object keys (3); JSON round-trips (6) |
| 0 | `backend/venv/Lib/site-packages/werkzeug/debug/shared/` | ready | 292 | 86 | wasm-bindgen | String offsets and slicing (1); Async and promises (1) |
| 0 | `src/shared/lib/` | ready | 36 | 83 | wasm-bindgen | - |
| 1 | `src/tools/notes/tasks/services/` | ready | 86 | 76 | wasm-bindgen | Async and promises (8); Callback-shaped APIs (2) |
| 1 | `src/shared/services/` | ready | 228 | 55 | wasm-bindgen | Async and promises (30); Callback-shaped APIs (9) |
| 2 | `src/tools/notes/tasks/store/` | caution | 44 | 85 | wasm-bindgen | Callback-shaped APIs (5) |
| 2 | `src/shared/store/` | ready | 135 | 62 | wasm-bindgen | Callback-shaped APIs (8); Async and promises (2) |
| 3 | `src/shared/hooks/` | keep | 104 | 65 | keep | Dynamic typing (5); Async and promises (4) |
| 4 | `src/shared/wasm/` | ready | 63 | 89 | wasm-bindgen | Async and promises (1); JSON round-trips (2) |
| 4 | `src/tools/notes/tasks/components/` | keep | 172 | 80 | keep | Async and promises (6); Exceptions (3) |
| 4 | `src/shared/components/` | keep | 346 | 58 | keep | Async and promises (2); Callback-shaped APIs (1) |
| 4 | `src/shared/utils/` | caution | 236 | 41 | wasm-bindgen | String offsets and slicing (1); Async and promises (20) |
| 4 | `src/tools/telegram/` | keep | 1664 | 0 | keep | String offsets and slicing (5); Async and promises (67) |
| 5 | `src/features/auth/components/` | keep | 34 | 94 | keep | - |
| 5 | `src/tools/notes/types/` | ready | 81 | 90 | wasm-bindgen | - |
| 5 | `src/app/layout/` | keep | 164 | 78 | keep | Async and promises (2); Exceptions (1) |
| 5 | `src/tools/notes/tasks/pages/` | keep | 587 | 63 | keep | Async and promises (24); Exceptions (7) |
| 5 | `src/app/pages/` | keep | 837 | 43 | keep | String offsets and slicing (1); Async and promises (25) |
| 6 | `src/features/auth/pages/` | keep | 303 | 74 | keep | Async and promises (10); Exceptions (5) |
| 6 | `src/tools/notes/services/` | caution | 414 | 45 | wasm-bindgen | String offsets and slicing (1); Async and promises (34) |
| 7 | `src/tools/notes/store/` | caution | 103 | 79 | wasm-bindgen | Callback-shaped APIs (9); Clock and random numbers (2) |
| 8 | `src/tools/notes/components/` | keep | 1540 | 10 | keep | String offsets and slicing (3); Async and promises (47) |
| 9 | `src/tools/notes/pages/` | keep | 480 | 54 | keep | Async and promises (11); Insertion-ordered maps and object keys (6) |
| 9 | `src/tools/notes/components/Editor/` | keep | 2150 | 0 | keep | String offsets and slicing (4); Regexes built at runtime (1) |
| 10 | `src/tools/notes/` | keep | 299 | 73 | keep | Async and promises (2); Insertion-ordered maps and object keys (1) |
| 11 | `src/app/` | keep | 76 | 93 | keep | - |
| 12 | `src/main.tsx` | keep | 16 | 88 | keep | - |

### 2. tool-core (`src/shared/wasm/tool_core`, portable, 0 test files)

| Wave | Unit | Status | Lines | Readiness | Bridge | Main risks |
| ---: | --- | --- | ---: | ---: | --- | --- |
| 0 | `src/shared/wasm/tool_core/tool_core.js` | ready | 277 | 68 | wasm-bindgen | String offsets and slicing (2); Async and promises (9) |

## npm dependencies

| Package | Units | Rust | Fit | Note |
| --- | ---: | --- | --- | --- |
| `firebase` | 5 | ? | unknown |  |
| `zustand` | 3 | ? | unknown |  |
| `@capacitor/core` | 2 | ? | unknown |  |
| `@capacitor/local-notifications` | 1 | ? | unknown |  |
| `clsx` | 1 | ? | unknown |  |
| `sweetalert2` | 1 | ? | unknown |  |
| `tailwind-merge` | 1 | ? | unknown |  |
| `typescript` | 1 | oxc | partial | Parsing is covered. Type checking has no Rust equivalent. |
| `zod` | 1 | serde, garde | partial | Schemas become types plus validation; error messages will differ. |

## Risk guide

- **String offsets and slicing** (High): JS indexes strings in UTF-16 code units, Rust in UTF-8 bytes. Offsets that cross the boundary must be converted, or non-ASCII text gets wrong ranges silently.
- **Regexes built at runtime** (High): Patterns come from data or config in JS syntax. Rust regex syntax differs, so user-visible behavior can change. Pin it with tests on real patterns.
- **Dynamic typing** (Medium): Values whose shape is checked at runtime need an explicit Rust enum or `serde_json::Value`.
- **Insertion-ordered maps and object keys** (Medium): JS Map, Set and object keys keep insertion order. `HashMap` does not: use `indexmap` wherever order reaches output. With serde_json's `preserve_order`, `Map::remove` swaps the last key into the hole: use `shift_remove` for JS `delete`. Sort with `js::sort` when a comparator can return NaN: the order then depends on V8's algorithm.
- **Exceptions** (Low): Thrown errors become `Result`. Errors crossing the bridge must map back to the same JS error shape.
- **Async and promises** (Medium): Promises become futures. Bridge with napi-rs `async fn` or `wasm-bindgen-futures`, or keep the async shell in JS and port the sync core.
- **Class inheritance** (Medium): Class hierarchies become traits plus composition; `instanceof` checks become enums.
- **Reflection and prototypes** (Medium): Proxy, Reflect, Symbol and prototype tricks need a redesign, not a translation.
- **Callback-shaped APIs** (Medium): Function-typed parameters and methods cross the bridge on every call. Keep boundaries coarse: pass data in, get data out.
- **Number semantics** (Low): JS numbers are f64; bitwise ops truncate to i32; parseInt is lenient. Pick Rust integer types deliberately. Printing differs: `${n}` gives `1e+21`, `1e-7` and `0` for -0 where Rust's `{}` does not, so use `js::number_to_string`. `Math.round` rounds halves up (-2.5 gives -2), Rust's `round` away from zero: use `js::math_round`. `toFixed` rounds exact halves up ((2.5).toFixed(0) is "3"), Rust's `{:.0}` to even.
- **JSON round-trips** (Low): JSON.stringify key order and number formatting must match `serde_json` output if the result is user-visible.
- **Clock and random numbers** (Low): Results that depend on the time or on random numbers differ on every run, so a plain recording cannot pin them down. Record with `record --pin-clock` (TS/JS with the napi bridge, Python): `Date.now()`, `new Date()` and `Math.random` (`time.time`, `datetime.now` and `random`) then return fixed values during record, diff and gate, and the port reads the same ones from `src/port/pinned.rs` (`now_ms()`, `random()`, a documented mulberry32). Or pass the time and the seed in as parameters.
