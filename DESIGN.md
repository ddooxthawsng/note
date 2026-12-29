---
world: castagneto-nocturne
mode: operate
updated: 2026-12-29
---

# DESIGN.md — Castagneto Nocturne (`tool-note`)

> Grounded in **Impeccable v4.13.22** (`Operate Mode` + `Craft Floor` + `Animate` + `Typeset` + `Colorize` + `Layout`) and **Taste Skill v2.6** (`Dashboard` + `Motion` + `Craft`), evolving from Swiss Precision to the coastal-editorial **Castagneto Nocturne** palette inspired by *Villa Castagneto*.

## 1. Visual World & Four Contributions
On an Operate surface, the visual world lends **four things only** (never a costume):
1. **Type:** **`Oswald`** (condensed display) strictly on main page `h1` hero titles & Auth title (Title Case, never ALL-CAPS or buttons/tables/labels) + **`Plus Jakarta Sans`** (UI & Vietnamese diacritic coverage) + **`JetBrains Mono`** (`tabular-nums` for data/code/logs/versions only).
2. **Palette:** *Daylight Coastal Villa* (Warm Limestone Light) / *Midnight Sea* (Deep Midnight Navy Dark) with **Burnt Vermilion** as the single authoritative accent and **Antique / Burnished Brass** as the restrained micro-accent (pins, Auth card top hairline).
3. **Density:** `4px` base grid, calm architectural `1px` hairlines, compact scannable rows (`32–36px`), generous section separation, pill (`rounded-full`) primary text CTAs (`Button variant="primary"`).
4. **Signature Move:** **Collapsible Left Sidebar Rail (`228px ↔ 56px`)** with a shared-element **`2.5px` Burnt Vermilion active rail indicator** (`layoutId="nav-active-indicator"`) gliding between tools, paired with the **`Ctrl+K` Command Palette**.

## 2. OKLCH Semantic Color Tokens
Light and Dark themes are composed independently in `src/index.css` — components use semantic Tailwind tokens and avoid redundant `dark:*` overrides.

| Token | Light (*Daylight Coastal Villa*) | Dark (*Midnight Sea*) | Usage |
|---|---|---|---|
| `--surface-ground` (`bg-ground`) | `oklch(0.968 0.014 84)` | `oklch(0.158 0.032 252)` | Main workspace canvas (`#f6f1e7` / `#081326`) |
| `--surface-rail` (`bg-rail`) | `oklch(0.942 0.018 82)` | `oklch(0.128 0.028 252)` | Left sidebar rail, sidebars, secondary panes |
| `--surface-panel` (`bg-panel`) | `oklch(0.992 0.006 84)` | `oklch(0.198 0.034 252)` | Cards, editors, dialogs, popovers |
| `--surface-subtle` (`bg-subtle`) | `oklch(0.922 0.020 82)` | `oklch(0.242 0.035 252)` | Hover fills, tab tracks, table headers |
| `--surface-active` (`bg-active`) | `oklch(0.892 0.024 80)` | `oklch(0.285 0.036 252)` | Pressed / selected neutral state |
| `--ink-primary` (`text-ink`) | `oklch(0.205 0.036 252)` | `oklch(0.938 0.024 85)` | Headings, primary values (Moonlight Ivory in dark) |
| `--ink-body` (`text-ink-body`) | `oklch(0.330 0.028 252)` | `oklch(0.845 0.018 82)` | Body copy, controls |
| `--ink-muted` (`text-ink-muted`) | `oklch(0.500 0.020 250)` | `oklch(0.680 0.018 240)` | Secondary labels, icons |
| `--ink-faint` (`text-ink-faint`) | `oklch(0.630 0.016 248)` | `oklch(0.520 0.020 248)` | Placeholders, disabled hints |
| `--border-subtle` (`border-line`) | `oklch(0.875 0.018 82)` | `oklch(0.280 0.032 252)` | Default 1px architectural border |
| `--border-strong` (`border-line-strong`) | `oklch(0.785 0.024 80)` | `oklch(0.375 0.034 250)` | Input border, hover border |
| `--accent` (`bg-accent`) | `oklch(0.555 0.195 29)` | `oklch(0.605 0.195 30)` | Burnt Vermilion primary CTA fill, active indicator |
| `--accent-hover` (`bg-accent-hover`) | `oklch(0.495 0.200 28)` | `oklch(0.655 0.190 32)` | Hover state for primary accent |
| `--accent-text` (`text-accent-text`) | `oklch(0.495 0.195 28)` | `oklch(0.725 0.175 32)` | Accent text/icons on surfaces |
| `--accent-soft` (`bg-accent-soft`) | `oklch(0.935 0.036 34)` | `oklch(0.265 0.062 30)` | Selected item & focus tint |
| `--accent-ink` (`text-accent-ink`) | `oklch(0.985 0.008 85)` | `oklch(0.985 0.010 85)` | Ink on solid accent CTAs |
| `--brass` (`text-brass` / `bg-brass`) | `oklch(0.575 0.105 80)` | `oklch(0.790 0.105 84)` | Antique / Burnished Brass micro-accent (pins, Auth trim) |
| `--brass-soft` (`bg-brass-soft`) | `oklch(0.935 0.035 84)` | `oklch(0.255 0.042 84)` | Subtle brass highlight wash |
| `--status-ok` / `warn` / `err` / `info` | OKLCH + `-soft` pairs | OKLCH + `-soft` pairs | Always paired with dot, icon, or label |

