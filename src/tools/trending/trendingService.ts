import { ApiError, apiRequest, invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import {
  buildGithubTrendingQueryString,
  normalizeTrendingFilterParams,
  type NormalizedTrendingQuery,
} from './trendingQuery'
import type {
  TrendingFilterParams,
  TrendingMode,
  TrendingRepo,
  TrendingResponse,
  TrendingSince,
  TrendingSort,
} from './types'

const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000
const trendingCache = new Map<string, { data: TrendingResponse; expiresAt: number }>()

export const SPOTLIGHT_REPO_FULL_NAME = 'h4ckf0r0day/obscura'

export const OBSCURA_FALLBACK_REPO: TrendingRepo = {
  rank: 1,
  fullName: 'h4ckf0r0day/obscura',
  name: 'obscura',
  owner: 'h4ckf0r0day',
  description: 'The headless browser for AI agents and web scraping',
  htmlUrl: 'https://github.com/h4ckf0r0day/obscura',
  language: 'Rust',
  stargazersCount: 39191,
  forksCount: 3160,
  topics: ['rust', 'headless-browser', 'ai-agents', 'web-scraping'],
  pinned: true,
  pinNote: 'Spotlight #1 · Dự án nổi bật được ghim mặc định',
  source: 'fallback',
}

export const TRENDING_SINCE_OPTIONS: Array<{ value: TrendingSince; label: string }> = [
  { value: 'daily', label: 'Hôm nay' },
  { value: 'weekly', label: 'Tuần này' },
  { value: 'monthly', label: 'Tháng này' },
  { value: 'quarterly', label: 'Quý này' },
  { value: 'yearly', label: 'Năm nay' },
  { value: 'all', label: 'Top Mọi Thời Đại' },
]

export const TRENDING_MODE_OPTIONS: Array<{ value: TrendingMode; label: string; hint: string }> = [
  {
    value: 'created',
    label: 'Mới nổi',
    hint: 'Repo mới tạo và tăng sao nhanh trong khoảng thời gian đã chọn',
  },
  {
    value: 'pushed',
    label: 'Đang sôi động',
    hint: 'Bao gồm cả các dự án lớn lâu năm vừa cập nhật code trong kỳ',
  },
]

export const TRENDING_SORT_OPTIONS: Array<{ value: TrendingSort; label: string }> = [
  { value: 'stars', label: 'Nhiều Stars nhất' },
  { value: 'forks', label: 'Nhiều Forks nhất' },
  { value: 'updated', label: 'Mới push code' },
  { value: 'help-wanted-issues', label: 'Cần đóng góp (Help Wanted)' },
]

export const TRENDING_MIN_STARS_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Mọi mức ★' },
  { value: 100, label: '≥ 100 ★' },
  { value: 1000, label: '≥ 1k ★' },
  { value: 5000, label: '≥ 5k ★' },
  { value: 20000, label: '≥ 20k ★' },
]

export const TRENDING_LIMIT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 30, label: 'Top 30 / trang' },
  { value: 60, label: 'Top 60 / trang' },
  { value: 100, label: 'Top 100 / trang' },
]

export const TRENDING_LANGUAGE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'Java', label: 'Java' },
  { value: 'TypeScript', label: 'TypeScript' },
  { value: 'Python', label: 'Python' },
  { value: 'Rust', label: 'Rust' },
  { value: 'Go', label: 'Go' },
  { value: 'JavaScript', label: 'JavaScript' },
  { value: 'Kotlin', label: 'Kotlin' },
  { value: 'C#', label: 'C#' },
  { value: 'C++', label: 'C++' },
  { value: 'HTML', label: 'HTML' },
  { value: 'Shell', label: 'Shell' },
  { value: 'Zig', label: 'Zig' },
  { value: 'SQL', label: 'SQL' },
]

export const TRENDING_TOPIC_PRESETS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Mọi chủ đề' },
  { value: 'ai-agents', label: 'AI Agents' },
  { value: 'claude-code', label: 'Claude / Skills' },
  { value: 'mcp', label: 'MCP Server' },
  { value: 'angular', label: 'Angular' },
  { value: 'spring-boot', label: 'Spring Boot' },
  { value: 'nextjs', label: 'React / Next.js' },
  { value: 'cloudflare-workers', label: 'Cloudflare' },
  { value: 'developer-tools', label: 'DevTools' },
  { value: 'security', label: 'Security' },
  { value: 'self-hosted', label: 'Self-Hosted' },
]

export { buildGithubTrendingQueryString, normalizeTrendingFilterParams }

function getCacheKey(p: NormalizedTrendingQuery): string {
  return [
    p.language.toLowerCase(),
    p.since,
    p.mode,
    p.sort,
    p.topic,
    p.q.toLowerCase(),
    p.minStars,
    p.excludeForks ? '1' : '0',
    p.limit,
    p.page,
  ].join('|')
}

