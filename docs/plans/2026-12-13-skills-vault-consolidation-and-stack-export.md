---
status: done
module: skills
tags:
  - skills
  - deduplication
  - stack-picker
  - router-evals
updated: 2026-12-13
---

# Skills Vault Consolidation, Router Upgrade & Stack-Scoped Export

## References
- [[00-Index]]
- [[conventions]]
- [[2026-12-12-static-skills-vault-and-wiki-router]]

> [!important] Goal
> Consolidate overlapping/stub skills (`90 -> 72` self-contained static skills including official `angular-developer`), deduplicate in-house custom skills to **3 delta-only skills** (`java-spring-boot`, `oracle-jpa-liquibase`, `docx-template-tagging`), separate tech stacks into 5 clear groups with **`Angular + Java`** as the #1 preset, and upgrade `route-skill.mjs` for zero-drift EN/VI routing.

## 1. Catalog Consolidation (`scripts/sync-static-skills.mjs`)
- **Remove broken external-hook & missing-ref stubs (7):**
  - Drop `gstack-autoplan`, `gstack-build-check`, `gstack-careful`, `gstack-ci-audit` (inject broken `~/.claude/skills/gstack/` `PreToolUse` hooks).
  - Drop `vercel-web-design-guidelines` (empty stub referencing unbundled `references/command.md`), `impeccable-design` (unbundled 25-file CLI wrapper), `supabase-postgres-best-practices` (index stub referencing unbundled `references/query-*.md`).
- **Merge redundant overlapping pairs into canonical skills (12):**
  - `ui-design-system` -> merged into `ui-ux-pro-max` (semantic tokens + palettes/typography, fixes `"tokens"` trigger collision with `caveman`).
  - `dispatching-parallel-agents` -> merged into `subagent-driven-development`.
  - `mattpocock-to-tickets` -> merged into `writing-plans`.
  - `mattpocock-diagnosing-bugs` + `mattpocock-triage` -> merged into `systematic-debugging`.
  - `improve-codebase-architecture` -> merged into `codebase-design`.
  - `openai-playwright` -> merged into `anthropic-webapp-testing` (`conflictsWith: ['vercel-agent-browser']`).
  - `ponytail-audit` -> merged into `ponytail-review`.
  - `ecc-eval-harness` -> merged into `anthropic-skill-creator`.
  - `using-superpowers` + `agentic-engineering-ecc` + `review-walkthrough` -> covered by `AGENTS.md` router, `addy-context-engineering`, `requesting-code-review`, and `archify`.
- **Enrich Core Checklists, Add Official Angular & Separate Backend Stacks:**
  - Add Google's official `angular-developer` (`https://github.com/angular/skills`, `stack: 'angular'`, reciprocal `conflictsWith: ['vercel-react-best-practices', 'vercel-composition-patterns']`) + `<= 3.5 KB` self-contained Signals/Standalone/OnPush Core Checklist + verbatim `references/upstream-full.md`.
  - Add `cloudflare-agents-sdk` (`12.2 KB`) to `HEAVY_SKILL_CORES` (`<= 6 KB` core + verbatim `references/upstream-full.md`).
  - Enrich `HEAVY_SKILL_CORES['supabase-platform']`, `HEAVY_SKILL_CORES['ui-ux-pro-max']`, and `HEAVY_SKILL_CORES['subagent-driven-development']` with merged checklists.
  - Separate `ecc-api-design` (`stack: 'rest-api'`, language-agnostic REST contracts) from `ecc-backend-patterns` (`stack: 'nodejs'`, Node/TS backend patterns); move `receiving-code-review` to `review-security`; move `emil-design-eng` + `addy-accessibility-engineering` to `ui-design`.

## 2. Deterministic Router & Single Source of Truth
- Upgrade `scripts/route-skill.mjs`:
  - Full local branch scan in Node (`0` LLM tokens) instead of blind 5-word Tier-1 cutoff.
  - Unicode NFD accent stripping + Vietnamese technical phrase mapping + light plural/gerund stemming.
  - `MIN_SCORE = 3.5` gate (eliminates `0.5`-score noise padding) + per-stack diversity cap (`max 2` per stack unless direct trigger hit) + no vendor-prefix double-scoring.
- Export `ROUTE_SKILL_MJS_SOURCE` & `SCAFFOLD_SKILL_MJS_SOURCE` via `staticSkillsManifest.generated.ts` so `vaultGenerator.ts` uses the exact same CLI source (zero drift).
- Compact 1-line branch formatting in `manifest.json` (`~1.7 KB`, preventing `> 2560 B` overflow when adding `Custom` skills).

