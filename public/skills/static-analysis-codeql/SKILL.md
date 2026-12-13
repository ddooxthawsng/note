---
name: static-analysis-codeql
profile: stack-specific
stack: security
description: Run CodeQL database discovery, build quality checks, custom query suites, and SARIF analysis via scripts/*.{sh,py}.
references:
  - references/upstream-full.md
---

# CodeQL Static Analysis (Core Checklist)

## Prerequisites Check First
Before running scans or building databases, verify `codeql`, `jq`, and `uv` are installed on `PATH` so failures surface before spending build minutes.

## Available Scripts (`scripts/`)
- `scripts/find_databases.sh` — Discover existing CodeQL databases and languages cleanly.
- `scripts/build_log.sh` & `scripts/check_db_quality.py` — Inspect build logs and verify database extraction quality/LOC coverage.
- `scripts/generate_suite.sh` & `scripts/verify_query_suite.py` — Build and validate targeted `.qls` query suites before running analysis.

## Execution Workflow
1. Create a clean unique output directory per run; discover existing databases via `scripts/find_databases.sh`.
2. Confirm scope and build command vs existing DB choice with the user.
3. Verify DB quality with `scripts/check_db_quality.py` before trusting zero-finding runs.
4. Generate & verify suite, analyze to SARIF, and summarize confirmed findings with exact file:line ranges.

> **Deep Reference:** Full bash flows, auto-detection flags, and suite templates are in [references/upstream-full.md](references/upstream-full.md).
