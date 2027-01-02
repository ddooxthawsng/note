import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Loader2,
  Power,
  RotateCcw,
  Save,
  Send,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { findRetryStartIndex } from '../buildSyncEngine'

export type TerminalRunStatus = 'queued' | 'running' | 'success' | 'error' | 'aborted'

export interface TerminalStepState {
  id: string
  label: string
  status: 'pending' | 'running' | 'success' | 'error'
  durationMs?: number
}

export interface TerminalRunSession {
  id: string
  agentRunId: string | null
  title: string
  cwd: string
  status: TerminalRunStatus
  startedAt: number
  durationMs?: number
  lines: Array<{ id: number; stream: 'stdout' | 'stderr' | 'meta'; text: string }>
  steps: TerminalStepState[]
  noteSyncStatus?: string
  isObserver?: boolean
  isExec?: boolean
  remoteLabel?: string
  canRetry?: boolean
  noteId?: string
  projectId?: string
  envId?: string
}

export const MAX_TERMINAL_LINES = 4000

const ANSI_SGR_RE = /\x1b\[([0-9;]*)m/g

const ANSI_FG_COLORS: Record<number, string> = {
  30: 'text-gray-500',
  31: 'text-red-400',
  32: 'text-emerald-400',
  33: 'text-amber-300',
  34: 'text-blue-400',
  35: 'text-purple-400',
  36: 'text-cyan-300',
  37: 'text-gray-200',
  90: 'text-gray-400',
  91: 'text-red-300',
  92: 'text-emerald-300',
  93: 'text-yellow-200',
  94: 'text-sky-300',
  95: 'text-fuchsia-300',
  96: 'text-cyan-200',
  97: 'text-white',
}

interface AnsiSegment {
  text: string
  className: string
}

function parseAnsiSegments(input: string): AnsiSegment[] {
  const segments: AnsiSegment[] = []
  let lastIndex = 0
  let fgClass = ''
  let bold = false
  let match: RegExpExecArray | null
  ANSI_SGR_RE.lastIndex = 0

  while ((match = ANSI_SGR_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        text: input.slice(lastIndex, match.index),
        className: [fgClass, bold ? 'font-bold' : ''].filter(Boolean).join(' '),
      })
    }
    const rawCodes = match[1] ? match[1].split(';').map((n) => Number.parseInt(n, 10)) : [0]
    for (const code of rawCodes) {
      if (Number.isNaN(code) || code === 0) {
        fgClass = ''
        bold = false
      } else if (code === 1) {
        bold = true
      } else if (code === 22) {
        bold = false
      } else if (code === 39) {
        fgClass = ''
      } else if (ANSI_FG_COLORS[code]) {
        fgClass = ANSI_FG_COLORS[code]
      }
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < input.length) {
    segments.push({
      text: input.slice(lastIndex),
      className: [fgClass, bold ? 'font-bold' : ''].filter(Boolean).join(' '),
    })
  }
  return segments
}

function stripAnsi(input: string): string {
  return input.replace(ANSI_SGR_RE, '')
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  return `${min}m ${sec % 60}s`
}

interface TerminalLineItem {
  id: number
  stream: 'stdout' | 'stderr' | 'meta'
  text: string
}

const MemoTerminalLine = memo(function MemoTerminalLine({ line }: { line: TerminalLineItem }) {
  const segments = useMemo(() => parseAnsiSegments(line.text), [line.text])
  return (
    <span
      className={cn(
        line.stream === 'meta' && 'text-sky-300 font-semibold',
        line.stream === 'stderr' && 'text-rose-200',
      )}
    >
      {segments.map((seg, idx) => (
        <span key={idx} className={seg.className || undefined}>
          {seg.text}
        </span>
      ))}
    </span>
  )
})

