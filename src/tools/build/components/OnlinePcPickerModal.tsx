import { Monitor, RefreshCw, Terminal, Wifi, WifiOff, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { CloudBuildProfile, OnlinePcAgent } from '../buildApiClient'

interface OnlinePcPickerModalProps {
  open: boolean
  title?: string
  onlineAgents: OnlinePcAgent[]
  allProfiles?: CloudBuildProfile[]
  refreshing?: boolean
  onRefresh?: () => void
  selectedProfileId: string | null
  localAgentAvailable?: boolean
  onSelectLocal?: () => void
  onSelectRemote: (agent: OnlinePcAgent) => void
  onClose: () => void
}

function formatRelativeSeen(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return 'Chưa từng online'
  const diffMs = Math.max(0, Date.now() - ts)
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'vừa online'
  if (mins < 60) return `${mins} phút trước`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} giờ trước`
  const days = Math.floor(hours / 24)
  return `${days} ngày trước`
}

export default function OnlinePcPickerModal({
  open,
  title = 'Chọn PC đang Online để thực thi',
  onlineAgents,
  allProfiles = [],
  refreshing = false,
  onRefresh,
  selectedProfileId,
  localAgentAvailable = false,
  onSelectLocal,
  onSelectRemote,
  onClose,
}: OnlinePcPickerModalProps) {
  const onlineIds = new Set(onlineAgents.map((a) => a.profileId))
  const offlineProfiles = allProfiles.filter((p) => !onlineIds.has(p.id))

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        size="md"
        hideCloseButton
        className="bg-canvas-card dark:bg-dark-elevated"
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <Wifi size={16} className="text-emerald-500" />
            <DialogTitle className="font-sans text-sm font-semibold text-ink dark:text-gray-100">{title}</DialogTitle>
          </div>
          <div className="flex items-center gap-1">
            {onRefresh && (
              <button
                type="button"
                disabled={refreshing}
                onClick={onRefresh}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas-soft hover:text-primary disabled:opacity-50 dark:hover:bg-dark"
                title="Làm mới danh sách PC Online"
                aria-label="Làm mới danh sách PC Online"
              >
                <RefreshCw size={14} className={cn(refreshing && 'animate-spin')} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-canvas-soft hover:text-ink dark:hover:bg-dark"
              aria-label="Đóng"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4">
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

          <div className="space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              PC đang Online ({onlineAgents.length})
            </p>
            {onlineAgents.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline px-4 py-6 text-center dark:border-gray-700">
                <WifiOff size={22} className="text-ink-muted" />
                <p className="text-sm font-semibold text-ink dark:text-gray-100">
                  Chưa có PC nào đang Online
                </p>
                <p className="text-xs leading-relaxed text-ink-muted">
                  Chỉ cần bật PC đã cài Agent (chạy ẩn cùng Windows) là máy sẽ tự hiện <strong>Online</strong> ở đây.
                </p>
              </div>
            ) : (
              onlineAgents.map((agent) => {
                const active = selectedProfileId === agent.profileId
                const displayName =
                  allProfiles.find((p) => p.id === agent.profileId)?.name || agent.machineName
                return (
                  <button
                    key={agent.profileId}
                    type="button"
                    onClick={() => {
                      onSelectRemote(agent)
                      onClose()
                    }}
                    className={cn(
                      'flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition active:scale-[0.99]',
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
                          {displayName}
                        </p>
                        <p className="truncate font-mono text-[11px] text-ink-muted">
                          {[agent.hostname, agent.platform, agent.defaultShell].filter(Boolean).join(' · ') ||
                            `v${agent.agentVersion || '2.0.0'}`}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                        Online
                      </span>
                      {agent.activeRuns && agent.activeRuns > 0 ? (
                        <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 dark:text-amber-200">
                          {agent.activeRuns} đang chạy
                        </span>
                      ) : agent.agentVersion ? (
                        <span className="font-mono text-[9px] text-ink-muted">v{agent.agentVersion}</span>
                      ) : null}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          {offlineProfiles.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                PC đã lưu — Offline ({offlineProfiles.length})
              </p>
              {offlineProfiles.map((prof) => (
                <div
                  key={prof.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-hairline/70 bg-canvas-soft/60 px-3 py-2.5 opacity-75 dark:border-gray-800 dark:bg-dark/60"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gray-500/10 text-ink-muted">
                      <Monitor size={15} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-ink-body dark:text-gray-300">
                        {prof.name}
                      </p>
                      <p className="truncate font-mono text-[10px] text-ink-muted">
                        {[prof.hostname, prof.platform].filter(Boolean).join(' · ') ||
                          (prof.hasMachineToken ? 'Đã ghép Cloud' : 'Chưa ghép Cloud')}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-right text-[10px] text-ink-muted">
                    Offline · {formatRelativeSeen(prof.lastSeenAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
