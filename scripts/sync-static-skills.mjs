import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const PUBLIC_SKILLS_DIR = path.join(ROOT_DIR, 'public', 'skills')
const BRANCHES_DIR = path.join(PUBLIC_SKILLS_DIR, 'branches')
const GENERATED_TS_PATH = path.join(
  ROOT_DIR,
  'src',
  'tools',
  'skills',
  'staticSkillsManifest.generated.ts',
)

const CONCURRENCY = 6
const MAX_SKILL_MD_BYTES = 12_288
const MAX_ROOT_MANIFEST_BYTES = 2_560
const MAX_BRANCH_MANIFEST_BYTES = 3_072
const MAX_SUMMARY_CHARS = 100

const SKILL_CATEGORIES = [
  'Core Baseline',
  'Superpowers Workflow',
  'Frontend (Angular & React)',
  'Backend Java (Spring Boot)',
  'Architecture & Security',
]

const CATEGORY_TO_SCOPE = {
  'Core Baseline': 'core-baseline',
  'Superpowers Workflow': 'superpowers',
  'Frontend (Angular & React)': 'frontend',
  'Backend Java (Spring Boot)': 'backend-java',
  'Architecture & Security': 'arch-security',
  Custom: 'custom',
}

const BRANCH_META = {
  'core-baseline': {
    id: 'core-baseline',
    name: 'Core Baseline',
    scope: 'Always-on Karpathy + Caveman + Deslop + Spec Kit SDD + Markdown/wiki indexing.',
  },
  superpowers: {
    id: 'superpowers',
    name: 'Superpowers Workflow',
    scope: 'On-demand deep workflow: spec, plan, subagent, TDD, debug.',
  },
  frontend: {
    id: 'frontend',
    name: 'Frontend (Angular & React)',
    scope: 'Google Angular Signals, Vercel React, RTL testing & strict TS.',
  },
  'backend-java': {
    id: 'backend-java',
    name: 'Backend Java (Spring Boot)',
    scope: 'Spring Boot 3/4, Hibernate/JPA, Oracle/Liquibase, Security 6, TDD & verify.',
  },
  'arch-security': {
    id: 'arch-security',
    name: 'Architecture & Security',
    scope: 'REST API design, Hexagonal Ports/Adapters, OpenAPI contracts & OWASP AppSec.',
  },
}

const ALWAYS_ON_SKILLS = ['karpathy-guidelines', 'caveman']

const CORE_SKILLS_DEFAULT = [
  'karpathy-guidelines',
  'caveman',
  'deslop-please',
  'obsidian-markdown',
  'verification-before-completion',
]

