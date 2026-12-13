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
  'Workflow & Planning',
  'Engineering & Architecture',
  'Architecture, Perf & Observability',
  'Code Review & Security',
  'Frontend & UI Craft',
  'UI Craft & Design Systems',
  'Backend, Cloud & DB',
  'Testing, Browser & AI Tools',
  'Security Audits & GitHub Ops',
  'AI SDK, Skill Authoring & Docs',
]

const CATEGORY_TO_SCOPE = {
  'Workflow & Planning': 'workflow',
  'Engineering & Architecture': 'engineering',
  'Architecture, Perf & Observability': 'architecture-perf',
  'Code Review & Security': 'review-security',
  'Frontend & UI Craft': 'frontend',
  'UI Craft & Design Systems': 'ui-design',
  'Backend, Cloud & DB': 'backend-cloud',
  'Testing, Browser & AI Tools': 'testing-tools',
  'Security Audits & GitHub Ops': 'security-ops',
  'AI SDK, Skill Authoring & Docs': 'ai-docs',
  Custom: 'custom',
}

const BRANCH_META = {
  workflow: {
    id: 'workflow',
    name: 'Workflow & Planning',
    scope: 'Specs, plans, worktrees, subagents, verify.',
  },
  engineering: {
    id: 'engineering',
    name: 'Engineering & Architecture',
    scope: 'TDD, debug, surgical code, Python, styles.',
  },
  'architecture-perf': {
    id: 'architecture-perf',
    name: 'Architecture, Perf & Observability',
    scope: 'Domain types, perf, telemetry, migrations.',
  },
  'review-security': {
    id: 'review-security',
    name: 'Code Review & Security',
    scope: 'Diff/PR review, feedback, Semgrep, Rust.',
  },
  frontend: {
    id: 'frontend',
    name: 'Frontend & UI Craft',
    scope: 'Angular/React perf, Signals, Vercel/CF CWV.',
  },
  'ui-design': {
    id: 'ui-design',
    name: 'UI Craft & Design Systems',
    scope: 'Design tokens, palettes, UI taste, motion, a11y.',
  },
  'backend-cloud': {
    id: 'backend-cloud',
    name: 'Backend, Cloud & DB',
    scope: 'REST API, CF Workers/Wrangler, Supabase, auth.',
  },
  'testing-tools': {
    id: 'testing-tools',
    name: 'Testing, Browser & AI Tools',
    scope: 'Browser CLI, Playwright, PBT, MCP, CLI, AST graph.',
  },
  'security-ops': {
    id: 'security-ops',
    name: 'Security Audits & GitHub Ops',
    scope: 'CodeQL, supply-chain, threat model, GH CI.',
  },
  'ai-docs': {
    id: 'ai-docs',
    name: 'AI SDK, Skill Authoring & Docs',
    scope: 'Obsidian wiki/bases/canvas, PDF, diagrams, Claude SDK.',
  },
}

const CORE_SKILLS_DEFAULT = [
  'karpathy-guidelines',
  'mattpocock-tdd',
  'systematic-debugging',
  'verification-before-completion',
  'requesting-code-review',
  'writing-plans',
]

