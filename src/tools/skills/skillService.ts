import { apiRequest } from '@/shared/lib/apiClient'
import type { TrendingRepo } from '@/tools/trending/types'
import { SEEDED_CUSTOM_SKILLS } from './customSeedSkills'
import { DEFAULT_SKILLS } from './defaultSkills'
import type { GithubSkillPreview, SkillCategory, SkillItem, SkillPayload } from './types'

const LOCAL_SKILLS_KEY = 'tool_skills_local_cache_v2'
const DELETED_SEEDED_CUSTOM_KEY = 'tool_skills_deleted_custom_slugs_v1'
const STATIC_MD_CACHE = new Map<string, string>()
const SEEDED_CUSTOM_BY_SLUG = new Map(SEEDED_CUSTOM_SKILLS.map((s) => [s.slug, s]))
const SEEDED_CUSTOM_BY_ID = new Map(SEEDED_CUSTOM_SKILLS.map((s) => [s.id, s]))

const LEGACY_SEED_IDS = new Set([
  'skill-caveman',
  'skill-ponytail',
  'skill-obsidian-skills',
  'skill-ui-ux-pro-max',
  'skill-mattpocock-tdd',
  'skill-everything-claude-code',
  'skill-karpathy-guidelines',
  'skill-anthropic-frontend-design',
  'skill-impeccable-design',
  'skill-composio-mcp-builder',
  'skill-openai-skill-creator',
  'skill-vercel-react-best-practices',
  'skill-cloudflare-workers-best-practices',
  'skill-marketing-seo-audit',
  'custom-spring-boot-enterprise',
  'custom-jpa-sql-oracle',
  'custom-transactional-outbox-audit',
  'custom-code-first-api-audit',
])

function isLegacySeedSkill(skill: SkillItem): boolean {
  return (
    skill.id.startsWith('seed-') ||
    skill.id.startsWith('static-') ||
    LEGACY_SEED_IDS.has(skill.id)
  )
}

function normalizeSkill(raw: Record<string, unknown>): SkillItem {
  const tagsRaw = raw.tags ?? raw.tagsJson ?? raw.tags_json
  let tags: string[] = []
  if (Array.isArray(tagsRaw)) {
    tags = tagsRaw.filter((t): t is string => typeof t === 'string')
  } else if (typeof tagsRaw === 'string') {
    try {
      const parsed = JSON.parse(tagsRaw)
      if (Array.isArray(parsed)) {
        tags = parsed.filter((t): t is string => typeof t === 'string')
      }
    } catch {
      tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    }
  }

  const description = String(raw.description ?? '')
  const triggerRaw = raw.trigger ? String(raw.trigger).trim() : ''
  const slugVal = String(raw.slug ?? '')
  const seedFallback = SEEDED_CUSTOM_BY_SLUG.get(slugVal)

  return {
    id: String(raw.id ?? raw.slug ?? crypto.randomUUID()),
    slug: slugVal,
    scope: typeof raw.scope === 'string' ? raw.scope : seedFallback?.scope,
    name: String(raw.name ?? raw.slug ?? 'Untitled Skill'),
    repoUrl: String(raw.repoUrl ?? raw.repo_url ?? ''),
    skillMdUrl: String(raw.skillMdUrl ?? raw.skill_md_url ?? ''),
    description,
    profile:
      raw.profile === 'core' || raw.profile === 'stack-specific' || raw.profile === 'optional-style'
        ? raw.profile
        : seedFallback?.profile,
    stack: typeof raw.stack === 'string' ? raw.stack : seedFallback?.stack,
    triggers: Array.isArray(raw.triggers)
      ? raw.triggers.filter((t): t is string => typeof t === 'string')
      : seedFallback?.triggers,
    conflictsWith: Array.isArray(raw.conflictsWith)
      ? raw.conflictsWith.filter((t): t is string => typeof t === 'string')
      : seedFallback?.conflictsWith,
    summary: typeof raw.summary === 'string' ? raw.summary : seedFallback?.summary,
    trigger: triggerRaw || description,
    staticPath: raw.staticPath ? String(raw.staticPath) : undefined,
    source: raw.source === 'static' ? 'static' : 'custom',
    bytes: typeof raw.bytes === 'number' ? raw.bytes : undefined,
    lines: typeof raw.lines === 'number' ? raw.lines : undefined,
    category: normalizeCategory(String(raw.category ?? 'Custom')),
    tags,
    cachedSkillMd: String(raw.cachedSkillMd ?? raw.cached_skill_md ?? ''),
    defaultSelected: Boolean(raw.defaultSelected ?? raw.default_selected ?? true),
    createdAt:
      typeof raw.createdAt === 'number'
        ? raw.createdAt
        : typeof raw.created_at === 'number'
          ? raw.created_at
          : null,
    updatedAt:
      typeof raw.updatedAt === 'number'
        ? raw.updatedAt
        : typeof raw.updated_at === 'number'
          ? raw.updated_at
          : null,
  }
}

