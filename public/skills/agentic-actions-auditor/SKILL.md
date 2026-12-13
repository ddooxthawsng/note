---
name: agentic-actions-auditor
profile: stack-specific
stack: security
description: Static security audit for GitHub Actions workflows invoking AI agents or untrusted PR/issue triggers (Trail of Bits).
references:
  - references/upstream-full.md
---

# Agentic GitHub Actions Auditor (Core Checklist)

## Scope
Static security analysis of `.github/workflows/*.yml` (and referenced composite actions / reusable workflows) for CI/CD injection, secret exfiltration, dangerous triggers, and AI coding agent prompt injection.

## High-Risk Vectors to Inspect
1. **Untrusted Triggers:** `pull_request_target`, `issue_comment`, `issues`, `discussion`, `workflow_run` running with base-branch secrets or write tokens.
2. **Direct & Indirect Injection:** Untrusted `github.event.*` fields (PR title/body, branch name, comment body, commit message) flowing into `run:` scripts, `env:` intermediaries, or AI agent prompt fields.
3. **Over-Permissive Tokens & Sandboxes:** Missing least-privilege `permissions:`, `write-all`, `Bash(*)`, `--yolo`, `danger-full-access`, or wildcard user allowlists.
4. **Cross-File References:** Follow `uses: ./.github/actions/...` and reusable workflows so hidden shell/agent steps are not missed.

## Audit Output
Report findings with exact `workflow:line`, trigger, taint path (source → env/prompt/shell sink), impact (secret leak / repo write), and minimal YAML hardening patch. Do not auto-modify workflows without explicit approval.

## Selective Deep Reference (`references/upstream-full.md` — ~22 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **Remote repo workflow fetch (`gh api`):** `## Audit Methodology` -> `Step 0`
- **Taint tracing via `env:` & prompts:** `Attack Vectors` / `Expression Injection` sections
- **Sandbox & permission misconfigurations:** `Sandbox` / `Permissions` sections
> Reference file: [references/upstream-full.md](references/upstream-full.md)
