---
status: active
module: skills
kind: api
updated: 2026-12-15
---

# Split FE / BE Export Layout & Frontend-Only Presets

## Summary
Added `exportLayout: 'single' | 'split-fe-be'` in `StackExportOptions` and two 1-click Frontend-only presets (`angular-only`, `react-only`) in `/tools/skills`:
- `partitionSkillsForFeBe(allSkills)` in `vaultGenerator.ts`:
  - **`frontend/` only:** `frontend` branch (`angular-developer`, `vercel-react-best-practices`, `vercel-composition-patterns`, `react-testing`, `typescript-patterns`).
  - **`backend/` only:** `backend-java` branch (`java-springboot`, `java-hibernate-jpa`, `oracle-jpa-liquibase`, `springboot-patterns`, `springboot-security`, `springboot-tdd`, `springboot-verification`) plus server-side architecture skills (`api-design`, `hexagonal-architecture`).
  - **Shared (both `frontend/` and `backend/`):** `core-baseline` (3), `superpowers` (11), cross-boundary `arch-security` (`contract-first`, `security-review`), and generic custom skills.
- `angular-only` and `react-only` presets explicitly exclude `api-design` and `hexagonal-architecture` via `excludedSlugs`.
- `generateStackFiles()` with `exportLayout: 'split-fe-be'` emits two complete, independent repository roots (`frontend/` and `backend/`).
- `SkillsToolPage.tsx` adds a `Gộp 1 repo` / `Tách FE / BE riêng` toggle, split quick-config pills, `excludedSlugs` preset matching, and prefixed tree/viewer resolution.

## Verification
- `node --test scripts/skills-vault.test.mjs`
- `npm.cmd run build`
