import { buildVaultScripts } from './vaultScripts.ts'
import {
  renderTestRunnerAgentMd,
  renderAgentsMd,
  renderInitMd,
  renderSrsReadme,
  renderChangesReadme,
  renderPlansReadme,
} from './vaultDocs.ts'
import {
  applyConflictResolution
} from './conflictTree.ts'
import {
  getSkillScope,
  SKILL_CATEGORIES,
  type ExportProfileFilter, type GeneratedStackFile,
  type SkillItem,
  type SkillProfile,
  type StackExportOptions
} from './types.ts'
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
} from './conflictTree.ts'

export { STACK_DISPLAY_LABELS, type StackGroupDefinition, STACK_GROUPS, type StackPresetDefinition, EXPORT_STACK_PRESETS } from './vaultStackPresets.ts'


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

const BRANCH_SCOPE_DESCRIPTIONS: Record<string, { name: string; scope: string }> = {
  'core-baseline': {
    name: 'Core Baseline',
    scope: 'Always-on Karpathy + Caveman + Deslop + Spec Kit SDD + Markdown/wiki indexing.',
  },
  superpowers: {
    name: 'Superpowers Workflow',
    scope: 'On-demand deep workflow: spec, plan, subagent, TDD, debug.',
  },
  frontend: {
    name: 'Frontend (Angular & React)',
    scope: 'Google Angular Signals, Vercel React, RTL testing & strict TS.',
  },
  'backend-java': {
    name: 'Backend Java (Spring Boot)',
    scope: 'Spring Boot 3/4, Hibernate/JPA, Oracle/Liquibase, Security 6, TDD & verify.',
  },
  'arch-security': {
    name: 'Architecture & Security',
    scope: 'REST API design, Hexagonal Ports/Adapters, OpenAPI contracts & OWASP AppSec.',
  },
  custom: {
    name: 'Custom',
    scope: 'Project-specific custom skills indexed via docs/00-Index.md.',
  },
}

const ALWAYS_ON_SLUGS = ['karpathy-guidelines', 'caveman']