const HEAVY_SKILL_CORES = {
  'deslop-please': `---
name: deslop-please
profile: core
description: Enforce deep modules, narrow interfaces, and first-principles fixes for structural lints (module-cycle, tangle, field-leak, shallow-module, wide-directory, long-file, time-in-test) using deslop-please.
references:
  - references/upstream-full.md
---

# Deslop Please (Structural Hygiene Core Checklist)

## When to Auto-Activate
- **Auto-activate on Planning:** Load automatically whenever the user asks to create, write, or refine a plan (\`writing-plans\`, \`docs/plans/\`) so module boundaries start deep, narrow, and acyclic before coding (applies even if the CLI is not installed).

## 1. Core Philosophy (*A Philosophy of Software Design*)
- Build **deep modules** with **narrow interfaces**: hide implementation details behind a small, cohesive API so humans and agents only need to hold the interface in mind.
- Respect cognitive load limits (\`HELD_IN_MIND = 7\`): interfaces and tangles exceeding seven items signal missing abstractions.

## 2. First-Principles Fix Protocol (Mandatory)
Never do mechanical moves or blind allowlist edits to silence \`deslop-please\`. Fix every finding from first principles:
- **\`module-cycle\` & \`tangle\`:** Identify the intended abstraction layers and dependency direction. Decide which module belongs at which layer before moving code.
- **\`field-leak\` & \`shallow-module\`:** Ask why these fields/functions exist at all and what their actual patterns of use are. Hide internals behind a narrow interface **holistically** — do not patch one leak at a time.
- **\`wide-directory\` (> 15 files/dirs) & \`long-file\` (> 2,000 lines):** Split by cohesive domain responsibility, not arbitrary line slicing.
- **\`time-in-test\`:** Ask what the test is actually waiting for. Wait on that completion/event itself, or inject a controllable clock instead of sleeping or reading wall-clock time.
- **Explain visually:** Draw a concise before/after diagram (ASCII or Mermaid) to help the user understand the current vs proposed structure.

## 3. CLI Quick Reference
- **Install:** \`cargo install deslop-please\` or \`curl -fsSL https://raw.githubusercontent.com/deterministic-machines/deslop-please/main/install.sh | sh\`
- **Run:** \`deslop-please\` (auto-detect), \`deslop-please --lang java\`, or \`deslop-please --lang ts\`
- **Supported \`--lang\`:** \`rust\`, \`typescript\`/\`ts\`/\`js\`, \`go\`, \`python\`/\`py\`, \`swift\`, \`java\`, \`kotlin\`/\`kt\`, \`cpp\`/\`c++\`
- **Baseline / ignore:** \`deslop-please --update-allow .deslop-please.allow\`, \`deslop-please --allow .deslop-please.allow\`, \`deslop-please --ignore wide-directory,long-file\`

## Selective Deep Reference (\`references/upstream-full.md\` — DO NOT bulk-read)
Open only the section you need:
- **C++ discovery rules & custom IR (\`--write-ir\` / \`--from-ir\`):** [references/upstream-full.md](references/upstream-full.md)
`,

  'spec-kit': `---
name: spec-kit
profile: core
description: GitHub Spec Kit methodology for Specification-Driven Development (SDD): constitution, spec, clarify, plan, tasks, implement, and converge.
references:
  - references/upstream-full.md
---

# Spec Kit — Specification-Driven Development (Core Checklist)

## When to Use
Use for large-scale features, greenfield/brownfield specs, or multi-step deliverables where written specifications serve as the single source of truth before coding.

## 1. Core SDD Workflow (Sequential Gates)
Run one stage at a time and review each artifact before moving forward:
1. **\`/speckit-constitution\`** — Define immutable project principles (architecture, testing, security, simplicity).
2. **\`/speckit-specify\`** — Write intent-focused \`spec.md\` (what & why, user stories, acceptance criteria; mark unknowns \`[NEEDS CLARIFICATION]\`).
3. **\`/speckit-clarify\`** *(optional)* — Resolve spec ambiguities before technical planning.
4. **\`/speckit-plan\`** — Produce \`plan.md\`, \`research.md\`, \`data-model.md\`, \`contracts/\`, and \`quickstart.md\` respecting Phase -1 Pre-Implementation Gates (Simplicity, Anti-Abstraction, Integration-First).
5. **\`/speckit-tasks\`** — Break the plan into ordered, parallelizable \`[P]\` executable tasks in \`tasks.md\`.
6. **\`/speckit-implement\` & \`/speckit-converge\`** — Execute tasks and repeat convergence checks until status reports \`Converged\` (pair with \`/speckit-checklist\` and \`/speckit-analyze\` for consistency audits).

## 2. CLI & Extensions Quick Reference
- **Install:** \`uv tool install specify-cli\`
- **Init project:** \`specify init <project> --integration <copilot|claude|codex|gemini|...>\`
- **Bug-fixing extension:** \`specify extension add bug\` (\`/speckit-bug-assess\`, \`/speckit-bug-fix\`, \`/speckit-bug-test\`)
- **Idea-assessment extension:** \`specify extension add assess\` (\`/speckit-assess-intake\` .. \`/speckit-assess-decide\`)

## Selective Deep Reference (\`references/upstream-full.md\` — ~26 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **SDD workflow walkthrough:** \`## The SDD Workflow in Practice\`
- **Commands & artifact layout:** \`## Streamlining SDD with Commands\`
- **Phase -1 Pre-Implementation Gates:** \`### Phase -1: Pre-Implementation Gates\`
- **Nine Articles & constitutional governance:** \`## The Constitutional Foundation: Enforcing Architectural Discipline\`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'subagent-driven-development': `---
name: subagent-driven-development
profile: core
description: Execute multi-task plans or independent parallel faults with isolated subagents, spec/quality review gates, and a persistent progress ledger.
references:
  - references/upstream-full.md
---

# Subagent-Driven & Parallel Agent Development (Core Checklist)

## Core Principle
Dispatch a **fresh isolated subagent per task or independent fault domain** -> **task review (spec compliance + code quality)** -> **final whole-branch review**. Never let subagents inherit full session history.

## Parallel Fan-Out vs Sequential Dispatch
- **Parallel Fan-Out:** Dispatch concurrently ONLY when tasks/failures touch disjoint files and share no mutable state. Give each worker an explicit file ownership boundary.
- **Sequential Dispatch:** Run one subagent at a time when tasks build on prior interfaces or shared schemas.

## Continuous Execution & Escalation Gate
- Execute tasks without pausing for "Should I continue?"; log minor spec rulings as \`Ruling: <decision> — <why> — <risk>\`.
- **Stop and ask ONLY for:** (1) irreversible/destructive actions, (2) security-sensitive operations, (3) external side-effects (merge, push, publish), or (4) a broken plan where every path is a guess.

## Execution Loop
1. **Setup:** Work in an isolated worktree/branch; create a persistent ledger (\`progress.md\`) so recovery survives context compaction; read Spec + Plan once.
2. **Dispatch Implementer:** Record \`BASE\` (\`git rev-parse HEAD\`). Pass only task brief, touched interfaces, global constraints, and report path.
3. **Verify & Review:** Require both **spec compliance** and **code quality** verdicts using diff files (\`BASE..HEAD\`). Never skip re-review after fixes.
4. **Complete:** Append \`Task <N>: complete (<base7>..<head7>)\` to the ledger, run final whole-branch review, and clean up.

## Selective Deep Reference (\`references/upstream-full.md\` — ~20 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Dispatch & review prompt templates:** \`Prompt\` / \`Implementer\` / \`Reviewer\` sections
- **Fix-loop circuit breakers & escalation:** \`Circuit Breaker\` / \`Escalation\` sections
- **Anti-rationalization guardrails:** \`Rationalization\` / \`Red Flags\` tables
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  brainstorming: `---
name: brainstorming
profile: core
description: Clarify intent, explore project context, compare approaches, and get design approval before writing code or plans.
references:
  - references/upstream-full.md
---

# Brainstorming (Core Checklist)

## Pre-Implementation Hard Gate
Do **not** write production code, scaffold files, or invoke implementation skills until the user approves the design (unless they explicitly opted out of design questions or the whole change fits in one small diff).

## 4-Step Workflow
1. **Inspect Context First:** Read referenced files and related code before asking anything. Never ask questions the codebase already answers.
2. **Clarify One Question at a Time:** Ask only questions whose answers materially change what gets built, phrased in the user's terms with concrete trade-offs.
3. **Compare 2–3 Approaches & Recommend:** Lay out viable approaches, trade-offs, and your recommended option before writing a spec.
4. **Write Approved Design & Hand Off to Planning:** Save design doc in \`docs/plans/\` (project Obsidian vault), confirm approval, then invoke \`writing-plans\`.

## Guardrails
- Keep playback summaries concise (~200–300 words) and clearly distinguish user requirements from your proposed defaults.
- Only offer a visual/browser mockup when layout/UI appearance itself is undecided.

## Selective Deep Reference (\`references/upstream-full.md\` — ~18 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Sizing & design doc templates:** \`Design\` / \`Sizing\` sections
- **Builder-check & handoff prompts:** \`Handoff\` / \`Builder\` sections
- **Visual Companion server scripts:** \`Visual Companion\` section (only when layout/UI itself is undecided)
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'executing-plans': `---
name: executing-plans
profile: core
description: Execute an implementation plan inline task-by-task using scripts/task-start, scripts/task-done, verification gates, and final review.
references:
  - references/upstream-full.md
---

# Executing Plans (Core Checklist)

## When to Use
Use when executing a multi-step plan directly in the current session (instead of dispatching per-task subagents).

## Available Scripts
- \`scripts/task-start\` — Claims and logs the next active task from the plan.
- \`scripts/task-done\` — Marks the current task completed after verification.

## Execution Loop
1. **Setup & Review Plan:** Read the plan critically; raise blocking ambiguities before editing. Verify repo baseline passes.
2. **Take Task:** Run \`scripts/task-start\` and check exact touched files and acceptance checks.
3. **Implement & Verify:** Write minimal tests/code matching the task scope; run exact verification commands.
4. **Completion Contract:** Never mark done without fresh passing check output; run \`scripts/task-done\`.
5. **Final Review:** Run full build/test suite and review git diff against the whole plan before handoff.

## Selective Deep Reference (\`references/upstream-full.md\` — ~20 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Task claim/complete script usage:** \`task-start\` / \`task-done\` sections
- **Blocker & deviation handling:** \`Blocker\` / \`When to Stop\` sections
- **Anti-rationalization checks:** \`Red Flags\` / \`Rationalization\` tables
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'angular-developer': `---
name: angular-developer
profile: stack-specific
stack: angular
description: Official Google Angular guidelines covering Standalone Components, OnPush, Signals (signal/computed/linkedSignal/resource/httpResource), inject(), @if/@for/@defer control flow, typed forms, routing, and ng build verification.
references:
  - references/upstream-full.md
---

# Angular Modern Development (Core Checklist)

## 1. Standalone, Change Detection & Modern DI
- **Check \`package.json\` Angular Version First:** Match syntax to the repo's exact Angular major (v17–v21+).
- **Standalone & \`OnPush\` by Default:** Use standalone components, directives, and pipes (\`ChangeDetectionStrategy.OnPush\`); do not introduce new \`NgModule\`s unless required by legacy host code.
- **Function-Based APIs:** Inject dependencies via \`inject(MyService)\` instead of constructor parameter injection. Use signal inputs/outputs/queries: \`input()\`, \`input.required()\`, \`output()\`, \`model()\`, \`viewChild()\`, \`contentChild()\`.

## 2. Signals, RxJS Interop & Template Hygiene
- **Signals for State:** Use \`signal()\` for mutable state, \`computed()\` for pure derivations, \`linkedSignal()\` for resettable derived state, and \`resource()\` / \`httpResource()\` for reactive async data. Reserve \`effect()\` strictly for imperative DOM/storage sync (never mutate unrelated state cascades inside \`effect\`).
- **RxJS Cleanup:** Use RxJS for event streams/complex concurrency, bridging with \`toSignal()\` / \`toObservable()\` and cleaning manual subscriptions via \`takeUntilDestroyed()\`.
- **Built-In Control Flow & Fast Templates:** Use \`@if\`, \`@for (item of items(); track item.id)\`, \`@switch\`, and \`@defer\` (never legacy \`*ngIf\`/\`*ngFor\`). Never run expensive array filtering/sorting/object literals directly in template expressions — move to \`computed()\` or pure pipes.

## 3. Forms, Routing, Styling & Verification
- **Forms & HTTP:** Use strictly typed Reactive Forms (or Signal Forms on v22+); wire functional \`HttpInterceptorFn\`, \`CanActivateFn\`, and lazy \`loadComponent\` / \`loadChildren\` routes.
- **Styling & Layout:** Prefer CSS custom properties / design tokens over \`::ng-deep\` and \`!important\`; keep table headers and modal footers sticky with scrollable bodies on dense enterprise views.
- **Mandatory Build Gate:** Always run \`ng build\` (plus repo lint/tests) and fix compiler/template type errors before reporting completion.

## Selective Deep Reference (\`references/upstream-full.md\` — ~12 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Angular CLI / Signals / SSR / Aria headless patterns & reference map:** [references/upstream-full.md](references/upstream-full.md)
`,

  'typescript-patterns': `---
name: typescript-patterns
profile: stack-specific
stack: typescript
description: Strict TypeScript types, narrowing, discriminated unions, Result/error context, bounded async concurrency, and clean module boundaries.
references:
  - references/upstream-full.md
---

# TypeScript Development Patterns (Core Checklist)

## 1. Strict Mode & Type Design
- Keep \`strict: true\`, \`noUncheckedIndexedAccess\`, and \`exactOptionalPropertyTypes\` where feasible; **ban \`any\`** (use \`unknown\` + narrowing).
- Give public APIs, exported functions, and component props explicit types; let local variables infer.
- Model state machines with **discriminated unions** (\`type State = { status: 'loading' } | { status: 'error'; error: Error } | { status: 'ready'; data: T }\`) rather than bags of optional booleans.

## 2. Boundary Validation, Narrowing & Error Discipline
- **Validate at the boundary, trust inside:** Parse external JSON/params/API payloads at edges via type guards or schemas; use \`readonly\` by default for DTOs and state snapshots.
- **Explicit errors:** Never swallow exceptions silently; preserve \`cause\` and return typed \`Result\` / explicit errors for expected domain failures.
- **Null/Undefined hygiene:** Handle \`undefined\` from indexed access explicitly instead of non-null assertions (\`!\`).

## 3. Async & Module Boundaries
- Prefer \`Promise.allSettled\` for independent fan-out, bound concurrency on batch loops, and pass \`AbortSignal\` / timeouts for network I/O.
- Keep modules small with named exports; avoid barrel file (\`index.ts\`) bloat and circular imports; verify incremental \`tsc --noEmit\`.

## Selective Deep Reference (\`references/upstream-full.md\` — ~20 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Generics, brand types & type-level testing:** \`## Type Design\` / \`## Type-Level Testing\`
- **Async cancellation & module split patterns:** \`## Async Patterns\` / \`## Module Boundaries\`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'react-testing': `---
name: react-testing
profile: stack-specific
stack: react
description: React component and hook testing with React Testing Library, Vitest/Jest, MSW network mocking, and axe accessibility assertions.
references:
  - references/upstream-full.md
---

# React Testing (Core Checklist)

## 1. Query Priority & User-Centric Tests
- Test behavior from the user's perspective, not component internals or implementation state.
- Follow RTL query priority strictly: **\`getByRole\`** (with \`name\`) → \`getByLabelText\` → \`getByPlaceholderText\` → \`getByText\` → \`getByTestId\` (last resort only).
- Simulate real interactions via \`@testing-library/user-event\` (\`const user = userEvent.setup(); await user.click(...)\`), not \`fireEvent\`.

## 2. Async, MSW Mocking & Hooks
- Use \`findBy*\` or \`waitFor\` for async UI updates; never use arbitrary timeouts/sleeps.
- Mock HTTP boundaries cleanly with **MSW** handlers + per-test \`server.use(...)\` overrides for error/edge states instead of mocking \`fetch\`/\`axios\` internals.
- Wrap components under test with a shared \`renderWithProviders\` helper (Router, QueryClient with \`retry: false\`, Theme/Store); test custom hooks via \`renderHook\`.

## 3. Accessibility & Test Boundaries
- Add \`jest-axe\` / \`vitest-axe\` checks on interactive forms, dialogs, and navigation.
- Avoid brittle large snapshot tests; keep unit/RTL for component logic and delegate multi-page flows/auth/routing to Playwright E2E.

## Selective Deep Reference (\`references/upstream-full.md\` — ~13 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **MSW setup, Suspense & ErrorBoundary examples:** \`## Network Mocking with MSW\` / \`## Examples\`
- **Anti-patterns & coverage targets:** \`## Anti-Patterns\` / \`## Coverage Targets\`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'api-design': `---
name: api-design
profile: stack-specific
stack: architecture
description: Production REST API design: plural kebab-case resources, semantic HTTP status codes, pagination, filtering, error envelopes, versioning, and rate limiting.
references:
  - references/upstream-full.md
---

# REST API Design Patterns (Core Checklist)

## 1. Resources, Methods & Semantic Status Codes
- Use plural, lowercase, kebab-case resource nouns (\`/api/v1/purchase-orders/{id}/items\`); avoid verbs in CRUD URLs.
- Use exact HTTP semantics: \`GET\` (safe/idempotent), \`POST\` (\`201 Created\` + \`Location\`), \`PUT\` (full replace), \`PATCH\` (partial update), \`DELETE\` (\`204 No Content\`).
- Return \`400\`/\`422\` with structured field-level validation errors (never \`200\` or \`500\` for bad client input), \`401\` vs \`403\`, \`404\`, \`409\` conflict.

## 2. Pagination, Filtering & Error Contracts
- **Never return unbounded collections:** Always paginate list endpoints. Prefer **cursor-based pagination** for large/real-time feeds and **offset-based** (\`page\`, \`size\`, \`totalElements\`) with deterministic \`id\` tie-breakers for admin tables.
- Standardize response and error envelopes across endpoints (consistent \`code\`, \`message\`, \`details[]\`, \`traceId\`).
- Document explicit sorting/filtering allowlists (reject unknown sort columns with \`400\`) and version breaking contract changes (\`/v1\`, \`/v2\`).

## Selective Deep Reference (\`references/upstream-full.md\` — ~13 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Response envelope & pagination examples:** \`## Response Format\` / \`## Pagination\`
- **Filtering, versioning & rate-limit headers:** \`## Filtering, Sorting, and Search\`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'security-review': `---
name: security-review
profile: stack-specific
stack: security
description: Web and API AppSec checklist covering secrets, input validation, SQLi, AuthN/AuthZ, XSS, CSRF, rate limiting, sensitive data, and dependencies.
references:
  - references/upstream-full.md
---

# Security Review (Web & API Core Checklist)

> Note: Focus exclusively on Web, Spring Boot / Java, Angular / React, and REST API AppSec controls below. Skip any unrelated blockchain/Solana sections in the full upstream file.

## 1. Secrets, Data Exposure & Dependencies
- **Zero hardcoded secrets:** Read API keys, JWT signing secrets, and DB passwords from environment/vault; fail startup if required secrets are missing.
- **Minimize sensitive exposure:** Never log tokens/passwords/PII; return explicit response DTOs (never leak entity fields, stack traces, or internal IDs in error payloads).
- **Dependencies:** Keep lockfiles committed and run \`npm audit\` / OWASP dependency-check on lockfiles before release.

## 2. Input Validation, SQLi & XSS/CSRF
- **Boundary validation:** Validate types, lengths, ranges, enum allowlists, and file upload MIME/size/path traversal at every controller/API edge.
- **SQL Injection:** Use parameterized queries / named bindings exclusively; resolve dynamic \`ORDER BY\` / filter columns via hardcoded allowlists only.
- **XSS & CSRF:** Never inject raw HTML (\`dangerouslySetInnerHTML\` / \`bypassSecurityTrustHtml\`) without strict sanitization; enforce \`httpOnly\`, \`Secure\`, \`SameSite\` cookies + CSRF tokens for cookie-based auth and strict CORS origins.

## 3. Authentication, Authorization & Rate Limiting
- **Object-level AuthZ (IDOR/BOLA):** Verify resource ownership/tenant/role on **every** endpoint (\`@PreAuthorize\` + service-layer ownership check), not just UI hiding.
- **Rate limiting & brute force:** Rate-limit login, password reset, OTP, upload, and expensive search endpoints; use constant-time comparisons for tokens/signatures.

## Selective Deep Reference (\`references/upstream-full.md\` — ~20 KB, DO NOT bulk-read)
Open only the Web/API checklist sections you need (grep \`^### \` or read a narrow line range):
- **Checklists 1–8 & 10 (Secrets, Validation, SQLi, Auth, XSS, CSRF, Rate Limit, Deps):** \`### 1. Secrets\` .. \`### 8. Sensitive\` & \`### 10. Dependency\`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'java-springboot': `---
name: java-springboot
profile: stack-specific
stack: java
description: Spring Boot 3/4 application patterns: constructor DI, record DTOs, @Valid & ProblemDetail, RestClient, Boot 3 vs 4 Jackson, Virtual Threads, Outbox, proxies, and slice-test isolation.
references:
  - references/upstream-full.md
---

# Spring Boot 3/4 Application Development (Core Checklist)

## 1. Structure, Validation & REST Boundaries
- **Package by feature & Constructor DI:** Controllers return \`record\` DTOs/responses, never JPA entities; services own \`@Transactional\` boundaries.
- **Validation & RFC 7807 Errors:** Apply Jakarta Bean Validation (\`@Valid\`, \`@NotBlank\`, \`@Size\`) on request records and centralize error mapping in one \`@RestControllerAdvice\` returning \`ProblemDetail\`. JSpecify annotations document nullability only and do not validate.
- **Spring Boot 3 vs 4 / HTTP Clients:** Use \`RestClient\` or declarative \`@HttpExchange\` HTTP interfaces; note Boot 4 uses Jackson 3 (\`tools.jackson.databind.*\`, \`JsonMapper\`) while Boot 3 uses Jackson 2 (\`com.fasterxml.jackson.databind.*\`, \`ObjectMapper\`). Keep secrets externalized via \`@ConfigurationProperties\` and environment placeholders.

## 2. Virtual Threads, Messaging, Outbox & Proxies
- **Java 21–23 Virtual Threads:** With \`spring.threads.virtual.enabled=true\`, avoid blocking I/O inside \`synchronized\` (pins carrier threads; prefer \`ReentrantLock\` per JEP 491).
- **Messaging & Transactional Outbox:** Persist outbox events in the same database transaction as domain changes and relay asynchronously to Kafka/AMQP; pair \`@Cacheable\`, \`@Scheduled\`, and \`@Async\` with idempotent handlers.
- **Spring AOP Proxy Traps:** \`@Transactional\`, \`@Cacheable\`, and \`@Async\` work via proxies — they do nothing on self-invocation or \`private\`/\`final\` methods; always call through an injected bean.
- **Slice-Test Gotcha:** Place \`@EnableJpaAuditing\`, \`@EnableCaching\`, \`@EnableAsync\`, and \`@EnableScheduling\` on dedicated \`@Configuration\` classes rather than \`@SpringBootApplication\`, or slices like \`@DataJpaTest\` fail; \`@Import\` them explicitly when needed.

## Selective Deep Reference (\`references/upstream-full.md\` — DO NOT bulk-read)
Open only the topic section you need (grep \`^# \` or \`^## \`):
- **Data access, JPA/JDBC, Flyway/Liquibase & N+1:** \`data\` section
- **Controllers, \`ProblemDetail\`, \`RestClient\` & OpenAPI:** \`rest-api\` section
- **Kafka/AMQP, Caffeine cache, Virtual Threads & Outbox:** \`messaging-caching\` section
- **\`@ConfigurationProperties\`, profiles, secrets & Testcontainers:** \`configuration\` section
- **AOT, AppCDS & GraalVM startup tuning:** \`aot-and-startup\` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'java-hibernate-jpa': `---
name: java-hibernate-jpa
profile: stack-specific
stack: java
description: Hibernate 6/7 & Jakarta Persistence rules: N+1 prevention, explicit LAZY, SEQUENCE/UUID batching, safe equals/hashCode, cascades, stable pagination, locking, and schema validation.
references:
  - references/upstream-full.md
---

# Hibernate ORM & Jakarta Persistence (Core Checklist)

## 1. Stack Detection & Fetching Discipline
- **Detect Version First:** Inspect \`pom.xml\`/\`build.gradle\` for \`hibernate-core\` (Hibernate 6/7 uses \`jakarta.persistence\`) and enable SQL logging/statistics in tests to measure statement counts before optimizing.
- **Explicit \`LAZY\` & N+1 Prevention:** \`@ManyToOne\` and \`@OneToOne\` default to \`EAGER\` — explicitly declare \`fetch = FetchType.LAZY\`. Choose fetching per query (\`JOIN FETCH\` or \`@EntityGraph\`), never global \`EAGER\`.
- **Disable OSIV & Never Leak Entities:** Set \`spring.jpa.open-in-view=false\`; return DTOs/records or projections from read endpoints rather than detached entities or lazy proxies.

## 2. Identifiers, Batching & Entity Safety
- **IDs & JDBC Batching:** Use \`SEQUENCE\` (pooled optimizer with \`allocationSize\` matching DB increment) or time-ordered UUIDs; avoid \`IDENTITY\` when insert batching matters. Flush and clear persistence context periodically in bulk loops.
- **Entity Design & Equality:** Avoid Lombok \`@Data\`, \`@EqualsAndHashCode\`, and \`@ToString\` over associations; implement \`equals\`/\`hashCode\` consistently across transient and persistent states.
- **Cascades & Collections:** Never put \`CascadeType.REMOVE\`/\`ALL\` on \`@ManyToOne\` or \`@ManyToMany\`; reserve \`orphanRemoval\` for true parent-owned children; use \`Set\` for \`@ManyToMany\`.

## 3. Pagination, Transactions & Schema Validation
- **Safe Pagination:** Always specify a deterministic \`ORDER BY\` with a unique ID tiebreaker; never combine \`setMaxResults\`/pagination with collection \`JOIN FETCH\` (triggers \`HHH90003004\` in-memory paging).
- **Transactions & Schema Validation:** Keep transactions short at the service boundary (no remote HTTP/RPC inside); enforce \`hibernate.hbm2ddl.auto=validate\` (or \`none\`) alongside Flyway/Liquibase migrations in production.

## Selective Deep Reference (\`references/upstream-full.md\` — DO NOT bulk-read)
Open only the section matching your symptom (grep \`^# \` or \`^## \`):
- **N+1 fixes, OSIV & DTO projections:** \`fetching-and-n-plus-one\` section
- **ID strategies, \`equals\`/\`hashCode\`, Lombok & converters:** \`identifiers-and-entity-design\` section
- **Bidirectional helpers, cascades & collections:** \`associations-and-cascade\` section
- **Offset/keyset pagination, JDBC batching & \`StatelessSession\`:** \`queries-pagination-batching\` section
- **Optimistic/pessimistic locking & L2 cache:** \`locking-transactions-caching\` section
- **Hibernate 5/6/7 differences & SQL statistics:** \`tooling-and-versions\` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'oracle-jpa-liquibase': `---
name: oracle-jpa-liquibase
profile: stack-specific
stack: oracle
description: Official Oracle Database rules for Spring Data JPA + ojdbc11, HikariCP, Hibernate OracleDialect, Liquibase schema migrations, and Oracle SQL injection avoidance.
references:
  - references/upstream-full.md
---

# Oracle Database: Spring Data JPA, Liquibase & SQL Security (Core Checklist)

## 1. Spring Data JPA & Hibernate on Oracle
- **Driver & Dialect:** Use \`com.oracle.database.jdbc:ojdbc11\` (\`oracle.jdbc.OracleDriver\`) and \`org.hibernate.dialect.OracleDialect\`. Size HikariCP pool bounds and timeouts explicitly for Oracle sessions.
- **Hibernate Oracle Settings:** Set \`spring.jpa.open-in-view=false\` and \`spring.jpa.hibernate.ddl-auto=validate\` when Liquibase manages DDL. Prefer Oracle \`SEQUENCE\` generators (with matching \`allocationSize\`) and enable \`hibernate.jdbc.batch_size\`, \`order_inserts=true\`, and \`order_updates=true\` for bulk writes.
- **Oracle Data Types & Calls:** Handle Oracle \`VARCHAR2\`, \`NUMBER\`, \`CLOB\`/\`BLOB\`, JSON, and stored procedures using dialect-aware mappings cleanly within transactional boundaries.

## 2. Liquibase Schema Migrations for Oracle
- **Versioned Changesets Only:** Manage all DDL via immutable Liquibase changesets tracked in \`DATABASECHANGELOG\` and locked with \`DATABASECHANGELOGLOCK\` — never run ad-hoc DDL against production.
- **Oracle DDL & PL/SQL Packaging:** Explicitly manage Oracle sequences, triggers, constraints, character semantics, and PL/SQL blocks with clean changeset preconditions and rollback paths in CI/CD pipelines.

## 3. Oracle SQL Injection Avoidance
- **Bind Variables Everywhere:** Always bind values with named parameters (\`:param\`) or JDBC \`?\` placeholders in JPQL, native SQL, and PL/SQL \`EXECUTE IMMEDIATE ... USING\`; never concatenate untrusted input.
- **Dynamic Structure Allowlists:** Whenever table names, column names, or \`ORDER BY\` directions are dynamic, enforce strict Java allowlist maps or \`DBMS_ASSERT\` validation in PL/SQL.

## Selective Deep Reference (\`references/upstream-full.md\` — DO NOT bulk-read)
Open only the Oracle guide you need (grep \`^# \` or \`^## \`):
- **\`Spring Data JPA + Oracle Database\`:** \`ojdbc11\`, HikariCP, sequences, LOBs, JSON & stored procedures
- **\`Schema Migrations for Oracle DB\`:** Liquibase changelog structure, Oracle DDL, sequences, triggers & CI/CD
- **\`SQL Injection Avoidance\`:** Bind parameters, PL/SQL \`USING\`, and \`DBMS_ASSERT\` allowlists
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,
}

const CURATED_SKILLS = [
  // === 1. Core Baseline (Always-On Default) ===
  {
    id: 'static-karpathy-guidelines',
    slug: 'karpathy-guidelines',
    name: 'Karpathy Rules',
    category: 'Core Baseline',
    profile: 'core',
    triggers: ['surgical', 'refactor', 'simplicity'],
    conflictsWith: [],
    summary: 'Default surgical diffs & verifiable goals',
    repoUrl: 'https://github.com/multica-ai/andrej-karpathy-skills',
    skillMdUrl:
      'https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/skills/karpathy-guidelines/SKILL.md',
    trigger: 'Mặc định mọi tác vụ code: nghĩ trước khi làm, giữ diff tối giản (surgical), tự kiểm chứng.',
    description:
      'Default behavioral guardrails derived from Andrej Karpathy observations on LLM coding pitfalls: think first, stay surgical, verify.',
    tags: ['karpathy', 'surgical', 'default'],
  },
  {
    id: 'static-caveman',
    slug: 'caveman',
    name: 'Caveman Mode',
    category: 'Core Baseline',
    profile: 'core',
    triggers: ['caveman', 'terse', 'token-saving'],
    conflictsWith: [],
    summary: 'Default terse prose saving ~75% tokens',
    repoUrl: 'https://github.com/JuliusBrussee/caveman',
    skillMdUrl: 'https://raw.githubusercontent.com/JuliusBrussee/caveman/main/skills/caveman/SKILL.md',
    trigger:
      'Mặc định đi kèm Karpathy: phản hồi chat cô đọng tiết kiệm token, giữ nguyên văn code, path, docs và log.',
    description:
      'Default ultra-terse communication mode cutting filler tokens while keeping code, paths, docs, and commands verbatim.',
    tags: ['caveman', 'tokens', 'default'],
  },
  {
    id: 'static-deslop-please',
    slug: 'deslop-please',
    name: 'Deslop Rules',
    category: 'Core Baseline',
    profile: 'core',
    triggers: ['deslop', 'module-cycle', 'field-leak', 'shallow-module'],
    conflictsWith: [],
    summary: 'Deep modules, narrow interfaces & structural lint (deslop-please)',
    repoUrl: 'https://github.com/deterministic-machines/deslop-please',
    skillMdUrl:
      'https://raw.githubusercontent.com/deterministic-machines/deslop-please/main/README.md',
    trigger:
      'Tự động kích hoạt khi lập plan (writing-plans / docs/plans/) và khi kiểm tra/refactor cấu trúc code sạch slop (module-cycle, tangle, field-leak, shallow-module, time-in-test).',
    description:
      'Opinionated structural code discipline based on A Philosophy of Software Design (deep modules, narrow interfaces) and the deslop-please linter.',
    tags: ['deslop', 'architecture', 'clean-code', 'lint', 'default'],
  },
  {
    id: 'static-spec-kit',
    slug: 'spec-kit',
    name: 'Spec Kit (SDD)',
    category: 'Core Baseline',
    profile: 'core',
    triggers: ['spec-kit', 'sdd', 'spec-driven', 'constitution'],
    conflictsWith: [],
    summary: 'GitHub Spec-Driven Development: constitution, spec, plan, tasks & converge',
    repoUrl: 'https://github.com/github/spec-kit',
    skillMdUrl: 'https://raw.githubusercontent.com/github/spec-kit/main/spec-driven.md',
    trigger:
      'Dự án lớn hoặc feature phức tạp cần phát triển theo đặc tả (SDD): viết constitution -> spec -> plan -> tasks -> implement/converge.',
    description:
      'GitHub Spec Kit methodology for Specification-Driven Development (SDD): constitutional principles, structured specs, technical plans, executable tasks, and convergence.',
    tags: ['spec-kit', 'sdd', 'specification', 'architecture', 'github'],
  },

  {
    id: 'static-obsidian-markdown',
    slug: 'obsidian-markdown',
    name: 'Obsidian MD',
    category: 'Core Baseline',
    profile: 'core',
    triggers: ['obsidian-md', 'wiki', 'wikilinks', 'callouts'],
    conflictsWith: [],
    summary: 'Obsidian MD, wiki map, rules & custom skill index',
    repoUrl: 'https://github.com/obsidianmd/obsidian-skills/tree/main/plugins/obsidian/skills/obsidian-markdown',
    skillMdUrl:
      'https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/SKILL.md',
    inlineRefs: [
      {
        link: 'references/PROPERTIES.md',
        anchor: '#properties-frontmatter-reference',
        url: 'https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/references/PROPERTIES.md',
      },
      {
        link: 'references/EMBEDS.md',
        anchor: '#embeds-reference',
        url: 'https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/references/EMBEDS.md',
      },
      {
        link: 'references/CALLOUTS.md',
        anchor: '#callouts-reference',
        url: 'https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/references/CALLOUTS.md',
      },
    ],
    trigger:
      'Đánh chỉ mục convention, rule dự án, custom skills và tài liệu docs/ bằng Obsidian Markdown (wikilinks, callouts, frontmatter).',
    description:
      'Obsidian Flavored Markdown authoring for wikilinks, callouts, frontmatter properties, convention indexes, and custom skill maps.',
    tags: ['obsidian', 'markdown', 'wiki', 'conventions'],
  },

  // === 3. Superpowers Workflow (On-Demand Deep Engineering) ===
  {
    id: 'static-brainstorming',
    slug: 'brainstorming',
    name: 'Brainstorming',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['ideation', 'spec', 'design-doc'],
    conflictsWith: [],
    summary: 'Clarify spec & design before coding',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/brainstorming',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md',
    scriptsBaseUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/scripts',
    scriptFiles: ['frame-template.html', 'helper.js', 'server.cjs', 'start-server.sh', 'stop-server.sh'],
    trigger: 'Ý tưởng/yêu cầu còn mơ hồ: làm rõ spec, kiến trúc và trade-off trước khi code.',
    description: 'Turns rough ideas into clear designs and specs through structured questions and trade-off exploration.',
    tags: ['superpowers', 'design', 'spec'],
  },
  {
    id: 'static-writing-plans',
    slug: 'writing-plans',
    name: 'Writing Plans',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['plan', 'tasks', 'roadmap'],
    conflictsWith: [],
    summary: 'Break design into verifiable tasks',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/writing-plans',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/writing-plans/SKILL.md',
    trigger: 'Đã chốt thiết kế: tách thành plan từng bước nhỏ trong docs/plans/ kèm lệnh verify.',
    description: 'Breaks approved designs into bite-sized, verifiable implementation tasks with exact file paths and checks.',
    tags: ['superpowers', 'planning', 'tasks'],
  },
  {
    id: 'static-subagent-driven-development',
    slug: 'subagent-driven-development',
    name: 'Subagent Dev',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['subagents', 'parallel', 'multi-task'],
    conflictsWith: ['executing-plans'],
    summary: 'Parallel task subagents with review gates',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/subagent-driven-development',
    skillMdUrl:
      'https://raw.githubusercontent.com/obra/superpowers/main/skills/subagent-driven-development/SKILL.md',
    scriptsBaseUrl:
      'https://raw.githubusercontent.com/obra/superpowers/main/skills/subagent-driven-development/scripts',
    scriptFiles: ['review-package', 'sdd-repo', 'sdd-workspace', 'task-brief'],
    trigger: 'Thực thi plan nhiều task độc lập song song bằng subagent có vòng review.',
    description: 'Executes independent plan tasks via specialized subagents with spec and quality review gates.',
    tags: ['superpowers', 'subagents', 'execution'],
  },
  {
    id: 'static-executing-plans',
    slug: 'executing-plans',
    name: 'Execute Plans',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['exec-plan', 'inline', 'milestones'],
    conflictsWith: ['subagent-driven-development'],
    summary: 'Run plan tasks inline with verify gate',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/executing-plans',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/executing-plans/SKILL.md',
    scriptsBaseUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/executing-plans/scripts',
    scriptFiles: ['task-start', 'task-done'],
    trigger: 'Thực thi plan tuần tự trong 1 phiên với checkpoint kiểm chứng từng bước.',
    description: 'Executes written plans inline task-by-task with structured verification checkpoints.',
    tags: ['superpowers', 'execution', 'plans'],
  },
  {
    id: 'static-using-git-worktrees',
    slug: 'using-git-worktrees',
    name: 'Git Worktrees',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['worktree', 'git-worktree'],
    conflictsWith: [],
    summary: 'Isolate work in git worktrees',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/using-git-worktrees',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/using-git-worktrees/SKILL.md',
    trigger: 'Cô lập feature lớn hoặc chạy song song nhiều nhánh sạch bằng git worktree.',
    description: 'Creates and manages isolated git worktrees with clean baseline verification.',
    tags: ['superpowers', 'git', 'worktree'],
  },
  {
    id: 'static-finishing-a-development-branch',
    slug: 'finishing-a-development-branch',
    name: 'Finish Branch',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['merge', 'pr-ready', 'finish-branch'],
    conflictsWith: [],
    summary: 'Guide merge/PR/cleanup after task done',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/finishing-a-development-branch',
    skillMdUrl:
      'https://raw.githubusercontent.com/obra/superpowers/main/skills/finishing-a-development-branch/SKILL.md',
    trigger: 'Hoàn tất nhánh phát triển: verify test, chọn merge/PR và dọn dẹp worktree.',
    description: 'Structured branch completion workflow guiding merge, PR, or worktree cleanup options.',
    tags: ['superpowers', 'git', 'branch'],
  },
  {
    id: 'static-superpowers-tdd',
    slug: 'superpowers-tdd',
    name: 'Strict TDD',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['tdd', 'unit-test', 'red-green'],
    conflictsWith: [],
    summary: 'Strict failing-test-first TDD',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/test-driven-development',
    skillMdUrl:
      'https://raw.githubusercontent.com/obra/superpowers/main/skills/test-driven-development/SKILL.md',
    trigger: 'TDD kỷ luật cao (Superpowers): bắt buộc có failing test trước mọi dòng code production.',
    description: 'Strict Red-Green-Refactor TDD discipline from obra/superpowers guarding against testing anti-patterns.',
    tags: ['superpowers', 'tdd', 'testing'],
  },
  {
    id: 'static-systematic-debugging',
    slug: 'systematic-debugging',
    name: 'Sys Debugging',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['bug', 'debug', 'root-cause'],
    conflictsWith: [],
    summary: '4-phase root-cause debugging',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/systematic-debugging',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/systematic-debugging/SKILL.md',
    trigger: 'Debug chuyên sâu 4 pha: tái lập ổn định, cô lập biến, kiểm chứng giả thuyết trước khi sửa.',
    description:
      'Deep 4-phase root-cause investigation workflow from obra/superpowers: reproduce reliably, isolate variables, form hypotheses, verify fixes.',
    tags: ['superpowers', 'debugging', 'root-cause'],
  },
  {
    id: 'static-verification-before-completion',
    slug: 'verification-before-completion',
    name: 'Verify Done',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['verify', 'build-check', 'done-gate'],
    conflictsWith: [],
    summary: 'Run build & tests before done',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/verification-before-completion',
    skillMdUrl:
      'https://raw.githubusercontent.com/obra/superpowers/main/skills/verification-before-completion/SKILL.md',
    trigger: 'Trước khi báo hoàn thành/commit/PR: buộc chạy lệnh build/test thật và kiểm chứng output.',
    description: 'Enforces running real build, lint, and test commands and reading actual output before claiming success.',
    tags: ['superpowers', 'verification', 'quality'],
  },
  {
    id: 'static-requesting-code-review',
    slug: 'requesting-code-review',
    name: 'Code Review',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['code-review', 'diff', 'pre-merge'],
    conflictsWith: [],
    summary: 'Review diff vs spec & trust boundaries',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/requesting-code-review',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/requesting-code-review/SKILL.md',
    trigger: 'Review diff trước khi merge: đối chiếu spec, edge case, trust boundary và chất lượng code.',
    description: 'Reviews diffs against requirements, security boundaries, and maintainability before merging.',
    tags: ['superpowers', 'review', 'diff'],
  },
  {
    id: 'static-receiving-code-review',
    slug: 'receiving-code-review',
    name: 'Handle Review',
    category: 'Superpowers Workflow',
    profile: 'core',
    triggers: ['pr-feedback', 'review-fix', 'review-reply'],
    conflictsWith: [],
    summary: 'Verify PR comments before patching',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/receiving-code-review',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/receiving-code-review/SKILL.md',
    trigger: 'Nhận feedback review PR: kiểm chứng kỹ thuật trước khi sửa, tránh mù quáng nghe theo.',
    description: 'Technical rigor protocol for evaluating and applying incoming code review feedback.',
    tags: ['superpowers', 'code-review', 'pr'],
  },

  // === 4. Frontend (Angular & React) ===
  {
    id: 'static-angular-developer',
    slug: 'angular-developer',
    name: 'Angular Signals',
    category: 'Frontend (Angular & React)',
    profile: 'stack-specific',
    stack: 'angular',
    triggers: ['angular', 'signals', 'ng-standalone', 'rxjs'],
    conflictsWith: ['vercel-react-best-practices', 'vercel-composition-patterns', 'react-testing'],
    summary: 'Official Google Angular Signals, Standalone & OnPush',
    repoUrl: 'https://github.com/angular/skills/tree/main/angular-developer',
    skillMdUrl: 'https://raw.githubusercontent.com/angular/skills/main/angular-developer/SKILL.md',
    trigger:
      'Xây dựng/tối ưu Angular hiện đại (v17–v21+): Standalone, OnPush, Signals, inject(), @if/@for, Typed Forms & Lazy Routing.',
    description:
      'Official Google Angular developer guidelines covering Signals, Standalone Components, OnPush, inject(), built-in control flow, forms, and routing.',
    tags: ['angular', 'signals', 'google', 'frontend'],
  },
  {
    id: 'static-vercel-react-best-practices',
    slug: 'vercel-react-best-practices',
    name: 'React Perf',
    category: 'Frontend (Angular & React)',
    profile: 'stack-specific',
    stack: 'react',
    triggers: ['react', 'nextjs', 'bundle'],
    conflictsWith: ['angular-developer'],
    summary: 'Fix React waterfalls & re-renders',
    repoUrl: 'https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices',
    skillMdUrl:
      'https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/react-best-practices/SKILL.md',
    trigger: 'Tối ưu React/Next.js: loại bỏ waterfall, giảm bundle size, tối ưu re-render & RSC.',
    description:
      'Vercel Engineering React & Next.js performance playbook: eliminating waterfalls, bundle splitting, and re-render hygiene.',
    tags: ['react', 'nextjs', 'vercel', 'performance'],
  },
  {
    id: 'static-vercel-composition-patterns',
    slug: 'vercel-composition-patterns',
    name: 'React Patterns',
    category: 'Frontend (Angular & React)',
    profile: 'stack-specific',
    stack: 'react',
    triggers: ['compound', 'react-props', 'components'],
    conflictsWith: ['angular-developer'],
    summary: 'Compound React component patterns',
    repoUrl: 'https://github.com/vercel-labs/agent-skills/tree/main/skills/composition-patterns',
    skillMdUrl:
      'https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/composition-patterns/SKILL.md',
    trigger: 'Thiết kế React component tái sử dụng: compound components, tránh phình to boolean props.',
    description:
      'Scalable React component composition patterns using compound components, context state, and explicit variants.',
    tags: ['react', 'components', 'vercel'],
  },
  {
    id: 'static-react-testing',
    slug: 'react-testing',
    name: 'React Testing',
    category: 'Frontend (Angular & React)',
    profile: 'stack-specific',
    stack: 'react',
    triggers: ['rtl', 'msw', 'react-test', 'vitest-ui'],
    conflictsWith: ['angular-developer'],
    summary: 'React Testing Library, Vitest/Jest, MSW & axe a11y',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/react-testing',
    skillMdUrl: 'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/react-testing/SKILL.md',
    trigger: 'Viết/sửa test React component & hook bằng React Testing Library, Vitest/Jest, MSW và axe.',
    description:
      'React component and hook testing patterns with React Testing Library, Vitest/Jest, MSW network mocking, and axe accessibility checks.',
    tags: ['react', 'testing', 'rtl', 'msw', 'ecc'],
  },
  {
    id: 'static-typescript-patterns',
    slug: 'typescript-patterns',
    name: 'TypeScript Patterns',
    category: 'Frontend (Angular & React)',
    profile: 'stack-specific',
    stack: 'typescript',
    triggers: ['typescript', 'type-safety', 'narrowing', 'generics'],
    conflictsWith: [],
    summary: 'Strict TypeScript types, narrowing, async & module boundaries',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/typescript-patterns',
    skillMdUrl:
      'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/typescript-patterns/SKILL.md',
    trigger: 'Code hoặc review TypeScript chuẩn strict cho cả Angular và React: narrowing, union, async & boundary.',
    description:
      'Strict TypeScript patterns covering type design, runtime narrowing, discriminated unions, error handling, async concurrency, and module boundaries.',
    tags: ['typescript', 'angular', 'react', 'ecc'],
  },

  // === 5. Backend Java (Spring Boot) ===
  {
    id: 'static-springboot-patterns',
    slug: 'springboot-patterns',
    name: 'Spring Boot Patterns',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['spring-rest', 'spring-cache', 'spring-service', 'spring-async'],
    conflictsWith: [],
    summary: 'Spring Boot REST, layered services, caching & async patterns',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/springboot-patterns',
    skillMdUrl:
      'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/springboot-patterns/SKILL.md',
    trigger: 'Xây dựng/review backend Spring Boot: REST controller, layered service, caching, async và logging.',
    description:
      'Spring Boot architecture patterns for REST API layers, services, data access, caching, async processing, and structured logging.',
    tags: ['java', 'spring-boot', 'backend', 'ecc'],
  },
  {
    id: 'static-springboot-security',
    slug: 'springboot-security',
    name: 'Spring Security',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['spring-security', 'preauthorize', 'jwt-filter', 'spring-cors'],
    conflictsWith: [],
    summary: 'Spring Security 6 authn/authz, CSRF, CORS, secrets & rate limit',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/springboot-security',
    skillMdUrl:
      'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/springboot-security/SKILL.md',
    trigger: 'Cấu hình/review Spring Security: JWT/OAuth2, @PreAuthorize, CORS/CSRF, rate limit & secrets.',
    description:
      'Spring Security best practices for authentication, @PreAuthorize authorization, Bean Validation, CSRF/CORS, headers, and rate limiting.',
    tags: ['java', 'spring-boot', 'security', 'ecc'],
  },
  {
    id: 'static-springboot-tdd',
    slug: 'springboot-tdd',
    name: 'Spring Boot TDD',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['junit5', 'mockito', 'mockmvc', 'testcontainers'],
    conflictsWith: [],
    summary: 'Spring Boot TDD with JUnit 5, Mockito, MockMvc & Testcontainers',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/springboot-tdd',
    skillMdUrl: 'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/springboot-tdd/SKILL.md',
    trigger: 'Viết unit & integration test Spring Boot với JUnit 5, Mockito, MockMvc, Testcontainers và JaCoCo.',
    description:
      'Test-driven development workflow for Spring Boot services using JUnit 5, Mockito, MockMvc, Testcontainers, and JaCoCo.',
    tags: ['java', 'spring-boot', 'tdd', 'testing', 'ecc'],
  },
  {
    id: 'static-springboot-verification',
    slug: 'springboot-verification',
    name: 'Spring Verify',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['mvn-verify', 'jacoco', 'spotbugs', 'spring-ci'],
    conflictsWith: [],
    summary: 'Maven/Gradle build, SpotBugs/PMD, JaCoCo & OWASP dep verify',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/springboot-verification',
    skillMdUrl:
      'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/springboot-verification/SKILL.md',
    trigger: 'Chạy vòng kiểm chứng Spring Boot trước PR/deploy: Maven/Gradle, SpotBugs/PMD, JaCoCo & OWASP.',
    description:
      'Full Spring Boot verification loop covering Maven/Gradle build, SpotBugs/PMD/Checkstyle, JaCoCo coverage, and OWASP dependency checks.',
    tags: ['java', 'spring-boot', 'verification', 'maven', 'ecc'],
  },
  {
    id: 'static-java-springboot',
    slug: 'java-springboot',
    name: 'Spring Boot 3/4',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['spring-boot', 'virtual-threads', 'outbox', 'problemdetail'],
    conflictsWith: [],
    summary: 'Spring Boot 3/4 DTO validation, Virtual Threads, Outbox & RestClient',
    repoUrl: 'https://github.com/github/awesome-copilot/tree/main/skills/java-springboot',
    skillMdUrl:
      'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-springboot/SKILL.md',
    inlineRefs: [
      {
        link: 'references/data.md',
        anchor: '#spring-data-and-persistence',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-springboot/references/data.md',
      },
      {
        link: 'references/rest-api.md',
        anchor: '#rest-api-and-validation',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-springboot/references/rest-api.md',
      },
      {
        link: 'references/messaging-caching.md',
        anchor: '#messaging-caching-and-virtual-threads',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-springboot/references/messaging-caching.md',
      },
      {
        link: 'references/configuration.md',
        anchor: '#configuration-profiles-and-secrets',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-springboot/references/configuration.md',
      },
      {
        link: 'references/aot-and-startup.md',
        anchor: '#aot-and-startup-tuning',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-springboot/references/aot-and-startup.md',
      },
    ],
    trigger:
      'Viết/review Spring Boot 3/4 (Java 21): Constructor DI, record @Valid, ProblemDetail, Virtual Threads & Outbox.',
    description:
      'Upstream GitHub Awesome Copilot skill for Spring Boot 3/4 covering controllers, Bean Validation, ProblemDetail, Virtual Threads, Outbox, caching, and slice tests.',
    tags: ['java', 'spring-boot', 'virtual-threads', 'outbox', 'awesome-copilot'],
  },
  {
    id: 'static-java-hibernate-jpa',
    slug: 'java-hibernate-jpa',
    name: 'Hibernate & JPA',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['hibernate', 'jpa', 'n-plus-one', 'entity-graph'],
    conflictsWith: [],
    summary: 'Hibernate 6/7 JPA N+1 fixes, LAZY, batching, locking & ddl validate',
    repoUrl: 'https://github.com/github/awesome-copilot/tree/main/skills/java-hibernate-jpa',
    skillMdUrl:
      'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/SKILL.md',
    inlineRefs: [
      {
        link: 'references/fetching-and-n-plus-one.md',
        anchor: '#fetching-and-n-plus-one',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/references/fetching-and-n-plus-one.md',
      },
      {
        link: 'references/identifiers-and-entity-design.md',
        anchor: '#identifiers-and-entity-design',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/references/identifiers-and-entity-design.md',
      },
      {
        link: 'references/associations-and-cascade.md',
        anchor: '#associations-and-cascade',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/references/associations-and-cascade.md',
      },
      {
        link: 'references/queries-pagination-batching.md',
        anchor: '#queries-pagination-batching',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/references/queries-pagination-batching.md',
      },
      {
        link: 'references/locking-transactions-caching.md',
        anchor: '#locking-transactions-caching',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/references/locking-transactions-caching.md',
      },
      {
        link: 'references/tooling-and-versions.md',
        anchor: '#tooling-and-versions',
        url: 'https://raw.githubusercontent.com/github/awesome-copilot/main/skills/java-hibernate-jpa/references/tooling-and-versions.md',
      },
    ],
    trigger:
      'Chẩn đoán và viết JPA/Hibernate 6/7: chống N+1, LAZY, SEQUENCE batching, equals/hashCode, lock & phân trang.',
    description:
      'Upstream GitHub Awesome Copilot skill for Hibernate ORM & Jakarta Persistence covering N+1 queries, LAZY fetching, ID batching, cascades, locking, and ddl-auto=validate.',
    tags: ['java', 'hibernate', 'jpa', 'persistence', 'awesome-copilot'],
  },
  {
    id: 'static-oracle-jpa-liquibase',
    slug: 'oracle-jpa-liquibase',
    name: 'Oracle JPA & Liquibase',
    category: 'Backend Java (Spring Boot)',
    profile: 'stack-specific',
    stack: 'oracle',
    triggers: ['oracle', 'liquibase', 'ojdbc', 'oracle-ddl'],
    conflictsWith: [],
    summary: 'Official Oracle Spring Data JPA, Liquibase DDL & SQLi avoidance',
    repoUrl: 'https://github.com/oracle/skills/tree/main/db',
    skillMdUrl:
      'https://raw.githubusercontent.com/oracle/skills/main/db/frameworks/spring-data-jpa-oracle.md',
    inlineRefs: [
      {
        link: 'db/devops/schema-migrations.md',
        anchor: '#schema-migrations-for-oracle-db',
        url: 'https://raw.githubusercontent.com/oracle/skills/main/db/devops/schema-migrations.md',
      },
      {
        link: 'db/sql-dev/sql-injection-avoidance.md',
        anchor: '#sql-injection-avoidance',
        url: 'https://raw.githubusercontent.com/oracle/skills/main/db/sql-dev/sql-injection-avoidance.md',
      },
    ],
    trigger:
      'Làm việc với Oracle DB, Spring Data JPA + ojdbc11, HikariCP, Liquibase schema migration & SQL an toàn.',
    description:
      'Official Oracle skills bundling Spring Data JPA + Oracle integration, Liquibase schema migrations for Oracle DB, and Oracle SQL injection avoidance.',
    tags: ['oracle', 'jpa', 'liquibase', 'ojdbc', 'sql'],
  },

  // === 6. Architecture & Security ===
  {
    id: 'static-api-design',
    slug: 'api-design',
    name: 'REST API Design',
    category: 'Architecture & Security',
    profile: 'stack-specific',
    stack: 'architecture',
    triggers: ['rest-api', 'pagination', 'api-versioning', 'http-status'],
    conflictsWith: [],
    summary: 'REST resource naming, status codes, pagination & error contracts',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/api-design',
    skillMdUrl: 'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/api-design/SKILL.md',
    trigger: 'Thiết kế hoặc review REST API: naming, HTTP status codes, pagination, filtering & error format.',
    description:
      'Production REST API design patterns for resource naming, HTTP status codes, cursor/offset pagination, filtering, versioning, and rate limits.',
    tags: ['architecture', 'api', 'rest', 'ecc'],
  },
  {
    id: 'static-hexagonal-architecture',
    slug: 'hexagonal-architecture',
    name: 'Hexagonal Arch',
    category: 'Architecture & Security',
    profile: 'stack-specific',
    stack: 'architecture',
    triggers: ['hexagonal', 'ports-adapters', 'clean-domain', 'di-inversion'],
    conflictsWith: [],
    summary: 'Ports & Adapters boundaries for Java & TypeScript services',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/hexagonal-architecture',
    skillMdUrl:
      'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/hexagonal-architecture/SKILL.md',
    trigger: 'Thiết kế/refactor Ports & Adapters tách domain khỏi framework & I/O trong Java và TypeScript.',
    description:
      'Ports & Adapters (Hexagonal Architecture) patterns for clean domain boundaries, dependency inversion, and testable use cases.',
    tags: ['architecture', 'hexagonal', 'java', 'typescript', 'ecc'],
  },
  {
    id: 'static-contract-first',
    slug: 'contract-first',
    name: 'Contract-First',
    category: 'Architecture & Security',
    profile: 'stack-specific',
    stack: 'architecture',
    triggers: ['openapi', 'json-schema', 'api-contract', 'asyncapi'],
    conflictsWith: [],
    summary: 'OpenAPI/JSON Schema single contract across BE & FE teams',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/contract-first',
    skillMdUrl: 'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/contract-first/SKILL.md',
    trigger: 'Đồng bộ hợp đồng API giữa Backend Java và Frontend Angular/React qua OpenAPI / JSON Schema.',
    description:
      'Contract-first API coordination across backend and frontend using authoritative OpenAPI/JSON Schema contracts and generated types.',
    tags: ['architecture', 'openapi', 'contract', 'ecc'],
  },
  {
    id: 'static-security-review',
    slug: 'security-review',
    name: 'AppSec Review',
    category: 'Architecture & Security',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['owasp', 'appsec', 'xss-csrf', 'sqli-idor'],
    conflictsWith: [],
    summary: 'Web/API AppSec checklist: auth, input, SQLi, XSS, CSRF & secrets',
    repoUrl: 'https://github.com/affaan-m/ECC/tree/main/skills/security-review',
    skillMdUrl: 'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/security-review/SKILL.md',
    trigger: 'Checklist bảo mật Web/API (Auth, IDOR, Input Validation, SQLi, XSS, CSRF, Rate Limit, Secrets).',
    description:
      'Web and API AppSec security review checklist covering secrets, input validation, SQL injection, authentication/authorization, XSS, and CSRF.',
    tags: ['security', 'appsec', 'owasp', 'ecc'],
  },
]

async function fetchBufferWithRetry(url, attempts = 2, allowEmpty = false) {
  let lastError = null
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'tool-note-static-skills-sync' },
      })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`)
      }
      const rawBuffer = Buffer.from(await res.arrayBuffer())
      if (!allowEmpty && !rawBuffer.toString('utf8').trim()) {
        throw new Error(`Empty response for ${url}`)
      }
      return rawBuffer
    } catch (err) {
      lastError = err
      if (i + 1 < attempts) {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)))
      }
    }
  }
  throw lastError
}