function parseRepoFullName(repoFullName: string): { owner: string; repo: string; fullName: string } {
  const parts = repoFullName
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\/+$/, '')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)

  if (parts.length !== 2) {
    throw new Error('Tên repository không hợp lệ. Vui lòng nhập theo định dạng owner/repo.')
  }

  const [owner, repo] = parts
  return { owner, repo, fullName: `${owner}/${repo}` }
}

function normalizeRepo(
  raw: Partial<TrendingRepo> & Record<string, unknown>,
  index: number,
  rankOffset = 0,
): TrendingRepo {
  const fullNameRaw = String(raw.fullName ?? raw.full_name ?? '').trim()
  const parts = fullNameRaw.split('/')
  const ownerObj = raw.owner && typeof raw.owner === 'object' ? (raw.owner as Record<string, unknown>) : null
  const owner = String((ownerObj ? ownerObj.login : raw.owner) ?? parts[0] ?? 'unknown')
  const name = String(raw.name ?? parts[1] ?? (fullNameRaw || 'repository'))
  const fullName = fullNameRaw || `${owner}/${name}`
  const htmlUrlRaw = raw.htmlUrl ?? raw.html_url
  const htmlUrl =
    typeof htmlUrlRaw === 'string' && htmlUrlRaw.trim()
      ? htmlUrlRaw.trim()
      : `https://github.com/${fullName}`

  const topics = Array.isArray(raw.topics)
    ? raw.topics.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : []

  const isSpotlight = fullName.toLowerCase() === SPOTLIGHT_REPO_FULL_NAME
  const description =
    typeof raw.description === 'string' && raw.description.trim()
      ? raw.description
      : isSpotlight
        ? OBSCURA_FALLBACK_REPO.description
        : ''

  const starsRaw = raw.stargazersCount ?? raw.stargazers_count ?? raw.stars
  const forksRaw = raw.forksCount ?? raw.forks_count ?? raw.forks
  const issuesRaw = raw.openIssuesCount ?? raw.open_issues_count ?? raw.openIssues
  const pinNoteRaw = raw.pinNote ?? raw.customNote
  const licenseObj =
    raw.license && typeof raw.license === 'object' ? (raw.license as Record<string, unknown>) : null
  const licenseStr =
    typeof raw.license === 'string'
      ? raw.license
      : typeof licenseObj?.spdx_id === 'string'
        ? licenseObj.spdx_id
        : null
  const updatedAtRaw = raw.updatedAt ?? raw.updated_at
  const pushedAtRaw = raw.pushedAt ?? raw.pushed_at

  return {
    rank:
      typeof raw.rank === 'number' && Number.isFinite(raw.rank) && raw.rank > 0
        ? raw.rank
        : rankOffset + index + 1,
    fullName,
    name,
    owner,
    description,
    htmlUrl,
    language: typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : null,
    stargazersCount: typeof starsRaw === 'number' && Number.isFinite(starsRaw) ? starsRaw : 0,
    forksCount: typeof forksRaw === 'number' && Number.isFinite(forksRaw) ? forksRaw : 0,
    openIssuesCount:
      typeof issuesRaw === 'number' && Number.isFinite(issuesRaw) ? issuesRaw : undefined,
    topics,
    license: licenseStr && licenseStr !== 'NOASSERTION' ? licenseStr : null,
    updatedAt: typeof updatedAtRaw === 'string' ? updatedAtRaw : undefined,
    pushedAt: typeof pushedAtRaw === 'string' ? pushedAtRaw : undefined,
    pinned: Boolean(raw.pinned) || isSpotlight,
    pinNote: typeof pinNoteRaw === 'string' ? pinNoteRaw : null,
    source:
      raw.source === 'pin' || raw.source === 'github' || raw.source === 'fallback'
        ? raw.source
        : undefined,
  }
}

