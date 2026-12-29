---
status: done
module: ui-system
tags: [plan, wave-2, shared-ui, radix]
updated: 2026-12-29
---

# Slice 02 — Rebuild `src/shared/ui/` Primitives + `CustomSelect`

- [x] Rebuild `Button`, `Input`/`Textarea`, `Badge`, `Dialog`, `Sheet`, `AlertDialog`/`GlobalDialogHost`, `DropdownMenu`, `Popover`/`FloatingPopover`, `Select`, `Switch`, `Tabs` (optional `layoutId` pill), `Tooltip`.
- [x] Create `Skeleton.tsx` (`Skeleton`, `SkeletonLine`, `SkeletonCard`) and `EmptyState.tsx`.
- [x] Update `src/shared/ui/index.ts` and restyle `src/shared/components/CustomSelect.tsx`.
- [x] Zero `font-serif`, zero `backdrop-blur-xl`, zero legacy tokens (`canvas-card`/`dark-elevated`/`border-hairline`) inside `src/shared/ui/`.
- [x] Verify: guard test + all Node tests + `npm.cmd run build`.
