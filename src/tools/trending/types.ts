export type TrendingSince = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'all'

export type TrendingMode = 'created' | 'pushed'

export type TrendingSort = 'stars' | 'forks' | 'updated' | 'help-wanted-issues'

export interface TrendingFilterParams {
  language?: string
  since?: TrendingSince
  mode?: TrendingMode
  sort?: TrendingSort
  topic?: string
  q?: string
  minStars?: number
  excludeForks?: boolean
  limit?: number
  page?: number
  refresh?: boolean
}

export interface TrendingRepo {
  rank: number
  fullName: string
  name: string
  owner: string
  description: string
  htmlUrl: string
  language: string | null
  stargazersCount: number
  forksCount: number
  openIssuesCount?: number
  topics: string[]
  license?: string | null
  updatedAt?: string
  pushedAt?: string
  pinned?: boolean
  pinNote?: string | null
  source?: 'pin' | 'github' | 'fallback'
}

export interface TrendingResponse {
  items: TrendingRepo[]
  since: TrendingSince
  mode: TrendingMode
  sort: TrendingSort
  language: string
  topic: string
  q: string
  minStars: number
  page: number
  limit: number
  totalCount: number
  hasMore: boolean
  fetchedAt: number
  cached: boolean
  warning?: string
}