function normalizeTrendingResponse(
  raw:
    | (Omit<Partial<TrendingResponse>, 'items'> & {
        items?: unknown[]
        repos?: unknown[]
        updatedAt?: number
        total_count?: number
      })
    | null
    | undefined,
  query: NormalizedTrendingQuery,
): TrendingResponse {
  const rawList = Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw?.repos)
      ? raw.repos
      : []
  const rankOffset = (query.page - 1) * query.limit
  const items = rawList.map((item, idx) =>
    normalizeRepo(item as Partial<TrendingRepo> & Record<string, unknown>, idx, rankOffset),
  )

  const fetchedAtRaw = raw?.fetchedAt ?? raw?.updatedAt
  const totalRaw = raw?.totalCount ?? raw?.total_count
  const totalCount =
    typeof totalRaw === 'number' && Number.isFinite(totalRaw) ? totalRaw : items.length
  const maxAccessible = Math.min(1000, totalCount)
  const hasMore =
    typeof raw?.hasMore === 'boolean'
      ? raw.hasMore
      : query.page < 10 && query.page * query.limit < maxAccessible && items.length >= query.limit

  return {
    items,
    since: raw?.since ?? query.since,
    mode: raw?.mode ?? query.mode,
    sort: raw?.sort ?? query.sort,
    language: typeof raw?.language === 'string' ? raw.language : query.language,
    topic: typeof raw?.topic === 'string' ? raw.topic : query.topic,
    q: typeof raw?.q === 'string' ? raw.q : query.q,
    minStars: typeof raw?.minStars === 'number' ? raw.minStars : query.minStars,
    page: typeof raw?.page === 'number' ? raw.page : query.page,
    limit: typeof raw?.limit === 'number' ? raw.limit : query.limit,
    totalCount,
    hasMore,
    fetchedAt:
      typeof fetchedAtRaw === 'number' && Number.isFinite(fetchedAtRaw)
        ? fetchedAtRaw
        : Date.now(),
    cached: Boolean(raw?.cached),
    warning: typeof raw?.warning === 'string' && raw.warning.trim() ? raw.warning : undefined,
  }
}

export function clearTrendingCache(): void {
  trendingCache.clear()
  invalidateApiCachePrefix('/api/github/trending')
}

async function fetchDirectGithubFallback(query: NormalizedTrendingQuery): Promise<TrendingResponse> {
  const qStr = buildGithubTrendingQueryString(query)
  const params = new URLSearchParams({
    q: qStr,
    sort: query.sort,
    order: 'desc',
    per_page: String(query.limit),
    page: String(query.page),
  })
  const res = await fetch(`https://api.github.com/search/repositories?${params.toString()}`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
  if (!res.ok) {
    throw new Error(`GitHub API error (${res.status})`)
  }
  const json = (await res.json()) as { total_count?: number; items?: unknown[] }
  const normalized = normalizeTrendingResponse(json, query)
  if (query.page === 1) {
    const withoutObs = normalized.items.filter(
      (r) => r.fullName.toLowerCase() !== SPOTLIGHT_REPO_FULL_NAME,
    )
    const existingObs = normalized.items.find(
      (r) => r.fullName.toLowerCase() === SPOTLIGHT_REPO_FULL_NAME,
    )
    const merged = [existingObs ?? OBSCURA_FALLBACK_REPO, ...withoutObs].map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }))
    return { ...normalized, items: merged }
  }
  return normalized
}

export async function fetchGithubTrending(
  languageOrParams: string | TrendingFilterParams,
  since?: TrendingSince,
  refresh = false,
): Promise<TrendingResponse> {
  const query = normalizeTrendingFilterParams(languageOrParams, since, refresh)
  const key = getCacheKey(query)

  if (query.refresh) {
    trendingCache.delete(key)
    invalidateApiCachePrefix('/api/github/trending')
  } else {
    const entry = trendingCache.get(key)
    if (entry && entry.expiresAt > Date.now()) {
      return { ...entry.data, cached: true }
    }
  }

  const params = new URLSearchParams({
    language: query.language,
    since: query.since,
    mode: query.mode,
    sort: query.sort,
    limit: String(query.limit),
    page: String(query.page),
    excludeForks: query.excludeForks ? '1' : '0',
  })
  if (query.topic) params.set('topic', query.topic)
  if (query.q) params.set('q', query.q)
  if (query.minStars > 0) params.set('minStars', String(query.minStars))
  if (query.refresh) params.set('refresh', '1')

  let normalized: TrendingResponse
  try {
    const res = await apiRequest<TrendingResponse>(`/api/github/trending?${params.toString()}`)
    normalized = normalizeTrendingResponse(res, query)
  } catch (err) {
    // Only fall back to public GitHub Search in local dev when local Worker port is offline (status === 0).
    // Never bypass 401/403 server authentication or permission responses.
    if (import.meta.env.DEV && err instanceof ApiError && err.status === 0) {
      normalized = await fetchDirectGithubFallback(query)
    } else {
      throw err
    }
  }

  trendingCache.set(key, {
    data: normalized,
    expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
  })

  return normalized
}

export async function pinTrendingRepo(repoFullName: string, customNote?: string): Promise<void> {
  const { fullName } = parseRepoFullName(repoFullName)
  const trimmedNote = customNote?.trim()
  await apiRequest('/api/github/trending/pins', {
    method: 'POST',
    body: JSON.stringify({
      repoFullName: fullName,
      ...(trimmedNote ? { customNote: trimmedNote } : {}),
    }),
  })
  clearTrendingCache()
}

export async function unpinTrendingRepo(repoFullName: string): Promise<void> {
  const { owner, repo } = parseRepoFullName(repoFullName)
  await apiRequest(
    `/api/github/trending/pins/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { method: 'DELETE' },
  )
  clearTrendingCache()
}
