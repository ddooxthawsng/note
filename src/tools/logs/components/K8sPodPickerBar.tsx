import { podStatusDotClass } from './podStatusDotClass'
import { PinnedWorkloads } from './PinnedWorkloads'
import { RecentTargets } from './RecentTargets'
import { PodLogOptions } from './PodLogOptions'
import { PinnedPodMenu } from './PinnedPodMenu'
import { useMemo, useState } from 'react'
import {
  AlertTriangle, Pin,
  PinOff, WifiOff,
  X
} from 'lucide-react'
import CustomSelect,{ type SelectOption } from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  extractPodPinKey,
  findPinRank,
  formatPodAge, isUnhealthyPod,
  matchPodsForPin,
  type RecentK8sLogTarget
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
    <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-panel px-2.5 py-2 shadow-sm">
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
                        ? 'text-accent-text hover:bg-accent/15'
                        : 'text-ink-muted hover:bg-ground hover:text-accent-text',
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
                  ? 'border-accent/40 bg-accent/10 text-accent-text'
                  : 'border-line bg-ground text-ink-muted hover:text-ink',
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
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-2 py-1 font-medium text-ink-body"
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
                <span className="hidden rounded-md border border-line bg-ground px-1.5 py-0.5 font-mono text-[10px] text-ink-body sm:inline">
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
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-2.5 py-1 text-[11px] font-medium text-ink-body transition hover:border-accent/40 hover:text-ink"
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
        <PodLogOptions
          logOptsOpen={logOptsOpen}
          setLogOptsOpen={setLogOptsOpen}
          logOptionsSummary={logOptionsSummary}
          previous={previous}
          tailLines={tailLines}
          onChangeTailLines={onChangeTailLines}
          sinceSeconds={sinceSeconds}
          onChangeSinceSeconds={onChangeSinceSeconds}
          onTogglePrevious={onTogglePrevious}
          streaming={streaming}
          onStopTail={onStopTail}
          onStartTail={onStartTail}
          activePod={activePod}
          transportMode={transportMode}
          onFetchSnapshot={onFetchSnapshot}
          loadingEvents={loadingEvents}
          onLoadEvents={onLoadEvents}
        />
      </div>

      {/* Line 2: Unified Pinned Pods Strip + Recent Popover + Pin Manager Popover */}
      <div className="flex items-center gap-1.5 border-t border-line pt-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          <Pin size={11} className="text-accent-text" />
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
                      ? 'border-accent/50 bg-accent/10 font-semibold text-accent-text'
                      : hasMatches
                        ? 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-ink'
                        : 'border-dashed border-line bg-ground text-ink-muted opacity-55',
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
                      <span className="rounded bg-active px-1 font-mono text-[9.5px] leading-4 text-ink-muted">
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
          <RecentTargets
            recentTargets={recentTargets}
            onClearRecentTargets={onClearRecentTargets}
            activeRecentTargetId={activeRecentTargetId}
            onSelectRecentTarget={onSelectRecentTarget}
            onRemoveRecentTarget={onRemoveRecentTarget}
          />

          <PinnedWorkloads
            pods={pods}
            pinnedWorkloads={pinnedWorkloads}
            onResetPinnedWorkloads={onResetPinnedWorkloads}
            onAddPinWorkload={onAddPinWorkload}
            showOnlyPinnedPods={showOnlyPinnedPods}
            onToggleShowOnlyPinnedPods={onToggleShowOnlyPinnedPods}
            onTogglePinWorkload={onTogglePinWorkload}
          />
        </div>
      </div>

      {podsError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-700 dark:text-red-300">
          {podsError}
        </div>
      )}

      {/* Right-click Context Menu: Pinned Pod Chip */}
      <PinnedPodMenu
        pinCtxMenu={pinCtxMenu}
        setPinCtxMenu={setPinCtxMenu}
        resolveMenuTargetPod={resolveMenuTargetPod}
        transportMode={transportMode}
        onTailPod={onTailPod}
        onSelectPodName={onSelectPodName}
        onStartTail={onStartTail}
        onSnapshotPod={onSnapshotPod}
        onFetchSnapshot={onFetchSnapshot}
        loadingEvents={loadingEvents}
        onLoadEventsForPod={onLoadEventsForPod}
        onLoadEvents={onLoadEvents}
        onTogglePinWorkload={onTogglePinWorkload}
      />
    </div>
  )
}
