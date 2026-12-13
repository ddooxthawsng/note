---
status: active
tags: [skills, wiki-router, tree-menu]
updated: 2026-12-13
---

# Static Coding Skills Vault — 2-Tier Tree Router

> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)
> 1. **Bước A:** Chỉ đọc `manifest.json` (tầng Root, `≤ 2 KB`).
> 2. **Bước B:** Chỉ mở **1–2 file** nhánh trong `branches/<branch>.json` (`≤ 3 KB`) khớp tác vụ.
> 3. **Bước C:** Chỉ nạp tối đa **2–3 `SKILL.md`**; tuân thủ `conflicts_with`, `optional-style` opt-in, và `stack-specific` đúng repo.

- **Tổng skill:** 72 · **Root Index:** [manifest.json](./manifest.json)

## Workflow & Planning ([`branches/workflow.json`](./branches/workflow.json) · 8)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Brainstorming** (`brainstorming`) | `core` | `ideation`, `spec`, `design-doc` | `grill-me` | [brainstorming/SKILL.md](./brainstorming/SKILL.md) · [ref](./brainstorming/references/upstream-full.md) · [scripts (5)](./brainstorming/scripts) |
| **Grill Me** (`grill-me`) | `core` | `grill`, `decisions`, `interview` | `brainstorming` | [grill-me/SKILL.md](./grill-me/SKILL.md) |
| **Writing Plans** (`writing-plans`) | `core` | `plan`, `tasks`, `slices`, `roadmap` | — | [writing-plans/SKILL.md](./writing-plans/SKILL.md) |
| **Subagent Dev** (`subagent-driven-development`) | `core` | `subagents`, `parallel`, `multi-task`, `fan-out` | `executing-plans` | [subagent-driven-development/SKILL.md](./subagent-driven-development/SKILL.md) · [ref](./subagent-driven-development/references/upstream-full.md) · [scripts (4)](./subagent-driven-development/scripts) |
| **Verify Done** (`verification-before-completion`) | `core` | `verify`, `build-check`, `typecheck`, `done-gate` | — | [verification-before-completion/SKILL.md](./verification-before-completion/SKILL.md) |
| **Execute Plans** (`executing-plans`) | `core` | `exec-plan`, `inline`, `milestones` | `subagent-driven-development` | [executing-plans/SKILL.md](./executing-plans/SKILL.md) · [ref](./executing-plans/references/upstream-full.md) · [scripts (2)](./executing-plans/scripts) |
| **Git Worktrees** (`using-git-worktrees`) | `core` | `worktree`, `branch`, `isolation` | — | [using-git-worktrees/SKILL.md](./using-git-worktrees/SKILL.md) |
| **Finish Branch** (`finishing-a-development-branch`) | `core` | `merge`, `pr-ready`, `cleanup` | — | [finishing-a-development-branch/SKILL.md](./finishing-a-development-branch/SKILL.md) |

## Engineering & Architecture ([`branches/engineering.json`](./branches/engineering.json) · 9)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Karpathy Rules** (`karpathy-guidelines`) | `core` | `surgical`, `refactor`, `simplicity` | `ponytail` | [karpathy-guidelines/SKILL.md](./karpathy-guidelines/SKILL.md) |
| **Real-World TDD** (`mattpocock-tdd`) | `core` | `tdd`, `unit-test`, `red-green` | — | [mattpocock-tdd/SKILL.md](./mattpocock-tdd/SKILL.md) |
| **Sys Debugging** (`systematic-debugging`) | `core` | `bug`, `debug`, `root-cause`, `repro` | — | [systematic-debugging/SKILL.md](./systematic-debugging/SKILL.md) |
| **Codebase Design** (`codebase-design`) | `core` | `modules`, `seams`, `coupling`, `arch-refactor` | — | [codebase-design/SKILL.md](./codebase-design/SKILL.md) |
| **Caveman Mode** (`caveman`) | `optional-style` | `caveman`, `terse`, `token-saving` | `ponytail` | [caveman/SKILL.md](./caveman/SKILL.md) |
| **Ponytail YAGNI** (`ponytail`) | `optional-style` | `ponytail`, `yagni`, `minimal` | `caveman`, `karpathy-guidelines` | [ponytail/SKILL.md](./ponytail/SKILL.md) |
| **Caveman Commit** (`caveman-commit`) | `optional-style` | `commit-msg`, `git`, `commit` | — | [caveman-commit/SKILL.md](./caveman-commit/SKILL.md) |
| **Caveman Compress** (`caveman-compress`) | `optional-style` | `compress`, `memory`, `docs` | — | [caveman-compress/SKILL.md](./caveman-compress/SKILL.md) |
| **Modern Python** (`modern-python`) | `stack-specific` (`python`) | `python`, `uv`, `ruff` | — | [modern-python/SKILL.md](./modern-python/SKILL.md) |