const DEFAULT_CORE_SLUGS = new Set([
  'karpathy-guidelines',
  'caveman',
  'deslop-please',
  'obsidian-markdown',
  'verification-before-completion',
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

  const alwaysOn = ALWAYS_ON_SLUGS.filter((slug) => resolved.some((s) => s.safeSlug === slug))

  return `{
  "version": 4,
  "generated_at": ${JSON.stringify(generatedAt)},
  "routing": { "max_branches": null, "max_active_skills": null, "mode": "java-react-angular" },
  "always_on": ${JSON.stringify(alwaysOn)},
  "core_skills": ${JSON.stringify(coreSkills)},
  "branches": [
${branches.join(',\n')}
  ]
}
`
}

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
    '> 2. **Bước B:** Mở các file nhánh `.agents/skills/branches/<branch>.json` (`≤ 3 KB`) khớp tác vụ.',
    '> 3. **Bước C:** Tự quyết định số lượng `SKILL.md` cần nạp theo input; nạp đủ skill khớp tác vụ, tuân thủ `conflicts_with`, `optional-style` opt-in, và `stack-specific` đúng repo.',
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

const FE_ONLY_STACKS = new Set(['angular', 'react', 'typescript'])
const BE_ONLY_STACKS = new Set(['java', 'oracle'])
const BE_ONLY_SLUGS = new Set(['api-design', 'hexagonal-architecture'])

/** Partition skills into independent Frontend and Backend vaults; core, workflow, contract-first & security-review stay shared in both. */
export function partitionSkillsForFeBe(allSkills: SkillItem[]): {
  frontend: SkillItem[]
  backend: SkillItem[]
} {
  const frontend: SkillItem[] = []
  const backend: SkillItem[] = []

  for (const skill of allSkills) {
    const scope = skill.scope ?? getSkillScope(skill.category)
    const stack = (inferProfileAndStack(skill).stack ?? '').toLowerCase()
    const slug = sanitizeSlug(skill.slug || skill.name)
    if (scope === 'backend-java' || BE_ONLY_STACKS.has(stack) || BE_ONLY_SLUGS.has(slug)) {
      backend.push(skill)
    } else if (scope === 'frontend' || FE_ONLY_STACKS.has(stack)) {
      frontend.push(skill)
    } else {
      frontend.push(skill)
      backend.push(skill)
    }
  }

  return { frontend, backend }
}

function generateSingleRepoFiles(
  options: StackExportOptions,
  allSkills: SkillItem[],
  roleScope: 'fullstack' | 'frontend' | 'backend' = 'fullstack',
): GeneratedStackFile[] {
  const projectName = options.projectName.trim() || 'my-project'
  const today = new Date().toISOString().slice(0, 10)
  const resolved = resolveSkills(allSkills)
  const branchCount = groupByDomain(resolved).length
  const files: GeneratedStackFile[] = []

  if (options.includeSystemPrompt) {
    files.push(
      {
        path: 'AGENTS.md',
        content: renderAgentsMd(projectName, resolved.length, branchCount, roleScope),
      },
      {
        path: '.agents/agents/test-runner.md',
        content: renderTestRunnerAgentMd(roleScope),
      },
    )
  }

  const exportMode = options.exportMode ?? 'init'

  if (options.includeDocs) {
    files.push(
      {
        path: 'docs/INIT.md',
        content: renderInitMd(projectName, today, resolved.length, branchCount),
      },
      {
        path: 'docs/wiki/skills-index.md',
        content: buildSkillsIndexMarkdown(allSkills, '../../.agents/skills'),
      },
    )

    if (exportMode === 'init') {
      files.push(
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
- **Step B:** Open matching \`.agents/skills/branches/<branch>.json\` files.
- **Step C:** Load the matching \`SKILL.md\` files needed for the task input (AI decides count; respect \`profile\`, \`triggers\`, and \`conflicts_with\`).
- Never overwrite existing \`docs/wiki/\` agreements silently; keep \`[[wikilinks]]\` intact.

## 2. Repository Structure
- \`<src-root>/\` — Source code
- \`<test-root>/\` — Unit & integration tests
- \`.agents/agents/test-runner.md\` — Read-only test runner subagent (\`>= 2\` test classes / slice verification, exit-code safe)
- \`.agents/skills/\` — Unified flat \`agentskills.io\` Skills Vault (\`manifest.json\` -> \`branches/*.json\` -> \`<slug>/{SKILL.md, references/, scripts/}\` + \`_scripts/\` Vault CLIs)
- \`docs/wiki/\` — Live current-state Markdown snapshots (fast startup context)
- \`docs/srs/\` — SRS source docs (\`.docx\`/\`.pdf\`/\`.xlsx\`), cached \`.md\` via \`markitdown\`, and prototype audit template
- \`docs/changes/\` — Sharded immutable change records (\`YYYY-MM-DD-<module>-<slug>.md\`)
- \`docs/plans/\` — Single plans or split multi-session wave slices (\`<epic>/00-master.md\` + \`01-<slice>.md\`)

## 3. Wiki & Project Rules Map
- [[INIT]] — First-time user setup & tree validator guide (run once)
- [[skills-index]] — Overview of the ${resolved.length} skills across ${branchCount} branches (incl. Custom Skills)
- [[architecture]] — Current system boundaries, data flow, and external dependencies
- [[conventions]] — Naming, layering, code style, and global project rules
- [[runbook]] — Build, test, run commands, and known gotchas
- [[adr-log]] — Architectural decisions and trade-offs
<!-- Register dedicated domain/module rules below (docs/wiki/rules-<topic>.md) as a wikilink + 1-line "When to apply" trigger -->
`,
      },
      {
        path: 'docs/srs/README.md',
        content: renderSrsReadme(today),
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
        path: 'docs/wiki/architecture.md',
        content: `---
status: active
tags: [architecture]
updated: ${today}
---

# Architecture Overview — ${projectName}

Liên kết: [[00-Index]]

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
- **Validate 2-tier tree only:** \`./.agents/skills/_scripts/ensure-global-stack.ps1 -ValidateOnly\` / \`bash ./.agents/skills/_scripts/ensure-global-stack.sh --validate\` (also refreshes \`.agents/local-tools.json\`)
- **Local CLI status (gitignore):** \`.agents/local-tools.json\` — auto-generated snapshot of \`codegraph\` (installed/indexed/auto_sync_hooks), \`rtk\`, \`deslop_please\`, \`markitdown\`, and \`gh\` for AI routing (recommended in \`.gitignore\` together with \`.codegraph/\`)
- **CodeGraph re-index:** \`codegraph sync --quiet\` (incremental update after edits/pulls) or \`codegraph index --force\` (full rebuild)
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
- **Decision:** Split routing into Tier 1 Root \`manifest.json\` (≤ 2 KB) -> Tier 2 \`branches/<branch>.json\` (≤ 3 KB each) -> Tier 3 \`SKILL.md\` (≤ 12 KB) + verbatim \`references/upstream-full.md\`; enforce 3-step Progressive Tree Routing, input-driven skill selection (no hard cap), mutual exclusion, and \`stack-specific\` gating in \`AGENTS.md\`.
- **Consequences:** Startup skill discovery stays under ~2 KB regardless of total catalog size.
`,
        },
      )
    }
  }

  if (options.includeScripts) {
    files.push(...buildVaultScripts(projectName, resolved))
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

export function generateStackFiles(
  options: StackExportOptions,
  allSkills: SkillItem[],
): GeneratedStackFile[] {
  if ((options.exportLayout ?? 'single') === 'split-fe-be') {
    const baseName = options.projectName.trim() || 'my-project'
    const { frontend, backend } = partitionSkillsForFeBe(allSkills)
    const feFiles = generateSingleRepoFiles(
      { ...options, projectName: `${baseName}-frontend`, exportLayout: 'single' },
      frontend,
      'frontend',
    ).map((f) => ({ path: `frontend/${f.path}`, content: f.content }))
    const beFiles = generateSingleRepoFiles(
      { ...options, projectName: `${baseName}-backend`, exportLayout: 'single' },
      backend,
      'backend',
    ).map((f) => ({ path: `backend/${f.path}`, content: f.content }))
    return [...feFiles, ...beFiles].filter((f) => sanitizeRelativePathPure(f.path) !== null)
  }

  return generateSingleRepoFiles(options, allSkills, 'fullstack')
}
