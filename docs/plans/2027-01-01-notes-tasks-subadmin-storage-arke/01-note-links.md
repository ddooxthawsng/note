---
status: done
module: notes
tags: [notes, links, tiptap]
updated: 2027-01-01
---

# Slice 1 — Note Clickable Links

## Checklist
- [x] Create `src/tools/notes/utils/noteLinks.ts` (`normalizeLinkUrl`, `findUrlMatchesInText`, `autoLinkifyHtml`, `extractNoteLinks`, `isSafeLinkHref`)
- [x] Create `src/tools/notes/components/Editor/LinkMark.ts` (custom Tiptap mark, paste auto-link preserving rich HTML, space/enter auto-link with `hardBreak` alignment, commands `setNoteLink`/`unsetNoteLink`)
- [x] Update `src/tools/notes/components/Editor/TiptapEditor.tsx` (toolbar Link button, `Ctrl+Shift+K`, context menu item, FloatingPopover on edit-mode click, `Ctrl/Cmd+Click` opens new tab, read-only click opens new tab, `autoLinkifyHtml` on load)
- [x] Update `src/tools/notes/pages/ShareNotePage.tsx` (auto-linkify legacy content + enforce `noopener,noreferrer` new tab for `http(s)` links + block unsafe hrefs)
- [x] Update `src/shared/utils/sanitizeHtml.ts` (close `//evil.example` protocol-relative bypass)
- [x] Update `src/tools/notes/components/NoteCard.tsx` (subtle clickable domain chip for first external link)
- [x] Update `src/index.css` (`.ProseMirror a` and `.shared-note-content a` styles using `--accent-text`)
- [x] Create `scripts/note-links.test.mjs`
- [x] Verify: `36/36` tests pass (`note-links` 9/9, `design-system-guard` 15/15, `architecture-security-guard` 12/12) + `npm.cmd run build` green; Reviewer Verdict: **Spec ✅ PASS, Quality ✅ APPROVED**.
