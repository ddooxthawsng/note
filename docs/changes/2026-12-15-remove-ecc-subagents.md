---
status: superseded
module: skills
kind: api
supersedes: "[[2026-12-15-ecc-skills-subagents-auto-orchestration]]"
updated: 2026-12-15
---

# Remove ECC Subagents & Auto-Orchestration Dispatch

## Summary
Removed the 8 ECC subagents (`public/skills/agents/` / `.agents/agents/`), automatic subagent orchestration (`--files`, `--list-agents`, `recommended_subagents`, `dispatch_plan` in `route-skill.mjs`, and `## 2.5 Automatic Subagent Orchestration` in exported `AGENTS.md`), and the `Subagents Tự Điều Phối` tab in `/tools/skills`.

## Retained Scope
- **27 curated static skills** across 5 logical branches (`core-baseline` 3, `superpowers` 11, `frontend` 5, `backend-java` 4, `arch-security` 4), including all 10 curated ECC skills and Superpowers' `subagent-driven-development`.
- **2 seeded Custom skills** (`java-spring-boot`, `oracle-jpa-liquibase`).
- **2-tier progressive tree routing** (`route-skill.mjs --query "<task>" --json` and `--list-scripts`).

## Verification
- `node scripts/sync-static-skills.mjs`
- `node --test scripts/skills-vault.test.mjs`
- `node public/skills/_scripts/route-skill.mjs --list-scripts`
- `npm.cmd run build`
