---
status: done
module: notes-editor
tags: [editor, copy-block]
updated: 2026-12-19
---

# Copy Block: Preserve Line Breaks & Number Counter Controls

## Summary
- Fixed **Khối Copy Nhanh** (`copyBlock`) losing line breaks on Enter, paste, HTML reload, and clipboard copy.
- Added `CopyNumberMark` (`span[data-copy-number]`) so users can mark numeric segments inside a copy block and increment them with **+1** or **Copy +1**.

## Changes
- `src/tools/notes/components/Editor/EditorNodes.tsx`
  - Added `incrementNumberText` (supports `BigInt`, negative numbers, and leading-zero preservation like `007` → `008`, `099` → `100`).
  - Added `getCopyText` preserving both `\n` inside text nodes and `hardBreak` nodes.
  - Added `CopyNumberMark` (`inclusive: false`, `excludes: '_'`).
  - Updated `CopyBlockNode` with `code: true`, `whitespace: 'pre'`, `marks: 'copyNumber'`, and `preserveWhitespace: 'full'`.
  - Updated `CopyBlockView` with a top-right action bar (`#`, `+1`, `Copy`, `Copy +1`; read-only mode shows `Copy` only) and removed `pr-24` padding.
- `src/tools/notes/components/Editor/TiptapEditor.tsx`
  - Registered `CopyNumberMark` in `EDITOR_EXTENSIONS`.
  - Updated `handleCopyBlock` to strip only leading/trailing newlines (`.replace(/^\n+|\n+$/g, '')`) instead of `.trim()`.
- `src/index.css`
  - Added `.copy-block-content { white-space: pre-wrap; }` and `.copy-number` highlight styles.
- `src/tools/notes/pages/ShareNotePage.tsx`
  - Updated public share copy handler to copy `.copy-block-content` via `innerText.replace(/^\n+|\n+$/g, '')` so line breaks are preserved.

## Verification
- `npm.cmd run build` (`tsc -b && vite build`): exited 0, built in 33.58s.
- Counter logic check (`scratch/test-increment.mjs`): all 12 cases passed (`007→008`, `099→100`, `00→01`, `0→1`, `9→10`, `-1→0`, `-2→-1`, BigInt, `' 007 '→'008'`, `'abc'→null`, `'12a'→null`, `''→null`).
- ProseMirror schema check (`scratch/test-schema.mjs`): passed (`SCHEMA OK: "line1\n007\nline3" children: 4`).
- `eslint`: skipped — `eslint` is not installed in `devDependencies` / `node_modules/.bin`.
- Sanitizer check: no `DOMPurify` / `sanitizeHtml` / `sanitize(` hits in `src` or `worker`.
- Wiki sync: no contract/flow impact.
