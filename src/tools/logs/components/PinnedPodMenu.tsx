import {
  Activity, Download, PinOff,
  Play
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import type { K8sPodSummary } from '../types'


interface Props {
  pinCtxMenu: { point: { x: number; y: number; }; pinKey: string; matches: K8sPodSummary[]; } | null
  setPinCtxMenu: React.Dispatch<React.SetStateAction<{ point: { x: number; y: number; }; pinKey: string; matches: K8sPodSummary[]; } | null>>
  resolveMenuTargetPod: (matches: K8sPodSummary[]) => K8sPodSummary | null
  transportMode: "none" | "local" | "cloud-relay"
  onTailPod: ((pod: K8sPodSummary) => void) | undefined
  onSelectPodName: (name: string) => void
  onStartTail: () => void
  onSnapshotPod: ((pod: K8sPodSummary) => void) | undefined
  onFetchSnapshot: () => void
  loadingEvents: boolean
  onLoadEventsForPod: ((pod: K8sPodSummary) => void) | undefined
  onLoadEvents: () => void
  onTogglePinWorkload: (workload: string) => void
}

export function PinnedPodMenu({
  pinCtxMenu,
  setPinCtxMenu,
  resolveMenuTargetPod,
  transportMode,
  onTailPod,
  onSelectPodName,
  onStartTail,
  onSnapshotPod,
  onFetchSnapshot,
  loadingEvents,
  onLoadEventsForPod,
  onLoadEvents,
  onTogglePinWorkload,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(pinCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setPinCtxMenu(null)
      }}
      point={pinCtxMenu?.point ?? null}
      modal={false}
      className="w-52 p-1 shadow-2xl"
    >
      {pinCtxMenu && (() => {
        const targetPod = resolveMenuTargetPod(pinCtxMenu.matches)
        const canRun = Boolean(targetPod) && transportMode !== 'none'
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <div className="truncate px-2 py-1 font-mono text-[10px] font-semibold text-ink-muted">
              {pinCtxMenu.pinKey}
              {targetPod ? ` · ${targetPod.statusReason}` : ''}
            </div>
            <button
              type="button"
              disabled={!canRun}
              onClick={() => {
                setPinCtxMenu(null)
                if (!targetPod) return
                if (onTailPod) onTailPod(targetPod)
                else {
                  onSelectPodName(targetPod.name)
                  onStartTail()
                }
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-ink transition hover:bg-panel disabled:opacity-45"
            >
              <Play size={13} className="text-accent-text" />
              Live Tail ngay
            </button>
            <button
              type="button"
              disabled={!canRun}
              onClick={() => {
                setPinCtxMenu(null)
                if (!targetPod) return
                if (onSnapshotPod) onSnapshotPod(targetPod)
                else {
                  onSelectPodName(targetPod.name)
                  onFetchSnapshot()
                }
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-45"
            >
              <Download size={13} className="text-ink-muted" />
              Snapshot
            </button>
            <button
              type="button"
              disabled={!canRun || loadingEvents}
              onClick={() => {
                setPinCtxMenu(null)
                if (!targetPod) return
                if (onLoadEventsForPod) onLoadEventsForPod(targetPod)
                else {
                  onSelectPodName(targetPod.name)
                  onLoadEvents()
                }
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-45"
            >
              <Activity size={13} className="text-ink-muted" />
              Xem K8s Events
            </button>
            <div className="my-1 border-t border-line" />
            <button
              type="button"
              onClick={() => {
                const key = pinCtxMenu.pinKey
                setPinCtxMenu(null)
                onTogglePinWorkload(key)
              }}
              className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
            >
              <PinOff size={13} />
              Bỏ ghim
            </button>
          </div>
        )
      })()}
    </FloatingPopover>
  )
}
