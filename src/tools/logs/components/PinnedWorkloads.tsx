import { podStatusDotClass } from './podStatusDotClass'
import { useMemo, useState } from 'react'
import {
  Pin,
  PinOff, Plus,
  RotateCcw,
  Search, X
} from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  DEFAULT_PINNED_POD_WORKLOADS,
  doesPodMatchPin,
  extractPodPinKey,
  findPinRank
} from '../k8sPickerHistory'
import type { K8sPodSummary } from '../types'


interface Props {
  pods: K8sPodSummary[]
  pinnedWorkloads: string[]
  onResetPinnedWorkloads: () => void
  onAddPinWorkload: (workload: string) => void
  showOnlyPinnedPods: boolean
  onToggleShowOnlyPinnedPods: (onlyPinned: boolean) => void
  onTogglePinWorkload: (workload: string) => void
}

export function PinnedWorkloads({
  pods, pinnedWorkloads, onResetPinnedWorkloads, onAddPinWorkload, showOnlyPinnedPods,
  onToggleShowOnlyPinnedPods, onTogglePinWorkload,
}: Props) {

  const [pinManagerOpen, setPinManagerOpen] = useState(false)
  const [pinManualInput, setPinManualInput] = useState('')
  const [pinSearchQuery, setPinSearchQuery] = useState('')

  const { filteredWorkloads, missingPinnedKeys } = useMemo(() => {
    const byKey = new Map<string, K8sPodSummary[]>()
    for (const p of pods) {
      const key = extractPodPinKey(p)
      if (!key) continue
      const list = byKey.get(key)
      if (list) list.push(p)
      else byKey.set(key, [p])
    }
    const all = Array.from(byKey.entries()).map(([key, list]) => ({
      key,
      pods: list,
      isPinned: list.some((p) => findPinRank(p, pinnedWorkloads) >= 0),
    }))
    all.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
      return a.key.localeCompare(b.key)
    })
    const q = pinSearchQuery.trim().toLowerCase()
    const filtered = q ? all.filter((w) => w.key.includes(q)) : all
    const missing = pinnedWorkloads.filter((pinKey) => !pods.some((p) => doesPodMatchPin(p, pinKey)))
    const filteredMissing = q ? missing.filter((k) => k.includes(q)) : missing
    return {
      filteredWorkloads: filtered,
      missingPinnedKeys: filteredMissing,
    }
  }, [pinSearchQuery, pinnedWorkloads, pods])
  return (
    <Popover open={pinManagerOpen} onOpenChange={setPinManagerOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-ground px-2 py-0.5 text-[10.5px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
        >
          <Plus size={11} />
          <span>{pinnedWorkloads.length > 0 ? 'Quản lý' : 'Ghim'}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-80 p-3 shadow-2xl">
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              Quản lý Pod ghim ({pinnedWorkloads.length})
            </span>
            <button
              type="button"
              onClick={onResetPinnedWorkloads}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-ground px-2 py-0.5 text-[10.5px] font-medium text-ink-muted transition hover:border-accent/40 hover:text-accent-text"
            >
              <RotateCcw size={10} />
              Mặc định ({DEFAULT_PINNED_POD_WORKLOADS.length})
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              const val = pinManualInput.trim()
              if (!val) return
              onAddPinWorkload(val)
              setPinManualInput('')
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={pinManualInput}
              onChange={(e) => setPinManualInput(e.target.value)}
              placeholder="Tên workload (vd: qldmtc-fe)..."
              className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={!pinManualInput.trim()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-xs font-semibold text-accent-text transition hover:bg-accent/20 disabled:opacity-50"
            >
              <Pin size={11} /> Ghim
            </button>
          </form>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-2.5 py-1.5">
            <span className="text-[11px] font-medium text-ink-body">
              Chỉ hiện pod đã ghim
            </span>
            <Switch
              checked={showOnlyPinnedPods}
              onCheckedChange={onToggleShowOnlyPinnedPods}
              aria-label="Chỉ hiện pod đã ghim"
            />
          </div>

          {pods.length > 8 && (
            <div className="relative flex items-center">
              <Search size={12} className="pointer-events-none absolute left-2.5 text-ink-muted" />
              <input
                type="text"
                value={pinSearchQuery}
                onChange={(e) => setPinSearchQuery(e.target.value)}
                placeholder="Lọc workload trong namespace..."
                className="w-full rounded-lg border border-line bg-ground py-1 pl-7 pr-6 text-xs text-ink outline-none focus:border-accent"
              />
              {pinSearchQuery && (
                <button
                  type="button"
                  onClick={() => setPinSearchQuery('')}
                  aria-label="Xóa lọc workload"
                  className="absolute right-1.5 rounded p-0.5 text-ink-muted hover:text-ink"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )}

          <div className="flex max-h-56 flex-col gap-1 overflow-y-auto pr-0.5 [scrollbar-width:thin]">
            {filteredWorkloads.map(({ key, pods: wlPods, isPinned }) => (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-2 py-1 text-xs"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', podStatusDotClass(wlPods))} />
                  <span className="truncate font-mono text-[11px] font-medium text-ink">
                    {key}
                  </span>
                  {wlPods.length > 1 && (
                    <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                      ×{wlPods.length}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onTogglePinWorkload(key)}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition',
                    isPinned
                      ? 'border-accent/40 bg-accent/15 text-accent-text hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-500'
                      : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-accent-text',
                  )}
                >
                  {isPinned ? <PinOff size={10} /> : <Pin size={10} />}
                  {isPinned ? 'Bỏ' : 'Ghim'}
                </button>
              </div>
            ))}

            {missingPinnedKeys.length > 0 && (
              <>
                <div className="pt-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Đang ghim (không có trong ns này)
                </div>
                {missingPinnedKeys.map((key) => (
                  <div
                    key={`missing:${key}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-line bg-ground px-2 py-1 text-xs opacity-75"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gray-400/60" />
                      <span className="truncate font-mono text-[11px] text-ink-muted">
                        {key}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onTogglePinWorkload(key)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-ground px-1.5 py-0.5 text-[10px] font-medium text-ink-muted transition hover:border-red-500/40 hover:text-red-500"
                    >
                      <X size={10} /> Bỏ
                    </button>
                  </div>
                ))}
              </>
            )}

            {filteredWorkloads.length === 0 && missingPinnedKeys.length === 0 && (
              <div className="py-3 text-center text-[11px] text-ink-muted">
                Không có workload phù hợp.
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
