---
status: active
tags: [skills, wiki-router, tree-menu]
updated: 2026-12-22
---

# Static Coding Skills Vault — Java, React, Angular, Architecture & Security (ECC)

> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)
> 1. **Bước A:** Đọc `AGENTS.md`, `docs/00-Index.md` (Obsidian rule & custom skill index) và `manifest.json` (`≤ 2.5 KB`).
> 2. **Bước B:** Chỉ mở nhánh `.agents/skills/branches/<branch>.json` khi cần (`core-baseline`, `superpowers`, `frontend`, `backend-java`, `arch-security`, hoặc `custom`).
> 3. **Bước C:** Task nhỏ làm thẳng theo `AGENTS.md` + `docs/wiki/conventions.md`; chỉ nạp `superpowers` / `frontend` / `backend-java` / `arch-security` / `custom` khi cần chuyên sâu.

- **Tổng skill:** 32 · **Always-On:** `karpathy-guidelines`, `caveman` · **Root Index:** [manifest.json](./manifest.json)

## Core Baseline ([`branches/core-baseline.json`](./branches/core-baseline.json) · 5)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Karpathy Rules** (`karpathy-guidelines`) | `core` | `surgical`, `refactor`, `simplicity` | — | [karpathy-guidelines/SKILL.md](./karpathy-guidelines/SKILL.md) |
| **Caveman Mode** (`caveman`) | `core` | `caveman`, `terse`, `token-saving` | — | [caveman/SKILL.md](./caveman/SKILL.md) |
| **Deslop Rules** (`deslop-please`) | `core` | `deslop`, `module-cycle`, `field-leak`, `shallow-module` | — | [deslop-please/SKILL.md](./deslop-please/SKILL.md) · [ref](./deslop-please/references/upstream-full.md) |
| **Spec Kit (SDD)** (`spec-kit`) | `core` | `spec-kit`, `sdd`, `spec-driven`, `constitution` | — | [spec-kit/SKILL.md](./spec-kit/SKILL.md) · [ref](./spec-kit/references/upstream-full.md) |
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

## Frontend (Angular & React) ([`branches/frontend.json`](./branches/frontend.json) · 5)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Angular Signals** (`angular-developer`) | `stack-specific` (`angular`) | `angular`, `signals`, `ng-standalone`, `rxjs` | `vercel-react-best-practices`, `vercel-composition-patterns`, `react-testing` | [angular-developer/SKILL.md](./angular-developer/SKILL.md) · [ref](./angular-developer/references/upstream-full.md) |
| **React Perf** (`vercel-react-best-practices`) | `stack-specific` (`react`) | `react`, `nextjs`, `bundle` | `angular-developer` | [vercel-react-best-practices/SKILL.md](./vercel-react-best-practices/SKILL.md) |
| **React Patterns** (`vercel-composition-patterns`) | `stack-specific` (`react`) | `compound`, `react-props`, `components` | `angular-developer` | [vercel-composition-patterns/SKILL.md](./vercel-composition-patterns/SKILL.md) |
| **React Testing** (`react-testing`) | `stack-specific` (`react`) | `rtl`, `msw`, `react-test`, `vitest-ui` | `angular-developer` | [react-testing/SKILL.md](./react-testing/SKILL.md) · [ref](./react-testing/references/upstream-full.md) |
| **TypeScript Patterns** (`typescript-patterns`) | `stack-specific` (`typescript`) | `typescript`, `type-safety`, `narrowing`, `generics` | — | [typescript-patterns/SKILL.md](./typescript-patterns/SKILL.md) · [ref](./typescript-patterns/references/upstream-full.md) |

## Backend Java (Spring Boot) ([`branches/backend-java.json`](./branches/backend-java.json) · 7)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Spring Boot Patterns** (`springboot-patterns`) | `stack-specific` (`java`) | `spring-rest`, `spring-cache`, `spring-service`, `spring-async` | — | [springboot-patterns/SKILL.md](./springboot-patterns/SKILL.md) |
| **Spring Security** (`springboot-security`) | `stack-specific` (`java`) | `spring-security`, `preauthorize`, `jwt-filter`, `spring-cors` | — | [springboot-security/SKILL.md](./springboot-security/SKILL.md) |
| **Spring Boot TDD** (`springboot-tdd`) | `stack-specific` (`java`) | `junit5`, `mockito`, `mockmvc`, `testcontainers` | — | [springboot-tdd/SKILL.md](./springboot-tdd/SKILL.md) |
| **Spring Verify** (`springboot-verification`) | `stack-specific` (`java`) | `mvn-verify`, `jacoco`, `spotbugs`, `spring-ci` | — | [springboot-verification/SKILL.md](./springboot-verification/SKILL.md) |
| **Spring Boot 3/4** (`java-springboot`) | `stack-specific` (`java`) | `spring-boot`, `virtual-threads`, `outbox`, `problemdetail` | — | [java-springboot/SKILL.md](./java-springboot/SKILL.md) · [ref](./java-springboot/references/upstream-full.md) |
| **Hibernate & JPA** (`java-hibernate-jpa`) | `stack-specific` (`java`) | `hibernate`, `jpa`, `n-plus-one`, `entity-graph` | — | [java-hibernate-jpa/SKILL.md](./java-hibernate-jpa/SKILL.md) · [ref](./java-hibernate-jpa/references/upstream-full.md) |
| **Oracle JPA & Liquibase** (`oracle-jpa-liquibase`) | `stack-specific` (`oracle`) | `oracle`, `liquibase`, `ojdbc`, `oracle-ddl` | — | [oracle-jpa-liquibase/SKILL.md](./oracle-jpa-liquibase/SKILL.md) · [ref](./oracle-jpa-liquibase/references/upstream-full.md) |

## Architecture & Security ([`branches/arch-security.json`](./branches/arch-security.json) · 4)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **REST API Design** (`api-design`) | `stack-specific` (`architecture`) | `rest-api`, `pagination`, `api-versioning`, `http-status` | — | [api-design/SKILL.md](./api-design/SKILL.md) · [ref](./api-design/references/upstream-full.md) |
| **Hexagonal Arch** (`hexagonal-architecture`) | `stack-specific` (`architecture`) | `hexagonal`, `ports-adapters`, `clean-domain`, `di-inversion` | — | [hexagonal-architecture/SKILL.md](./hexagonal-architecture/SKILL.md) |
| **Contract-First** (`contract-first`) | `stack-specific` (`architecture`) | `openapi`, `json-schema`, `api-contract`, `asyncapi` | — | [contract-first/SKILL.md](./contract-first/SKILL.md) |
| **AppSec Review** (`security-review`) | `stack-specific` (`security`) | `owasp`, `appsec`, `xss-csrf`, `sqli-idor` | — | [security-review/SKILL.md](./security-review/SKILL.md) · [ref](./security-review/references/upstream-full.md) |
