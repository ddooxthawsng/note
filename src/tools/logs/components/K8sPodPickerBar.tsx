import { useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  Clock,
  Download,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react'
import CustomSelect, { type SelectOption } from '@/shared/components/CustomSelect'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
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
  selectedConfigId: string
  selectedEnvId: string
  transportMode: 'local' | 'cloud-relay' | 'none'
  onConnectLocalAgent: () => void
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
  onFetchSnapshot: () => void
  onStartTail: () => void
  onStopTail: () => void
  onLoadEvents: () => void
  onTailPod?: (pod: K8sPodSummary) => void
  onSnapshotPod?: (pod: K8sPodSummary) => void
  onLoadEventsForPod?: (pod: K8sPodSummary) => void
  recentTargets: RecentK8sLogTarget[]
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

function formatSinceShort(sinceSeconds: number): string {
  switch (sinceSeconds) {
    case 300:
      return '5p'
    case 900:
      return '15p'
    case 3600:
      return '1g'
    case 21600:
      return '6g'
    default:
      return 'Tất cả'
  }
}

export default function K8sPodPickerBar({
  hasBuildToolPerm,
  selectedConfigId,
  selectedEnvId,
  transportMode,
  onConnectLocalAgent,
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
  onFetchSnapshot,
  onStartTail,
  onStopTail,
  onLoadEvents,
  onTailPod,
  onSnapshotPod,
  onLoadEventsForPod,
  recentTargets,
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
  const [logOptsOpen, setLogOptsOpen] = useState(false)
  const [recentOpen, setRecentOpen] = useState(false)
  const [pinManagerOpen, setPinManagerOpen] = useState(false)
  const [pinManualInput, setPinManualInput] = useState('')
  const [pinSearchQuery, setPinSearchQuery] = useState('')
  const [pinCtxMenu, setPinCtxMenu] = useState<{
    point: { x: number; y: number }
    pinKey: string
    matches: K8sPodSummary[]
  } | null>(null)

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
  }, [
    activePod,
    effectiveOnlyPinned,
    loadingPods,
    pinnedPods,
    pinnedWorkloads,
    pods,
    recentTargets,
    selectedConfigId,
    selectedEnvId,
  ])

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

  const logOptionsSummary = `${tailLines}d · ${formatSinceShort(sinceSeconds)}`

  const resolveMenuTargetPod = (matches: K8sPodSummary[]): K8sPodSummary | null => {
    if (matches.length === 0) return null
    return matches.find((p) => p.name === selectedPodName) ?? matches[0]
  }

  async function handleConfirmClearRecents() {
    setRecentOpen(false)
    const ok = await confirmDialog(
      'Xóa lịch sử gần đây?',
      'Tất cả mục K8s gần đây sẽ bị xóa khỏi danh sách.',
      'Xóa tất cả',
    )
    if (ok) onClearRecentTargets()
  }

  if (!hasBuildToolPerm) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
        Chế độ <strong>Live K8s Pod</strong> yêu cầu quyền <strong>Build Tool</strong>. Liên hệ Admin để được cấp quyền, hoặc sử dụng tab <strong>Dán file</strong>.
      </div>
    )
  }

  const terminationWarnings = activePod
    ? activePod.containers.filter((c) => c.lastTerminationReason)
    : []

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-hairline/80 bg-canvas-card/85 px-2.5 py-2 shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Line 1: Pod selector + Container + Health summary + Log options + Split Live Tail CTA */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex min-w-[210px] flex-1 items-center gap-1 sm:max-w-[380px]">
          <CustomSelect
            size="sm"
            className="w-full min-w-0"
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

          {pinnedPods.length > 0 && (
            <button
              type="button"
              onClick={() => onToggleShowOnlyPinnedPods(!showOnlyPinnedPods)}
              title={
                showOnlyPinnedPods
                  ? 'Đang chỉ hiện pod đã ghim — bấm để hiện tất cả'
                  : 'Bấm để chỉ hiện pod đã ghim'
              }
              aria-label="Lọc chỉ pod đã ghim"
              className={cn(
                'inline-flex h-[30px] shrink-0 items-center gap-1 rounded-lg border px-1.5 text-[10.5px] font-medium transition',
                showOnlyPinnedPods
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-hairline bg-canvas text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark',
              )}
            >
              <Pin size={11} />
              <span className="hidden xl:inline">{showOnlyPinnedPods ? 'Ghim' : 'Tất cả'}</span>
            </button>
          )}
        </div>

        {containerList.length > 1 && (
          <CustomSelect
            size="sm"
            className="w-[148px] shrink-0"
            value={selectedContainer}
            onChange={onSelectContainer}
            options={containerOptions}
            searchable
            searchPlaceholder="Tìm container..."
            menuMinWidth={240}
          />
        )}

        {/* Compact inline pod health summary */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
          {activePod ? (
            <>
              <span
                title={[
                  activePod.ownerWorkload || 'Standalone Pod',
                  `Ready ${activePod.readyCount}/${activePod.totalContainers}`,
                  `Restarts: ${activePod.restarts}`,
                  `Age: ${formatPodAge(activePod.ageSec)}`,
                  activePod.nodeName ? `Node: ${activePod.nodeName}` : '',
                  activePod.podIP ? `IP: ${activePod.podIP}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas px-2 py-1 font-medium text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', podStatusDotClass([activePod]))} />
                <span>{activePod.statusReason}</span>
                <span className="font-mono text-[10.5px] text-ink-muted">
                  {activePod.readyCount}/{activePod.totalContainers}
                </span>
                {activePod.restarts > 0 && (
                  <span className="font-mono text-[10.5px] text-amber-600 dark:text-amber-400">
                    · R:{activePod.restarts}
                  </span>
                )}
                <span className="font-mono text-[10.5px] text-ink-muted">
                  · {formatPodAge(activePod.ageSec)}
                </span>
              </span>

              {containerList.length === 1 && selectedContainer && (
                <span className="hidden rounded-md border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-body sm:inline dark:border-gray-700 dark:bg-dark dark:text-gray-300">
                  {selectedContainer}
                </span>
              )}

              {terminationWarnings.map((c) => (
                <span
                  key={c.name}
                  className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10.5px] font-medium text-red-700 dark:text-red-300"
                >
                  <AlertTriangle size={11} />
                  {c.name}: {c.lastTerminationReason}
                  {c.lastExitCode !== null ? ` (${c.lastExitCode})` : ''}
                </span>
              ))}
            </>
          ) : transportMode === 'none' ? (
            <button
              type="button"
              onClick={onConnectLocalAgent}
              className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              <WifiOff size={11} className="text-amber-500" />
              Chưa kết nối Agent
            </button>
          ) : null}

          {unhealthyCount > 0 && (
            <span
              title={`${unhealthyCount} pod đang lỗi hoặc có restart`}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
            >
              <AlertTriangle size={10} /> {unhealthyCount}
            </span>
          )}
        </div>

        {/* Right actions: Log options popover + Split Primary Live Tail CTA */}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Popover open={logOptsOpen} onOpenChange={setLogOptsOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                title="Tuỳ chọn tải log"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <SlidersHorizontal size={12} className="text-ink-muted" />
                <span className="font-mono text-[11px]">{logOptionsSummary}</span>
                {previous && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1 py-0 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                    <span className="h-1 w-1 rounded-full bg-amber-500" />
                    prev
                  </span>
                )}
                <ChevronDown size={12} className="text-ink-muted" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="w-64 p-3 shadow-2xl">
              <div className="flex flex-col gap-2.5 text-xs">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Tuỳ chọn log
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-body dark:text-gray-200">
                    Số dòng
                  </span>
                  <CustomSelect
                    size="sm"
                    className="w-full"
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

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-medium text-ink-body dark:text-gray-200">
                    Từ
                  </span>
                  <CustomSelect
                    size="sm"
                    className="w-full"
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

                <div className="flex items-center justify-between gap-2 border-t border-hairline/70 pt-2 dark:border-gray-800">
                  <div>
                    <div className="font-medium text-ink dark:text-gray-100">Trước crash</div>
                    <div className="font-mono text-[10px] text-ink-muted">--previous</div>
                  </div>
                  <Switch
                    checked={previous}
                    onCheckedChange={onTogglePrevious}
                    aria-label="Trước crash (--previous)"
                  />
                </div>
              </div>
            </PopoverContent>
          </Popover>

          {/* Split Primary CTA: [▶ Live Tail ▾] */}
          <div className="inline-flex h-8 shrink-0 items-stretch overflow-hidden rounded-lg shadow-sm">
            {streaming ? (
              <button
                type="button"
                onClick={onStopTail}
                className="inline-flex items-center gap-1.5 bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                <Square size={10} />
                Dừng Tail
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartTail}
                disabled={!activePod || transportMode === 'none'}
                className="inline-flex items-center gap-1.5 bg-primary px-3 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
              >
                <Play size={11} />
                Live Tail
              </button>
            )}

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={!activePod || transportMode === 'none'}
                  aria-label="Tuỳ chọn chạy log khác"
                  title="Snapshot / Tải K8s Events"
                  className={cn(
                    'inline-flex w-7 items-center justify-center border-l border-white/25 text-white transition disabled:opacity-50',
                    streaming
                      ? 'bg-red-600 hover:bg-red-700'
                      : 'bg-primary hover:bg-primary-hover',
                  )}
                >
                  <ChevronDown size={13} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={6} className="w-48">
                <DropdownMenuItem
                  disabled={!activePod || transportMode === 'none'}
                  onSelect={onFetchSnapshot}
                  className="text-xs sm:text-xs"
                >
                  <Download size={13} className="text-ink-muted" />
                  Snapshot (1 lần)
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!activePod || loadingEvents || transportMode === 'none'}
                  onSelect={onLoadEvents}
                  className="text-xs sm:text-xs"
                >
                  <Activity size={13} className="text-ink-muted" />
                  Tải K8s Events
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      {/* Line 2: Unified Pinned Pods Strip + Recent Popover + Pin Manager Popover */}
      <div className="flex items-center gap-1.5 border-t border-hairline/50 pt-1.5 dark:border-gray-800/70">
        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          <Pin size={11} className="text-primary" />
          <span className="font-mono text-[10px]">
            {pods.length > 0
              ? `${pinnedChipItems.matchedCount}/${pinnedWorkloads.length}`
              : pinnedWorkloads.length}
          </span>
        </span>

        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
          {pinnedWorkloads.length === 0 ? (
            <span className="text-[11px] text-ink-muted">
              Chưa ghim pod nào — bấm <strong>+ Quản lý</strong> để thêm nhanh.
            </span>
          ) : pods.length > 0 && pinnedChipItems.matchedCount === 0 ? (
            <span className="text-[11px] text-ink-muted">
              Không khớp ns này ({pinnedWorkloads.length} ghim)
            </span>
          ) : (
            pinnedChipItems.ordered.map(({ pinKey, matches, isActive }) => {
              const hasMatches = matches.length > 0
              const statusTooltip = hasMatches
                ? `${pinKey} (${matches.length} pod: ${matches.map((p) => `${p.name} [${p.statusReason}]`).join(', ')}) — Chuột phải để thao tác nhanh`
                : `${pinKey} (chưa có pod trong namespace này) — Chuột phải để bỏ ghim`
              return (
                <div
                  key={pinKey}
                  title={statusTooltip}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setPinCtxMenu({
                      point: { x: e.clientX, y: e.clientY },
                      pinKey,
                      matches,
                    })
                  }}
                  className={cn(
                    'group inline-flex shrink-0 items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-[11px] transition',
                    isActive
                      ? 'border-primary/50 bg-primary/10 font-semibold text-primary'
                      : hasMatches
                        ? 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200'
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
                      <span className="rounded bg-canvas-strong px-1 font-mono text-[9.5px] leading-4 text-ink-muted dark:bg-dark-elevated">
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

        {/* Fixed right controls: Recent Popover + Manage Pins Popover */}
        <div className="flex shrink-0 items-center gap-1">
          <Popover open={recentOpen} onOpenChange={setRecentOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10.5px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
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
                            ? 'bg-primary/10 text-primary'
                            : 'hover:bg-canvas-card dark:hover:bg-dark',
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
                            <span className="rounded border border-hairline bg-canvas px-1 py-0 font-mono text-[9.5px] font-semibold uppercase text-ink-body dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200">
                              {t.envId}
                            </span>
                            <span className="truncate font-mono text-[11px] font-medium text-ink dark:text-gray-100">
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

          <Popover open={pinManagerOpen} onOpenChange={setPinManagerOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10.5px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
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
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20 disabled:opacity-50"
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
                            ? 'border-primary/40 bg-primary/15 text-primary hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-500'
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
      </div>

      {podsError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-700 dark:text-red-300">
          {podsError}
        </div>
      )}

      {/* Right-click Context Menu: Pinned Pod Chip */}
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
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-ink transition hover:bg-canvas-card disabled:opacity-45 dark:text-gray-100 dark:hover:bg-dark"
              >
                <Play size={13} className="text-primary" />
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
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-45 dark:text-gray-200 dark:hover:bg-dark"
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
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-45 dark:text-gray-200 dark:hover:bg-dark"
              >
                <Activity size={13} className="text-ink-muted" />
                Xem K8s Events
              </button>
              <div className="my-1 border-t border-hairline/70 dark:border-gray-800" />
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
    </div>
  )
}
