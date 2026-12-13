---
name: cloudflare-security-audit
profile: stack-specific
stack: security
description: Defensive source-first security audit workflow (Cloudflare) for codebases, APIs, and PR diffs with trust-boundary evidence and minimal fixes.
references:
  - references/upstream-full.md
---

# Cloudflare Security Audit (Core Checklist)

## Core Mandate
Find vulnerabilities that violate a **real trust boundary**, backed by source evidence, safe reproduction, priority, and the smallest effective fix. Never run live exploits against production. A candidate without a concrete affected principal, resource, or security outcome is **not** a confirmed finding.

## Workflow Selection
1. **Diff Review (1 change / PR):** Focus on defects introduced or exposed by the diff (auth bypasses, missing validation, injection, state bugs).
2. **Focused / Unit Review (~10–15 files):** Inspect entry points, authorization checks, data parsers, and state transitions against real attack classes.
3. **Deep Multi-Pass Repo Audit:** Combine unit passes + independent second-check verification (eliminate false positives) + cross-unit tracing + lifecycle pass (sessions/tokens/revocation/races) + dependency reachability.

## Finding Evidence Standard
Every confirmed finding must include:
- **Exact location** (`file:line`) and affected principal/resource.
- **Trust boundary violated** and concrete exploit precondition (no hand-waving).
- **Safe proof / reproduction** (unit test or static trace).
- **Minimal effective fix** that closes the root cause without breaking callers.

## Selective Deep Reference (`references/upstream-full.md` — ~37 KB, DO NOT bulk-read)
Open only the specific section matching your audit scope (grep `^## ` or read a narrow line range):
- **Choosing audit scope & cost matrix:** `## Choose a workflow`
- **Single PR / diff audit:** `Diff review` section
- **Multi-unit & cross-unit verification:** `Unit review` / `Cross-unit` sections
- **Session / token / race lifecycle:** `Lifecycle` section
- **Severity & report templates:** `Reporting` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
