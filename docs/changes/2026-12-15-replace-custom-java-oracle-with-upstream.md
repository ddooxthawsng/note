---
status: active
module: skills
kind: api
supersedes: "[[2026-12-15-remove-ecc-subagents]]"
updated: 2026-12-15
---

# Replace Pre-Seeded Custom Java/Oracle Skills with Upstream Static Skills

## Summary
Replaced the 2 pre-seeded custom skills (`java-spring-boot` and `oracle-jpa-liquibase` in `customSeedSkills.ts`) with 3 authoritative upstream static skills synced directly from `github/awesome-copilot` and `oracle/skills` under the `backend-java` branch (`30` total static skills across `5` branches; `SEEDED_CUSTOM_SKILLS = []`):
- `java-springboot` (`github/awesome-copilot/skills/java-springboot` + 5 reference docs)
- `java-hibernate-jpa` (`github/awesome-copilot/skills/java-hibernate-jpa` + 6 reference docs)
- `oracle-jpa-liquibase` (`oracle/skills/db/frameworks/spring-data-jpa-oracle.md`, `db/devops/schema-migrations.md`, `db/sql-dev/sql-injection-avoidance.md`)

All 3 heavy upstream skills are split cleanly into `<= 6 KB` core checklists (`HEAVY_SKILL_CORES`) plus verbatim `references/upstream-full.md`.

## Verification
- `node scripts/sync-static-skills.mjs`
- `node --test scripts/skills-vault.test.mjs`
- `node public/skills/_scripts/route-skill.mjs --list-scripts`
- `npm.cmd run build`
