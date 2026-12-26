import {
  Activity,
  AlertTriangle,
  Download,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Wifi,
  WifiOff,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import type { CloudK8sConfigMeta, OnlinePcAgent } from '@/tools/build/buildApiClient'
import type { K8sPodSummary } from '../types'

interface K8sPodPickerBarProps {
  hasBuildToolPerm: boolean
  configOptions: Array<{ label: string; value: string }>
  selectedConfigId: string
  onSelectConfigId: (id: string) => void
  envOptions: CloudK8sConfigMeta[]
  selectedEnvId: string
  onSelectEnvId: (envId: string) => void
  transportMode: 'local' | 'cloud-relay' | 'none'
  localAgentConnected: boolean
  localAgentVersion?: string
  onlineAgents: OnlinePcAgent[]
  selectedRelayProfileId: string
  onSelectRelayProfileId: (profileId: string) => void
  onConnectLocalAgent: () => void
  onUpgradeAgent: () => void
  needsAgentUpgrade: boolean
  namespaces: string[]
  selectedNamespace: string
  onSelectNamespace: (ns: string) => void
  pods: K8sPodSummary[]
  selectedPodName: string
  onSelectPodName: (name: string) => void
  selectedContainer: string
  onSelectContainer: (name: string) => void
  tailLines: number
  onChangeTailLines: (n: number) => void
  sinceSeconds: number
  onChangeSinceSeconds: (s: number) => void
  previous: boolean
  onTogglePrevious: (v: boolean) => void
  loadingPods: boolean
  loadingEvents: boolean
  streaming: boolean
  podsError?: string | null
  onRefreshPods: () => void
  onFetchSnapshot: () => void
  onStartTail: () => void
  onStopTail: () => void
  onLoadEvents: () => void
}

function podBadgeClasses(reason: string): string {
  const r = reason.toLowerCase()
  if (r === 'running' || r === 'completed') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  }
  if (r.includes('oom') || r.includes('crash') || r.includes('error') || r.includes('pull')) {
    return 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30'
  }
  return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
}

