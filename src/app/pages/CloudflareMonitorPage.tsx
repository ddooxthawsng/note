import { useCallback, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Bot,
  Cloud,
  Cpu,
  Database,
  ExternalLink,
  FileArchive,
  Gauge,
  Info,
  KeyRound,
  Loader2,
  MessageSquare,
  RefreshCw,
  Settings2,
  Sparkles,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { apiRequest, getApiBaseUrl } from '@/shared/lib/apiClient'
import { cn } from '@/shared/utils/cn'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatNumber(n: number): string {
  return Number.isFinite(n) ? n.toLocaleString('vi-VN') : '0'
}

interface RawStorageMetrics {
  usedBytes?: number
  limitBytes?: number
  remainingBytes?: number
  fileCount?: number
  backend?: string
}

interface RawMetricsResponse {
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

interface NormalizedMetrics {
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

interface CfConfigDto {
  configured: boolean
  source: 'secret' | 'db' | 'none'
  accountId: string
  scriptName: string
  databaseId: string
  zoneId: string
  hasApiToken: boolean
  maskedToken: string
}

interface CfAnalyticsResponse {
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

function normalizeMetrics(raw: RawMetricsResponse): NormalizedMetrics {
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

function formatBucketLabel(bucket: string): string {
  if (!bucket || bucket === 'unknown') return '?'
  if (bucket.includes('T')) return `${bucket.slice(11, 13)}h`
  return bucket.slice(5)
}

export default function CloudflareMonitorPage() {
  const [metrics, setMetrics] = useState<NormalizedMetrics | null>(null)
  const [analytics, setAnalytics] = useState<CfAnalyticsResponse | null>(null)
  const [cfConfig, setCfConfig] = useState<CfConfigDto>({
    configured: false,
    source: 'none',
    accountId: '',
    scriptName: 'tool-note-api',
    databaseId: '6abb30b3-3b88-46e1-8ff7-11a1da7bcdb3',
    zoneId: '',
    hasApiToken: false,
    maskedToken: '',
  })
  const [apiTokenInput, setApiTokenInput] = useState('')
  const [showConfigForm, setShowConfigForm] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)

  const [range, setRange] = useState<'24h' | '7d'>('24h')
  const [loading, setLoading] = useState(false)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const apiBase = getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : 'Same Origin')

  const loadAll = useCallback(async (selectedRange: '24h' | '7d') => {
    setLoading(true)
    setError(null)
    try {
      const [rawMetrics, cfgRes, gqlRes] = await Promise.all([
        apiRequest<RawMetricsResponse>('/api/admin/metrics'),
        apiRequest<CfConfigDto>('/api/admin/cloudflare/config').catch(() => null),
        apiRequest<CfAnalyticsResponse>(`/api/admin/cloudflare/analytics?range=${selectedRange}`).catch(
          () => null,
        ),
      ])
      setMetrics(normalizeMetrics(rawMetrics))
      if (cfgRes) {
        setCfConfig(cfgRes)
        if (!cfgRes.configured) setShowConfigForm(false)
      }
      if (gqlRes) setAnalytics(gqlRes)
      setHasLoaded(true)
    } catch (err) {
      const msg = (err as Error).message || 'Không tải được dữ liệu Cloudflare Monitor'
      setError(msg)
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }, [])

  // Manual load only to avoid unnecessary D1 & GraphQL reads on page visit.

  async function handleSaveCfConfig() {
    if (!cfConfig.accountId.trim()) {
      toast.error('Vui lòng nhập Cloudflare Account ID.')
      return
    }
    setSavingConfig(true)
    try {
      const saved = await apiRequest<CfConfigDto>('/api/admin/cloudflare/config', {
        method: 'PUT',
        body: JSON.stringify({
          accountId: cfConfig.accountId.trim(),
          apiToken: apiTokenInput.trim() || undefined,
          scriptName: cfConfig.scriptName.trim() || 'tool-note-api',
          databaseId: cfConfig.databaseId.trim() || '6abb30b3-3b88-46e1-8ff7-11a1da7bcdb3',
          zoneId: cfConfig.zoneId.trim(),
        }),
      })
      setCfConfig(saved)
      setApiTokenInput('')
      setShowConfigForm(false)
      toast.success('Đã lưu cấu hình GraphQL Analytics API!')
      await loadAll(range)
    } catch (err) {
      toast.error((err as Error).message || 'Không lưu được cấu hình GraphQL.')
    } finally {
      setSavingConfig(false)
    }
  }

  const usedPct = metrics
    ? Math.min(100, Math.round((metrics.usedBytes / Math.max(1, metrics.limitBytes)) * 1000) / 10)
    : 0
  const aiNeuronsToday = analytics?.freeTier.aiNeuronsToday ?? 0
  const aiNeuronsLimit = analytics?.freeTier.aiNeuronsDailyLimit ?? 10000
  const aiPct = Math.min(100, Math.round((aiNeuronsToday / Math.max(1, aiNeuronsLimit)) * 1000) / 10)
  const workersReqLimit = analytics?.freeTier.workersDailyLimit ?? 100000
  const workersReqPct = analytics
    ? Math.min(100, Math.round((analytics.workers.totalRequests / workersReqLimit) * 1000) / 10)
    : 0
  const d1ReadPct = analytics
    ? Math.min(
        100,
        Math.round(
          (analytics.d1Analytics.rowsRead / Math.max(1, analytics.freeTier.d1RowsReadDailyLimit)) * 1000,
        ) / 10,
      )
    : 0

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 animate-fade-in-up md:p-6">
      <div className="flex w-full flex-col gap-5">
        {/* Header */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Admin · Telemetry &amp; GraphQL Analytics
            </p>
            <h1 className="text-3xl font-serif font-normal text-ink dark:text-gray-100">
              Cloudflare Monitor
            </h1>
            <p className="mt-1 text-xs text-ink-muted font-mono">{apiBase}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 text-xs dark:border-gray-800 dark:bg-dark-soft">
              <button
                type="button"
                onClick={() => setRange('24h')}
                className={cn(
                  'rounded-md px-3 py-1.5 font-medium transition',
                  range === '24h' ? 'bg-primary text-white' : 'text-ink-muted',
                )}
              >
                24 giờ
              </button>
              <button
                type="button"
                onClick={() => setRange('7d')}
                className={cn(
                  'rounded-md px-3 py-1.5 font-medium transition',
                  range === '7d' ? 'bg-primary text-white' : 'text-ink-muted',
                )}
              >
                7 ngày
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowConfigForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-ink transition hover:border-primary/50 dark:border-gray-800 dark:bg-dark-soft dark:text-gray-200"
            >
              <Settings2 size={15} />
              Cấu hình GraphQL API
            </button>
            <button
              type="button"
              onClick={() => void loadAll(range)}
              disabled={loading}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition disabled:opacity-60',
                hasLoaded
                  ? 'border border-hairline bg-canvas text-ink-body hover:bg-canvas-card dark:border-gray-800 dark:bg-dark-soft dark:text-gray-200'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700',
              )}
            >
              {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
              {hasLoaded ? 'Làm mới' : 'Tải Metrics'}
            </button>
            <a
              href="https://dash.cloudflare.com"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-xs font-medium text-white transition hover:bg-primary-hover"
            >
              CF Dashboard
              <ExternalLink size={14} />
            </a>
          </div>
        </div>

        {/* GraphQL Analytics API Config Drawer */}
        {!hasLoaded && !loading && (
          <div className="flex flex-col items-start justify-between gap-3 rounded-lg border border-hairline bg-canvas-card p-4 sm:flex-row sm:items-center dark:border-gray-800 dark:bg-dark-soft">
            <div className="text-xs text-ink-muted">
              Chế độ thủ công đang bật để tiết kiệm D1 Rows Read. Bấm <strong className="text-ink dark:text-gray-100">Tải Metrics</strong> khi cần xem số liệu mới nhất.
            </div>
            <button
              type="button"
              onClick={() => void loadAll(range)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white transition hover:bg-primary-hover"
            >
              <RefreshCw size={14} />
              Tải Metrics ({range === '24h' ? '24 giờ' : '7 ngày'})
            </button>
          </div>
        )}

        {(showConfigForm || (hasLoaded && !cfConfig.configured)) && (
          <section className="rounded-xl border border-primary/30 bg-canvas-card p-4 shadow-sm dark:bg-dark-elevated">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <KeyRound size={18} className="mt-0.5 text-primary" />
                <div>
                  <h2 className="text-sm font-semibold text-ink dark:text-gray-100">
                    Kết nối Cloudflare GraphQL Analytics API
                    {cfConfig.configured && (
                      <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                        {cfConfig.source === 'secret' ? 'Worker Secret' : 'Đã kết nối'}
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-ink-muted">
                    Lấy dữ liệu thật Workers invocations, CPU P50/P90/P99, lỗi Worker &amp; số dòng đọc/ghi D1 từ <code>api.cloudflare.com/client/v4/graphql</code>.
                  </p>
                </div>
              </div>
              {cfConfig.configured && (
                <button
                  type="button"
                  onClick={() => setShowConfigForm(false)}
                  className="text-xs text-ink-muted hover:underline"
                >
                  Thu gọn
                </button>
              )}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                  Account ID *
                </label>
                <input
                  type="text"
                  value={cfConfig.accountId}
                  onChange={(e) => setCfConfig((p) => ({ ...p, accountId: e.target.value }))}
                  placeholder="32 ký tự hex trong URL CF Dashboard"
                  className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-mono dark:border-gray-700 dark:bg-dark"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                  API Token (Account Analytics: Read) *
                </label>
                <input
                  type="password"
                  value={apiTokenInput}
                  onChange={(e) => setApiTokenInput(e.target.value)}
                  placeholder={cfConfig.hasApiToken ? `Đã lưu (${cfConfig.maskedToken})` : 'Bearer token...'}
                  className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-mono dark:border-gray-700 dark:bg-dark"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                  Worker Script Name
                </label>
                <input
                  type="text"
                  value={cfConfig.scriptName}
                  onChange={(e) => setCfConfig((p) => ({ ...p, scriptName: e.target.value }))}
                  className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-mono dark:border-gray-700 dark:bg-dark"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                  D1 Database ID
                </label>
                <input
                  type="text"
                  value={cfConfig.databaseId}
                  onChange={(e) => setCfConfig((p) => ({ ...p, databaseId: e.target.value }))}
                  className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-mono dark:border-gray-700 dark:bg-dark"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-ink-muted">
                  Zone ID (tùy chọn, nếu có Custom Domain)
                </label>
                <input
                  type="text"
                  value={cfConfig.zoneId}
                  onChange={(e) => setCfConfig((p) => ({ ...p, zoneId: e.target.value }))}
                  placeholder="Để trống nếu chạy pages.dev/workers.dev"
                  className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-mono dark:border-gray-700 dark:bg-dark"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-ink-muted">
                Tạo Token tại CF Dashboard → <strong>My Profile → API Tokens → Create Token → Custom Token</strong> với quyền duy nhất: <code>Account · Account Analytics · Read</code>.
              </p>
              <button
                type="button"
                disabled={savingConfig}
                onClick={() => void handleSaveCfConfig()}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {savingConfig && <Loader2 size={13} className="animate-spin" />}
                Lưu &amp; Tải GraphQL Analytics
              </button>
            </div>
          </section>
        )}

        {analytics?.graphqlError && (
          <div className="flex items-start gap-2 rounded-xl border border-error/40 bg-error/10 p-3 text-xs text-error">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>Lỗi GraphQL API: {analytics.graphqlError}</span>
          </div>
        )}

        {/* Section 1: GraphQL Workers & D1 Analytics */}
        <section className="rounded-xl border border-hairline bg-canvas p-4 dark:border-gray-800 dark:bg-dark-soft">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-ink dark:text-gray-100">
                Cloudflare Workers &amp; D1 GraphQL Analytics ({range === '24h' ? '24 giờ qua' : '7 ngày qua'})
              </h2>
              <p className="text-xs text-ink-muted">
                Script: <code>{analytics?.scriptName || cfConfig.scriptName}</code> · D1: <code>{analytics?.databaseId || cfConfig.databaseId}</code>
              </p>
            </div>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                analytics?.configured
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-canvas-card text-ink-muted border border-hairline dark:border-gray-700',
              )}
            >
              <Activity size={12} />
              {analytics?.configured ? 'GraphQL Live' : 'Chưa gắn Token GraphQL'}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiBox
              icon={Activity}
              label="Worker Invocations"
              value={formatNumber(analytics?.workers.totalRequests ?? 0)}
              sub={`${formatNumber(analytics?.workers.totalSubrequests ?? 0)} subrequests · ${workersReqPct}% mốc 100k/ngày`}
            />
            <KpiBox
              icon={AlertTriangle}
              label="Worker Errors"
              value={formatNumber(analytics?.workers.totalErrors ?? 0)}
              sub={`Tỷ lệ lỗi ${analytics?.workers.errorRatePct ?? 0}%`}
              warn={(analytics?.workers.totalErrors ?? 0) > 0}
            />
            <KpiBox
              icon={Cpu}
              label="CPU Time (P50 / P90 / P99)"
              value={`${analytics?.workers.cpuP90Ms ?? 0} ms`}
              sub={`P50: ${analytics?.workers.cpuP50Ms ?? 0}ms · P99: ${analytics?.workers.cpuP99Ms ?? 0}ms (Free max 10ms/req)`}
              warn={(analytics?.workers.cpuP90Ms ?? 0) > 10}
            />
            <KpiBox
              icon={Database}
              label="D1 Rows Read / Written"
              value={`${formatNumber(analytics?.d1Analytics.rowsRead ?? 0)} / ${formatNumber(analytics?.d1Analytics.rowsWritten ?? 0)}`}
              sub={`${formatNumber(analytics?.d1Analytics.readQueries ?? 0)}R + ${formatNumber(analytics?.d1Analytics.writeQueries ?? 0)}W queries · ${d1ReadPct}%/5M`}
            />
          </div>

          {/* Inline SVG Bar Charts */}
          {analytics?.configured && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
              <MiniBarChart
                title={`Workers Requests (${analytics.workers.series.length} điểm dữ liệu)`}
                data={analytics.workers.series.map((p) => ({
                  label: formatBucketLabel(p.bucket),
                  value: p.requests,
                  secondary: p.errors,
                  hint: `${p.bucket}: ${formatNumber(p.requests)} reqs, ${p.errors} errs, P90 ${p.cpuP90Ms}ms`,
                }))}
                primaryColor="#D97757"
              />
              <MiniBarChart
                title={`D1 Rows Read (${analytics.d1Analytics.series.length} điểm dữ liệu)`}
                data={analytics.d1Analytics.series.map((p) => ({
                  label: formatBucketLabel(p.bucket),
                  value: p.rowsRead,
                  secondary: p.rowsWritten,
                  hint: `${p.bucket}: ${formatNumber(p.rowsRead)} read / ${formatNumber(p.rowsWritten)} write rows`,
                }))}
                primaryColor="#10B981"
              />
            </div>
          )}
        </section>

        {/* Section 2: Cache Hit Rate Diagnostics (explaining 0.15%) */}
        <section className="rounded-xl border border-hairline bg-canvas p-4 dark:border-gray-800 dark:bg-dark-soft">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge size={18} className="text-primary" />
              <h2 className="text-base font-semibold text-ink dark:text-gray-100">
                Phân tích Cache Hit Rate (Vì sao hiển thị ~0.15%?)
              </h2>
            </div>
            <span className="rounded-full bg-primary/15 px-3 py-1 text-xs font-semibold text-primary">
              {analytics?.cache.zoneConfigured
                ? `Edge Cache Hit Rate: ${analytics.cache.hitRatePct}%`
                : 'Client Cache + ETag 304 Active'}
            </span>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-hairline bg-canvas-card p-3 text-xs dark:border-gray-800 dark:bg-dark-elevated">
              <div className="font-semibold text-ink dark:text-gray-100">1. Vì sao CF Dashboard chỉ hiện ~0.15%?</div>
              <p className="mt-1 text-ink-muted leading-relaxed">
                Gần như toàn bộ traffic là API động có header <code>Authorization: Bearer ...</code> trên <code>*.workers.dev</code>. Cloudflare Edge <strong>luôn bypass cache</strong> với request có <code>Authorization</code> (và <code>workers.dev</code> không chạy CDN Cache Rules mặc định) để tránh rò rỉ dữ liệu giữa user. Chỉ ~0.15% tài nguyên công khai/favicon được Edge hit.
              </p>
            </div>
            <div className="rounded-lg border border-hairline bg-canvas-card p-3 text-xs dark:border-gray-800 dark:bg-dark-elevated">
              <div className="font-semibold text-ink dark:text-gray-100">2. Cache thực tế đang chạy ở đâu?</div>
              <p className="mt-1 text-ink-muted leading-relaxed">
                Hệ thống tối ưu ở 3 tầng an toàn hơn: (a) <strong>IndexedDB Snapshot TTL</strong> + <strong>Cache API LRU</strong> (<code>tool-note-files-v1</code>) ngay trên trình duyệt, (b) <strong>ETag / 304 Not Modified</strong> giảm payload JSON, và (c) header <code>Cache-Control: private, max-age=86400</code> cho file tải xuống.
              </p>
            </div>
            <div className="rounded-lg border border-hairline bg-canvas-card p-3 text-xs dark:border-gray-800 dark:bg-dark-elevated">
              <div className="font-semibold text-ink dark:text-gray-100">3. Đã bổ sung tối ưu tĩnh</div>
              <p className="mt-1 text-ink-muted leading-relaxed">
                Đã thêm tệp <code>public/_headers</code> cho Cloudflare Pages (<code>/assets/*</code> cache immutable 1 năm, <code>index.html</code> re-validate) và bật <code>Cache-Control: public, max-age=300</code> cho endpoint công khai <code>/api/markdown/capabilities</code>. Nếu gắn Custom Domain vào Pages, tỷ lệ Cache Hit sẽ tăng vọt ở bảng <code>Zone Analytics</code>.
              </p>
            </div>
          </div>
        </section>

        {/* Section 3: Quotas (D1 Storage + AI Neurons + Telegram) */}
        <section className="rounded-xl border border-hairline bg-canvas p-4 dark:border-gray-800 dark:bg-dark-soft">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-ink dark:text-gray-100">
                Hạn mức Free Tier &amp; Hạ tầng lưu trữ
              </h2>
              <p className="text-xs text-ink-muted">
                Cảnh báo tự động từ 80% và chặn thao tác ghi ở 95% hạn mức miễn phí.
              </p>
            </div>
            {metrics && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                <Cloud size={13} />
                Storage Backend: {metrics.backend}
              </span>
            )}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-hairline bg-canvas-card p-3.5 dark:border-gray-800 dark:bg-dark-elevated">
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="font-medium text-ink dark:text-gray-100">
                  Dung lượng {metrics?.backend ?? 'D1'}: {loading ? '...' : `${formatBytes(metrics?.usedBytes ?? 0)} / ${formatBytes(metrics?.limitBytes ?? 0)}`}
                </span>
                <span className="text-xs font-semibold text-ink-muted">{usedPct}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-canvas-strong dark:bg-dark">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    usedPct >= 95 ? 'bg-error' : usedPct >= 80 ? 'bg-amber-500' : 'bg-primary',
                  )}
                  style={{ width: `${usedPct}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                {metrics?.fileCount ?? 0} tệp chính · Còn trống {formatBytes(metrics?.remainingBytes ?? 0)}
              </p>
            </div>

            <div className="rounded-lg border border-hairline bg-canvas-card p-3.5 dark:border-gray-800 dark:bg-dark-elevated">
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="font-medium text-ink dark:text-gray-100">
                  Workers AI Neurons hôm nay: {formatNumber(aiNeuronsToday)} / {formatNumber(aiNeuronsLimit)}
                </span>
                <span className="text-xs font-semibold text-ink-muted">{aiPct}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-canvas-strong dark:bg-dark">
                <div
                  className={cn(
                    'h-full rounded-full transition-all',
                    aiPct >= 95 ? 'bg-error' : aiPct >= 80 ? 'bg-amber-500' : 'bg-emerald-500',
                  )}
                  style={{ width: `${aiPct}%` }}
                />
              </div>
              <p className="mt-2 text-xs text-ink-muted">
                {formatNumber(analytics?.freeTier.aiRequestsToday ?? 0)} lượt gọi Workers AI trong ngày UTC hiện tại
              </p>
            </div>
          </div>

          {/* Entity & Subsystems Grid */}
          <div className="mt-4 grid gap-3 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
            <MetricCard icon={Database} label="Users" loading={loading} value={metrics?.users} detail={metrics && metrics.pendingUsers > 0 ? `${metrics.pendingUsers} chờ duyệt` : undefined} error={error} />
            <MetricCard icon={Database} label="Notes" loading={loading} value={metrics?.notes} detail={metrics && metrics.notesTrashed > 0 ? `${metrics.notesTrashed} thùng rác` : undefined} error={error} />
            <MetricCard icon={Database} label="Folders" loading={loading} value={metrics?.folders} error={error} />
            <MetricCard icon={Database} label="Tasks" loading={loading} value={metrics?.tasks} error={error} />
            <MetricCard icon={Sparkles} label="Skills" loading={loading} value={metrics?.skills} error={error} />
            <MetricCard icon={MessageSquare} label="Chat Msgs" loading={loading} value={metrics?.chatMessages} detail={metrics ? `${metrics.chatRooms} rooms` : undefined} error={error} />
            <MetricCard
              icon={Bot}
              label="Telegram"
              loading={loading}
              value={analytics?.extras.telegramChunks}
              detail={
                analytics
                  ? analytics.extras.telegramConfigured
                    ? `${formatBytes(analytics.extras.telegramBytes)} · Active`
                    : 'Chưa cấu hình'
                  : undefined
              }
              error={error}
            />
          </div>
        </section>

        {/* Recent blobs / info */}
        {metrics && metrics.recentObjects.length > 0 && (
          <section className="rounded-xl border border-hairline bg-canvas p-4 dark:border-gray-800 dark:bg-dark-soft">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
              <FileArchive size={16} className="text-primary" />
              <span>Tệp lưu trữ gần đây ({metrics.recentObjects.length})</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline text-[11px] text-ink-muted dark:border-gray-800">
                    <th className="py-2 pr-3">File Key</th>
                    <th className="py-2 pr-3">Dung lượng</th>
                    <th className="py-2">Thời gian</th>
                  </tr>
                </thead>
                <tbody>
                  {metrics.recentObjects.slice(0, 10).map((obj) => (
                    <tr key={obj.key} className="border-b border-hairline/50 dark:border-gray-800/50">
                      <td className="py-1.5 pr-3 font-mono truncate max-w-md">{obj.key}</td>
                      <td className="py-1.5 pr-3 text-ink-muted">{formatBytes(obj.size)}</td>
                      <td className="py-1.5 text-ink-muted">{obj.uploaded?.slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <div className="flex items-center gap-2 rounded-lg border border-hairline bg-canvas-card px-3 py-2 text-[11px] text-ink-muted dark:border-gray-800 dark:bg-dark-elevated">
          <Info size={14} className="shrink-0 text-primary" />
          <span>
            Mẹo: Cấu hình Telegram Bot Token &amp; Chat ID nằm tại <strong>Settings → Kho, Nén ảnh &amp; Telegram</strong>.
          </span>
        </div>
      </div>
    </div>
  )
}

function KpiBox({
  icon: Icon,
  label,
  value,
  sub,
  warn,
}: {
  icon: typeof Activity
  label: string
  value: string
  sub: string
  warn?: boolean
}) {
  return (
    <div
      className={cn(
        'rounded-lg border p-3.5',
        warn
          ? 'border-amber-500/40 bg-amber-500/10'
          : 'border-hairline bg-canvas-card dark:border-gray-800 dark:bg-dark-elevated',
      )}
    >
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>{label}</span>
        <Icon size={15} className={warn ? 'text-amber-500' : 'text-primary'} />
      </div>
      <div className="mt-1 text-xl font-semibold text-ink dark:text-gray-100">{value}</div>
      <div className="mt-1 text-[11px] text-ink-muted">{sub}</div>
    </div>
  )
}

function MiniBarChart({
  title,
  data,
  primaryColor,
}: {
  title: string
  data: Array<{ label: string; value: number; secondary?: number; hint: string }>
  primaryColor: string
}) {
  const maxVal = Math.max(1, ...data.map((d) => d.value))
  return (
    <div className="rounded-lg border border-hairline bg-canvas-card p-3.5 dark:border-gray-800 dark:bg-dark-elevated">
      <div className="mb-3 flex items-center justify-between text-xs font-semibold text-ink dark:text-gray-100">
        <span>{title}</span>
        <span className="text-[11px] font-normal text-ink-muted">Đỉnh: {formatNumber(maxVal)}</span>
      </div>
      {data.length === 0 ? (
        <div className="flex h-32 items-center justify-center text-xs text-ink-muted">
          Chưa có dữ liệu trong khoảng thời gian này.
        </div>
      ) : (
        <div className="flex h-36 items-end gap-1 pt-2">
          {data.map((item, idx) => {
            const pct = Math.max(4, Math.round((item.value / maxVal) * 100))
            return (
              <div
                key={`${item.label}-${idx}`}
                title={item.hint}
                className="group flex flex-1 flex-col items-center justify-end h-full min-w-0"
              >
                <div
                  className="w-full max-w-[22px] rounded-t transition-opacity group-hover:opacity-80"
                  style={{ height: `${pct}%`, backgroundColor: primaryColor }}
                />
                <span className="mt-1 truncate text-[9px] text-ink-muted">
                  {data.length <= 12 || idx % 3 === 0 ? item.label : ''}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  loading,
  error,
}: {
  icon: typeof Database
  label: string
  value: number | undefined
  detail?: string
  loading: boolean
  error: string | null
}) {
  return (
    <div className="rounded-lg border border-hairline bg-canvas-card p-3 dark:border-gray-800 dark:bg-dark-elevated">
      <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
        <span>{label}</span>
        <Icon size={14} className="text-primary" />
      </div>
      <div className="mt-1.5 text-lg font-semibold text-ink dark:text-gray-100">
        {loading ? (
          <Loader2 size={16} className="animate-spin text-ink-muted" />
        ) : error ? (
          '—'
        ) : (
          formatNumber(value ?? 0)
        )}
      </div>
      {detail && <div className="mt-0.5 truncate text-[10px] text-ink-muted">{detail}</div>}
    </div>
  )
}