## 3. 5-Layer Tech Stack Separation & Export UI (`src/tools/skills/SkillsToolPage.tsx`)
- Organize all stack chips into **5 clear visual groups** (`STACK_GROUPS`):
  1. **Frontend & UI:** `angular`, `react`, `ui`, `browser`
  2. **Backend & Ngôn ngữ:** `java`, `nodejs`, `rest-api`, `auth`, `python`, `rust`
  3. **Database, Cloud & Ops:** `oracle`, `postgres`, `cloudflare`, `vercel`, `observability`, `github`
  4. **Security & Testing:** `security`, `testing`
  5. **Docs, Office & AI:** `docx`, `pdf`, `obsidian`, `architecture`, `mcp`, `anthropic`, `cli`, `skills`
- Feature **`Angular + Java`** (`angular`, `ui`, `java`, `oracle`, `rest-api`, `auth`, `browser`, `docx`, `github`) as the #1 preset alongside `React + Cloudflare`, `React + Postgres`, `Core Minimal`, and `Tất cả`, plus Optional Style selector (`Tắt` / `Caveman` / `Ponytail` / `Cả 2`).
- Filter exported tree, `manifest.json`, `branches/*.json`, `docs/wiki/skills-index.md`, and `hydrateVaultSkills()` to active selection only.

## 4. Deduplicated Delta-Only Custom Skills (`src/tools/skills/customSeedSkills.ts`)
- Prune 16 raw enterprise skills (`~187 KB`) down to **3 ultra-lean, delta-only Custom Skills** (`<= 2.5 KB` each, `~7.2 KB` total, zero overlap with `ecc-api-design` / `addy-observability` / `addy-constraint-driven-dev` / `requesting-code-review`, zero internal `vtit`/`qldtxdcb` coupling):
  1. `java-spring-boot` (`stack: 'java'`) — Spring Boot 3 + Java 21 constructor DI, Virtual Threads no-`synchronized`, Jakarta `@Valid` (`@NotBlank + @Size/@Pattern`, no silent defaulting), `ArchUnit` Port/Adapter, Transactional Outbox + atomic `AuditPort`, JDK 21 Javadoc (no `///`).
  2. `oracle-jpa-liquibase` (`stack: 'oracle'`) — Hibernate 6 `open-in-view=false`, `Long.equals` optimistic lock, UUID v7 batching, Liquibase `ddl-auto=validate`, Oracle 19c traps (`''` is `NULL`, `NVARCHAR2(64)`, `BLOB + IS JSON`, PL/SQL splitter), dual-boundary `.sql` `:param` vs Java allowlists.
  3. `docx-template-tagging` (`stack: 'docx'`) — Word OpenXML `<w:r>` run coalescing, merged-cell/checkbox handling, `{{camelCase}}` & `{{rowTag}}` injection + handoff table.
- Dropped `code-first-api-audit` (redundant with `ecc-api-design` + `addy-constraint-driven-dev` + `requesting-code-review` + `archify`) and merged `transactional-outbox-audit` into `java-spring-boot`.
- Make `repoUrl` optional for pure Custom Skills in `SkillModal.tsx` and `cloudflare/src/skills.rs`.

## 5. Abstract Conflict Tree & MWIS Zero-Conflict Architecture (`src/tools/skills/conflictTree.ts`, `ConflictTreePanel.tsx`)
- Partition the 75-skill vault into a **3-Level Abstract Architecture & Conflict Tree**:
  - **Root** -> **5 Architectural Layers** (`Workflow`, `Style & Review`, `Frontend/UI/Browser`, `Backend/DB/Cloud`, `GitHub/Security/Docs`) -> **10 Connected-Component Conflict Forks** (`14` undirected conflict edges across `23` skills) + **52 Conflict-Free Independent Leaves**.
- Implement exact **Maximum-Weight Independent Set (MWIS)** conflict solver (`solveComponentZeroConflict` + `applyConflictResolution`) guaranteeing **0 active conflicts** on all architecture blueprints (`Angular + Java`, `React + Cloudflare`, `React + Postgres`, `Core Minimal`, `Full 0-Conflict`), with 1-click mode swapping per fork (`Karpathy` vs `Karpathy + Caveman` vs `Ponytail`, `Angular` vs `React`, `grill-me` vs `brainstorming`, etc.) and symmetric conflict normalization for Custom Skills.

## 6. Verification
- [x] `node scripts/sync-static-skills.mjs`
- [x] `node --test scripts/skills-vault.test.mjs`
- [x] Run 12-case real-world eval benchmark on `public/skills/_scripts/route-skill.mjs`
- [x] `npm.cmd run build`
