import type { NavigateFunction } from 'react-router-dom'
import {
  ChevronDown, Loader2,
  Monitor, Settings2, Wifi,
  WifiOff
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type OnlinePcAgent
} from '@/tools/build/buildApiClient'


interface Props {
  statusPopoverOpen: boolean
  setStatusPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>
  hasActiveTarget: boolean
  checkingAgent: boolean
  shortMachineLabel: string
  shortTemplateLabel: string
  targetLabel: string
  handleHeaderAgentClick: () => void
  activeRemoteAgent: OnlinePcAgent | null
  onlineAgents: OnlinePcAgent[]
  isMobileMode: boolean
  navigate: NavigateFunction
  templateOptions: { id: string; title: string; }[]
  activeTemplateId: string
  setActiveTemplateId: React.Dispatch<React.SetStateAction<string>>
}

export function PodStatus({
  statusPopoverOpen, setStatusPopoverOpen, hasActiveTarget, checkingAgent,
  shortMachineLabel, shortTemplateLabel, targetLabel, handleHeaderAgentClick,
  activeRemoteAgent, onlineAgents, isMobileMode, navigate, templateOptions,
  activeTemplateId, setActiveTemplateId,
}: Props) {

  return (
    <Popover open={statusPopoverOpen} onOpenChange={setStatusPopoverOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-8 max-w-[300px] items-center gap-1.5 rounded-lg border bg-ground px-2.5 text-[11px] font-medium text-ink-body transition hover:border-accent/50',
            hasActiveTarget
              ? 'border-line'
              : 'border-amber-500/45 text-amber-800 dark:text-amber-200',
          )}
          title="Chọn máy tính (Agent) thực thi & cấu hình K8s"
        >
          {checkingAgent ? (
            <Loader2 size={12} className="shrink-0 animate-spin text-ink-muted" />
          ) : (
            <span
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                hasActiveTarget ? 'bg-emerald-500' : 'bg-amber-500',
              )}
            />
          )}
          <span className="truncate font-semibold">{shortMachineLabel}</span>
          {shortTemplateLabel && (
            <>
              <span className="text-ink-muted/60">·</span>
              <span className="max-w-[140px] truncate text-ink-muted">{shortTemplateLabel}</span>
            </>
          )}
          <ChevronDown size={12} className="shrink-0 text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 p-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Máy thực thi (Agent)
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 text-[10px] font-semibold',
                hasActiveTarget
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-300',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  hasActiveTarget ? 'bg-emerald-500' : 'bg-amber-500',
                )}
              />
              {hasActiveTarget ? 'Online' : 'Offline'}
            </span>
          </div>
          <p className="truncate text-xs text-ink">{targetLabel}</p>
          <button
            type="button"
            disabled={checkingAgent}
            onClick={() => {
              setStatusPopoverOpen(false)
              handleHeaderAgentClick()
            }}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 text-xs font-semibold text-ink transition hover:border-accent/50 hover:text-accent-text disabled:opacity-50"
          >
            {checkingAgent ? (
              <Loader2 size={12} className="animate-spin" />
            ) : activeRemoteAgent ? (
              <Monitor size={12} />
            ) : hasActiveTarget ? (
              <Wifi size={12} />
            ) : (
              <WifiOff size={12} />
            )}
            <span>
              {onlineAgents.length > 0 || isMobileMode || hasActiveTarget
                ? 'Chọn PC / Đổi Agent'
                : 'Kết nối Local Agent'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setStatusPopoverOpen(false)
              navigate('/settings?tab=agent')
            }}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted transition hover:text-accent-text"
          >
            <Settings2 size={11} />
            <span>Cài đặt Local Agent →</span>
          </button>
        </div>

        {templateOptions.length > 0 && (
          <div className="space-y-1.5 border-t border-line pt-2.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Cấu hình K8s
            </span>
            <CustomSelect
              size="sm"
              ariaLabel="Chọn cấu hình K8s"
              value={activeTemplateId}
              onChange={setActiveTemplateId}
              options={templateOptions.map((t) => ({ value: t.id, label: t.title }))}
              className="w-full"
            />
            <button
              type="button"
              onClick={() => {
                setStatusPopoverOpen(false)
                navigate('/tools/build')
              }}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted transition hover:text-accent-text"
            >
              <Settings2 size={11} />
              <span>Cấu hình K8s (Build Tool) →</span>
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