export default function K8sPodPickerBar({
  hasBuildToolPerm,
  configOptions,
  selectedConfigId,
  onSelectConfigId,
  envOptions,
  selectedEnvId,
  onSelectEnvId,
  transportMode,
  localAgentConnected,
  localAgentVersion,
  onlineAgents,
  selectedRelayProfileId,
  onSelectRelayProfileId,
  onConnectLocalAgent,
  onUpgradeAgent,
  needsAgentUpgrade,
  namespaces,
  selectedNamespace,
  onSelectNamespace,
  pods,
  selectedPodName,
  onSelectPodName,
  selectedContainer,
  onSelectContainer,
  tailLines,
  onChangeTailLines,
  sinceSeconds,
  onChangeSinceSeconds,
  previous,
  onTogglePrevious,
  loadingPods,
  loadingEvents,
  streaming,
  podsError,
  onRefreshPods,
  onFetchSnapshot,
  onStartTail,
  onStopTail,
  onLoadEvents,
}: K8sPodPickerBarProps) {
  if (!hasBuildToolPerm) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
        Chế độ <strong>Live K8s Pod</strong> yêu cầu quyền <strong>Build Tool</strong>. Liên hệ Admin để được cấp quyền, hoặc sử dụng tab <strong>Dán / Thả file Log</strong>.
      </div>
    )
  }

  const activePod = pods.find((p) => p.name === selectedPodName) ?? null
  const containerList = activePod ? [...activePod.initContainers, ...activePod.containers] : []

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Row 1: Config, Env, Agent Connection */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[170px] flex-1 sm:flex-none">
          <CustomSelect
            value={selectedConfigId}
            onChange={onSelectConfigId}
            options={
              configOptions.length > 0
                ? configOptions
                : [{ label: 'Chưa có cấu hình K8s', value: '' }]
            }
          />
        </div>

        <div className="min-w-[110px]">
          <CustomSelect
            value={selectedEnvId}
            onChange={onSelectEnvId}
            options={
              envOptions.length > 0
                ? envOptions.map((e) => ({
                    label: `${e.envId.toUpperCase()}${e.namespace ? ` (${e.namespace})` : ''}`,
                    value: e.envId,
                  }))
                : [{ label: 'Chọn Env', value: '' }]
            }
          />
        </div>

        {onlineAgents.length > 0 && (
          <div className="min-w-[155px]">
            <CustomSelect
              value={transportMode === 'local' ? '__local__' : selectedRelayProfileId}
              onChange={(val) => {
                if (val === '__local__') onConnectLocalAgent()
                else onSelectRelayProfileId(val)
              }}
              options={[
                ...(localAgentConnected
                  ? [{ label: `Local Agent (${localAgentVersion || 'ok'})`, value: '__local__' }]
                  : []),
                ...onlineAgents.map((a) => ({
                  label: `Relay: ${a.machineName}`,
                  value: a.profileId,
                })),
              ]}
            />
          </div>
        )}

        <div className="flex items-center gap-1.5">
          {transportMode === 'local' ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <Wifi size={12} /> Local {localAgentVersion ? `v${localAgentVersion}` : ''}
            </span>
          ) : transportMode === 'cloud-relay' ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300">
              <Wifi size={12} /> Cloud Relay
            </span>
          ) : (
            <button
              type="button"
              onClick={onConnectLocalAgent}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
            >
              <WifiOff size={12} /> Kết nối Agent
            </button>
          )}

          {needsAgentUpgrade && (
            <button
              type="button"
              onClick={onUpgradeAgent}
              className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary transition hover:bg-primary/25"
            >
              <Download size={12} /> Cập nhật Agent v2.1
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onRefreshPods}
          disabled={loadingPods || !selectedEnvId || transportMode === 'none'}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
        >
          {loadingPods ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          Tải Pods
        </button>
      </div>

      {/* Row 2: Namespace, Pod, Container, Options & Stream Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[130px]">
          <CustomSelect
            value={selectedNamespace}
            onChange={onSelectNamespace}
            options={[
              { label: 'Tất cả NS', value: '' },
              ...namespaces.map((ns) => ({ label: ns, value: ns })),
            ]}
          />
        </div>

        <div className="min-w-[230px] flex-1">
          <CustomSelect
            value={selectedPodName}
            onChange={onSelectPodName}
            options={
              pods.length > 0
                ? pods.map((p) => ({
                    label: `${p.name} [${p.statusReason} · ${p.readyCount}/${p.totalContainers} · R:${p.restarts}]`,
                    value: p.name,
                  }))
                : [{ label: loadingPods ? 'Đang tải pods...' : 'Chưa có pod nào', value: '' }]
            }
          />
        </div>

        {containerList.length > 1 && (
          <div className="min-w-[140px]">
            <CustomSelect
              value={selectedContainer}
              onChange={onSelectContainer}
              options={containerList.map((c) => ({
                label: c.name,
                value: c.name,
              }))}
            />
          </div>
        )}

        <div className="min-w-[95px]">
          <CustomSelect
            value={String(tailLines)}
            onChange={(v) => onChangeTailLines(Number(v) || 500)}
            options={[
              { label: '200 dòng', value: '200' },
              { label: '500 dòng', value: '500' },
              { label: '1000 dòng', value: '1000' },
              { label: '2000 dòng', value: '2000' },
              { label: '5000 dòng', value: '5000' },
            ]}
          />
        </div>

        <div className="min-w-[92px]">
          <CustomSelect
            value={String(sinceSeconds)}
            onChange={(v) => onChangeSinceSeconds(Number(v) || 0)}
            options={[
              { label: 'Tất cả', value: '0' },
              { label: '5 phút', value: '300' },
              { label: '15 phút', value: '900' },
              { label: '1 giờ', value: '3600' },
              { label: '6 giờ', value: '21600' },
            ]}
          />
        </div>

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2 py-1.5 text-xs text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-300">
          <input
            type="checkbox"
            checked={previous}
            onChange={(e) => onTogglePrevious(e.target.checked)}
            className="h-3.5 w-3.5 accent-primary"
          />
          <span>Trước crash (--previous)</span>
        </label>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onFetchSnapshot}
            disabled={!activePod || transportMode === 'none'}
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          >
            <Download size={13} /> Snapshot
          </button>

          {streaming ? (
            <button
              type="button"
              onClick={onStopTail}
              className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700"
            >
              <Square size={12} /> Dừng Tail
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartTail}
              disabled={!activePod || transportMode === 'none'}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              <Play size={12} /> Live Tail
            </button>
          )}

          <button
            type="button"
            onClick={onLoadEvents}
            disabled={!activePod || loadingEvents || transportMode === 'none'}
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-amber-500/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          >
            {loadingEvents ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
            Events
          </button>
        </div>
      </div>

      {/* Selected pod health pill + error */}
      {activePod && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold',
              podBadgeClasses(activePod.statusReason),
            )}
          >
            {activePod.statusReason}
          </span>
          {activePod.ownerWorkload && <span>{activePod.ownerWorkload}</span>}
          <span>Restarts: {activePod.restarts}</span>
          {activePod.containers
            .filter((c) => c.lastTerminationReason)
            .map((c) => (
              <span
                key={c.name}
                className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-2 py-0.5 font-medium text-red-600 dark:text-red-300"
              >
                <AlertTriangle size={11} />
                {c.name}: {c.lastTerminationReason}
                {c.lastExitCode !== null ? ` (exit ${c.lastExitCode})` : ''}
              </span>
            ))}
        </div>
      )}

      {podsError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-700 dark:text-red-300">
          {podsError}
        </div>
      )}
    </div>
  )
}
