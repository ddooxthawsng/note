import {
  Loader2, RefreshCw
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { K8sPodEventDto } from '../types'


interface Props {
  events: K8sPodEventDto[]
  onLoadEvents: (() => void) | undefined
  loadingEvents: boolean
}

export function LogEvents({ events, onLoadEvents, loadingEvents }: Props) {

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-ground">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-2.5 py-1.5">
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
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-ground text-ink-muted transition hover:border-accent/40 hover:text-ink disabled:opacity-50"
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
                    : 'border-line bg-panel',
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
                  <span className="font-semibold text-ink">{ev.reason}</span>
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
                <p className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-ink-body">
                  {ev.message}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
