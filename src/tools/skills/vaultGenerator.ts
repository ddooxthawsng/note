import {
  ABSTRACT_ARCH_LAYERS,
  analyzeConflictTree,
  applyConflictResolution,
  buildSymmetricConflictMap,
  classifySkillArchLayer,
  enumerateMaximalZeroConflictSets,
  findConflictComponents,
  listConflictEdges,
  solveComponentZeroConflict,
  type AbstractArchLayerNode,
  type ArchLayerId,
  type ConflictEdgePair,
  type ConflictForkNode,
  type ConflictModeOption,
  type ConflictSkillLeaf,
  type ConflictTreeAnalysis,
} from './conflictTree.ts'
import {
  ROUTE_SKILL_MJS_SOURCE,
  SCAFFOLD_SKILL_MJS_SOURCE,
} from './staticSkillsManifest.generated.ts'
import {
  getSkillScope,
  SKILL_CATEGORIES,
  type ExportProfileFilter,
  type ExportStyleMode,
  type GeneratedStackFile,
  type SkillItem,
  type SkillProfile,
  type StackExportOptions,
} from './types.ts'

export const STACK_DISPLAY_LABELS: Record<string, string> = {
  angular: 'Angular',
  react: 'React / Next.js',
  ui: 'UI, Tokens & A11y',
  browser: 'Playwright / E2E',
  java: 'Java 21 / Spring',
  nodejs: 'Node.js / TS',
  'rest-api': 'REST API',
  auth: 'Auth & RBAC',
  python: 'Python (uv/ruff)',
  rust: 'Rust / WASM',
  oracle: 'Oracle & Liquibase',
  postgres: 'Postgres / Supabase',
  cloudflare: 'Cloudflare',
  vercel: 'Vercel',
  observability: 'Observability',
  github: 'GitHub CI & PR',
  security: 'Security & SAST',
  testing: 'Property Test',
  docx: 'DOCX Word',
  pdf: 'PDF Toolkit',
  obsidian: 'Obsidian Docs',
  architecture: 'AST & Diagrams',
  mcp: 'MCP Server',
  anthropic: 'Claude SDK',
  cli: 'CLI Design',
  skills: 'Skill Evals',
}

export interface StackGroupDefinition {
  id: string
  label: string
  stacks: string[]
}

export const STACK_GROUPS: StackGroupDefinition[] = [
  {
    id: 'frontend-ui',
    label: 'Frontend & UI',
    stacks: ['angular', 'react', 'ui', 'browser'],
  },
  {
    id: 'backend-lang',
    label: 'Backend & Ngôn ngữ',
    stacks: ['java', 'nodejs', 'rest-api', 'auth', 'python', 'rust'],
  },
  {
    id: 'db-cloud',
    label: 'Database, Cloud & Ops',
    stacks: ['oracle', 'postgres', 'cloudflare', 'vercel', 'observability', 'github'],
  },
  {
    id: 'sec-test',
    label: 'Security & Testing',
    stacks: ['security', 'testing'],
  },
  {
    id: 'docs-ai',
    label: 'Docs, Office & AI',
    stacks: ['docx', 'pdf', 'obsidian', 'architecture', 'mcp', 'anthropic', 'cli', 'skills'],
  },
]

export {
  ABSTRACT_ARCH_LAYERS,
  analyzeConflictTree,
  applyConflictResolution,
  buildSymmetricConflictMap,
  classifySkillArchLayer,
  enumerateMaximalZeroConflictSets,
  findConflictComponents,
  listConflictEdges,
  solveComponentZeroConflict,
  type AbstractArchLayerNode,
  type ArchLayerId,
  type ConflictEdgePair,
  type ConflictForkNode,
  type ConflictModeOption,
  type ConflictSkillLeaf,
  type ConflictTreeAnalysis,
}

export interface StackPresetDefinition {
  id: string
  label: string
  hint: string
  stacks: string[] | 'all'
  styleMode?: ExportStyleMode
  zeroConflict?: boolean
}

export const EXPORT_STACK_PRESETS: StackPresetDefinition[] = [
  {
    id: 'angular-java',
    label: 'Angular + Java',
    hint: 'Kiến trúc 0 Conflict: Angular Signals + UI + Spring Boot 3 / Java 21 + Oracle/Liquibase + REST + Auth + E2E + DOCX + Obsidian',
    stacks: ['angular', 'ui', 'java', 'oracle', 'rest-api', 'auth', 'browser', 'docx', 'github', 'obsidian'],
    styleMode: 'none',
    zeroConflict: true,
  },
  {
    id: 'cf-fullstack',
    label: 'React + Cloudflare',
    hint: 'Kiến trúc 0 Conflict: React + UI + CF Workers/DO + Node/REST + Auth + Browser + Obsidian',
    stacks: ['react', 'ui', 'cloudflare', 'nodejs', 'rest-api', 'auth', 'browser', 'github', 'obsidian'],
    styleMode: 'none',
    zeroConflict: true,
  },
  {
    id: 'web-postgres',
    label: 'React + Postgres',
    hint: 'Kiến trúc 0 Conflict: React + UI + Vercel + Node/REST + Postgres/Supabase + Auth + Obsidian',
    stacks: ['react', 'ui', 'vercel', 'nodejs', 'rest-api', 'postgres', 'auth', 'browser', 'github', 'obsidian'],
    styleMode: 'none',
    zeroConflict: true,
  },
  {
    id: 'core-minimal',
    label: 'Core Minimal',
    hint: 'Kiến trúc 0 Conflict: Chỉ giữ bộ Core kỷ luật kỹ thuật tinh gọn nhất',
    stacks: [],
    styleMode: 'none',
    zeroConflict: true,
  },
  {
    id: 'max-zero-conflict',
    label: 'Full 0-Conflict',
    hint: 'Tập độc lập cực đại (MWIS): Giữ tối đa skill toàn Vault với 0 xung đột',
    stacks: 'all',
    styleMode: 'none',
    zeroConflict: true,
  },
  {
    id: 'all',
    label: 'Tất cả (Raw)',
    hint: 'Toàn bộ vault gốc (giữ cả các cặp đối kháng để route-skill.mjs lọc lúc chạy)',
    stacks: 'all',
    styleMode: 'all',
    zeroConflict: false,
  },
]

/** Coarse candidate selection by Core toggle, selected tech stacks, optional style, and Custom toggle. */
export function filterCoarseCandidateSkills(
  skills: SkillItem[],
  filter: ExportProfileFilter,
): SkillItem[] {
  const stackSet = new Set(filter.selectedStacks.map((s) => s.toLowerCase()))
  return skills.filter((skill) => {
    if (skill.source === 'custom') {
      if (!filter.includeCustom) return false
      if (skill.profile === 'stack-specific' && skill.stack) {
        return stackSet.has(skill.stack.toLowerCase())
      }
      return true
    }
    const { profile, stack } = inferProfileAndStack(skill)
    if (profile === 'core') {
      return filter.includeCore
    }
    if (profile === 'optional-style') {
      if (filter.styleMode === 'none') return false
      if (filter.styleMode === 'all') return true
      const slugLower = (skill.slug || '').toLowerCase()
      const trigMatch = (skill.triggers ?? []).some((t) =>
        t.toLowerCase().includes(filter.styleMode),
      )
      return slugLower.includes(filter.styleMode) || trigMatch
    }
    if (!stack) return true
    return stackSet.has(stack.toLowerCase())
  })
}

/** Filter vault skills by coarse stack/style filters plus fine-grained conflict resolution & overrides. */
export function filterSkillsForExport(
  skills: SkillItem[],
  filter: ExportProfileFilter,
): SkillItem[] {
  const coarse = filterCoarseCandidateSkills(skills, filter)
  return applyConflictResolution(skills, coarse, filter)
}

