import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  EyeOff,
  Search,
  Sparkles,
  Trash2,
  WrapText,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { isFrameworkStackLine } from '../logParser'
import type { ErrorCluster, K8sPodEventDto, LogEntry, LogLevel } from '../types'

interface LogViewerPanelProps {
  entries: LogEntry[]
  filteredEntries: LogEntry[]
  clusters: ErrorCluster[]
  events: K8sPodEventDto[]
  showEventsTab: boolean
  activeLevels: Set<LogLevel>
  onToggleLevel: (level: LogLevel) => void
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

const LEVEL_BADGE_CLASS: Record<LogLevel, string> = {
  FATAL: 'bg-rose-600 text-white',
  ERROR: 'bg-red-500/20 text-red-700 dark:text-red-300',
  WARN: 'bg-amber-500/20 text-amber-700 dark:text-amber-300',
  INFO: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  DEBUG: 'bg-gray-500/15 text-gray-600 dark:text-gray-300',
  TRACE: 'bg-gray-500/10 text-gray-500 dark:text-gray-400',
  UNKNOWN: 'bg-gray-500/10 text-gray-600 dark:text-gray-400',
}

const WINDOW_STEP = 250

export default function LogViewerPanel({
  entries,
  filteredEntries,
  clusters,
  events,
  showEventsTab,
  activeLevels,
  onToggleLevel,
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
  const [subTab, setSubTab] = useState<'logs' | 'events'>('logs')
  const [wrapLines, setWrapLines] = useState(true)
  const [autoScroll, setAutoScroll] = useState(true)
  const [expandedStacks, setExpandedStacks] = useState<Set<number>>(() => new Set())
  const [expandedFrameworkIds, setExpandedFrameworkIds] = useState<Set<number>>(() => new Set())
  const [renderCount, setRenderCount] = useState(WINDOW_STEP)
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

      {/* Sub-tabs & Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {showEventsTab && (
          <div className="mr-1 inline-flex rounded-lg border border-hairline bg-canvas p-0.5 text-xs dark:border-gray-700 dark:bg-dark">
            <button
              type="button"
              onClick={() => setSubTab('logs')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition',
                subTab === 'logs' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              Logs ({filteredEntries.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('events')}
              className={cn(
                'rounded-md px-2.5 py-1 font-medium transition',
                subTab === 'events' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              K8s Events ({events.length})
            </button>
          </div>
        )}

        {LEVEL_OPTIONS.map((lvl) => {
          const on = activeLevels.has(lvl)
          return (
            <button
              key={lvl}
              type="button"
              onClick={() => onToggleLevel(lvl)}
              className={cn(
                'rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wide transition',
                on
                  ? cn('border-transparent', LEVEL_BADGE_CLASS[lvl])
                  : 'border-hairline bg-transparent text-ink-muted opacity-60 hover:opacity-100 dark:border-gray-700',
              )}
            >
              {lvl}
            </button>
          )
        })}

        <div className="relative min-w-[160px] flex-1">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder={useRegex ? 'Regex (vd: ORA-\\d+|timeout)' : 'Tìm kiếm log...'}
            className="w-full rounded-lg border border-hairline bg-canvas py-1 pl-7 pr-12 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />
          <button
            type="button"
            onClick={onToggleRegex}
            title="Bật/tắt chế độ Regex"
            className={cn(
              'absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold transition',
              useRegex ? 'bg-primary/20 text-primary' : 'text-ink-muted hover:text-ink',
            )}
          >
            .*
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleHideNoise}
          className={cn(
            'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition',
            hideNoise
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-hairline text-ink-muted hover:text-ink dark:border-gray-700',
          )}
          title="Ẩn /actuator/health, /healthz, /metrics, DEBUG"
        >
          <EyeOff size={12} /> Ẩn noise{noiseCount > 0 ? ` (${noiseCount})` : ''}
        </button>

        <button
          type="button"
          onClick={onToggleFoldFramework}
          className={cn(
            'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition',
            foldFramework
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-hairline text-ink-muted hover:text-ink dark:border-gray-700',
          )}
          title="Gập gọn các frame Spring/Tomcat/Hibernate/JDK"
        >
          Gập framework
        </button>

        <input
          type="text"
          value={appPackagePrefix}
          onChange={(e) => onChangeAppPackagePrefix(e.target.value)}
          placeholder="pkg (vd: com.viettel)"
          title="Tiền tố package code của bạn (phân cách bởi dấu phẩy) để highlight app frames"
          className="w-[125px] rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
        />

        <button
          type="button"
          onClick={() => setWrapLines((w) => !w)}
          title="Xuống dòng tự động"
          className={cn(
            'rounded-lg border p-1.5 transition',
            wrapLines
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-hairline text-ink-muted dark:border-gray-700',
          )}
        >
          <WrapText size={13} />
        </button>

        <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-ink-muted">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="h-3 w-3 accent-primary"
          />
          Auto
        </label>

        <button
          type="button"
          onClick={onDownloadLog}
          disabled={entries.length === 0}
          title="Tải xuống .log"
          className="rounded-lg border border-hairline p-1.5 text-ink-muted transition hover:text-ink disabled:opacity-40 dark:border-gray-700"
        >
          <Download size={13} />
        </button>

        <button
          type="button"
          onClick={onClearLog}
          disabled={entries.length === 0}
          title="Xóa log"
          className="rounded-lg border border-hairline p-1.5 text-ink-muted transition hover:text-red-500 disabled:opacity-40 dark:border-gray-700"
        >
          <Trash2 size={13} />
        </button>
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
        <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-hairline/70 bg-canvas/70 p-2 dark:border-gray-800 dark:bg-dark/60">
          {events.length === 0 ? (
            <p className="py-8 text-center text-xs text-ink-muted">
              Chưa có K8s event nào. Nhấn nút <strong>Events</strong> trên thanh Pod để tải.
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
                    <span className="rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-mono dark:bg-white/10">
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
    </div>
  )
}
