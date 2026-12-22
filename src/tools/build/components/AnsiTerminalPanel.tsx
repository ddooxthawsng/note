import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Loader2,
  Send,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'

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

interface AnsiTerminalPanelProps {
  runs: TerminalRunSession[]
  activeRunId: string | null
  onSelectRun: (id: string) => void
  onCloseRun: (id: string) => void
  onStopRun: (run: TerminalRunSession) => void
  onClearRun: (id: string) => void
  cwdOptions: Array<{ label: string; value: string }>
  defaultCwd: string
  agentConnected: boolean
  onRunQuickCommand: (command: string, cwd: string) => void
  collapsed: boolean
  onToggleCollapsed: () => void
  maxConcurrentRuns?: number
}

export default function AnsiTerminalPanel({
  runs,
  activeRunId,
  onSelectRun,
  onCloseRun,
  onStopRun,
  onClearRun,
  cwdOptions,
  defaultCwd,
  agentConnected,
  onRunQuickCommand,
  collapsed,
  onToggleCollapsed,
  maxConcurrentRuns = 2,
}: AnsiTerminalPanelProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [quickCmd, setQuickCmd] = useState('')
  const [quickCwd, setQuickCwd] = useState(defaultCwd)
  const [nowMs, setNowMs] = useState(() => Date.now())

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
  const hasRunning = runningCount > 0
  useEffect(() => {
    if (!hasRunning) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [hasRunning])

  useEffect(() => {
    if (collapsed) return
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [activeRun?.lines.length, collapsed])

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

  const elapsedMs = activeRun
    ? activeRun.durationMs ?? Math.max(0, nowMs - activeRun.startedAt)
    : 0

  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-xl">
      {/* Tabs & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-[#161b22] px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          <span className="mr-1 inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-gray-300">
            <TerminalIcon size={14} className="text-primary" />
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
                    ? 'border-primary/50 bg-[#0d1117] text-white'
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
              <span className="font-mono text-[11px] text-gray-400">
                {activeRun.status === 'queued' ? 'Đang chờ...' : formatDuration(elapsedMs)}
              </span>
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
                {activeRun.steps.map((step) => (
                  <span
                    key={step.id}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                      step.status === 'running'
                        ? 'bg-amber-500/20 text-amber-300'
                        : step.status === 'success'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : step.status === 'error'
                            ? 'bg-red-500/20 text-red-300'
                            : 'bg-gray-800 text-gray-400',
                    )}
                  >
                    {step.status === 'running' && <Loader2 size={10} className="animate-spin" />}
                    {step.status === 'success' && <CheckCircle2 size={10} />}
                    {step.status === 'error' && <XCircle size={10} />}
                    <span>{step.label}</span>
                    {step.durationMs !== undefined && (
                      <span className="opacity-70">({formatDuration(step.durationMs)})</span>
                    )}
                  </span>
                ))}
                {activeRun.noteSyncStatus && (
                  <span className="rounded-full bg-primary/20 px-2 py-0.5 font-semibold text-primary">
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

          {/* Output buffer */}
          <div
            ref={scrollRef}
            className="h-72 overflow-y-auto px-3 py-2.5 font-mono text-xs leading-relaxed selection:bg-primary/40"
          >
            {!activeRun || activeRun.lines.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-gray-500">
                {agentConnected
                  ? 'Sẵn sàng — bấm Build trên card hoặc nhập lệnh local ở thanh bên dưới.'
                  : 'Local Agent đang Offline. Vào tab "Local Agent" để bật kết nối.'}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs">
                {activeRun.lines.map((line) => {
                  const segments = parseAnsiSegments(line.text)
                  return (
                    <span
                      key={line.id}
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
                })}
              </pre>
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
              className="max-w-[210px] border-gray-700 bg-[#0d1117] font-mono text-gray-200 dark:border-gray-700 dark:bg-[#0d1117]"
            />
            <div className="flex min-w-[200px] flex-1 items-center gap-1.5 rounded-lg border border-gray-700 bg-[#0d1117] px-2.5 py-1.5 focus-within:border-primary">
              <span className="font-mono text-xs font-bold text-emerald-400">$</span>
              <input
                type="text"
                value={quickCmd}
                onChange={(e) => setQuickCmd(e.target.value)}
                placeholder="Gõ lệnh local bất kỳ (vd: git status, docker ps)..."
                className="min-w-0 flex-1 bg-transparent font-mono text-xs text-gray-100 outline-none placeholder:text-gray-500"
              />
            </div>
            <button
              type="submit"
              disabled={!agentConnected || !quickCmd.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-40"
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