## Architecture, Perf & Observability ([`branches/architecture-perf.json`](./branches/architecture-perf.json) · 6)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Domain Model** (`mattpocock-domain-modeling`) | `core` | `domain`, `types`, `invariants` | — | [mattpocock-domain-modeling/SKILL.md](./mattpocock-domain-modeling/SKILL.md) |
| **Perf Optimize** (`addy-performance-optimization`) | `core` | `latency`, `bottleneck`, `profiling` | — | [addy-performance-optimization/SKILL.md](./addy-performance-optimization/SKILL.md) · [ref](./addy-performance-optimization/references/upstream-full.md) |
| **Observability** (`addy-observability`) | `stack-specific` (`observability`) | `logging`, `metrics`, `tracing` | — | [addy-observability/SKILL.md](./addy-observability/SKILL.md) · [ref](./addy-observability/references/upstream-full.md) |
| **Safe Migration** (`addy-deprecation-migration`) | `core` | `migration`, `deprecation`, `strangler` | — | [addy-deprecation-migration/SKILL.md](./addy-deprecation-migration/SKILL.md) · [ref](./addy-deprecation-migration/references/upstream-full.md) |
| **Quality Gates** (`addy-constraint-driven-dev`) | `core` | `constraints`, `quality-bar`, `ratchet` | — | [addy-constraint-driven-dev/SKILL.md](./addy-constraint-driven-dev/SKILL.md) · [ref](./addy-constraint-driven-dev/references/upstream-full.md) · [scripts (1)](./addy-constraint-driven-dev/scripts) |
| **Test Value** (`archify-test-value`) | `core` | `test-audit`, `flaky`, `test-roi` | — | [archify-test-value/SKILL.md](./archify-test-value/SKILL.md) |

## Code Review & Security ([`branches/review-security.json`](./branches/review-security.json) · 9)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Code Review** (`requesting-code-review`) | `core` | `code-review`, `pre-merge`, `diff` | `caveman-review`, `ponytail-review` | [requesting-code-review/SKILL.md](./requesting-code-review/SKILL.md) |
| **Diff Review** (`differential-review`) | `stack-specific` (`security`) | `security-pr`, `diff-audit`, `regression` | — | [differential-review/SKILL.md](./differential-review/SKILL.md) |
| **Audit Context** (`audit-context-building`) | `stack-specific` (`security`) | `security-audit`, `trust-boundary`, `audit-context` | `openai-security-threat-model` | [audit-context-building/SKILL.md](./audit-context-building/SKILL.md) |
| **Semgrep SAST** (`static-analysis-semgrep`) | `stack-specific` (`security`) | `semgrep`, `sast-rules`, `taint` | — | [static-analysis-semgrep/SKILL.md](./static-analysis-semgrep/SKILL.md) · [ref](./static-analysis-semgrep/references/upstream-full.md) · [scripts (2)](./static-analysis-semgrep/scripts) |
| **Rust Review** (`rust-review`) | `stack-specific` (`rust`) | `rust`, `unsafe`, `ffi` | — | [rust-review/SKILL.md](./rust-review/SKILL.md) · [ref](./rust-review/references/upstream-full.md) |
| **Caveman Review** (`caveman-review`) | `optional-style` | `caveman-review`, `pr`, `1-line` | `requesting-code-review`, `ponytail-review` | [caveman-review/SKILL.md](./caveman-review/SKILL.md) |
| **Ponytail Review** (`ponytail-review`) | `optional-style` | `ponytail-review`, `bloat`, `simplify` | `requesting-code-review`, `caveman-review` | [ponytail-review/SKILL.md](./ponytail-review/SKILL.md) |
| **Handle Review** (`receiving-code-review`) | `core` | `pr-feedback`, `review-fix`, `review-reply` | `gh-address-comments` | [receiving-code-review/SKILL.md](./receiving-code-review/SKILL.md) |
| **Change Impact** (`ecc-change-impact`) | `core` | `blast-radius`, `callers`, `breaking` | — | [ecc-change-impact/SKILL.md](./ecc-change-impact/SKILL.md) |

