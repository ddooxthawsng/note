import { useMemo, useState } from 'react'
import {
  ChevronDown,
  Clock, Trash2, X
} from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  formatRelativeTimeVi, type RecentK8sLogTarget
} from '../k8sPickerHistory'


interface Props {
  recentTargets: RecentK8sLogTarget[]
  onClearRecentTargets: () => void
  activeRecentTargetId: string | null
  onSelectRecentTarget: (target: RecentK8sLogTarget) => void
  onRemoveRecentTarget: (id: string) => void
}

export function RecentTargets({
  recentTargets, onClearRecentTargets, activeRecentTargetId, onSelectRecentTarget,
  onRemoveRecentTarget,
}: Props) {

  const [recentOpen, setRecentOpen] = useState(false)

  const dedupedRecentTargets = useMemo(() => {
    const byKey = new Map<string, RecentK8sLogTarget>()
    for (const t of recentTargets) {
      const key = `${t.envId}::${t.namespace}::${(t.workload || t.podName).toLowerCase()}`
      const existing = byKey.get(key)
      if (!existing || t.usedAt > existing.usedAt) {
        byKey.set(key, t)
      }
    }
    return Array.from(byKey.values()).sort((a, b) => b.usedAt - a.usedAt)
  }, [recentTargets])

  async function handleConfirmClearRecents() {
    setRecentOpen(false)
    const ok = await confirmDialog(
      'Xóa lịch sử gần đây?',
      'Tất cả mục K8s gần đây sẽ bị xóa khỏi danh sách.',
      'Xóa tất cả',
    )
    if (ok) onClearRecentTargets()
  }
  return (
    <Popover open={recentOpen} onOpenChange={setRecentOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-ground px-2 py-0.5 text-[10.5px] font-medium text-ink-body transition hover:border-accent/40 hover:text-ink"
        >
          <Clock size={11} className="text-ink-muted" />
          <span>Gần đây</span>
          {dedupedRecentTargets.length > 0 && (
            <span className="font-mono text-[9.5px] text-ink-muted">
              {dedupedRecentTargets.length}
            </span>
          )}
          <ChevronDown size={10} className="text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-80 p-2 shadow-2xl">
        <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
            Gần đây ({dedupedRecentTargets.length})
          </span>
          {dedupedRecentTargets.length > 0 && (
            <button
              type="button"
              onClick={() => {
                void handleConfirmClearRecents()
              }}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium text-ink-muted transition hover:bg-red-500/10 hover:text-red-500"
            >
              <Trash2 size={10} />
              Xóa tất cả
            </button>
          )}
        </div>

        {dedupedRecentTargets.length === 0 ? (
          <p className="py-4 text-center text-[11px] text-ink-muted">
            Chưa có mục K8s gần đây.
          </p>
        ) : (
          <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin]">
            {dedupedRecentTargets.map((t) => {
              const isActive = t.id === activeRecentTargetId
              const shortLabel = (t.workload ? t.workload.split('/').pop() : '') || t.podName
              return (
                <div
                  key={t.id}
                  className={cn(
                    'flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition',
                    isActive
                      ? 'bg-accent/10 text-accent-text'
                      : 'hover:bg-panel',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setRecentOpen(false)
                      onSelectRecentTarget(t)
                    }}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="rounded border border-line bg-ground px-1 py-0 font-mono text-[9.5px] font-semibold uppercase text-ink-body">
                        {t.envId}
                      </span>
                      <span className="truncate font-mono text-[11px] font-medium text-ink">
                        {shortLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-ink-muted">
                      <span className="truncate">{t.namespace || 'default'}</span>
                      <span>·</span>
                      <span className="shrink-0">{formatRelativeTimeVi(t.usedAt)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveRecentTarget(t.id)
                    }}
                    aria-label={`Xóa ${shortLabel} khỏi gần đây`}
                    className="shrink-0 rounded-full p-1 text-ink-muted opacity-60 transition hover:bg-black/10 hover:text-ink hover:opacity-100 dark:hover:bg-white/10"
                  >
                    <X size={11} />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
