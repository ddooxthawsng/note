import { useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Loader2,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import CustomSelect, { type SelectOption } from '@/shared/components/CustomSelect'
import { Popover, PopoverContent, PopoverTrigger, Switch } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { CloudK8sConfigMeta, OnlinePcAgent } from '@/tools/build/buildApiClient'
import {
  DEFAULT_PINNED_POD_WORKLOADS,
  doesPodMatchPin,
  extractPodPinKey,
  findPinRank,
  formatPodAge,
  formatRelativeTimeVi,
  isUnhealthyPod,
  matchPodsForPin,
  type RecentK8sLogTarget,
} from '../k8sPickerHistory'
import type { K8sPodSummary } from '../types'

interface K8sPodPickerBarProps {
  hasBuildToolPerm: boolean
  configOptions: Array<{ label: string; value: string }>
  selectedConfigId: string
  onSelectConfigId: (id: string) => void
  envOptions: CloudK8sConfigMeta[]
  selectedEnvId: string
  onSelectEnvId: (envId: string) => void
  envCountsByConfig?: Record<string, number>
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
  resolvedNamespace?: string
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
  recentTargets: RecentK8sLogTarget[]
  recentConfigIds: string[]
  recentNamespaces: string[]
  activeRecentTargetId: string | null
  onSelectRecentTarget: (target: RecentK8sLogTarget) => void
  onRemoveRecentTarget: (id: string) => void
  onClearRecentTargets: () => void
  pinnedWorkloads: string[]
  showOnlyPinnedPods: boolean
  onTogglePinWorkload: (workload: string) => void
  onAddPinWorkload: (workload: string) => void
  onResetPinnedWorkloads: () => void
  onToggleShowOnlyPinnedPods: (onlyPinned: boolean) => void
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

function podStatusDotClass(matchedPods: K8sPodSummary[]): string {
  if (matchedPods.length === 0) return 'bg-gray-400/60'
  const hasCritical = matchedPods.some((p) => {
    const r = (p.statusReason || '').toLowerCase()
    return r.includes('oom') || r.includes('crash') || r.includes('error') || r.includes('pull')
  })
  if (hasCritical) return 'bg-red-500'
  if (matchedPods.some((p) => isUnhealthyPod(p))) return 'bg-amber-500'
  return 'bg-emerald-500'
}

export default function K8sPodPickerBar({
  hasBuildToolPerm,
  configOptions,
  selectedConfigId,
  onSelectConfigId,
  envOptions,
  selectedEnvId,
  onSelectEnvId,
  envCountsByConfig,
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
  resolvedNamespace,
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
  recentTargets,
  recentConfigIds,
  recentNamespaces,
  activeRecentTargetId,
  onSelectRecentTarget,
  onRemoveRecentTarget,
  onClearRecentTargets,
  pinnedWorkloads,
  showOnlyPinnedPods,
  onTogglePinWorkload,
  onAddPinWorkload,
  onResetPinnedWorkloads,
  onToggleShowOnlyPinnedPods,
}: K8sPodPickerBarProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [pinManagerOpen, setPinManagerOpen] = useState(false)
  const [pinManualInput, setPinManualInput] = useState('')
  const [pinSearchQuery, setPinSearchQuery] = useState('')

  const activePod = useMemo(
    () => pods.find((p) => p.name === selectedPodName) ?? null,
    [pods, selectedPodName],
  )

  const containerList = useMemo(
    () =>
      activePod
        ? [
            ...activePod.initContainers.map((c) => ({ ...c, isInit: true })),
            ...activePod.containers.map((c) => ({ ...c, isInit: false })),
          ]
        : [],
    [activePod],
  )

  const groupedConfigOptions: SelectOption[] = useMemo(() => {
    if (configOptions.length === 0) {
      return [{ label: 'Chưa có cấu hình K8s', value: '', disabled: true }]
    }
    const recentSet = new Set(recentConfigIds)
    const recentItems: SelectOption[] = []
    const otherItems: SelectOption[] = []
    for (const cfg of configOptions) {
      const envCount = envCountsByConfig?.[cfg.value]
      const item: SelectOption = {
        value: cfg.value,
        label: cfg.label,
        meta: typeof envCount === 'number' ? `${envCount} env` : undefined,
        keywords: cfg.value,
        group: recentSet.has(cfg.value) ? 'Gần đây' : 'Tất cả cấu hình',
      }
      if (recentSet.has(cfg.value)) recentItems.push(item)
      else otherItems.push(item)
    }
    recentItems.sort((a, b) => recentConfigIds.indexOf(a.value) - recentConfigIds.indexOf(b.value))
    return [...recentItems, ...otherItems]
  }, [configOptions, envCountsByConfig, recentConfigIds])

  const groupedNamespaceOptions: SelectOption[] = useMemo(() => {
    const allLabel = resolvedNamespace
      ? `Mặc định (${resolvedNamespace})`
      : 'Tất cả Namespace'
    const allOption: SelectOption = {
      value: '',
      label: allLabel,
      keywords: resolvedNamespace ? `default mac dinh all ${resolvedNamespace}` : 'all tat ca default',
    }
    const uniqueNs = Array.from(new Set(namespaces))
    const recentSet = new Set(recentNamespaces)
    const recentItems: SelectOption[] = []
    const otherItems: SelectOption[] = []
    for (const ns of uniqueNs) {
      const item: SelectOption = {
        value: ns,
        label: ns,
        group: recentSet.has(ns) ? 'Gần đây' : 'Tất cả Namespace',
      }
      if (recentSet.has(ns)) recentItems.push(item)
      else otherItems.push(item)
    }
    recentItems.sort((a, b) => recentNamespaces.indexOf(a.value) - recentNamespaces.indexOf(b.value))
    return [allOption, ...recentItems, ...otherItems]
  }, [namespaces, recentNamespaces, resolvedNamespace])

  const podByName = useMemo(() => {
    const map = new Map<string, K8sPodSummary>()
    for (const p of pods) map.set(p.name, p)
    return map
  }, [pods])

  const pinnedPods = useMemo(() => {
    if (pinnedWorkloads.length === 0 || pods.length === 0) return []
    return pods
      .map((pod) => ({ pod, rank: findPinRank(pod, pinnedWorkloads) }))
      .filter((x) => x.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.pod.name.localeCompare(b.pod.name))
      .map((x) => x.pod)
  }, [pinnedWorkloads, pods])

  const effectiveOnlyPinned = showOnlyPinnedPods && pinnedPods.length > 0

  const visiblePods = useMemo(() => {
    if (!effectiveOnlyPinned) return pods
    if (activePod && findPinRank(activePod, pinnedWorkloads) < 0) {
      return [...pinnedPods, activePod]
    }
    return pinnedPods
  }, [activePod, effectiveOnlyPinned, pinnedPods, pinnedWorkloads, pods])

  const { unhealthyPodNames, unhealthyCount } = useMemo(() => {
    const set = new Set<string>()
    for (const p of visiblePods) {
      if (isUnhealthyPod(p)) set.add(p.name)
    }
    return { unhealthyPodNames: set, unhealthyCount: set.size }
  }, [visiblePods])

  const groupedPodOptions: SelectOption[] = useMemo(() => {
    if (pods.length === 0) {
      return [{ label: loadingPods ? 'Đang tải pods...' : 'Chưa có pod nào', value: '', disabled: true }]
    }
    const buildPodOption = (p: K8sPodSummary, group: string): SelectOption => {
      const termReasons = [...p.initContainers, ...p.containers]
        .map((c) => c.lastTerminationReason)
        .filter(Boolean)
      return {
        value: p.name,
        label: p.name,
        description: `${p.ownerWorkload || 'Standalone Pod'} · ns: ${p.namespace} · ${formatPodAge(p.ageSec)}`,
        badge: p.statusReason,
        badgeClassName: podBadgeClasses(p.statusReason),
        meta: `${p.readyCount}/${p.totalContainers} · R:${p.restarts}`,
        keywords: [p.ownerWorkload, p.namespace, p.statusReason, p.nodeName, p.podIP, ...termReasons]
          .filter(Boolean)
          .join(' '),
        group,
      }
    }

    if (effectiveOnlyPinned) {
      const options = pinnedPods.map((p) => buildPodOption(p, 'Đã ghim'))
      if (activePod && findPinRank(activePod, pinnedWorkloads) < 0) {
        options.push(buildPodOption(activePod, 'Đang chọn (chưa ghim)'))
      }
      return options
    }

    const activeTargets = recentTargets.filter(
      (t) => t.configId === selectedConfigId && t.envId === selectedEnvId,
    )
    const recentPodRank = (p: K8sPodSummary): number => {
      const wl = (p.ownerWorkload || '').toLowerCase()
      return activeTargets.findIndex(
        (t) =>
          (t.podName && t.podName === p.name) ||
          (t.workload && wl && wl === t.workload.toLowerCase()),
      )
    }

    const pinnedItems: Array<{ rank: number; opt: SelectOption }> = []
    const recentItems: Array<{ rank: number; opt: SelectOption }> = []
    const otherItems: SelectOption[] = []
    for (const p of pods) {
      const pRank = findPinRank(p, pinnedWorkloads)
      if (pRank >= 0) {
        pinnedItems.push({ rank: pRank, opt: buildPodOption(p, 'Đã ghim') })
        continue
      }
      const rRank = recentPodRank(p)
      if (rRank >= 0) {
        recentItems.push({ rank: rRank, opt: buildPodOption(p, 'Gần đây') })
      } else {
        otherItems.push(buildPodOption(p, 'Danh sách Pod'))
      }
    }
    pinnedItems.sort((a, b) => a.rank - b.rank || a.opt.label.localeCompare(b.opt.label))
    recentItems.sort((a, b) => a.rank - b.rank)
    return [
      ...pinnedItems.map((x) => x.opt),
      ...recentItems.map((x) => x.opt),
      ...otherItems,
    ]
  }, [activePod, effectiveOnlyPinned, loadingPods, pinnedPods, pinnedWorkloads, pods, recentTargets, selectedConfigId, selectedEnvId])

  const pinnedChipItems = useMemo(() => {
    const items = pinnedWorkloads.map((pinKey) => {
      const matches = matchPodsForPin(pods, pinKey)
      const isActive = matches.some((p) => p.name === selectedPodName)
      return { pinKey, matches, isActive }
    })
    const matched = items.filter((item) => item.matches.length > 0)
    const missing = items.filter((item) => item.matches.length === 0)
    return {
      ordered: [...matched, ...missing],
      matchedCount: matched.length,
    }
  }, [pinnedWorkloads, pods, selectedPodName])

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

  const activePodPinKey = activePod ? extractPodPinKey(activePod) : ''
  const isActivePodPinned = activePod ? findPinRank(activePod, pinnedWorkloads) >= 0 : false

  const containerOptions: SelectOption[] = useMemo(
    () =>
      containerList.map((c) => ({
        value: c.name,
        label: c.name,
        badge: c.isInit ? 'init' : c.state,
        badgeClassName: c.isInit
          ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
          : c.state === 'running'
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
            : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
        description: c.lastTerminationReason
          ? `Lần dừng trước: ${c.lastTerminationReason}${c.lastExitCode !== null ? ` (exit ${c.lastExitCode})` : ''}`
          : c.reason || c.image || undefined,
        meta: c.restartCount > 0 ? `R:${c.restartCount}` : undefined,
        keywords: `${c.image} ${c.reason} ${c.lastTerminationReason} ${c.isInit ? 'init' : 'app'}`,
      })),
    [containerList],
  )

  const podQuickFilters = useMemo(() => {
    if (unhealthyCount <= 0) return undefined
    return [
      {
        id: 'unhealthy',
        label: 'Đang lỗi / Restart',
        count: unhealthyCount,
        predicate: (opt: SelectOption) => unhealthyPodNames.has(opt.value),
      },
    ]
  }, [unhealthyCount, unhealthyPodNames])

  const activeRelayAgent = useMemo(
    () => onlineAgents.find((a) => a.profileId === selectedRelayProfileId) ?? null,
    [onlineAgents, selectedRelayProfileId],
  )

  const effectiveNsDisplay = activePod?.namespace || selectedNamespace || resolvedNamespace || ''
  const useEnvPills = envOptions.length > 0 && envOptions.length <= 4

  if (!hasBuildToolPerm) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
        Chế độ <strong>Live K8s Pod</strong> yêu cầu quyền <strong>Build Tool</strong>. Liên hệ Admin để được cấp quyền, hoặc sử dụng tab <strong>Dán / Thả file Log</strong>.
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Band 1: Connection Status & Header */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {transportMode === 'local' ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <Wifi size={12} /> Local Agent {localAgentVersion ? `v${localAgentVersion}` : ''}
            </span>
          ) : transportMode === 'cloud-relay' ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-medium text-sky-700 dark:text-sky-300">
              <Wifi size={12} /> Cloud Relay{activeRelayAgent ? `: ${activeRelayAgent.machineName}` : ''}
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

          {onlineAgents.length > 0 && (
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Agent:
              </span>
              <CustomSelect
                size="sm"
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

        {/* Collapsed breadcrumb summary + quick tail */}
        {collapsed && (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 px-1 text-xs">
            {selectedEnvId && (
              <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-primary">
                {selectedEnvId}
              </span>
            )}
            {effectiveNsDisplay && (
              <span className="truncate font-mono text-[11px] text-ink-muted">
                {effectiveNsDisplay} /
              </span>
            )}
            <span className="truncate font-mono text-[11px] font-semibold text-ink dark:text-gray-100">
              {activePod?.name || 'Chưa chọn pod'}
              {selectedContainer ? ` (${selectedContainer})` : ''}
            </span>
            {activePod && (
              <span
                className={cn(
                  'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                  podBadgeClasses(activePod.statusReason),
                )}
              >
                {activePod.statusReason}
              </span>
            )}
            {streaming ? (
              <button
                type="button"
                onClick={onStopTail}
                className="ml-auto inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-red-700"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                <Square size={10} /> Dừng Tail
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartTail}
                disabled={!activePod || transportMode === 'none'}
                className="ml-auto inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
              >
                <Play size={10} /> Live Tail
              </button>
            )}
          </div>
        )}

        <div className={cn('flex items-center gap-1.5', !collapsed && 'ml-auto')}>
          <button
            type="button"
            onClick={onRefreshPods}
            disabled={loadingPods || !selectedEnvId || transportMode === 'none'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            {loadingPods ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            <span>Tải lại Pods</span>
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1.5 text-xs font-medium text-ink-muted transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300"
            title={collapsed ? 'Mở rộng bộ chọn K8s' : 'Thu gọn bộ chọn K8s'}
          >
            {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            <span className="hidden sm:inline">{collapsed ? 'Mở rộng' : 'Thu gọn'}</span>
          </button>
        </div>
      </div>

      {/* Band 2: Recent Targets Strip */}
      {!collapsed && recentTargets.length > 0 && (
        <div className="flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-canvas/55 px-2.5 py-1.5 dark:border-gray-800/80 dark:bg-dark/45">
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Clock size={11} /> Gần đây:
          </span>
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
            {recentTargets.map((t) => {
              const isActive = t.id === activeRecentTargetId
              const shortLabel = (t.workload ? t.workload.split('/').pop() : '') || t.podName
              const tooltipParts = [
                t.configLabel,
                t.envId.toUpperCase(),
                t.namespace || 'default',
                t.podName || t.workload,
                t.container ? `(${t.container})` : '',
                formatRelativeTimeVi(t.usedAt),
              ].filter(Boolean)
              return (
                <div
                  key={t.id}
                  title={tooltipParts.join(' · ')}
                  className={cn(
                    'group inline-flex shrink-0 items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-[11px] transition',
                    isActive
                      ? 'border-primary/60 bg-primary/15 text-primary dark:text-primary'
                      : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectRecentTarget(t)}
                    className="inline-flex max-w-[230px] items-center gap-1.5 truncate text-left"
                  >
                    <span
                      className={cn(
                        'rounded px-1 py-0 font-mono text-[9.5px] font-bold uppercase leading-4',
                        isActive
                          ? 'bg-primary text-white'
                          : 'bg-canvas-strong text-ink-strong dark:bg-dark dark:text-gray-200',
                      )}
                    >
                      {t.envId}
                    </span>
                    <span className="truncate font-medium">{shortLabel}</span>
                    {t.namespace && (
                      <span className="hidden truncate text-[10px] text-ink-muted sm:inline">
                        · {t.namespace}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onRemoveRecentTarget(t.id)
                    }}
                    aria-label={`Xóa ${shortLabel} khỏi gần đây`}
                    className="rounded-full p-0.5 text-ink-muted opacity-60 transition hover:bg-black/10 hover:text-ink hover:opacity-100 dark:hover:bg-white/10"
                  >
                    <X size={10} />
                  </button>
                </div>
              )
            })}
          </div>
          {recentTargets.length >= 2 && (
            <button
              type="button"
              onClick={onClearRecentTargets}
              className="shrink-0 text-[10.5px] font-medium text-ink-muted transition hover:text-red-500"
            >
              Xóa tất cả
            </button>
          )}
        </div>
      )}

      {/* Band 2b: Pinned Pods Quick-Switch Strip */}
      {!collapsed && (
        <div className="flex items-center gap-1.5 rounded-lg border border-hairline/60 bg-canvas/55 px-2.5 py-1.5 dark:border-gray-800/80 dark:bg-dark/45">
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <Pin size={11} className="text-primary" /> Đã ghim
            <span className="rounded bg-canvas-strong px-1 py-0 font-mono text-[9.5px] font-semibold text-ink-muted dark:bg-dark-elevated">
              {pods.length > 0
                ? `${pinnedChipItems.matchedCount}/${pinnedWorkloads.length}`
                : pinnedWorkloads.length}
            </span>
          </span>

          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
            {pinnedWorkloads.length === 0 ? (
              <span className="text-[11px] text-ink-muted">
                Chưa ghim pod nào — bấm <strong>+ Ghim</strong> để thêm nhanh.
              </span>
            ) : pods.length > 0 && pinnedChipItems.matchedCount === 0 ? (
              <span className="text-[11px] text-ink-muted">
                Không khớp ns này ({pinnedWorkloads.length} ghim)
              </span>
            ) : (
              pinnedChipItems.ordered.map(({ pinKey, matches, isActive }) => {
                const hasMatches = matches.length > 0
                const statusTooltip = hasMatches
                  ? `${pinKey} (${matches.length} pod: ${matches.map((p) => `${p.name} [${p.statusReason}]`).join(', ')})`
                  : `${pinKey} (chưa có pod trong namespace này)`
                return (
                  <div
                    key={pinKey}
                    title={statusTooltip}
                    className={cn(
                      'group inline-flex shrink-0 items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-[11px] transition',
                      isActive
                        ? 'border-primary/60 bg-primary/15 text-primary'
                        : hasMatches
                          ? 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200'
                          : 'border-dashed border-hairline/70 bg-canvas/40 text-ink-muted opacity-55 dark:border-gray-700/70 dark:bg-dark/40',
                    )}
                  >
                    <button
                      type="button"
                      disabled={!hasMatches}
                      onClick={() => {
                        if (!hasMatches) return
                        const curIdx = matches.findIndex((p) => p.name === selectedPodName)
                        const nextPod = curIdx >= 0 ? matches[(curIdx + 1) % matches.length] : matches[0]
                        onSelectPodName(nextPod.name)
                      }}
                      className="inline-flex items-center gap-1.5 disabled:cursor-default"
                    >
                      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', podStatusDotClass(matches))} />
                      <span className="font-mono font-medium">{pinKey}</span>
                      {matches.length > 1 && (
                        <span className="rounded bg-canvas-strong px-1 font-mono text-[9.5px] leading-4 text-ink-muted dark:bg-dark">
                          ×{matches.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onTogglePinWorkload(pinKey)
                      }}
                      aria-label={`Bỏ ghim ${pinKey}`}
                      title={`Bỏ ghim ${pinKey}`}
                      className="rounded-full p-0.5 text-ink-muted opacity-60 transition hover:bg-black/10 hover:text-ink hover:opacity-100 dark:hover:bg-white/10"
                    >
                      <X size={10} />
                    </button>
                  </div>
                )
              })
            )}
          </div>

          <Popover open={pinManagerOpen} onOpenChange={setPinManagerOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10.5px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
              >
                <Plus size={11} />
                <span>{pinnedWorkloads.length > 0 ? 'Quản lý' : 'Ghim'}</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="w-80 p-3 shadow-2xl">
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink dark:text-gray-100">
                    Quản lý Pod ghim ({pinnedWorkloads.length})
                  </span>
                  <button
                    type="button"
                    onClick={onResetPinnedWorkloads}
                    className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas px-2 py-0.5 text-[10.5px] font-medium text-ink-muted transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark"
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
                    className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  <button
                    type="submit"
                    disabled={!pinManualInput.trim()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
                  >
                    <Pin size={11} /> Ghim
                  </button>
                </form>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-hairline/70 bg-canvas/70 px-2.5 py-1.5 dark:border-gray-800 dark:bg-dark/60">
                  <span className="text-[11px] font-medium text-ink-body dark:text-gray-200">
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
                      className="w-full rounded-lg border border-hairline/80 bg-canvas py-1 pl-7 pr-6 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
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
                      className="flex items-center justify-between gap-2 rounded-lg border border-hairline/50 bg-canvas/60 px-2 py-1 text-xs dark:border-gray-800 dark:bg-dark/50"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', podStatusDotClass(wlPods))} />
                        <span className="truncate font-mono text-[11px] font-medium text-ink dark:text-gray-200">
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
                            ? 'border-primary/40 bg-primary/15 text-primary hover:bg-red-500/15 hover:border-red-500/40 hover:text-red-500'
                            : 'border-hairline bg-canvas text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated',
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
                          className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-hairline/60 bg-canvas/30 px-2 py-1 text-xs opacity-75 dark:border-gray-800 dark:bg-dark/30"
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
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-muted transition hover:border-red-500/40 hover:text-red-500 dark:border-gray-700 dark:bg-dark-elevated"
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
        </div>
      )}

      {/* Band 3: Labeled Target Selection Grid */}
      {!collapsed && (
        <div
          className={cn(
            'grid grid-cols-1 gap-2 sm:grid-cols-2',
            containerList.length > 1
              ? 'xl:grid-cols-[minmax(180px,1fr)_auto_minmax(150px,0.9fr)_minmax(240px,1.8fr)_minmax(150px,0.9fr)]'
              : 'xl:grid-cols-[minmax(180px,1fr)_auto_minmax(150px,0.9fr)_minmax(260px,2fr)]',
          )}
        >
          {/* 1. Config K8s */}
          <div className="min-w-0">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              1. Cấu hình K8s
            </span>
            <CustomSelect
              size="sm"
              className="w-full"
              value={selectedConfigId}
              onChange={onSelectConfigId}
              options={groupedConfigOptions}
              searchable
              searchPlaceholder="Tìm cấu hình K8s..."
              emptyText="Không thấy cấu hình phù hợp"
              menuMinWidth={240}
            />
          </div>

          {/* 2. Env */}
          <div className="min-w-0">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              2. Môi trường (Env)
            </span>
            {useEnvPills ? (
              <div className="inline-flex min-h-[30px] flex-wrap items-center gap-1 rounded-xl border border-hairline bg-canvas/90 p-0.5 dark:border-gray-800 dark:bg-dark/90">
                {envOptions.map((e) => {
                  const active = e.envId === selectedEnvId
                  return (
                    <button
                      key={e.envId}
                      type="button"
                      onClick={() => onSelectEnvId(e.envId)}
                      title={e.namespace ? `${e.envId.toUpperCase()} (${e.namespace})` : e.envId.toUpperCase()}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition',
                        active
                          ? 'bg-primary text-white shadow-sm'
                          : 'text-ink-body hover:bg-canvas-card hover:text-ink dark:text-gray-300 dark:hover:bg-dark-elevated',
                      )}
                    >
                      <span>{e.envId.toUpperCase()}</span>
                      {e.namespace && (
                        <span
                          className={cn(
                            'max-w-[70px] truncate text-[10px] font-normal',
                            active ? 'text-white/80' : 'text-ink-muted',
                          )}
                        >
                          {e.namespace}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            ) : (
              <CustomSelect
                size="sm"
                className="w-full min-w-[130px]"
                value={selectedEnvId}
                onChange={onSelectEnvId}
                options={
                  envOptions.length > 0
                    ? envOptions.map((e) => ({
                        label: e.envId.toUpperCase(),
                        description: e.namespace ? `ns mặc định: ${e.namespace}` : undefined,
                        value: e.envId,
                        keywords: `${e.envId} ${e.namespace || ''}`,
                      }))
                    : [{ label: 'Chọn Env', value: '', disabled: true }]
                }
                searchable
                searchPlaceholder="Tìm môi trường..."
                menuMinWidth={190}
              />
            )}
          </div>

          {/* 3. Namespace */}
          <div className="min-w-0">
            <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              3. Namespace
            </span>
            <CustomSelect
              size="sm"
              className="w-full"
              value={selectedNamespace}
              onChange={onSelectNamespace}
              options={groupedNamespaceOptions}
              searchable
              searchPlaceholder="Tìm namespace..."
              emptyText="Không thấy namespace"
              menuMinWidth={220}
            />
          </div>

          {/* 4. Pod */}
          <div className="min-w-0">
            <div className="mb-1 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  4. Pod ({effectiveOnlyPinned ? `${pinnedPods.length}/${pods.length}` : pods.length})
                </span>
                {pinnedPods.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onToggleShowOnlyPinnedPods(!showOnlyPinnedPods)}
                    className={cn(
                      'inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0 text-[9.5px] font-semibold transition',
                      showOnlyPinnedPods
                        ? 'border-primary/50 bg-primary/15 text-primary'
                        : 'border-hairline bg-canvas text-ink-muted hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark',
                    )}
                    title={showOnlyPinnedPods ? 'Đang chỉ hiện pod đã ghim — bấm để hiện tất cả' : 'Bấm để chỉ hiện pod đã ghim'}
                  >
                    <Pin size={9} />
                    {showOnlyPinnedPods ? 'Chỉ ghim' : 'Tất cả'}
                  </button>
                )}
              </div>
              {unhealthyCount > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle size={9} /> {unhealthyCount} cần chú ý
                </span>
              )}
            </div>
            <CustomSelect
              size="sm"
              className="w-full"
              value={selectedPodName}
              onChange={onSelectPodName}
              options={groupedPodOptions}
              searchable
              searchPlaceholder="Tìm pod, workload, trạng thái, node..."
              emptyText="Không tìm thấy pod phù hợp"
              menuMinWidth={360}
              menuMaxWidth={560}
              quickFilters={podQuickFilters}
              renderOptionAction={(opt, active) => {
                const pod = podByName.get(opt.value)
                if (!pod) return null
                const pinKey = extractPodPinKey(pod)
                const isPinned = findPinRank(pod, pinnedWorkloads) >= 0
                return (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onTogglePinWorkload(pinKey)
                    }}
                    title={isPinned ? `Bỏ ghim ${pinKey}` : `Ghim ${pinKey}`}
                    aria-label={isPinned ? `Bỏ ghim ${pinKey}` : `Ghim ${pinKey}`}
                    className={cn(
                      'rounded-md p-1.5 transition',
                      active
                        ? 'text-white/80 hover:bg-white/20 hover:text-white'
                        : isPinned
                          ? 'text-primary hover:bg-primary/15'
                          : 'text-ink-muted hover:bg-canvas hover:text-primary dark:hover:bg-dark-elevated',
                    )}
                  >
                    {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
                  </button>
                )
              }}
            />
          </div>

          {/* 5. Container (only when >1 container) */}
          {containerList.length > 1 && (
            <div className="min-w-0">
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                5. Container ({containerList.length})
              </span>
              <CustomSelect
                size="sm"
                className="w-full"
                value={selectedContainer}
                onChange={onSelectContainer}
                options={containerOptions}
                searchable
                searchPlaceholder="Tìm container..."
                menuMinWidth={240}
              />
            </div>
          )}
        </div>
      )}

      {/* Band 4: Active Target Summary + Log Options & Primary Actions */}
      {!collapsed && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-hairline/60 pt-2.5 dark:border-gray-800/80">
          {/* Active pod health & details */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
            {activePod ? (
              <>
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold',
                    podBadgeClasses(activePod.statusReason),
                  )}
                >
                  {activePod.statusReason}
                </span>
                {activePod.ownerWorkload && (
                  <span className="font-medium text-ink-body dark:text-gray-200">
                    {activePod.ownerWorkload}
                  </span>
                )}
                {activePodPinKey && (
                  <button
                    type="button"
                    onClick={() => onTogglePinWorkload(activePodPinKey)}
                    title={isActivePodPinned ? `Bỏ ghim ${activePodPinKey}` : `Ghim ${activePodPinKey}`}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition',
                      isActivePodPinned
                        ? 'border-primary/50 bg-primary/15 text-primary hover:bg-primary/25'
                        : 'border-hairline bg-canvas text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark',
                    )}
                  >
                    <Pin size={10} />
                    {isActivePodPinned ? 'Đã ghim' : 'Ghim'}
                  </button>
                )}
                {containerList.length === 1 && selectedContainer && (
                  <span className="rounded-md border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-300">
                    {selectedContainer}
                  </span>
                )}
                <span>
                  Ready {activePod.readyCount}/{activePod.totalContainers}
                </span>
                <span>· Restarts: {activePod.restarts}</span>
                <span>· Age: {formatPodAge(activePod.ageSec)}</span>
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
              </>
            ) : transportMode === 'none' ? (
              <span>
                Chưa kết nối Local Agent hoặc Cloud Relay — nhấn <strong>Kết nối Agent</strong> để tải danh sách Pod.
              </span>
            ) : (
              <span>
                Chọn cấu hình, môi trường và bấm <strong>Tải lại Pods</strong> để chọn pod xem log.
              </span>
            )}
          </div>

          {/* Log options & action buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Số dòng
              </span>
              <CustomSelect
                size="sm"
                className="min-w-[88px]"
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

            <div className="inline-flex items-center gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Từ
              </span>
              <CustomSelect
                size="sm"
                className="min-w-[80px]"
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

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2 py-1.5 text-xs text-ink-body transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-300">
              <input
                type="checkbox"
                checked={previous}
                onChange={(e) => onTogglePrevious(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              <span>Trước crash (--previous)</span>
            </label>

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
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                <Square size={11} /> Dừng Tail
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
      )}

      {podsError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-700 dark:text-red-300">
          {podsError}
        </div>
      )}
    </div>
  )
}
