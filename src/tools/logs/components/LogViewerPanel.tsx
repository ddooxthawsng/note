import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Filter,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { isFrameworkStackLine } from '../logParser'
import type { ErrorCluster, K8sPodEventDto, LogEntry, LogLevel } from '../types'

interface LogViewerPanelProps {
  entries: LogEntry[]
  filteredEntries: LogEntry[]
  clusters: ErrorCluster[]
  events: K8sPodEventDto[]
  showEventsTab: boolean
  activeSubTab?: 'logs' | 'events'
  onChangeSubTab?: (tab: 'logs' | 'events') => void
  loadingEvents?: boolean
  onLoadEvents?: () => void
  activeLevels: Set<LogLevel>
  onToggleLevel: (level: LogLevel) => void
  onSetLevels?: (levels: LogLevel[]) => void
  search: string
  onChangeSearch: (v: string) => void
  useRegex: boolean
  onToggleRegex: () => void
  regexError?: string
  hideNoise: boolean
  onToggleHideNoise: () => void
  foldFramework: boolean
  onToggleFoldFramework: () => void
  appPackagePrefix: string
  onChangeAppPackagePrefix: (v: string) => void
  selectedClusterFp: string | null
  onSelectClusterFp: (fp: string | null) => void
  truncatedNotice: boolean
  rawLineCount: number
  onAnalyzeEntry: (entry: LogEntry) => void
  onAnalyzeCluster: (cluster: ErrorCluster) => void
  onDownloadLog: () => void
  onClearLog: () => void
  streaming: boolean
}

const LEVEL_OPTIONS: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG']
const ALL_LOG_LEVELS: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'UNKNOWN']

const LEVEL_BADGE_CLASS: Record<LogLevel, string> = {
  FATAL: 'bg-rose-600 text-white',
  ERROR: 'bg-red-500/20 text-red-700 dark:text-red-300',
  WARN: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
  INFO: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  DEBUG: 'bg-gray-500/15 text-gray-600 dark:text-gray-300',
  TRACE: 'bg-gray-500/10 text-gray-500 dark:text-gray-400',
  UNKNOWN: 'bg-gray-500/10 text-gray-600 dark:text-gray-400',
}

const LEVEL_DOT_CLASS: Record<LogLevel, string> = {
  FATAL: 'bg-rose-500',
  ERROR: 'bg-red-500',
  WARN: 'bg-amber-500',
  INFO: 'bg-sky-500',
  DEBUG: 'bg-gray-400',
  TRACE: 'bg-gray-400/70',
  UNKNOWN: 'bg-gray-400/70',
}

const WINDOW_STEP = 250