interface AnsiTerminalPanelProps {
  runs: TerminalRunSession[]
  activeRunId: string | null
  onSelectRun: (id: string) => void
  onCloseRun: (id: string) => void
  onStopRun: (run: TerminalRunSession) => void
  onRetryRunStep?: (run: TerminalRunSession, startIndex: number, mode: 'from-step' | 'single-step') => void
  onClearRun: (id: string) => void
  cwdOptions: Array<{ label: string; value: string }>
  defaultCwd: string
  agentConnected: boolean
  agentEnabled?: boolean
  onConnectAgent?: () => void
  onDisconnectAgent?: () => void
  onRunQuickCommand: (command: string, cwd: string) => void
  onSaveQuickCommand?: (command: string) => void
  collapsed: boolean
  onToggleCollapsed: () => void
  maxConcurrentRuns?: number
  fillHeight?: boolean
  className?: string
}

function ElapsedDurationBadge({
  startedAt,
  durationMs,
  isRunning,
  isQueued,
}: {
  startedAt: number
  durationMs?: number
  isRunning: boolean
  isQueued: boolean
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!isRunning || durationMs !== undefined) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [durationMs, isRunning])

  if (isQueued) {
    return <span className="font-mono text-[11px] text-gray-400">Đang chờ...</span>
  }
  const elapsedMs = durationMs ?? Math.max(0, nowMs - startedAt)
  return <span className="font-mono text-[11px] text-gray-400">{formatDuration(elapsedMs)}</span>
}