## Frontend & UI Craft ([`branches/frontend.json`](./branches/frontend.json) · 5)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Angular Signals** (`angular-developer`) | `stack-specific` (`angular`) | `angular`, `signals`, `ng-standalone`, `rxjs` | `vercel-react-best-practices`, `vercel-composition-patterns` | [angular-developer/SKILL.md](./angular-developer/SKILL.md) · [ref](./angular-developer/references/upstream-full.md) |
| **React Perf** (`vercel-react-best-practices`) | `stack-specific` (`react`) | `react`, `nextjs`, `bundle` | `angular-developer` | [vercel-react-best-practices/SKILL.md](./vercel-react-best-practices/SKILL.md) |
| **React Patterns** (`vercel-composition-patterns`) | `stack-specific` (`react`) | `compound`, `react-props`, `components` | `angular-developer` | [vercel-composition-patterns/SKILL.md](./vercel-composition-patterns/SKILL.md) |
| **Vercel Optimize** (`vercel-optimize`) | `stack-specific` (`vercel`) | `vercel-cost`, `cwv`, `isr-cache` | `cloudflare-web-perf` | [vercel-optimize/SKILL.md](./vercel-optimize/SKILL.md) · [ref](./vercel-optimize/references/upstream-full.md) · [scripts (15)](./vercel-optimize/scripts) |
| **CF Web Perf** (`cloudflare-web-perf`) | `stack-specific` (`cloudflare`) | `lighthouse`, `ttfb`, `edge-cache` | `vercel-optimize` | [cloudflare-web-perf/SKILL.md](./cloudflare-web-perf/SKILL.md) |

## UI Craft & Design Systems ([`branches/ui-design.json`](./branches/ui-design.json) · 5)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Frontend UI** (`anthropic-frontend-design`) | `stack-specific` (`ui`) | `new-ui`, `typography`, `layout` | `taste-skill` | [anthropic-frontend-design/SKILL.md](./anthropic-frontend-design/SKILL.md) |
| **Design Eng** (`emil-design-eng`) | `stack-specific` (`ui`) | `animation`, `springs`, `easing` | — | [emil-design-eng/SKILL.md](./emil-design-eng/SKILL.md) · [ref](./emil-design-eng/references/upstream-full.md) |
| **UI/UX Pro Max** (`ui-ux-pro-max`) | `stack-specific` (`ui`) | `design-system`, `design-tokens`, `palettes`, `ui-ux` | — | [ui-ux-pro-max/SKILL.md](./ui-ux-pro-max/SKILL.md) · [ref](./ui-ux-pro-max/references/upstream-full.md) · [scripts (6)](./ui-ux-pro-max/scripts) |
| **Taste UI** (`taste-skill`) | `stack-specific` (`ui`) | `art-direction`, `copy-lint`, `taste` | `anthropic-frontend-design` | [taste-skill/SKILL.md](./taste-skill/SKILL.md) · [ref](./taste-skill/references/upstream-full.md) · [scripts (8)](./taste-skill/scripts) |
| **A11y Eng** (`addy-accessibility-engineering`) | `stack-specific` (`ui`) | `a11y`, `wcag`, `aria`, `keyboard-nav` | — | [addy-accessibility-engineering/SKILL.md](./addy-accessibility-engineering/SKILL.md) · [scripts (1)](./addy-accessibility-engineering/scripts) |

