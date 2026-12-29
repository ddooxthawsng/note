---
status: active
tags: [rules, design-system, castagneto-nocturne, radix, motion, frontend]
updated: 2026-12-29
---

# Design System & UI Core (`src/shared/ui/` + `src/shared/motion/`)

Authoritative specification lives in root `DESIGN.md` and `PRODUCT.md`. This wiki note documents runtime primitives, stacking order, and automated guardrails.

## 1. Canonical UI Primitives (`@/shared/ui`)
Built on headless **`radix-ui`** + **`class-variance-authority`** styled exclusively with **Castagneto Nocturne OKLCH semantic tokens** (*Daylight Coastal Villa* light / *Midnight Sea* dark, Burnt Vermilion accent, Antique Brass micro-accent, `Oswald` display headings, pill primary text CTAs):

| Need | Mandatory Component / Helper | Import |
| --- | --- | --- |
| Modal dialog | `Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter` | `@/shared/ui` |
| Side drawer / bottom sheet | `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle`, `SheetDescription`, `SheetFooter` | `@/shared/ui` |
| Confirm / prompt | `confirmDialog()`, `promptDialog()` (hosted by `GlobalDialogHost`) | `@/shared/utils/dialog` |
| Action / nav dropdown | `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuCheckboxItem` | `@/shared/ui` |
| Trigger-anchored popover | `Popover`, `PopoverTrigger`, `PopoverContent` | `@/shared/ui` |
| Cursor / right-click menu | `FloatingPopover` (`anchorEl` or `point`, `modal={false}`) | `@/shared/ui` |
| Simple enum select (non-empty) | `Select`, `SelectTrigger`, `SelectValue`, `SelectContent`, `SelectItem` | `@/shared/ui` |
| Searchable / rich / empty select | `CustomSelect` (backed by Radix `Popover`) | `@/shared/components/CustomSelect` |
| Toggle switch | `Switch` | `@/shared/ui` |
| Tabs | `Tabs`, `TabsList` (optional `layoutId` + `activeValue`), `TabsTrigger`, `TabsContent` | `@/shared/ui` |
| Tooltip | `Tooltip`, `TooltipTrigger`, `TooltipContent` (`TooltipProvider` mounted in `App.tsx`) | `@/shared/ui` |
| Controls | `Button` (supports `loading`), `Input` (supports `invalid`), `Textarea`, `Badge` | `@/shared/ui` |
| Loading / empty states | `Skeleton`, `SkeletonLine`, `SkeletonCard`, `EmptyState` | `@/shared/ui` |
| Non-overlay portal | `Portal` | `@/shared/ui` |

## 2. Canonical Motion Primitives (`@/shared/motion`)
Wrapped once at app root in `<MotionProvider>` (`<LazyMotion features={domAnimation} strict><MotionConfig reducedMotion="user">`) and backed by centralized CSS tokens in `src/index.css` (`--motion-duration-{instant,fast,base,slow,cinematic}`, `--motion-ease-{out,in-out,editorial,spring}`):
- `RouteStage` — `200ms` (`EASE_EDITORIAL`) opacity + `4px` settle keyed by route tool group prefix; supports `skipInitialAnimation` so first paint LCP is 0ms-delayed.
- `EditorialReveal` — LCP-safe subtle reveal wrapper (`delay <= 0.08s`, respects `useReducedMotion()`).
- `PresencePanel` — `AnimatePresence` slide/fade drawers & panels (exit faster than entrance).
- `SharedIndicator` — `layoutId` critically damped spring indicator (signature active rail bar, hover glide `nav-hover-indicator`, & tab pill).
- `StateCrossfade` — `100ms` `mode="wait"` crossfade between `loading` / `empty` / `error` / `ready`.
- `tokens.ts` — `EASE_OUT`, `EASE_IN_OUT`, `EASE_EDITORIAL`, `EASE_OUT_EXPO`, `EASE_OUT_FAST`, `DURATION`, `SPRING`.
- **Non-centered overlays** (`DropdownMenu`, `Popover`, `Select`, `Tooltip`) use GPU `.animate-pop-in`; centered `Dialog` / `AlertDialog` keep opacity-only `.animate-fade-in`.
- **Static atmospheric focal accent:** `.faro-beacon-wash` (zero loops, hidden under `prefers-reduced-motion`).

## 3. Z-Index Layer Ladder
- `z-10`: App shell wrapper (`AppLayout`)
- `z-20`: Sticky/relative in-page toolbars & bulk bars (`NotesToolLayout`, `TiptapEditor`, `TrashPage`, `StorageDriveView`)
- `z-30`: `TopCommandBar` & `AppSidebarRail` (popovers/dropdowns/tooltips portal to `document.body`)
- `z-40`: Floating in-page widgets (`NotesQuickChat` FAB, `MobileLiveRunBar`)
- `z-[60]`: Portaled `Dialog`, `Sheet`, `CommandPalette`
- `z-[70]`: Portaled `DropdownMenu`, `Popover`, `FloatingPopover`, `Select`, `CustomSelect`
- `z-[80]`: Portaled `Tooltip`
- `z-[90]`: Global imperative `AlertDialog` / `promptDialog` (`GlobalDialogHost`)
- `9999`: `react-hot-toast` (`<Toaster>`)

## 4. Implementation Rules & Gotchas
- **Centered Dialog animation:** Never apply `transform` keyframes directly on `DialogContent` elements that use `-translate-x-1/2 -translate-y-1/2`; use opacity-only transitions.
- **Radix `SelectItem` empty value:** Never pass `value=""`; use `CustomSelect`.
- **Nested overlays:** Always pass `modal={false}` on `Popover`, `DropdownMenu`, and `FloatingPopover` inside dialogs or bars.
- **Context menu safety:** Close `FloatingPopover` state synchronously (`setCtxMenu(null)`) **before** calling `confirmDialog()` / `promptDialog()`.
- **Accessibility:** Every `DialogContent` and `SheetContent` must include a `DialogTitle` / `SheetTitle`.

## 5. Verification
```powershell
node --test scripts/design-system-guard.test.mjs
npm.cmd run build
```
