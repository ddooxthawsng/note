---
name: static-analysis-semgrep
profile: stack-specific
stack: security
description: Run Semgrep SAST scans safely with --metrics=off, explicit plan approval, third-party rulesets, Pro taint checks, and SARIF reporting.
references:
  - references/upstream-full.md
---

# Semgrep Security Scan (Core Checklist)

## 6 Essential Principles
1. **Always pass `--metrics=off`** (never use `--config auto` to avoid telemetry leaks).
2. **Hard Approval Gate (Step 3):** Present exact detected languages, rulesets, engine (Pro vs OSS), and mode; wait for explicit user "yes/proceed" before scanning.
3. **Include 3rd-party rulesets:** Combine official rules with Trail of Bits / 0xdea / Decurity when languages match.
4. **Check Semgrep Pro first:** Cross-file taint tracking catches significantly more true positives than OSS single-file mode.
5. **Use `scripts/run-scans.sh`:** Do not hand-craft ad-hoc `semgrep` commands that drop `--metrics=off` or `--include` scoping.
6. **Report incomplete runs:** Always surface `failed`, `skipped`, and `partial` entries from `scans.json`.

## 5-Step Workflow
1. Create unique `$OUTPUT_DIR` (`./static_analysis_semgrep_N`), detect languages, probe `semgrep --pro --validate --metrics=off`.
2. Choose mode: **Run all** vs **Important only** (`WARNING|ERROR` + `security` + `MEDIUM|HIGH` confidence/impact).
3. Present `rulesets.json` plan and stop for user approval.
4. Execute `scripts/run-scans.sh`.
5. Filter, merge to `results/results.sarif`, summarize by severity, and clean up cloned `repos/`.

## Selective Deep Reference (`references/upstream-full.md` — ~16 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **Rulesets & 3rd-party repo config:** `rulesets.json` / `Third-Party` sections
- **SARIF filtering & merge flags:** `merge_sarif.py` / `SARIF` sections
- **Anti-rationalization guardrails:** `Rationalization` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