async function fetchSkillScripts(skill, skillDir) {
  if (!skill.scriptsBaseUrl || !Array.isArray(skill.scriptFiles) || skill.scriptFiles.length === 0) {
    return []
  }
  const scriptsDir = path.join(skillDir, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })
  const saved = []
  for (const relName of skill.scriptFiles) {
    const cleanRel = relName.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleanRel || cleanRel.includes('..')) {
      throw new Error(`Invalid scriptFile path "${relName}" for ${skill.slug}`)
    }
    const url = `${skill.scriptsBaseUrl.replace(/\/+$/, '')}/${cleanRel}`
    const buf = await fetchBufferWithRetry(url, 2, true)
    const destPath = path.join(scriptsDir, ...cleanRel.split('/'))
    fs.mkdirSync(path.dirname(destPath), { recursive: true })
    fs.writeFileSync(destPath, buf)
    saved.push({
      name: cleanRel,
      staticPath: `/skills/${skill.slug}/scripts/${cleanRel}`,
      bytes: buf.length,
      sha256: createHash('sha256').update(buf).digest('hex'),
    })
  }
  return saved
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let nextIdx = 0
  async function runner() {
    while (nextIdx < items.length) {
      const current = nextIdx++
      results[current] = await worker(items[current], current)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runner()))
  return results
}

