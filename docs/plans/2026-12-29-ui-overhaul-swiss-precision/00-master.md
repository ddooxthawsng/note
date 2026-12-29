---
status: done
module: ui-system
tags: [plan, ui, design-system, motion, swiss-precision, impeccable, taste-skill]
updated: 2026-12-29
---

# Swiss Precision UI & Motion Overhaul (`tool-note`)

> [!IMPORTANT] Completed
> - **All 7 Waves complete & verified green (`2026-12-29`).**
> - `node --test scripts/design-system-guard.test.mjs`: **14/14 pass** (global strict enforcement).
> - `node --test scripts/*.test.mjs`: **213/213 pass**.
> - `npm.cmd run build`: **exit 0 (4.96s)**; CSS bundle **`111.61 kB` (19.11 kB gzip)**; `motion-vendor` **`85.28 kB` (32.37 kB gzip)**; `three` removed.
> - Change shard: [[2026-12-29-ui-swiss-precision-overhaul]].
> - Browser audit note: Fresh Vite server (`5174`) passed Light/Dark/Mobile auth screens (`0` errors, `0` overflow). User's pre-existing `localhost:5173` server needs a restart to reload `tailwind.config.js` (and separate browser-pane sign-in if running an authenticated visual pass).

## Authoritative Specs
- [[PRODUCT]] (`PRODUCT.md` at repo root)
- [[DESIGN]] (`DESIGN.md` at repo root)
- [[design-system]] (`docs/wiki/design-system.md`)

## Slices
- [x] [[01-wipe-tokens-motion-docs]] — Wave 1: Uninstall `three`, install `motion`, delete seasonal/Three/legacy docs, OKLCH tokens, `src/shared/motion/`, `PRODUCT.md`, `DESIGN.md`, `scripts/design-system-guard.test.mjs`.
- [x] [[02-shared-ui-primitives]] — Wave 2: Rebuild all `src/shared/ui/*` primitives + `Skeleton`, `EmptyState`, `CustomSelect` to Swiss Precision.
- [x] [[03-app-shell-dashboard-auth]] — Wave 3: Replace `Navbar.tsx` with `AppSidebarRail`, `TopCommandBar`, `CommandPalette`, `MobileBottomBar`; rebuild `AppLayout`, `WorkspaceNavConfigModal`, `ToolsDashboardPage`, `AuthShell` & auth pages.
- [x] [[04-productivity-chat-storage]] — Wave 4: Notes, Storage Drive, Realtime Chat, AI Chat (0 legacy tokens).
- [x] [[05-devops-build-podapi-logs]] — Wave 5: Build Tool v2, Pod API, K8s Log & Trace AI (0 legacy tokens).
- [x] [[06-utilities-settings-admin]] — Wave 6: Skills Vault, GitHub Trending (dead tilt code removed), Jira Hub, Doc→MD, Settings (`Tabs` with `layoutId="settings-tabs"`), Users, Cloudflare Monitor, Download APK, WorkspaceNavConfigModal.
- [x] [[07-cleanup-audit-polish]] — Wave 7: Removed all `LEGACY-COMPAT` aliases, tightened strict global guardrails, browser visual audit (unauthenticated auth flow), `ADR-008`, change shard.
