---
name: deslop-please
profile: core
description: Enforce deep modules, narrow interfaces, and first-principles fixes for structural lints (module-cycle, tangle, field-leak, shallow-module, wide-directory, long-file, time-in-test) using deslop-please.
references:
  - references/upstream-full.md
---

# Deslop Please (Structural Hygiene Core Checklist)

## When to Auto-Activate
- **Auto-activate on Planning:** Load automatically whenever the user asks to create, write, or refine a plan (`writing-plans`, `docs/plans/`) so module boundaries start deep, narrow, and acyclic before coding (applies even if the CLI is not installed).

## 1. Core Philosophy (*A Philosophy of Software Design*)
- Build **deep modules** with **narrow interfaces**: hide implementation details behind a small, cohesive API so humans and agents only need to hold the interface in mind.
- Respect cognitive load limits (`HELD_IN_MIND = 7`): interfaces and tangles exceeding seven items signal missing abstractions.

## 2. First-Principles Fix Protocol (Mandatory)
Never do mechanical moves or blind allowlist edits to silence `deslop-please`. Fix every finding from first principles:
- **`module-cycle` & `tangle`:** Identify the intended abstraction layers and dependency direction. Decide which module belongs at which layer before moving code.
- **`field-leak` & `shallow-module`:** Ask why these fields/functions exist at all and what their actual patterns of use are. Hide internals behind a narrow interface **holistically** — do not patch one leak at a time.
- **`wide-directory` (> 15 files/dirs) & `long-file` (> 2,000 lines):** Split by cohesive domain responsibility, not arbitrary line slicing.
- **`time-in-test`:** Ask what the test is actually waiting for. Wait on that completion/event itself, or inject a controllable clock instead of sleeping or reading wall-clock time.
- **Explain visually:** Draw a concise before/after diagram (ASCII or Mermaid) to help the user understand the current vs proposed structure.

## 3. CLI Quick Reference
- **Install:** `cargo install deslop-please` or `curl -fsSL https://raw.githubusercontent.com/deterministic-machines/deslop-please/main/install.sh | sh`
- **Run:** `deslop-please` (auto-detect), `deslop-please --lang java`, or `deslop-please --lang ts`
- **Supported `--lang`:** `rust`, `typescript`/`ts`/`js`, `go`, `python`/`py`, `swift`, `java`, `kotlin`/`kt`, `cpp`/`c++`
- **Baseline / ignore:** `deslop-please --update-allow .deslop-please.allow`, `deslop-please --allow .deslop-please.allow`, `deslop-please --ignore wide-directory,long-file`

## Selective Deep Reference (`references/upstream-full.md` — DO NOT bulk-read)
Open only the section you need:
- **C++ discovery rules & custom IR (`--write-ir` / `--from-ir`):** [references/upstream-full.md](references/upstream-full.md)
