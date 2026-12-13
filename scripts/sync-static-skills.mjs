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
  'Security Audits',
]

const CATEGORY_TO_SCOPE = {
  'Core Baseline': 'core-baseline',
  'Superpowers Workflow': 'superpowers',
  'Security Audits': 'security',
  Custom: 'custom',
}

const BRANCH_META = {
  'core-baseline': {
    id: 'core-baseline',
    name: 'Core Baseline',
    scope: 'Always-on Karpathy + Caveman + Markdown rule/wiki indexing.',
  },
  superpowers: {
    id: 'superpowers',
    name: 'Superpowers Workflow',
    scope: 'On-demand deep workflow: spec, plan, subagent, TDD, debug.',
  },
  security: {
    id: 'security',
    name: 'Security Audits',
    scope: 'Cloudflare Audit, Trail of Bits SAST/Diff/CI, Threat Model.',
  },
}

const ALWAYS_ON_SKILLS = ['karpathy-guidelines', 'caveman']

const CORE_SKILLS_DEFAULT = [
  'karpathy-guidelines',
  'caveman',
  'obsidian-markdown',
  'verification-before-completion',
]

const HEAVY_SKILL_CORES = {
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

## Selective Deep Reference (\`references/upstream-full.md\` — ~16 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Rulesets & 3rd-party repo config:** \`rulesets.json\` / \`Third-Party\` sections
- **SARIF filtering & merge flags:** \`merge_sarif.py\` / \`SARIF\` sections
- **Anti-rationalization guardrails:** \`Rationalization\` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'cloudflare-security-audit': `---
name: cloudflare-security-audit
profile: stack-specific
stack: security
description: Defensive source-first security audit workflow (Cloudflare) for codebases, APIs, and PR diffs with trust-boundary evidence and minimal fixes.
references:
  - references/upstream-full.md
---

# Cloudflare Security Audit (Core Checklist)

## Core Mandate
Find vulnerabilities that violate a **real trust boundary**, backed by source evidence, safe reproduction, priority, and the smallest effective fix. Never run live exploits against production. A candidate without a concrete affected principal, resource, or security outcome is **not** a confirmed finding.

## Workflow Selection
1. **Diff Review (1 change / PR):** Focus on defects introduced or exposed by the diff (auth bypasses, missing validation, injection, state bugs).
2. **Focused / Unit Review (~10–15 files):** Inspect entry points, authorization checks, data parsers, and state transitions against real attack classes.
3. **Deep Multi-Pass Repo Audit:** Combine unit passes + independent second-check verification (eliminate false positives) + cross-unit tracing + lifecycle pass (sessions/tokens/revocation/races) + dependency reachability.

## Finding Evidence Standard
Every confirmed finding must include:
- **Exact location** (\`file:line\`) and affected principal/resource.
- **Trust boundary violated** and concrete exploit precondition (no hand-waving).
- **Safe proof / reproduction** (unit test or static trace).
- **Minimal effective fix** that closes the root cause without breaking callers.

## Selective Deep Reference (\`references/upstream-full.md\` — ~37 KB, DO NOT bulk-read)
Open only the specific section matching your audit scope (grep \`^## \` or read a narrow line range):
- **Choosing audit scope & cost matrix:** \`## Choose a workflow\`
- **Single PR / diff audit:** \`Diff review\` section
- **Multi-unit & cross-unit verification:** \`Unit review\` / \`Cross-unit\` sections
- **Session / token / race lifecycle:** \`Lifecycle\` section
- **Severity & report templates:** \`Reporting\` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
`,

  'agentic-actions-auditor': `---
name: agentic-actions-auditor
profile: stack-specific
stack: security
description: Static security audit for GitHub Actions workflows invoking AI agents or untrusted PR/issue triggers (Trail of Bits).
references:
  - references/upstream-full.md
---

# Agentic GitHub Actions Auditor (Core Checklist)

## Scope
Static security analysis of \`.github/workflows/*.yml\` (and referenced composite actions / reusable workflows) for CI/CD injection, secret exfiltration, dangerous triggers, and AI coding agent prompt injection.

## High-Risk Vectors to Inspect
1. **Untrusted Triggers:** \`pull_request_target\`, \`issue_comment\`, \`issues\`, \`discussion\`, \`workflow_run\` running with base-branch secrets or write tokens.
2. **Direct & Indirect Injection:** Untrusted \`github.event.*\` fields (PR title/body, branch name, comment body, commit message) flowing into \`run:\` scripts, \`env:\` intermediaries, or AI agent prompt fields.
3. **Over-Permissive Tokens & Sandboxes:** Missing least-privilege \`permissions:\`, \`write-all\`, \`Bash(*)\`, \`--yolo\`, \`danger-full-access\`, or wildcard user allowlists.
4. **Cross-File References:** Follow \`uses: ./.github/actions/...\` and reusable workflows so hidden shell/agent steps are not missed.

## Audit Output
Report findings with exact \`workflow:line\`, trigger, taint path (source → env/prompt/shell sink), impact (secret leak / repo write), and minimal YAML hardening patch. Do not auto-modify workflows without explicit approval.

## Selective Deep Reference (\`references/upstream-full.md\` — ~22 KB, DO NOT bulk-read)
Open only the section you need (grep \`^## \` or read a narrow line range):
- **Remote repo workflow fetch (\`gh api\`):** \`## Audit Methodology\` -> \`Step 0\`
- **Taint tracing via \`env:\` & prompts:** \`Attack Vectors\` / \`Expression Injection\` sections
- **Sandbox & permission misconfigurations:** \`Sandbox\` / \`Permissions\` sections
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

  // === 4. Security Audits (Top-Rated GitHub Security Suite) ===
  {
    id: 'static-cloudflare-security-audit',
    slug: 'cloudflare-security-audit',
    name: 'CF Security Audit',
    category: 'Security Audits',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['security-audit', 'pentest', 'trust-boundary', 'vuln-review'],
    conflictsWith: [],
    summary: 'Full-repo / API source-first security audit (Cloudflare)',
    repoUrl: 'https://github.com/cloudflare/security-audit-skill',
    skillMdUrl: 'https://raw.githubusercontent.com/cloudflare/security-audit-skill/main/skills/security-audit/SKILL.md',
    trigger: 'Kiểm toán bảo mật mã nguồn/API/diff theo chuẩn Cloudflare (86.8k★): tìm lỗi vượt ranh giới tin cậy kèm bằng chứng.',
    description:
      'Defensive source-first security audit framework from Cloudflare (86k+ GitHub stars) covering diff, unit, cross-unit, and lifecycle reviews.',
    tags: ['cloudflare', 'security', 'audit', 'appsec'],
  },
  {
    id: 'static-differential-review',
    slug: 'differential-review',
    name: 'Diff Security',
    category: 'Security Audits',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['security-pr', 'diff-audit', 'regression'],
    conflictsWith: [],
    summary: 'Security audit for 1 PR/commit diff & blast radius',
    repoUrl: 'https://github.com/trailofbits/skills/tree/main/plugins/differential-review',
    skillMdUrl:
      'https://raw.githubusercontent.com/trailofbits/skills/main/plugins/differential-review/skills/differential-review/SKILL.md',
    trigger: 'Audit bảo mật trên PR/commit diff (Trail of Bits): phát hiện regression, lỗ hổng logic và blast radius.',
    description:
      'Security-focused differential code review of PRs and commits using blast-radius and git history analysis.',
    tags: ['trailofbits', 'security', 'pr-review'],
  },
  {
    id: 'static-supply-chain-risk-auditor',
    slug: 'supply-chain-risk-auditor',
    name: 'Supply Chain',
    category: 'Security Audits',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['supply-chain', 'deps', 'lockfile'],
    conflictsWith: [],
    summary: 'Audit third-party dependency & install-script risk',
    repoUrl: 'https://github.com/trailofbits/skills/tree/main/plugins/supply-chain-risk-auditor',
    skillMdUrl:
      'https://raw.githubusercontent.com/trailofbits/skills/main/plugins/supply-chain-risk-auditor/skills/supply-chain-risk-auditor/SKILL.md',
    scriptsBaseUrl:
      'https://raw.githubusercontent.com/trailofbits/skills/main/plugins/supply-chain-risk-auditor/skills/supply-chain-risk-auditor/scripts',
    scriptFiles: ['collect.py', 'model.py', 'pyproject.toml', 'render.py', 'sources.py'],
    trigger: 'Đánh giá rủi ro chuỗi cung ứng dependencies (npm/PyPI/Go) trước khi thêm vào dự án.',
    description: 'Audits third-party package supply-chain risk using bundled collector and scorer scripts.',
    tags: ['trailofbits', 'supply-chain', 'security', 'scripts'],
  },
  {
    id: 'static-static-analysis-semgrep',
    slug: 'static-analysis-semgrep',
    name: 'Semgrep SAST',
    category: 'Security Audits',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['semgrep', 'sast-rules', 'taint'],
    conflictsWith: [],
    summary: 'Semgrep SAST scans with --metrics=off & SARIF',
    repoUrl: 'https://github.com/trailofbits/skills/tree/main/plugins/static-analysis/skills/semgrep',
    skillMdUrl:
      'https://raw.githubusercontent.com/trailofbits/skills/main/plugins/static-analysis/skills/semgrep/SKILL.md',
    scriptsBaseUrl:
      'https://raw.githubusercontent.com/trailofbits/skills/main/plugins/static-analysis/skills/semgrep/scripts',
    scriptFiles: ['run-scans.sh', 'merge_sarif.py'],
    trigger: 'Quét lỗ hổng tĩnh (SAST) bằng Semgrep, viết/chạy rule phát hiện anti-pattern bảo mật.',
    description: 'Static analysis workflows with Semgrep for vulnerability scanning, taint tracking, and custom rules.',
    tags: ['trailofbits', 'semgrep', 'sast', 'scripts'],
  },
  {
    id: 'static-agentic-actions-auditor',
    slug: 'agentic-actions-auditor',
    name: 'GH Actions Audit',
    category: 'Security Audits',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['gh-actions', 'ci-security', 'prompt-injection'],
    conflictsWith: [],
    summary: 'Audit GitHub Actions CI/CD & AI agent triggers',
    repoUrl: 'https://github.com/trailofbits/skills/tree/main/plugins/agentic-actions-auditor',
    skillMdUrl:
      'https://raw.githubusercontent.com/trailofbits/skills/main/plugins/agentic-actions-auditor/skills/agentic-actions-auditor/SKILL.md',
    trigger: 'Kiểm toán bảo mật .github/workflows/*.yml: phát hiện pull_request_target, expression/prompt injection và lộ secrets.',
    description:
      'Static security analysis for GitHub Actions workflows invoking AI agents or untrusted external triggers (Trail of Bits).',
    tags: ['trailofbits', 'github-actions', 'ci-security', 'security'],
  },
  {
    id: 'static-openai-security-threat-model',
    slug: 'openai-security-threat-model',
    name: 'Threat Model',
    category: 'Security Audits',
    profile: 'stack-specific',
    stack: 'security',
    triggers: ['threat-model', 'stride', 'attack-path'],
    conflictsWith: [],
    summary: 'AppSec threat model grounded in repo code',
    repoUrl: 'https://github.com/openai/skills/tree/main/skills/.curated/security-threat-model',
    skillMdUrl:
      'https://raw.githubusercontent.com/openai/skills/main/skills/.curated/security-threat-model/SKILL.md',
    trigger: 'Lập mô hình mối đe dọa bảo mật (trust boundaries, attack paths, mitigations) từ repo thật.',
    description: 'Repository-grounded threat modeling mapping assets, trust boundaries, and prioritized mitigations.',
    tags: ['openai', 'security', 'threat-model'],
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
  "routing": { "max_branches": null, "max_active_skills": null, "mode": "obsidian-superpowers-security" },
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
    '# Static Coding Skills Vault — Obsidian + Superpowers + Security',
    '',
    '> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)',
    '> 1. **Bước A:** Đọc `AGENTS.md`, `docs/00-Index.md` (Obsidian rule & custom skill index) và `manifest.json` (`≤ 2.5 KB`).',
    '> 2. **Bước B:** Chỉ mở nhánh `.agents/skills/branches/<branch>.json` khi cần (`obsidian`, `superpowers`, `security`, hoặc `custom`).',
    '> 3. **Bước C:** Task nhỏ làm thẳng theo `AGENTS.md` + `docs/wiki/conventions.md`; chỉ nạp `superpowers` / `security` / `custom` khi cần chuyên sâu.',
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