/** Pure path sanitizer rejecting traversal, backslashes, drive letters, and leading slashes. */
export function sanitizeRelativePathPure(rawPath: string): string | null {
  const trimmed = rawPath.trim()
  if (!trimmed) return null
  if (trimmed.includes('\0') || /[\x00-\x1f]/.test(trimmed)) return null
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes(':')) {
    return null
  }
  if (trimmed.includes('//')) return null

  const segments = trimmed.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null
  }

  return segments.join('/')
}

export function sanitizeSlug(slug: string): string {
  const cleaned = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'custom-skill'
}

function escapeTableCell(text: string): string {
  return text
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
}

function escapePsSingleQuoted(input: string): string {
  return input.replace(/'/g, "''")
}

function escapeShDoubleQuoted(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/`/g, '\\`')
}

const BRANCH_SCOPE_DESCRIPTIONS: Record<string, { name: string; scope: string }> = {
  workflow: {
    name: 'Workflow & Planning',
    scope: 'Specs, plans, worktrees, subagents, verify.',
  },
  engineering: {
    name: 'Engineering & Architecture',
    scope: 'TDD, debug, surgical code, Python, styles.',
  },
  'architecture-perf': {
    name: 'Architecture, Perf & Observability',
    scope: 'Domain types, perf, telemetry, migrations.',
  },
  'review-security': {
    name: 'Code Review & Security',
    scope: 'Diff/PR review, feedback, Semgrep, Rust.',
  },
  frontend: {
    name: 'Frontend & UI Craft',
    scope: 'Angular/React perf, Signals, Vercel/CF CWV.',
  },
  'ui-design': {
    name: 'UI Craft & Design Systems',
    scope: 'Design tokens, palettes, UI taste, motion, a11y.',
  },
  'backend-cloud': {
    name: 'Backend, Cloud & DB',
    scope: 'REST API, CF Workers/Wrangler, Supabase, auth.',
  },
  'testing-tools': {
    name: 'Testing, Browser & AI Tools',
    scope: 'Browser CLI, Playwright, PBT, MCP, CLI, AST graph.',
  },
  'security-ops': {
    name: 'Security Audits & GitHub Ops',
    scope: 'CodeQL, supply-chain, threat model, GH CI.',
  },
  'ai-docs': {
    name: 'AI SDK, Skill Authoring & Docs',
    scope: 'Obsidian wiki/bases/canvas, PDF, diagrams, Claude SDK.',
  },
  custom: {
    name: 'Custom',
    scope: 'Project-specific custom skills.',
  },
}

const DEFAULT_CORE_SLUGS = new Set([
  'karpathy-guidelines',
  'mattpocock-tdd',
  'systematic-debugging',
  'verification-before-completion',
  'requesting-code-review',
  'writing-plans',
])

function inferProfileAndStack(skill: SkillItem): { profile: SkillProfile; stack?: string } {
  if (skill.profile) {
    return { profile: skill.profile, ...(skill.stack ? { stack: skill.stack } : {}) }
  }
  const scope = skill.scope || getSkillScope(skill.category)
  if (scope === 'frontend' || scope === 'ui-design') {
    return { profile: 'stack-specific', stack: 'ui' }
  }
  if (scope === 'backend-cloud') return { profile: 'stack-specific', stack: 'backend' }
  if (scope === 'review-security' || scope === 'security-ops') {
    return { profile: 'stack-specific', stack: 'security' }
  }
  if (scope === 'testing-tools' || scope === 'ai-docs') {
    return { profile: 'stack-specific', stack: 'tools' }
  }
  return { profile: 'core' }
}

function shortenDisplayName(name: string): string {
  return name
    .replace(
      /^(Trail of Bits|Matt Pocock|Anthropic|Vercel|Cloudflare|Supabase|Better Auth|Emil Kowalski|Andrej Karpathy):?\s*/i,
      '',
    )
    .replace('Coding Guidelines', 'Rules')
    .replace('Everything Claude Code (ECC)', 'ECC Agentic')
    .replace('Subagent-Driven Development', 'Subagent Dev')
    .replace('Verification Before Completion', 'Verify Done')
    .replace('Improve Codebase Architecture', 'Improve Arch')
    .replace('Audit Context Building', 'Audit Context')
    .replace('Semgrep Static Analysis', 'Semgrep SAST')
    .replace('Rust Security Review', 'Rust Review')
    .replace('React Best Practices', 'React Perf')
    .replace('React Composition Patterns', 'React Patterns')
    .replace('Web Design Guidelines', 'Web Guidelines')
    .replace('Workers Best Practices', 'CF Workers')
    .replace('Postgres Best Practices', 'Postgres')
    .replace('Obsidian Markdown & Wiki', 'Obsidian MD')
    .replace('Defuddle Web-to-Markdown', 'Defuddle')
    .replace('Systematic Debugging', 'Sys Debugging')
    .replace('Differential Review', 'Diff Review')
    .replace('Requesting Code Review', 'Code Review')
    .replace('Design Engineering', 'Design Eng')
    .replace('MCP Server Builder', 'MCP Builder')
    .replace('Webapp Testing', 'Webapp E2E')
    .replace('Frontend Design', 'Frontend UI')
    .trim()
}

type ResolvedSkill = SkillItem & {
  safeSlug: string
  safeScope: string
  resolvedProfile: SkillProfile
  resolvedStack?: string
  resolvedTriggers: string[]
  resolvedConflicts: string[]
  resolvedSummary: string
}

function resolveSkills(skills: SkillItem[]): ResolvedSkill[] {
  const seen = new Set<string>(['branches', '_scripts'])
  const prelim = skills.map((skill) => {
    const safeScope = sanitizeSlug(skill.scope || getSkillScope(skill.category))
    const base = sanitizeSlug(skill.slug || skill.name)
    let candidate = base
    let idx = 2
    while (seen.has(candidate)) {
      candidate = `${base}-${idx}`
      idx += 1
    }
    seen.add(candidate)

    const rawSummary = (skill.summary || skill.trigger || skill.description || skill.name)
      .replace(/\r?\n+/g, ' ')
      .trim()
    const resolvedSummary =
      rawSummary.length <= 100 ? rawSummary : `${rawSummary.slice(0, 97).trimEnd()}...`

    const resolvedTriggers =
      skill.triggers && skill.triggers.length > 0
        ? skill.triggers.slice(0, 4)
        : skill.tags.slice(0, 3)

    const { profile, stack } = inferProfileAndStack(skill)

    return {
      ...skill,
      safeSlug: candidate,
      safeScope,
      resolvedProfile: profile,
      ...(stack ? { resolvedStack: stack } : {}),
      resolvedTriggers,
      resolvedConflicts: skill.conflictsWith ?? [],
      resolvedSummary,
    }
  })
  // Prune and symmetrize conflictsWith across only slugs present in the active exported subset
  const activeSlugSet = new Set(prelim.map((s) => s.safeSlug))
  const symMap = new Map<string, Set<string>>()
  for (const s of prelim) symMap.set(s.safeSlug, new Set())
  for (const s of prelim) {
    for (const c of s.resolvedConflicts) {
      if (c !== s.safeSlug && activeSlugSet.has(c)) {
        symMap.get(s.safeSlug)!.add(c)
        symMap.get(c)!.add(s.safeSlug)
      }
    }
  }
  return prelim.map((s) => ({
    ...s,
    resolvedConflicts: Array.from(symMap.get(s.safeSlug) ?? []),
  }))
}

function groupByDomain(skills: ResolvedSkill[]) {
  const orderedCategories: string[] = [...SKILL_CATEGORIES]
  for (const s of skills) {
    if (!orderedCategories.includes(s.category)) {
      orderedCategories.push(s.category)
    }
  }
  return orderedCategories
    .map((cat) => ({
      category: cat,
      scope: getSkillScope(cat),
      items: skills.filter((s) => s.category === cat),
    }))
    .filter((g) => g.items.length > 0)
}

export function buildRootManifestJson(
  allSkills: SkillItem[],
  generatedAt = new Date().toISOString(),
): string {
  const resolved = resolveSkills(allSkills)
  const groups = groupByDomain(resolved)

  const coreSkills = resolved
    .filter((s) => DEFAULT_CORE_SLUGS.has(s.safeSlug))
    .map((s) => s.safeSlug)

  const branches = groups.map((g) => {
    const meta = BRANCH_SCOPE_DESCRIPTIONS[g.scope] ?? {
      name: g.category,
      scope: `${g.category} skills.`,
    }
    return `    ${JSON.stringify({
      id: g.scope,
      name: meta.name,
      path: `branches/${g.scope}.json`,
      count: g.items.length,
      scope: meta.scope,
    })}`
  })

  return `{
  "version": 4,
  "generated_at": ${JSON.stringify(generatedAt)},
  "routing": { "max_branches": 2, "max_active_skills": 3, "style_opt_in": true },
  "core_skills": ${JSON.stringify(coreSkills)},
  "branches": [
${branches.join(',\n')}
  ]
}
`
}

export const buildCompactManifestJson = buildRootManifestJson

export function buildBranchManifestFiles(allSkills: SkillItem[]): GeneratedStackFile[] {
  const resolved = resolveSkills(allSkills)
  const groups = groupByDomain(resolved)

  return groups.map((g) => {
    const meta = BRANCH_SCOPE_DESCRIPTIONS[g.scope] ?? {
      name: g.category,
      scope: `${g.category} skills.`,
    }
    const entries = g.items.map((s) => {
      const obj: Record<string, unknown> = {
        id: s.safeSlug,
        name: shortenDisplayName(s.name),
        path: `${s.safeSlug}/SKILL.md`,
        profile: s.resolvedProfile,
      }
      if (s.resolvedStack) {
        obj.stack = s.resolvedStack
      }
      if (s.referenceStaticPath || s.cachedReferenceMd) {
        obj.reference = `${s.safeSlug}/references/upstream-full.md`
      }
      const scriptCount =
        (s.scripts?.length ?? 0) > 0
          ? s.scripts!.length
          : Object.keys(s.cachedScripts ?? {}).length
      if (scriptCount > 0) {
        obj.scripts_dir = `${s.safeSlug}/scripts`
      }
      obj.triggers = s.resolvedTriggers
      obj.conflicts_with = s.resolvedConflicts
      obj.summary = s.resolvedSummary
      return `    ${JSON.stringify(obj)}`
    })

    return {
      path: `.agents/skills/branches/${g.scope}.json`,
      content: `{
  "version": 4,
  "branch": ${JSON.stringify(g.scope)},
  "name": ${JSON.stringify(meta.name)},
  "scope": ${JSON.stringify(meta.scope)},
  "skills": [
${entries.join(',\n')}
  ]
}
`,
    }
  })
}

export function buildSkillsIndexMarkdown(
  skills: SkillItem[],
  linkPrefix = '../../.agents/skills',
): string {
  const today = new Date().toISOString().slice(0, 10)
  const resolved = resolveSkills(skills)
  const groups = groupByDomain(resolved)

  const lines: string[] = [
    '---',
    'status: active',
    'tags: [skills, wiki-router, tree-menu]',
    `updated: ${today}`,
    '---',
    '',
    '# Static Coding Skills Wiki Router (2-Tier Tree)',
    '',
    '> [!IMPORTANT] Progressive Tree Routing (Root -> Branch -> Skill)',
    '> 1. **Bước A:** Chỉ đọc `.agents/skills/manifest.json` (tầng Root, `≤ 2 KB`).',
    '> 2. **Bước B:** Chỉ mở **1–2 file** nhánh `.agents/skills/branches/<branch>.json` (`≤ 3 KB`).',
    '> 3. **Bước C:** Nạp tối đa **2–3 `SKILL.md`**; tuân thủ `conflicts_with`, `optional-style` opt-in, và `stack-specific` đúng repo.',
    '',
    `- **Tổng skill:** ${resolved.length} · **Root Index:** \`${linkPrefix}/manifest.json\``,
    '',
  ]

  for (const group of groups) {
    lines.push(
      `## ${group.category} ([\`branches/${group.scope}.json\`](${linkPrefix}/branches/${group.scope}.json) · ${group.items.length})`,
    )
    lines.push('')
    lines.push('| Skill | Profile | Triggers | Conflicts | File |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const skill of group.items) {
      const relPath = `${skill.safeSlug}/SKILL.md`
      const targetPath = `${linkPrefix}/${relPath}`
      const refLink =
        skill.referenceStaticPath || skill.cachedReferenceMd
          ? ` · [ref](${linkPrefix}/${skill.safeSlug}/references/upstream-full.md)`
          : ''
      const scriptCount =
        (skill.scripts?.length ?? 0) > 0
          ? skill.scripts!.length
          : Object.keys(skill.cachedScripts ?? {}).length
      const scriptsBadge =
        scriptCount > 0
          ? ` · [scripts (${scriptCount})](${linkPrefix}/${skill.safeSlug}/scripts)`
          : ''
      const profileCell = skill.resolvedStack
        ? `\`${skill.resolvedProfile}\` (\`${escapeTableCell(skill.resolvedStack)}\`)`
        : `\`${skill.resolvedProfile}\``
      const triggersCell = skill.resolvedTriggers.map((t) => `\`${escapeTableCell(t)}\``).join(', ')
      const conflictsCell =
        skill.resolvedConflicts.length > 0
          ? skill.resolvedConflicts.map((c) => `\`${escapeTableCell(c)}\``).join(', ')
          : '—'
      lines.push(
        `| **${escapeTableCell(skill.name)}** (\`${skill.safeSlug}\`) | ${profileCell} | ${triggersCell} | ${conflictsCell} | [${relPath}](${targetPath})${refLink}${scriptsBadge} |`,
      )
    }
    lines.push('')
  }

  return `${lines.join('\n').trimEnd()}\n`
}

function renderAgentsMd(projectName: string, totalSkills: number, branchCount: number): string {
  return `# AGENTS.md — ${projectName}

## 1. Progressive Tree Routing (3 Steps — Mandatory)
1. **Step A (Session Start):** Read ONLY \`AGENTS.md\` + \`.agents/skills/manifest.json\` (Root Index \`≤ 2.5 KB\`, ${branchCount} branches). Or run \`node .agents/skills/_scripts/route-skill.mjs --query "<task>" --json\`. Do **not** bulk-load \`SKILL.md\`.
2. **Step B (Narrow Branch):** Open only **1–2 files** in \`.agents/skills/branches/<branch>.json\` (\`≤ 3 KB\`) matching the task.
3. **Step C (Load Execution Skills):** Read at most **2–3 \`.agents/skills/<slug>/SKILL.md\`** files directly matching the task (open \`references/upstream-full.md\` only when deep examples/flags are needed).
4. **Scripts Execution (\`scripts/\`):** Every skill groups its own \`SKILL.md\`, \`references/\`, and \`scripts/\` together inside \`.agents/skills/<slug>/\`. Run \`scripts/\` directly without reading script source into context unless debugging.

## 2. Conflicts & Profile Activation Rules
- **Mutual Exclusion (\`conflicts_with\`):** Never load conflicting skills together.
  - **\`optional-style\` (\`caveman*\`, \`ponytail*\`):** Off by default unless user explicitly asks; never mix \`caveman*\` with \`ponytail*\`.
  - **Frontend / UI:** Load at most **2 UI/design skills** per task (\`anthropic-frontend-design\` conflicts with \`taste-skill\`; \`vercel-optimize\` conflicts with \`cloudflare-web-perf\`).
  - **Browser E2E:** Pick 1 (\`vercel-agent-browser\` OR \`anthropic-webapp-testing\`).
  - **Plan Execution:** Pick 1 (\`subagent-driven-development\` OR \`executing-plans\`).
- **\`stack-specific\` Gating:** Only load when the repo/task actually uses that stack (\`angular\`, \`react\`, \`ui\`, \`browser\`, \`java\`, \`nodejs\`, \`rest-api\`, \`auth\`, \`python\`, \`rust\`, \`oracle\`, \`postgres\`, \`cloudflare\`, \`vercel\`, \`observability\`, \`github\`, \`security\`, \`testing\`, \`docx\`, \`pdf\`, \`obsidian\`, \`architecture\`, \`mcp\`, \`anthropic\`, \`cli\`, \`skills\`).

## 3. On-Disk Context, Split Change Tracking & Done Gate (${totalSkills} Skills)
- **Always-On:** Keep changes surgical, reuse existing helpers, preserve trust-boundary validation, and verify builds/tests before reporting done. Optional CLIs if installed: \`rtk\`, \`markitdown\`, CodeGraph MCP if \`.codegraph/\` exists (\`docs/INIT.md\`).
- **Snapshot vs Sharded Change Log (\`docs/\` Obsidian Vault):**
  - Read \`docs/00-Index.md\` first (Anti Re-Init: never overwrite \`docs/wiki/\` agreements silently; keep \`[[wikilinks]]\` intact).
  - \`docs/wiki/{architecture,conventions,runbook}.md\` + \`docs/architecture/system-topology.canvas\` store **live current state only** (update in-place when architecture/ops change).
  - **Same-Commit Change Shard (Blocker):** Whenever a change alters **DB schema/migrations, data/state flows, public API/CLI contracts, external integrations, or auth/env config**, write **1 small immutable file** \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (see \`docs/changes/README.md\`, auto-indexed by \`docs/Change-Log.base\`). *Exempt (0 noise):* internal refactors, local bugfixes with unchanged contracts, renames, minor UI tweaks, or perf-only indexes/tests.
- **Split Plans & Session Checkpoints (\`docs/plans/\` only — overrides \`writing-plans\` path):**
  - Never create \`docs/superpowers/\` or \`.agents/plan/\`. Every plan file requires YAML frontmatter (\`status: draft|in-progress|done\`, \`module\`, \`tags\`, \`updated\`) for \`docs/Task-Board.base\`.
  - **Single-session task:** \`docs/plans/YYYY-MM-DD-<slug>.md\`.
  - **Multi-session / multi-module epic:** Split into \`docs/plans/<epic>/00-master.md\` (with \`> [!IMPORTANT] Resume Here\` checkpoint + Decision Gates) and small slice files \`docs/plans/<epic>/01-<slice>.md..NN-<slice>.md\` (load 1 slice per turn/subagent; flush \`[x]\`, test evidence, and \`status\` to disk after each slice so context is never lost across sessions).
- **Done Gate:** Before claiming completion, verify fresh test/build output **and** confirm triggered \`docs/wiki/*\`, \`docs/changes/*.md\`, and active \`docs/plans/*\` status are synced on disk (or state \`Wiki sync: no contract/flow impact\`).
- **Adding Skills:** Scaffold flat into \`.agents/skills/<slug>/\` via \`node .agents/skills/_scripts/scaffold-skill.mjs --slug <slug> --scope <scope> --with-script node\`, keep \`SKILL.md ≤ 12 KB\`, update \`branches/<scope>.json\` (\`≤ 3 KB\`), and run \`./.agents/skills/_scripts/ensure-global-stack.ps1 -ValidateOnly\` (or \`.sh --validate\`).
`
}

function renderInitMd(
  projectName: string,
  today: string,
  totalSkills: number,
  branchCount: number,
): string {
  return `---
status: active
tags: [init, setup, onboarding]
updated: ${today}
---

# Hướng dẫn Init lần đầu (Chạy 1 lần) — ${projectName}

Tài liệu này dành cho người dùng chạy **1 lần duy nhất** khi khởi tạo môi trường máy mới trước khi giao việc cho Agent.
Toàn bộ ${totalSkills} skills + \`scripts/\` gốc + bộ công cụ quản lý \`_scripts/\` được gom gọn chung trong **1 thư mục duy nhất \`.agents/skills/\`** chuẩn \`agentskills.io\`, đi kèm **Menu cây 2 tầng (${branchCount} nhánh)**.

---

## Bước 1: Chạy script cài đặt CLI tùy chọn & Validate cây 2 tầng (1 lần)

### Windows (PowerShell)
\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1
\`\`\`

### Linux / macOS (Bash)
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh
\`\`\`

### Hoặc cài tay từng CLI (tùy chọn)
- **RTK (nén log CLI \`git\`/\`docker\`/tests):** \`cargo install --git https://github.com/rtk-ai/rtk\`
- **MarkItDown (đọc PDF/Office/HTML sang Markdown):** \`pip install "markitdown[all]"\`
- **CodeGraph (truy vết call-graph & blast radius):** \`cargo install --git https://github.com/colbymchenry/codegraph\`

---

## Bước 2: Validate cây Skills 2 tầng (sau khi thêm/sửa skill)

\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -ValidateOnly
\`\`\`
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --validate
\`\`\`

Kiểm tra: (1) Root \`manifest.json ≤ 2.5 KB\`, (2) ${branchCount} file \`branches/*.json ≤ 3 KB\`, (3) mọi \`path\`, \`reference\` & \`scripts_dir\` tồn tại thật trong \`.agents/skills/<slug>/\`, (4) không có \`SKILL.md\` mồ côi, (5) cảnh báo nếu \`SKILL.md > 12 KB\`.

---

## Bước 3: Khởi tạo CodeGraph index (Tùy chọn)
\`\`\`bash
codegraph init
\`\`\`

## Bước 4: Kiến trúc gom gọn trong \`.agents/skills/\` đã sẵn sàng
- \`AGENTS.md\` — Luật định tuyến 3 bước (Bước A -> B -> C) + chuẩn cập nhật vault
- \`.agents/skills/manifest.json\` — **Tầng 1 (Root, ≤ 2.5 KB):** danh sách ${branchCount} nhánh + \`core_skills\`
- \`.agents/skills/branches/<branch>.json\` — **Tầng 2 (${branchCount} nhánh, ≤ 3 KB/file):** routing entry (\`profile\`, \`triggers\`, \`conflicts_with\`, \`scripts_dir\`, \`summary\`)
- \`.agents/skills/<slug>/\` — Folder phẳng chuẩn \`agentskills.io\` gom chung \`SKILL.md\` (\`≤ 12 KB\`), \`references/upstream-full.md\` (nếu có) và \`scripts/*\` gốc (nếu có)
- \`.agents/skills/_scripts/route-skill.mjs\` — CLI định tuyến skill & liệt kê \`scripts/\`
- \`.agents/skills/_scripts/scaffold-skill.mjs\` — CLI tạo skill phẳng mới kèm \`scripts/run.*\`
`
}

function renderTaskBoardBase(): string {
  return `filters:
  and:
    - 'file.inFolder("docs/plans")'
    - 'file.ext == "md"'
    - 'file.name != "README"'

properties:
  note.status:
    displayName: "Status"
  note.module:
    displayName: "Module"
  note.wave:
    displayName: "Wave / Slice"
  note.tags:
    displayName: "Tags"
  note.updated:
    displayName: "Updated"

views:
  - type: table
    name: "Plans Table"
    sort:
      - property: note.updated
        direction: DESC
    order:
      - file.name
      - note.status
      - note.module
      - note.wave
      - note.tags
      - note.updated
  - type: kanban
    name: "Plans Kanban"
    groupBy:
      property: note.status
      direction: ASC
    groupOrder:
      - draft
      - in-progress
      - done
    order:
      - file.name
      - note.module
      - note.wave
      - note.updated
`
}

function renderChangeLogBase(): string {
  return `filters:
  and:
    - 'file.inFolder("docs/changes")'
    - 'file.ext == "md"'
    - 'file.name != "README"'

properties:
  note.module:
    displayName: "Module"
  note.kind:
    displayName: "Kind"
  note.status:
    displayName: "Status"
  note.supersedes:
    displayName: "Supersedes"
  note.updated:
    displayName: "Date"

views:
  - type: table
    name: "Changes Timeline"
    sort:
      - property: note.updated
        direction: DESC
    order:
      - file.name
      - note.module
      - note.kind
      - note.status
      - note.supersedes
      - note.updated
  - type: table
    name: "By Module"
    groupBy:
      property: note.module
      direction: ASC
    sort:
      - property: note.updated
        direction: DESC
    order:
      - file.name
      - note.kind
      - note.status
      - note.updated
`
}

function renderChangesReadme(today: string): string {
  return `---
status: active
tags: [changes, tracklog, guide]
updated: ${today}
---

# Sharded Change Log (\`docs/changes/\`)

Liên kết: [[00-Index]] · [[Change-Log.base|Change-Log]] · [[architecture]]

Thư mục lưu **từng bản ghi thay đổi nhỏ độc lập** (\`1 thay đổi = 1 file .md\`, tự gom lên bảng \`docs/Change-Log.base\`) thay vì dồn chung 1 file \`TRACKLOG.md\` khổng lồ — tránh tràn token và tránh xung đột Git khi chạy nhiều nhánh/subagent.

## 1. Khi nào PHẢI tạo file (Same-Commit Blocker)
- Thêm/bỏ/đổi bảng, cột khóa, migration DB, hoặc dữ liệu lịch sử.
- Đổi luồng dữ liệu, ranh giới transaction, hoặc state machine nghiệp vụ.
- Thêm/bỏ/đổi hợp đồng API/CLI/event công khai (path, payload, validate, mã lỗi, phân quyền).
- Đổi tích hợp hệ thống ngoài, cơ chế auth, hoặc biến môi trường \`.env\`.

**Miễn trừ (KHÔNG tạo file để chống rác):** đổi tên biến/hàm nội bộ, refactor không đổi đầu vào/ra, sửa bug cục bộ không đổi hợp đồng, chỉnh UI/CSS nhỏ, thêm unit test hoặc index thuần hiệu năng.

## 2. Quy tắc bất biến & Mẫu file (\`docs/changes/YYYY-MM-DD-<module>-<slug>.md\`)
- Không sửa/xóa lịch sử cũ. Nếu quyết định cũ bị thay thế: tạo file mới có \`supersedes: "[[file-cũ]]"\` và đổi frontmatter file cũ sang \`status: superseded\`.
- Đồng thời cập nhật trạng thái hiện hành vào \`[[architecture]]\` / \`[[runbook]]\` / \`[[conventions]]\` ngay trong cùng commit.

\`\`\`markdown
---
status: active
module: <tên-module>
kind: schema | api | flow | integration | config
supersedes: ""
updated: YYYY-MM-DD
---

# <Tiêu đề ngắn gọn thay đổi>

- **Trước:** <hành vi / cấu trúc dữ liệu trước khi sửa>
- **Sau:** <hành vi / cấu trúc mới sau khi sửa>
- **Lý do:** <vì sao đổi, quyết định từ ai/yêu cầu nào>
- **Thay đổi kèm theo:** <migration, controller/service, spec, config>
- **Dữ liệu cũ / Tương thích:** <cần backfill/migrate gì, hoặc "tương thích ngược">
\`\`\`
`
}

function renderPlansReadme(today: string): string {
  return `---
status: active
tags: [plans, checkpoint, guide]
updated: ${today}
---

# Split Plans & Session Checkpoints (\`docs/plans/\`)

Liên kết: [[00-Index]] · [[Task-Board.base|Task-Board]]

Mọi kế hoạch lưu **duy nhất** tại \`docs/plans/\` (không tạo \`docs/superpowers/\` hay \`.agents/plan/\`), tự động hiển thị Kanban trên \`docs/Task-Board.base\`.

## 1. Task đơn (1 phiên): \`docs/plans/YYYY-MM-DD-<slug>.md\`
Dùng YAML frontmatter (\`status: draft | in-progress | done\`, \`module\`, \`tags\`, \`updated\`) + checklist \`- [ ]\`. Khi xong việc đổi \`status: done\`.

## 2. Epic lớn / Đa phân hệ (Tách nhỏ chống mất context xuyên phiên)
Khi việc trải qua nhiều phiên hoặc nhiều phân hệ, tách thành **1 Master Checkpoint mỏng + các file Lô con**:
1. **\`docs/plans/<epic>/00-master.md\`:**
   - Mở đầu bằng callout \`> [!IMPORTANT] Resume Here\` ghi rõ lô nào \`[x]\` đã xong (kèm commit + số test pass), lô nào \`[ ]\` chạy tiếp.
   - Chứa bảng **Decision Gates** (chốt các điểm mơ hồ BA/BE/FE trước khi code) và thứ tự **Waves** (nhóm nào chạy tuần tự, nhóm nào chạy song song không đụng file).
2. **\`docs/plans/<epic>/01-<slice>.md\`, \`02-<slice>.md\`...:**
   - Mỗi phiên / mỗi subagent **chỉ nạp 1 file lô nhỏ** (\`≤ 100\` dòng): \`Phạm vi file\` → \`Checklist Step 1..N\` → \`Bằng chứng test/build\` → \`Ghi chú thực hiện & độ lệch\`.
   - Xong lô nào phải tick \`[x]\`, ghi bằng chứng test và cập nhật \`00-master.md\` xuống ổ đĩa ngay trước khi qua lô mới.
`
}

function renderSystemTopologyCanvas(projectName: string): string {
  const canvas = {
    nodes: [
      {
        id: 'a100000000000001',
        type: 'file',
        file: 'docs/00-Index.md',
        x: -360,
        y: -220,
        width: 300,
        height: 120,
      },
      {
        id: 'a100000000000002',
        type: 'file',
        file: 'docs/wiki/architecture.md',
        x: 60,
        y: -220,
        width: 300,
        height: 120,
      },
      {
        id: 'b200000000000001',
        type: 'text',
        text: '### Client / Entry\nHTTP, CLI, or UI boundary',
        x: -440,
        y: 0,
        width: 240,
        height: 120,
        color: '5',
      },
      {
        id: 'b200000000000002',
        type: 'text',
        text: `### ${projectName}\nCore application & domain logic`,
        x: -120,
        y: 0,
        width: 260,
        height: 120,
        color: '4',
      },
      {
        id: 'b200000000000003',
        type: 'text',
        text: '### Data & External\nDatabase, cache, queues, 3rd-party APIs',
        x: 220,
        y: 0,
        width: 260,
        height: 120,
        color: '2',
      },
    ],
    edges: [
      {
        id: 'e300000000000001',
        fromNode: 'a100000000000001',
        fromSide: 'right',
        toNode: 'a100000000000002',
        toSide: 'left',
        label: 'Wiki Map',
      },
      {
        id: 'e300000000000002',
        fromNode: 'b200000000000001',
        fromSide: 'right',
        toNode: 'b200000000000002',
        toSide: 'left',
        label: 'Request',
      },
      {
        id: 'e300000000000003',
        fromNode: 'b200000000000002',
        fromSide: 'right',
        toNode: 'b200000000000003',
        toSide: 'left',
        label: 'Read / Write',
      },
    ],
  }
  return `${JSON.stringify(canvas, null, 2)}\n`
}

export function generateStackFiles(
  options: StackExportOptions,
  allSkills: SkillItem[],
): GeneratedStackFile[] {
  const projectName = options.projectName.trim() || 'my-project'
  const today = new Date().toISOString().slice(0, 10)
  const resolved = resolveSkills(allSkills)
  const branchCount = groupByDomain(resolved).length
  const files: GeneratedStackFile[] = []

  if (options.includeSystemPrompt) {
    files.push({
      path: 'AGENTS.md',
      content: renderAgentsMd(projectName, resolved.length, branchCount),
    })
  }

  if (options.includeDocs) {
    files.push(
      {
        path: 'docs/INIT.md',
        content: renderInitMd(projectName, today, resolved.length, branchCount),
      },
      {
        path: 'docs/00-Index.md',
        content: `---
status: active
project: ${projectName}
tags: [index, wiki-map]
updated: ${today}
---

# Project Index (\`${projectName}\`)

## 1. Anti Re-Init & Tree Routing Rule
- **Step A:** Read \`AGENTS.md\` + \`.agents/skills/manifest.json\` (Root Index \`≤ 2 KB\`). Do not read \`skills-index.md\` or bulk-load \`SKILL.md\` at startup.
- **Step B:** Open 1–2 matching \`.agents/skills/branches/<branch>.json\` files.
- **Step C:** Load max **2–3 \`SKILL.md\`** files matching \`profile\`, \`triggers\`, and \`conflicts_with\`.
- Never overwrite existing \`docs/wiki/\` agreements silently; keep \`[[wikilinks]]\` intact.

## 2. Repository Structure
- \`<src-root>/\` — Source code
- \`<test-root>/\` — Unit & integration tests
- \`.agents/skills/\` — Unified flat \`agentskills.io\` Skills Vault (\`manifest.json\` -> \`branches/*.json\` -> \`<slug>/{SKILL.md, references/, scripts/}\` + \`_scripts/\` Vault CLIs)
- \`docs/wiki/\` — Live current-state Obsidian snapshots (fast startup context)
- \`docs/changes/\` — Sharded immutable change records (\`YYYY-MM-DD-<module>-<slug>.md\`, indexed by \`docs/Change-Log.base\`)
- \`docs/plans/\` — Single plans or split multi-session wave slices (\`<epic>/00-master.md\` + \`01-<slice>.md\`, indexed by \`docs/Task-Board.base\`)
- \`docs/architecture/\` — JSON Canvas topology maps (\`system-topology.canvas\`)

## 3. Wiki Map
- [[INIT]] — First-time user setup & tree validator guide (run once)
- [[skills-index]] — Human-readable Wiki overview of the ${resolved.length} skills across ${branchCount} branches
- [[Task-Board.base|Task-Board]] — Obsidian Base (Table & Kanban) tracking plans & wave slices in \`docs/plans/\`
- [[Change-Log.base|Change-Log]] — Obsidian Base indexing sharded schema/API/flow changes in \`docs/changes/\`
- [[system-topology.canvas|system-topology]] — Obsidian JSON Canvas architecture & data-flow topology
- [[architecture]] — Current system boundaries, data flow, and external dependencies
- [[conventions]] — Naming, layering, code style, and boundary guardrails
- [[runbook]] — Build, test, run commands, and known gotchas
- [[adr-log]] — Architectural decisions and trade-offs
`,
      },
      {
        path: 'docs/Task-Board.base',
        content: renderTaskBoardBase(),
      },
      {
        path: 'docs/Change-Log.base',
        content: renderChangeLogBase(),
      },
      {
        path: 'docs/changes/README.md',
        content: renderChangesReadme(today),
      },
      {
        path: 'docs/plans/README.md',
        content: renderPlansReadme(today),
      },
      {
        path: 'docs/architecture/system-topology.canvas',
        content: renderSystemTopologyCanvas(projectName),
      },
      {
        path: 'docs/wiki/skills-index.md',
        content: buildSkillsIndexMarkdown(allSkills, '../../.agents/skills'),
      },
      {
        path: 'docs/wiki/architecture.md',
        content: `---
status: active
tags: [architecture]
updated: ${today}
---

# Architecture Overview — ${projectName}

Liên kết: [[00-Index]] · [[system-topology.canvas|system-topology]]

- **System type:** \`<ví dụ: REST API / CLI / Web App / Worker>\`
- **Core modules:**
  - \`<module-a>\`: \`<trách nhiệm chính>\`
  - \`<module-b>\`: \`<trách nhiệm chính>\`
- **Key data flow:** \`<entry point> -> <processing> -> <storage/external>\`
- **External dependencies:** \`<DB, message broker, third-party APIs>\`
`,
      },
      {
        path: 'docs/wiki/conventions.md',
        content: `---
status: active
tags: [conventions, security]
updated: ${today}
---

# Conventions & Guardrails

Liên kết: [[00-Index]] · [[adr-log]]

## Naming & Placement
- Files/classes/modules: \`<kebab-case|PascalCase>\` — \`<ví dụ thực tế của dự án>\`.
- Tests: \`<tên-file-test>\` đặt tại \`<đường-dẫn-test>\`.

## Layering & Quality Limits
- Layer order: \`<ví dụ: Controller/Handler -> Service -> Repository/Client>\`.
- Reuse existing utilities before adding dependencies or speculative abstractions.
- Validate paths, auth tokens, and file limits at every boundary, and add 1 focused test for risky branches.
`,
      },
      {
        path: 'docs/wiki/runbook.md',
        content: `---
status: active
tags: [runbook, ops]
updated: ${today}
---

# Runbook & Gotchas — ${projectName}

Liên kết: [[00-Index]] · [[INIT]]

- **First-time setup & validate tree:** \`./.agents/skills/_scripts/ensure-global-stack.ps1\` (see \`docs/INIT.md\`)
- **Validate 2-tier tree only:** \`./.agents/skills/_scripts/ensure-global-stack.ps1 -ValidateOnly\` / \`bash ./.agents/skills/_scripts/ensure-global-stack.sh --validate\`
- **Install / Build:** \`<lệnh build>\`
- **Run tests:** \`<lệnh test>\`
- **Known gotchas:** \`<ghi nhanh các lỗi môi trường/build đã gặp để các phiên sau không mò lại>\`
`,
      },
      {
        path: 'docs/wiki/adr-log.md',
        content: `---
status: active
tags: [adr, decisions]
updated: ${today}
---

# Architecture Decision Log

Liên kết: [[00-Index]] · [[architecture]]

## ADR-001: 2-Tier Tree Menu Skills Architecture (Root -> Branch -> Skill)
- **Status:** Accepted (${today})
- **Context:** Flat routing manifests grow linearly with skill count, inflating startup context and risking conflicting instructions across domains.
- **Decision:** Split routing into Tier 1 Root \`manifest.json\` (≤ 2 KB) -> Tier 2 \`branches/<branch>.json\` (≤ 3 KB each) -> Tier 3 \`SKILL.md\` (≤ 12 KB) + verbatim \`references/upstream-full.md\`; enforce 3-step Progressive Tree Routing, max 2–3 skills, mutual exclusion, and \`stack-specific\` gating in \`AGENTS.md\`.
- **Consequences:** Startup skill discovery stays under ~2 KB regardless of total catalog size.
`,
      },
    )
  }

  if (options.includeScripts) {
    const skillsWithUrl = resolved.filter((s) => Boolean(s.skillMdUrl?.trim()))
    const psEntries = skillsWithUrl
      .map(
        (s) =>
          `  @{ RelPath = '${escapePsSingleQuoted(s.safeSlug)}'; Url = '${escapePsSingleQuoted(s.skillMdUrl.trim())}' }`,
      )
      .join('\n')
    const shEntries = skillsWithUrl
      .map(
        (s) =>
          `  "${escapeShDoubleQuoted(s.safeSlug)}|${escapeShDoubleQuoted(s.skillMdUrl.trim())}"`,
      )
      .join('\n')

    files.push(
      {
        path: '.agents/skills/_scripts/ensure-global-stack.ps1',
        content: `#Requires -Version 5.1
# Usage: ./.agents/skills/_scripts/ensure-global-stack.ps1 [-ValidateOnly]
param(
    [switch]$ValidateOnly
)
$ErrorActionPreference = "Stop"

$skillsDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Test-SkillsVault {
    param([string]$RootDir)
    $manifestPath = Join-Path $RootDir "manifest.json"
    if (-not (Test-Path $manifestPath)) {
        throw "Missing Root manifest.json at $manifestPath"
    }
    $rootBytes = (Get-Item $manifestPath).Length
    if ($rootBytes -gt 2560) {
        Write-Warning "Root manifest.json exceeds 2.5KB ($rootBytes bytes)"
    } else {
        Write-Host "[ok] Root manifest.json = $rootBytes bytes (<= 2560)"
    }

    $root = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $expectedPaths = @{}
    $errors = 0
    $totalSkills = 0

    foreach ($branch in $root.branches) {
        $branchRel = ($branch.path -replace '/', '\\')
        $branchFull = Join-Path $RootDir $branchRel
        if (-not (Test-Path $branchFull)) {
            Write-Warning "Missing branch manifest: $($branch.path)"
            $errors++
            continue
        }
        $bBytes = (Get-Item $branchFull).Length
        if ($bBytes -gt 3072) {
            Write-Warning "Branch manifest exceeds 3KB ($bBytes bytes): $($branch.path)"
        }
        $branchData = Get-Content $branchFull -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($skill in $branchData.skills) {
            $totalSkills++
            $expectedPaths[$skill.path] = $true
            $fullPath = Join-Path $RootDir ($skill.path -replace '/', '\\')
            if (-not (Test-Path $fullPath)) {
                Write-Warning "Missing SKILL.md for $($skill.id): $($skill.path)"
                $errors++
                continue
            }
            $size = (Get-Item $fullPath).Length
            if ($size -gt 12288) {
                Write-Warning "SKILL.md exceeds 12KB ($size bytes): $($skill.path)"
            }
            if ($skill.reference) {
                $refFull = Join-Path $RootDir ($skill.reference -replace '/', '\\')
                if (-not (Test-Path $refFull)) {
                    Write-Warning "Missing reference file for $($skill.id): $($skill.reference)"
                    $errors++
                }
            }
            if ($skill.scripts_dir) {
                $scriptsFull = Join-Path $RootDir ($skill.scripts_dir -replace '/', '\\')
                if (-not (Test-Path $scriptsFull)) {
                    Write-Warning "Missing scripts directory for $($skill.id): $($skill.scripts_dir)"
                    $errors++
                } elseif ((Get-ChildItem -Path $scriptsFull -Recurse -File).Count -eq 0) {
                    Write-Warning "Empty scripts directory for $($skill.id): $($skill.scripts_dir)"
                    $errors++
                }
            }
        }
    }

    $diskSkills = Get-ChildItem -Path $RootDir -Filter "SKILL.md" -Recurse -File
    foreach ($f in $diskSkills) {
        $relUnix = $f.FullName.Substring($RootDir.Length + 1) -replace '\\\\', '/'
        if (-not $expectedPaths.ContainsKey($relUnix)) {
            Write-Warning "Orphan SKILL.md not listed in branches/*.json: $relUnix"
            $errors++
        }
    }

    $docsDir = Join-Path (Resolve-Path (Join-Path $RootDir "..\..")).Path "docs"
    $docsIndex = Join-Path $docsDir "00-Index.md"
    if (Test-Path $docsIndex) {
        $allDocsFiles = Get-ChildItem -Path $docsDir -Recurse -File
        $docNames = @{}
        foreach ($df in $allDocsFiles) {
            $docNames[$df.Name] = $true
            $docNames[$df.BaseName] = $true
        }
        $idxRaw = Get-Content $docsIndex -Raw -Encoding UTF8
        $wlMatches = [regex]::Matches($idxRaw, '\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?\]\]')
        foreach ($m in $wlMatches) {
            $target = $m.Groups[1].Value.Trim()
            $leaf = ($target -split '/')[-1]
            if ($leaf -and $leaf -ne 'wikilinks' -and -not $docNames.ContainsKey($leaf)) {
                Write-Warning "Broken [[wikilink]] in docs/00-Index.md: [[$target]]"
                $errors++
            }
        }
    }

    if ($errors -gt 0) {
        throw "2-Tier Skills Tree validation failed with $errors error(s)."
    }
    Write-Host "[ok] 2-Tier Skills Tree valid: $($root.branches.Count) branches, $totalSkills skills, 0 orphans."
}

if ($ValidateOnly) {
    Test-SkillsVault -RootDir $skillsDir
    exit 0
}

Write-Host "First-time setup for ${projectName} (CLI tools + 2-tier skills check)..."

function Ensure-CargoRepo {
    param([string]$BinName, [string]$RepoUrl)
    if (Get-Command $BinName -ErrorAction SilentlyContinue) {
        Write-Host "[ok] $BinName already installed"
    } elseif (Get-Command cargo -ErrorAction SilentlyContinue) {
        Write-Host "[install] Installing $BinName from $RepoUrl ..."
        cargo install --git $RepoUrl
    } else {
        Write-Warning "$BinName not found and cargo is not installed. Repo: $RepoUrl"
    }
}

Ensure-CargoRepo -BinName "rtk" -RepoUrl "https://github.com/rtk-ai/rtk"
Ensure-CargoRepo -BinName "codegraph" -RepoUrl "https://github.com/colbymchenry/codegraph"

if (Get-Command markitdown -ErrorAction SilentlyContinue) {
    Write-Host "[ok] markitdown already installed"
} elseif (Get-Command pip -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing markitdown[all] ..."
    pip install "markitdown[all]"
} else {
    Write-Warning "markitdown not found and pip is not installed. Repo: https://github.com/microsoft/markitdown"
}

New-Item -ItemType Directory -Force -Path $skillsDir | Out-Null

$skills = @(
${psEntries}
)

foreach ($item in $skills) {
  $dir = Join-Path $skillsDir ($item.RelPath -replace '/', '\\')
  $file = Join-Path $dir "SKILL.md"
  if (-not (Test-Path $file)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Write-Host "Fetching $($item.RelPath)..."
    Invoke-WebRequest -Uri $item.Url -OutFile $file -UseBasicParsing
  }
}

Test-SkillsVault -RootDir $skillsDir
`,
      },
      {
        path: '.agents/skills/_scripts/ensure-global-stack.sh',
        content: `#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
SKILLS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

validate_skills_vault() {
  local manifest="$SKILLS_DIR/manifest.json"
  if [ ! -f "$manifest" ]; then
    echo "[error] Missing Root manifest.json at $manifest" >&2
    return 1
  fi

  local root_bytes
  root_bytes=$(wc -c < "$manifest" | tr -d ' ')
  if [ "$root_bytes" -gt 2560 ]; then
    echo "[warn] Root manifest.json exceeds 2.5KB ($root_bytes bytes)" >&2
  else
    echo "[ok] Root manifest.json = $root_bytes bytes (<= 2560)"
  fi

  local py_bin=""
  if command -v python3 >/dev/null 2>&1; then py_bin="python3"
  elif command -v python >/dev/null 2>&1; then py_bin="python"
  fi

  if [ -n "$py_bin" ]; then
    "$py_bin" - "$SKILLS_DIR" "$manifest" << 'PYEOF'
import json, os, sys
root, manifest_path = sys.argv[1], sys.argv[2]
root_data = json.load(open(manifest_path, encoding="utf-8"))
expected = set()
errors = 0

for branch in root_data.get("branches", []):
    b_path = branch.get("path", "")
    b_full = os.path.join(root, b_path)
    if not os.path.isfile(b_full):
        print(f"[warn] Missing branch manifest: {b_path}", file=sys.stderr)
        errors += 1
        continue
    b_size = os.path.getsize(b_full)
    if b_size > 3072:
        print(f"[warn] Branch manifest > 3KB ({b_size}B): {b_path}", file=sys.stderr)
    b_data = json.load(open(b_full, encoding="utf-8"))
    for s in b_data.get("skills", []):
        p = s.get("path", "")
        expected.add(p)
        full = os.path.join(root, p)
        if not os.path.isfile(full):
            print(f"[warn] Missing SKILL.md: {p}", file=sys.stderr)
            errors += 1
        else:
            sz = os.path.getsize(full)
            if sz > 12288:
                print(f"[warn] SKILL.md > 12KB ({sz}B): {p}", file=sys.stderr)
        ref = s.get("reference")
        if ref and not os.path.isfile(os.path.join(root, ref)):
            print(f"[warn] Missing reference: {ref}", file=sys.stderr)
            errors += 1
        sdir = s.get("scripts_dir")
        if sdir:
            sfull = os.path.join(root, sdir)
            if not os.path.isdir(sfull) or not any(fs for _, _, fs in os.walk(sfull)):
                print(f"[warn] Missing or empty scripts_dir: {sdir}", file=sys.stderr)
                errors += 1

for dirpath, _, filenames in os.walk(root):
    if "SKILL.md" in filenames:
        rel = os.path.relpath(os.path.join(dirpath, "SKILL.md"), root).replace("\\\\", "/")
        if rel not in expected:
            print(f"[warn] Orphan SKILL.md not in branches/*.json: {rel}", file=sys.stderr)
            errors += 1

docs_dir = os.path.normpath(os.path.join(root, "..", "..", "docs"))
docs_index = os.path.join(docs_dir, "00-Index.md")
if os.path.isfile(docs_index):
    import re
    doc_names = set()
    for dp, _, fns in os.walk(docs_dir):
        for fn in fns:
            doc_names.add(fn)
            doc_names.add(os.path.splitext(fn)[0])
    idx_raw = open(docs_index, encoding="utf-8").read()
    for m in re.finditer(r"\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?\]\]", idx_raw):
        target = m.group(1).strip()
        leaf = target.split("/")[-1]
        if leaf and leaf != "wikilinks" and leaf not in doc_names:
            print(f"[warn] Broken [[wikilink]] in docs/00-Index.md: [[{target}]]", file=sys.stderr)
            errors += 1

if errors:
    sys.exit(f"2-Tier Skills Tree validation failed with {errors} error(s).")
print(f"[ok] 2-Tier Skills Tree valid: {len(root_data.get('branches', []))} branches, {len(expected)} skills, 0 orphans.")
PYEOF
  else
    echo "[info] python not found; skipping deep branch tree check."
  fi
}

if [ "\${1:-}" = "--validate" ]; then
  validate_skills_vault
  exit 0
fi

echo "First-time setup for ${projectName} (CLI tools + 2-tier skills check)..."

ensure_cargo_repo() {
  local bin_name="$1"
  local repo_url="$2"
  if command -v "$bin_name" >/dev/null 2>&1; then
    echo "[ok] $bin_name already installed"
  elif command -v cargo >/dev/null 2>&1; then
    echo "[install] Installing $bin_name from $repo_url ..."
    cargo install --git "$repo_url"
  else
    echo "[skip] $bin_name not found and cargo is not installed. Repo: $repo_url"
  fi
}

ensure_cargo_repo "rtk" "https://github.com/rtk-ai/rtk"
ensure_cargo_repo "codegraph" "https://github.com/colbymchenry/codegraph"

if command -v markitdown >/dev/null 2>&1; then
  echo "[ok] markitdown already installed"
elif command -v pip >/dev/null 2>&1; then
  echo "[install] Installing markitdown[all] ..."
  pip install "markitdown[all]"
else
  echo "[skip] markitdown not found and pip is not installed. Repo: https://github.com/microsoft/markitdown"
fi

mkdir -p "$SKILLS_DIR"

SKILLS=(
${shEntries}
)

for entry in "\${SKILLS[@]}"; do
  rel="\${entry%%|*}"
  url="\${entry#*|}"
  target="$SKILLS_DIR/$rel/SKILL.md"
  if [ ! -f "$target" ]; then
    mkdir -p "$SKILLS_DIR/$rel"
    echo "Fetching $rel..."
    curl -fsSL "$url" -o "$target"
  fi
done

validate_skills_vault
`,
      },
      {
        path: '.agents/skills/_scripts/route-skill.mjs',
        content: ROUTE_SKILL_MJS_SOURCE,
      },
      {
        path: '.agents/skills/_scripts/scaffold-skill.mjs',
        content: SCAFFOLD_SKILL_MJS_SOURCE,
      },
    )
  }

  if (options.embedSkillFiles) {
    files.push({
      path: '.agents/skills/manifest.json',
      content: buildRootManifestJson(allSkills),
    })

    for (const branchFile of buildBranchManifestFiles(allSkills)) {
      files.push(branchFile)
    }

    for (const skill of resolved) {
      const path = sanitizeRelativePathPure(`.agents/skills/${skill.safeSlug}/SKILL.md`)
      if (!path) continue
      // Verbatim passthrough for upstream/core SKILL.md when available; never trim or mutate bytes.
      const content =
        skill.cachedSkillMd.length > 0
          ? skill.cachedSkillMd
          : `---\nname: ${skill.safeSlug}\nprofile: ${skill.resolvedProfile}\ndescription: ${skill.resolvedSummary}\n---\n\n# ${skill.name}\n\n${skill.resolvedSummary}\n\n- Source: ${skill.repoUrl}\n${skill.staticPath ? `- Static Vault URL: ${skill.staticPath}\n` : ''}`
      files.push({
        path,
        content,
      })

      if (
        (skill.cachedReferenceMd && skill.cachedReferenceMd.length > 0) ||
        skill.referenceStaticPath
      ) {
        const refPath = sanitizeRelativePathPure(
          `.agents/skills/${skill.safeSlug}/references/upstream-full.md`,
        )
        if (refPath) {
          files.push({
            path: refPath,
            content:
              skill.cachedReferenceMd && skill.cachedReferenceMd.length > 0
                ? skill.cachedReferenceMd
                : `# ${skill.name} — Upstream Reference\n\nStatic URL: ${skill.referenceStaticPath}\n`,
          })
        }
      }

      if (skill.scripts && skill.scripts.length > 0) {
        for (const sc of skill.scripts) {
          const scriptPath = sanitizeRelativePathPure(
            `.agents/skills/${skill.safeSlug}/scripts/${sc.name}`,
          )
          if (!scriptPath) continue
          const cachedBody = skill.cachedScripts?.[sc.name]
          files.push({
            path: scriptPath,
            content:
              cachedBody !== undefined
                ? cachedBody
                : `# Upstream script placeholder (${sc.name})\n# Static URL: ${sc.staticPath}\n`,
          })
        }
      } else if (skill.cachedScripts) {
        for (const [scName, scContent] of Object.entries(skill.cachedScripts)) {
          const scriptPath = sanitizeRelativePathPure(
            `.agents/skills/${skill.safeSlug}/scripts/${scName}`,
          )
          if (!scriptPath) continue
          files.push({
            path: scriptPath,
            content: scContent,
          })
        }
      }
    }
  }

  return files.filter((f) => sanitizeRelativePathPure(f.path) !== null)
}
