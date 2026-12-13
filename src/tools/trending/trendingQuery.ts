import type { TrendingFilterParams, TrendingMode, TrendingSince, TrendingSort } from './types.ts'

export interface NormalizedTrendingQuery {
  language: string
  since: TrendingSince
  mode: TrendingMode
  sort: TrendingSort
  topic: string
  q: string
  minStars: number
  excludeForks: boolean
  limit: number
  page: number
  refresh: boolean
}

export function normalizeTrendingFilterParams(
  languageOrParams: string | TrendingFilterParams,
  sinceArg?: TrendingSince,
  refreshArg = false,
): NormalizedTrendingQuery {
  const raw: TrendingFilterParams =
    typeof languageOrParams === 'string'
      ? { language: languageOrParams, since: sinceArg ?? 'daily', refresh: refreshArg }
      : languageOrParams

  const limit = Math.min(100, Math.max(10, Math.trunc(raw.limit ?? 60)))
  const page = Math.min(10, Math.max(1, Math.trunc(raw.page ?? 1)))
  const minStars = Math.min(500_000, Math.max(0, Math.trunc(raw.minStars ?? 0)))

  return {
    language: (raw.language ?? '').trim(),
    since: raw.since ?? 'daily',
    mode: raw.mode ?? 'created',
    sort: raw.sort ?? 'stars',
    topic: (raw.topic ?? '').trim().replace(/^#+/, '').toLowerCase(),
    q: (raw.q ?? '').trim(),
    minStars,
    excludeForks: raw.excludeForks ?? true,
    limit,
    page,
    refresh: Boolean(raw.refresh),
  }
}

export function buildGithubTrendingQueryString(
  p: NormalizedTrendingQuery,
  nowMs = Date.now(),
): string {
  const parts: string[] = []
  const cleanQ = p.q.replace(/["\\\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  if (cleanQ) parts.push(cleanQ)

  const daysMap: Record<Exclude<TrendingSince, 'all'>, number> = {
    daily: 1,
    weekly: 7,
    monthly: 30,
    quarterly: 90,
    yearly: 365,
  }

  if (p.since !== 'all') {
    const days = daysMap[p.since] ?? 1
    const dateStr = new Date(nowMs - days * 86_400_000).toISOString().slice(0, 10)
    parts.push(p.mode === 'pushed' ? `pushed:>${dateStr}` : `created:>${dateStr}`)
  }

  const cleanLang = p.language.replace(/[^A-Za-z0-9+#.-]/g, '').slice(0, 32)
  if (cleanLang) parts.push(`language:${cleanLang}`)

  const cleanTopic = p.topic.replace(/[^a-z0-9-]/g, '').slice(0, 48)
  if (cleanTopic) parts.push(`topic:${cleanTopic}`)

  const effectiveMinStars =
    p.minStars > 0
      ? p.minStars
      : p.since === 'all' && !cleanQ && !cleanTopic
        ? 500
        : p.mode === 'pushed'
          ? 20
          : 0
  if (effectiveMinStars > 0) parts.push(`stars:>=${effectiveMinStars}`)

  if (p.excludeForks) {
    parts.push('fork:false')
    parts.push('archived:false')
  }

  return parts.length > 0 ? parts.join(' ') : 'stars:>=500'
}
