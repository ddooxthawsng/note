# AGENTS.md — `tool-note`

## 1. Session Bootstrap
- Read `docs/00-Index.md` first (Anti Re-Init: never overwrite existing `docs/wiki/` files).
- Follow `docs/wiki/conventions.md` for layering, security, and Ponytail limits.
- On Windows PowerShell 5.1, use `npm.cmd` and `;` (never `&&`).

## 2. Skills Vault Structure & Update Rules (`public/skills/` & `src/tools/skills/`)
When adding, editing, or reorganizing skills in this codebase, strictly follow the **2-Tier Tree Menu (Root -> Branch -> Skill)** architecture:

### Sources of Truth (Do NOT hand-edit generated files)
- **Curated catalog & Option A core checklists:** `scripts/sync-static-skills.mjs`
- **Exported bundle templates & validator:** `src/tools/skills/vaultGenerator.ts`
- **Generated outputs (re-generated automatically):** `public/skills/*`, `src/tools/skills/staticSkillsManifest.generated.ts`

### Required Directory Layout (`public/skills/` & exported `.agents/skills/`)
```text
manifest.json                         # Tier 1 Root Index (<= 2.5 KB): always_on + core_skills + 5 branches
branches/<scope>.json                 # Tier 2 Branch Indexes (<= 3 KB each)
_scripts/*                            # Co-located Vault CLIs (route-skill.mjs, scaffold-skill.mjs, ensure-global-stack.*)
<slug>/SKILL.md                       # Flat agentskills.io folder (<= 12 KB; split core <= 6 KB)
<slug>/references/upstream-full.md    # Verbatim upstream file (only when SKILL.md > 12 KB)
<slug>/scripts/*                      # Verbatim upstream executable scripts (when present)
```
- **Logical `<scope>` branches (5 + `custom`):** `core-baseline` (`karpathy-guidelines` + `caveman` + `deslop-please` + `spec-kit` + `obsidian-markdown`), `superpowers` (on-demand deep workflow), `frontend` (`angular-developer` OR Vercel React + ECC `react-testing` + `typescript-patterns`), `backend-java` (`java-springboot`, `java-hibernate-jpa`, `oracle-jpa-liquibase` + ECC Spring Boot Patterns/Security/TDD/Verify), `arch-security` (ECC `api-design`, `hexagonal-architecture`, `contract-first`, `security-review`), plus `custom` (reserved for user-added project skills; `0` pre-seeded). Every skill has a globally unique `<slug>` placed directly under `public/skills/<slug>/` (and `.agents/skills/<slug>/`).
- **Required metadata on every skill entry in `scripts/sync-static-skills.mjs`:**
  - `profile`: `'core' | 'stack-specific' | 'optional-style'` (if `'stack-specific'`, set `stack`: `'angular' | 'react' | 'typescript' | 'java' | 'oracle' | 'architecture' | 'security'`).
  - `triggers`: 3–4 short lowercase keyword/context tokens.
  - `conflictsWith`: reciprocal array of mutually exclusive skill slugs (e.g. `subagent-driven-development` <-> `executing-plans`).
  - `summary`: 1 concise sentence `<= 100` chars.
- **Size & Split Rule:** If upstream `SKILL.md > 12 KB`, keep its verbatim raw bytes in `references/upstream-full.md` and write a concise `<= 6 KB` Core Checklist in `HEAVY_SKILL_CORES[slug]`.

### Mandatory Verification After Any Skills Vault Change
```powershell
node scripts/sync-static-skills.mjs
node --test scripts/skills-vault.test.mjs
node public/skills/_scripts/route-skill.mjs --list-scripts
npm.cmd run build
```
