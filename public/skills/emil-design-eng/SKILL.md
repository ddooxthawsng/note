---
name: emil-design-eng
profile: stack-specific
stack: ui
description: Emil Kowalski design-engineering checklist for UI polish, tactile interactions, easing curves, durations, and spring physics.
references:
  - references/upstream-full.md
---

# Design Engineering (Core Checklist)

## Review Format
Report UI polish findings as a concise table: `| Before | After | Why |`.

## Animation Decision Framework
1. **Should it animate?**
   - **100+ times/day** (command palette, keyboard shortcuts): **No animation. Ever.**
   - **Tens of times/day** (hover, list nav): minimal or none.
   - **Occasional / Rare** (modals, drawers, toasts, onboarding): purposeful motion.
2. **Purpose check:** Every animation must provide spatial consistency, state indication, explanation, or press feedback—never "just because it looks cool".
3. **Easing rules (never use `ease-in` for UI):**
   - Enter / Exit: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`
   - Move / Morph: `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`
   - Drawers / Sheets: `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`
4. **Duration budget:** Keep UI transitions **< 300ms** (buttons `100–160ms`, tooltips/popovers `125–200ms`, dropdowns `150–250ms`; exceptions: modals/drawers `200–500ms`, toasts `400ms`).

## Component Craft Essentials
- Animate only composited properties (`transform`, `opacity`, `clip-path`) — never `transition: all`.
- Never scale from `scale(0)`; start from `scale(0.95); opacity: 0`.
- Buttons need tactile press feedback (`transform: scale(0.97)` on `:active`); popovers scale from their trigger (`transform-origin`), modals stay centered.
- Use springs (`useSpring`) for interruptible gestures, drag momentum, and pointer tracking; respect `prefers-reduced-motion`.

> **Deep Reference:** For full philosophy, clip-path/popover recipes, tooltip grouping, and component code examples, read [references/upstream-full.md](references/upstream-full.md).
