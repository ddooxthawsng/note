import { apiRequest } from '@/shared/lib/apiClient'
import type { TrendingRepo, TrendingResponse, TrendingSince } from './types'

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
  stargazersCount: 0,
  forksCount: 0,
  topics: ['rust', 'headless-browser', 'ai-agents', 'web-scraping'],
  pinned: true,
  pinNote: 'Spotlight #1 · Dự án nổi bật được ghim mặc định',
  source: 'fallback',
}

function getCacheKey(language: string, since: TrendingSince): string {
  return `${language.trim().toLowerCase()}:${since}`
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

function normalizeRepo(raw: Partial<TrendingRepo> & Record<string, unknown>, index: number): TrendingRepo {
  const fullNameRaw = String(raw.fullName ?? raw.full_name ?? '').trim()
  const parts = fullNameRaw.split('/')
  const owner = String(raw.owner ?? parts[0] ?? 'unknown')
  const name = String(raw.name ?? parts[1] ?? (fullNameRaw || 'repository'))
  const fullName = fullNameRaw || `${owner}/${name}`
  const htmlUrl =
    typeof raw.htmlUrl === 'string' && raw.htmlUrl.trim()
      ? raw.htmlUrl.trim()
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

  const starsRaw = raw.stargazersCount ?? raw.stars
  const forksRaw = raw.forksCount ?? raw.forks
  const pinNoteRaw = raw.pinNote ?? raw.customNote

  return {
    rank: typeof raw.rank === 'number' && Number.isFinite(raw.rank) ? raw.rank : index + 1,
    fullName,
    name,
    owner,
    description,
    htmlUrl,
    language: typeof raw.language === 'string' && raw.language.trim() ? raw.language.trim() : null,
    stargazersCount:
      typeof starsRaw === 'number' && Number.isFinite(starsRaw)
        ? starsRaw
        : 0,
    forksCount:
      typeof forksRaw === 'number' && Number.isFinite(forksRaw) ? forksRaw : 0,
    openIssuesCount:
      typeof raw.openIssuesCount === 'number' && Number.isFinite(raw.openIssuesCount)
        ? raw.openIssuesCount
        : undefined,
    topics,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    pushedAt: typeof raw.pushedAt === 'string' ? raw.pushedAt : undefined,
    pinned: Boolean(raw.pinned) || isSpotlight,
    pinNote: typeof pinNoteRaw === 'string' ? pinNoteRaw : null,
    source:
      raw.source === 'pin' || raw.source === 'github' || raw.source === 'fallback'
        ? raw.source
        : undefined,
  }
}

function normalizeTrendingResponse(
  raw: (Partial<TrendingResponse> & { repos?: unknown[]; updatedAt?: number }) | null | undefined,
  language: string,
  since: TrendingSince,
): TrendingResponse {
  const rawList = Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(raw?.repos)
      ? raw.repos
      : []
  const items = rawList.map((item, idx) =>
    normalizeRepo(item as Partial<TrendingRepo> & Record<string, unknown>, idx),
  )

  const fetchedAtRaw = raw?.fetchedAt ?? raw?.updatedAt

  return {
    items,
    since: raw?.since ?? since,
    language: typeof raw?.language === 'string' ? raw.language : language,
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
}

export async function fetchGithubTrending(
  language: string,
  since: TrendingSince,
  refresh = false,
): Promise<TrendingResponse> {
  const normalizedLanguage = language.trim()
  const key = getCacheKey(normalizedLanguage, since)

  if (!refresh) {
    const entry = trendingCache.get(key)
    if (entry && entry.expiresAt > Date.now()) {
      return { ...entry.data, cached: true }
    }
  }

  const params = new URLSearchParams({
    language: normalizedLanguage,
    since,
  })
  if (refresh) {
    params.set('refresh', '1')
  }

  const res = await apiRequest<TrendingResponse>(`/api/github/trending?${params.toString()}`)
  const normalized = normalizeTrendingResponse(res, normalizedLanguage, since)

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