## 3. Typography Scale (Fixed `rem`, Ratio `1.125–1.2`)
- **Display (Hero `h1` & Auth Title only):** `Oswald` (`font-display`, Title Case — never ALL-CAPS, buttons, tables, or labels).
- **UI & Subheadings:** `Plus Jakarta Sans` — **zero serif fonts in product chrome**.
- **Code & Data:** `JetBrains Mono` with `font-variant-numeric: tabular-nums` strictly for code, JSON, logs, Pod names, cURL, versions, and numeric tables.
- `page-title`: `20–30px / 1.25 / 500–600` (`font-display`, `tracking-normal`, `text-wrap: balance`)
- `section-title`: `15px / 1.35 / 600`
- `body` (tool UI): `14px / 1.5 / 400` (`text-wrap: pretty`)
- `prose` (Notes / Docs): `15–16px / 1.65 / 400` (`max-width: 65–75ch`)
- `control/label`: `13px / 1.3 / 500`
- `meta`: `12px / 1.4 / 400–500`
- Dark-mode perceptual compensation: `+0.005em` body letter-spacing.

## 4. Elevation, Radii & Layout Grammar
- **Declare elevation once:** In-page panels/cards use `1px solid var(--border-subtle)` with **no shadow**. Floating overlays (`Popover`, `DropdownMenu`, `Select`, `Dialog`, `Sheet`, `CommandPalette`) use directional shadows (`shadow-popover` / `shadow-overlay`) + crisp `1px` border.
- **No nested cards:** Separate inner groups by proximity, spacing, and single hairlines.
- **Radii:** `rounded-full` primary text CTAs (`Button variant="primary"`) · `rounded-md` (`6px`) secondary/icon controls/inputs/badges · `rounded-lg` (`8px`) menu items/tracks · `rounded-xl` (`12px`) panels/dialogs/sheets.
- **Action hierarchy:** At most **1 solid Burnt Vermilion primary CTA** per screen or panel.

## 5. Motion Thesis (`src/shared/motion/` + `src/index.css`)
- **Engine:** `motion/react` wrapped in `<LazyMotion features={domAnimation} strict>` + `<MotionConfig reducedMotion="user">`, paired with centralized CSS tokens (`--motion-duration-{instant,fast,base,slow,cinematic}`, `--motion-ease-{out,in-out,editorial,spring}`).
- **GPU-only & LCP-safe:** Animate strictly `transform` and `opacity` (zero `width`/`height`/`top`/`left` transitions). `RouteStage` skips animation on initial paint (`skipInitialAnimation`) so Hero LCP pays 0ms delay.
- **Focal moment:** The active rail bar (`layoutId="nav-active-indicator"`) and hover glide (`layoutId="nav-hover-indicator"`) gliding with critically damped `SPRING.snappy` (`stiffness: 520, damping: 42, mass: 0.7`).
- **Continuity:** Subtle `RouteStage` settle (`200ms`, `EASE_EDITORIAL`), `EditorialReveal` (`delay <= 0.08s`), `Tabs` optional `layoutId` pill, `PresencePanel` slide/fade drawers, GPU `.animate-pop-in` on non-centered overlays, opacity-only `.animate-fade-in` on centered dialogs.
- **Feedback:** Crisp `100ms` hover/press transitions (`active:scale-[0.98]`), interruptible on rapid interaction.
- **Static atmospheric focal accent:** `.faro-beacon-wash` (zero loops, hidden under `prefers-reduced-motion`).
- **Banned motion:** Card hover lift (`translateY`), 3D mouse tilt, decorative ambient loops (`pulse`/`float`/`shimmer`), layout-thrashing width/height transitions.
- **Reduced motion:** `<MotionConfig reducedMotion="user">` + `@media (prefers-reduced-motion: reduce)` override duration tokens (`0ms` for instant/fast/base, `150ms` max) and preserve legible opacity feedback.

## 6. Explicit Refuse List (Enforced by `scripts/design-system-guard.test.mjs`)
- No seasonal/holiday theme layers, particles, or garlands.
- No `ThreeBackground` / WebGL decoration (`three`).
- No `glass-card-pro` spotlight/tilt or decorative `backdrop-blur-xl` on panels/menus.
- No `Cormorant Garamond` / `font-serif` in UI chrome.
- No native `<select>`, raw `createPortal` outside `src/shared/ui/`, raw `fixed inset-0 ... bg-black/` backdrops, non-portaled `absolute top-full z-*` dropdowns, or manual `role="dialog"` / `role="switch"`.
