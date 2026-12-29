import { Loader2, Square, Terminal as TerminalIcon } from 'lucide-react'
import type { TerminalRunSession } from './AnsiTerminalPanel'

interface MobileLiveRunBarProps {
  visible: boolean
  runs: TerminalRunSession[]
  activeRunId: string | null
  runningCount: number
  queuedCount: number
  onOpenRun: (runId: string) => void
  onStopRun: (run: TerminalRunSession) => void
}

export default function MobileLiveRunBar({
  visible,
  runs,
  activeRunId,
  runningCount,
  queuedCount,
  onOpenRun,
  onStopRun,
}: MobileLiveRunBarProps) {
  if (!visible || runs.length === 0) return null

  const latestRun =
    runs.find((r) => r.status === 'running') ??
    runs.find((r) => r.id === activeRunId) ??
    runs[runs.length - 1]
  if (!latestRun) return null

  return (
    <div className="fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 flex items-center justify-between gap-2 rounded-2xl border border-gray-700/80 bg-[#0d1117]/95 px-3 py-2.5 text-gray-100 shadow-2xl backdrop-blur-md md:bottom-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden">
      <button
        type="button"
        onClick={() => onOpenRun(latestRun.id)}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        {latestRun.status === 'running' ? (
          <Loader2 size={15} className="shrink-0 animate-spin text-amber-400" />
        ) : (
          <TerminalIcon size={15} className="shrink-0 text-primary" />
        )}
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-white">{latestRun.title}</p>
          <p className="text-[10px] text-gray-400">
            {runningCount > 0
              ? `${runningCount} đang chạy${queuedCount > 0 ? ` · ${queuedCount} chờ` : ''}`
              : latestRun.status === 'success'
                ? 'Hoàn tất ✓ · chạm để xem log'
                : latestRun.status === 'aborted'
                  ? 'Đã dừng · chạm để xem log'
                  : 'Có lỗi · chạm để xem log'}
          </p>
        </div>
      </button>
      <div className="flex shrink-0 items-center gap-1.5">
        {latestRun.status === 'running' && (
          <button
            type="button"
            onClick={() => onStopRun(latestRun)}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-red-600/90 px-2.5 text-[11px] font-semibold text-white active:scale-95"
          >
            <Square size={11} /> Dừng
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenRun(latestRun.id)}
          className="inline-flex h-8 items-center rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-white active:scale-95"
        >
          Xem Log
        </button>
      </div>
    </div>
  )
}
