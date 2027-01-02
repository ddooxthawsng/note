import {
  CheckCircle2, Loader2,
  Monitor, Wifi,
  WifiOff
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type OnlinePcAgent
} from '@/tools/build/buildApiClient'
import {
  type AgentHealthResponse
} from '@/tools/build/localBuildAgentClient'


interface Props {
  pcPickerOpen: boolean
  setPcPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  isMobileMode: boolean
  effectiveProfile: import("src/tools/build/localBuildAgentClient").BuildMachineProfile
  agentHealth: AgentHealthResponse | null
  checkingAgent: boolean
  setSelectedRemoteProfileId: React.Dispatch<React.SetStateAction<string | null>>
  connectLocalAgent: () => Promise<void>
  selectedRemoteProfileId: string | null
  onlineAgents: OnlinePcAgent[]
}

export function PodMachinePicker({
  pcPickerOpen,
  setPcPickerOpen,
  isMobileMode,
  effectiveProfile,
  agentHealth,
  checkingAgent,
  setSelectedRemoteProfileId,
  connectLocalAgent,
  selectedRemoteProfileId,
  onlineAgents,
}: Props) {
  return (
    <Dialog open={pcPickerOpen} onOpenChange={setPcPickerOpen}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Monitor size={16} className="text-accent-text" />
            Chọn máy tính (Agent) thực thi
          </DialogTitle>
          <DialogDescription>
            Dùng Local Agent trên máy hiện tại hoặc điều khiển qua Cloud Relay tới PC đang Online.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5 pt-1">
          {!isMobileMode && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ground p-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink">
                  Máy này ({effectiveProfile.name})
                </p>
                <p className="text-[11px] text-ink-muted">
                  {agentHealth
                    ? `Online · v${agentHealth.version} · ${agentHealth.defaultShell}`
                    : 'Đang Offline'}
                </p>
              </div>
              <button
                type="button"
                disabled={checkingAgent}
                onClick={() => {
                  if (agentHealth) {
                    setSelectedRemoteProfileId(null)
                    setPcPickerOpen(false)
                  } else {
                    void connectLocalAgent().then(() => setPcPickerOpen(false))
                  }
                }}
                className={cn(
                  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white',
                  !selectedRemoteProfileId && agentHealth
                    ? 'bg-emerald-600'
                    : 'bg-accent hover:bg-accent-hover',
                )}
              >
                {checkingAgent ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : agentHealth ? (
                  <Wifi size={12} />
                ) : (
                  <WifiOff size={12} />
                )}
                <span>
                  {!selectedRemoteProfileId && agentHealth
                    ? 'Đang chọn'
                    : agentHealth
                      ? 'Chọn máy này'
                      : 'Kết nối'}
                </span>
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              PC Online qua Cloud Relay ({onlineAgents.length})
            </p>
            {onlineAgents.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-ink-muted">
                Chưa có PC nào bật Build Agent Online trên Cloud.
              </p>
            ) : (
              onlineAgents.map((agent) => {
                const selected = selectedRemoteProfileId === agent.profileId
                return (
                  <button
                    key={agent.profileId}
                    type="button"
                    onClick={() => {
                      setSelectedRemoteProfileId(agent.profileId)
                      setPcPickerOpen(false)
                      toast.success(`Đã chọn PC: ${agent.machineName}`)
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left transition',
                      selected
                        ? 'border-emerald-500/60 bg-emerald-500/10'
                        : 'border-line bg-ground hover:border-accent/50',
                    )}
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        <span className="truncate">{agent.machineName}</span>
                      </p>
                      <p className="text-[10px] text-ink-muted">
                        {agent.hostname || 'PC'} · v{agent.agentVersion || '?'} · {agent.defaultShell || 'shell'}
                      </p>
                    </div>
                    {selected && <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />}
                  </button>
                )
              })
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