export function normalizeCategory(category: string): SkillCategory {
  const lower = category.trim().toLowerCase()
  if (
    lower === 'workflow & planning' ||
    lower === 'superpowers' ||
    lower === 'workflow' ||
    lower === 'planning'
  ) {
    return 'Workflow & Planning'
  }
  if (
    lower === 'architecture, perf & observability' ||
    lower === 'architecture-perf' ||
    lower === 'observability' ||
    lower === 'performance'
  ) {
    return 'Architecture, Perf & Observability'
  }
  if (
    lower === 'engineering & architecture' ||
    lower === 'engineering' ||
    lower === 'dev' ||
    lower === 'architecture' ||
    lower === 'global stack' ||
    lower === 'global-stack' ||
    lower === 'global_stack' ||
    lower === 'communication' ||
    lower === 'knowledge'
  ) {
    return 'Engineering & Architecture'
  }
  if (
    lower === 'code review & security' ||
    lower === 'security' ||
    lower === 'review' ||
    lower === 'code review' ||
    lower === 'audit'
  ) {
    return 'Code Review & Security'
  }
  if (
    lower === 'ui craft & design systems' ||
    lower === 'ui-design' ||
    lower === 'design-system' ||
    lower === 'tokens'
  ) {
    return 'UI Craft & Design Systems'
  }
  if (
    lower === 'frontend & ui craft' ||
    lower === 'design' ||
    lower === 'ui' ||
    lower === 'ux' ||
    lower === 'frontend'
  ) {
    return 'Frontend & UI Craft'
  }
  if (
    lower === 'backend, cloud & db' ||
    lower === 'cloud & framework' ||
    lower === 'cloud' ||
    lower === 'framework' ||
    lower === 'cloudflare' ||
    lower === 'vercel' ||
    lower === 'backend' ||
    lower === 'database'
  ) {
    return 'Backend, Cloud & DB'
  }
  if (
    lower === 'testing, browser & ai tools' ||
    lower === 'ai & agents' ||
    lower === 'ai' ||
    lower === 'agents' ||
    lower === 'mcp' ||
    lower === 'testing' ||
    lower === 'tdd' ||
    lower === 'browser'
  ) {
    return 'Testing, Browser & AI Tools'
  }
  if (
    lower === 'security audits & github ops' ||
    lower === 'security-ops' ||
    lower === 'codeql' ||
    lower === 'gh-cli' ||
    lower === 'supply-chain' ||
    lower === 'threat-model'
  ) {
    return 'Security Audits & GitHub Ops'
  }
  if (
    lower === 'ai sdk, skill authoring & docs' ||
    lower === 'ai-docs' ||
    lower === 'claude-api' ||
    lower === 'skill-creator' ||
    lower === 'pdf' ||
    lower === 'cli-creator'
  ) {
    return 'AI SDK, Skill Authoring & Docs'
  }
  return 'Custom'
}

