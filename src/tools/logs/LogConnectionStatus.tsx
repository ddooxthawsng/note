import type { NavigateFunction } from 'react-router-dom'
import {
  ChevronDown,
  Download, Loader2,
  RefreshCw
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { downloadWindowsOneClickInstaller } from '@/tools/build/localBuildAgentClient'
import { useLogK8sStream } from './hooks/useLogK8sStream'

interface Props {
  k8s: ReturnType<typeof useLogK8sStream>
  connPopoverOpen: boolean
  setConnPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>
  navigate: NavigateFunction
}

export function LogConnectionStatus({ k8s, connPopoverOpen, setConnPopoverOpen, navigate }: Props) {


  const useEnvPills = k8s.envOptions.length > 0 && k8s.envOptions.length <= 4
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Popover open={connPopoverOpen} onOpenChange={setConnPopoverOpen} modal={false}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title={`${k8s.connAgentShort} · ${k8s.connConfigShort} · ${k8s.connNsShort}`}
            className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink transition hover:border-accent/40"
          >
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', k8s.connDotClass)} />
            <span className="shrink-0">{k8s.connAgentShort}</span>
            <span className="text-ink-muted/60">·</span>
            <span className="max-w-[140px] truncate">{k8s.connConfigShort}</span>
            <span className="hidden text-ink-muted/60 sm:inline">·</span>
            <span className="hidden max-w-[115px] truncate font-mono text-[11px] text-ink-muted sm:inline">
              {k8s.connNsShort}
            </span>
            <ChevronDown size={12} className="shrink-0 text-ink-muted" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} className="w-80 p-3 shadow-2xl">
          <div className="flex flex-col gap-3 text-xs">
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink">
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', k8s.connDotClass)} />
                  <span className="truncate">
                    {k8s.transportMode === 'local'
                      ? `Local Agent ${k8s.localAgentHealth.version ? `v${k8s.localAgentHealth.version}` : ''}`
                      : k8s.transportMode === 'cloud-relay'
                        ? `Cloud Relay: ${k8s.activeRelayAgent?.machineName || ''}`
                        : 'Chưa kết nối Agent'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void k8s.connectLocal()}
                  className="shrink-0 rounded-md border border-line bg-ground px-2 py-1 text-[10.5px] font-medium text-ink-body transition hover:border-accent/40 hover:text-ink"
                >
                  {k8s.localAgentHealth.connected ? 'Kết nối lại' : 'Kết nối Local'}
                </button>
              </div>

              {k8s.onlineAgents.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-medium text-ink-muted">Chọn Agent</span>
                  <CustomSelect
                    size="sm"
                    className="w-full"
                    value={k8s.transportMode === 'local' ? '__local__' : k8s.selectedRelayProfileId}
                    onChange={(val) => {
                      if (val === '__local__') void k8s.connectLocal()
                      else {
                        k8s.setLocalAgentHealth((p) => ({ ...p, connected: false }))
                        k8s.setSelectedRelayProfileId(val)
                        k8s.resetAutoFetchPods()
                      }
                    }}
                    options={[
                      ...(k8s.localAgentHealth.connected
                        ? [{ label: `Local Agent (${k8s.localAgentHealth.version || 'ok'})`, value: '__local__' }]
                        : []),
                      ...k8s.onlineAgents.map((a) => ({
                        label: `Relay: ${a.machineName}`,
                        value: a.profileId,
                      })),
                    ]}
                  />
                </div>
              )}

              {k8s.needsAgentUpgrade && (
                <button
                  type="button"
                  onClick={() => {
                    void downloadWindowsOneClickInstaller().catch((err) =>
                      toast.error((err as Error).message),
                    )
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-[11px] font-semibold text-accent-text transition hover:bg-accent/20"
                >
                  <Download size={12} /> Cập nhật Agent v2.1+
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate('/settings?tab=agent')}
                className="inline-flex items-center gap-1 self-start text-[11px] font-medium text-ink-muted transition hover:text-accent-text"
              >
                <span>Cài đặt Local Agent →</span>
              </button>
            </div>

            <div className="border-t border-line pt-2.5">
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-medium text-ink-muted">Cấu hình K8s</span>
                  <CustomSelect
                    size="sm"
                    className="w-full"
                    value={k8s.selectedConfigId}
                    onChange={k8s.handleSelectConfigId}
                    options={k8s.groupedConfigOptions}
                    searchable
                    searchPlaceholder="Tìm cấu hình K8s..."
                    emptyText="Không thấy cấu hình phù hợp"
                    menuMinWidth={260}
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-[10.5px] font-medium text-ink-muted">Namespace</span>
                  <CustomSelect
                    size="sm"
                    className="w-full"
                    value={k8s.selectedNamespace}
                    onChange={k8s.handleSelectNamespace}
                    options={k8s.groupedNamespaceOptions}
                    searchable
                    searchPlaceholder="Tìm namespace..."
                    emptyText="Không thấy namespace"
                    menuMinWidth={240}
                  />
                </div>
              </div>
            </div>
          </div>
        </PopoverContent>
      </Popover>

      {useEnvPills ? (
        <div className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-line bg-ground p-0.5">
          {k8s.envOptions.map((e) => {
            const active = e.envId === k8s.selectedEnvId
            return (
              <button
                key={e.envId}
                type="button"
                onClick={() => k8s.handleSelectEnvId(e.envId)}
                title={e.namespace ? `${e.envId.toUpperCase()} (${e.namespace})` : e.envId.toUpperCase()}
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold uppercase transition',
                  active
                    ? 'border-line bg-panel text-ink shadow-sm dark:border-gray-600/80'
                    : 'border-transparent text-ink-muted hover:text-ink',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    active ? 'bg-emerald-500' : 'bg-gray-400/50',
                  )}
                />
                {e.envId}
              </button>
            )
          })}
        </div>
      ) : k8s.envOptions.length > 4 ? (
        <CustomSelect
          size="sm"
          className="min-w-[100px]"
          value={k8s.selectedEnvId}
          onChange={k8s.handleSelectEnvId}
          options={k8s.envOptions.map((e) => ({
            label: e.envId.toUpperCase(),
            description: e.namespace ? `ns mặc định: ${e.namespace}` : undefined,
            value: e.envId,
            keywords: `${e.envId} ${e.namespace || ''}`,
          }))}
          searchable
          searchPlaceholder="Tìm môi trường..."
          menuMinWidth={170}
        />
      ) : null}

      <button
        type="button"
        onClick={() => void k8s.handleRefreshPods()}
        disabled={k8s.loadingPods || !k8s.selectedEnvId || k8s.transportMode === 'none'}
        title="Tải lại danh sách Pods"
        aria-label="Tải lại danh sách Pods"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted transition hover:border-accent/40 hover:text-ink disabled:opacity-50"
      >
        {k8s.loadingPods ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
      </button>
    </div>
  )
}
