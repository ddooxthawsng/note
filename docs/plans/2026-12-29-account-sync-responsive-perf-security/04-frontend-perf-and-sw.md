---
status: done
module: frontend-perf
tags: [performance, sw, vite, react, virtualization]
updated: 2026-12-29
---

# Slice 04 — Frontend Bundle, Service Worker, GPU/CPU & Virtualization

- [x] Vite `icons-vendor` chunk + slim `shellAssets` SW precache + persistent `tool-immutable-assets-v1`.
- [x] Gate `ThreeBackground` / `SeasonalEffects` to Dashboard (`/`), `low-power` WebGL, offscreen glow sprites, 30fps timer+rAF, cached dashboard card rects.
- [x] Remove `/api/auth/me` -> `/api/bootstrap` waterfall, persist bootstrap ETag, slim/debounce `notes:${uid}` IDB writes, pause 45s polling while WS is open.
- [x] Atomic Zustand selectors (`Navbar`, `ProfileSettingsTab`, `SeasonalThemeModal`, `buildNotes` slice).
- [x] Incremental live K8s log parsing + `LogViewerPanel` windowing, `StorageDriveView` windowing + cached marquee rects, `JsonResponseViewer` paging + `O(N)` search paths, `AnsiTerminalPanel` elapsed clock badge, `ChatToolPage`/`AiChatToolPage` memoized lists, deferred note search & memoized `sanitizeRichHtml`.
