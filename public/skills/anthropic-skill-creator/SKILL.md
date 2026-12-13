---
name: anthropic-skill-creator
profile: stack-specific
stack: skills
description: Create, test, benchmark (with-skill vs baseline), and build deterministic/LLM-judge eval harnesses for Agent Skills and prompts.
references:
  - references/upstream-full.md
---

# Skill Creator & Eval Harness (Core Checklist)

## Available Scripts (`scripts/`)
- `scripts/quick_validate.py` — Validate `SKILL.md` frontmatter and directory structure.
- `scripts/run_eval.py` & `scripts/run_loop.py` — Benchmark trigger accuracy and capability/regression suites across query sets.
- `scripts/improve_description.py` — Propose higher-precision `description` triggers from eval misses.
- `scripts/aggregate_benchmark.py` & `scripts/generate_report.py` — Aggregate `with_skill` vs `without_skill` grading.
- `scripts/package_skill.py` — Package validated skill directory for distribution.

## 5-Step Authoring & Eval Harness Loop
1. **Capture Intent:** Define target tasks, non-trigger boundaries, and bundled resources (`scripts/`, `references/`).
2. **Draft Concise `SKILL.md`:** Keep body `< 500` lines; move heavy reference docs into `references/` and deterministic CLI checks into non-interactive `scripts/`.
3. **Design Capability & Regression Evals:** Pair realistic positive prompts with near-miss negative triggers and edge-case fixtures.
4. **Combine Graders (Code First, LLM Judge Second):** Use deterministic assertions (exit codes, JSON schema, regex, diff checks) wherever possible; reserve rubric-based LLM graders for open-ended quality.
5. **Run A/B Benchmark & Iterate:** Compare `with_skill` vs baseline tokens/pass-rate, run `scripts/quick_validate.py`, and refine until regressions hit zero.

> **Deep Reference:** For full grader/comparator schemas, viewer launch flow, and description optimization loop, read [references/upstream-full.md](references/upstream-full.md).
