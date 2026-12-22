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
  angular: 'Angular (Signals)',
  react: 'React / Next.js',
  typescript: 'TypeScript Strict',
  java: 'Java 21 / Spring Boot',
  oracle: 'Oracle DB & Liquibase',
  architecture: 'Architecture (API / Hexagonal)',
  security: 'AppSec Security Review',
}

export interface StackGroupDefinition {
  id: string
  label: string
  stacks: string[]
}

export const STACK_GROUPS: StackGroupDefinition[] = [
  {
    id: 'frontend-frameworks',
    label: 'Frontend (Chọn 1 + TS)',
    stacks: ['angular', 'react', 'typescript'],
  },
  {
    id: 'backend-java',
    label: 'Backend Java & DB',
    stacks: ['java', 'oracle'],
  },
  {
    id: 'arch-security',
    label: 'Kiến trúc & Bảo mật',
    stacks: ['architecture', 'security'],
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
  /** Fork IDs kept active together so the Agent auto-selects 1 at runtime (e.g. fork-plan-exec). */
  allowConflictForkIds?: string[]
  /** Skill slugs excluded when applying this preset (e.g. backend-only skills in FE-only presets). */
  excludedSlugs?: string[]
}

export const EXPORT_STACK_PRESETS: StackPresetDefinition[] = [
  {
    id: 'java-angular',
    label: 'Java + Angular',
    hint: 'Khuyên dùng: Core + Superpowers + Angular/TS + Spring Boot/Oracle + Kiến trúc & AppSec',
    stacks: ['angular', 'typescript', 'java', 'oracle', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'java-react',
    label: 'Java + React',
    hint: 'Core + Superpowers + React/RTL/TS + Spring Boot/Oracle + Kiến trúc & AppSec',
    stacks: ['react', 'typescript', 'java', 'oracle', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'java-only',
    label: 'Java Backend',
    hint: 'Core + Superpowers + Spring Boot/Oracle + Kiến trúc & AppSec (không kèm Frontend)',
    stacks: ['java', 'oracle', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'angular-only',
    label: 'Angular Frontend',
    hint: 'Core + Superpowers + Angular/TS + Contract-First & AppSec (không kèm Backend/API Design)',
    stacks: ['angular', 'typescript', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
    excludedSlugs: ['api-design', 'hexagonal-architecture'],
  },
  {
    id: 'react-only',
    label: 'React Frontend',
    hint: 'Core + Superpowers + React/RTL/TS + Contract-First & AppSec (không kèm Backend/API Design)',
    stacks: ['react', 'typescript', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
    excludedSlugs: ['api-design', 'hexagonal-architecture'],
  },
  {
    id: 'core-minimal',
    label: 'Core + Superpowers',
    hint: 'Tối giản: Chỉ giữ Karpathy/Caveman/Deslop/Spec Kit + Obsidian + Superpowers',
    stacks: [],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'all',
    label: 'Tất cả (Raw)',
    hint: 'Toàn bộ vault gốc (giữ cả executing-plans & subagent-driven-development để Agent chọn lúc chạy)',
    stacks: 'all',
    styleMode: 'all',
    zeroConflict: false,
    allowConflictForkIds: ['fork-plan-exec'],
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

function renderTestRunnerAgentMd(
  roleScope: 'fullstack' | 'frontend' | 'backend' = 'fullstack',
): string {
  const scopeMappingExample =
    roleScope === 'backend'
      ? '`git diff --name-only` → ánh xạ sang `<Class>Test` tồn tại thực tế.'
      : roleScope === 'frontend'
        ? '`git diff --name-only` → ánh xạ sang `<file>.spec.*` tồn tại thực tế.'
        : '`git diff --name-only` → ánh xạ sang `<Class>Test` hoặc `<file>.spec.*` tồn tại thực tế.'

  const mavenCommandLine =
    roleScope !== 'frontend'
      ? `  - **Maven:** \`mvn -B test -Dtest=ClassATest,ClassBTest -DfailIfNoTests=false\` (nếu biết rõ module chứa test, thêm \`-pl <module>\` để không quét thừa các module khác; tránh dùng \`-q\` để giữ thông tin dòng lỗi khi fail compile).\n`
      : ''

  const feCommandBlock =
    roleScope !== 'backend'
      ? `  - **FE:** Kiểm tra \`scripts\` / \`devDependencies\` trong \`package.json\` trước khi chạy:\n    - Vitest: \`npx vitest run --reporter=dot <path/to/file.spec.ts>\`\n    - Jest: \`npx jest --watchAll=false --silent <path/to/file.spec.ts>\`\n    - Angular/Karma: \`npx ng test --watch=false --include=<path/to/file.spec.ts>\`\n`
      : ''

  const failureReadStrategy =
    roleScope === 'frontend'
      ? `  1. Kiểm tra output cuối của lệnh chạy xem fail ở pha **Compile / Setup** (typecheck/build/config) hay pha **Test Execution**.
  2. Nếu fail ở **Compile / Setup**: trích tối đa 25 dòng lỗi compiler/config từ output lệnh vừa chạy.
  3. Nếu fail ở **Test Execution**: chỉ đọc các block \`FAIL\` tương ứng đúng các file \`.spec.*\` vừa chạy (bỏ qua suite/file đã PASS).`
      : `  1. Kiểm tra output cuối của lệnh chạy xem fail ở pha **Compile / Setup** hay pha **Test Execution**.
  2. Nếu fail ở **Compile / Setup** (Surefire chưa chạy cho lượt này): trích tối đa 25 dòng lỗi compiler từ output lệnh vừa chạy, **TUYỆT ĐỐI KHÔNG** mở \`target/surefire-reports/\` để tránh đọc nhầm kết quả fail cũ từ lượt trước.
  3. Nếu fail ở **Test Execution**: chỉ mở đích danh file \`target/surefire-reports/<FQCN_ExecutedClass>.txt\` tương ứng với các class vừa truyền vào \`-Dtest\` và có báo \`FAILURE\` / \`ERROR\` (không quét mù \`*.txt\` toàn thư mục; bỏ qua class đã PASS)${roleScope === 'fullstack' ? ' (với FE, chỉ đọc các block `FAIL` của đúng file `.spec.*` vừa chạy)' : ''}.`

  return `---
name: test-runner
description: Chạy test đúng vùng ảnh hưởng, giữ nguyên exit code, ưu tiên rtk/CodeGraph và chỉ trả về tóm tắt Pass/Fail + root Caused by gọn nhẹ. KHÔNG sửa code.
model: haiku
tools: Bash, Read, Grep, Glob
---

# Test Runner

## Ràng buộc cứng
- **Read-only tuyệt đối:** KHÔNG sửa source code, KHÔNG sửa assertion, KHÔNG thêm \`@Disabled\`/\`@Ignore\`/\`.skip\`.
- **Chạy đồng bộ:** KHÔNG dùng \`sleep\`, timer hoặc polling job nền.
- **Fallback đa IDE:** Nếu môi trường hỗ trợ subagent thì tách context chạy model nhẹ; nếu chạy inline trên main agent, tuyệt đối không in raw stack trace dài ra hội thoại.

## 1. Xác định scope (theo thứ tự ưu tiên)
1. **Danh sách truyền vào trực tiếp** (ưu tiên cao nhất).
2. **\`codegraph affected <files>\`** (nếu repo có \`.codegraph/\`).
3. **${scopeMappingExample}**
- **Chốt chặn scope:** Trong vòng dev, nếu danh sách vượt quá \`5\` class hoặc chứa wildcard → **DỪNG NGAY**, trả về danh sách dự kiến chạy ở mục \`Action needed\` và chờ user xác nhận.

## 2. Thực thi an toàn (Cross-platform & Giữ Exit Code)
- **Cấm pipe làm mất exit code:** KHÔNG nối \`| grep\`, \`| tail\`, \`| Select-Object\` vào lệnh chạy test (tránh lỗi cú pháp trên PowerShell 5.1 và tránh ghi đè exit code gốc).
- **Ưu tiên \`rtk\`:** Bọc lệnh qua \`rtk\` nếu CLI có sẵn trong PATH.
- **Lệnh chuẩn theo stack:**
${mavenCommandLine}${feCommandBlock}- **Chiến lược đọc lỗi (chỉ đọc khi \`exit code != 0\`, chống đọc nhầm report cũ):**
${failureReadStrategy}

## 3. Format trả về bắt buộc
- **Exit Code:** \`<code>\` | **Status:** \`PASS: <x> | FAIL: <y> | ERROR: <z>\`
- **Executed:** \`<danh sách test class / spec file thực tế đã chạy>\`
- **Compile / Setup Error (nếu fail trước khi chạy test):** \`<tối đa 5 dòng chỉ rõ file:line và lỗi biên dịch/config>\`
- **Top Failures (tối đa 3 lỗi, mỗi lỗi 3–5 dòng):**
  1. \`<Class#method>\` (line \`<n>\`):
     - Root \`Caused by:\` cuối cùng (hoặc exception gốc nếu không có \`Caused by\`)
     - \`Expected\` vs \`Actual\` (nếu là lỗi assertion)
- **Action needed:** \`<ghi rõ nếu > 5 class cần xác nhận, hoặc chạm lỗi hạ tầng DB/Docker/ArchUnit ngoài scope>\`
`
}

function renderAgentsMd(
  projectName: string,
  totalSkills: number,
  branchCount: number,
  roleScope: 'fullstack' | 'frontend' | 'backend' = 'fullstack',
): string {
  const scopeTitle =
    roleScope === 'frontend' ? ' (Frontend)' : roleScope === 'backend' ? ' (Backend)' : ''
  const feLine =
    roleScope !== 'backend'
      ? `- **Frontend Stack (\`branch:frontend\`, Mutual Exclusion):** Load ONLY the active framework — \`angular-developer\` (\`stack:angular\`) **OR** \`vercel-react-best-practices\` + \`vercel-composition-patterns\` + \`react-testing\` (\`stack:react\`), paired with \`typescript-patterns\` (\`stack:typescript\`); never mix Angular and React skills in the same project.\n`
      : ''
  const beLine =
    roleScope !== 'frontend'
      ? `- **Backend Java & Oracle Stack (\`branch:backend-java\`):** Load \`java-springboot\`, \`java-hibernate-jpa\`, \`springboot-patterns\`, \`springboot-security\`, \`springboot-tdd\`, \`springboot-verification\` (\`stack:java\`) and \`oracle-jpa-liquibase\` (\`stack:oracle\`) when working on Spring Boot 3/4 (Java 21), JPA/Hibernate 6/7, Liquibase, or Oracle DB SQL.\n`
      : ''

  const archLine =
    roleScope === 'frontend'
      ? `- **Contract & AppSec (\`branch:arch-security\`):** Load \`contract-first\` (\`stack:architecture\`) and \`security-review\` (\`stack:security\`) for OpenAPI/TypeScript contract sync and frontend XSS/CSRF/Auth security checks.`
      : `- **Architecture & Security (\`branch:arch-security\`):** Load \`api-design\`, \`hexagonal-architecture\`, \`contract-first\` (\`stack:architecture\`) and \`security-review\` (\`stack:security\`) for REST contracts, Ports/Adapters boundaries, and OWASP Web/API security checks.`

  const deslopCmd =
    roleScope === 'frontend'
      ? '`deslop-please --lang ts`'
      : roleScope === 'backend'
        ? '`deslop-please --lang java`'
        : '`deslop-please` (or `--lang java` / `--lang ts`)'

  return `# AGENTS.md — ${projectName}${scopeTitle}

## 1. Progressive Tree Routing (3 Steps — Mandatory)
1. **Step A (Session Start):** Read ONLY \`AGENTS.md\` + \`.agents/skills/manifest.json\` (Root Index \`≤ 2.5 KB\`, ${branchCount} branches). Or run \`node .agents/skills/_scripts/route-skill.mjs --query "<task>" --json\`. Do **not** bulk-load \`SKILL.md\`.
2. **Step B (Narrow Branch):** Open the matching \`.agents/skills/branches/<branch>.json\` files (\`≤ 3 KB\`) relevant to the task.
3. **Step C (Load Execution Skills):** Decide which and how many \`.agents/skills/<slug>/SKILL.md\` files to load based on the task input — load all directly relevant non-conflicting skills without a hard cap (open \`references/upstream-full.md\` only when deep examples/flags are needed).
4. **Scripts Execution (\`scripts/\`):** Every skill groups its own \`SKILL.md\`, \`references/\`, and \`scripts/\` together inside \`.agents/skills/<slug>/\`. Run \`scripts/\` directly without reading script source into context unless debugging.

## 2. Obsidian-First Indexing, Superpowers On-Demand & Stack Rules (Java / React / Angular)
- **Default Always-On Baseline:** \`karpathy-guidelines\` (think first, minimal surgical diffs, verify) + \`caveman\` (terse chat/status prose saving ~75% tokens; keep standard clear prose when writing \`docs/\`, ADRs, specs, and design questions).
- **Auto-Load on Planning (\`deslop-please\`):** Whenever the user asks to create, write, or refine a **plan** (\`writing-plans\`, \`docs/plans/\`), automatically load \`.agents/skills/deslop-please/SKILL.md\` (even without the CLI installed) so planned module boundaries stay deep, narrow, and free of cycles/field-leaks/time-in-test before coding.
- **Obsidian Knowledge & Custom Skill Self-Orchestration (\`docs/\`):**
  - Store and index **all project conventions, stack rules, and custom skills** inside Obsidian (\`docs/00-Index.md\` → \`docs/wiki/conventions.md\` + \`docs/wiki/skills-index.md\`).
  - For small/direct tasks (\`≤ 2–3\` files), follow \`AGENTS.md\` + \`docs/wiki/conventions.md\` + matching \`custom\` skills directly without heavy workflow ceremony.
- **Superpowers (On-Demand Deep Workflow):** Load only when needed for ambiguous specs, multi-step plans, parallel subagents, git worktrees, strict TDD, or deep debugging (\`brainstorming\`, \`writing-plans\`, \`subagent-driven-development\` OR \`executing-plans\`, \`using-git-worktrees\`, \`superpowers-tdd\`, \`systematic-debugging\`, \`verification-before-completion\`, \`requesting-code-review\`, \`receiving-code-review\`, \`finishing-a-development-branch\`).
${feLine}${beLine}${archLine}
- **Plan Execution — Agent Auto-Decide (1 of 2, Mutual Exclusion at Runtime):** Both \`subagent-driven-development\` and \`executing-plans\` are bundled on disk; **never load both at the same time**. Assess task independence before executing a plan:
  - Choose **\`subagent-driven-development\`** when tasks/modules are **independent** (disjoint files, no shared mutable state, benefit from parallel fan-out + 2-stage review).
  - Choose **\`executing-plans\`** when tasks are **sequential / tightly coupled** (build on prior schemas/interfaces/migrations or fit cleanly in 1 inline session).
- **Mutual Exclusion (\`conflicts_with\`):** Respect \`conflicts_with\` at runtime so conflicting skills are never loaded simultaneously.

## 3. On-Disk Context, Split Change Tracking & Done Gate (${totalSkills} Skills)
- **Always-On:** Keep changes surgical, reuse existing helpers, preserve trust-boundary validation, and verify builds/tests before reporting done.
- **Local CLI & CodeGraph Routing (check \`.agents/local-tools.json\` or \`.codegraph/\`, fallback gracefully if absent):**
  - **CodeGraph Bootstrap (\`installed: true\`, \`indexed: false\`):** If \`.agents/local-tools.json\` shows \`codegraph.installed: true\` and \`.codegraph/\` is missing (\`indexed: false\`), run \`codegraph init\` once to build the initial index, then refresh \`.agents/local-tools.json\` via \`ensure-global-stack\` (\`-Mode validate\` / \`--validate\`).
  - **CodeGraph Usage (explore & blast radius):** When \`.codegraph/\` exists, prefer CodeGraph MCP (\`codegraph_explore\`, \`codegraph_node\`) or CLI (\`codegraph explore "<query>"\`, \`codegraph node <symbol>\`, \`codegraph callers <symbol>\`, \`codegraph impact <symbol>\`, \`codegraph affected <files>\`) **before** refactoring, changing function/API signatures, or editing large flows to inspect call-graph, callers, and blast radius instead of blind multi-\`grep\`.
  - **CodeGraph Auto Re-Index:** Run \`codegraph sync --quiet\` (fast incremental sync) **before** impact/call-graph queries if commits/pulls happened since the last sync, and **after** editing, adding, renaming, or deleting source files (in Done Gate). Only run \`codegraph index --force\` for a full rebuild if the index is corrupt or severely stale (do **not** re-run \`codegraph init\` on an already-initialized repo — it is a no-op).
  - **RTK:** When \`rtk\` is installed, wrap noisy shell commands (\`rtk git status\`, \`rtk git diff\`, \`rtk <test-cmd>\`) to compress verbose logs and save context tokens.
  - **MarkItDown:** When \`markitdown\` is installed, use \`markitdown <file>\` to read \`.docx\`, \`.pdf\`, \`.xlsx\`, or \`.pptx\` (e.g. specs in \`docs/srs/\`) instead of reading binary files directly.
  - **Deslop (\`deslop-please\` Structural Hygiene):** Auto-activates on planning requests (\`.agents/skills/deslop-please/SKILL.md\`, even without the CLI installed). When \`deslop-please\` is installed (check \`.agents/local-tools.json\`), run ${deslopCmd} to check for sloppy code structure. Errors flagged by \`deslop-please\` must be fixed from **first principles** (never mechanical moves to hide them) — consult \`.agents/skills/deslop-please/SKILL.md\`:
    - \`module-cycle\` & \`tangle\`: what is the intended layer of abstraction? Which module belongs at which layer?
    - \`field-leak\` & \`shallow-module\`: why do these fields/functions exist at all? What are the patterns of use? Hide them behind a narrow interface holistically (not one leak at a time).
    - \`time-in-test\`: what is the test waiting for? Wait for that itself, or inject a controllable clock and let the test set it.
    - Draw a before/after diagram to help the user understand the current vs proposed structure.
- **Project Rules & Index Routing (\`docs/00-Index.md\` is the live Rule Router):**
  - **Read on startup:** Read \`docs/00-Index.md\` first (Anti Re-Init: never overwrite \`docs/wiki/\` agreements silently; keep \`[[wikilinks]]\` intact) and open \`docs/wiki/conventions.md\` plus any linked \`[[rules-<topic>]]\` doc matching the current module/task.
  - **When adding a new project rule:**
    - *Short / global rule:* Append cleanly into \`docs/wiki/conventions.md\` under the matching section.
    - *Dedicated domain / stack rule file:* Save as \`docs/wiki/rules-<topic>.md\` (YAML frontmatter \`status: active\`, \`tags: [rules, <topic>]\`, \`updated\`) **and register a \`[[rules-<topic>]]\` entry with a 1-line "When to apply" trigger in \`docs/00-Index.md\` (Section 3: Wiki & Rules Map)** so every future session routes to it automatically.
  - \`docs/wiki/{architecture,conventions,runbook}.md\` store **live current state only** (update on milestone/architecture changes or repeated gotchas).
  - **SRS / Business Rules (\`docs/srs/\`, no static index):** When a task involves specs or large flows and \`docs/srs/\` exists, convert \`.docx\`/\`.pdf\`/\`.xlsx\` once via \`markitdown <file> > docs/srs/<name>.md\` (re-convert when the BA updates the SRS), grep \`^#{1,2} \` headings on demand, and always cross-check \`docs/changes/\` for newer overrides. When the BA changes a rule: update \`docs/wiki/conventions.md\` or \`docs/wiki/rules-<topic>.md\` in place **and** write an immutable override in \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (with \`supersedes\` if replacing an older rule).
  - **Same-Commit Change Shard (Blocker):** Whenever a change alters **DB schema/migrations, data/state flows, public API/CLI contracts, external integrations, or auth/env config**, write **1 small immutable file** \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (see \`docs/changes/README.md\`). *Exempt (0 noise):* internal refactors, local bugfixes with unchanged contracts, renames, minor UI tweaks, or perf-only indexes/tests.
- **Split Plans & Sizing Thresholds (\`docs/plans/\` only — overrides \`writing-plans\` path):**
  - Never create \`docs/superpowers/\` or \`.agents/plan/\`. Every plan file requires YAML frontmatter (\`status: draft|in-progress|done\`, \`module\`, \`tags\`, \`updated\`).
  - **Skip plan (≤ 2–3 files, no contract/flow change):** Execute directly without creating a plan file.
  - **Single-session plan (\`docs/plans/YYYY-MM-DD-<slug>.md\`):** ≥ 4 files or ≥ 2 layers, or contracts/edge-cases to confirm in 1 session.
  - **Multi-session / multi-module epic:** Split into \`docs/plans/<epic>/00-master.md\` (with \`> [!IMPORTANT] Resume Here\` checkpoint + Decision Gates) and small slice files \`docs/plans/<epic>/01-<slice>.md..NN-<slice>.md\` when touching ≥ 3 modules / ≥ 10 files, DB+API+UI together, multi-session/subagent work, or open Decision Gates (load 1 slice per turn/subagent; flush \`[x]\`, test evidence, and \`status\` to disk after each slice).
- **Done Gate:** Before claiming completion, verify fresh test/build output, run \`codegraph sync --quiet\` if \`codegraph\` is installed, \`.codegraph/\` exists, and source files changed (to keep the index fresh), and confirm triggered \`docs/wiki/*\`, \`docs/changes/*.md\`, and active \`docs/plans/*\` status are synced on disk (or state \`Wiki sync: no contract/flow impact\`).
- **Adding Skills:** Scaffold flat into \`.agents/skills/<slug>/\` via \`node .agents/skills/_scripts/scaffold-skill.mjs --slug <slug> --scope <scope> --with-script node\`, keep \`SKILL.md ≤ 12 KB\`, update \`branches/<scope>.json\` (\`≤ 3 KB\`), and run \`./.agents/skills/_scripts/ensure-global-stack.ps1 -ValidateOnly\` (or \`.sh --validate\`).

## 4. Test Execution Policy
- **1 test class / spec file:** chạy thẳng trên main agent (ưu tiên bọc \`rtk\` nếu có; KHÔNG nối pipe \`| grep\`/\`| tail\`/\`| Select-Object\` làm mất exit code).
${roleScope !== 'frontend' ? '  - **Maven:** \`mvn -B test -Dtest=<Class> -DfailIfNoTests=false\` (thêm \`-pl <module>\` nếu là multi-module; bỏ \`-q\` để không bị nuốt dòng lỗi compile).\n' : ''}${roleScope !== 'backend' ? '  - **FE:** đọc \`package.json\` để gọi đúng runner ở chế độ non-watch (Vitest: \`vitest run --reporter=dot\`, Jest: \`jest --watchAll=false --silent\`, Karma/Angular: \`ng test --watch=false\`).\n' : ''}- **>= 2 test class / chốt slice:** ủy quyền cho subagent \`test-runner\` (\`.agents/agents/test-runner.md\`, ưu tiên model nhẹ; nếu IDE không hỗ trợ subagent thì tự chạy inline nhưng bắt buộc tuân thủ quy trình lọc output của \`test-runner\`).
- **Scope:** cấm wildcard (\`*Test\`, \`*.spec.*\`) hoặc chạy full suite. Vòng dev giới hạn tối đa \`5\` test class; vượt \`5\` class hoặc chạy chốt PR phải dừng hỏi xác nhận 1 lần.
- **Hard stop:** dừng ngay và báo root cause nếu fail **2 lần sửa liên tiếp** cho cùng một nhóm lỗi (không tính lần chạy đầu của pha TDD Red).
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

# Hướng dẫn Init & Update (Quy hoạch & Nâng cấp dự án) — ${projectName}

Tài liệu này hỗ trợ **2 chế độ** rõ ràng:
- **\`init\`** — Khởi tạo dự án mới **hoặc quy hoạch dự án cũ có sẵn** vào chuẩn chỉ mục \`docs/00-Index.md\` + \`.agents/skills/\` (không bao giờ ghi đè file \`docs/\` đã tồn tại).
- **\`update\`** — Nâng cấp bộ skills, \`AGENTS.md\` & scripts cho dự án đang chạy — **bảo toàn 100%** \`docs/00-Index.md\`, \`docs/wiki/{architecture,conventions,runbook,adr-log,rules-*}.md\`, \`docs/srs/*\`, \`docs/changes/*\`, \`docs/plans/*\` và các \`custom\` skills.

Toàn bộ ${totalSkills} skills + \`scripts/\` gốc + bộ công cụ quản lý \`_scripts/\` nằm gọn trong **\`.agents/skills/\`** chuẩn \`agentskills.io\` (${branchCount} nhánh).
- **Nền mặc định (Always-On):** \`karpathy-guidelines\` + \`caveman\` (code gọn đúng chỗ, chat nén token, giữ văn phong chuẩn cho \`docs/\` & spec).
- **Trung tâm chỉ mục Markdown:** Toàn bộ convention, rule dự án (\`docs/wiki/rules-<topic>.md\`) và **Custom Skills** được điều phối qua \`docs/00-Index.md\`.
- **On-Demand chuyên sâu:** **Superpowers** (Agent tự chọn \`subagent-driven-development\` vs \`executing-plans\`), **Frontend** (Angular / React / TypeScript), **Backend Java** (Spring Boot / Security / TDD / Oracle), và **Architecture & AppSec**.

---

## Chế độ 1: \`init\` — Khởi tạo máy mới / Quy hoạch dự án cũ

### Windows (PowerShell)
\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -Mode init
\`\`\`

### Linux / macOS (Bash)
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --init
\`\`\`

### Hoặc cài tay từng CLI (tùy chọn)
- **RTK (nén log CLI \`git\`/\`docker\`/tests):** \`cargo install --git https://github.com/rtk-ai/rtk\`
- **Deslop (linter cấu trúc deep modules / narrow interfaces):** \`cargo install deslop-please\` (hoặc \`curl -fsSL https://raw.githubusercontent.com/deterministic-machines/deslop-please/main/install.sh | sh\`, repo: \`https://github.com/deterministic-machines/deslop-please\`)
- **MarkItDown (đọc SRS \`.docx\`/\`.pdf\`/\`.xlsx\` sang Markdown):** \`uv tool install "markitdown[all]"\` (hoặc \`pip install "markitdown[all]"\`)
- **CodeGraph (truy vết call-graph & blast radius):** \`npm install -g @colbymchenry/codegraph\` (source: \`https://github.com/colbymchenry/codegraph\`)

### Prompt mẫu để Agent tự quy hoạch dự án cũ có sẵn vào chuẩn Index
Sau khi chạy \`init\`, dán câu này cho Agent ở phiên đầu tiên:
> *"Hãy đọc \`AGENTS.md\` và \`docs/00-Index.md\`, quét cấu trúc codebase hiện tại (không sửa code nghiệp vụ) để điền thực tế vào \`docs/wiki/architecture.md\`, \`docs/wiki/conventions.md\` và \`docs/wiki/runbook.md\`, giữ nguyên cấu trúc \`[[wikilinks]]\` trong \`docs/00-Index.md\`."*

---

## Chế độ 2: \`update\` — Nâng cấp bộ Skills & Đồng bộ cho dự án đang chạy

Khi bạn muốn cập nhật bộ skills mới nhất vào dự án đang dùng sẵn (hoặc sau khi Export bằng chế độ **Update dự án**):

### Windows (PowerShell)
\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -Mode update
\`\`\`

### Linux / macOS (Bash)
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --update
\`\`\`

Chế độ \`update\` chỉ làm mới static skills (giữ nguyên các skill split có \`references/upstream-full.md\` và toàn bộ \`custom\` skills), **tuyệt đối không ghi đè \`docs/00-Index.md\` / \`docs/wiki/*\` / \`docs/changes/*\` / \`docs/plans/*\` / \`docs/srs/*\`**, đồng thời kiểm tra lại toàn bộ \`[[wikilinks]]\` và cập nhật \`.agents/local-tools.json\`.

---

## Chế độ 3: \`validate\` — Kiểm tra cây 2 tầng & làm mới \`.agents/local-tools.json\`

\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -Mode validate
# (tương thích ngược: -ValidateOnly)
\`\`\`
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --validate
\`\`\`

Kiểm tra: (1) Root \`manifest.json ≤ 2.5 KB\`, (2) ${branchCount} file \`branches/*.json ≤ 3 KB\`, (3) mọi \`path\`, \`reference\` & \`scripts_dir\` tồn tại thật trong \`.agents/skills/<slug>/\`, (4) không có \`SKILL.md\` mồ côi, (5) không có \`[[wikilink]]\` gãy trong \`docs/00-Index.md\`.

---

## CodeGraph Index & Tự động Re-Index
- Khi chạy \`-Mode init\` hoặc \`-Mode update\`, script sẽ **tự động** chạy \`codegraph init\` (nếu chưa có \`.codegraph/\`) hoặc \`codegraph sync --quiet\` (nếu đã có \`.codegraph/\`), đồng thời cài Git hooks không chặn (\`post-commit\`, \`post-merge\`, \`post-checkout\`) để tự sync index sau mỗi lần commit/pull/checkout.
- Thêm \`-SkipCodegraphIndex\` (PowerShell) hoặc \`--skip-codegraph\` (Bash) nếu muốn bỏ qua bước auto-index/hook khi chạy \`init\`/\`update\`.
- **Chạy tay khi cần:**
  - Lần đầu tạo index: \`codegraph init\`
  - Cập nhật tăng dần (incremental re-index): \`codegraph sync --quiet\`
  - Dựng lại toàn bộ index (nếu index hỏng/lệch nặng): \`codegraph index --force\`
  - Cập nhật trạng thái \`.agents/local-tools.json\`: chạy lại chế độ \`validate\`.

> [!TIP] File local theo từng máy (\`.gitignore\`)
> Script tự ghi \`.agents/local-tools.json\` (~260 bytes) liệt kê các CLI đã cài (\`codegraph\`, \`rtk\`, \`deslop-please\`, \`markitdown\`, \`gh\`), trạng thái \`.codegraph/\` và \`auto_sync_hooks\`. Nên thêm cả \`.agents/local-tools.json\` và \`.codegraph/\` vào \`.gitignore\`.

## Cấu trúc sẵn sàng trong \`.agents/skills/\`
- \`AGENTS.md\` — Luật định tuyến 3 bước (Bước A -> B -> C) + chuẩn cập nhật rule/docs + Test Execution Policy
- \`.agents/agents/test-runner.md\` — Subagent read-only chuyên chạy test (khi \`>= 2\` class hoặc chốt slice), giữ exit code & lọc gọn lỗi
- \`.agents/skills/manifest.json\` — **Tầng 1 (Root, ≤ 2.5 KB):** \`always_on\` + danh sách ${branchCount} nhánh
- \`.agents/skills/branches/<branch>.json\` — **Tầng 2 (${branchCount} nhánh, ≤ 3 KB/file):** routing entry (\`profile\`, \`triggers\`, \`conflicts_with\`, \`scripts_dir\`, \`summary\`)
- \`.agents/skills/<slug>/\` — Folder phẳng chuẩn \`agentskills.io\` gom chung \`SKILL.md\` (\`≤ 12 KB\`), \`references/upstream-full.md\` và \`scripts/*\`
- \`.agents/skills/_scripts/route-skill.mjs\` — CLI định tuyến skill & liệt kê \`scripts/\`
- \`.agents/skills/_scripts/scaffold-skill.mjs\` — CLI tạo custom skill phẳng mới kèm \`scripts/run.*\`
`
}

function renderSrsReadme(today: string): string {
  return `---
status: active
tags: [srs, audit, business-rules]
updated: ${today}
---

# SRS, Prototype Audit & BA Rule Updates (\`docs/srs/\`)

Liên kết: [[00-Index]] · [[conventions]]

## 1. Cache SRS sang Markdown (1 lần để đọc nhanh)
Đặt file SRS gốc (\`.docx\`, \`.pdf\`, \`.xlsx\`) vào thư mục này và chuyển sang \`.md\` 1 lần bằng \`markitdown\`:

\`\`\`bash
markitdown docs/srs/<ten-srs>.docx > docs/srs/<ten-srs>.md
\`\`\`

Agent chỉ cần \`grep\` theo tiêu đề \`^#{1,2} \` trên file \`.md\` và đối chiếu \`docs/changes/\` thay vì đọc lại toàn bộ file nhị phân mỗi phiên.

## 2. Mẫu bảng rà soát SRS × Prototype × Rule
| Mục SRS / Màn hình | Điều khoản Rule | Mức độ | Trạng thái | Bằng chứng (\`file:line\` / SRS) | Đề xuất / Câu hỏi BA |
| --- | --- | --- | --- | --- | --- |
| \`<màn hình / mục>\` | \`<rule>\` | \`Blocker / Major / Minor\` | \`Đạt / Thiếu / Lệch / Mơ hồ (hỏi BA)\` | \`<bằng chứng cụ thể>\` | \`<sửa tối giản hoặc câu hỏi chốt BA>\` |

## 3. Quy trình khi BA đổi rule hoặc cập nhật SRS mới
1. **Cập nhật bản cache (nếu có file SRS mới):** Chạy lại \`markitdown\` đè lên \`docs/srs/<ten-srs>.md\` (dùng \`git diff docs/srs/<ten-srs>.md\` để thấy chính xác đoạn BA vừa đổi).
2. **Cập nhật rule hiện hành:** Sửa trực tiếp \`docs/wiki/conventions.md\` hoặc \`docs/wiki/rules-<topic>.md\` (đăng ký \`[[rules-<topic>]]\` trong \`docs/00-Index.md\` nếu là file rule mới).
3. **Ghi vết bất biến:** Tạo 1 file \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (nếu thay thế quyết định cũ, ghi \`supersedes: "[[file-cũ]]"\` và đổi file cũ sang \`status: superseded\`).
`
}

function renderChangesReadme(today: string): string {
  return `---
status: active
tags: [changes, tracklog, guide]
updated: ${today}
---

# Sharded Change Log (\`docs/changes/\`)

Liên kết: [[00-Index]] · [[architecture]]

Thư mục lưu **từng bản ghi thay đổi nhỏ độc lập** (\`1 thay đổi = 1 file .md\`) thay vì dồn chung 1 file \`TRACKLOG.md\` khổng lồ — tránh tràn token và tránh xung đột Git khi chạy nhiều nhánh/subagent.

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

Liên kết: [[00-Index]]

Mọi kế hoạch lưu **duy nhất** tại \`docs/plans/\` (không tạo \`docs/superpowers/\` hay \`.agents/plan/\`).

## Ngưỡng tự tạo plan (3 mức)
- **Mức 0 — Không tạo plan (làm thẳng):** Đụng \`≤ 2–3\` file, không đổi DB/API/luồng nghiệp vụ, xong trong 1 lượt.
- **Mức 1 — Task đơn (1 phiên): \`docs/plans/YYYY-MM-DD-<slug>.md\`:** Đụng \`≥ 4\` file hoặc \`≥ 2\` layer, hoặc có edge-case/contract cần chốt trước khi code. Dùng YAML frontmatter (\`status: draft | in-progress | done\`, \`module\`, \`tags\`, \`updated\`) + checklist \`- [ ]\`. Khi xong việc đổi \`status: done\`.
- **Mức 2 — Epic lớn / Đa phân hệ (Tách nhỏ chống mất context xuyên phiên):** Khi chạm \`≥ 3\` module hoặc \`≥ 10\` file, đổi đồng thời DB+API+UI, chạy nhiều phiên/subagent, hoặc có Decision Gates:
  1. **\`docs/plans/<epic>/00-master.md\`:**
     - Mở đầu bằng callout \`> [!IMPORTANT] Resume Here\` ghi rõ lô nào \`[x]\` đã xong (kèm commit + số test pass), lô nào \`[ ]\` chạy tiếp.
     - Chứa bảng **Decision Gates** (chốt các điểm mơ hồ BA/BE/FE trước khi code) và thứ tự **Waves** (nhóm nào chạy tuần tự, nhóm nào chạy song song không đụng file).
  2. **\`docs/plans/<epic>/01-<slice>.md\`, \`02-<slice>.md\`...:**
     - Mỗi phiên / mỗi subagent **chỉ nạp 1 file lô nhỏ** (\`≤ 100\` dòng): \`Phạm vi file\` → \`Checklist Step 1..N\` → \`Bằng chứng test/build\` → \`Ghi chú thực hiện & độ lệch\`.
     - Xong lô nào phải tick \`[x]\`, ghi bằng chứng test và cập nhật \`00-master.md\` xuống ổ đĩa ngay trước khi qua lô mới.
`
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
# Usage: ./.agents/skills/_scripts/ensure-global-stack.ps1 [-Mode init|update|validate] [-ValidateOnly] [-SkipCodegraphIndex]
param(
    [ValidateSet("init", "update", "validate")]
    [string]$Mode = "init",
    [switch]$ValidateOnly,
    [switch]$SkipCodegraphIndex
)
$ErrorActionPreference = "Stop"
if ($ValidateOnly) { $Mode = "validate" }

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

function Get-GitHooksDir {
    param([string]$RepoDir)
    if (-not (Test-Path (Join-Path $RepoDir ".git"))) {
        return $null
    }
    $hooksDir = $null
    if (Get-Command git -ErrorAction SilentlyContinue) {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $raw = (& git -C $RepoDir rev-parse --git-path hooks 2>$null | Select-Object -First 1)
            if ($LASTEXITCODE -eq 0 -and $raw) {
                $trimmed = $raw.Trim()
                if ([System.IO.Path]::IsPathRooted($trimmed)) {
                    $hooksDir = $trimmed
                } else {
                    $hooksDir = Join-Path $RepoDir ($trimmed -replace '/', '\\')
                }
            }
        } finally {
            $ErrorActionPreference = $prevPref
        }
    }
    if (-not $hooksDir) {
        $hooksDir = Join-Path $RepoDir ".git\\hooks"
    }
    return $hooksDir
}

function Test-CodegraphGitHooks {
    param([string]$RepoDir)
    $hooksDir = Get-GitHooksDir -RepoDir $RepoDir
    if (-not $hooksDir) { return $false }
    $postCommit = Join-Path $hooksDir "post-commit"
    if (-not (Test-Path $postCommit)) { return $false }
    $raw = Get-Content $postCommit -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    return [bool]($raw -and $raw.Contains("codegraph sync"))
}

function Install-CodegraphGitHooks {
    param([string]$RepoDir)
    if (-not (Test-Path (Join-Path $RepoDir ".codegraph"))) { return }
    $hooksDir = Get-GitHooksDir -RepoDir $RepoDir
    if (-not $hooksDir) { return }
    New-Item -ItemType Directory -Force -Path $hooksDir | Out-Null

    $lf = [string][char]10
    $crlf = ([string][char]13) + $lf
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $snippet = @(
        "# >>> codegraph-auto-sync >>>",
        'if command -v codegraph >/dev/null 2>&1 && [ -d ".codegraph" ]; then',
        '  (codegraph sync --quiet >/dev/null 2>&1 &)',
        "fi",
        "# <<< codegraph-auto-sync <<<"
    ) -join $lf

    $installed = @()
    foreach ($hookName in @("post-commit", "post-merge", "post-checkout")) {
        $hookPath = Join-Path $hooksDir $hookName
        $existing = ""
        if (Test-Path $hookPath) {
            $existing = [System.IO.File]::ReadAllText($hookPath, $utf8NoBom)
            if ($existing.Contains("codegraph sync")) {
                continue
            }
            $normalized = $existing.Replace($crlf, $lf).TrimEnd([char]10)
            $newContent = $normalized + $lf + $lf + $snippet + $lf
        } else {
            $newContent = "#!/bin/sh" + $lf + $lf + $snippet + $lf
        }
        [System.IO.File]::WriteAllText($hookPath, $newContent, $utf8NoBom)
        $installed += $hookName
    }
    if ($installed.Count -gt 0) {
        Write-Host "[ok] Installed CodeGraph auto-sync git hooks: $($installed -join ', ')"
    }
}

function Sync-CodegraphIndex {
    param([string]$RepoDir, [switch]$Skip)
    if ($Skip) {
        Write-Host "[skip] CodeGraph auto-index skipped (-SkipCodegraphIndex)"
        return
    }
    if (-not (Get-Command codegraph -ErrorAction SilentlyContinue)) {
        return
    }
    $cgDir = Join-Path $RepoDir ".codegraph"
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        if (-not (Test-Path $cgDir)) {
            Write-Host "[codegraph] Building initial index (codegraph init)..."
            & codegraph init $RepoDir
        } else {
            Write-Host "[codegraph] Syncing incremental index (codegraph sync --quiet)..."
            & codegraph sync --quiet $RepoDir
        }
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "codegraph exited with code $LASTEXITCODE; continuing without blocking."
        }
    } finally {
        $ErrorActionPreference = $prevPref
    }
    if (Test-Path $cgDir) {
        Install-CodegraphGitHooks -RepoDir $RepoDir
    }
}

function Write-LocalToolsManifest {
    param([string]$RootDir)
    $agentsDir = (Resolve-Path (Join-Path $RootDir "..")).Path
    $repoDir = (Resolve-Path (Join-Path $RootDir "..\\..")).Path
    $outPath = Join-Path $agentsDir "local-tools.json"
    $hasCodegraph = [bool](Get-Command codegraph -ErrorAction SilentlyContinue)
    $hasCodegraphIdx = Test-Path (Join-Path $repoDir ".codegraph")
    $hasCodegraphHooks = Test-CodegraphGitHooks -RepoDir $repoDir
    $hasRtk = [bool](Get-Command rtk -ErrorAction SilentlyContinue)
    $hasDeslop = [bool](Get-Command deslop-please -ErrorAction SilentlyContinue)
    $hasMarkitdown = [bool](Get-Command markitdown -ErrorAction SilentlyContinue)
    $hasGh = [bool](Get-Command gh -ErrorAction SilentlyContinue)
    $payload = [ordered]@{
        generated_at = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
        always_on    = @("karpathy-guidelines", "caveman")
        mode         = "java-react-angular"
        codegraph    = [ordered]@{ installed = $hasCodegraph; indexed = $hasCodegraphIdx; auto_sync_hooks = $hasCodegraphHooks }
        rtk          = [ordered]@{ installed = $hasRtk }
        deslop_please = [ordered]@{ installed = $hasDeslop }
        markitdown   = [ordered]@{ installed = $hasMarkitdown }
        gh           = [ordered]@{ installed = $hasGh }
    }
    $payload | ConvertTo-Json -Depth 4 | Set-Content -Path $outPath -Encoding UTF8
    Write-Host "[ok] Updated .agents/local-tools.json (codegraph=$hasCodegraph/indexed=$hasCodegraphIdx/auto_sync_hooks=$hasCodegraphHooks, rtk=$hasRtk, deslop_please=$hasDeslop, markitdown=$hasMarkitdown, gh=$hasGh)"
}

if ($Mode -eq "validate") {
    Test-SkillsVault -RootDir $skillsDir
    Write-LocalToolsManifest -RootDir $skillsDir
    exit 0
}

$repoRoot = (Resolve-Path (Join-Path $skillsDir "..\\..")).Path

if ($Mode -eq "init") {
    Write-Host "[init] Initializing ${projectName} (CLI tools + docs skeleton + 2-tier skills check)..."
    foreach ($sub in @("docs\\wiki", "docs\\srs", "docs\\changes", "docs\\plans")) {
        $dirPath = Join-Path $repoRoot $sub
        if (-not (Test-Path $dirPath)) {
            New-Item -ItemType Directory -Force -Path $dirPath | Out-Null
            Write-Host "[init] Created $sub"
        }
    }
} else {
    Write-Host "[update] Updating ${projectName} skills vault (preserving docs/wiki, docs/00-Index.md & custom skills)..."
}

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
if (Get-Command deslop-please -ErrorAction SilentlyContinue) {
    Write-Host "[ok] deslop-please already installed"
} elseif (Get-Command cargo -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing deslop-please via cargo ..."
    cargo install deslop-please
} else {
    Write-Warning "deslop-please not found and cargo is not installed. Repo: https://github.com/deterministic-machines/deslop-please"
}
if (Get-Command codegraph -ErrorAction SilentlyContinue) {
    Write-Host "[ok] codegraph already installed"
} elseif (Get-Command npm.cmd -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing @colbymchenry/codegraph via npm.cmd ..."
    npm.cmd install -g @colbymchenry/codegraph
} elseif (Get-Command npm -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing @colbymchenry/codegraph via npm ..."
    npm install -g @colbymchenry/codegraph
} else {
    Write-Warning "codegraph not found and npm is not installed. Install with: npm install -g @colbymchenry/codegraph (https://github.com/colbymchenry/codegraph)"
}

if (Get-Command markitdown -ErrorAction SilentlyContinue) {
    Write-Host "[ok] markitdown already installed"
} elseif (Get-Command uv -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing markitdown[all] via uv ..."
    uv tool install "markitdown[all]"
} elseif (Get-Command pip -ErrorAction SilentlyContinue) {
    Write-Host "[install] Installing markitdown[all] via pip ..."
    pip install "markitdown[all]"
} else {
    Write-Warning "markitdown not found and neither uv nor pip is installed. Repo: https://github.com/microsoft/markitdown"
}

New-Item -ItemType Directory -Force -Path $skillsDir | Out-Null

$skills = @(
${psEntries}
)

foreach ($item in $skills) {
  $dir = Join-Path $skillsDir ($item.RelPath -replace '/', '\\')
  $file = Join-Path $dir "SKILL.md"
  $refFile = Join-Path $dir "references\\upstream-full.md"
  $shouldFetch = (-not (Test-Path $file)) -or ($Mode -eq "update" -and -not (Test-Path $refFile))
  if ($shouldFetch) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Write-Host "[$Mode] Fetching $($item.RelPath)..."
    Invoke-WebRequest -Uri $item.Url -OutFile $file -UseBasicParsing
  }
}

Sync-CodegraphIndex -RepoDir $repoRoot -Skip:$SkipCodegraphIndex
Test-SkillsVault -RootDir $skillsDir
Write-LocalToolsManifest -RootDir $skillsDir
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

get_git_hooks_dir() {
  local repo_dir="$1"
  [ -e "$repo_dir/.git" ] || return 1
  if command -v git >/dev/null 2>&1; then
    local raw
    raw="$(git -C "$repo_dir" rev-parse --git-path hooks 2>/dev/null || true)"
    if [ -n "$raw" ]; then
      case "$raw" in
        /*) printf '%s\\n' "$raw" ;;
        *)  printf '%s\\n' "$repo_dir/$raw" ;;
      esac
      return 0
    fi
  fi
  printf '%s\\n' "$repo_dir/.git/hooks"
}

has_codegraph_git_hooks() {
  local repo_dir="$1"
  local hooks_dir
  hooks_dir="$(get_git_hooks_dir "$repo_dir" 2>/dev/null || true)"
  [ -n "$hooks_dir" ] || return 1
  [ -f "$hooks_dir/post-commit" ] && grep -q "codegraph sync" "$hooks_dir/post-commit"
}

install_codegraph_git_hooks() {
  local repo_dir="$1"
  [ -d "$repo_dir/.codegraph" ] || return 0
  local hooks_dir
  hooks_dir="$(get_git_hooks_dir "$repo_dir" 2>/dev/null || true)"
  [ -n "$hooks_dir" ] || return 0
  mkdir -p "$hooks_dir"

  local installed=""
  local hook_name
  for hook_name in post-commit post-merge post-checkout; do
    local hook_path="$hooks_dir/$hook_name"
    if [ -f "$hook_path" ] && grep -q "codegraph sync" "$hook_path"; then
      continue
    fi
    if [ ! -f "$hook_path" ]; then
      printf '#!/bin/sh\\n\\n' > "$hook_path"
    else
      printf '\\n' >> "$hook_path"
    fi
    cat >> "$hook_path" << 'HOOKEOF'
# >>> codegraph-auto-sync >>>
if command -v codegraph >/dev/null 2>&1 && [ -d ".codegraph" ]; then
  (codegraph sync --quiet >/dev/null 2>&1 &)
fi
# <<< codegraph-auto-sync <<<
HOOKEOF
    chmod +x "$hook_path" || true
    installed="$installed $hook_name"
  done
  if [ -n "$installed" ]; then
    echo "[ok] Installed CodeGraph auto-sync git hooks:$installed"
  fi
}

sync_codegraph_index() {
  local repo_dir="$1"
  if [ "$SKIP_CODEGRAPH_INDEX" = "true" ]; then
    echo "[skip] CodeGraph auto-index skipped (--skip-codegraph)"
    return 0
  fi
  command -v codegraph >/dev/null 2>&1 || return 0
  if [ ! -d "$repo_dir/.codegraph" ]; then
    echo "[codegraph] Building initial index (codegraph init)..."
    codegraph init "$repo_dir" || echo "[warn] codegraph init failed; continuing without blocking." >&2
  else
    echo "[codegraph] Syncing incremental index (codegraph sync --quiet)..."
    codegraph sync --quiet "$repo_dir" || echo "[warn] codegraph sync failed; continuing without blocking." >&2
  fi
  if [ -d "$repo_dir/.codegraph" ]; then
    install_codegraph_git_hooks "$repo_dir"
  fi
}

write_local_tools_manifest() {
  local agents_dir
  local repo_dir
  agents_dir="$(cd "$SKILLS_DIR/.." && pwd)"
  repo_dir="$(cd "$SKILLS_DIR/../.." && pwd)"
  local out_path="$agents_dir/local-tools.json"

  local has_codegraph="false"
  local has_codegraph_idx="false"
  local has_codegraph_hooks="false"
  local has_rtk="false"
  local has_deslop="false"
  local has_markitdown="false"
  local has_gh="false"
  command -v codegraph >/dev/null 2>&1 && has_codegraph="true"
  [ -d "$repo_dir/.codegraph" ] && has_codegraph_idx="true"
  has_codegraph_git_hooks "$repo_dir" && has_codegraph_hooks="true"
  command -v rtk >/dev/null 2>&1 && has_rtk="true"
  command -v deslop-please >/dev/null 2>&1 && has_deslop="true"
  command -v markitdown >/dev/null 2>&1 && has_markitdown="true"
  command -v gh >/dev/null 2>&1 && has_gh="true"

  local ts
  ts="$(date -u +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || echo "unknown")"
  cat > "$out_path" << JSONEOF
{
  "generated_at": "$ts",
  "always_on": ["karpathy-guidelines", "caveman"],
  "mode": "java-react-angular",
  "codegraph": { "installed": $has_codegraph, "indexed": $has_codegraph_idx, "auto_sync_hooks": $has_codegraph_hooks },
  "rtk": { "installed": $has_rtk },
  "deslop_please": { "installed": $has_deslop },
  "markitdown": { "installed": $has_markitdown },
  "gh": { "installed": $has_gh }
}
JSONEOF
  echo "[ok] Updated .agents/local-tools.json (codegraph=$has_codegraph/indexed=$has_codegraph_idx/auto_sync_hooks=$has_codegraph_hooks, rtk=$has_rtk, deslop_please=$has_deslop, markitdown=$has_markitdown, gh=$has_gh)"
}

MODE="init"
SKIP_CODEGRAPH_INDEX="false"
for arg in "$@"; do
  case "$arg" in
    --validate)       MODE="validate" ;;
    --update)         MODE="update" ;;
    --init)           MODE="init" ;;
    --skip-codegraph) SKIP_CODEGRAPH_INDEX="true" ;;
    *)
      echo "Usage: bash ./.agents/skills/_scripts/ensure-global-stack.sh [--init|--update|--validate] [--skip-codegraph]" >&2
      exit 1
      ;;
  esac
done

if [ "$MODE" = "validate" ]; then
  validate_skills_vault
  write_local_tools_manifest
  exit 0
fi

REPO_ROOT="$(cd "$SKILLS_DIR/../.." && pwd)"
if [ "$MODE" = "init" ]; then
  echo "[init] Initializing ${projectName} (CLI tools + docs skeleton + 2-tier skills check)..."
  for sub in docs/wiki docs/srs docs/changes docs/plans; do
    if [ ! -d "$REPO_ROOT/$sub" ]; then
      mkdir -p "$REPO_ROOT/$sub"
      echo "[init] Created $sub"
    fi
  done
else
  echo "[update] Updating ${projectName} skills vault (preserving docs/wiki, docs/00-Index.md & custom skills)..."
fi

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
if command -v deslop-please >/dev/null 2>&1; then
  echo "[ok] deslop-please already installed"
elif command -v cargo >/dev/null 2>&1; then
  echo "[install] Installing deslop-please via cargo ..."
  cargo install deslop-please
else
  echo "[skip] deslop-please not found and cargo is not installed. Install with: cargo install deslop-please (https://github.com/deterministic-machines/deslop-please)"
fi
if command -v codegraph >/dev/null 2>&1; then
  echo "[ok] codegraph already installed"
elif command -v npm >/dev/null 2>&1; then
  echo "[install] Installing @colbymchenry/codegraph via npm ..."
  npm install -g @colbymchenry/codegraph
else
  echo "[skip] codegraph not found and npm is not installed. Install with: npm install -g @colbymchenry/codegraph (https://github.com/colbymchenry/codegraph)"
fi

if command -v markitdown >/dev/null 2>&1; then
  echo "[ok] markitdown already installed"
elif command -v uv >/dev/null 2>&1; then
  echo "[install] Installing markitdown[all] via uv ..."
  uv tool install "markitdown[all]"
elif command -v pip >/dev/null 2>&1; then
  echo "[install] Installing markitdown[all] via pip ..."
  pip install "markitdown[all]"
else
  echo "[skip] markitdown not found and neither uv nor pip is installed. Repo: https://github.com/microsoft/markitdown"
fi

mkdir -p "$SKILLS_DIR"

SKILLS=(
${shEntries}
)

for entry in "\${SKILLS[@]}"; do
  rel="\${entry%%|*}"
  url="\${entry#*|}"
  target="$SKILLS_DIR/$rel/SKILL.md"
  ref_file="$SKILLS_DIR/$rel/references/upstream-full.md"
  if [ ! -f "$target" ] || { [ "$MODE" = "update" ] && [ ! -f "$ref_file" ]; }; then
    mkdir -p "$SKILLS_DIR/$rel"
    echo "[$MODE] Fetching $rel..."
    curl -fsSL "$url" -o "$target"
  fi
done

sync_codegraph_index "$REPO_ROOT"
validate_skills_vault
write_local_tools_manifest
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
