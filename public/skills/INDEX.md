---
status: active
tags: [skills, wiki-router, tree-menu]
updated: 2026-12-13
---

# Static Coding Skills Vault — Obsidian + Superpowers + Security

> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)
> 1. **Bước A:** Đọc `AGENTS.md`, `docs/00-Index.md` (Obsidian rule & custom skill index) và `manifest.json` (`≤ 2.5 KB`).
> 2. **Bước B:** Chỉ mở nhánh `.agents/skills/branches/<branch>.json` khi cần (`obsidian`, `superpowers`, `security`, hoặc `custom`).
> 3. **Bước C:** Task nhỏ làm thẳng theo `AGENTS.md` + `docs/wiki/conventions.md`; chỉ nạp `superpowers` / `security` / `custom` khi cần chuyên sâu.

- **Tổng skill:** 20 · **Always-On:** `karpathy-guidelines`, `caveman` · **Root Index:** [manifest.json](./manifest.json)

## Core Baseline ([`branches/core-baseline.json`](./branches/core-baseline.json) · 3)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Karpathy Rules** (`karpathy-guidelines`) | `core` | `surgical`, `refactor`, `simplicity` | — | [karpathy-guidelines/SKILL.md](./karpathy-guidelines/SKILL.md) |
| **Caveman Mode** (`caveman`) | `core` | `caveman`, `terse`, `token-saving` | — | [caveman/SKILL.md](./caveman/SKILL.md) |
| **Obsidian MD** (`obsidian-markdown`) | `core` | `obsidian-md`, `wiki`, `wikilinks`, `callouts` | — | [obsidian-markdown/SKILL.md](./obsidian-markdown/SKILL.md) |

## Superpowers Workflow ([`branches/superpowers.json`](./branches/superpowers.json) · 11)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Brainstorming** (`brainstorming`) | `core` | `ideation`, `spec`, `design-doc` | — | [brainstorming/SKILL.md](./brainstorming/SKILL.md) · [ref](./brainstorming/references/upstream-full.md) · [scripts (5)](./brainstorming/scripts) |
| **Writing Plans** (`writing-plans`) | `core` | `plan`, `tasks`, `roadmap` | — | [writing-plans/SKILL.md](./writing-plans/SKILL.md) |
| **Subagent Dev** (`subagent-driven-development`) | `core` | `subagents`, `parallel`, `multi-task` | `executing-plans` | [subagent-driven-development/SKILL.md](./subagent-driven-development/SKILL.md) · [ref](./subagent-driven-development/references/upstream-full.md) · [scripts (4)](./subagent-driven-development/scripts) |
| **Execute Plans** (`executing-plans`) | `core` | `exec-plan`, `inline`, `milestones` | `subagent-driven-development` | [executing-plans/SKILL.md](./executing-plans/SKILL.md) · [ref](./executing-plans/references/upstream-full.md) · [scripts (2)](./executing-plans/scripts) |
| **Git Worktrees** (`using-git-worktrees`) | `core` | `worktree`, `git-worktree` | — | [using-git-worktrees/SKILL.md](./using-git-worktrees/SKILL.md) |
| **Finish Branch** (`finishing-a-development-branch`) | `core` | `merge`, `pr-ready`, `finish-branch` | — | [finishing-a-development-branch/SKILL.md](./finishing-a-development-branch/SKILL.md) |
| **Strict TDD** (`superpowers-tdd`) | `core` | `tdd`, `unit-test`, `red-green` | — | [superpowers-tdd/SKILL.md](./superpowers-tdd/SKILL.md) |
| **Sys Debugging** (`systematic-debugging`) | `core` | `bug`, `debug`, `root-cause` | — | [systematic-debugging/SKILL.md](./systematic-debugging/SKILL.md) |
| **Verify Done** (`verification-before-completion`) | `core` | `verify`, `build-check`, `done-gate` | — | [verification-before-completion/SKILL.md](./verification-before-completion/SKILL.md) |
| **Code Review** (`requesting-code-review`) | `core` | `code-review`, `diff`, `pre-merge` | — | [requesting-code-review/SKILL.md](./requesting-code-review/SKILL.md) |
| **Handle Review** (`receiving-code-review`) | `core` | `pr-feedback`, `review-fix`, `review-reply` | — | [receiving-code-review/SKILL.md](./receiving-code-review/SKILL.md) |

## Security Audits ([`branches/security.json`](./branches/security.json) · 6)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **CF Security Audit** (`cloudflare-security-audit`) | `stack-specific` (`security`) | `security-audit`, `pentest`, `trust-boundary`, `vuln-review` | — | [cloudflare-security-audit/SKILL.md](./cloudflare-security-audit/SKILL.md) · [ref](./cloudflare-security-audit/references/upstream-full.md) |
| **Diff Security** (`differential-review`) | `stack-specific` (`security`) | `security-pr`, `diff-audit`, `regression` | — | [differential-review/SKILL.md](./differential-review/SKILL.md) |
| **Supply Chain** (`supply-chain-risk-auditor`) | `stack-specific` (`security`) | `supply-chain`, `deps`, `lockfile` | — | [supply-chain-risk-auditor/SKILL.md](./supply-chain-risk-auditor/SKILL.md) · [scripts (5)](./supply-chain-risk-auditor/scripts) |
| **Semgrep SAST** (`static-analysis-semgrep`) | `stack-specific` (`security`) | `semgrep`, `sast-rules`, `taint` | — | [static-analysis-semgrep/SKILL.md](./static-analysis-semgrep/SKILL.md) · [ref](./static-analysis-semgrep/references/upstream-full.md) · [scripts (2)](./static-analysis-semgrep/scripts) |
| **GH Actions Audit** (`agentic-actions-auditor`) | `stack-specific` (`security`) | `gh-actions`, `ci-security`, `prompt-injection` | — | [agentic-actions-auditor/SKILL.md](./agentic-actions-auditor/SKILL.md) · [ref](./agentic-actions-auditor/references/upstream-full.md) |
| **Threat Model** (`openai-security-threat-model`) | `stack-specific` (`security`) | `threat-model`, `stride`, `attack-path` | — | [openai-security-threat-model/SKILL.md](./openai-security-threat-model/SKILL.md) |
