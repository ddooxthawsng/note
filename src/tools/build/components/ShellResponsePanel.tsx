import { type RefObject } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  Clock,
  Columns2,
  Copy,
  Edit3,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pin,
  Play,
  Rows2,
  Terminal as TerminalIcon,
  Trash2,
  WrapText,
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/shared/ui'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import type { CloudShellCommand } from '@/tools/build/buildApiClient'
import type { ParsedCurlOutput } from '@/tools/build/curlParser'
import JsonResponseViewer from './JsonResponseViewer'

export interface ShellStepTimelineItem {
  step: number
  label: string
  status: number | string
  ok: boolean
  durationMs: number
}

export interface ShellResponsePanelProps {
  mode: 'all' | 'shell-only' | 'api-only'
  isSideBySide: boolean
  wideResponse: boolean
  setWideResponse: (v: boolean) => void
  toggleSplitLayout: () => void
  resultPanelRef: RefObject<HTMLDivElement>
  running: boolean
  testingToken: boolean
  targetMode: 'pc' | 'pod'
  draftKind: 'curl' | 'shell'
  draftCommand: string
  targetLabel: string
  hasActiveTarget: boolean
  activeResultKind: 'curl' | 'shell'
  lastParsed: ParsedCurlOutput | null
  lastRaw: string
  lastStderr: string
  lastExitCode: number | null
  lastDurationMs: number | null
  lastPodLabel: string | null
  lastMachineName: string | null
  streamedRaw: string
  responseTab: 'body' | 'headers' | 'raw' | 'stderr' | 'history'
  setResponseTab: (tab: 'body' | 'headers' | 'raw' | 'stderr' | 'history') => void
  headerCount: number
  extractedJson: { ok: true; value: unknown; pretty: string; prefixNote?: string } | { ok: false }
  stepTimeline: ShellStepTimelineItem[]
  tracePopoverOpen: boolean
  setTracePopoverOpen: (open: boolean) => void
  hasResultContent: boolean
  wrapOutput: boolean
  setWrapOutput: (v: boolean | ((prev: boolean) => boolean)) => void
  clearResult: () => void
  isCurlNetworkError: boolean
  selectedCmd: CloudShellCommand | null
  selectedHistoryIdx: number | null
  handleHistoryClick: (entry: CloudShellCommand['history'][number], idx: number) => void
  handleExecute: (targetCmd?: CloudShellCommand) => Promise<void>
  cardCtxMenu: { cmd: CloudShellCommand; x: number; y: number } | null
  setCardCtxMenu: (menu: { cmd: CloudShellCommand; x: number; y: number } | null) => void
  rawCtxMenu: { x: number; y: number } | null
  setRawCtxMenu: (point: { x: number; y: number } | null) => void
  currentUserId: string
  isAdmin: boolean
  loadCommandIntoEditor: (cmd: CloudShellCommand) => void
  handleRenameCommand: (cmd: CloudShellCommand) => Promise<void>
  handleDuplicateCommand: (cmd: CloudShellCommand) => void
  handleTogglePin: (cmd: CloudShellCommand) => Promise<void>
  handleDelete: (cmd: CloudShellCommand) => Promise<void>
}