function escapeCell(text) {
  return String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

function renderRootManifestJson(entries, generatedAt) {
  const branches = SKILL_CATEGORIES.map((cat) => {
    const id = CATEGORY_TO_SCOPE[cat]
    const meta = BRANCH_META[id]
    const count = entries.filter((e) => e.scope === id).length
    return `    ${JSON.stringify({
      id,
      name: meta.name,
      path: `branches/${id}.json`,
      count,
      scope: meta.scope,
    })}`
  })

  return `{
  "version": 4,
  "generated_at": ${JSON.stringify(generatedAt)},
  "routing": { "max_branches": null, "max_active_skills": null, "mode": "java-react-angular" },
  "always_on": ${JSON.stringify(ALWAYS_ON_SKILLS)},
  "core_skills": ${JSON.stringify(CORE_SKILLS_DEFAULT)},
  "branches": [
${branches.join(',\n')}
  ]
}
`
}

function renderBranchManifestJson(branchId, entries) {
  const meta = BRANCH_META[branchId]
  const branchEntries = entries
    .filter((e) => e.scope === branchId)
    .map((s) => {
      const obj = {
        id: s.slug,
        name: s.name,
        path: `${s.slug}/SKILL.md`,
        profile: s.profile,
        ...(s.stack ? { stack: s.stack } : {}),
        ...(s.referenceStaticPath
          ? { reference: `${s.slug}/references/upstream-full.md` }
          : {}),
        ...(Array.isArray(s.scripts) && s.scripts.length > 0
          ? { scripts_dir: `${s.slug}/scripts` }
          : {}),
        triggers: s.triggers,
        conflicts_with: s.conflictsWith,
        summary: s.summary,
      }
      return `    ${JSON.stringify(obj)}`
    })

  return `{
  "version": 4,
  "branch": ${JSON.stringify(meta.id)},
  "name": ${JSON.stringify(meta.name)},
  "scope": ${JSON.stringify(meta.scope)},
  "skills": [
${branchEntries.join(',\n')}
  ]
}
`
}

function renderStaticIndexMd(entries, generatedAt) {
  const lines = [
    '---',
    'status: active',
    'tags: [skills, wiki-router, tree-menu]',
    `updated: ${generatedAt.slice(0, 10)}`,
    '---',
    '',
    '# Static Coding Skills Vault — Java, React, Angular, Architecture & Security (ECC)',
    '',
    '> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)',
    '> 1. **Bước A:** Đọc `AGENTS.md`, `docs/00-Index.md` (Obsidian rule & custom skill index) và `manifest.json` (`≤ 2.5 KB`).',
    '> 2. **Bước B:** Chỉ mở nhánh `.agents/skills/branches/<branch>.json` khi cần (`core-baseline`, `superpowers`, `frontend`, `backend-java`, `arch-security`, hoặc `custom`).',
    '> 3. **Bước C:** Task nhỏ làm thẳng theo `AGENTS.md` + `docs/wiki/conventions.md`; chỉ nạp `superpowers` / `frontend` / `backend-java` / `arch-security` / `custom` khi cần chuyên sâu.',
    '',
    `- **Tổng skill:** ${entries.length} · **Always-On:** \`${ALWAYS_ON_SKILLS.join('`, `')}\` · **Root Index:** [manifest.json](./manifest.json)`,
    '',
  ]

  for (const cat of SKILL_CATEGORIES) {
    const scope = CATEGORY_TO_SCOPE[cat] || 'custom'
    const group = entries.filter((e) => e.scope === scope)
    if (group.length === 0) continue
    lines.push(
      `## ${cat} ([\`branches/${scope}.json\`](./branches/${scope}.json) · ${group.length})`,
    )
    lines.push('')
    lines.push('| Skill | Profile | Triggers | Conflicts | File |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const item of group) {
      const relFile = `./${item.slug}/SKILL.md`
      const refLink = item.referenceStaticPath
        ? ` · [ref](./${item.slug}/references/upstream-full.md)`
        : ''
      const scriptsTag =
        Array.isArray(item.scripts) && item.scripts.length > 0
          ? ` · [scripts (${item.scripts.length})](./${item.slug}/scripts)`
          : ''
      const profileTag = item.stack ? `\`${item.profile}\` (\`${item.stack}\`)` : `\`${item.profile}\``
      const conflicts =
        item.conflictsWith.length > 0 ? item.conflictsWith.map((c) => `\`${c}\``).join(', ') : '—'
      lines.push(
        `| **${escapeCell(item.name)}** (\`${item.slug}\`) | ${profileTag} | ${item.triggers.map((t) => `\`${t}\``).join(', ')} | ${conflicts} | [${item.slug}/SKILL.md](${relFile})${refLink}${scriptsTag} |`,
      )
    }
    lines.push('')
  }

  return `${lines.join('\n').trimEnd()}\n`
}

async function main() {
  const seenSlugs = new Set()
  for (const s of CURATED_SKILLS) {
    if (seenSlugs.has(s.slug) || s.slug === 'branches' || s.slug === '_scripts') {
      throw new Error(`Duplicate or reserved skill slug: ${s.slug}`)
    }
    seenSlugs.add(s.slug)
  }
  const bySlugCheck = new Map(CURATED_SKILLS.map((s) => [s.slug, s]))
  for (const s of CURATED_SKILLS) {
    for (const c of s.conflictsWith ?? []) {
      const target = bySlugCheck.get(c)
      if (!target || !(target.conflictsWith ?? []).includes(s.slug)) {
        throw new Error(`Non-reciprocal conflictsWith: ${s.slug} <-> ${c}`)
      }
    }
  }

  fs.mkdirSync(PUBLIC_SKILLS_DIR, { recursive: true })

  for (const entry of fs.readdirSync(PUBLIC_SKILLS_DIR, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      fs.rmSync(path.join(PUBLIC_SKILLS_DIR, entry.name), { recursive: true, force: true })
    }
  }
  fs.mkdirSync(BRANCHES_DIR, { recursive: true })

  const vaultScriptsDir = path.join(PUBLIC_SKILLS_DIR, '_scripts')
  fs.mkdirSync(vaultScriptsDir, { recursive: true })
  for (const helperScript of ['route-skill.mjs', 'scaffold-skill.mjs']) {
    const srcScript = path.join(__dirname, helperScript)
    if (fs.existsSync(srcScript)) {
      fs.copyFileSync(srcScript, path.join(vaultScriptsDir, helperScript))
    }
  }

  const synced = await runPool(CURATED_SKILLS, CONCURRENCY, async (skill) => {
    if (skill.summary.length > MAX_SUMMARY_CHARS) {
      throw new Error(`Summary exceeds ${MAX_SUMMARY_CHARS} chars for ${skill.slug}`)
    }

    let rawBuffer = await fetchBufferWithRetry(skill.skillMdUrl, 2)
    if (Array.isArray(skill.inlineRefs) && skill.inlineRefs.length > 0) {
      let mergedMd = rawBuffer.toString('utf8')
      const appendixSections = []
      for (const ref of skill.inlineRefs) {
        const refBuf = await fetchBufferWithRetry(ref.url, 2)
        const refBody = refBuf
          .toString('utf8')
          .trim()
          .replace(/^#\s+/m, '## ')
          .replace(/^##\s+(?!#)/gm, (m, offset) => (offset === 0 ? '## ' : '### '))
        mergedMd = mergedMd.split(`(${ref.link})`).join(`(${ref.anchor})`)
        appendixSections.push(refBody)
      }
      mergedMd = `${mergedMd.trimEnd()}\n\n---\n\n${appendixSections.join('\n\n---\n\n')}\n`
      rawBuffer = Buffer.from(mergedMd, 'utf8')
    }
    const scope = CATEGORY_TO_SCOPE[skill.category] || 'custom'
    const skillDir = path.join(PUBLIC_SKILLS_DIR, skill.slug)
    fs.mkdirSync(skillDir, { recursive: true })

    const scripts = await fetchSkillScripts(skill, skillDir)
    const scriptsLabel = scripts.length > 0 ? ` | scripts=${scripts.length}` : ''

    const { scriptsBaseUrl: _sb, scriptFiles: _sf, inlineRefs: _ir, ...publicSkill } = skill
    const coreContent = HEAVY_SKILL_CORES[skill.slug]
    const isHeavy = Boolean(coreContent) || rawBuffer.length > MAX_SKILL_MD_BYTES

    if (isHeavy) {
      if (!coreContent) {
        throw new Error(
          `Skill ${skill.slug} is ${rawBuffer.length} bytes (>12KB) but missing HEAVY_SKILL_CORES entry`,
        )
      }
      const refDir = path.join(skillDir, 'references')
      fs.mkdirSync(refDir, { recursive: true })
      const refFilePath = path.join(refDir, 'upstream-full.md')
      fs.writeFileSync(refFilePath, rawBuffer)

      const coreBuffer = Buffer.from(coreContent, 'utf8')
      if (coreBuffer.length > MAX_SKILL_MD_BYTES) {
        throw new Error(`Distilled SKILL.md for ${skill.slug} exceeds ${MAX_SKILL_MD_BYTES} bytes`)
      }
      fs.writeFileSync(path.join(skillDir, 'SKILL.md'), coreBuffer)

      const coreLines = coreContent.split(/\r?\n/).length
      const coreSha = createHash('sha256').update(coreBuffer).digest('hex')
      const refSha = createHash('sha256').update(rawBuffer).digest('hex')

      console.log(
        `[split] ${skill.slug} (${scope}): SKILL.md=${coreBuffer.length}B | upstream-full.md=${rawBuffer.length}B${scriptsLabel}`,
      )

      return {
        ...publicSkill,
        scope,
        staticPath: `/skills/${skill.slug}/SKILL.md`,
        bytes: coreBuffer.length,
        lines: coreLines,
        sha256: coreSha,
        referenceStaticPath: `/skills/${skill.slug}/references/upstream-full.md`,
        referenceBytes: rawBuffer.length,
        referenceSha256: refSha,
        ...(scripts.length > 0 ? { scripts } : {}),
      }
    }

    const filePath = path.join(skillDir, 'SKILL.md')
    fs.writeFileSync(filePath, rawBuffer)

    const rawText = rawBuffer.toString('utf8')
    const bytes = rawBuffer.length
    const lines = rawText.split(/\r?\n/).length
    const sha256 = createHash('sha256').update(rawBuffer).digest('hex')
    console.log(`[ok] ${skill.slug} (${scope}, ${bytes} bytes, ${lines} lines${scriptsLabel})`)

    return {
      ...publicSkill,
      scope,
      staticPath: `/skills/${skill.slug}/SKILL.md`,
      bytes,
      lines,
      sha256,
      ...(scripts.length > 0 ? { scripts } : {}),
    }
  })

  const generatedAt = new Date().toISOString()

  const rootJson = renderRootManifestJson(synced, generatedAt)
  const rootBytes = Buffer.byteLength(rootJson, 'utf8')
  if (rootBytes > MAX_ROOT_MANIFEST_BYTES) {
    throw new Error(`Root manifest.json is ${rootBytes} bytes (must be <= ${MAX_ROOT_MANIFEST_BYTES})`)
  }
  fs.writeFileSync(path.join(PUBLIC_SKILLS_DIR, 'manifest.json'), rootJson, 'utf8')

  const branchSizes = []
  for (const branchId of Object.keys(BRANCH_META)) {
    const branchJson = renderBranchManifestJson(branchId, synced)
    const bBytes = Buffer.byteLength(branchJson, 'utf8')
    if (bBytes > MAX_BRANCH_MANIFEST_BYTES) {
      throw new Error(
        `Branch ${branchId}.json is ${bBytes} bytes (must be <= ${MAX_BRANCH_MANIFEST_BYTES})`,
      )
    }
    fs.writeFileSync(path.join(BRANCHES_DIR, `${branchId}.json`), branchJson, 'utf8')
    branchSizes.push(`${branchId}.json=${bBytes}B`)
  }

  const indexMd = renderStaticIndexMd(synced, generatedAt)
  fs.writeFileSync(path.join(PUBLIC_SKILLS_DIR, 'INDEX.md'), indexMd, 'utf8')

  const routeSkillSource = fs.readFileSync(path.join(__dirname, 'route-skill.mjs'), 'utf8')
  const scaffoldSkillSource = fs.readFileSync(path.join(__dirname, 'scaffold-skill.mjs'), 'utf8')

  const tsContent = `// Auto-generated by scripts/sync-static-skills.mjs — do not edit manually.
export interface StaticSkillManifestEntry {
  id: string
  slug: string
  scope: string
  name: string
  category: string
  profile: 'core' | 'stack-specific' | 'optional-style'
  stack?: string
  triggers: string[]
  conflictsWith: string[]
  summary: string
  repoUrl: string
  skillMdUrl: string
  trigger: string
  description: string
  tags: string[]
  staticPath: string
  bytes: number
  lines: number
  sha256: string
  referenceStaticPath?: string
  referenceBytes?: number
  referenceSha256?: string
  scripts?: Array<{ name: string; staticPath: string; bytes: number; sha256: string }>
}

export const STATIC_SKILLS_GENERATED_AT = ${JSON.stringify(generatedAt)}

export const ROUTE_SKILL_MJS_SOURCE = ${JSON.stringify(routeSkillSource)}

export const SCAFFOLD_SKILL_MJS_SOURCE = ${JSON.stringify(scaffoldSkillSource)}

export const STATIC_SKILLS_MANIFEST: StaticSkillManifestEntry[] = ${JSON.stringify(synced, null, 2)}
`
  fs.writeFileSync(GENERATED_TS_PATH, tsContent, 'utf8')
  console.log(
    `\nSynced ${synced.length} skills | Root manifest.json=${rootBytes}B | Branches: ${branchSizes.join(', ')}`,
  )
}

main().catch((err) => {
  console.error('sync-static-skills failed:', err)
  process.exit(1)
})