function AnsiTerminalPanelInner({
  runs,
  activeRunId,
  onSelectRun,
  onCloseRun,
  onStopRun,
  onRetryRunStep,
  onClearRun,
  cwdOptions,
  defaultCwd,
  agentConnected,
  agentEnabled = true,
  onConnectAgent,
  onDisconnectAgent,
  onRunQuickCommand,
  onSaveQuickCommand,
  collapsed,
  onToggleCollapsed,
  maxConcurrentRuns = 2,
  fillHeight = false,
  className,
}: AnsiTerminalPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const autoScrollRef = useRef(true)
  const [isScrolledUp, setIsScrolledUp] = useState(false)
  const [quickCmd, setQuickCmd] = useState('')
  const [quickCwd, setQuickCwd] = useState(defaultCwd)

  useEffect(() => {
    if (!quickCwd && defaultCwd) {
      setQuickCwd(defaultCwd)
    }
  }, [defaultCwd, quickCwd])

  const activeRun = useMemo(
    () => runs.find((r) => r.id === activeRunId) ?? runs[runs.length - 1] ?? null,
    [runs, activeRunId],
  )

  const runningCount = useMemo(() => runs.filter((r) => r.status === 'running').length, [runs])
  const queuedCount = useMemo(() => runs.filter((r) => r.status === 'queued').length, [runs])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    autoScrollRef.current = nearBottom
    setIsScrolledUp(!nearBottom)
  }, [])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    autoScrollRef.current = true
    setIsScrolledUp(false)
  }, [])

  useEffect(() => {
    autoScrollRef.current = true
    setIsScrolledUp(false)
    if (collapsed) return
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [activeRun?.id, collapsed])

  const activeRunLastLineId =
    activeRun && activeRun.lines.length > 0
      ? activeRun.lines[activeRun.lines.length - 1].id
      : 0

  useEffect(() => {
    if (collapsed || !autoScrollRef.current) return
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [activeRunLastLineId, collapsed])

  async function handleCopyLog() {
    if (!activeRun) return
    const plain = activeRun.lines.map((l) => stripAnsi(l.text)).join('')
    try {
      await navigator.clipboard.writeText(plain)
      toast.success('Đã copy toàn bộ log!')
    } catch {
      toast.error('Không thể copy log')
    }
  }

  function handleQuickSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = quickCmd.trim()
    if (!trimmed) return
    if (!agentConnected) {
      toast.error('Local Agent đang Offline — mở tab Local Agent để kết nối.')
      return
    }
    onRunQuickCommand(trimmed, quickCwd || defaultCwd)
    setQuickCmd('')
  }

  const retryable = Boolean(
    activeRun &&
      (activeRun.status === 'error' || activeRun.status === 'aborted') &&
      activeRun.canRetry &&
      !activeRun.isObserver &&
      onRetryRunStep,
  )
  const failedStepIndex = retryable && activeRun ? findRetryStartIndex(activeRun.steps) : -1
  const failedStep = failedStepIndex >= 0 && activeRun ? activeRun.steps[failedStepIndex] : null

  return (
    <section
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-xl',
        className,
      )}
    >
      {/* Tabs & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-[#161b22] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          <span className="mr-1 inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-gray-300">
            <TerminalIcon size={14} className="text-accent-text" />
            <span className="hidden sm:inline">Terminal</span>
            {(runningCount > 0 || queuedCount > 0) && (
              <span className="rounded-full bg-gray-800 px-1.5 py-0 text-[10px] font-medium text-gray-300">
                {runningCount}/{maxConcurrentRuns} chạy
                {queuedCount > 0 && (
                  <span className="ml-1 text-sky-400">· {queuedCount} chờ</span>
                )}
              </span>
            )}
          </span>
          {runs.map((run) => {
            const isActive = activeRun?.id === run.id
            return (
              <div
                key={run.id}
                onClick={() => onSelectRun(run.id)}
                className={cn(
                  'group flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition',
                  isActive
                    ? 'border-accent/50 bg-[#0d1117] text-white'
                    : 'border-transparent bg-gray-800/60 text-gray-400 hover:bg-gray-800 hover:text-gray-200',
                )}
              >
                {run.status === 'running' ? (
                  <Loader2 size={11} className="animate-spin text-amber-400" />
                ) : run.status === 'queued' ? (
                  <Clock size={11} className="text-sky-400" />
                ) : run.status === 'success' ? (
                  <CheckCircle2 size={11} className="text-emerald-400" />
                ) : (
                  <XCircle size={11} className="text-red-400" />
                )}
                <span className="max-w-[160px] truncate">{run.title}</span>
                {run.status !== 'running' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onCloseRun(run.id)
                    }}
                    className="rounded p-0.5 text-gray-500 hover:bg-gray-700 hover:text-gray-200"
                    title="Đóng tab"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeRun && (
            <>
              <ElapsedDurationBadge
                startedAt={activeRun.startedAt}
                durationMs={activeRun.durationMs}
                isRunning={activeRun.status === 'running'}
                isQueued={activeRun.status === 'queued'}
              />
              {activeRun.status === 'queued' && (
                <button
                  type="button"
                  onClick={() => onStopRun(activeRun)}
                  className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/20 px-2 py-1 text-[11px] font-semibold text-sky-300 transition hover:bg-sky-500/35"
                  title="Huỷ lệnh khỏi hàng đợi"
                >
                  <X size={10} />
                  <span>Huỷ chờ</span>
                </button>
              )}
              {activeRun.status === 'running' && (
                <button
                  type="button"
                  onClick={() => onStopRun(activeRun)}
                  className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/20 px-2 py-1 text-[11px] font-semibold text-red-300 transition hover:bg-red-500/35"
                  title="Dừng lệnh đang chạy (Ctrl+C)"
                >
                  <Square size={10} className="fill-current" />
                  <span>Stop</span>
                </button>
              )}
              {failedStepIndex >= 0 && (
                <button
                  type="button"
                  onClick={() => onRetryRunStep?.(activeRun, failedStepIndex, 'from-step')}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/35"
                  title="Chạy tiếp từ bước bị lỗi/dừng"
                >
                  <RotateCcw size={10} />
                  <span>Thử lại bước lỗi</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopyLog()}
                className="rounded-md p-1.5 text-gray-400 hover:bg-gray-800 hover:text-gray-100"
                title="Copy log"
              >
                <Copy size={13} />
              </button>
              <button
                type="button"
                onClick={() => onClearRun(activeRun.id)}
                className="rounded-md p-1.5 text-gray-400 hover:bg-gray-800 hover:text-gray-100"
                title="Xoá màn hình log"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
          {agentConnected && onDisconnectAgent ? (
            <button
              type="button"
              onClick={onDisconnectAgent}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-300 transition hover:border-red-500/40 hover:bg-red-500/20 hover:text-red-300"
              title="Tắt kết nối Terminal Build"
            >
              <Power size={11} />
              <span className="hidden sm:inline">Tắt</span>
            </button>
          ) : !agentConnected && onConnectAgent ? (
            <button
              type="button"
              onClick={onConnectAgent}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-300 transition hover:bg-emerald-600 hover:text-white"
              title="Bật kết nối Terminal Build"
            >
              <Wifi size={11} />
              <span className="hidden sm:inline">Kết nối</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="rounded-md p-1.5 text-gray-400 hover:bg-gray-800 hover:text-gray-100"
            title={collapsed ? 'Mở rộng terminal' : 'Thu gọn terminal'}
          >
            {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {/* Step pills & cwd */}
          {activeRun && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800/80 bg-[#0d1117] px-3 py-1.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {activeRun.steps.map((step, idx) => {
                  const pillCls = cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium transition',
                    step.status === 'running'
                      ? 'bg-amber-500/20 text-amber-300'
                      : step.status === 'success'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : step.status === 'error'
                          ? 'bg-red-500/20 text-red-300'
                          : 'bg-gray-800 text-gray-400',
                    retryable && 'cursor-pointer hover:ring-1 hover:ring-amber-400/60',
                  )
                  const content = (
                    <>
                      {step.status === 'running' && <Loader2 size={10} className="animate-spin" />}
                      {step.status === 'success' && <CheckCircle2 size={10} />}
                      {step.status === 'error' && <XCircle size={10} />}
                      <span>{step.label}</span>
                      {step.durationMs !== undefined && (
                        <span className="opacity-70">({formatDuration(step.durationMs)})</span>
                      )}
                      {retryable && (
                        <RotateCcw
                          size={9}
                          className={cn(
                            'ml-0.5',
                            step.status === 'error' ? 'text-amber-200 opacity-100' : 'opacity-45',
                          )}
                        />
                      )}
                    </>
                  )
                  if (retryable) {
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => onRetryRunStep?.(activeRun, idx, 'from-step')}
                        className={pillCls}
                        title={`Chạy tiếp từ bước ${idx + 1}: ${step.label}`}
                      >
                        {content}
                      </button>
                    )
                  }
                  return (
                    <span key={step.id} className={pillCls}>
                      {content}
                    </span>
                  )
                })}
                {activeRun.isObserver && (
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300">
                    Chạy từ thiết bị khác
                  </span>
                )}
                {activeRun.noteSyncStatus && (
                  <span className="rounded-full bg-accent/20 px-2 py-0.5 font-semibold text-accent-text">
                    {activeRun.noteSyncStatus}
                  </span>
                )}
              </div>
              {activeRun.cwd && (
                <span className="max-w-full truncate font-mono text-[10px] text-gray-500" title={activeRun.cwd}>
                  cwd: {activeRun.cwd}
                </span>
              )}
            </div>
          )}

          {/* Failure recovery bar for combo / multi-step retry */}
          {failedStepIndex >= 0 && failedStep && activeRun && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px]">
              <span className="font-medium text-amber-200">
                {activeRun.status === 'aborted' ? 'Đã dừng' : 'Lỗi'} ở bước {failedStepIndex + 1}/{activeRun.steps.length}:{' '}
                <strong className="text-amber-100">{failedStep.label}</strong>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onRetryRunStep?.(activeRun, failedStepIndex, 'from-step')}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-400/50 bg-amber-500/25 px-2.5 py-1 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-500/40"
                >
                  <RotateCcw size={10} />
                  <span>Chạy tiếp từ bước lỗi ({activeRun.steps.length - failedStepIndex} bước)</span>
                </button>
                {failedStepIndex < activeRun.steps.length - 1 && (
                  <button
                    type="button"
                    onClick={() => onRetryRunStep?.(activeRun, failedStepIndex, 'single-step')}
                    className="inline-flex items-center gap-1 rounded-md border border-gray-600 bg-gray-800/80 px-2.5 py-1 text-[11px] font-semibold text-gray-200 transition hover:border-amber-400/40 hover:text-amber-100"
                  >
                    <span>Chỉ chạy bước này</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Output buffer */}
          <div className={cn('relative', fillHeight && 'min-h-0 flex-1')}>
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className={cn(
                'overflow-y-auto px-3 py-2.5 font-mono text-xs leading-relaxed selection:bg-accent/40',
                fillHeight ? 'h-full' : 'h-56 max-h-[42dvh] sm:h-72 sm:max-h-none',
              )}
            >
              {!activeRun || activeRun.lines.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-gray-500">
                  <span>
                    {agentConnected
                      ? 'Sẵn sàng — bấm Build trên card hoặc nhập lệnh local ở thanh bên dưới.'
                      : agentEnabled
                        ? 'Local Agent đang Offline.'
                        : 'Đã tắt kết nối Terminal Build.'}
                  </span>
                  {!agentConnected && onConnectAgent && (
                    <button
                      type="button"
                      onClick={onConnectAgent}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-600 hover:text-white"
                    >
                      <Wifi size={12} />
                      <span>{agentEnabled ? 'Kết nối lại Terminal' : 'Bật lại kết nối Terminal'}</span>
                    </button>
                  )}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs">
                  {activeRun.lines.map((line) => (
                    <MemoTerminalLine key={line.id} line={line} />
                  ))}
                </pre>
              )}
            </div>
            {isScrolledUp && activeRun && activeRun.lines.length > 0 && (
              <button
                type="button"
                onClick={scrollToBottom}
                className="absolute bottom-2 right-3 inline-flex items-center gap-1 rounded-full border border-accent/40 bg-[#161b22]/95 px-2.5 py-1 text-[10px] font-semibold text-accent-text shadow-lg hover:bg-accent-hover hover:text-white"
              >
                <ArrowDown size={11} />
                <span>Cuộn xuống cuối</span>
              </button>
            )}
          </div>

          {/* Quick Local Command Bar */}
          <form
            onSubmit={handleQuickSubmit}
            className="flex flex-wrap items-center gap-2 border-t border-gray-800 bg-[#161b22] px-3 py-2"
          >
            <CustomSelect
              size="sm"
              ariaLabel="Thư mục chạy lệnh nhanh"
              value={quickCwd}
              onChange={setQuickCwd}
              options={
                cwdOptions.length === 0
                  ? [{ value: '', label: '(home)' }]
                  : cwdOptions
              }
              className="max-w-[210px] border-gray-700 bg-[#0d1117] font-mono text-gray-200 dark:bg-[#0d1117]"
            />
            <div className="flex min-w-[200px] flex-1 items-center gap-1.5 rounded-lg border border-gray-700 bg-[#0d1117] px-2.5 py-1.5 focus-within:border-accent">
              <span className="font-mono text-xs font-bold text-emerald-400">$</span>
              <input
                type="text"
                value={quickCmd}
                onChange={(e) => setQuickCmd(e.target.value)}
                placeholder="Gõ lệnh local bất kỳ (vd: git status, docker ps)..."
                className="min-w-0 flex-1 bg-transparent font-mono text-xs text-gray-100 outline-none placeholder:text-gray-500"
              />
            </div>
            {onSaveQuickCommand && quickCmd.trim() && (
              <button
                type="button"
                onClick={() => onSaveQuickCommand(quickCmd.trim())}
                className="inline-flex items-center gap-1 rounded-lg border border-gray-700 bg-[#0d1117] px-2.5 py-1.5 text-xs font-semibold text-gray-200 hover:border-accent hover:text-accent-text"
                title="Lưu lệnh này vào tab Shell / API"
              >
                <Save size={12} />
                <span className="hidden sm:inline">Lưu</span>
              </button>
            )}
            <button
              type="submit"
              disabled={!agentConnected || !quickCmd.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send size={12} />
              <span>Chạy</span>
            </button>
          </form>
        </>
      )}
    </section>
  )
}

const AnsiTerminalPanel = memo(AnsiTerminalPanelInner)
export default AnsiTerminalPanel
