---
name: brainstorming
profile: core
description: Clarify intent, explore project context, compare approaches, and get design approval before writing code or plans.
references:
  - references/upstream-full.md
---

# Brainstorming (Core Checklist)

## Pre-Implementation Hard Gate
Do **not** write production code, scaffold files, or invoke implementation skills until the user approves the design (unless they explicitly opted out of design questions or the whole change fits in one small diff).

## 4-Step Workflow
1. **Inspect Context First:** Read referenced files and related code before asking anything. Never ask questions the codebase already answers.
2. **Clarify One Question at a Time:** Ask only questions whose answers materially change what gets built, phrased in the user's terms with concrete trade-offs.
3. **Compare 2–3 Approaches & Recommend:** Lay out viable approaches, trade-offs, and your recommended option before writing a spec.
4. **Write Approved Design & Hand Off to Planning:** Save design doc in `docs/plans/` (project Obsidian vault), confirm approval, then invoke `writing-plans`.

## Guardrails
- Keep playback summaries concise (~200–300 words) and clearly distinguish user requirements from your proposed defaults.
- Only offer a visual/browser mockup when layout/UI appearance itself is undecided.

## Selective Deep Reference (`references/upstream-full.md` — ~18 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **Sizing & design doc templates:** `Design` / `Sizing` sections
- **Builder-check & handoff prompts:** `Handoff` / `Builder` sections
- **Visual Companion server scripts:** `Visual Companion` section (only when layout/UI itself is undecided)
> Reference file: [references/upstream-full.md](references/upstream-full.md)