const HEAVY_SKILL_CORES = {
  'rust-review': `---
name: rust-review
profile: stack-specific
stack: rust
description: Rust security audit for unsafe boundaries, memory safety, concurrency hazards, FFI ABI, panic-DoS, and async runtime bugs.
references:
  - references/upstream-full.md
---

# Rust Security Review (Core Checklist)

## When to Use / NOT to Use
- **Use:** Rust crates, services, or WASM/FFI codebases (with \`Cargo.toml\` / \`*.rs\`).
- **Do NOT use:** Pure C/C++ (\`c-review\`), smart contracts (Solana/NEAR/Ink!), kernel drivers without userspace allocator, or key zeroization audits (\`zeroize-audit\`).

## Core Security Focus
1. **\`unsafe\` & Memory Safety:** Verify every \`unsafe\` block/fn/impl/trait has documented invariants, sound lifetimes, no UAF/double-free/uninit reads, and safe \`Vec::set_len\` / union / slice indexing.
2. **FFI & ABI:** Check \`extern "C"\`, \`#[repr(C|transparent|packed)]\`, \`CString\`/\`CStr\`, null/alignment/length checks, and panic-across-FFI UB.
3. **Concurrency & Atomics:** Audit \`Send\`/\`Sync\` impls, lock ordering (ABBA deadlocks), \`Ordering\` on \`Atomic*\`, \`UnsafeCell\`, and \`mmap\`/shared memory.
4. **Panic-DoS & Async:** Flag reachable \`unwrap()\`/\`expect()\`/slicing on untrusted input, drop-panics, blocking calls on async executors, and lock guards held across \`.await\`.

## Execution Checklist & Guardrails
- Never skip clusters just because \`unsafe\` looks rare or the borrow checker passed; pure safe Rust still has panic-DoS and logic/concurrency bugs.
- Probe capabilities cleanly (\`rg\` or \`grep -E\`), keep \`finding_scope_root\` separate from read-only \`context_roots\`, and never drop partial/failed findings silently.
- Output structured findings (severity, exact file:line, root cause, minimal patch).

> **Deep Reference:** For full multi-subagent orchestration scripts, Phase 0–8 flags, regex probes, and SARIF reporting, read [references/upstream-full.md](references/upstream-full.md).
`,

  'emil-design-eng': `---
name: emil-design-eng
profile: stack-specific
stack: ui
description: Emil Kowalski design-engineering checklist for UI polish, tactile interactions, easing curves, durations, and spring physics.
references:
  - references/upstream-full.md
---

# Design Engineering (Core Checklist)

## Review Format
Report UI polish findings as a concise table: \`| Before | After | Why |\`.

## Animation Decision Framework
1. **Should it animate?**
   - **100+ times/day** (command palette, keyboard shortcuts): **No animation. Ever.**
   - **Tens of times/day** (hover, list nav): minimal or none.
   - **Occasional / Rare** (modals, drawers, toasts, onboarding): purposeful motion.
2. **Purpose check:** Every animation must provide spatial consistency, state indication, explanation, or press feedback—never "just because it looks cool".
3. **Easing rules (never use \`ease-in\` for UI):**
   - Enter / Exit: \`--ease-out: cubic-bezier(0.23, 1, 0.32, 1)\`
   - Move / Morph: \`--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)\`
   - Drawers / Sheets: \`--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)\`
4. **Duration budget:** Keep UI transitions **< 300ms** (buttons \`100–160ms\`, tooltips/popovers \`125–200ms\`, dropdowns \`150–250ms\`; exceptions: modals/drawers \`200–500ms\`, toasts \`400ms\`).

## Component Craft Essentials
- Animate only composited properties (\`transform\`, \`opacity\`, \`clip-path\`) — never \`transition: all\`.
- Never scale from \`scale(0)\`; start from \`scale(0.95); opacity: 0\`.
- Buttons need tactile press feedback (\`transform: scale(0.97)\` on \`:active\`); popovers scale from their trigger (\`transform-origin\`), modals stay centered.
- Use springs (\`useSpring\`) for interruptible gestures, drag momentum, and pointer tracking; respect \`prefers-reduced-motion\`.

> **Deep Reference:** For full philosophy, clip-path/popover recipes, tooltip grouping, and component code examples, read [references/upstream-full.md](references/upstream-full.md).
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

> **Deep Reference:** For full DOT process graphs, prompt templates, fix-loop circuit breakers, and rationalization tables, read [references/upstream-full.md](references/upstream-full.md).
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
4. **Write Approved Design & Hand Off to Planning:** Save small/full design doc (\`docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md\` or project vault), confirm approval, then invoke \`writing-plans\`.

## Guardrails
- Keep playback summaries concise (~200–300 words) and clearly distinguish user requirements from your proposed defaults.
- Only offer a visual/browser mockup when layout/UI appearance itself is undecided.

> **Deep Reference:** For full message scripts, sizing rules, builder-check prompt, and Visual Companion protocol, read [references/upstream-full.md](references/upstream-full.md).
`,

  'obsidian-bases': `---
name: obsidian-bases
profile: stack-specific
stack: obsidian
description: Create and validate Obsidian Bases (.base YAML) with global/view filters, formulas, properties, and table/cards/list/map/kanban views.
references:
  - references/upstream-full.md
---

# Obsidian Bases (Core Checklist)

## 6-Step Workflow
1. Create \`.base\` file with valid YAML.
2. Define global \`filters\` (\`and\`, \`or\`, \`not\`, or single expression) to select notes.
3. Add optional computed \`formulas\` and \`summaries\`.
4. Configure \`properties\` display names (note frontmatter properties **must** use \`note.<prop>\` prefix).
5. Add \`views\` (\`table | cards | list | map | kanban\`) with \`order\`, optional \`groupBy\`, \`sort\`, and \`limit\`.
6. Validate YAML syntax, quote strings properly, and verify all \`formula.X\` references exist in \`formulas\`.

## Minimal Schema Skeleton
\`\`\`yaml
filters:
  and:
    - 'file.inFolder("docs/plans")'
    - 'file.ext == "md"'
properties:
  note.status:
    displayName: "Status"
views:
  - type: kanban
    name: "Board"
    groupBy:
      property: note.status
      direction: ASC
    order: [file.name, note.status, note.updated]
\`\`\`

> **Deep Reference:** For full filter operators, \`file.*\`/\`date()\` functions, formula syntax, and view examples, read [references/upstream-full.md](references/upstream-full.md).
`,

  'static-analysis-semgrep': `---
name: static-analysis-semgrep
profile: stack-specific
stack: security
description: Run Semgrep SAST scans safely with --metrics=off, explicit plan approval, third-party rulesets, Pro taint checks, and SARIF reporting.
references:
  - references/upstream-full.md
---

# Semgrep Security Scan (Core Checklist)

## 6 Essential Principles
1. **Always pass \`--metrics=off\`** (never use \`--config auto\` to avoid telemetry leaks).
2. **Hard Approval Gate (Step 3):** Present exact detected languages, rulesets, engine (Pro vs OSS), and mode; wait for explicit user "yes/proceed" before scanning.
3. **Include 3rd-party rulesets:** Combine official rules with Trail of Bits / 0xdea / Decurity when languages match.
4. **Check Semgrep Pro first:** Cross-file taint tracking catches significantly more true positives than OSS single-file mode.
5. **Use \`scripts/run-scans.sh\`:** Do not hand-craft ad-hoc \`semgrep\` commands that drop \`--metrics=off\` or \`--include\` scoping.
6. **Report incomplete runs:** Always surface \`failed\`, \`skipped\`, and \`partial\` entries from \`scans.json\`.

## 5-Step Workflow
1. Create unique \`$OUTPUT_DIR\` (\`./static_analysis_semgrep_N\`), detect languages, probe \`semgrep --pro --validate --metrics=off\`.
2. Choose mode: **Run all** vs **Important only** (\`WARNING|ERROR\` + \`security\` + \`MEDIUM|HIGH\` confidence/impact).
3. Present \`rulesets.json\` plan and stop for user approval.
4. Execute \`scripts/run-scans.sh\`.
5. Filter, merge to \`results/results.sarif\`, summarize by severity, and clean up cloned \`repos/\`.

> **Deep Reference:** For exact bash snippets, SARIF merge flags, rulesets guide, and anti-rationalization table, read [references/upstream-full.md](references/upstream-full.md).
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

> **Deep Reference:** For full workflow details, blocker rules, and anti-rationalization table, read [references/upstream-full.md](references/upstream-full.md).
`,

  'anthropic-skill-creator': `---
name: anthropic-skill-creator
profile: stack-specific
stack: skills
description: Create, test, benchmark (with-skill vs baseline), and build deterministic/LLM-judge eval harnesses for Agent Skills and prompts.
references:
  - references/upstream-full.md
---

# Skill Creator & Eval Harness (Core Checklist)

## Available Scripts (\`scripts/\`)
- \`scripts/quick_validate.py\` — Validate \`SKILL.md\` frontmatter and directory structure.
- \`scripts/run_eval.py\` & \`scripts/run_loop.py\` — Benchmark trigger accuracy and capability/regression suites across query sets.
- \`scripts/improve_description.py\` — Propose higher-precision \`description\` triggers from eval misses.
- \`scripts/aggregate_benchmark.py\` & \`scripts/generate_report.py\` — Aggregate \`with_skill\` vs \`without_skill\` grading.
- \`scripts/package_skill.py\` — Package validated skill directory for distribution.

## 5-Step Authoring & Eval Harness Loop
1. **Capture Intent:** Define target tasks, non-trigger boundaries, and bundled resources (\`scripts/\`, \`references/\`).
2. **Draft Concise \`SKILL.md\`:** Keep body \`< 500\` lines; move heavy reference docs into \`references/\` and deterministic CLI checks into non-interactive \`scripts/\`.
3. **Design Capability & Regression Evals:** Pair realistic positive prompts with near-miss negative triggers and edge-case fixtures.
4. **Combine Graders (Code First, LLM Judge Second):** Use deterministic assertions (exit codes, JSON schema, regex, diff checks) wherever possible; reserve rubric-based LLM graders for open-ended quality.
5. **Run A/B Benchmark & Iterate:** Compare \`with_skill\` vs baseline tokens/pass-rate, run \`scripts/quick_validate.py\`, and refine until regressions hit zero.

> **Deep Reference:** For full grader/comparator schemas, viewer launch flow, and description optimization loop, read [references/upstream-full.md](references/upstream-full.md).
`,

  'anthropic-claude-api': `---
name: anthropic-claude-api
profile: stack-specific
stack: anthropic
description: Build LLM apps with official Anthropic/Claude SDKs: check provider markers first, never guess API shapes, use streaming and adaptive thinking.
references:
  - references/upstream-full.md
---

# Claude API & Anthropic SDK (Core Checklist)

## Pre-Flight Provider Check (Mandatory)
- **Skip immediately** if the prompt names OpenAI/GPT/Gemini/Llama/Mistral/Cohere/Ollama OR the target file/repo imports non-Anthropic SDKs (\`import openai\`, \`langchain_openai\`, \`@google/genai\`, etc.), unless the user explicitly asks to migrate to Claude.
- Never silently rewrite a non-Anthropic integration into Anthropic SDK code.

## Core Rules
1. **Official SDK First:** Use official \`anthropic\` / \`@anthropic-ai/sdk\` / language SDK; use raw HTTP only when user asks for cURL/REST or no SDK exists.
2. **Never Guess SDK Signatures:** Trainings priors may be stale; always verify exact model IDs, parameters, and response types from [references/upstream-full.md](references/upstream-full.md) or official SDK docs before editing.
3. **Streaming & Thinking Defaults:** Stream long inputs/outputs (\`.finalMessage()\` / \`.get_final_message()\`); use adaptive thinking for complex reasoning; validate client tool JSON inputs before execution.

> **Deep Reference:** Complete Claude model specs, tool-use, caching, MCP, and migration rules are in [references/upstream-full.md](references/upstream-full.md).
`,

  'vercel-optimize': `---
name: vercel-optimize
profile: stack-specific
stack: vercel
description: Metric-backed Vercel cost and performance audit using scripts/*.mjs to collect signals, gate candidates, deep-dive, and verify fixes.
references:
  - references/upstream-full.md
---

# Vercel Optimize (Core Checklist)

## Available Scripts (\`scripts/\`)
- \`scripts/collect-signals.mjs\`, \`scripts/scan-codebase.mjs\`, \`scripts/merge-signals.mjs\` — Collect Vercel usage/metrics + codebase signals into structured JSON.
- \`scripts/gate-investigations.mjs\`, \`scripts/prepare-investigation-brief.mjs\` — Rank metric-backed cost/perf candidates.
- \`scripts/deep-dive.mjs\`, \`scripts/reconcile-candidates.mjs\`, \`scripts/collect-sub-agent-outputs.mjs\` — Run scoped codebase investigations.
- \`scripts/verify-finding.mjs\`, \`scripts/verify-and-regen.mjs\`, \`scripts/render-report.mjs\`, \`scripts/budget-summary.mjs\` — Verify file citations & render final ranked report.

## Pipeline Rules
1. **Collect Signals First:** Run collection and codebase scan scripts before recommending changes; stop immediately on missing auth/project blockers.
2. **Metric-Backed Only:** Investigate only candidates backed by observed metrics or verified project config (Function Invocations, Build Minutes, FDT, ISR, CWV).
3. **Grounded Citations:** Every recommendation must cite exact verified files and match the project's framework version (Next.js, SvelteKit, Nuxt, Astro).

> **Deep Reference:** Exact CLI flags, gate thresholds, and report schema are in [references/upstream-full.md](references/upstream-full.md).
`,

  'static-analysis-codeql': `---
name: static-analysis-codeql
profile: stack-specific
stack: security
description: Run CodeQL database discovery, build quality checks, custom query suites, and SARIF analysis via scripts/*.{sh,py}.
references:
  - references/upstream-full.md
---

# CodeQL Static Analysis (Core Checklist)

## Prerequisites Check First
Before running scans or building databases, verify \`codeql\`, \`jq\`, and \`uv\` are installed on \`PATH\` so failures surface before spending build minutes.

## Available Scripts (\`scripts/\`)
- \`scripts/find_databases.sh\` — Discover existing CodeQL databases and languages cleanly.
- \`scripts/build_log.sh\` & \`scripts/check_db_quality.py\` — Inspect build logs and verify database extraction quality/LOC coverage.
- \`scripts/generate_suite.sh\` & \`scripts/verify_query_suite.py\` — Build and validate targeted \`.qls\` query suites before running analysis.

## Execution Workflow
1. Create a clean unique output directory per run; discover existing databases via \`scripts/find_databases.sh\`.
2. Confirm scope and build command vs existing DB choice with the user.
3. Verify DB quality with \`scripts/check_db_quality.py\` before trusting zero-finding runs.
4. Generate & verify suite, analyze to SARIF, and summarize confirmed findings with exact file:line ranges.

> **Deep Reference:** Full bash flows, auto-detection flags, and suite templates are in [references/upstream-full.md](references/upstream-full.md).
`,

  'ecc-api-design': `---
name: ecc-api-design
profile: stack-specific
stack: rest-api
description: Production REST API design rules covering plural noun resources, HTTP semantics, status codes, cursor pagination, error envelopes, versioning, and rate limits.
references:
  - references/upstream-full.md
---

# REST API Design Patterns (Core Checklist)

## Core Endpoint & Payload Rules
1. **Resource URLs:** Use plural lowercase kebab-case nouns (\`/api/v1/team-members\`), max 2 nesting levels; reserve verb sub-routes (\`POST /orders/:id/cancel\`) only for non-CRUD state transitions.
2. **HTTP Semantics & Status Codes:** Never return \`200 OK\` with \`{ success: false }\`. Use \`201 Created\` (+ \`Location\`), \`204 No Content\`, \`400\` (malformed), \`401\` (unauthenticated), \`403\` (forbidden), \`404\`, \`409\` (conflict), \`422\` (validation details), \`429\` (+ \`Retry-After\`).
3. **Pagination & Filtering:** Prefer cursor pagination for large/realtime feeds; bound \`limit\` with server-side maximums; whitelist sort/filter fields.
4. **Error Envelope:** Return consistent machine-readable error codes, human messages, request ID, and per-field validation errors without leaking stack traces.

> **Deep Reference:** Full REST examples, rate-limit headers, and versioning patterns are in [references/upstream-full.md](references/upstream-full.md).
`,

  'ecc-backend-patterns': `---
name: ecc-backend-patterns
profile: stack-specific
stack: nodejs
description: Server-side layering (handler -> service -> repository), N+1 query prevention, transactions, cache-aside, and structured error handling for Node/TS APIs.
references:
  - references/upstream-full.md
---

# Backend Architecture Patterns (Core Checklist)

## Layering & Data Access
1. **Strict Layer Responsibilities:** Route handlers parse/validate input and map HTTP responses; services own business transactions; repositories encapsulate SQL/ORM queries.
2. **Database Hygiene:** Eliminate N+1 queries via batch loaders/\`WHERE id IN (...)\` or explicit joins; select only required columns; wrap multi-write invariants in transactions.
3. **Caching & Resilience:** Use cache-aside with explicit TTL + write invalidation; add timeouts and bounded exponential backoff with jitter on external HTTP calls.
4. **Centralized Error Boundary:** Map typed domain errors to HTTP status codes in one boundary; log structured context (requestId, userId, latency) without secrets.

> **Deep Reference:** Complete Node.js/Next.js code templates and caching layers are in [references/upstream-full.md](references/upstream-full.md).
`,

  'ui-ux-pro-max': `---
name: ui-ux-pro-max
profile: stack-specific
stack: ui
description: UI/UX Pro Max design intelligence and semantic CSS token system with scripts/search.py and scripts/design_system.py for palettes, typography, tokens, and UX rules.
references:
  - references/upstream-full.md
---

# UI/UX Pro Max & Semantic Design Tokens (Core Checklist)

## Available Scripts (\`scripts/\`)
- \`scripts/design_system.py\` — Generate cohesive design system tokens (palette, typography, spacing, density).
- \`scripts/search.py\` & \`scripts/core.py\` — Query curated styles, font pairings, UX rules, charts, and stack guidelines.
- \`scripts/preview.py\`, \`scripts/reasoning_contract.py\`, \`scripts/validate_data.py\` — Preview and validate token consistency.

## 4-Step Design System & Token Workflow
1. **Analyze Product Context:** Identify domain, audience, density mode, and target frontend stack.
2. **3-Layer Semantic Tokens First:** Map primitive scales -> semantic CSS custom properties (\`--surface-*\`, \`--ink-*\`, \`--border-*\`, \`--accent-*\`, spacing & radius) -> component tokens with full light/dark parity; avoid scattered hardcoded hex values.
3. **Enforce Priority UX Rules:** Accessibility (contrast >= 4.5:1, visible keyboard focus, semantic landmarks) -> touch targets (>= 44px) -> responsive layout -> purposeful motion.
4. **Verify Against Anti-Patterns:** No layout shift, no unreadable low-contrast muted text, no inconsistent icon weights, and validated token contrast across themes.

> **Deep Reference:** Full CLI query flags, domain tables, and token persistence rules are in [references/upstream-full.md](references/upstream-full.md).
`,

  graphify: `---
name: graphify
profile: stack-specific
stack: architecture
description: Build and query local deterministic AST codebase knowledge graphs (graphify-out/) to trace architecture, god nodes, communities, and call paths before grepping.
references:
  - references/upstream-full.md
---

# Graphify — Codebase Knowledge Graph (Core Checklist)

## Core Rule
- If \`graphify-out/\` already exists in the workspace, **query the graph first** (\`query\`, \`path\`, \`explain\`) to answer architecture, dependency, and blast-radius questions before falling back to raw \`grep\`/file scans.

## Safe Execution Workflow
1. **Detect Interpreter Safely:** Resolve \`graphify\` via \`uv tool\`, \`pipx\`, active venv, or \`python3\`; never interpolate untrusted paths into unquoted shell strings or heredocs.
2. **Build / Incremental Update:** Scan code, SQL schemas, configs, and docs into \`graphify-out/\`; run incremental \`graphify update\` after structural edits.
3. **Synthesize Grounded Answers:** Use community clusters, god-node centrality, and shortest dependency paths to explain module boundaries with exact file citations.

> **Deep Reference:** Full Python sidecar snippets, multi-repo merge commands, and graph query flags are in [references/upstream-full.md](references/upstream-full.md).
`,

  'taste-skill': `---
name: taste-skill
profile: stack-specific
stack: ui
description: Art-directed frontend taste rules and scripts/*.mjs checks (copy-lint, gate, icons, perf, effects) to eliminate generic AI UI patterns.
references:
  - references/upstream-full.md
---

# Taste Skill — Frontend Art Direction (Core Checklist)

## Available Scripts (\`scripts/\`)
- \`scripts/start.mjs\` & \`scripts/gate.mjs\` — Initialize and run visual/structural quality gates.
- \`scripts/copy-lint.mjs\`, \`scripts/icons.mjs\`, \`scripts/perf.mjs\`, \`scripts/effects.mjs\`, \`scripts/moments.mjs\`, \`scripts/shoot.mjs\` — Lint UI copy, icon consistency, motion restraint, performance, and browser screenshots.

## Core Art-Direction Rules
1. **Business Kind Decides Layout:** Tailor density, hierarchy, and tone to the actual product category (developer tool, SaaS workspace, editorial, commerce) — never default to generic 3-card hero templates.
2. **Typography & Surface Discipline:** Establish clear typographic rhythm, restrained accent colors, crisp hairline borders, and real domain microcopy (run \`scripts/copy-lint.mjs\`).
3. **Browser Verification:** Run \`scripts/gate.mjs\` / visual checks to verify alignment, overflow, responsive breakpoints, and interaction states.

> **Deep Reference:** Complete page plans by business type and ”Never” list are in [references/upstream-full.md](references/upstream-full.md).
`,

  'addy-constraint-driven-dev': `---
name: addy-constraint-driven-dev
profile: core
description: Codify project quality bars in CONSTRAINTS.md and run scripts/quality-gate.mjs so diffs never silently weaken types, lint rules, coverage, or assertions.
references:
  - references/upstream-full.md
---

# Constraint-Driven Development (Core Checklist)

## Available Scripts (\`scripts/\`)
- \`scripts/quality-gate.mjs\` — Audits git diffs and repo checks to catch weakened thresholds or newly added suppressions.

## Core Workflow
1. **Detect Existing Bar First:** Inspect \`tsconfig\`, linter configs, test runners, CI workflows, and \`CONSTRAINTS.md\` before asking questions.
2. **Lock Floor Invariants (Never Lowered):** Zero new \`@ts-ignore\` / \`@ts-expect-error\` / \`eslint-disable\` without documented justification; never delete, \`.skip\`, or hollow out failing tests to get green; never lower coverage/bundle/perf budgets silently.
3. **Ratchet Thresholds:** Record enforced vs measured numbers in \`CONSTRAINTS.md\` and wire \`scripts/quality-gate.mjs\` into verification.

> **Deep Reference:** Sane numeric defaults, 4-question setup interview, and ratchet patterns are in [references/upstream-full.md](references/upstream-full.md).
`,

  'addy-performance-optimization': `---
name: addy-performance-optimization
profile: core
description: Measure-first performance optimization workflow across CWV, bundle size, CPU hot paths, and N+1 SQL queries with keep-or-revert verification.
references:
  - references/upstream-full.md
---

# Performance Optimization (Core Checklist)

## 5-Step Measure-First Loop
1. **Measure Baseline First:** Never optimize from intuition alone. Capture concrete baseline numbers (LCP \`<= 2.5s\`, INP \`<= 200ms\`, CLS \`<= 0.1\`, p95 API latency, SQL \`EXPLAIN ANALYZE\`, bundle bytes).
2. **Isolate the Dominant Bottleneck:** Profile network waterfalls, JS main-thread flamegraphs, memory allocations, or DB query plans to find the top bottleneck.
3. **Apply One Targeted Fix:** Fix the highest-leverage bottleneck first (eliminate waterfall/N+1, add missing index, code-split heavy chunk, memoize hot loop).
4. **Verify — Keep or Revert:** Re-measure under identical conditions; if metrics do not measurably improve, **revert** the added complexity.
5. **Guard Against Regression:** Add bundle/latency/query-count budget checks (\`@lhci/cli\`, benchmark assertion, or CI size check).

> **Deep Reference:** Full profiling commands, CWV diagnostics, and anti-rationalization checks are in [references/upstream-full.md](references/upstream-full.md).
`,

  'addy-observability': `---
name: addy-observability
profile: stack-specific
stack: observability
description: Production observability workflow covering structured JSON logging, RED/USE metrics, OpenTelemetry trace propagation, actionable alerts, and telemetry verification.
references:
  - references/upstream-full.md
---

# Observability & Instrumentation (Core Checklist)

## Core Instrumentation Workflow
1. **Define ”Working” First:** Specify SLIs/questions production telemetry must answer (throughput, error rate, p95/p99 latency, saturation) before adding logs.
2. **Structured Context Logs:** Emit JSON logs with correlation IDs (\`trace_id\`, \`request_id\`), actor/tenant IDs, operation name, duration, and error code — **never** log tokens, passwords, or raw PII.
3. **Metrics & Tracing:** Track rate/errors/duration at service and dependency boundaries; propagate trace context across HTTP/queue/DB calls without unbounded high-cardinality metric labels.
4. **Verify Telemetry:** Trigger both success and failure paths locally/staging to confirm logs, metrics, and spans actually emit as expected.

> **Deep Reference:** OpenTelemetry patterns, alert runbook templates, and red flags are in [references/upstream-full.md](references/upstream-full.md).
`,

  'addy-deprecation-migration': `---
name: addy-deprecation-migration
profile: core
description: Zero-downtime deprecation and migration playbook using Strangler Fig and Expand-Contract database/API phases with rollback safety.
references:
  - references/upstream-full.md
---

# Deprecation & Zero-Downtime Migration (Core Checklist)

## 4-Step Expand-Contract Migration
1. **Expand (Additive Only):** Introduce the new schema column, endpoint, or module alongside the old one without breaking existing callers (dual-write / backwards-compatible reads).
2. **Instrument & Announce:** Track remaining callers of the deprecated path via telemetry/headers; document clear migration steps and sunset criteria.
3. **Migrate Incrementally (Strangler Fig):** Shift callers/traffic in small verifiable slices behind feature flags or routing rules; verify parity and rollback path at each slice.
4. **Contract (Clean Removal):** Only after telemetry proves zero active callers, remove legacy code, shims, dead flags, and old schema columns completely.

> **Deep Reference:** DB column rename/drop recipes, Hyrum's Law checks, and notice templates are in [references/upstream-full.md](references/upstream-full.md).
`,

  'addy-context-engineering': `---
name: addy-context-engineering
profile: core
description: Structure agent context hierarchy (AGENTS.md -> specs -> surgical files -> error logs) and session handoffs to prevent context rot.
references:
  - references/upstream-full.md
---

# Context Engineering (Core Checklist)

## 5-Level Context Hierarchy
1. **Level 1 — Concise Rules (\`AGENTS.md\`):** Keep always-on root instructions short, concrete, and enforceable (commands, architecture boundaries, hard guardrails).
2. **Level 2 — Scoped Specs & ADRs:** Store task designs, schemas, and decisions in indexed project docs loaded on demand.
3. **Level 3 — Surgical Source Slices:** Load call-graph entrypoints, public types, and touched files — avoid dumping unrelated folders into context.
4. **Level 4 — High-Signal Command Output:** Filter verbose test/build logs down to failing assertions and stack frames.
5. **Level 5 — Clean Handoffs:** Checkpoint progress and decisions to disk before compacting or switching tasks so fresh sessions resume without drift.

> **Deep Reference:** Rules-file templates, context packing strategies, and anti-rot diagnostics are in [references/upstream-full.md](references/upstream-full.md).
`,

  archify: `---
name: archify
profile: stack-specific
stack: architecture
description: Generate code-backed architecture, sequence, data-flow, state, and ERD diagrams or interactive HTML explainers validated via scripts/*.mjs.
references:
  - references/upstream-full.md
---

# Archify — Code-Backed Architecture & Diagrams (Core Checklist)

## Available Scripts (\`scripts/\`)
- \`scripts/check-render-output.mjs\` & \`scripts/generate-validators.mjs\` — Validate rendered diagram/HTML artifacts.
- \`scripts/render-examples.mjs\`, \`scripts/check-update.mjs\`, \`scripts/update-contract.mjs\` — Render templates and verify artifact contracts.

## Core Workflow
1. **Trace Repository Evidence First:** Inspect actual entrypoints, routes, data stores, and module imports so every node and edge in the diagram reflects real code.
2. **Pick the Right Diagram Type:** Architecture topology, sequence/API call flow, data-flow pipeline, state/lifecycle, ERD schema, or PR walkthrough.
3. **Conclusion First:** Lead explainers with the key architectural diagnosis or coupling finding, keep node counts readable, and validate rendered output with \`scripts/check-render-output.mjs\`.

> **Deep Reference:** Full 10-diagram type router, standalone HTML specs, and cross-diagram navigation are in [references/upstream-full.md](references/upstream-full.md).
`,

  'supabase-platform': `---
name: supabase-platform
profile: stack-specific
stack: postgres
description: PostgreSQL performance (indexes, EXPLAIN ANALYZE, pooling, locking, RLS) and end-to-end Supabase development (@supabase/ssr, CLI migrations, Edge Functions, Storage).
references:
  - references/upstream-full.md
---

# PostgreSQL & Supabase Platform Guide (Core Checklist)

## PostgreSQL Performance & Schema Rules (Any Postgres)
1. **Indexing & Query Plans:** Verify hot queries with \`EXPLAIN (ANALYZE, BUFFERS)\`; index foreign keys, \`WHERE\`/\`ORDER BY\` composite columns (equality first, range last), and use partial/GIN indexes for filtered subsets or JSONB/arrays.
2. **Connection & Lock Hygiene:** Use transaction-mode pooling (Supavisor/PgBouncer) for serverless/Workers; keep transactions short (never hold DB transactions across external HTTP calls); add indexes \`CONCURRENTLY\` on live tables.
3. **RLS Performance & Security:** Enable RLS on every exposed table, **always index columns referenced in \`USING\` / \`WITH CHECK\`**, and wrap functions like \`(select auth.uid())\` so Postgres caches initPlans per statement instead of per row.

## Supabase Platform Rules
1. **SSR & Auth Safety:** Use \`@supabase/ssr\` (never deprecated auth-helpers); verify server-side auth with \`supabase.auth.getUser()\` / verified JWT claims — **never** trust unverified \`getSession()\` on the server.
2. **Migrations, Edge Functions & Storage:** Manage schema changes via \`supabase/migrations/\` or declarative \`supabase/schemas/\` + \`supabase db diff\`; keep service-role keys strictly server-side; scope Storage policies to authenticated owner paths.

> **Deep Reference:** Full Supabase CLI workflows, declarative schema commands, and troubleshooting guides are in [references/upstream-full.md](references/upstream-full.md).
`,

  'cloudflare-agents-sdk': `---
name: cloudflare-agents-sdk
profile: stack-specific
stack: cloudflare
description: Build stateful AI agents on Cloudflare Workers using the agents SDK, Durable Object SQLite state, WebSockets, scheduling, and MCP.
references:
  - references/upstream-full.md
---

# Cloudflare Agents SDK (Core Checklist)

## Core Setup & Bindings
1. **Verify Package & Wrangler Config:** Use \`agents\` (\`Agent\` base class, \`routeAgentRequest\`) backed by Durable Objects with \`new_sqlite_classes\` migrations in \`wrangler.jsonc\` / \`wrangler.toml\`.
2. **Durable State & SQLite:** Persist state via \`this.setState(...)\` and embedded SQLite (\`this.sql\\\`...\\\`\`); never rely on ephemeral in-memory globals across hibernation wakeups.
3. **Realtime, Scheduling & Workflows:** Route WebSocket/HTTP traffic via \`routeAgentRequest(request, env)\`, schedule delayed/cron jobs with \`this.schedule(...)\`, and delegate multi-step durable retries to Cloudflare Workflows.
4. **MCP & Tool Safety:** Validate tool input schemas before execution, keep LLM/API keys in Worker secrets (\`env.*\`), and verify exact SDK signatures in [references/upstream-full.md](references/upstream-full.md) before editing.

> **Deep Reference:** Complete \`Agent\` class APIs, React \`useAgent\` client hooks, MCP integration, and Wrangler config templates are in [references/upstream-full.md](references/upstream-full.md).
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

> **Deep Reference:** Full official Google Angular CLI rules, SSR/hydration, Aria headless patterns, and reference map are in [references/upstream-full.md](references/upstream-full.md).
`,
}

