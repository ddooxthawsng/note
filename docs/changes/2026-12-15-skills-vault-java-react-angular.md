---
status: superseded
module: skills
kind: api
supersedes: ""
updated: 2026-12-15
---

# Focus `/tools/skills` Vault on Java, React & Angular (Drop Security Audits & DOCX)

- **Trước:** Static Skills Vault gồm 20 static skills qua 3 nhánh (`core-baseline`, `superpowers`, `security`) với 6 skill Security Audits (`cloudflare-security-audit`, `differential-review`, `supply-chain-risk-auditor`, `static-analysis-semgrep`, `agentic-actions-auditor`, `openai-security-threat-model`) + 3 seeded Custom skills (`java-spring-boot`, `oracle-jpa-liquibase`, `docx-template-tagging`), routing mode `obsidian-superpowers-security`.
- **Sau:** Static Skills Vault gồm 17 static skills qua 3 nhánh (`core-baseline` 3, `superpowers` 11, `frontend` 3 gồm `angular-developer`, `vercel-react-best-practices`, `vercel-composition-patterns`) + 2 seeded Custom skills (`java-spring-boot`, `oracle-jpa-liquibase`), bỏ toàn bộ 6 skill Security Audits và `docx-template-tagging`, routing mode `java-react-angular`, presets `java-angular`, `java-react`, `java-only`, `core-minimal`, `all`.
- **Lý do:** Tập trung `/tools/skills` đúng stack dự án (Java 21 / Spring Boot / Oracle + React + Angular), loại bỏ các skill bảo mật và DOCX chưa phù hợp.
- **Thay đổi kèm theo:** `scripts/sync-static-skills.mjs`, `scripts/route-skill.mjs`, `src/tools/skills/{types,customSeedSkills,skillService,conflictTree,vaultGenerator,SkillsToolPage,SkillModal}`, `public/skills/*`, `src/tools/skills/staticSkillsManifest.generated.ts`, `scripts/skills-vault.test.mjs`, `AGENTS.md`, `docs/wiki/{architecture,runbook}.md`.
- **Dữ liệu cũ / Tương thích:** `custom-docx-template-tagging` được thêm vào `LEGACY_SEED_IDS` trong `skillService.ts` để tự lọc khỏi cache localStorage cũ; các category bảo mật cũ rơi về `Custom` nếu còn bản ghi custom của người dùng.
