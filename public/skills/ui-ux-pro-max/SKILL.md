---
name: ui-ux-pro-max
profile: stack-specific
stack: ui
description: UI/UX Pro Max design intelligence and semantic CSS token system with scripts/search.py and scripts/design_system.py for palettes, typography, tokens, and UX rules.
references:
  - references/upstream-full.md
---

# UI/UX Pro Max & Semantic Design Tokens (Core Checklist)

## Available Scripts (`scripts/`)
- `scripts/design_system.py` — Generate cohesive design system tokens (palette, typography, spacing, density).
- `scripts/search.py` & `scripts/core.py` — Query curated styles, font pairings, UX rules, charts, and stack guidelines.
- `scripts/preview.py`, `scripts/reasoning_contract.py`, `scripts/validate_data.py` — Preview and validate token consistency.

## 4-Step Design System & Token Workflow
1. **Analyze Product Context:** Identify domain, audience, density mode, and target frontend stack.
2. **3-Layer Semantic Tokens First:** Map primitive scales -> semantic CSS custom properties (`--surface-*`, `--ink-*`, `--border-*`, `--accent-*`, spacing & radius) -> component tokens with full light/dark parity; avoid scattered hardcoded hex values.
3. **Enforce Priority UX Rules:** Accessibility (contrast >= 4.5:1, visible keyboard focus, semantic landmarks) -> touch targets (>= 44px) -> responsive layout -> purposeful motion.
4. **Verify Against Anti-Patterns:** No layout shift, no unreadable low-contrast muted text, no inconsistent icon weights, and validated token contrast across themes.

> **Deep Reference:** Full CLI query flags, domain tables, and token persistence rules are in [references/upstream-full.md](references/upstream-full.md).