const CURATED_SKILLS = [
  {
    "id": "static-brainstorming",
    "slug": "brainstorming",
    "name": "Brainstorming",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "ideation",
      "spec",
      "design-doc"
    ],
    "conflictsWith": [
      "grill-me"
    ],
    "summary": "Clarify spec & design before coding",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/brainstorming",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/scripts",
    "scriptFiles": [
      "frame-template.html",
      "helper.js",
      "server.cjs",
      "start-server.sh",
      "stop-server.sh"
    ],
    "trigger": "Ý tưởng/yêu cầu còn mơ hồ: làm rõ spec, kiến trúc và trade-off trước khi code.",
    "description": "Turns rough ideas into clear designs and specs through structured questions and trade-off exploration.",
    "tags": [
      "superpowers",
      "design",
      "spec"
    ]
  },
  {
    "id": "static-grill-me",
    "slug": "grill-me",
    "name": "Grill Me",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "grill",
      "decisions",
      "interview"
    ],
    "conflictsWith": [
      "brainstorming"
    ],
    "summary": "Interview to lock down spec",
    "repoUrl": "https://github.com/mattpocock/skills/tree/main/skills/productivity/grilling",
    "skillMdUrl": "https://raw.githubusercontent.com/mattpocock/skills/main/skills/productivity/grilling/SKILL.md",
    "trigger": "Cần hỏi ngược từng nhánh quyết định để khóa chặt thiết kế/plan trước khi triển khai.",
    "description": "Relentless decision-tree interview to resolve ambiguities and edge cases before implementation.",
    "tags": [
      "mattpocock",
      "planning",
      "requirements"
    ]
  },
  {
    "id": "static-writing-plans",
    "slug": "writing-plans",
    "name": "Writing Plans",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "plan",
      "tasks",
      "slices",
      "roadmap"
    ],
    "conflictsWith": [],
    "summary": "Break design into vertical verifiable tasks",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/writing-plans",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/writing-plans/SKILL.md",
    "trigger": "Đã chốt thiết kế: tách thành plan từng bước nhỏ kèm đường dẫn file và lệnh verify.",
    "description": "Breaks approved designs into bite-sized, verifiable implementation tasks with exact file paths and checks.",
    "tags": [
      "superpowers",
      "planning",
      "tasks"
    ]
  },
  {
    "id": "static-subagent-driven-development",
    "slug": "subagent-driven-development",
    "name": "Subagent Dev",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "subagents",
      "parallel",
      "multi-task",
      "fan-out"
    ],
    "conflictsWith": [
      "executing-plans"
    ],
    "summary": "Run parallel/isolated task subagents with gates",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/subagent-driven-development",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/subagent-driven-development/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/subagent-driven-development/scripts",
    "scriptFiles": [
      "review-package",
      "sdd-repo",
      "sdd-workspace",
      "task-brief"
    ],
    "trigger": "Thực thi plan nhiều task độc lập song song bằng subagent có vòng review.",
    "description": "Executes independent plan tasks via specialized subagents with spec and quality review gates.",
    "tags": [
      "superpowers",
      "subagents",
      "execution"
    ]
  },
  {
    "id": "static-verification-before-completion",
    "slug": "verification-before-completion",
    "name": "Verify Done",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "verify",
      "build-check",
      "typecheck",
      "done-gate"
    ],
    "conflictsWith": [],
    "summary": "Run build, typecheck & tests before done",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/verification-before-completion",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/verification-before-completion/SKILL.md",
    "trigger": "Trước khi báo hoàn thành/commit/PR: buộc chạy lệnh build/test thật và kiểm chứng output.",
    "description": "Enforces running real build, lint, and test commands and reading actual output before claiming success.",
    "tags": [
      "superpowers",
      "verification",
      "quality"
    ]
  },
  {
    "id": "static-executing-plans",
    "slug": "executing-plans",
    "name": "Execute Plans",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "exec-plan",
      "inline",
      "milestones"
    ],
    "conflictsWith": [
      "subagent-driven-development"
    ],
    "summary": "Run plan tasks inline with verify gate",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/executing-plans",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/executing-plans/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/executing-plans/scripts",
    "scriptFiles": [
      "task-start",
      "task-done"
    ],
    "trigger": "Thực thi plan từng task tuần tự ngay trong phiên hiện tại kèm checkpoints.",
    "description": "Executes written plans inline step-by-step with task scripts and verification gates.",
    "tags": [
      "superpowers",
      "planning",
      "execution"
    ]
  },
  {
    "id": "static-using-git-worktrees",
    "slug": "using-git-worktrees",
    "name": "Git Worktrees",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "worktree",
      "branch",
      "isolation"
    ],
    "conflictsWith": [],
    "summary": "Isolate feature work in git worktrees",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/using-git-worktrees",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/using-git-worktrees/SKILL.md",
    "trigger": "Tạo git worktree cô lập sạch sẽ kèm verify test baseline trước khi code.",
    "description": "Creates isolated git worktrees safely and verifies baseline test cleanliness.",
    "tags": [
      "superpowers",
      "git",
      "worktree"
    ]
  },
  {
    "id": "static-finishing-a-development-branch",
    "slug": "finishing-a-development-branch",
    "name": "Finish Branch",
    "category": "Workflow & Planning",
    "profile": "core",
    "triggers": [
      "merge",
      "pr-ready",
      "cleanup"
    ],
    "conflictsWith": [],
    "summary": "Guide merge/PR/cleanup after task done",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/finishing-a-development-branch",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/finishing-a-development-branch/SKILL.md",
    "trigger": "Hoàn tất branch dev: kiểm tra test và chọn merge, tạo PR, giữ hoặc dọn worktree.",
    "description": "Structured branch completion workflow guiding merge, PR, or worktree cleanup options.",
    "tags": [
      "superpowers",
      "git",
      "branch"
    ]
  },
  {
    "id": "static-karpathy-guidelines",
    "slug": "karpathy-guidelines",
    "name": "Karpathy Rules",
    "category": "Engineering & Architecture",
    "profile": "core",
    "triggers": [
      "surgical",
      "refactor",
      "simplicity"
    ],
    "conflictsWith": [
      "ponytail"
    ],
    "summary": "Surgical diffs & verifiable goals",
    "repoUrl": "https://github.com/multica-ai/andrej-karpathy-skills",
    "skillMdUrl": "https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/skills/karpathy-guidelines/SKILL.md",
    "trigger": "Viết, sửa hoặc refactor code: giữ diff tối giản (surgical), nêu giả định, tránh over-engineer.",
    "description": "Behavioral guardrails derived from Andrej Karpathy observations on LLM coding pitfalls: think first, stay surgical, verify.",
    "tags": [
      "karpathy",
      "surgical",
      "simplicity"
    ]
  },
  {
    "id": "static-mattpocock-tdd",
    "slug": "mattpocock-tdd",
    "name": "Real-World TDD",
    "category": "Engineering & Architecture",
    "profile": "core",
    "triggers": [
      "tdd",
      "unit-test",
      "red-green"
    ],
    "conflictsWith": [],
    "summary": "Vertical-slice Red-Green-Refactor",
    "repoUrl": "https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd",
    "skillMdUrl": "https://raw.githubusercontent.com/mattpocock/skills/main/skills/engineering/tdd/SKILL.md",
    "trigger": "Xây feature hoặc fix bug theo vertical-slice TDD (Red-Green-Refactor tại public seam).",
    "description": "Vertical-slice Test-Driven Development workflow from mattpocock/skills: Red-Green-Refactor without speculative boilerplate.",
    "tags": [
      "tdd",
      "testing",
      "mattpocock"
    ]
  },
  {
    "id": "static-systematic-debugging",
    "slug": "systematic-debugging",
    "name": "Sys Debugging",
    "category": "Engineering & Architecture",
    "profile": "core",
    "triggers": [
      "bug",
      "debug",
      "root-cause",
      "repro"
    ],
    "conflictsWith": [],
    "summary": "Reproduce & isolate root cause before fixing",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/systematic-debugging",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/systematic-debugging/SKILL.md",
    "trigger": "Gặp bug, test fail hoặc lỗi production: truy tìm root cause trước khi sửa code.",
    "description": "Root-cause investigation workflow: reproduce reliably, isolate variables, form hypotheses, verify fixes.",
    "tags": [
      "debugging",
      "root-cause",
      "superpowers"
    ]
  },
  {
    "id": "static-codebase-design",
    "slug": "codebase-design",
    "name": "Codebase Design",
    "category": "Engineering & Architecture",
    "profile": "core",
    "triggers": [
      "modules",
      "seams",
      "coupling",
      "arch-refactor"
    ],
    "conflictsWith": [],
    "summary": "Deep modules, clean seams & decoupling",
    "repoUrl": "https://github.com/mattpocock/skills/tree/main/skills/engineering/codebase-design",
    "skillMdUrl": "https://raw.githubusercontent.com/mattpocock/skills/main/skills/engineering/codebase-design/SKILL.md",
    "trigger": "Thiết kế độ sâu module, public interface, seam/adapter khi tạo hoặc tách module mới.",
    "description": "Shared vocabulary and design principles for deep modules, seams, adapters, leverage, and locality.",
    "tags": [
      "architecture",
      "modules",
      "mattpocock"
    ]
  },
  {
    "id": "static-caveman",
    "slug": "caveman",
    "name": "Caveman Mode",
    "category": "Engineering & Architecture",
    "profile": "optional-style",
    "triggers": [
      "caveman",
      "terse",
      "token-saving"
    ],
    "conflictsWith": [
      "ponytail"
    ],
    "summary": "Opt-in terse prose saving tokens",
    "repoUrl": "https://github.com/JuliusBrussee/caveman",
    "skillMdUrl": "https://raw.githubusercontent.com/JuliusBrussee/caveman/main/skills/caveman/SKILL.md",
    "trigger": "Cần giảm token trả lời: phản hồi siêu cô đọng nhưng giữ nguyên văn code, path và log lỗi.",
    "description": "Ultra-terse communication mode cutting filler tokens while keeping code, paths, and commands 100% verbatim.",
    "tags": [
      "tokens",
      "concise",
      "caveman"
    ]
  },
  {
    "id": "static-ponytail",
    "slug": "ponytail",
    "name": "Ponytail YAGNI",
    "category": "Engineering & Architecture",
    "profile": "optional-style",
    "triggers": [
      "ponytail",
      "yagni",
      "minimal"
    ],
    "conflictsWith": [
      "caveman",
      "karpathy-guidelines"
    ],
    "summary": "Opt-in YAGNI reuse-first coding",
    "repoUrl": "https://github.com/DietrichGebert/ponytail",
    "skillMdUrl": "https://raw.githubusercontent.com/DietrichGebert/ponytail/main/skills/ponytail/SKILL.md",
    "trigger": "Chống over-engineering (YAGNI): ưu tiên giải pháp ngắn nhất, tận dụng stdlib & helper sẵn có.",
    "description": "Minimalist senior-engineer discipline: YAGNI, reuse existing utilities, avoid speculative abstractions.",
    "tags": [
      "yagni",
      "minimal",
      "ponytail"
    ]
  },
  {
    "id": "static-caveman-commit",
    "slug": "caveman-commit",
    "name": "Caveman Commit",
    "category": "Engineering & Architecture",
    "profile": "optional-style",
    "triggers": [
      "commit-msg",
      "git",
      "commit"
    ],
    "conflictsWith": [],
    "summary": "Concise commits <=50 chars",
    "repoUrl": "https://github.com/JuliusBrussee/caveman/tree/main/skills/caveman-commit",
    "skillMdUrl": "https://raw.githubusercontent.com/JuliusBrussee/caveman/main/skills/caveman-commit/SKILL.md",
    "trigger": "Viết commit message theo Conventional Commits cực gọn (<=50 ký tự), giữ nguyên ý định và lý do.",
    "description": "Ultra-compressed Conventional Commits generator preserving intent and reasoning.",
    "tags": [
      "caveman",
      "git",
      "commit"
    ]
  },
  {
    "id": "static-caveman-compress",
    "slug": "caveman-compress",
    "name": "Caveman Compress",
    "category": "Engineering & Architecture",
    "profile": "optional-style",
    "triggers": [
      "compress",
      "memory",
      "docs"
    ],
    "conflictsWith": [],
    "summary": "Compress memory/docs for tokens",
    "repoUrl": "https://github.com/JuliusBrussee/caveman/tree/main/skills/caveman-compress",
    "skillMdUrl": "https://raw.githubusercontent.com/JuliusBrussee/caveman/main/skills/caveman-compress/SKILL.md",
    "trigger": "Nén file memory/docs (AGENTS.md, CLAUDE.md, notes) để giảm input token mà giữ nguyên kỹ thuật.",
    "description": "Compresses natural-language memory and rules files into caveman format while preserving technical substance.",
    "tags": [
      "caveman",
      "tokens",
      "memory"
    ]
  },
  {
    "id": "static-modern-python",
    "slug": "modern-python",
    "name": "Modern Python",
    "category": "Engineering & Architecture",
    "profile": "stack-specific",
    "stack": "python",
    "triggers": [
      "python",
      "uv",
      "ruff"
    ],
    "conflictsWith": [],
    "summary": "Python tooling via uv, ruff, ty, pytest",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/modern-python",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/modern-python/skills/modern-python/SKILL.md",
    "trigger": "Khởi tạo hoặc nâng cấp code Python hiện đại với uv, ruff, ty và pytest.",
    "description": "Modern Python project conventions using uv, ruff, strict typing, and pytest.",
    "tags": [
      "trailofbits",
      "python",
      "uv",
      "ruff"
    ]
  },
  {
    "id": "static-mattpocock-domain-modeling",
    "slug": "mattpocock-domain-modeling",
    "name": "Domain Model",
    "category": "Architecture, Perf & Observability",
    "profile": "core",
    "triggers": [
      "domain",
      "types",
      "invariants"
    ],
    "conflictsWith": [],
    "summary": "Make illegal states unrepresentable",
    "repoUrl": "https://github.com/mattpocock/skills/tree/main/skills/engineering/domain-modeling",
    "skillMdUrl": "https://raw.githubusercontent.com/mattpocock/skills/main/skills/engineering/domain-modeling/SKILL.md",
    "trigger": "Thiết kế kiểu dữ liệu domain chặt chẽ để loại bỏ trạng thái bất hợp lệ ngay từ type system.",
    "description": "Domain modeling patterns making illegal states unrepresentable via discriminated unions and types.",
    "tags": [
      "mattpocock",
      "domain",
      "types",
      "architecture"
    ]
  },
  {
    "id": "static-addy-performance-optimization",
    "slug": "addy-performance-optimization",
    "name": "Perf Optimize",
    "category": "Architecture, Perf & Observability",
    "profile": "core",
    "triggers": [
      "latency",
      "bottleneck",
      "profiling"
    ],
    "conflictsWith": [],
    "summary": "Measure-first CWV, CPU & SQL perf loop",
    "repoUrl": "https://github.com/addyosmani/agent-skills/tree/main/skills/performance-optimization",
    "skillMdUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/performance-optimization/SKILL.md",
    "trigger": "Đo baseline, khoanh vùng bottleneck (CPU, bundle, SQL N+1, CWV) và verify trước khi giữ fix.",
    "description": "Addy Osmani measure-first performance optimization workflow across frontend, backend, and DB.",
    "tags": [
      "addyosmani",
      "performance",
      "profiling"
    ]
  },
  {
    "id": "static-addy-observability",
    "slug": "addy-observability",
    "name": "Observability",
    "category": "Architecture, Perf & Observability",
    "profile": "stack-specific",
    "stack": "observability",
    "triggers": [
      "logging",
      "metrics",
      "tracing"
    ],
    "conflictsWith": [],
    "summary": "Structured logs, RED metrics & OTel traces",
    "repoUrl": "https://github.com/addyosmani/agent-skills/tree/main/skills/observability-and-instrumentation",
    "skillMdUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/observability-and-instrumentation/SKILL.md",
    "trigger": "Bổ sung structured JSON logging, metrics, distributed tracing & alerting cho production.",
    "description": "Production observability and OpenTelemetry instrumentation standards.",
    "tags": [
      "addyosmani",
      "observability",
      "telemetry"
    ]
  },
  {
    "id": "static-addy-deprecation-migration",
    "slug": "addy-deprecation-migration",
    "name": "Safe Migration",
    "category": "Architecture, Perf & Observability",
    "profile": "core",
    "triggers": [
      "migration",
      "deprecation",
      "strangler"
    ],
    "conflictsWith": [],
    "summary": "Zero-downtime Expand-Contract migrations",
    "repoUrl": "https://github.com/addyosmani/agent-skills/tree/main/skills/deprecation-and-migration",
    "skillMdUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/deprecation-and-migration/SKILL.md",
    "trigger": "Nâng cấp DB schema hoặc thay thế hệ thống cũ không downtime (Expand-Contract / Strangler Fig).",
    "description": "Zero-downtime schema/API migration and deprecation playbook.",
    "tags": [
      "addyosmani",
      "migration",
      "architecture"
    ]
  },
  {
    "id": "static-addy-constraint-driven-dev",
    "slug": "addy-constraint-driven-dev",
    "name": "Quality Gates",
    "category": "Architecture, Perf & Observability",
    "profile": "core",
    "triggers": [
      "constraints",
      "quality-bar",
      "ratchet"
    ],
    "conflictsWith": [],
    "summary": "Enforce CONSTRAINTS.md quality ratchets",
    "repoUrl": "https://github.com/addyosmani/agent-skills/tree/main/skills/constraint-driven-development",
    "skillMdUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/constraint-driven-development/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/constraint-driven-development/scripts",
    "scriptFiles": [
      "quality-gate.mjs"
    ],
    "trigger": "Khóa chuẩn chất lượng dự án (CONSTRAINTS.md), chặn agent tự thêm @ts-ignore hoặc skip test.",
    "description": "Codifies quality bars in CONSTRAINTS.md and runs quality-gate.mjs against regressions.",
    "tags": [
      "addyosmani",
      "quality",
      "constraints",
      "scripts"
    ]
  },
  {
    "id": "static-archify-test-value",
    "slug": "archify-test-value",
    "name": "Test Value",
    "category": "Architecture, Perf & Observability",
    "profile": "core",
    "triggers": [
      "test-audit",
      "flaky",
      "test-roi"
    ],
    "conflictsWith": [],
    "summary": "Audit test suite ROI & prune brittle mocks",
    "repoUrl": "https://github.com/tt-a1i/archify/tree/main/.agents/skills/test-value",
    "skillMdUrl": "https://raw.githubusercontent.com/tt-a1i/archify/main/.agents/skills/test-value/SKILL.md",
    "trigger": "Đánh giá chất lượng bộ test: tìm test giả tạo bám mock thừa và bổ sung test bắt bug thật.",
    "description": "Evaluates test suite bug-catching signal versus brittle mock maintenance cost.",
    "tags": [
      "archify",
      "testing",
      "quality"
    ]
  },
  {
    "id": "static-requesting-code-review",
    "slug": "requesting-code-review",
    "name": "Code Review",
    "category": "Code Review & Security",
    "profile": "core",
    "triggers": [
      "code-review",
      "pre-merge",
      "diff"
    ],
    "conflictsWith": [
      "caveman-review",
      "ponytail-review"
    ],
    "summary": "Review diff vs spec & boundaries",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/requesting-code-review",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/requesting-code-review/SKILL.md",
    "trigger": "Review diff trước khi merge: đối chiếu spec, edge case, trust boundary và chất lượng code.",
    "description": "Reviews diffs against requirements, security boundaries, and maintainability before merging.",
    "tags": [
      "review",
      "diff",
      "superpowers"
    ]
  },
  {
    "id": "static-differential-review",
    "slug": "differential-review",
    "name": "Diff Review",
    "category": "Code Review & Security",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "security-pr",
      "diff-audit",
      "regression"
    ],
    "conflictsWith": [],
    "summary": "Security PR audit & blast radius",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/differential-review",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/differential-review/skills/differential-review/SKILL.md",
    "trigger": "Audit bảo mật trên PR/commit diff: phát hiện regression, lỗ hổng logic và thay đổi rủi ro.",
    "description": "Security-focused differential code review of PRs and commits using blast-radius and git history analysis.",
    "tags": [
      "trailofbits",
      "security",
      "pr-review"
    ]
  },
  {
    "id": "static-audit-context-building",
    "slug": "audit-context-building",
    "name": "Audit Context",
    "category": "Code Review & Security",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "security-audit",
      "trust-boundary",
      "audit-context"
    ],
    "conflictsWith": [
      "openai-security-threat-model"
    ],
    "summary": "Map invariants & trust boundaries",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/audit-context-building",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/audit-context-building/skills/audit-context-building/SKILL.md",
    "trigger": "Phân tích sâu kiến trúc & invariant bảo mật của codebase lớn trước khi audit hoặc sửa lớn.",
    "description": "Line-by-line architectural context building, invariants mapping, and trust-boundary analysis.",
    "tags": [
      "trailofbits",
      "audit",
      "invariants"
    ]
  },
  {
    "id": "static-static-analysis-semgrep",
    "slug": "static-analysis-semgrep",
    "name": "Semgrep SAST",
    "category": "Code Review & Security",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "semgrep",
      "sast-rules",
      "taint"
    ],
    "conflictsWith": [],
    "summary": "Semgrep SAST scans with SARIF",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/static-analysis/skills/semgrep",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/static-analysis/skills/semgrep/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/static-analysis/skills/semgrep/scripts",
    "scriptFiles": [
      "run-scans.sh",
      "merge_sarif.py"
    ],
    "trigger": "Quét lỗ hổng tĩnh (SAST) bằng Semgrep, viết/chạy rule phát hiện anti-pattern bảo mật.",
    "description": "Static analysis workflows with Semgrep for vulnerability scanning, taint tracking, and custom rules.",
    "tags": [
      "trailofbits",
      "semgrep",
      "sast"
    ]
  },
  {
    "id": "static-rust-review",
    "slug": "rust-review",
    "name": "Rust Review",
    "category": "Code Review & Security",
    "profile": "stack-specific",
    "stack": "rust",
    "triggers": [
      "rust",
      "unsafe",
      "ffi"
    ],
    "conflictsWith": [],
    "summary": "Rust unsafe, FFI, concurrency audit",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/rust-review",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/rust-review/skills/rust-review/SKILL.md",
    "trigger": "Review code Rust/WASM: kiểm tra unsafe, panic, integer overflow, memory và concurrency.",
    "description": "Security and reliability review playbook for Rust codebases, unsafe blocks, and WASM boundaries.",
    "tags": [
      "trailofbits",
      "rust",
      "security"
    ]
  },
  {
    "id": "static-caveman-review",
    "slug": "caveman-review",
    "name": "Caveman Review",
    "category": "Code Review & Security",
    "profile": "optional-style",
    "triggers": [
      "caveman-review",
      "pr",
      "1-line"
    ],
    "conflictsWith": [
      "requesting-code-review",
      "ponytail-review"
    ],
    "summary": "Opt-in 1-line PR review comments",
    "repoUrl": "https://github.com/JuliusBrussee/caveman/tree/main/skills/caveman-review",
    "skillMdUrl": "https://raw.githubusercontent.com/JuliusBrussee/caveman/main/skills/caveman-review/SKILL.md",
    "trigger": "Review PR/diff siêu ngắn: mỗi nhận xét 1 dòng (vị trí, lỗi, cách sửa) giữ trọn tín hiệu.",
    "description": "Ultra-compressed 1-line PR and diff code review feedback.",
    "tags": [
      "caveman",
      "review",
      "pr"
    ]
  },
  {
    "id": "static-ponytail-review",
    "slug": "ponytail-review",
    "name": "Ponytail Review",
    "category": "Code Review & Security",
    "profile": "optional-style",
    "triggers": [
      "ponytail-review",
      "bloat",
      "simplify"
    ],
    "conflictsWith": [
      "requesting-code-review",
      "caveman-review"
    ],
    "summary": "Opt-in PR & repo review hunting bloat",
    "repoUrl": "https://github.com/DietrichGebert/ponytail/tree/main/skills/ponytail-review",
    "skillMdUrl": "https://raw.githubusercontent.com/DietrichGebert/ponytail/main/skills/ponytail-review/SKILL.md",
    "trigger": "Review diff chuyên săn over-engineering: chỉ ra code thừa, abstraction dư và hàm stdlib thay thế.",
    "description": "Code review hunting over-engineering, reinvented stdlib, and speculative abstractions.",
    "tags": [
      "ponytail",
      "review",
      "yagni"
    ]
  },
  {
    "id": "static-receiving-code-review",
    "slug": "receiving-code-review",
    "name": "Handle Review",
    "category": "Code Review & Security",
    "profile": "core",
    "triggers": [
      "pr-feedback",
      "review-fix",
      "review-reply"
    ],
    "conflictsWith": [
      "gh-address-comments"
    ],
    "summary": "Verify PR comments before patching",
    "repoUrl": "https://github.com/obra/superpowers/tree/main/skills/receiving-code-review",
    "skillMdUrl": "https://raw.githubusercontent.com/obra/superpowers/main/skills/receiving-code-review/SKILL.md",
    "trigger": "Nhận feedback review PR: kiểm chứng kỹ thuật trước khi sửa, tránh mù quáng nghe theo.",
    "description": "Technical rigor protocol for evaluating and applying incoming code review feedback.",
    "tags": [
      "superpowers",
      "code-review",
      "pr"
    ]
  },
  {
    "id": "static-ecc-change-impact",
    "slug": "ecc-change-impact",
    "name": "Change Impact",
    "category": "Code Review & Security",
    "profile": "core",
    "triggers": [
      "blast-radius",
      "callers",
      "breaking"
    ],
    "conflictsWith": [],
    "summary": "Trace downstream callers & breaking risk",
    "repoUrl": "https://github.com/affaan-m/ECC/tree/main/.agents/skills/change-impact",
    "skillMdUrl": "https://raw.githubusercontent.com/affaan-m/ECC/main/.agents/skills/change-impact/SKILL.md",
    "trigger": "Đánh giá blast radius (callers, schema, API contract, tests) trước/sau khi sửa module dùng chung.",
    "description": "Analyzes downstream blast radius, contract compatibility, and regression risk of code changes.",
    "tags": [
      "ecc",
      "review",
      "impact"
    ]
  },
  {
    "id": "static-angular-developer",
    "slug": "angular-developer",
    "name": "Angular Signals",
    "category": "Frontend & UI Craft",
    "profile": "stack-specific",
    "stack": "angular",
    "triggers": [
      "angular",
      "signals",
      "ng-standalone",
      "rxjs"
    ],
    "conflictsWith": [
      "vercel-react-best-practices",
      "vercel-composition-patterns"
    ],
    "summary": "Official Google Angular Signals, Standalone & OnPush",
    "repoUrl": "https://github.com/angular/skills/tree/main/angular-developer",
    "skillMdUrl": "https://raw.githubusercontent.com/angular/skills/main/angular-developer/SKILL.md",
    "trigger": "Xây dựng/tối ưu Angular hiện đại (v17–v21+): Standalone, OnPush, Signals, inject(), @if/@for, Typed Forms & Lazy Routing.",
    "description": "Official Google Angular developer guidelines covering Signals, Standalone Components, OnPush, inject(), built-in control flow, forms, and routing.",
    "tags": [
      "angular",
      "signals",
      "google",
      "frontend"
    ]
  },
  {
    "id": "static-vercel-react-best-practices",
    "slug": "vercel-react-best-practices",
    "name": "React Perf",
    "category": "Frontend & UI Craft",
    "profile": "stack-specific",
    "stack": "react",
    "triggers": [
      "react",
      "nextjs",
      "bundle"
    ],
    "conflictsWith": [
      "angular-developer"
    ],
    "summary": "Fix React waterfalls & re-renders",
    "repoUrl": "https://github.com/vercel-labs/agent-skills/tree/main/skills/react-best-practices",
    "skillMdUrl": "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/react-best-practices/SKILL.md",
    "trigger": "Tối ưu React/Next.js: loại bỏ waterfall, giảm bundle size, tối ưu re-render & RSC.",
    "description": "Vercel Engineering React & Next.js performance playbook: eliminating waterfalls, bundle splitting, and re-render hygiene.",
    "tags": [
      "react",
      "nextjs",
      "vercel",
      "performance"
    ]
  },
  {
    "id": "static-vercel-composition-patterns",
    "slug": "vercel-composition-patterns",
    "name": "React Patterns",
    "category": "Frontend & UI Craft",
    "profile": "stack-specific",
    "stack": "react",
    "triggers": [
      "compound",
      "react-props",
      "components"
    ],
    "conflictsWith": [
      "angular-developer"
    ],
    "summary": "Compound React component patterns",
    "repoUrl": "https://github.com/vercel-labs/agent-skills/tree/main/skills/composition-patterns",
    "skillMdUrl": "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/composition-patterns/SKILL.md",
    "trigger": "Thiết kế React component tái sử dụng: compound components, tránh phình to boolean props.",
    "description": "Scalable React component composition patterns using compound components, context state, and explicit variants.",
    "tags": [
      "react",
      "components",
      "vercel"
    ]
  },
  {
    "id": "static-vercel-optimize",
    "slug": "vercel-optimize",
    "name": "Vercel Optimize",
    "category": "Frontend & UI Craft",
    "profile": "stack-specific",
    "stack": "vercel",
    "triggers": [
      "vercel-cost",
      "cwv",
      "isr-cache"
    ],
    "conflictsWith": [
      "cloudflare-web-perf"
    ],
    "summary": "Metric-backed Vercel cost & CWV audit",
    "repoUrl": "https://github.com/vercel-labs/agent-skills/tree/main/skills/vercel-optimize",
    "skillMdUrl": "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/vercel-optimize/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/vercel-optimize/scripts",
    "scriptFiles": [
      "budget-summary.mjs",
      "build-docs.mjs",
      "check-citations.mjs",
      "check-docs-fresh.mjs",
      "collect-signals.mjs",
      "collect-sub-agent-outputs.mjs",
      "deep-dive.mjs",
      "gate-investigations.mjs",
      "merge-signals.mjs",
      "prepare-investigation-brief.mjs",
      "reconcile-candidates.mjs",
      "render-report.mjs",
      "scan-codebase.mjs",
      "verify-and-regen.mjs",
      "verify-finding.mjs"
    ],
    "trigger": "Tối ưu chi phí Vercel, caching, ISR, Function Invocations & Core Web Vitals dựa trên metrics.",
    "description": "Metric-backed Vercel cost and performance audit pipeline using bundled .mjs signal scanners.",
    "tags": [
      "vercel",
      "performance",
      "cwv",
      "scripts"
    ]
  },
  {
    "id": "static-cloudflare-web-perf",
    "slug": "cloudflare-web-perf",
    "name": "CF Web Perf",
    "category": "Frontend & UI Craft",
    "profile": "stack-specific",
    "stack": "cloudflare",
    "triggers": [
      "lighthouse",
      "ttfb",
      "edge-cache"
    ],
    "conflictsWith": [
      "vercel-optimize"
    ],
    "summary": "Audit TTFB, edge caching & CWV scores",
    "repoUrl": "https://github.com/cloudflare/skills/tree/main/skills/web-perf",
    "skillMdUrl": "https://raw.githubusercontent.com/cloudflare/skills/main/skills/web-perf/SKILL.md",
    "trigger": "Chẩn đoán và tối ưu TTFB, HTTP caching headers, LCP/INP/CLS và điểm Lighthouse.",
    "description": "Cloudflare web performance diagnostic and Core Web Vitals optimization playbook.",
    "tags": [
      "cloudflare",
      "performance",
      "cwv"
    ]
  },
  {
    "id": "static-anthropic-frontend-design",
    "slug": "anthropic-frontend-design",
    "name": "Frontend UI",
    "category": "UI Craft & Design Systems",
    "profile": "stack-specific",
    "stack": "ui",
    "triggers": [
      "new-ui",
      "typography",
      "layout"
    ],
    "conflictsWith": [
      "taste-skill"
    ],
    "summary": "Craft bold new UI & typography",
    "repoUrl": "https://github.com/anthropics/skills/tree/main/skills/frontend-design",
    "skillMdUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md",
    "trigger": "Xây giao diện web mới hoặc redesign có cá tính thẩm mỹ rõ ràng, tránh template AI mặc định.",
    "description": "Official Anthropic frontend-design skill for distinctive typography, bold visual hierarchy, and production-grade UI polish.",
    "tags": [
      "anthropic",
      "frontend",
      "design"
    ]
  },
  {
    "id": "static-emil-design-eng",
    "slug": "emil-design-eng",
    "name": "Design Eng",
    "category": "UI Craft & Design Systems",
    "profile": "stack-specific",
    "stack": "ui",
    "triggers": [
      "animation",
      "springs",
      "easing"
    ],
    "conflictsWith": [],
    "summary": "UI motion curves & <300ms polish",
    "repoUrl": "https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng",
    "skillMdUrl": "https://raw.githubusercontent.com/emilkowalski/skills/main/skills/emil-design-eng/SKILL.md",
    "trigger": "Tinh chỉnh micro-interaction, animation 60fps và chi tiết design engineering trên UI.",
    "description": "High-craft UI motion, tactile interactions, and design engineering heuristics from Emil Kowalski.",
    "tags": [
      "animation",
      "motion",
      "ui-craft"
    ]
  },
  {
    "id": "static-ui-ux-pro-max",
    "slug": "ui-ux-pro-max",
    "name": "UI/UX Pro Max",
    "category": "UI Craft & Design Systems",
    "profile": "stack-specific",
    "stack": "ui",
    "triggers": [
      "design-system",
      "design-tokens",
      "palettes",
      "ui-ux"
    ],
    "conflictsWith": [],
    "summary": "Semantic UI tokens, palettes & UX rules",
    "repoUrl": "https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/main/.claude/skills/ui-ux-pro-max",
    "skillMdUrl": "https://raw.githubusercontent.com/nextlevelbuilder/ui-ux-pro-max-skill/main/.claude/skills/ui-ux-pro-max/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/nextlevelbuilder/ui-ux-pro-max-skill/main/.claude/skills/ui-ux-pro-max/scripts",
    "scriptFiles": [
      "core.py",
      "design_system.py",
      "preview.py",
      "reasoning_contract.py",
      "search.py",
      "validate_data.py"
    ],
    "trigger": "Tra cứu bảng màu, cặp font, design tokens và 140+ UX guidelines cho web/mobile/desktop.",
    "description": "Design intelligence toolkit with Python scripts for palettes, font pairings, and UX rules.",
    "tags": [
      "ui-ux",
      "design-system",
      "frontend",
      "scripts"
    ]
  },
  {
    "id": "static-taste-skill",
    "slug": "taste-skill",
    "name": "Taste UI",
    "category": "UI Craft & Design Systems",
    "profile": "stack-specific",
    "stack": "ui",
    "triggers": [
      "art-direction",
      "copy-lint",
      "taste"
    ],
    "conflictsWith": [
      "anthropic-frontend-design"
    ],
    "summary": "Art direction & UI copy/visual gate scripts",
    "repoUrl": "https://github.com/Leonxlnx/taste-skill/tree/main/skills/taste-skill",
    "skillMdUrl": "https://raw.githubusercontent.com/Leonxlnx/taste-skill/main/skills/taste-skill/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/Leonxlnx/taste-skill/main/skills/taste-skill/scripts",
    "scriptFiles": [
      "copy-lint.mjs",
      "effects.mjs",
      "gate.mjs",
      "icons.mjs",
      "moments.mjs",
      "perf.mjs",
      "shoot.mjs",
      "start.mjs"
    ],
    "trigger": "Định hướng thẩm mỹ UI theo đúng ngành sản phẩm, chạy script lint copy/icon/gate chống giao diện AI rập khuôn.",
    "description": "Frontend art-direction rules with .mjs copy-lint, icon, performance, and visual gate scripts.",
    "tags": [
      "taste",
      "frontend",
      "ui",
      "scripts"
    ]
  },
  {
    "id": "static-addy-accessibility-engineering",
    "slug": "addy-accessibility-engineering",
    "name": "A11y Eng",
    "category": "UI Craft & Design Systems",
    "profile": "stack-specific",
    "stack": "ui",
    "triggers": [
      "a11y",
      "wcag",
      "aria",
      "keyboard-nav"
    ],
    "conflictsWith": [],
    "summary": "WCAG semantic HTML, ARIA & keyboard audit",
    "repoUrl": "https://github.com/addyosmani/agent-skills/tree/main/skills/accessibility-engineering",
    "skillMdUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/accessibility-engineering/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/accessibility-engineering/scripts",
    "scriptFiles": [
      "audit-a11y.sh"
    ],
    "trigger": "Kiểm tra và sửa lỗi accessibility (WCAG AA, ARIA, focus trap, screen reader, contrast).",
    "description": "WCAG accessibility engineering guide with automated audit-a11y.sh script.",
    "tags": [
      "addyosmani",
      "a11y",
      "wcag",
      "scripts"
    ]
  },
  {
    "id": "static-cloudflare-workers-best-practices",
    "slug": "cloudflare-workers-best-practices",
    "name": "CF Workers",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "cloudflare",
    "triggers": [
      "workers",
      "wrangler",
      "d1-r2"
    ],
    "conflictsWith": [],
    "summary": "CF Workers, D1/R2, Wrangler rules",
    "repoUrl": "https://github.com/cloudflare/skills/tree/main/skills/workers-best-practices",
    "skillMdUrl": "https://raw.githubusercontent.com/cloudflare/skills/main/skills/workers-best-practices/SKILL.md",
    "trigger": "Viết/review Cloudflare Workers: bindings, D1/R2, streaming, bảo mật & Wrangler config.",
    "description": "Official Cloudflare Workers production guidance covering bindings, D1/R2 patterns, streaming, security, and Wrangler config.",
    "tags": [
      "cloudflare",
      "workers",
      "d1",
      "r2"
    ]
  },
  {
    "id": "static-cloudflare-durable-objects",
    "slug": "cloudflare-durable-objects",
    "name": "Durable Objects",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "cloudflare",
    "triggers": [
      "durable-objects",
      "ws-do",
      "sqlite-do"
    ],
    "conflictsWith": [],
    "summary": "Stateful Durable Objects & WS",
    "repoUrl": "https://github.com/cloudflare/skills/tree/main/skills/durable-objects",
    "skillMdUrl": "https://raw.githubusercontent.com/cloudflare/skills/main/skills/durable-objects/SKILL.md",
    "trigger": "Xây state bền vững, WebSocket realtime hoặc coordination bằng Cloudflare Durable Objects.",
    "description": "Patterns for stateful Cloudflare Durable Objects, SQLite storage, alarms, and WebSocket hibernation.",
    "tags": [
      "cloudflare",
      "durable-objects",
      "websocket"
    ]
  },
  {
    "id": "static-better-auth-best-practices",
    "slug": "better-auth-best-practices",
    "name": "Better Auth",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "auth",
    "triggers": [
      "auth",
      "jwt",
      "oauth",
      "rbac"
    ],
    "conflictsWith": [],
    "summary": "Auth flows, OAuth, 2FA, RBAC",
    "repoUrl": "https://github.com/better-auth/skills/tree/main/better-auth/best-practices",
    "skillMdUrl": "https://raw.githubusercontent.com/better-auth/skills/main/better-auth/best-practices/SKILL.md",
    "trigger": "Triển khai hoặc audit luồng xác thực (auth, session, OAuth, RBAC, security) trong web app.",
    "description": "Authentication, session management, OAuth, 2FA, and RBAC implementation patterns.",
    "tags": [
      "auth",
      "security",
      "sessions"
    ]
  },
  {
    "id": "static-vercel-deploy",
    "slug": "vercel-deploy",
    "name": "Vercel Deploy",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "vercel",
    "triggers": [
      "vercel",
      "deploy",
      "preview"
    ],
    "conflictsWith": [],
    "summary": "Deploy & verify apps on Vercel",
    "repoUrl": "https://github.com/vercel-labs/agent-skills/tree/main/skills/deploy-to-vercel",
    "skillMdUrl": "https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/deploy-to-vercel/SKILL.md",
    "trigger": "Deploy hoặc cấu hình preview deployment trên Vercel.",
    "description": "Official Vercel deployment workflow and configuration guidance.",
    "tags": [
      "vercel",
      "deploy",
      "cloud"
    ]
  },
  {
    "id": "static-ecc-api-design",
    "slug": "ecc-api-design",
    "name": "REST API Design",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "rest-api",
    "triggers": [
      "rest-api",
      "endpoint",
      "pagination",
      "status-codes"
    ],
    "conflictsWith": [],
    "summary": "REST resource URLs, status codes & errors",
    "repoUrl": "https://github.com/affaan-m/ECC/tree/main/.agents/skills/api-design",
    "skillMdUrl": "https://raw.githubusercontent.com/affaan-m/ECC/main/.agents/skills/api-design/SKILL.md",
    "trigger": "Thiết kế hoặc review REST API: đặt tên endpoint, HTTP status codes, cursor pagination, error schema.",
    "description": "Production REST API conventions for endpoints, pagination, errors, versioning, and rate limiting.",
    "tags": [
      "ecc",
      "api",
      "rest",
      "backend"
    ]
  },
  {
    "id": "static-ecc-backend-patterns",
    "slug": "ecc-backend-patterns",
    "name": "Node/TS Backend",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "nodejs",
    "triggers": [
      "service-layer",
      "n-plus-1",
      "caching"
    ],
    "conflictsWith": [],
    "summary": "Service/repo layering, N+1 & cache-aside",
    "repoUrl": "https://github.com/affaan-m/ECC/tree/main/.agents/skills/backend-patterns",
    "skillMdUrl": "https://raw.githubusercontent.com/affaan-m/ECC/main/.agents/skills/backend-patterns/SKILL.md",
    "trigger": "Tổ chức kiến trúc backend Node/TS: tách controller-service-repo, chống N+1 query, transaction & cache.",
    "description": "Server-side architecture patterns for clean layering, query optimization, and resilient error handling.",
    "tags": [
      "ecc",
      "backend",
      "nodejs",
      "database"
    ]
  },
  {
    "id": "static-cloudflare-wrangler",
    "slug": "cloudflare-wrangler",
    "name": "CF Wrangler",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "cloudflare",
    "triggers": [
      "wrangler-cli",
      "d1-migrate",
      "cf-deploy"
    ],
    "conflictsWith": [],
    "summary": "Wrangler dev, D1/KV/R2 & deploy commands",
    "repoUrl": "https://github.com/cloudflare/skills/tree/main/skills/wrangler",
    "skillMdUrl": "https://raw.githubusercontent.com/cloudflare/skills/main/skills/wrangler/SKILL.md",
    "trigger": "Chạy lệnh Wrangler CLI: local dev, preview, deploy, secrets, D1 migrations và bindings.",
    "description": "Official Cloudflare Wrangler CLI reference for local dev, bindings, and deployments.",
    "tags": [
      "cloudflare",
      "wrangler",
      "cli"
    ]
  },
  {
    "id": "static-cloudflare-agents-sdk",
    "slug": "cloudflare-agents-sdk",
    "name": "CF Agents SDK",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "cloudflare",
    "triggers": [
      "cf-agents",
      "stateful-ai",
      "hibernation"
    ],
    "conflictsWith": [],
    "summary": "Stateful AI agents on Cloudflare Workers",
    "repoUrl": "https://github.com/cloudflare/skills/tree/main/skills/agents-sdk",
    "skillMdUrl": "https://raw.githubusercontent.com/cloudflare/skills/main/skills/agents-sdk/SKILL.md",
    "trigger": "Xây AI Agent có state, WebSocket, scheduling và MCP trên Cloudflare Agents SDK.",
    "description": "Official Cloudflare Agents SDK guide for stateful Durable Object AI agents.",
    "tags": [
      "cloudflare",
      "agents",
      "workers",
      "ai"
    ]
  },
  {
    "id": "static-supabase-platform",
    "slug": "supabase-platform",
    "name": "Postgres & Supabase",
    "category": "Backend, Cloud & DB",
    "profile": "stack-specific",
    "stack": "postgres",
    "triggers": [
      "postgres",
      "supabase",
      "rls",
      "sql-index"
    ],
    "conflictsWith": [],
    "summary": "Postgres indexes/RLS & Supabase SSR/CLI",
    "repoUrl": "https://github.com/supabase/agent-skills/tree/main/skills/supabase",
    "skillMdUrl": "https://raw.githubusercontent.com/supabase/agent-skills/main/skills/supabase/SKILL.md",
    "trigger": "Làm việc với toàn bộ hệ sinh thái Supabase (Auth SSR, CLI migrations, Edge Functions, Storage, Realtime).",
    "description": "Official end-to-end Supabase skill covering Auth SSR, migrations, RLS, Edge Functions, and debugging.",
    "tags": [
      "supabase",
      "postgres",
      "auth",
      "backend"
    ]
  },
  {
    "id": "static-vercel-agent-browser",
    "slug": "vercel-agent-browser",
    "name": "Agent Browser",
    "category": "Testing, Browser & AI Tools",
    "profile": "stack-specific",
    "stack": "browser",
    "triggers": [
      "browser-cli",
      "dom",
      "screenshot"
    ],
    "conflictsWith": [
      "anthropic-webapp-testing"
    ],
    "summary": "Headless browser CLI & DOM checks",
    "repoUrl": "https://github.com/vercel-labs/agent-browser/tree/main/skills/agent-browser",
    "skillMdUrl": "https://raw.githubusercontent.com/vercel-labs/agent-browser/main/skills/agent-browser/SKILL.md",
    "trigger": "Tự động hóa trình duyệt, kiểm thử luồng UI thực tế, chụp screenshot & debug DOM.",
    "description": "Headless browser CLI automation with ref-based DOM targeting, screenshots, and interactive verification.",
    "tags": [
      "browser",
      "automation",
      "vercel"
    ]
  },
  {
    "id": "static-anthropic-webapp-testing",
    "slug": "anthropic-webapp-testing",
    "name": "Webapp E2E",
    "category": "Testing, Browser & AI Tools",
    "profile": "stack-specific",
    "stack": "browser",
    "triggers": [
      "playwright",
      "e2e",
      "webapp-test"
    ],
    "conflictsWith": [
      "vercel-agent-browser"
    ],
    "summary": "Playwright E2E tests for web apps",
    "repoUrl": "https://github.com/anthropics/skills/tree/main/skills/webapp-testing",
    "skillMdUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/webapp-testing/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/webapp-testing/scripts",
    "scriptFiles": [
      "with_server.py"
    ],
    "trigger": "Viết & chạy E2E test ứng dụng web local với Playwright, bắt console log và kiểm tra UI.",
    "description": "Playwright toolkit for testing local web applications, capturing browser logs, and verifying DOM behavior.",
    "tags": [
      "playwright",
      "e2e",
      "testing",
      "anthropic"
    ]
  },
  {
    "id": "static-anthropic-mcp-builder",
    "slug": "anthropic-mcp-builder",
    "name": "MCP Builder",
    "category": "Testing, Browser & AI Tools",
    "profile": "stack-specific",
    "stack": "mcp",
    "triggers": [
      "mcp",
      "tool-schema",
      "fastmcp"
    ],
    "conflictsWith": [],
    "summary": "Build MCP servers with Zod/Pydantic",
    "repoUrl": "https://github.com/anthropics/skills/tree/main/skills/mcp-builder",
    "skillMdUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/mcp-builder/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/mcp-builder/scripts",
    "scriptFiles": [
      "connections.py",
      "evaluation.py",
      "example_evaluation.xml",
      "requirements.txt"
    ],
    "trigger": "Xây dựng MCP server (TypeScript/Python) với tool schema chuẩn, error handling & evals.",
    "description": "Official Anthropic guide for building reliable Model Context Protocol (MCP) servers and evaluations.",
    "tags": [
      "mcp",
      "ai-tools",
      "anthropic"
    ]
  },
  {
    "id": "static-obsidian-markdown",
    "slug": "obsidian-markdown",
    "name": "Obsidian MD",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "obsidian",
    "triggers": [
      "obsidian-md",
      "wiki",
      "wikilinks",
      "callouts"
    ],
    "conflictsWith": [],
    "summary": "Obsidian MD, wiki map, wikilinks & callouts",
    "repoUrl": "https://github.com/obsidianmd/obsidian-skills/tree/main/plugins/obsidian/skills/obsidian-markdown",
    "skillMdUrl": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/SKILL.md",
    "inlineRefs": [
      {
        "link": "references/PROPERTIES.md",
        "anchor": "#properties-frontmatter-reference",
        "url": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/references/PROPERTIES.md"
      },
      {
        "link": "references/EMBEDS.md",
        "anchor": "#embeds-reference",
        "url": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/references/EMBEDS.md"
      },
      {
        "link": "references/CALLOUTS.md",
        "anchor": "#callouts-reference",
        "url": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-markdown/references/CALLOUTS.md"
      }
    ],
    "trigger": "Viết/tổ chức tài liệu docs/ dạng Obsidian Markdown (Wiki Map, wikilinks, callouts, YAML frontmatter).",
    "description": "Obsidian Flavored Markdown authoring for wikilinks, callouts, frontmatter properties, and knowledge vaults.",
    "tags": [
      "obsidian",
      "markdown",
      "wiki",
      "docs"
    ]
  },
  {
    "id": "static-json-canvas",
    "slug": "json-canvas",
    "name": "JSON Canvas",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "obsidian",
    "triggers": [
      "canvas",
      "diagram",
      "topology"
    ],
    "conflictsWith": [],
    "summary": "Author .canvas topology diagrams",
    "repoUrl": "https://github.com/obsidianmd/obsidian-skills/tree/main/plugins/obsidian/skills/json-canvas",
    "skillMdUrl": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/json-canvas/SKILL.md",
    "trigger": "Tạo hoặc cập nhật sơ đồ kiến trúc/topology Obsidian JSON Canvas (docs/architecture/*.canvas).",
    "description": "Creates and updates valid Obsidian JSON Canvas (.canvas) architecture and flow diagrams.",
    "tags": [
      "obsidian",
      "canvas",
      "architecture"
    ]
  },
  {
    "id": "static-obsidian-bases",
    "slug": "obsidian-bases",
    "name": "Obsidian Bases",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "obsidian",
    "triggers": [
      "bases",
      "kanban",
      "base-yaml"
    ],
    "conflictsWith": [],
    "summary": "Author .base views & filters",
    "repoUrl": "https://github.com/obsidianmd/obsidian-skills/tree/main/plugins/obsidian/skills/obsidian-bases",
    "skillMdUrl": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/obsidian-bases/SKILL.md",
    "trigger": "Tạo hoặc chỉnh sửa bảng quản lý/kanban Obsidian Bases (*.base) với filter và view.",
    "description": "Authors Obsidian Bases (.base) views, filters, formulas, and kanban/table trackers.",
    "tags": [
      "obsidian",
      "bases",
      "tracking"
    ]
  },
  {
    "id": "static-defuddle",
    "slug": "defuddle",
    "name": "Defuddle",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "obsidian",
    "triggers": [
      "defuddle",
      "html-to-md",
      "scrape"
    ],
    "conflictsWith": [],
    "summary": "Clean Markdown from HTML via CLI",
    "repoUrl": "https://github.com/obsidianmd/obsidian-skills/tree/main/plugins/obsidian/skills/defuddle",
    "skillMdUrl": "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/main/plugins/obsidian/skills/defuddle/SKILL.md",
    "trigger": "Trích xuất nội dung Markdown sạch từ trang web HTML trước khi lưu docs hoặc nạp context.",
    "description": "Extracts clean Markdown from HTML web pages using Defuddle CLI to avoid raw web clutter.",
    "tags": [
      "obsidian",
      "defuddle",
      "markdown",
      "web"
    ]
  },
  {
    "id": "static-property-based-testing",
    "slug": "property-based-testing",
    "name": "Property Testing",
    "category": "Testing, Browser & AI Tools",
    "profile": "stack-specific",
    "stack": "testing",
    "triggers": [
      "pbt",
      "hypothesis",
      "fast-check"
    ],
    "conflictsWith": [],
    "summary": "Property-based invariants & fuzzing",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/property-based-testing",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/property-based-testing/skills/property-based-testing/SKILL.md",
    "trigger": "Viết property-based tests (Hypothesis/fast-check/proptest) kiểm tra parser & bất biến dữ liệu.",
    "description": "Property-based testing patterns to verify invariants, roundtrips, and parsers.",
    "tags": [
      "trailofbits",
      "testing",
      "pbt",
      "fuzzing"
    ]
  },
  {
    "id": "static-static-analysis-codeql",
    "slug": "static-analysis-codeql",
    "name": "CodeQL SAST",
    "category": "Security Audits & GitHub Ops",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "codeql",
      "sast",
      "sarif"
    ],
    "conflictsWith": [],
    "summary": "CodeQL DB, quality & SARIF query suites",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/static-analysis/skills/codeql",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/static-analysis/skills/codeql/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/static-analysis/skills/codeql/scripts",
    "scriptFiles": [
      "build_log.sh",
      "check_db_quality.py",
      "find_databases.sh",
      "generate_suite.sh",
      "pyproject.toml",
      "verify_query_suite.py"
    ],
    "trigger": "Tạo/kiểm tra CodeQL database và chạy query suite phát hiện lỗ hổng toàn codebase.",
    "description": "CodeQL static analysis workflow with database quality checks and suite verification scripts.",
    "tags": [
      "trailofbits",
      "codeql",
      "sast",
      "scripts"
    ]
  },
  {
    "id": "static-supply-chain-risk-auditor",
    "slug": "supply-chain-risk-auditor",
    "name": "Supply Chain",
    "category": "Security Audits & GitHub Ops",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "supply-chain",
      "deps",
      "lockfile"
    ],
    "conflictsWith": [],
    "summary": "Audit third-party dependency risk",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/supply-chain-risk-auditor",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/supply-chain-risk-auditor/skills/supply-chain-risk-auditor/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/supply-chain-risk-auditor/skills/supply-chain-risk-auditor/scripts",
    "scriptFiles": [
      "collect.py",
      "model.py",
      "pyproject.toml",
      "render.py",
      "sources.py"
    ],
    "trigger": "Đánh giá rủi ro chuỗi cung ứng của dependencies (npm/PyPI/Cargo) trước khi thêm vào dự án.",
    "description": "Audits third-party package supply-chain risk using bundled collector and scorer scripts.",
    "tags": [
      "trailofbits",
      "supply-chain",
      "security",
      "scripts"
    ]
  },
  {
    "id": "static-sharp-edges",
    "slug": "sharp-edges",
    "name": "Sharp Edges",
    "category": "Security Audits & GitHub Ops",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "footgun",
      "api-misuse",
      "crypto"
    ],
    "conflictsWith": [],
    "summary": "Spot error-prone APIs & footguns",
    "repoUrl": "https://github.com/trailofbits/skills/tree/main/plugins/sharp-edges",
    "skillMdUrl": "https://raw.githubusercontent.com/trailofbits/skills/main/plugins/sharp-edges/skills/sharp-edges/SKILL.md",
    "trigger": "Kiểm tra API thiết kế dễ dùng sai (silent downgrade, insecure defaults, primitive types).",
    "description": "Identifies dangerous defaults, footgun configurations, and error-prone API surfaces.",
    "tags": [
      "trailofbits",
      "security",
      "api-design"
    ]
  },
  {
    "id": "static-openai-security-threat-model",
    "slug": "openai-security-threat-model",
    "name": "Threat Model",
    "category": "Security Audits & GitHub Ops",
    "profile": "stack-specific",
    "stack": "security",
    "triggers": [
      "threat-model",
      "stride",
      "attack-path"
    ],
    "conflictsWith": [
      "audit-context-building"
    ],
    "summary": "AppSec threat model grounded in code",
    "repoUrl": "https://github.com/openai/skills/tree/main/skills/.curated/security-threat-model",
    "skillMdUrl": "https://raw.githubusercontent.com/openai/skills/main/skills/.curated/security-threat-model/SKILL.md",
    "trigger": "Lập mô hình mối đe dọa bảo mật (trust boundaries, attack paths, mitigations) từ repo thật.",
    "description": "Repository-grounded threat modeling mapping assets, trust boundaries, and prioritized mitigations.",
    "tags": [
      "openai",
      "security",
      "threat-model"
    ]
  },
  {
    "id": "static-gh-fix-ci",
    "slug": "gh-fix-ci",
    "name": "GH Fix CI",
    "category": "Security Audits & GitHub Ops",
    "profile": "stack-specific",
    "stack": "github",
    "triggers": [
      "ci-fail",
      "gh-actions",
      "pr-checks",
      "flaky-ci"
    ],
    "conflictsWith": [],
    "summary": "Inspect failing GitHub Actions CI logs",
    "repoUrl": "https://github.com/openai/skills/tree/main/skills/.curated/gh-fix-ci",
    "skillMdUrl": "https://raw.githubusercontent.com/openai/skills/main/skills/.curated/gh-fix-ci/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/openai/skills/main/skills/.curated/gh-fix-ci/scripts",
    "scriptFiles": [
      "inspect_pr_checks.py"
    ],
    "trigger": "Debug GitHub Actions / CI bị fail trên PR bằng script đọc log và lên plan sửa lỗi.",
    "description": "Inspects failing GitHub PR CI checks via bundled script and drafts targeted fixes.",
    "tags": [
      "openai",
      "github",
      "ci",
      "scripts"
    ]
  },
  {
    "id": "static-gh-address-comments",
    "slug": "gh-address-comments",
    "name": "GH PR Comments",
    "category": "Security Audits & GitHub Ops",
    "profile": "stack-specific",
    "stack": "github",
    "triggers": [
      "gh-pr",
      "pr-comments",
      "review-threads"
    ],
    "conflictsWith": [
      "receiving-code-review"
    ],
    "summary": "Fetch & resolve GitHub PR review threads",
    "repoUrl": "https://github.com/openai/skills/tree/main/skills/.curated/gh-address-comments",
    "skillMdUrl": "https://raw.githubusercontent.com/openai/skills/main/skills/.curated/gh-address-comments/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/openai/skills/main/skills/.curated/gh-address-comments/scripts",
    "scriptFiles": [
      "fetch_comments.py"
    ],
    "trigger": "Lấy danh sách comment review trên GitHub PR bằng gh CLI script và xử lý từng thread.",
    "description": "Fetches GitHub PR review comments via bundled script and guides systematic resolution.",
    "tags": [
      "openai",
      "github",
      "pr",
      "scripts"
    ]
  },
  {
    "id": "static-anthropic-skill-creator",
    "slug": "anthropic-skill-creator",
    "name": "Skill Creator",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "skills",
    "triggers": [
      "skill-eval",
      "create-skill",
      "llm-evals",
      "graders"
    ],
    "conflictsWith": [],
    "summary": "Author skills & run code/LLM eval suites",
    "repoUrl": "https://github.com/anthropics/skills/tree/main/skills/skill-creator",
    "skillMdUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/skill-creator/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/skill-creator/scripts",
    "scriptFiles": [
      "__init__.py",
      "aggregate_benchmark.py",
      "generate_report.py",
      "improve_description.py",
      "package_skill.py",
      "quick_validate.py",
      "run_eval.py",
      "run_loop.py",
      "utils.py"
    ],
    "trigger": "Tạo skill mới, chạy A/B evals (with_skill vs baseline) và tối ưu description trigger.",
    "description": "Official Anthropic skill authoring, A/B eval benchmarking, and trigger optimization toolkit.",
    "tags": [
      "anthropic",
      "skills",
      "evals",
      "scripts"
    ]
  },
  {
    "id": "static-anthropic-claude-api",
    "slug": "anthropic-claude-api",
    "name": "Claude API SDK",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "anthropic",
    "triggers": [
      "claude-api",
      "anthropic-sdk",
      "tool-use"
    ],
    "conflictsWith": [],
    "summary": "Official Anthropic SDK & Claude API guide",
    "repoUrl": "https://github.com/anthropics/skills/tree/main/skills/claude-api",
    "skillMdUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/claude-api/SKILL.md",
    "trigger": "Xây ứng dụng dùng Claude API / Anthropic SDK (streaming, tool use, caching, batching).",
    "description": "Official Anthropic SDK patterns for Claude messages, streaming, adaptive thinking, and tools.",
    "tags": [
      "anthropic",
      "claude",
      "sdk",
      "llm"
    ]
  },
  {
    "id": "static-anthropic-pdf",
    "slug": "anthropic-pdf",
    "name": "PDF Toolkit",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "pdf",
    "triggers": [
      "pdf",
      "pdf-form",
      "extract-pdf"
    ],
    "conflictsWith": [],
    "summary": "Extract, merge, fill & validate PDFs",
    "repoUrl": "https://github.com/anthropics/skills/tree/main/skills/pdf",
    "skillMdUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/pdf/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/anthropics/skills/main/skills/pdf/scripts",
    "scriptFiles": [
      "check_bounding_boxes.py",
      "check_fillable_fields.py",
      "convert_pdf_to_images.py",
      "create_validation_image.py",
      "extract_form_field_info.py",
      "extract_form_structure.py",
      "fill_fillable_fields.py",
      "fill_pdf_form_with_annotations.py"
    ],
    "trigger": "Xử lý PDF (đọc, tách, gộp, điền form & kiểm tra bounding box) bằng Python scripts.",
    "description": "PDF text/table extraction, form filling, and validation scripts from anthropics/skills.",
    "tags": [
      "anthropic",
      "pdf",
      "python",
      "scripts"
    ]
  },
  {
    "id": "static-openai-cli-creator",
    "slug": "openai-cli-creator",
    "name": "CLI Creator",
    "category": "Testing, Browser & AI Tools",
    "profile": "stack-specific",
    "stack": "cli",
    "triggers": [
      "cli-design",
      "flags",
      "exit-codes"
    ],
    "conflictsWith": [],
    "summary": "Design ergonomic, scriptable CLIs",
    "repoUrl": "https://github.com/openai/skills/tree/main/skills/.curated/cli-creator",
    "skillMdUrl": "https://raw.githubusercontent.com/openai/skills/main/skills/.curated/cli-creator/SKILL.md",
    "trigger": "Thiết kế CLI tool chuẩn UX (--json, --help, exit codes, non-interactive scriptability).",
    "description": "CLI ergonomics guidelines covering arguments, machine-readable outputs, exit codes, and safety.",
    "tags": [
      "openai",
      "cli",
      "dx"
    ]
  },
  {
    "id": "static-graphify",
    "slug": "graphify",
    "name": "Graphify AST",
    "category": "Testing, Browser & AI Tools",
    "profile": "stack-specific",
    "stack": "architecture",
    "triggers": [
      "graphify",
      "ast-graph",
      "code-map"
    ],
    "conflictsWith": [],
    "summary": "Local AST knowledge graph for codebases",
    "repoUrl": "https://github.com/Graphify-Labs/graphify/tree/v8/skills/graphify",
    "skillMdUrl": "https://raw.githubusercontent.com/Graphify-Labs/graphify/v8/skills/graphify/SKILL.md",
    "trigger": "Dựng và truy vấn đồ thị tri thức AST local (graphify-out/) để hiểu kiến trúc & liên kết file.",
    "description": "Deterministic AST codebase knowledge graph builder and query workflow.",
    "tags": [
      "graphify",
      "ast",
      "architecture",
      "graph"
    ]
  },
  {
    "id": "static-archify",
    "slug": "archify",
    "name": "Archify Diagrams",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "stack-specific",
    "stack": "architecture",
    "triggers": [
      "archify",
      "mermaid",
      "explainer"
    ],
    "conflictsWith": [],
    "summary": "Code-backed diagrams & HTML explainers",
    "repoUrl": "https://github.com/tt-a1i/archify/tree/main/archify",
    "skillMdUrl": "https://raw.githubusercontent.com/tt-a1i/archify/main/archify/SKILL.md",
    "scriptsBaseUrl": "https://raw.githubusercontent.com/tt-a1i/archify/main/archify/scripts",
    "scriptFiles": [
      "check-render-output.mjs",
      "check-update.mjs",
      "delivery-update-child.mjs",
      "generate-brand-marks.mjs",
      "generate-validators.mjs",
      "render-examples.mjs",
      "update-contract.mjs"
    ],
    "trigger": "Sinh sơ đồ kiến trúc/sequence/ERD hoặc trang HTML explainer đối chiếu trực tiếp từ code thật.",
    "description": "Generates validated code-backed architecture diagrams and standalone interactive HTML explainers.",
    "tags": [
      "archify",
      "diagrams",
      "architecture",
      "scripts"
    ]
  },
  {
    "id": "static-addy-context-engineering",
    "slug": "addy-context-engineering",
    "name": "Context Eng",
    "category": "AI SDK, Skill Authoring & Docs",
    "profile": "core",
    "triggers": [
      "context-rot",
      "agents-md",
      "handoff"
    ],
    "conflictsWith": [],
    "summary": "Structure AGENTS.md & handoffs against rot",
    "repoUrl": "https://github.com/addyosmani/agent-skills/tree/main/skills/context-engineering",
    "skillMdUrl": "https://raw.githubusercontent.com/addyosmani/agent-skills/main/skills/context-engineering/SKILL.md",
    "trigger": "Thiết kế AGENTS.md, phân tầng context và checkpoint bàn giao phiên để chống suy giảm chất lượng agent.",
    "description": "Context hierarchy and session handoff patterns for coding agents from Addy Osmani.",
    "tags": [
      "addyosmani",
      "context",
      "agents-md"
    ]
  }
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
        await new Promise((r) => setTimeout(r, 400))
      }
    }
  }
  throw lastError
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let nextIdx = 0

  async function next() {
    while (true) {
      const idx = nextIdx++
      if (idx >= items.length) return
      results[idx] = await worker(items[idx], idx)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()))
  return results
}

