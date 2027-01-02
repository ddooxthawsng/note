export function formatNumber(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString('vi-VN') : '0'
}

interface RawStorageMetrics {
  usedBytes?: number
  limitBytes?: number
  remainingBytes?: number
  fileCount?: number
  backend?: string
}

export interface RawMetricsResponse {
  d1?: {
    users?: number
    pendingUsers?: number
    notesActive?: number
    notesTrashed?: number
    folders?: number
    tasks?: number
    skills?: number
    chatRooms?: number
    chatMessages?: number
  }
  storage?: RawStorageMetrics
  quota?: RawStorageMetrics
  r2?: {
    objectCount?: number
    totalBytes?: number
    truncated?: boolean
    recentObjects?: Array<{ key: string; size: number; uploaded: string }>
  }
  users?: number
  notes?: number
  folders?: number
  tasks?: number
  skills?: number
  chatMessages?: number
  r2Files?: number
}

export interface NormalizedMetrics {
  users: number
  pendingUsers: number
  notes: number
  notesTrashed: number
  folders: number
  tasks: number
  skills: number
  chatMessages: number
  chatRooms: number
  usedBytes: number
  limitBytes: number
  remainingBytes: number
  fileCount: number
  backend: 'R2' | 'D1'
  recentObjects: Array<{ key: string; size: number; uploaded: string }>
}

export interface CfConfigDto {
  configured: boolean
  source: 'secret' | 'db' | 'none'
  accountId: string
  scriptName: string
  databaseId: string
  zoneId: string
  hasApiToken: boolean
  maskedToken: string
}

export interface CfAnalyticsResponse {
  range: '24h' | '7d'
  configured: boolean
  source: 'secret' | 'db' | 'none'
  graphqlError?: string | null
  scriptName: string
  databaseId: string
  workers: {
    totalRequests: number
    totalErrors: number
    totalSubrequests: number
    errorRatePct: number
    cpuP50Ms: number
    cpuP90Ms: number
    cpuP99Ms: number
    series: Array<{ bucket: string; requests: number; errors: number; cpuP90Ms: number }>
  }
  d1Analytics: {
    readQueries: number
    writeQueries: number
    rowsRead: number
    rowsWritten: number
    avgBatchMs: number
    series: Array<{ bucket: string; rowsRead: number; rowsWritten: number }>
  }
  cache: {
    zoneConfigured: boolean
    totalRequests: number
    cachedRequests: number
    totalBytes: number
    cachedBytes: number
    hitRatePct: number
  }
  freeTier: {
    workersDailyLimit: number
    cpuFreeLimitMs: number
    d1RowsReadDailyLimit: number
    d1RowsWrittenDailyLimit: number
    aiNeuronsDailyLimit: number
    aiNeuronsToday: number
    aiRequestsToday: number
  }
  extras: {
    telegramConfigured: boolean
    telegramChunks: number
    telegramBytes: number
  }
}

const DEFAULT_D1_LIMIT_BYTES = 5 * 1024 * 1024 * 1024
const DEFAULT_R2_LIMIT_BYTES = 10 * 1024 * 1024 * 1024

export function normalizeMetrics(raw: RawMetricsResponse): NormalizedMetrics {
  const notesActive = raw.d1?.notesActive ?? raw.notes ?? 0
  const notesTrashed = raw.d1?.notesTrashed ?? 0
  const storage = raw.storage ?? raw.quota
  const rawBackend = (storage?.backend ?? (raw.r2 ? 'R2' : 'D1')).toUpperCase()
  const backend: 'R2' | 'D1' = rawBackend === 'R2' ? 'R2' : 'D1'

  const usedBytes = storage?.usedBytes ?? raw.r2?.totalBytes ?? 0
  const limitBytes =
    storage?.limitBytes ?? (backend === 'R2' ? DEFAULT_R2_LIMIT_BYTES : DEFAULT_D1_LIMIT_BYTES)
  const remainingBytes =
    storage?.remainingBytes ?? Math.max(0, limitBytes - usedBytes)
  const fileCount = storage?.fileCount ?? raw.r2?.objectCount ?? raw.r2Files ?? 0

  return {
    users: raw.d1?.users ?? raw.users ?? 0,
    pendingUsers: raw.d1?.pendingUsers ?? 0,
    notes: notesActive + (raw.d1?.notesActive !== undefined ? notesTrashed : 0),
    notesTrashed,
    folders: raw.d1?.folders ?? raw.folders ?? 0,
    tasks: raw.d1?.tasks ?? raw.tasks ?? 0,
    skills: raw.d1?.skills ?? raw.skills ?? 0,
    chatMessages: raw.d1?.chatMessages ?? raw.chatMessages ?? 0,
    chatRooms: raw.d1?.chatRooms ?? 0,
    usedBytes,
    limitBytes,
    remainingBytes,
    fileCount,
    backend,
    recentObjects: raw.r2?.recentObjects ?? [],
  }
}

export function formatBucketLabel(bucket: string): string {
  if (!bucket || bucket === 'unknown') return '?'
  if (bucket.includes('T')) {
    const parsed = new Date(bucket)
    if (!Number.isNaN(parsed.getTime())) {
      return `${String(parsed.getHours()).padStart(2, '0')}h`
    }
    return `${bucket.slice(11, 13)}h`
  }
  return bucket.slice(5)
}
