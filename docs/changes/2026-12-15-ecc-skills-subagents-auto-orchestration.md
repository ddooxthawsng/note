---
status: superseded
module: skills
kind: api
supersedes: "[[2026-12-15-skills-vault-java-react-angular]]"
updated: 2026-12-15
---

# Curated ECC Skills, Subagents & Auto-Orchestration for Java / React / Angular + Security + Architecture

- **Trước:** 17 static skills qua 3 nhánh (`core-baseline`, `superpowers`, `frontend`) + 2 seeded Custom skills (`java-spring-boot`, `oracle-jpa-liquibase`), chưa có `.agents/agents/` và chưa có auto-dispatch subagents trong `route-skill.mjs`.
- **Sau:**
  - **27 static skills** qua 5 nhánh: bổ sung 10 skill từ `affaan-m/ECC` (`typescript-patterns`, `react-testing`, `springboot-patterns`, `springboot-security`, `springboot-tdd`, `springboot-verification`, `api-design`, `hexagonal-architecture`, `contract-first`, `security-review`) vào `frontend`, `backend-java`, `arch-security`.
  - **8 ECC Subagents** đồng bộ vào `public/skills/agents/` (`.agents/agents/registry.json <= 3072B` + `<id>.md`): `architect`, `security-reviewer`, `java-reviewer`, `java-build-resolver`, `react-reviewer`, `react-build-resolver`, `typescript-reviewer`, `build-error-resolver`.
  - **Cơ chế tự động điều phối Subagents** trong `route-skill.mjs` (`--files`, `--list-agents`, `recommended_subagents`, `dispatch_plan` với 3 chế độ `exclusive-build-fix`, `parallel-fanout`, `single`), tab UI `Subagents Tự Điều Phối` trong `SkillsToolPage.tsx`, và hướng dẫn Section `2.5` trong `AGENTS.md` được export.
- **Lý do:** Đáp ứng đầy đủ nhu cầu phát triển/review/bảo mật/kiến trúc cho stack Java Spring Boot + Oracle + Angular/React và tự động chọn đúng subagent mà không kéo theo ~200 skill/agent dư thừa từ ECC.
- **Thay đổi kèm theo:** `scripts/sync-static-skills.mjs`, `scripts/route-skill.mjs`, `src/tools/skills/{types,defaultSkills,skillService,conflictTree,vaultGenerator,stackExporter,SkillsToolPage,SkillModal}`, `public/skills/*`, `src/tools/skills/staticSkillsManifest.generated.ts`, `scripts/skills-vault.test.mjs`, `AGENTS.md`, `docs/wiki/{architecture,runbook}.md`.
- **Dữ liệu cũ / Tương thích:** Stack preset `java-angular` tự động bao gồm 6 subagents (loại 2 React agents), `java-react` gồm 8 subagents, `java-only` gồm 4 subagents, `core-minimal` gồm 0 subagents (không tạo `.agents/agents/registry.json`).
