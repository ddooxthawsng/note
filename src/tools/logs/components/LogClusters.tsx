import {
  Sparkles
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { ErrorCluster, LogEntry } from '../types'


interface Props {
  clusters: ErrorCluster[]
  selectedClusterFp: string | null
  onSelectClusterFp: (fp: string | null) => void
  setEntryCtxMenu: React.Dispatch<React.SetStateAction<{ point: { x: number; y: number; }; entry: LogEntry; } | null>>
  setClusterCtxMenu: React.Dispatch<React.SetStateAction<{ point: { x: number; y: number; }; cluster: ErrorCluster; } | null>>
  onAnalyzeCluster: (cluster: ErrorCluster) => void
}

export function LogClusters({
  clusters, selectedClusterFp, onSelectClusterFp, setEntryCtxMenu, setClusterCtxMenu,
  onAnalyzeCluster,
}: Props) {

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
      <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
        Cụm lỗi ({clusters.length}):
      </span>
      {selectedClusterFp && (
        <button
          type="button"
          onClick={() => onSelectClusterFp(null)}
          className="shrink-0 rounded-full border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-muted hover:text-ink"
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
                ? 'border-accent bg-accent/15 text-accent-text font-semibold'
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
              className="ml-0.5 rounded-full p-0.5 opacity-80 transition hover:bg-accent/20 hover:opacity-100"
            >
              <Sparkles size={11} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