## Backend, Cloud & DB ([`branches/backend-cloud.json`](./branches/backend-cloud.json) · 9)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **CF Workers** (`cloudflare-workers-best-practices`) | `stack-specific` (`cloudflare`) | `workers`, `wrangler`, `d1-r2` | — | [cloudflare-workers-best-practices/SKILL.md](./cloudflare-workers-best-practices/SKILL.md) |
| **Durable Objects** (`cloudflare-durable-objects`) | `stack-specific` (`cloudflare`) | `durable-objects`, `ws-do`, `sqlite-do` | — | [cloudflare-durable-objects/SKILL.md](./cloudflare-durable-objects/SKILL.md) |
| **Better Auth** (`better-auth-best-practices`) | `stack-specific` (`auth`) | `auth`, `jwt`, `oauth`, `rbac` | — | [better-auth-best-practices/SKILL.md](./better-auth-best-practices/SKILL.md) |
| **Vercel Deploy** (`vercel-deploy`) | `stack-specific` (`vercel`) | `vercel`, `deploy`, `preview` | — | [vercel-deploy/SKILL.md](./vercel-deploy/SKILL.md) |
| **REST API Design** (`ecc-api-design`) | `stack-specific` (`rest-api`) | `rest-api`, `endpoint`, `pagination`, `status-codes` | — | [ecc-api-design/SKILL.md](./ecc-api-design/SKILL.md) · [ref](./ecc-api-design/references/upstream-full.md) |
| **Node/TS Backend** (`ecc-backend-patterns`) | `stack-specific` (`nodejs`) | `service-layer`, `n-plus-1`, `caching` | — | [ecc-backend-patterns/SKILL.md](./ecc-backend-patterns/SKILL.md) · [ref](./ecc-backend-patterns/references/upstream-full.md) |
| **CF Wrangler** (`cloudflare-wrangler`) | `stack-specific` (`cloudflare`) | `wrangler-cli`, `d1-migrate`, `cf-deploy` | — | [cloudflare-wrangler/SKILL.md](./cloudflare-wrangler/SKILL.md) |
| **CF Agents SDK** (`cloudflare-agents-sdk`) | `stack-specific` (`cloudflare`) | `cf-agents`, `stateful-ai`, `hibernation` | — | [cloudflare-agents-sdk/SKILL.md](./cloudflare-agents-sdk/SKILL.md) · [ref](./cloudflare-agents-sdk/references/upstream-full.md) |
| **Postgres & Supabase** (`supabase-platform`) | `stack-specific` (`postgres`) | `postgres`, `supabase`, `rls`, `sql-index` | — | [supabase-platform/SKILL.md](./supabase-platform/SKILL.md) · [ref](./supabase-platform/references/upstream-full.md) |

## Testing, Browser & AI Tools ([`branches/testing-tools.json`](./branches/testing-tools.json) · 6)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Agent Browser** (`vercel-agent-browser`) | `stack-specific` (`browser`) | `browser-cli`, `dom`, `screenshot` | `anthropic-webapp-testing` | [vercel-agent-browser/SKILL.md](./vercel-agent-browser/SKILL.md) |
| **Webapp E2E** (`anthropic-webapp-testing`) | `stack-specific` (`browser`) | `playwright`, `e2e`, `webapp-test` | `vercel-agent-browser` | [anthropic-webapp-testing/SKILL.md](./anthropic-webapp-testing/SKILL.md) · [scripts (1)](./anthropic-webapp-testing/scripts) |
| **MCP Builder** (`anthropic-mcp-builder`) | `stack-specific` (`mcp`) | `mcp`, `tool-schema`, `fastmcp` | — | [anthropic-mcp-builder/SKILL.md](./anthropic-mcp-builder/SKILL.md) · [scripts (4)](./anthropic-mcp-builder/scripts) |
| **Property Testing** (`property-based-testing`) | `stack-specific` (`testing`) | `pbt`, `hypothesis`, `fast-check` | — | [property-based-testing/SKILL.md](./property-based-testing/SKILL.md) |
| **CLI Creator** (`openai-cli-creator`) | `stack-specific` (`cli`) | `cli-design`, `flags`, `exit-codes` | — | [openai-cli-creator/SKILL.md](./openai-cli-creator/SKILL.md) |
| **Graphify AST** (`graphify`) | `stack-specific` (`architecture`) | `graphify`, `ast-graph`, `code-map` | — | [graphify/SKILL.md](./graphify/SKILL.md) · [ref](./graphify/references/upstream-full.md) |

