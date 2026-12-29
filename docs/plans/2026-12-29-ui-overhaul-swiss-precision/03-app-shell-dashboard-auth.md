---
status: done
module: ui-system
tags: [plan, wave-3, shell, dashboard, auth]
updated: 2026-12-29
---

# Slice 03 — App Shell, Dashboard & Auth Redesign

- [x] Delete `src/app/layout/Navbar.tsx`.
- [x] Create `AppSidebarRail.tsx` (`228px ↔ 56px`, `[` / `Ctrl+B`, `layoutId="nav-active-indicator"`), `TopCommandBar.tsx` (`44px`), `CommandPalette.tsx` (`Ctrl+K`), `MobileBottomBar.tsx` (`Sheet`).
- [x] Update `AppLayout.tsx` (flex row shell, `RouteStage` keyed by tool group prefix) and `WorkspaceNavConfigModal.tsx`.
- [x] Redesign `ToolsDashboardPage.tsx` (no decorative badges, no 3D tilt, no stagger, flat 1px bordered Swiss Precision cards, `<EmptyState>`).
- [x] Redesign `AuthShell.tsx`, `LoginPage.tsx`, `SignupPage.tsx`, `ForgotPasswordPage.tsx` (no `ThreeBackground`, no `stone-*`).
- [x] Verify: guard test + all Node tests + `npm.cmd run build`.
- [x] **Checkpoint 1:** Hand back for review before starting Waves 4–7.
