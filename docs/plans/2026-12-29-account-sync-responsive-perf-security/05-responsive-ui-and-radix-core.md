---
status: done
module: responsive-ui
tags: [responsive, mobile, android, radix, a11y]
updated: 2026-12-29
---

# Slice 05 — Responsive UI, Android Safe-Area & Radix Core

- [x] `index.html` `interactive-widget=resizes-content`, `src/index.css` ProseMirror/hover media query, `Sheet.tsx`/`Dialog.tsx` safe-area + `h-9 w-9` close, `Tabs.tsx` scroll, `CustomSelect.tsx` clamped `minWidth`.
- [x] Replace 5 fake pill toggles with Radix `<Switch />` & fix z-index ladder (`MobileLiveRunBar`, `StorageDriveView`, `TiptapEditor`).
- [x] Mobile `360px`/tablet/touch fixes across App Shell, Notes, Storage, Chat, Build, Pod API, Logs, AI, Skills, Trending, Markdown, and Jira pages.