## Security Audits & GitHub Ops ([`branches/security-ops.json`](./branches/security-ops.json) · 6)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **CodeQL SAST** (`static-analysis-codeql`) | `stack-specific` (`security`) | `codeql`, `sast`, `sarif` | — | [static-analysis-codeql/SKILL.md](./static-analysis-codeql/SKILL.md) · [ref](./static-analysis-codeql/references/upstream-full.md) · [scripts (6)](./static-analysis-codeql/scripts) |
| **Supply Chain** (`supply-chain-risk-auditor`) | `stack-specific` (`security`) | `supply-chain`, `deps`, `lockfile` | — | [supply-chain-risk-auditor/SKILL.md](./supply-chain-risk-auditor/SKILL.md) · [scripts (5)](./supply-chain-risk-auditor/scripts) |
| **Sharp Edges** (`sharp-edges`) | `stack-specific` (`security`) | `footgun`, `api-misuse`, `crypto` | — | [sharp-edges/SKILL.md](./sharp-edges/SKILL.md) |
| **Threat Model** (`openai-security-threat-model`) | `stack-specific` (`security`) | `threat-model`, `stride`, `attack-path` | `audit-context-building` | [openai-security-threat-model/SKILL.md](./openai-security-threat-model/SKILL.md) |
| **GH Fix CI** (`gh-fix-ci`) | `stack-specific` (`github`) | `ci-fail`, `gh-actions`, `pr-checks`, `flaky-ci` | — | [gh-fix-ci/SKILL.md](./gh-fix-ci/SKILL.md) · [scripts (1)](./gh-fix-ci/scripts) |
| **GH PR Comments** (`gh-address-comments`) | `stack-specific` (`github`) | `gh-pr`, `pr-comments`, `review-threads` | `receiving-code-review` | [gh-address-comments/SKILL.md](./gh-address-comments/SKILL.md) · [scripts (1)](./gh-address-comments/scripts) |

## AI SDK, Skill Authoring & Docs ([`branches/ai-docs.json`](./branches/ai-docs.json) · 9)

| Skill | Profile | Triggers | Conflicts | File |
| --- | --- | --- | --- | --- |
| **Obsidian MD** (`obsidian-markdown`) | `stack-specific` (`obsidian`) | `obsidian-md`, `wiki`, `wikilinks`, `callouts` | — | [obsidian-markdown/SKILL.md](./obsidian-markdown/SKILL.md) |
| **JSON Canvas** (`json-canvas`) | `stack-specific` (`obsidian`) | `canvas`, `diagram`, `topology` | — | [json-canvas/SKILL.md](./json-canvas/SKILL.md) |
| **Obsidian Bases** (`obsidian-bases`) | `stack-specific` (`obsidian`) | `bases`, `kanban`, `base-yaml` | — | [obsidian-bases/SKILL.md](./obsidian-bases/SKILL.md) · [ref](./obsidian-bases/references/upstream-full.md) |
| **Defuddle** (`defuddle`) | `stack-specific` (`obsidian`) | `defuddle`, `html-to-md`, `scrape` | — | [defuddle/SKILL.md](./defuddle/SKILL.md) |
| **Skill Creator** (`anthropic-skill-creator`) | `stack-specific` (`skills`) | `skill-eval`, `create-skill`, `llm-evals`, `graders` | — | [anthropic-skill-creator/SKILL.md](./anthropic-skill-creator/SKILL.md) · [ref](./anthropic-skill-creator/references/upstream-full.md) · [scripts (9)](./anthropic-skill-creator/scripts) |
| **Claude API SDK** (`anthropic-claude-api`) | `stack-specific` (`anthropic`) | `claude-api`, `anthropic-sdk`, `tool-use` | — | [anthropic-claude-api/SKILL.md](./anthropic-claude-api/SKILL.md) · [ref](./anthropic-claude-api/references/upstream-full.md) |
| **PDF Toolkit** (`anthropic-pdf`) | `stack-specific` (`pdf`) | `pdf`, `pdf-form`, `extract-pdf` | — | [anthropic-pdf/SKILL.md](./anthropic-pdf/SKILL.md) · [scripts (8)](./anthropic-pdf/scripts) |
| **Archify Diagrams** (`archify`) | `stack-specific` (`architecture`) | `archify`, `mermaid`, `explainer` | — | [archify/SKILL.md](./archify/SKILL.md) · [ref](./archify/references/upstream-full.md) · [scripts (7)](./archify/scripts) |
| **Context Eng** (`addy-context-engineering`) | `core` | `context-rot`, `agents-md`, `handoff` | — | [addy-context-engineering/SKILL.md](./addy-context-engineering/SKILL.md) · [ref](./addy-context-engineering/references/upstream-full.md) |
