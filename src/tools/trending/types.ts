export type TrendingSince = 'daily' | 'weekly' | 'monthly'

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
  updatedAt?: string
  pushedAt?: string
  pinned?: boolean
  pinNote?: string | null
  source?: 'pin' | 'github' | 'fallback'
}

export interface TrendingResponse {
  items: TrendingRepo[]
  since: TrendingSince
  language: string
  fetchedAt: number
  cached: boolean
  warning?: string
}
