---
name: spec-kit
profile: core
description: GitHub Spec Kit methodology for Specification-Driven Development (SDD): constitution, spec, clarify, plan, tasks, implement, and converge.
references:
  - references/upstream-full.md
---

# Spec Kit — Specification-Driven Development (Core Checklist)

## When to Use
Use for large-scale features, greenfield/brownfield specs, or multi-step deliverables where written specifications serve as the single source of truth before coding.

## 1. Core SDD Workflow (Sequential Gates)
Run one stage at a time and review each artifact before moving forward:
1. **`/speckit-constitution`** — Define immutable project principles (architecture, testing, security, simplicity).
2. **`/speckit-specify`** — Write intent-focused `spec.md` (what & why, user stories, acceptance criteria; mark unknowns `[NEEDS CLARIFICATION]`).
3. **`/speckit-clarify`** *(optional)* — Resolve spec ambiguities before technical planning.
4. **`/speckit-plan`** — Produce `plan.md`, `research.md`, `data-model.md`, `contracts/`, and `quickstart.md` respecting Phase -1 Pre-Implementation Gates (Simplicity, Anti-Abstraction, Integration-First).
5. **`/speckit-tasks`** — Break the plan into ordered, parallelizable `[P]` executable tasks in `tasks.md`.
6. **`/speckit-implement` & `/speckit-converge`** — Execute tasks and repeat convergence checks until status reports `Converged` (pair with `/speckit-checklist` and `/speckit-analyze` for consistency audits).

## 2. CLI & Extensions Quick Reference
- **Install:** `uv tool install specify-cli`
- **Init project:** `specify init <project> --integration <copilot|claude|codex|gemini|...>`
- **Bug-fixing extension:** `specify extension add bug` (`/speckit-bug-assess`, `/speckit-bug-fix`, `/speckit-bug-test`)
- **Idea-assessment extension:** `specify extension add assess` (`/speckit-assess-intake` .. `/speckit-assess-decide`)

## Selective Deep Reference (`references/upstream-full.md` — ~26 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **SDD workflow walkthrough:** `## The SDD Workflow in Practice`
- **Commands & artifact layout:** `## Streamlining SDD with Commands`
- **Phase -1 Pre-Implementation Gates:** `### Phase -1: Pre-Implementation Gates`
- **Nine Articles & constitutional governance:** `## The Constitutional Foundation: Enforcing Architectural Discipline`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
