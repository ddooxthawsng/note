import { apiRequest } from '@/shared/lib/apiClient'
import type { TrendingRepo } from '@/tools/trending/types'
import { DEFAULT_SKILLS } from './defaultSkills'
import type { GithubSkillPreview, SkillCategory, SkillItem, SkillPayload } from './types'

const LOCAL_SKILLS_KEY = 'tool_skills_local_cache_v1'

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

  return {
    id: String(raw.id ?? raw.slug ?? crypto.randomUUID()),
    slug: String(raw.slug ?? ''),
    name: String(raw.name ?? raw.slug ?? 'Untitled Skill'),
    repoUrl: String(raw.repoUrl ?? raw.repo_url ?? ''),
    skillMdUrl: String(raw.skillMdUrl ?? raw.skill_md_url ?? ''),
    description: String(raw.description ?? ''),
    category: normalizeCategory(String(raw.category ?? 'Custom')),
    tags,
    cachedSkillMd: String(raw.cachedSkillMd ?? raw.cached_skill_md ?? ''),
    defaultSelected: Boolean(raw.defaultSelected ?? raw.default_selected ?? false),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : typeof raw.created_at === 'number' ? raw.created_at : null,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : typeof raw.updated_at === 'number' ? raw.updated_at : null,
  }
}

export function normalizeCategory(category: string): SkillCategory {
  const lower = category.trim().toLowerCase()
  if (lower === 'superpowers') return 'Superpowers'
  if (lower === 'design' || lower === 'ui' || lower === 'ux') return 'Design'
  if (
    lower === 'engineering' ||
    lower === 'dev' ||
    lower === 'testing' ||
    lower === 'tdd'
  ) {
    return 'Engineering'
  }
  if (
    lower === 'cloud & framework' ||
    lower === 'cloud' ||
    lower === 'framework' ||
    lower === 'cloudflare' ||
    lower === 'vercel'
  ) {
    return 'Cloud & Framework'
  }
  if (
    lower === 'ai & agents' ||
    lower === 'ai' ||
    lower === 'agents' ||
    lower === 'mcp'
  ) {
    return 'AI & Agents'
  }
  if (lower === 'marketing' || lower === 'growth' || lower === 'seo') {
    return 'Marketing'
  }
  if (
    lower === 'global stack' ||
    lower === 'global-stack' ||
    lower === 'global_stack' ||
    lower === 'communication' ||
    lower === 'knowledge'
  ) {
    return 'Global Stack'
  }
  if (lower === 'custom' || lower === 'general' || lower === 'github' || !lower) {
    return 'Custom'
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

  if (hasPrefix(['superpower'])) return 'Superpowers'
  if (hasExact(['ui', 'ux', 'css', 'figma']) || hasPrefix(['design', 'tailwind', 'frontend'])) {
    return 'Design'
  }
  if (
    hasExact(['vue', 'react', 'nextjs', 'astro', 'svelte']) ||
    hasPrefix([
      'cloudflare',
      'worker',
      'vercel',
      'next',
      'docker',
      'kubernetes',
      'supabase',
    ])
  ) {
    return 'Cloud & Framework'
  }
  if (hasExact(['seo', 'cro', 'ads']) || hasPrefix(['marketing', 'growth', 'copywrit'])) {
    return 'Marketing'
  }
  if (
    hasExact(['mcp', 'llm', 'ai']) ||
    hasPrefix(['agent', 'codex', 'claude', 'openai', 'prompt'])
  ) {
    return 'AI & Agents'
  }
  if (
    hasExact(['docs', 'note', 'notes']) ||
    hasPrefix(['obsidian', 'caveman', 'ponytail', 'markdown', 'knowledge'])
  ) {
    return 'Global Stack'
  }
  if (
    hasExact(['tdd', 'go', 'cli', 'rust', 'python']) ||
    hasPrefix([
      'test',
      'debug',
      'refactor',
      'engineer',
      'typescript',
      'compil',
      'browser',
      'scrap',
    ])
  ) {
    return 'Engineering'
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
    return Array.isArray(parsed) ? parsed.map((item) => normalizeSkill(item as Record<string, unknown>)) : null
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

export async function listSkills(): Promise<{ skills: SkillItem[]; fromFallback: boolean }> {
  try {
    const data = await apiRequest<SkillItem[] | { skills: Record<string, unknown>[] }>('/api/skills')
    const list = Array.isArray(data) ? data : Array.isArray(data?.skills) ? data.skills : []
    const normalized = list.map((item) => normalizeSkill(item as unknown as Record<string, unknown>))
    if (normalized.length > 0) {
      writeLocalCache(normalized)
      return { skills: normalized, fromFallback: false }
    }
    return { skills: readLocalCache() ?? DEFAULT_SKILLS, fromFallback: true }
  } catch {
    return { skills: readLocalCache() ?? DEFAULT_SKILLS, fromFallback: true }
  }
}

export async function createSkill(payload: SkillPayload): Promise<SkillItem> {
  try {
    const data = await apiRequest<{ skill?: Record<string, unknown> } & Record<string, unknown>>(
      '/api/skills',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
    const raw = data.skill ?? data
    const created = normalizeSkill(raw)
    const cached = readLocalCache() ?? DEFAULT_SKILLS
    writeLocalCache([created, ...cached.filter((s) => s.id !== created.id && s.slug !== created.slug)])
    return created
  } catch (error) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const offlineSkill: SkillItem = {
        ...payload,
        id: `local-${crypto.randomUUID()}`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      const cached = readLocalCache() ?? DEFAULT_SKILLS
      writeLocalCache([offlineSkill, ...cached])
      return offlineSkill
    }
    throw error
  }
}

export async function updateSkill(id: string, payload: Partial<SkillPayload>): Promise<SkillItem> {
  try {
    const data = await apiRequest<{ skill?: Record<string, unknown> } & Record<string, unknown>>(
      `/api/skills/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    )
    const raw = data.skill ?? data
    const updated = normalizeSkill(raw)
    const cached = readLocalCache() ?? DEFAULT_SKILLS
    writeLocalCache(cached.map((s) => (s.id === id ? updated : s)))
    return updated
  } catch (error) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = readLocalCache() ?? DEFAULT_SKILLS
      const existing = cached.find((s) => s.id === id)
      if (!existing) throw error
      const updated: SkillItem = { ...existing, ...payload, updatedAt: Date.now() }
      writeLocalCache(cached.map((s) => (s.id === id ? updated : s)))
      return updated
    }
    throw error
  }
}

export async function deleteSkill(id: string): Promise<void> {
  try {
    await apiRequest(`/api/skills/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } finally {
    const cached = readLocalCache()
    if (cached) {
      writeLocalCache(cached.filter((s) => s.id !== id))
    }
  }
}

export async function fetchGithubSkill(url: string): Promise<GithubSkillPreview> {
  const trimmed = url.trim()
  if (!trimmed) throw new Error('Vui lòng nhập GitHub URL')

  try {
    const data = await apiRequest<
      Record<string, unknown> | { skill?: Record<string, unknown>; preview?: Record<string, unknown> }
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
    category,
    tags: mergedTags,
    cachedSkillMd,
    defaultSelected: false,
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
        repoUrl: folder ? `https://github.com/${owner}/${repo}/tree/${branch}/${folder}` : `https://github.com/${owner}/${repo}`,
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

function extractSkillFrontmatter(md: string): { name: string; description: string; tags: string[] } {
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
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-skill'
}

function toTitleCase(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