export function inferSkillCategory(input: {
  name: string
  description: string
  tags?: string[]
  language?: string | null
}): SkillCategory {
  const parts = [
    input.name,
    input.description,
    input.language ?? '',
    ...(input.tags ?? []),
  ]
  const tokens = parts
    .join(' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)

  const hasExact = (kws: string[]) => tokens.some((t) => kws.includes(t))
  const hasPrefix = (prefixes: string[]) =>
    tokens.some((t) => prefixes.some((p) => t.startsWith(p)))

  if (hasPrefix(['superpower', 'plan', 'brainstorm', 'grill'])) {
    return 'Workflow & Planning'
  }
  if (
    hasExact(['codeql', 'supply', 'threat', 'gh', 'walkthrough']) ||
    hasPrefix(['threat', 'supply', 'walkthrough'])
  ) {
    return 'Security Audits & GitHub Ops'
  }
  if (
    hasExact(['security', 'audit', 'semgrep', 'cve', 'pr']) ||
    hasPrefix(['review', 'vuln', 'audit', 'diff'])
  ) {
    return 'Code Review & Security'
  }
  if (
    hasExact(['anthropic', 'claude', 'pdf', 'docx', 'word', 'docs', 'markdown', 'wiki', 'canvas', 'bases']) ||
    hasPrefix(['skill-creator', 'prompt', 'obsidian', 'defuddle', 'archify'])
  ) {
    return 'AI SDK, Skill Authoring & Docs'
  }
  if (
    hasExact(['ui', 'ux', 'css', 'figma', 'react', 'nextjs']) ||
    hasPrefix(['design', 'tailwind', 'frontend', 'animat'])
  ) {
    return 'Frontend & UI Craft'
  }
  if (
    hasExact(['sql', 'postgres', 'oracle', 'jpa', 'java', 'kafka', 'outbox', 'auth', 'd1', 'r2', 'oauth']) ||
    hasPrefix([
      'cloudflare',
      'worker',
      'supabase',
      'spring',
      'hibernate',
      'liquibase',
      'durable',
      'database',
      'postgres',
      'docker',
      'kubernetes',
    ])
  ) {
    return 'Backend, Cloud & DB'
  }
  if (
    hasExact(['mcp', 'llm', 'ai', 'playwright', 'e2e', 'cli', 'ast']) ||
    hasPrefix(['browser', 'test', 'agent', 'scrap', 'graphify'])
  ) {
    return 'Testing, Browser & AI Tools'
  }
  if (
    hasExact(['observability', 'telemetry', 'tracing', 'metrics', 'migration', 'graph']) ||
    hasPrefix(['perf', 'observ', 'deprecat', 'graphify', 'archify'])
  ) {
    return 'Architecture, Perf & Observability'
  }
  if (
    hasExact(['tdd', 'go', 'cli', 'rust', 'python', 'yagni']) ||
    hasPrefix([
      'debug',
      'refactor',
      'engineer',
      'typescript',
      'architect',
      'caveman',
      'ponytail',
    ])
  ) {
    return 'Engineering & Architecture'
  }
  return 'Custom'
}

export function normalizeRepoUrl(url: string): string {
  return url
    .trim()
    .toLowerCase()
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
}

function readLocalCache(): SkillItem[] | null {
  try {
    const raw = localStorage.getItem(LOCAL_SKILLS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.map((item) => normalizeSkill(item as Record<string, unknown>))
      : null
  } catch {
    return null
  }
}

function writeLocalCache(skills: SkillItem[]) {
  try {
    localStorage.setItem(LOCAL_SKILLS_KEY, JSON.stringify(skills))
  } catch {
    // Ignore quota errors
  }
}

function readDeletedSeededSlugs(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_SEEDED_CUSTOM_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? new Set(parsed.filter((s): s is string => typeof s === 'string'))
      : new Set()
  } catch {
    return new Set()
  }
}

function writeDeletedSeededSlugs(slugs: Set<string>) {
  try {
    localStorage.setItem(DELETED_SEEDED_CUSTOM_KEY, JSON.stringify(Array.from(slugs)))
  } catch {
    // Ignore storage errors
  }
}

export function hasDeletedSeededCustomSkills(): boolean {
  return readDeletedSeededSlugs().size > 0
}

export function restoreSeededCustomSkills(): SkillItem[] {
  writeDeletedSeededSlugs(new Set())
  return mergeStaticAndCustomSkills(readLocalCache()).skills
}

function mergeStaticAndCustomSkills(remoteOrCached: SkillItem[] | null): {
  skills: SkillItem[]
  customCount: number
} {
  const staticSlugs = new Set(DEFAULT_SKILLS.map((s) => s.slug))
  const deletedSeedSlugs = readDeletedSeededSlugs()
  const seenCustomSlugs = new Set<string>()
  const customSkills: SkillItem[] = []

  for (const item of remoteOrCached ?? []) {
    if (isLegacySeedSkill(item)) continue
    if (!item.slug || staticSlugs.has(item.slug) || seenCustomSlugs.has(item.slug)) continue
    seenCustomSlugs.add(item.slug)
    const seedFallback = SEEDED_CUSTOM_BY_SLUG.get(item.slug)
    customSkills.push({
      ...(seedFallback ?? {}),
      ...item,
      source: 'custom',
      trigger: item.trigger?.trim() || item.description,
    })
  }

  for (const seeded of SEEDED_CUSTOM_SKILLS) {
    if (deletedSeedSlugs.has(seeded.slug)) continue
    if (staticSlugs.has(seeded.slug) || seenCustomSlugs.has(seeded.slug)) continue
    seenCustomSlugs.add(seeded.slug)
    customSkills.push({ ...seeded, source: 'custom' })
  }

  return {
    skills: [...DEFAULT_SKILLS, ...customSkills],
    customCount: customSkills.length,
  }
}

export async function loadStaticVaultSkills(): Promise<{
  skills: SkillItem[]
  customCount: number
}> {
  const localCached = readLocalCache() ?? []
  try {
    const data = await apiRequest<SkillItem[] | { skills: Record<string, unknown>[] }>(
      '/api/skills',
    )
    const list = Array.isArray(data)
      ? data
      : Array.isArray(data?.skills)
        ? data.skills
        : []
    const normalized = list
      .map((item) => normalizeSkill(item as unknown as Record<string, unknown>))
      .filter((s) => !isLegacySeedSkill(s))
    const remoteSlugs = new Set(normalized.map((s) => s.slug))
    const localUnsynced = localCached.filter(
      (s) => !isLegacySeedSkill(s) && !remoteSlugs.has(s.slug),
    )
    const combined = [...normalized, ...localUnsynced]
    writeLocalCache(combined)
    return mergeStaticAndCustomSkills(combined)
  } catch {
    return mergeStaticAndCustomSkills(localCached)
  }
}

export async function fetchStaticSkillMarkdown(skill: SkillItem): Promise<string> {
  if (skill.cachedSkillMd.trim().length > 0) {
    return skill.cachedSkillMd
  }
  const cacheKey = skill.staticPath || skill.slug
  const cached = STATIC_MD_CACHE.get(cacheKey)
  if (cached) return cached

  if (skill.staticPath) {
    try {
      const res = await fetch(skill.staticPath)
      if (res.ok) {
        const text = await res.text()
        if (text.trim().length > 0) {
          STATIC_MD_CACHE.set(cacheKey, text)
          return text
        }
      }
    } catch {
      // Fallback below
    }
  }

  return ''
}

export async function fetchStaticReferenceMarkdown(skill: SkillItem): Promise<string> {
  if (skill.cachedReferenceMd && skill.cachedReferenceMd.trim().length > 0) {
    return skill.cachedReferenceMd
  }
  if (!skill.referenceStaticPath) return ''
  const cached = STATIC_MD_CACHE.get(skill.referenceStaticPath)
  if (cached) return cached

  try {
    const res = await fetch(skill.referenceStaticPath)
    if (res.ok) {
      const text = await res.text()
      if (text.trim().length > 0) {
        STATIC_MD_CACHE.set(skill.referenceStaticPath, text)
        return text
      }
    }
  } catch {
    // Fallback below
  }

  return ''
}

export async function fetchStaticScriptFile(staticPath: string): Promise<string> {
  if (!staticPath) return ''
  const cached = STATIC_MD_CACHE.get(staticPath)
  if (cached !== undefined) return cached

  try {
    const res = await fetch(staticPath)
    if (res.ok) {
      const text = await res.text()
      STATIC_MD_CACHE.set(staticPath, text)
      return text
    }
  } catch {
    // Fallback below
  }

  return ''
}

export async function hydrateVaultSkills(skills: SkillItem[]): Promise<SkillItem[]> {
  const results = new Array<SkillItem>(skills.length)
  let nextIdx = 0
  const concurrency = Math.min(8, Math.max(1, skills.length))

  async function worker() {
    while (true) {
      const idx = nextIdx++
      if (idx >= skills.length) return
      const skill = skills[idx]
      const needSkillMd = skill.cachedSkillMd.length === 0 && Boolean(skill.staticPath)
      const needRefMd =
        (!skill.cachedReferenceMd || skill.cachedReferenceMd.length === 0) &&
        Boolean(skill.referenceStaticPath)
      const missingScripts = (skill.scripts ?? []).filter(
        (sc) => !skill.cachedScripts || skill.cachedScripts[sc.name] === undefined,
      )

      if (!needSkillMd && !needRefMd && missingScripts.length === 0) {
        results[idx] = skill
        continue
      }

      const [md, refMd, scriptEntries] = await Promise.all([
        needSkillMd ? fetchStaticSkillMarkdown(skill) : Promise.resolve(skill.cachedSkillMd),
        needRefMd ? fetchStaticReferenceMarkdown(skill) : Promise.resolve(skill.cachedReferenceMd ?? ''),
        missingScripts.length > 0
          ? Promise.all(
              missingScripts.map(async (sc) => [
                sc.name,
                await fetchStaticScriptFile(sc.staticPath),
              ] as const),
            )
          : Promise.resolve([]),
      ])

      const nextCachedScripts =
        scriptEntries.length > 0
          ? {
              ...(skill.cachedScripts ?? {}),
              ...Object.fromEntries(scriptEntries.filter(([, txt]) => txt.length > 0)),
            }
          : skill.cachedScripts

      results[idx] = {
        ...skill,
        ...(md ? { cachedSkillMd: md } : {}),
        ...(refMd ? { cachedReferenceMd: refMd } : {}),
        ...(nextCachedScripts ? { cachedScripts: nextCachedScripts } : {}),
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return results
}

export async function listSkills(): Promise<{ skills: SkillItem[]; fromFallback: boolean }> {
  const { skills } = await loadStaticVaultSkills()
  return { skills, fromFallback: false }
}

export async function createSkill(payload: SkillPayload): Promise<SkillItem> {
  const deleted = readDeletedSeededSlugs()
  if (deleted.has(payload.slug)) {
    deleted.delete(payload.slug)
    writeDeletedSeededSlugs(deleted)
  }
  try {
    const data = await apiRequest<
      { skill?: Record<string, unknown> } & Record<string, unknown>
    >('/api/skills', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    const raw = data.skill ?? data
    const created = normalizeSkill({
      ...raw,
      trigger: payload.trigger || payload.description,
      source: 'custom',
    })
    const cached = readLocalCache() ?? []
    writeLocalCache([
      created,
      ...cached.filter((s) => s.id !== created.id && s.slug !== created.slug),
    ])
    return created
  } catch {
    const seedBase = SEEDED_CUSTOM_BY_SLUG.get(payload.slug)
    const cleanStack = payload.stack?.trim().toLowerCase() || seedBase?.stack
    const cleanConflicts =
      payload.conflictsWith && payload.conflictsWith.length > 0
        ? payload.conflictsWith
        : seedBase?.conflictsWith
    const localSkill: SkillItem = {
      ...(seedBase ?? {}),
      ...payload,
      id: `local-${crypto.randomUUID()}`,
      profile: cleanStack ? 'stack-specific' : seedBase?.profile,
      stack: cleanStack,
      conflictsWith: cleanConflicts,
      trigger: payload.trigger || payload.description,
      source: 'custom',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    const cached = readLocalCache() ?? []
    writeLocalCache([
      localSkill,
      ...cached.filter((s) => s.id !== localSkill.id && s.slug !== localSkill.slug),
    ])
    return localSkill
  }
}

export async function updateSkill(
  id: string,
  payload: Partial<SkillPayload>,
): Promise<SkillItem> {
  try {
    const data = await apiRequest<
      { skill?: Record<string, unknown> } & Record<string, unknown>
    >(`/api/skills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    })
    const raw = data.skill ?? data
    const updated = normalizeSkill({
      ...raw,
      trigger: payload.trigger || payload.description,
      source: 'custom',
    })
    const cached = readLocalCache() ?? []
    const others = cached.filter((s) => s.id !== id && s.slug !== updated.slug)
    writeLocalCache([updated, ...others])
    return updated
  } catch {
    const cached = readLocalCache() ?? []
    const existing =
      cached.find((s) => s.id === id) ??
      SEEDED_CUSTOM_BY_ID.get(id) ??
      (payload.slug ? SEEDED_CUSTOM_BY_SLUG.get(payload.slug) : undefined)
    const fallbackSlug = payload.slug || existing?.slug || 'custom-skill'
    const nextStack =
      payload.stack !== undefined
        ? payload.stack.trim().toLowerCase() || undefined
        : existing?.stack
    const nextConflicts =
      payload.conflictsWith !== undefined ? payload.conflictsWith : existing?.conflictsWith
    const updated: SkillItem = {
      id,
      slug: fallbackSlug,
      name: payload.name ?? existing?.name ?? fallbackSlug,
      repoUrl: payload.repoUrl ?? existing?.repoUrl ?? '',
      skillMdUrl: payload.skillMdUrl ?? existing?.skillMdUrl ?? '',
      description: payload.description ?? existing?.description ?? '',
      trigger: payload.trigger ?? payload.description ?? existing?.trigger ?? '',
      category: payload.category ?? existing?.category ?? 'Custom',
      tags: payload.tags ?? existing?.tags ?? [],
      cachedSkillMd: payload.cachedSkillMd ?? existing?.cachedSkillMd ?? '',
      defaultSelected: payload.defaultSelected ?? existing?.defaultSelected ?? true,
      scope: existing?.scope,
      profile: nextStack ? 'stack-specific' : existing?.profile,
      stack: nextStack,
      triggers: existing?.triggers,
      conflictsWith: nextConflicts,
      summary: existing?.summary,
      source: 'custom',
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    }
    const others = cached.filter((s) => s.id !== id && s.slug !== updated.slug)
    writeLocalCache([updated, ...others])
    return updated
  }
}

export async function deleteSkill(id: string): Promise<void> {
  const cached = readLocalCache() ?? []
  const targetSlug =
    cached.find((s) => s.id === id)?.slug ?? SEEDED_CUSTOM_BY_ID.get(id)?.slug
  if (targetSlug && SEEDED_CUSTOM_BY_SLUG.has(targetSlug)) {
    const deleted = readDeletedSeededSlugs()
    deleted.add(targetSlug)
    writeDeletedSeededSlugs(deleted)
  }
  writeLocalCache(cached.filter((s) => s.id !== id && (!targetSlug || s.slug !== targetSlug)))
  try {
    await apiRequest(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch {
    // Local/seeded custom skill may not exist in remote D1 table
  }
}

export async function fetchGithubSkill(url: string): Promise<GithubSkillPreview> {
  const trimmed = url.trim()
  if (!trimmed) throw new Error('Vui lòng nhập GitHub URL')

  try {
    const data = await apiRequest<
      | Record<string, unknown>
      | { skill?: Record<string, unknown>; preview?: Record<string, unknown> }
    >('/api/skills/fetch-github', {
      method: 'POST',
      body: JSON.stringify({ url: trimmed }),
    })
    const raw =
      'skill' in data && data.skill
        ? (data.skill as Record<string, unknown>)
        : 'preview' in data && data.preview
          ? (data.preview as Record<string, unknown>)
          : (data as Record<string, unknown>)
    const name = String(raw.name ?? '')
    const description = String(raw.description ?? '')
    const tags = Array.isArray(raw.tags)
      ? raw.tags.filter((t): t is string => typeof t === 'string')
      : []
    const rawCat = typeof raw.category === 'string' ? raw.category : ''
    const category =
      rawCat && rawCat.toLowerCase() !== 'github'
        ? normalizeCategory(rawCat)
        : inferSkillCategory({ name, description, tags })
    return {
      slug: String(raw.slug ?? ''),
      name,
      repoUrl: String(raw.repoUrl ?? raw.repo_url ?? trimmed),
      skillMdUrl: String(raw.skillMdUrl ?? raw.skill_md_url ?? ''),
      description,
      category,
      tags,
      cachedSkillMd: String(raw.cachedSkillMd ?? raw.cached_skill_md ?? ''),
    }
  } catch (apiErr) {
    // Direct GitHub raw fallback when API is unreachable locally
    const parsed = parseGithubSkillUrl(trimmed)
    if (!parsed) throw apiErr
    for (const candidate of parsed.candidates) {
      try {
        const res = await fetch(candidate)
        if (!res.ok) continue
        const md = await res.text()
        const frontmatter = extractSkillFrontmatter(md)
        const slug = slugify(frontmatter.name || parsed.defaultSlug)
        const name = frontmatter.name || toTitleCase(slug)
        const description = frontmatter.description || extractFirstParagraph(md)
        const tags = frontmatter.tags
        return {
          slug,
          name,
          repoUrl: parsed.repoUrl,
          skillMdUrl: candidate,
          description,
          category: inferSkillCategory({ name, description, tags }),
          tags,
          cachedSkillMd: md,
        }
      } catch {
        // Try next candidate
      }
    }
    throw apiErr
  }
}

export async function importTrendingRepoAsSkill(repo: TrendingRepo): Promise<SkillItem> {
  let preview: GithubSkillPreview | null = null
  try {
    preview = await fetchGithubSkill(repo.htmlUrl)
  } catch {
    preview = null
  }

  const slug = slugify(preview?.slug || repo.name || repo.fullName)
  const name = (preview?.name && preview.name.trim()) || repo.fullName
  const description =
    (preview?.description && preview.description.trim()) ||
    repo.description ||
    `GitHub Trending repository: ${repo.fullName}`
  const mergedTags = Array.from(
    new Set(
      [
        ...(preview?.tags ?? []),
        ...repo.topics,
        ...(repo.language ? [repo.language.toLowerCase()] : []),
        'github-trending',
      ]
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean),
    ),
  ).slice(0, 8)

  const category =
    preview?.category && preview.category !== 'Custom'
      ? normalizeCategory(preview.category)
      : inferSkillCategory({
          name,
          description,
          tags: mergedTags,
          language: repo.language,
        })

  const rawMd = preview?.cachedSkillMd?.trim() ?? ''
  const cachedSkillMd =
    rawMd.length > 0
      ? rawMd.slice(0, 28_000)
      : `---\nname: ${slug}\ndescription: ${description.replace(/\r?\n+/g, ' ')}\ncategory: ${category}\n---\n\n# ${name}\n\n${description}\n\n- Repository: ${repo.htmlUrl}\n${repo.language ? `- Language: ${repo.language}\n` : ''}${mergedTags.length > 0 ? `- Topics: ${mergedTags.join(', ')}\n` : ''}`

  return createSkill({
    slug,
    name,
    repoUrl: repo.htmlUrl,
    skillMdUrl: preview?.skillMdUrl || '',
    description,
    trigger: description,
    category,
    tags: mergedTags,
    cachedSkillMd,
    defaultSelected: true,
  })
}

function parseGithubSkillUrl(input: string) {
  try {
    const u = new URL(input)
    if (u.hostname === 'raw.githubusercontent.com') {
      const parts = u.pathname.split('/').filter(Boolean)
      if (parts.length < 4) return null
      const [owner, repo, branch, ...rest] = parts
      const folder = rest.slice(0, -1).join('/')
      const slug = rest.length >= 2 ? rest[rest.length - 2] : repo
      return {
        repoUrl: folder
          ? `https://github.com/${owner}/${repo}/tree/${branch}/${folder}`
          : `https://github.com/${owner}/${repo}`,
        defaultSlug: slugify(slug),
        candidates: [input],
      }
    }
    if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null
    const parts = u.pathname.replace(/\.git$/, '').split('/').filter(Boolean)
    if (parts.length < 2) return null
    const [owner, repo, kind, branch, ...rest] = parts
    const effectiveBranch = (kind === 'tree' || kind === 'blob') && branch ? branch : 'main'
    const subPath = rest.join('/').replace(/\/SKILL\.md$/i, '')
    const defaultSlug = slugify(subPath ? subPath.split('/').pop() || repo : repo)
    const candidates = subPath
      ? [
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/${subPath}/SKILL.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/${subPath}/README.md`,
        ]
      : [
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/SKILL.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/skills/${repo}/SKILL.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/.claude/skills/${repo}/SKILL.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/CLAUDE.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/AGENTS.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/master/SKILL.md`,
          `https://raw.githubusercontent.com/${owner}/${repo}/${effectiveBranch}/README.md`,
        ]
    return {
      repoUrl: input,
      defaultSlug,
      candidates,
    }
  } catch {
    return null
  }
}

function extractSkillFrontmatter(md: string): {
  name: string
  description: string
  tags: string[]
} {
  const match = md.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return { name: '', description: '', tags: [] }
  const block = match[1]
  const nameMatch = block.match(/^name:\s*['"]?(.+?)['"]?\s*$/m)
  const descMatch = block.match(/^description:\s*['"]?(.+?)['"]?\s*$/m)
  const tagsMatch = block.match(/^tags:\s*\[([^\]]+)\]/m)
  return {
    name: nameMatch?.[1]?.trim() ?? '',
    description: descMatch?.[1]?.trim() ?? '',
    tags: tagsMatch
      ? tagsMatch[1]
          .split(',')
          .map((t) => t.trim().replace(/^['"]|['"]$/g, ''))
          .filter(Boolean)
      : [],
  }
}

function extractFirstParagraph(md: string): string {
  const body = md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
  const line = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#') && !l.startsWith('>') && !l.startsWith('```'))
  return line ? line.slice(0, 220) : ''
}

function slugify(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom-skill'
  )
}

function toTitleCase(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