function escapeRegexLiteral(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function copyToClipboard(text: string, okMessage: string) {
  void navigator.clipboard.writeText(text).then(
    () => toast.success(okMessage),
    () => toast.error('Không thể copy vào clipboard'),
  )
}

export default function LogViewerPanel({
  entries,
  filteredEntries,
  clusters,
  events,
  showEventsTab,
  activeSubTab,
  onChangeSubTab,
  loadingEvents = false,
  onLoadEvents,
  activeLevels,
  onToggleLevel,
  onSetLevels,
  search,
  onChangeSearch,
  useRegex,
  onToggleRegex,
  regexError,
  hideNoise,
  onToggleHideNoise,
  foldFramework,
  onToggleFoldFramework,
  appPackagePrefix,
  onChangeAppPackagePrefix,
  selectedClusterFp,
  onSelectClusterFp,
  truncatedNotice,
  rawLineCount,
  onAnalyzeEntry,
  onAnalyzeCluster,
  onDownloadLog,
  onClearLog,
  streaming,
}: LogViewerPanelProps) {
  const [localSubTab, setLocalSubTab] = useState<'logs' | 'events'>('logs')
  const subTab = activeSubTab ?? localSubTab
  const setSubTab = (tab: 'logs' | 'events') => {
    setLocalSubTab(tab)
    onChangeSubTab?.(tab)
  }
  const [levelsOpen, setLevelsOpen] = useState(false)
  const [displayOpen, setDisplayOpen] = useState(false)
  const [wrapLines, setWrapLines] = useState(true)
  const [autoScroll, setAutoScroll] = useState(true)
  const [expandedStacks, setExpandedStacks] = useState<Set<number>>(() => new Set())
  const [expandedFrameworkIds, setExpandedFrameworkIds] = useState<Set<number>>(() => new Set())
  const [renderCount, setRenderCount] = useState(WINDOW_STEP)
  const [entryCtxMenu, setEntryCtxMenu] = useState<{
    point: { x: number; y: number }
    entry: LogEntry
  } | null>(null)
  const [clusterCtxMenu, setClusterCtxMenu] = useState<{
    point: { x: number; y: number }
    cluster: ErrorCluster
  } | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const appPrefixes = useMemo(
    () => appPackagePrefix.split(',').map((s) => s.trim()).filter(Boolean),
    [appPackagePrefix],
  )

  const visibleEntries = useMemo(() => {
    if (filteredEntries.length <= renderCount) return filteredEntries
    return autoScroll
      ? filteredEntries.slice(filteredEntries.length - renderCount)
      : filteredEntries.slice(0, renderCount)
  }, [autoScroll, filteredEntries, renderCount])

  useEffect(() => {
    if (streaming && autoScroll && subTab === 'logs' && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [autoScroll, filteredEntries.length, streaming, subTab])

  const noiseCount = useMemo(() => entries.filter((e) => e.isNoise).length, [entries])

  const levelCounts = useMemo(() => {
    const counts: Partial<Record<LogLevel, number>> = {}
    for (const e of entries) {
      counts[e.level] = (counts[e.level] ?? 0) + 1
    }
    return counts
  }, [entries])

  const activeLevelList = useMemo(
    () => LEVEL_OPTIONS.filter((lvl) => activeLevels.has(lvl)),
    [activeLevels],
  )

  const levelSummaryLabel = useMemo(() => {
    if (activeLevelList.length === LEVEL_OPTIONS.length) return 'Tất cả mức'
    if (activeLevelList.length === 0) return '0 mức'
    if (activeLevelList.length <= 2) return activeLevelList.join(', ')
    return `${activeLevelList.length} mức`
  }, [activeLevelList])

  const levelSummaryDot = useMemo(() => {
    if (activeLevelList.length === 0) return 'bg-gray-400/60'
    if (activeLevelList.every((l) => l === 'FATAL' || l === 'ERROR')) return 'bg-red-500'
    if (activeLevelList.length < LEVEL_OPTIONS.length) return 'bg-amber-500'
    return 'bg-emerald-500'
  }, [activeLevelList])

  const hasDisplayFilterActive = hideNoise || foldFramework || !wrapLines || !autoScroll

  function applyLevelPreset(targetLevels: LogLevel[]) {
    if (onSetLevels) {
      onSetLevels(targetLevels)
      return
    }
    const targetSet = new Set(targetLevels)
    for (const lvl of ALL_LOG_LEVELS) {
      if (activeLevels.has(lvl) !== targetSet.has(lvl)) {
        onToggleLevel(lvl)
      }
    }
  }

  async function handleConfirmClearLog() {
    const ok = await confirmDialog(
      'Xoá toàn bộ log?',
      'Nội dung log hiện đang hiển thị sẽ bị xoá khỏi bộ nhớ tạm.',
      'Xoá log',
    )
    if (ok) onClearLog()
  }

  function toggleStack(id: number) {
    setExpandedStacks((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleFramework(id: number) {
    setExpandedFrameworkIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Error Clusters Strip */}
      {clusters.length > 0 && subTab === 'logs' && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Cụm lỗi ({clusters.length}):
          </span>
          {selectedClusterFp && (
            <button
              type="button"
              onClick={() => onSelectClusterFp(null)}
              className="shrink-0 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark"
            >
              Hiện tất cả
            </button>
          )}
          {clusters.slice(0, 10).map((c) => {
            const active = selectedClusterFp === c.fingerprint
            return (
              <div
                key={c.fingerprint}
                onContextMenu={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  setEntryCtxMenu(null)
                  setClusterCtxMenu({ point: { x: e.clientX, y: e.clientY }, cluster: c })
                }}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition',
                  active
                    ? 'border-primary bg-primary/15 text-primary font-semibold'
                    : c.level === 'FATAL'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : c.level === 'ERROR'
                        ? 'border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300'
                        : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectClusterFp(active ? null : c.fingerprint)}
                  className="inline-flex max-w-[260px] items-center gap-1 truncate"
                  title={`${c.title}${c.topAppFrame ? ` @ ${c.topAppFrame}` : ''}`}
                >
                  <span className="font-bold">×{c.count}</span>
                  {c.oraCodes[0] && (
                    <span className="rounded bg-black/10 px-1 font-mono text-[10px] dark:bg-white/10">
                      {c.oraCodes[0]}
                    </span>
                  )}
                  <span className="truncate">{c.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onAnalyzeCluster(c)}
                  title="Phân tích riêng cụm lỗi này bằng AI"
                  className="ml-0.5 rounded-full p-0.5 opacity-80 transition hover:bg-primary/20 hover:opacity-100"
                >
                  <Sparkles size={11} />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* Sub-tabs & Toolbar (5 clean clusters) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {/* 1. Logs / Events calm neutral tabs */}
        {showEventsTab && (
          <div className="inline-flex shrink-0 rounded-lg border border-hairline bg-canvas p-0.5 text-xs dark:border-gray-700 dark:bg-dark">
            <button
              type="button"
              onClick={() => setSubTab('logs')}
              className={cn(
                'rounded-md border px-2.5 py-1 font-medium transition',
                subTab === 'logs'
                  ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
                  : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              Logs ({filteredEntries.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('events')
                if (events.length === 0 && !loadingEvents && onLoadEvents) {
                  onLoadEvents()
                }
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-medium transition',
                subTab === 'events'
                  ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
                  : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              {loadingEvents && <Loader2 size={11} className="animate-spin text-ink-muted" />}
              Events ({events.length})
            </button>
          </div>
        )}

        {/* 2. Mức log Popover */}
        <Popover open={levelsOpen} onOpenChange={setLevelsOpen} modal={false}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              title="Chọn mức log hiển thị"
            >
              <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', levelSummaryDot)} />
              <span>{levelSummaryLabel}</span>
              <ChevronDown size={12} className="text-ink-muted" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="w-56 p-2.5 shadow-2xl">
            <div className="mb-2 flex items-center justify-between gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Mức log
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => applyLevelPreset(['FATAL', 'ERROR'])}
                  className="rounded-md border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 transition hover:bg-red-500/20 dark:text-red-300"
                >
                  Chỉ lỗi
                </button>
                <button
                  type="button"
                  onClick={() => applyLevelPreset(ALL_LOG_LEVELS)}
                  className="rounded-md border border-hairline bg-canvas-card px-1.5 py-0.5 text-[10px] font-medium text-ink-body transition hover:text-ink dark:border-gray-700 dark:bg-dark"
                >
                  Tất cả
                </button>
              </div>
            </div>
            <div className="flex flex-col gap-0.5">
              {LEVEL_OPTIONS.map((lvl) => {
                const on = activeLevels.has(lvl)
                const cnt = levelCounts[lvl] ?? 0
                return (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => onToggleLevel(lvl)}
                    className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition hover:bg-canvas-card dark:hover:bg-dark"
                  >
                    <span className="inline-flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex h-4 w-4 items-center justify-center rounded border transition',
                          on
                            ? 'border-primary bg-primary text-white'
                            : 'border-hairline bg-canvas dark:border-gray-600 dark:bg-dark',
                        )}
                      >
                        {on && <Check size={11} />}
                      </span>
                      <span className={cn('h-1.5 w-1.5 rounded-full', LEVEL_DOT_CLASS[lvl])} />
                      <span className="font-mono text-[11px] font-semibold text-ink dark:text-gray-100">
                        {lvl}
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-ink-muted">{cnt}</span>
                  </button>
                )
              })}
            </div>
          </PopoverContent>
        </Popover>

        {/* 3. Search input with .* Regex toggle & clear X */}
        <div className="relative min-w-[160px] flex-1">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder={useRegex ? 'Regex (vd: ORA-\\d+|timeout)' : 'Tìm kiếm log...'}
            className={cn(
              'w-full rounded-lg border border-hairline bg-canvas py-1.5 pl-7 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100',
              search ? 'pr-14' : 'pr-9',
            )}
          />
          <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
            {search && (
              <button
                type="button"
                onClick={() => onChangeSearch('')}
                aria-label="Xoá từ khoá tìm kiếm"
                title="Xoá tìm kiếm"
                className="rounded p-0.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated"
              >
                <X size={12} />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleRegex}
              title="Bật/tắt chế độ Regex"
              className={cn(
                'rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition',
                useRegex ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink',
              )}
            >
              .*
            </button>
          </div>
        </div>

        {/* 4. Lọc & Hiển thị Popover */}
        <Popover open={displayOpen} onOpenChange={setDisplayOpen} modal={false}>
          <PopoverTrigger asChild>
            <button
              type="button"
              title="Lọc & Hiển thị"
              className="relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <SlidersHorizontal size={13} className="text-ink-muted" />
              <span className="hidden sm:inline">Lọc &amp; Hiển thị</span>
              {hasDisplayFilterActive && (
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
              )}
              <ChevronDown size={12} className="text-ink-muted" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" sideOffset={6} className="w-72 p-3 shadow-2xl">
            <div className="flex flex-col gap-2.5 text-xs">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Lọc nhiễu &amp; Stack trace
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-ink dark:text-gray-100">
                    Ẩn noise{noiseCount > 0 ? ` (${noiseCount})` : ''}
                  </div>
                  <div className="text-[10.5px] text-ink-muted">
                    /actuator/health, /healthz, /metrics, DEBUG
                  </div>
                </div>
                <Switch
                  checked={hideNoise}
                  onCheckedChange={() => onToggleHideNoise()}
                  aria-label="Ẩn noise"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-ink dark:text-gray-100">Gập framework</div>
                  <div className="text-[10.5px] text-ink-muted">
                    Gập gọn frame Spring/Tomcat/Hibernate/JDK
                  </div>
                </div>
                <Switch
                  checked={foldFramework}
                  onCheckedChange={() => onToggleFoldFramework()}
                  aria-label="Gập framework"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-ink-body dark:text-gray-200">
                  Package prefix
                </label>
                <input
                  type="text"
                  value={appPackagePrefix}
                  onChange={(e) => onChangeAppPackagePrefix(e.target.value)}
                  placeholder="com.viettel"
                  title="Tiền tố package code của bạn (phân cách bởi dấu phẩy) để highlight app frames"
                  className="w-full rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                />
              </div>

              <div className="border-t border-hairline/70 pt-2 dark:border-gray-800">
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Hiển thị
                </div>
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink dark:text-gray-100">
                      Xuống dòng tự động (Wrap)
                    </span>
                    <Switch
                      checked={wrapLines}
                      onCheckedChange={setWrapLines}
                      aria-label="Xuống dòng tự động"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink dark:text-gray-100">Auto-scroll</span>
                    <Switch
                      checked={autoScroll}
                      onCheckedChange={setAutoScroll}
                      aria-label="Auto-scroll"
                    />
                  </div>
                </div>
              </div>
            </div>
          </PopoverContent>
        </Popover>

        {/* 5. More actions DropdownMenu */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Tuỳ chọn log"
              title="Tuỳ chọn log"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300"
            >
              <MoreHorizontal size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="w-44">
            <DropdownMenuItem
              disabled={entries.length === 0}
              onSelect={onDownloadLog}
              className="text-xs sm:text-xs"
            >
              <Download size={13} className="text-ink-muted" />
              Tải file .log
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={entries.length === 0}
              onSelect={() => {
                void handleConfirmClearLog()
              }}
              className="text-xs text-red-600 focus:text-red-600 data-[highlighted]:text-red-600 dark:text-red-400 dark:data-[highlighted]:text-red-300 sm:text-xs"
            >
              <Trash2 size={13} />
              Xoá log...
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {regexError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-700 dark:text-amber-300">
          {regexError}
        </div>
      )}

      {truncatedNotice && (
        <div className="text-[11px] text-ink-muted">
          Đang giữ {rawLineCount.toLocaleString('vi-VN')} dòng mới nhất trong bộ nhớ (giới hạn ring buffer 10,000 dòng).
        </div>
      )}

      {/* Main Viewer Body */}
      {subTab === 'events' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-hairline/70 bg-canvas/70 dark:border-gray-800 dark:bg-dark/60">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline/70 px-2.5 py-1.5 dark:border-gray-800">
            <span className="text-[11px] font-medium text-ink-muted">
              K8s Events ({events.length})
            </span>
            {onLoadEvents && (
              <button
                type="button"
                onClick={onLoadEvents}
                disabled={loadingEvents}
                title="Tải lại K8s Events"
                aria-label="Tải lại K8s Events"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink disabled:opacity-50 dark:border-gray-700 dark:bg-dark-elevated"
              >
                <RefreshCw size={12} className={cn(loadingEvents && 'animate-spin')} />
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {loadingEvents && events.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-ink-muted">
                <Loader2 size={14} className="animate-spin" />
                Đang tải K8s events...
              </div>
            ) : events.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Chưa có K8s event nào. Nhấn nút tải lại <strong>↻</strong> phía trên để lấy sự kiện.
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {events.map((ev, idx) => (
                  <div
                    key={`${ev.reason}-${idx}`}
                    className={cn(
                      'rounded-lg border p-2.5 text-xs',
                      ev.type === 'Warning'
                        ? 'border-amber-500/35 bg-amber-500/10'
                        : 'border-hairline/70 bg-canvas-card dark:border-gray-800 dark:bg-dark-elevated',
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase',
                          ev.type === 'Warning'
                            ? 'bg-amber-500/20 text-amber-700 dark:text-amber-300'
                            : 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                        )}
                      >
                        {ev.type}
                      </span>
                      <span className="font-semibold text-ink dark:text-gray-100">{ev.reason}</span>
                      <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] dark:bg-white/10">
                        ×{ev.count}
                      </span>
                      {ev.sourceComponent && (
                        <span className="text-[11px] text-ink-muted">{ev.sourceComponent}</span>
                      )}
                      <span className="ml-auto font-mono text-[10px] text-ink-muted">
                        {ev.lastTimestamp || ev.firstTimestamp}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-ink-body dark:text-gray-200">
                      {ev.message}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={scrollRef}
          className="min-h-0 flex-1 overflow-auto rounded-lg border border-hairline/70 bg-gray-950 p-2 font-mono text-[11.5px] leading-relaxed text-gray-200 dark:border-gray-800"
        >
          {filteredEntries.length === 0 ? (
            <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-2 text-center text-xs text-gray-400">
              <AlertTriangle size={20} className="text-gray-500" />
              <p>Chưa có dòng log phù hợp với bộ lọc hiện tại.</p>
            </div>
          ) : (
            <div className="flex flex-col">
              {filteredEntries.length > renderCount && (
                <button
                  type="button"
                  onClick={() => setRenderCount((c) => c + WINDOW_STEP)}
                  className="mb-2 self-center rounded-full border border-gray-700 bg-gray-900 px-3 py-1 text-[11px] text-sky-300 hover:bg-gray-800"
                >
                  Đang hiện {visibleEntries.length}/{filteredEntries.length} khối log — Nhấn để tải thêm {WINDOW_STEP}
                </button>
              )}

              {visibleEntries.map((entry) => {
                const hasStack = entry.stackLines.length > 0
                const isError = entry.level === 'FATAL' || entry.level === 'ERROR'
                const stackOpen = hasStack && (isError || expandedStacks.has(entry.id))
                const showAllFw = expandedFrameworkIds.has(entry.id)

                const stackContent = (() => {
                  if (!stackOpen) return null
                  if (!foldFramework || showAllFw) {
                    return entry.stackLines.map((line, i) => {
                      const isCause = /^\s*(?:Caused by:|Suppressed:)/.test(line)
                      const isFw = isFrameworkStackLine(line, appPrefixes)
                      return (
                        <div
                          key={i}
                          className={cn(
                            'pl-4',
                            wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
                            isCause
                              ? 'mt-1 font-bold text-amber-300'
                              : isFw
                                ? 'text-gray-500'
                                : 'text-emerald-300',
                          )}
                        >
                          {line}
                        </div>
                      )
                    })
                  }
                  const nodes: Array<{ kind: 'line'; line: string; idx: number } | { kind: 'folded'; count: number; idx: number }> = []
                  let fwRun = 0
                  entry.stackLines.forEach((line, idx) => {
                    if (isFrameworkStackLine(line, appPrefixes)) {
                      fwRun += 1
                    } else {
                      if (fwRun > 0) {
                        nodes.push({ kind: 'folded', count: fwRun, idx })
                        fwRun = 0
                      }
                      nodes.push({ kind: 'line', line, idx })
                    }
                  })
                  if (fwRun > 0) nodes.push({ kind: 'folded', count: fwRun, idx: entry.stackLines.length })
                  return nodes.map((n) => {
                    if (n.kind === 'folded') {
                      return (
                        <button
                          key={`fw-${n.idx}`}
                          type="button"
                          onClick={() => toggleFramework(entry.id)}
                          className="ml-4 my-0.5 rounded bg-gray-800/80 px-2 py-0.5 text-[10px] text-gray-400 hover:text-gray-200"
                        >
                          + {n.count} framework frames đã gập (bấm để mở)
                        </button>
                      )
                    }
                    const isCause = /^\s*(?:Caused by:|Suppressed:)/.test(n.line)
                    return (
                      <div
                        key={`ln-${n.idx}`}
                        className={cn(
                          'pl-4',
                          wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
                          isCause ? 'mt-1 font-bold text-amber-300' : 'text-emerald-300',
                        )}
                      >
                        {n.line}
                      </div>
                    )
                  })
                })()

                return (
                  <div
                    key={entry.id}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setClusterCtxMenu(null)
                      setEntryCtxMenu({ point: { x: e.clientX, y: e.clientY }, entry })
                    }}
                    className={cn(
                      'group border-b border-gray-800/60 px-1.5 py-1 hover:bg-gray-900/80',
                      entry.level === 'FATAL' && 'bg-rose-950/40',
                      entry.level === 'ERROR' && 'bg-red-950/25',
                      entry.level === 'WARN' && 'bg-amber-950/15',
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <span className="w-10 shrink-0 select-none text-right text-[10px] text-gray-500">
                        {entry.lineStart}
                      </span>
                      {hasStack ? (
                        <button
                          type="button"
                          onClick={() => toggleStack(entry.id)}
                          className="mt-0.5 shrink-0 text-gray-400 hover:text-white"
                          title="Mở/đóng stack trace"
                        >
                          {stackOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </button>
                      ) : (
                        <span className="w-[13px] shrink-0" />
                      )}
                      <span
                        className={cn(
                          'mt-0.5 shrink-0 rounded px-1 py-0 text-[9.5px] font-bold',
                          LEVEL_BADGE_CLASS[entry.level],
                        )}
                      >
                        {entry.level}
                      </span>
                      {entry.timestamp && (
                        <span className="hidden shrink-0 text-[10.5px] text-gray-500 sm:inline">
                          {entry.timestamp.slice(11, 23) || entry.timestamp}
                        </span>
                      )}
                      <div
                        className={cn(
                          'min-w-0 flex-1',
                          wrapLines ? 'whitespace-pre-wrap break-words' : 'whitespace-pre',
                          entry.level === 'FATAL'
                            ? 'text-rose-200 font-semibold'
                            : entry.level === 'ERROR'
                              ? 'text-red-200'
                              : entry.level === 'WARN'
                                ? 'text-amber-200'
                                : 'text-gray-200',
                        )}
                      >
                        {entry.logger && <span className="mr-1.5 text-cyan-400/80">{entry.logger}:</span>}
                        {entry.message}
                        {entry.oraCodes.map((code) => (
                          <span
                            key={code}
                            className="ml-1.5 rounded bg-rose-500/30 px-1 py-0 text-[10px] font-bold text-rose-200"
                          >
                            {code}
                          </span>
                        ))}
                        {entry.httpStatuses.map((code) => (
                          <span
                            key={code}
                            className="ml-1.5 rounded bg-amber-500/25 px-1 py-0 text-[10px] font-bold text-amber-200"
                          >
                            HTTP {code}
                          </span>
                        ))}
                      </div>
                      {isError && (
                        <button
                          type="button"
                          onClick={() => onAnalyzeEntry(entry)}
                          title="Phân tích lỗi này bằng AI"
                          className="shrink-0 rounded bg-primary/20 px-1.5 py-0.5 text-[10px] font-semibold text-primary opacity-80 transition hover:bg-primary hover:text-white group-hover:opacity-100"
                        >
                          <Sparkles size={11} className="inline" /> AI
                        </button>
                      )}
                    </div>
                    {stackContent}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Right-click Context Menu: Log Entry Row */}
      <FloatingPopover
        open={Boolean(entryCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setEntryCtxMenu(null)
        }}
        point={entryCtxMenu?.point ?? null}
        modal={false}
        className="w-56 p-1 shadow-2xl"
      >
        {entryCtxMenu && (
          <div className="flex flex-col gap-0.5 text-xs">
            <div className="truncate px-2 py-1 font-mono text-[10px] font-semibold uppercase text-ink-muted">
              L{entryCtxMenu.entry.lineStart} · {entryCtxMenu.entry.level}
            </div>
            <button
              type="button"
              onClick={() => {
                const target = entryCtxMenu.entry
                setEntryCtxMenu(null)
                onAnalyzeEntry(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-ink transition hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
            >
              <Sparkles size={13} className="text-primary" />
              Phân tích dòng này bằng AI
            </button>
            <button
              type="button"
              onClick={() => {
                const firstLine = entryCtxMenu.entry.rawText.replace(/\r?\n[\s\S]*$/, '')
                setEntryCtxMenu(null)
                copyToClipboard(firstLine, 'Đã copy dòng log')
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-ink-muted" />
              Copy dòng log
            </button>
            {entryCtxMenu.entry.stackLines.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const fullRaw = entryCtxMenu.entry.rawText
                  setEntryCtxMenu(null)
                  copyToClipboard(fullRaw, 'Đã copy cả stack trace')
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Copy size={13} className="text-ink-muted" />
                Copy cả stack trace
              </button>
            )}
            {entryCtxMenu.entry.logger && (
              <button
                type="button"
                onClick={() => {
                  const logger = entryCtxMenu.entry.logger || ''
                  setEntryCtxMenu(null)
                  onChangeSearch(useRegex ? escapeRegexLiteral(logger) : logger)
                }}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Filter size={13} className="text-ink-muted" />
                Lọc theo Logger này
              </button>
            )}
          </div>
        )}
      </FloatingPopover>

      {/* Right-click Context Menu: Error Cluster Chip */}
      <FloatingPopover
        open={Boolean(clusterCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setClusterCtxMenu(null)
        }}
        point={clusterCtxMenu?.point ?? null}
        modal={false}
        className="w-56 p-1 shadow-2xl"
      >
        {clusterCtxMenu && (
          <div className="flex flex-col gap-0.5 text-xs">
            <div className="truncate px-2 py-1 text-[10px] font-semibold text-ink-muted">
              ×{clusterCtxMenu.cluster.count} {clusterCtxMenu.cluster.title}
            </div>
            <button
              type="button"
              onClick={() => {
                const fp = clusterCtxMenu.cluster.fingerprint
                const isActive = selectedClusterFp === fp
                setClusterCtxMenu(null)
                onSelectClusterFp(isActive ? null : fp)
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-ink transition hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
            >
              <Filter size={13} className="text-ink-muted" />
              {selectedClusterFp === clusterCtxMenu.cluster.fingerprint
                ? 'Bỏ lọc cụm lỗi này'
                : 'Lọc cụm lỗi này'}
            </button>
            <button
              type="button"
              onClick={() => {
                const target = clusterCtxMenu.cluster
                setClusterCtxMenu(null)
                onAnalyzeCluster(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-ink transition hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
            >
              <Sparkles size={13} className="text-primary" />
              Phân tích cụm bằng AI
            </button>
            <button
              type="button"
              onClick={() => {
                const sample = clusterCtxMenu.cluster.sampleRaw || clusterCtxMenu.cluster.title
                setClusterCtxMenu(null)
                copyToClipboard(sample, 'Đã copy lỗi mẫu')
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-ink-muted" />
              Copy lỗi mẫu
            </button>
          </div>
        )}
      </FloatingPopover>
    </div>
  )
}
