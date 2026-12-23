import { Monitor, Terminal, Wifi, WifiOff, X } from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { OnlinePcAgent } from '../buildApiClient'

interface OnlinePcPickerModalProps {
  open: boolean
  title?: string
  onlineAgents: OnlinePcAgent[]
  selectedProfileId: string | null
  localAgentAvailable?: boolean
  onSelectLocal?: () => void
  onSelectRemote: (agent: OnlinePcAgent) => void
  onClose: () => void
}

export default function OnlinePcPickerModal({
  open,
  title = 'Chọn PC đang Online để thực thi',
  onlineAgents,
  selectedProfileId,
  localAgentAvailable = false,
  onSelectLocal,
  onSelectRemote,
  onClose,
}: OnlinePcPickerModalProps) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-t-2xl border border-hairline bg-canvas-card shadow-2xl sm:rounded-2xl dark:border-gray-800 dark:bg-dark-elevated"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <Wifi size={16} className="text-emerald-500" />
            <h3 className="font-sans text-sm font-semibold text-ink dark:text-gray-100">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas-soft hover:text-ink dark:hover:bg-dark"
          >
            <X size={16} />
          </button>
        </div>

        <div className="max-h-[65vh] space-y-2 overflow-y-auto p-4">
          {localAgentAvailable && onSelectLocal && (
            <button
              type="button"
              onClick={() => {
                onSelectLocal()
                onClose()
              }}
              className={cn(
                'flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition',
                !selectedProfileId
                  ? 'border-primary bg-primary/10'
                  : 'border-hairline bg-canvas hover:border-primary/50 dark:border-gray-800 dark:bg-dark',
              )}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <Terminal size={17} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink dark:text-gray-100">
                    Máy này (Local Agent)
                  </p>
                  <p className="text-[11px] text-ink-muted">127.0.0.1:17420</p>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                Local
              </span>
            </button>
          )}

          {onlineAgents.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline px-4 py-8 text-center dark:border-gray-700">
              <WifiOff size={24} className="text-ink-muted" />
              <p className="text-sm font-semibold text-ink dark:text-gray-100">
                Chưa có PC nào đang Online
              </p>
              <p className="text-xs text-ink-muted">
                Trên máy tính, mở Build Tool → tab <strong>Agent</strong> → bấm{' '}
                <strong>Ghép nối Cloud</strong> để điều khiển từ xa bằng điện thoại.
              </p>
            </div>
          ) : (
            onlineAgents.map((agent) => {
              const active = selectedProfileId === agent.profileId
              return (
                <button
                  key={agent.profileId}
                  type="button"
                  onClick={() => {
                    onSelectRemote(agent)
                    onClose()
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition active:scale-[0.99]',
                    active
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : 'border-hairline bg-canvas hover:border-emerald-500/50 dark:border-gray-800 dark:bg-dark',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      <Monitor size={17} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink dark:text-gray-100">
                        {agent.machineName}
                      </p>
                      <p className="truncate font-mono text-[11px] text-ink-muted">
                        {[agent.hostname, agent.platform, agent.defaultShell].filter(Boolean).join(' · ') ||
                          `v${agent.agentVersion || '2.0.0'}`}
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Online
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
