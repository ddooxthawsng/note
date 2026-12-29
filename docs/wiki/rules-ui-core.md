---
status: active
tags: [rules, ui, radix, frontend, conventions]
updated: 2026-12-29
---

# UI Core Library Rules (`src/shared/ui/` — Radix UI + CVA)

## 1. Purpose
All interactive overlays, menus, dialogs, drawers, popovers, selects, switches, tabs, and tooltips in `tool-note` **must** use the canonical `@/shared/ui` core built on **`radix-ui` + `class-variance-authority` (`cva`)**.

Hand-rolled raw HTML overlays caused stacking-context clipping bugs (e.g., `Navbar` dropdowns trapped under `z-30` being covered by page toolbars), inconsistent focus/Escape handling, missing accessibility roles, and duplicated viewport positioning math.

## 2. Canonical Primitive Mapping
| Need | Mandatory Component / Helper | Import |
| --- | --- | --- |
| Modal dialog | `Dialog`, `DialogContent`, `DialogTitle`, `DialogDescription` | `@/shared/ui` |
| Side drawer / bottom sheet | `Sheet`, `SheetContent`, `SheetTitle`, `SheetDescription` | `@/shared/ui` |
| Confirm / prompt | `confirmDialog()`, `promptDialog()` (hosted by `GlobalDialogHost`) | `@/shared/utils/dialog` |
| Action / nav dropdown | `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem` | `@/shared/ui` |
| Trigger-anchored popover | `Popover`, `PopoverTrigger`, `PopoverContent` | `@/shared/ui` |
| Cursor / dynamic-element menu | `FloatingPopover` (`anchorEl` or `point`) | `@/shared/ui` |
| Simple enum select (non-empty values) | `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` | `@/shared/ui` |
| Searchable / rich / empty-value select | `CustomSelect` (backed by Radix `Popover`) | `@/shared/components/CustomSelect` |
| Toggle switch | `Switch` | `@/shared/ui` |
| Tabs | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | `@/shared/ui` |
| Tooltip | `Tooltip`, `TooltipTrigger`, `TooltipContent` (`TooltipProvider` mounted in `App.tsx`) | `@/shared/ui` |
| Button / Input / Textarea / Badge | `Button`, `Input`, `Textarea`, `Badge` | `@/shared/ui` |
| Non-overlay portal (e.g. marquee box) | `Portal` | `@/shared/ui` |

## 3. Z-Index Layer Ladder
Never invent ad-hoc `z-50` overlays outside `src/shared/ui/`. Follow this strict ladder:
- `z-0`: Background (`ThreeBackground`)
- `z-10`: App shell wrapper (`AppLayout`)
- `z-20`: Sticky / relative in-page toolbars & bulk bars (`NotesToolLayout`, `TiptapEditor`, `TrashPage`, `StorageDriveView`)
- `z-30`: Top `Navbar` (dropdowns are **portaled** to `document.body` at `z-[70]`, so they always float above `z-20` toolbars and `z-30` headers)
- `z-40`: Floating in-page widgets (`NotesQuickChat` FAB, `MobileLiveRunBar`)
- `z-[60]`: Portaled `Dialog` & `Sheet` (nested dialogs stack naturally by DOM order)
- `z-[70]`: Portaled `DropdownMenu`, `Popover`, `FloatingPopover`, `Select`, `CustomSelect`
- `z-[80]`: Portaled `Tooltip`
- `z-[90]`: Global imperative `AlertDialog` / `promptDialog` (`GlobalDialogHost`)
- `9999`: `react-hot-toast` (`<Toaster>`)

## 4. Forbidden Patterns Outside `src/shared/ui/`
Enforced automatically by `node --test scripts/ui-core-convention.test.mjs`:
- Native `<select>` elements
- `document.createElement('dialog')`
- Raw `createPortal(...)` calls
- Raw `fixed inset-0 ... bg-black/...` modal/drawer backdrops
- Non-portaled dropdowns (`absolute` + `top-full`/`bottom-full` + `z-*` on the same element)
- Manual `role="dialog"` or `role="switch"` attributes

## 5. Implementation Gotchas
- **Centering + transform animations:** Never apply `animate-scale-in` (which animates `transform`) directly on `DialogContent` elements that use `-translate-x-1/2 -translate-y-1/2`. Use `animate-fade-in` (opacity-only) on the translated container.
- **Radix `SelectItem` empty value:** Radix `Select` forbids `value=""`. Use `CustomSelect` whenever an empty/unset option or search box is needed.
- **Nested overlays inside `Dialog`:** Keep `Popover` / `DropdownMenu` at `modal={false}` when opened inside a `Dialog` or `Navbar` so wheel-scrolling and clicking sibling triggers stay responsive.
- **Accessibility:** Every `DialogContent` and `SheetContent` must include a `DialogTitle` / `SheetTitle` (use `className="sr-only"` for minimal chrome like editors or mobile drawers).
- **Responsive drawer vs inline panel:** Use `useMediaQuery()` (`@/shared/hooks/useMediaQuery`) when a panel is inline on desktop and a Radix `Sheet` on mobile (e.g. `DriveDetailsDrawer`, `BuildToolPage` terminal).

## 6. Verification
```powershell
node --test scripts/ui-core-convention.test.mjs
npm.cmd run build
```