function escapeCell(text) {
  return String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

function sanitizeRelScriptPath(relPath) {
  const clean = String(relPath ?? '').trim()
  if (!clean || clean.startsWith('/') || clean.includes('\\') || clean.includes('\0') || clean.includes(':')) {
    throw new Error(`Unsafe relative script path: ${relPath}`)
  }
  const segments = clean.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new Error(`Unsafe relative script segment in: ${relPath}`)
  }
  return segments.join('/')
}

async function fetchSkillScripts(skill, skillDir) {
  if (!skill.scriptsBaseUrl || !Array.isArray(skill.scriptFiles) || skill.scriptFiles.length === 0) {
    return []
  }

  const baseUrl = skill.scriptsBaseUrl.replace(/\/+$/, '')
  const scriptsDir = path.join(skillDir, 'scripts')
  fs.mkdirSync(scriptsDir, { recursive: true })

  return runPool(skill.scriptFiles, CONCURRENCY, async (relRaw) => {
    const relPath = sanitizeRelScriptPath(relRaw)
    const buf = await fetchBufferWithRetry(`${baseUrl}/${relPath}`, 2, true)
    if (buf.includes(0)) {
      throw new Error(`Binary content rejected for script ${skill.slug}/scripts/${relPath}`)
    }
    const targetPath = path.join(scriptsDir, ...relPath.split('/'))
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, buf)
    const sha256 = createHash('sha256').update(buf).digest('hex')
    return {
      name: relPath,
      staticPath: `/skills/${skill.slug}/scripts/${relPath}`,
      bytes: buf.length,
      sha256,
    }
  })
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
  "routing": { "max_branches": 2, "max_active_skills": 3, "style_opt_in": true },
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
    '# Static Coding Skills Vault — 2-Tier Tree Router',
    '',
    '> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)',
    '> 1. **Bước A:** Chỉ đọc `manifest.json` (tầng Root, `≤ 2 KB`).',
    '> 2. **Bước B:** Chỉ mở **1–2 file** nhánh trong `branches/<branch>.json` (`≤ 3 KB`) khớp tác vụ.',
    '> 3. **Bước C:** Chỉ nạp tối đa **2–3 `SKILL.md`**; tuân thủ `conflicts_with`, `optional-style` opt-in, và `stack-specific` đúng repo.',
    '',
    `- **Tổng skill:** ${entries.length} · **Root Index:** [manifest.json](./manifest.json)`,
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

  // Remove all previous subdirectories so only flat <slug>/ + branches/ + _scripts/ remain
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

  // Tier 1: Root manifest.json (<= 2.5 KB)
  const rootJson = renderRootManifestJson(synced, generatedAt)
  const rootBytes = Buffer.byteLength(rootJson, 'utf8')
  if (rootBytes > MAX_ROOT_MANIFEST_BYTES) {
    throw new Error(`Root manifest.json is ${rootBytes} bytes (must be <= ${MAX_ROOT_MANIFEST_BYTES})`)
  }
  fs.writeFileSync(path.join(PUBLIC_SKILLS_DIR, 'manifest.json'), rootJson, 'utf8')

  // Tier 2: 6 Branch JSON files (each <= 3 KB)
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