export default function ShellResponsePanel({
  mode,
  isSideBySide,
  wideResponse,
  setWideResponse,
  toggleSplitLayout,
  resultPanelRef,
  running,
  testingToken,
  targetMode,
  draftKind,
  draftCommand,
  targetLabel,
  hasActiveTarget,
  activeResultKind,
  lastParsed,
  lastRaw,
  lastStderr,
  lastExitCode,
  lastDurationMs,
  lastPodLabel,
  lastMachineName,
  streamedRaw,
  responseTab,
  setResponseTab,
  headerCount,
  extractedJson,
  stepTimeline,
  tracePopoverOpen,
  setTracePopoverOpen,
  hasResultContent,
  wrapOutput,
  setWrapOutput,
  clearResult,
  isCurlNetworkError,
  selectedCmd,
  selectedHistoryIdx,
  handleHistoryClick,
  handleExecute,
  cardCtxMenu,
  setCardCtxMenu,
  rawCtxMenu,
  setRawCtxMenu,
  currentUserId,
  isAdmin,
  loadCommandIntoEditor,
  handleRenameCommand,
  handleDuplicateCommand,
  handleTogglePin,
  handleDelete,
}: ShellResponsePanelProps) {
  const formatSize = (bytes: number) =>
    bytes >= 1024 ? `${(bytes / 1024).toFixed(1)}KB` : `${bytes}B`

  const handleCopyResponse = () => {
    const displayRaw = running ? streamedRaw : lastRaw
    const text =
      activeResultKind === 'curl' && responseTab === 'body' && lastParsed
        ? lastParsed.prettyBody
        : activeResultKind === 'curl' && responseTab === 'headers' && lastParsed
          ? Object.entries(lastParsed.headers)
              .map(([k, v]) => `${k}: ${v}`)
              .join('\n')
          : displayRaw
    void navigator.clipboard.writeText(text).then(() => toast.success('Đã copy kết quả!'))
  }

  const availableTabs: Array<'body' | 'headers' | 'raw' | 'stderr' | 'history'> = [
    ...(activeResultKind === 'curl' || extractedJson.ok ? (['body'] as const) : []),
    ...(activeResultKind === 'curl' ? (['headers'] as const) : []),
    ...(activeResultKind === 'curl' || extractedJson.ok ? (['raw'] as const) : []),
    ...(lastStderr ? (['stderr'] as const) : []),
    ...(isSideBySide && responseTab === 'history' && selectedCmd?.history.length
      ? (['history'] as const)
      : []),
  ]
  const hasStepFailure = stepTimeline.some((s) => !s.ok)
  const isJsonBodyActive = !running && responseTab === 'body' && extractedJson.ok

  const responseTabsSlot =
    availableTabs.length > 0 ? (
      <div className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-gray-700/80 bg-[#0d1117] p-0.5">
        {availableTabs.map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setResponseTab(tab)}
            className={cn(
              'rounded px-2 py-0.5 text-[10px] font-semibold transition',
              responseTab === tab ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-gray-200',
            )}
          >
            {tab === 'body'
              ? 'Body'
              : tab === 'headers'
                ? `Hdr (${headerCount})`
                : tab === 'stderr'
                  ? 'Stderr'
                  : tab === 'history'
                    ? 'Lịch sử'
                    : 'Raw'}
          </button>
        ))}
      </div>
    ) : null

  return (
    <>
      <div
        ref={resultPanelRef}
        className={cn(
          'flex flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-lg',
          isSideBySide &&
            cn(
              'min-h-[320px] lg:h-full lg:min-h-0 lg:shrink-0',
              wideResponse ? 'lg:w-[50%] xl:w-[52%]' : 'lg:w-[37%] xl:w-[40%]',
            ),
        )}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-[#161b22] px-3 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {running || testingToken ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                <Loader2 size={13} className="animate-spin" />
                <span className="truncate">
                  {testingToken
                    ? 'Đang test lấy Token...'
                    : targetMode === 'pod' && draftKind === 'curl'
                      ? 'Đang gọi trong Pod K8s...'
                      : `Đang chạy trên ${targetLabel}...`}
                </span>
              </span>
            ) : activeResultKind === 'curl' && lastParsed && lastParsed.statusCode > 0 ? (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                  lastParsed.statusCode >= 200 && lastParsed.statusCode < 300
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : lastParsed.statusCode >= 400 && lastParsed.statusCode < 500
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-red-500/20 text-red-300',
                )}
              >
                {lastParsed.statusCode} {lastParsed.statusText}
              </span>
            ) : lastExitCode !== null ? (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                  lastExitCode === 0
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : lastExitCode === 130
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-red-500/20 text-red-300',
                )}
              >
                {lastExitCode === 130 ? 'Đã dừng (130)' : `exit ${lastExitCode}`}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-300">
                {draftKind === 'curl' ? (
                  <Globe size={13} className="text-sky-400" />
                ) : (
                  <TerminalIcon size={13} />
                )}
                Kết quả
              </span>
            )}

            {!running &&
              !testingToken &&
              (lastDurationMs !== null ||
                (activeResultKind === 'curl' && lastParsed && lastParsed.sizeBytes > 0)) && (
                <span className="truncate font-mono text-[10px] text-gray-400">
                  {[
                    lastDurationMs !== null ? `${lastDurationMs}ms` : null,
                    activeResultKind === 'curl' && lastParsed && lastParsed.sizeBytes > 0
                      ? formatSize(lastParsed.sizeBytes)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}

            {!running && !testingToken && (stepTimeline.length > 0 || lastPodLabel) && (
              <Popover open={tracePopoverOpen} onOpenChange={setTracePopoverOpen} modal={false}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 font-mono text-[10px] font-semibold transition',
                      hasStepFailure
                        ? 'border-red-500/45 bg-red-500/15 text-red-300 hover:bg-red-500/25'
                        : 'border-gray-700 bg-[#0d1117] text-gray-300 hover:border-gray-500 hover:text-white',
                    )}
                    title="Xem chi tiết các bước thực thi & Pod đích"
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        hasStepFailure ? 'bg-red-400' : 'bg-emerald-400',
                      )}
                    />
                    <span>{stepTimeline.length > 0 ? `${stepTimeline.length} bước` : 'Chi tiết'}</span>
                    <ChevronDown size={10} />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-80 space-y-2 p-3">
                  {stepTimeline.length > 0 && (
                    <div className="space-y-1.5">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Chi tiết các bước chạy
                      </span>
                      {stepTimeline.map((st) => (
                        <div
                          key={st.step}
                          className={cn(
                            'flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]',
                            st.ok
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
                          )}
                        >
                          <span className="min-w-0 font-medium">
                            B{st.step}: {st.label}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] font-semibold">
                            {st.status}
                            {st.durationMs > 0 ? ` · ${st.durationMs}ms` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {(lastPodLabel || lastMachineName) && (
                    <div className="space-y-1 border-t border-line pt-2 text-[11px] text-ink-muted">
                      {lastPodLabel && (
                        <p className="truncate font-mono">
                          Pod: <span className="text-ink">{lastPodLabel}</span>
                        </p>
                      )}
                      {lastMachineName && (
                        <p className="truncate">
                          Máy: <span className="text-ink">{lastMachineName}</span>
                        </p>
                      )}
                    </div>
                  )}
                </PopoverContent>
              </Popover>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasResultContent && (
              <button
                type="button"
                onClick={handleCopyResponse}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-700 bg-[#0d1117] px-2 text-[10.5px] font-medium text-gray-300 transition hover:border-gray-500 hover:text-white"
                title="Copy kết quả"
              >
                <Copy size={11} />
                <span>Copy</span>
              </button>
            )}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-700 bg-[#0d1117] text-gray-300 transition hover:border-gray-500 hover:text-white"
                  title="Tuỳ chọn hiển thị kết quả"
                  aria-label="Tuỳ chọn hiển thị kết quả"
                >
                  <MoreHorizontal size={13} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuCheckboxItem
                  checked={wrapOutput}
                  onCheckedChange={(checked) => setWrapOutput(Boolean(checked))}
                >
                  <WrapText size={12} className="mr-1.5 inline text-ink-muted" />
                  Tự xuống dòng (Wrap)
                </DropdownMenuCheckboxItem>
                {isSideBySide && (
                  <DropdownMenuCheckboxItem
                    checked={wideResponse}
                    onCheckedChange={(checked) => {
                      const next = Boolean(checked)
                      setWideResponse(next)
                      useUserPrefsStore.getState().patchPrefs('podApi', { wideResponse: next })
                    }}
                  >
                    {wideResponse ? (
                      <Minimize2 size={12} className="mr-1.5 inline text-ink-muted" />
                    ) : (
                      <Maximize2 size={12} className="mr-1.5 inline text-ink-muted" />
                    )}
                    Mở rộng khung kết quả
                  </DropdownMenuCheckboxItem>
                )}
                {mode === 'api-only' && (
                  <DropdownMenuItem onSelect={toggleSplitLayout}>
                    {isSideBySide ? (
                      <Rows2 size={13} className="text-ink-muted" />
                    ) : (
                      <Columns2 size={13} className="text-ink-muted" />
                    )}
                    <span>{isSideBySide ? 'Bố cục Trên–Dưới' : 'Bố cục 3 cột cạnh nhau'}</span>
                  </DropdownMenuItem>
                )}
                {isSideBySide && selectedCmd && selectedCmd.history.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setResponseTab('history')}>
                      <Clock size={13} className="text-ink-muted" />
                      <span>Lịch sử chạy ({selectedCmd.history.length})</span>
                    </DropdownMenuItem>
                  </>
                )}
                {lastStderr && (
                  <DropdownMenuItem onSelect={() => setResponseTab('stderr')}>
                    <AlertTriangle size={13} className="text-amber-500" />
                    <span>Xem Stderr</span>
                  </DropdownMenuItem>
                )}
                {hasResultContent && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={clearResult}>
                      <Trash2 size={13} className="text-ink-muted" />
                      <span>Xoá kết quả đang xem</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {!isJsonBodyActive &&
          responseTabsSlot &&
          (running || testingToken || lastRaw || responseTab === 'history') && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
              {responseTabsSlot}
            </div>
          )}

        {isCurlNetworkError && responseTab !== 'history' && (
          <div className="flex shrink-0 items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
            <AlertTriangle size={13} className="shrink-0" />
            <span>
              cURL không nhận được phản hồi HTTP — hãy kiểm tra URL, Pod đích hoặc biến{' '}
              <code className="font-mono">{'{{...}}'}</code>.
            </span>
          </div>
        )}

        {responseTab === 'history' && isSideBySide && selectedCmd && selectedCmd.history.length > 0 ? (
          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
            {selectedCmd.history.slice(0, 10).map((entry, idx) => (
              <button
                key={`${entry.ranAt}-${idx}`}
                type="button"
                onClick={() => handleHistoryClick(entry, idx)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] transition',
                  selectedHistoryIdx === idx
                    ? 'border-accent bg-accent/15 text-white'
                    : 'border-gray-800 bg-[#161b22] text-gray-300 hover:border-accent/50',
                )}
              >
                <span className="shrink-0 font-mono font-bold text-accent-text">{entry.status}</span>
                <span className="min-w-0 flex-1 truncate text-gray-400">
                  {entry.machineName || entry.ranBy}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-gray-400">
                  {entry.durationMs}ms ·{' '}
                  {new Date(entry.ranAt).toLocaleTimeString('vi-VN', { hour12: false })}
                </span>
              </button>
            ))}
          </div>
        ) : !running && !testingToken && !lastRaw && mode === 'api-only' ? (
          <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <Globe size={20} />
            </div>
            <div className="max-w-sm space-y-1">
              <p className="text-sm font-semibold text-gray-100">Kết quả gọi API sẽ hiển thị tại đây</p>
              <p className="text-[11px] leading-relaxed text-gray-400">
                Bấm nút <strong className="text-emerald-400">▷</strong> ở danh sách bên trái hoặc{' '}
                <strong className="text-sky-300">Chạy Pod</strong> (
                <code className="rounded bg-gray-800 px-1 text-gray-200">Ctrl+Enter</code>). HTTP
                Status, bước tự lấy IAM Token và cây JSON sẽ hiện ngay ở cột này.
              </p>
            </div>
            {draftCommand.trim() && hasActiveTarget && (
              <button
                type="button"
                onClick={() => void handleExecute()}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold text-white shadow-sm transition',
                  targetMode === 'pod'
                    ? 'bg-sky-600 hover:bg-sky-700'
                    : 'bg-emerald-600 hover:bg-emerald-700',
                )}
              >
                <Play size={13} />
                <span>{targetMode === 'pod' ? 'Chạy trong Pod ngay' : 'Chạy trên PC ngay'}</span>
              </button>
            )}
          </div>
        ) : isJsonBodyActive ? (
          <JsonResponseViewer
            value={extractedJson.value}
            pretty={extractedJson.pretty}
            wrapOutput={wrapOutput}
            prefixNote={extractedJson.prefixNote}
            fillHeight={isSideBySide}
            compactToolbar={mode === 'api-only'}
            hideCopyButton={mode === 'api-only'}
            leadingSlot={responseTabsSlot}
          />
        ) : (
          <pre
            onContextMenu={(e) => {
              if (!hasResultContent) return
              e.preventDefault()
              e.stopPropagation()
              setRawCtxMenu({ x: e.clientX, y: e.clientY })
            }}
            className={cn(
              'overflow-auto p-3 font-mono text-xs leading-relaxed text-gray-200',
              isSideBySide ? 'min-h-0 flex-1' : 'min-h-[240px] max-h-[52vh] sm:min-h-[280px]',
              wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre',
            )}
          >
            {running || testingToken
              ? streamedRaw ||
                (testingToken
                  ? 'Đang gọi API lấy Token...'
                  : targetMode === 'pod' && draftKind === 'curl'
                    ? 'Đang gửi lệnh an toàn vào Pod K8s...'
                    : 'Đang gửi lệnh tới PC Agent...')
              : responseTab === 'stderr'
                ? lastStderr || '(Không có stderr)'
                : !lastRaw
                  ? hasActiveTarget
                    ? `Đã sẵn sàng trên ${targetLabel}. Bấm "${draftKind === 'curl' && targetMode === 'pod' ? 'Chạy trong Pod' : 'Chạy trên PC'}" (hoặc Ctrl+Enter) để thực thi.`
                    : 'Chưa kết nối PC Agent. Hãy bấm nút "Kết nối Agent / Chọn PC Online" ở phía trên rồi chạy lệnh.'
                  : activeResultKind === 'curl' && responseTab === 'body' && lastParsed
                    ? lastParsed.prettyBody
                    : activeResultKind === 'curl' && responseTab === 'headers' && lastParsed
                      ? Object.entries(lastParsed.headers)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join('\n') || '(Không có headers)'
                      : lastRaw}
          </pre>
        )}
      </div>

      {/* Non-tree card right-click context menu */}
      <FloatingPopover
        open={Boolean(cardCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setCardCtxMenu(null)
        }}
        point={cardCtxMenu ? { x: cardCtxMenu.x, y: cardCtxMenu.y } : null}
        className="w-52 select-none p-1.5"
        modal={false}
      >
        {cardCtxMenu && (() => {
          const cmd = cardCtxMenu.cmd
          const canEdit =
            cmd.scope === 'personal'
              ? cmd.userId === currentUserId
              : cmd.userId === currentUserId || isAdmin
          return (
            <div className="flex flex-col gap-0.5 text-xs">
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  setCardCtxMenu(null)
                  loadCommandIntoEditor(cmd)
                  void handleExecute(cmd)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-45"
              >
                <Play size={13} className="text-emerald-500" />
                <span>Chạy ngay</span>
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setCardCtxMenu(null)
                    void handleRenameCommand(cmd)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <Edit3 size={13} className="text-ink-muted" />
                  <span>Đổi tên...</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setCardCtxMenu(null)
                  handleDuplicateCommand(cmd)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Nhân bản vào Cá nhân</span>
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setCardCtxMenu(null)
                    void handleTogglePin(cmd)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <Pin size={13} className={cmd.isPinned ? 'text-accent-text' : 'text-ink-muted'} />
                  <span>{cmd.isPinned ? 'Bỏ ghim' : 'Ghim lên đầu'}</span>
                </button>
              )}
              {canEdit && (
                <>
                  <div className="my-1 h-px bg-line dark:bg-gray-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setCardCtxMenu(null)
                      void handleDelete(cmd)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                  >
                    <Trash2 size={13} />
                    <span>Xoá lệnh...</span>
                  </button>
                </>
              )}
            </div>
          )
        })()}
      </FloatingPopover>

      {/* Raw response right-click context menu */}
      <FloatingPopover
        open={Boolean(rawCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setRawCtxMenu(null)
        }}
        point={rawCtxMenu}
        className="w-48 select-none p-1.5"
        modal={false}
      >
        <div className="flex flex-col gap-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setRawCtxMenu(null)
              handleCopyResponse()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>Copy kết quả</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRawCtxMenu(null)
              setWrapOutput((v) => !v)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <WrapText size={13} className="text-ink-muted" />
            <span>{wrapOutput ? 'Tắt tự xuống dòng' : 'Bật tự xuống dòng'}</span>
          </button>
          <div className="my-1 h-px bg-line dark:bg-gray-800" />
          <button
            type="button"
            onClick={() => {
              setRawCtxMenu(null)
              clearResult()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
          >
            <Trash2 size={13} />
            <span>Xoá kết quả</span>
          </button>
        </div>
      </FloatingPopover>

      {/* Last 10 Runs History (below response in stacked mode) */}
      {!isSideBySide && selectedCmd && selectedCmd.history.length > 0 && (
        <div className="rounded-xl border border-line bg-panel p-3">
          <h4 className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            <Clock size={12} /> Lịch sử gần nhất ({selectedCmd.history.length}/10)
          </h4>
          <div className="space-y-1">
            {selectedCmd.history.slice(0, 10).map((entry, idx) => (
              <button
                key={`${entry.ranAt}-${idx}`}
                type="button"
                onClick={() => handleHistoryClick(entry, idx)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition',
                  selectedHistoryIdx === idx
                    ? 'border-accent bg-accent/10'
                    : 'border-line bg-ground hover:border-accent/40',
                )}
              >
                <span className="shrink-0 font-mono font-semibold text-accent-text">{entry.status}</span>
                <span className="min-w-0 flex-1 truncate text-ink-muted">
                  {entry.machineName || entry.ranBy}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                  {entry.durationMs}ms ·{' '}
                  {new Date(entry.ranAt).toLocaleTimeString('vi-VN', { hour12: false })}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
