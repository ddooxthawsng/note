import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  Download,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { CloudK8sConfigMeta, ShellCommandPodTarget } from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'
import {
  K8sLogAgentError,
  listK8sPods,
  type K8sLogSourceRef,
  type K8sLogTransport,
} from '@/tools/logs/k8sLogClient'
import type { K8sPodSummary } from '@/tools/logs/types'

interface PodApiTargetBarProps {
  activeTemplateId: string
  activeTemplateTitle: string
  allTemplateOptions: Array<{ id: string; title: string }>
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  transport: K8sLogTransport | null
  needsAgentUpgrade: boolean
  onUpgradeAgent: () => void
  onOpenK8sSetup?: () => void
  value: ShellCommandPodTarget
  onChange: (next: ShellCommandPodTarget) => void
  onInsertUrlHint: (urlPrefix: string) => void
  onResolvedPodChange?: (podName: string | null) => void
  variant?: 'inline' | 'pill'
}

function getServiceShortName(workload?: string): string {
  if (!workload) return ''
  const parts = workload.split('/')
  return (parts[parts.length - 1] || workload).trim()
}

function PodApiTargetBarInner({
  activeTemplateId,
  activeTemplateTitle,
  allTemplateOptions,
  cloudK8sConfigs,
  localK8sConfigs,
  transport,
  needsAgentUpgrade,
  onUpgradeAgent,
  onOpenK8sSetup,
  value,
  onChange,
  onInsertUrlHint,
  onResolvedPodChange,
  variant = 'inline',
}: PodApiTargetBarProps) {
  const [loadingPods, setLoadingPods] = useState(false)
  const [podsError, setPodsError] = useState<string | null>(null)
  const [namespaces, setNamespaces] = useState<string[]>([])
  const [pods, setPods] = useState<K8sPodSummary[]>([])
  const [expanded, setExpanded] = useState(false)
  const [pillOpen, setPillOpen] = useState(false)
  const autoLoadKeyRef = useRef('')

  const effectiveConfigId = value.configId || activeTemplateId

  // Combine cloud K8s configs + local profile K8s configs for the chosen template
  const envOptions = useMemo(() => {
    const map = new Map<string, { envId: string; namespace?: string; source: 'cloud' | 'local' }>()
    for (const c of cloudK8sConfigs) {
      if (c.configId === effectiveConfigId) {
        map.set(c.envId, { envId: c.envId, namespace: c.namespace ?? undefined, source: 'cloud' })
      }
    }
    if (effectiveConfigId === activeTemplateId) {
      for (const [envId, cfg] of Object.entries(localK8sConfigs || {})) {
        if (!map.has(envId) && (cfg.path || cfg.fileContent || cfg.sourceType === 'web-api')) {
          map.set(envId, { envId, namespace: cfg.namespace, source: 'local' })
        }
      }
    }
    return Array.from(map.values())
  }, [activeTemplateId, cloudK8sConfigs, effectiveConfigId, localK8sConfigs])

  const configOptions = useMemo(() => {
    const ids = new Set<string>()
    for (const c of cloudK8sConfigs) ids.add(c.configId)
    if (Object.keys(localK8sConfigs || {}).length > 0 && activeTemplateId) ids.add(activeTemplateId)
    const titleMap = new Map(allTemplateOptions.map((t) => [t.id, t.title]))
    if (activeTemplateId && activeTemplateTitle) titleMap.set(activeTemplateId, activeTemplateTitle)
    return Array.from(ids).map((id) => ({
      value: id,
      label: titleMap.get(id) || `Config ${id.slice(0, 8)}`,
    }))
  }, [activeTemplateId, activeTemplateTitle, allTemplateOptions, cloudK8sConfigs, localK8sConfigs])

  const effectiveEnvId = value.envId && envOptions.some((e) => e.envId === value.envId)
    ? value.envId
    : envOptions[0]?.envId || ''

  const selectedEnvMeta = envOptions.find((e) => e.envId === effectiveEnvId)
  const effectiveNs = value.namespace || selectedEnvMeta?.namespace || ''
  const selectionMode: 'workload' | 'pod' = value.selectionMode === 'pod' ? 'pod' : 'workload'

  const sourceRef: K8sLogSourceRef | null = useMemo(() => {
    if (!effectiveConfigId || !effectiveEnvId) return null
    const localCfg = effectiveConfigId === activeTemplateId ? localK8sConfigs[effectiveEnvId] : undefined
    const hasCloud = cloudK8sConfigs.some(
      (c) => c.configId === effectiveConfigId && c.envId === effectiveEnvId,
    )
    if (hasCloud) {
      return {
        cloudK8sRef: { configId: effectiveConfigId, envId: effectiveEnvId },
        ...(effectiveNs ? { namespace: effectiveNs } : {}),
      }
    }
    if (localCfg) {
      return {
        envCfg: localCfg,
        ...(effectiveNs ? { namespace: effectiveNs } : {}),
      }
    }
    return null
  }, [activeTemplateId, cloudK8sConfigs, effectiveConfigId, effectiveEnvId, effectiveNs, localK8sConfigs])

  // Sync defaulted configId / envId into parent state gently
  useEffect(() => {
    if (value.configId !== effectiveConfigId || value.envId !== effectiveEnvId) {
      onChange({
        ...value,
        configId: effectiveConfigId,
        envId: effectiveEnvId,
        selectionMode,
      })
    }
  }, [effectiveConfigId, effectiveEnvId])

  const workloadOptions = useMemo(() => {
    const map = new Map<
      string,
      { workload: string; runningCount: number; readyCount: number; total: number; bestPod: K8sPodSummary }
    >()
    for (const p of pods) {
      const wl = p.ownerWorkload || p.name
      const isRunning =
        p.phase?.toLowerCase() === 'running' || p.statusReason?.toLowerCase() === 'running'
      const isReady = isRunning && p.readyCount > 0 && p.readyCount >= p.totalContainers
      const existing = map.get(wl)
      if (!existing) {
        map.set(wl, {
          workload: wl,
          runningCount: isRunning ? 1 : 0,
          readyCount: isReady ? 1 : 0,
          total: 1,
          bestPod: p,
        })
      } else {
        existing.total += 1
        if (isRunning) existing.runningCount += 1
        if (isReady) existing.readyCount += 1
        const prevReady =
          existing.bestPod.readyCount > 0 &&
          existing.bestPod.readyCount >= existing.bestPod.totalContainers
        if (isReady && !prevReady) existing.bestPod = p
      }
    }
    return Array.from(map.values()).sort((a, b) => a.workload.localeCompare(b.workload))
  }, [pods])

  const activePod = useMemo(() => {
    if (selectionMode === 'pod') {
      return pods.find((p) => p.name === value.podName) ?? null
    }
    const hit = workloadOptions.find((w) => w.workload === value.workload)
    return hit?.bestPod ?? null
  }, [pods, selectionMode, value.podName, value.workload, workloadOptions])

  useEffect(() => {
    onResolvedPodChange?.(activePod ? activePod.name : null)
  }, [activePod, onResolvedPodChange])

  const containerList = useMemo(
    () => (activePod ? activePod.containers : []),
    [activePod],
  )

  const handleLoadPods = async (overrideNs?: string) => {
    if (!transport || !sourceRef) return
    setLoadingPods(true)
    setPodsError(null)
    try {
      const res = await listK8sPods(transport, {
        ...sourceRef,
        ...(overrideNs !== undefined ? { namespace: overrideNs } : {}),
      })
      const nextPods = res.pods || []
      setPods(nextPods)
      if (res.namespaces?.length) setNamespaces(res.namespaces)
      if (!value.namespace && res.namespace) {
        onChange({ ...value, configId: effectiveConfigId, envId: effectiveEnvId, namespace: res.namespace })
      }
    } catch (err) {
      const msg = (err as Error)?.message || String(err)
      if (err instanceof K8sLogAgentError && err.code === 'AGENT_UPGRADE_REQUIRED') {
        setPodsError('PC Agent đang ở phiên bản cũ (chưa hỗ trợ API K8s Pods). Hãy cập nhật Agent v2.4.0.')
      } else {
        setPodsError(msg)
      }
    } finally {
      setLoadingPods(false)
    }
  }

  useEffect(() => {
    if (!transport || !sourceRef) return
    const key = `${effectiveConfigId}::${effectiveEnvId}::${effectiveNs}::${transport.kind}`
    if (autoLoadKeyRef.current === key) return
    autoLoadKeyRef.current = key
    void handleLoadPods()
  }, [effectiveConfigId, effectiveEnvId, effectiveNs, sourceRef, transport])

  const serviceShortName = getServiceShortName(
    selectionMode === 'workload' ? value.workload : activePod?.ownerWorkload,
  )
  const hasConfiguredTarget = selectionMode === 'pod' ? Boolean(value.podName) : Boolean(value.workload)
  const showFullControls = expanded || !hasConfiguredTarget || Boolean(podsError) || envOptions.length === 0
  const envBadgeClass =
    effectiveEnvId.toLowerCase() === 'uat'
      ? 'border-purple-500/35 bg-purple-500/15 text-purple-700 dark:text-purple-300'
      : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'

  const renderFullSelectorContent = (inPopover: boolean) => (
    <div className={cn('space-y-2', !inPopover && 'rounded-xl border border-sky-500/35 bg-sky-500/5 p-2.5 dark:border-sky-500/30 dark:bg-sky-950/20')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
            <Server size={13} /> Đích gọi trong Pod K8s
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
            <ShieldCheck size={11} /> HTTP-Only · Timeout ≤30s
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {needsAgentUpgrade && (
            <button
              type="button"
              onClick={onUpgradeAgent}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-primary-hover"
            >
              <Download size={11} /> Tải Agent v2.4.0
            </button>
          )}
          <button
            type="button"
            disabled={loadingPods || !transport || !sourceRef}
            onClick={() => void handleLoadPods()}
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-primary/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
          >
            {loadingPods ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            <span>Tải Pods</span>
          </button>
          {!inPopover && hasConfiguredTarget && !podsError && (
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-canvas-card px-2 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-600 hover:text-white dark:bg-dark-elevated dark:text-sky-300"
            >
              Thu gọn ▴
            </button>
          )}
        </div>
      </div>

      {envOptions.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle size={14} className="shrink-0" />
            <span>
              Chưa có cấu hình K8s (kubeconfig / API) cho template này. Hãy cấu hình ở mục <strong>K8s</strong> của Build Tool.
            </span>
          </div>
          {onOpenK8sSetup && (
            <button
              type="button"
              onClick={onOpenK8sSetup}
              className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
            >
              Mở cấu hình K8s
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            {configOptions.length > 1 && (
              <div className="sm:col-span-3">
                <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Cấu hình K8s
                </span>
                <CustomSelect
                  size="sm"
                  value={effectiveConfigId}
                  onChange={(nextId) => {
                    onChange({
                      ...value,
                      configId: nextId,
                      envId: '',
                      namespace: '',
                      workload: '',
                      podName: '',
                      container: '',
                    })
                  }}
                  options={configOptions}
                  className="w-full"
                />
              </div>
            )}

            <div className={configOptions.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Môi trường
              </span>
              <CustomSelect
                size="sm"
                value={effectiveEnvId}
                onChange={(nextEnv) => {
                  const meta = envOptions.find((e) => e.envId === nextEnv)
                  onChange({
                    ...value,
                    configId: effectiveConfigId,
                    envId: nextEnv,
                    namespace: meta?.namespace || '',
                    workload: '',
                    podName: '',
                    container: '',
                  })
                }}
                options={envOptions.map((e) => ({
                  value: e.envId,
                  label: `${e.envId.toUpperCase()}${e.source === 'local' ? ' (PC)' : ''}`,
                }))}
                className="w-full"
              />
            </div>

            <div className={configOptions.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'}>
              <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Namespace
              </span>
              <CustomSelect
                size="sm"
                value={effectiveNs}
                onChange={(nextNs) => {
                  onChange({
                    ...value,
                    namespace: nextNs,
                    workload: '',
                    podName: '',
                    container: '',
                  })
                }}
                options={[
                  { value: '', label: 'Mặc định theo K8s' },
                  ...Array.from(new Set([...(effectiveNs ? [effectiveNs] : []), ...namespaces])).map(
                    (ns) => ({ value: ns, label: ns }),
                  ),
                ]}
                className="w-full"
              />
            </div>

            <div className={configOptions.length > 1 ? 'sm:col-span-5' : 'sm:col-span-6'}>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  {selectionMode === 'workload' ? 'Service / Deployment (tự bắt Pod sống)' : 'Chọn đích danh Pod'}
                </span>
                <div className="inline-flex rounded border border-hairline bg-canvas p-0.5 text-[9px] font-semibold dark:border-gray-700 dark:bg-dark">
                  <button
                    type="button"
                    onClick={() => onChange({ ...value, selectionMode: 'workload', podName: '' })}
                    className={cn(
                      'rounded px-1.5 py-0.5',
                      selectionMode === 'workload' ? 'bg-sky-600 text-white' : 'text-ink-muted',
                    )}
                  >
                    Service
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange({ ...value, selectionMode: 'pod' })}
                    className={cn(
                      'rounded px-1.5 py-0.5',
                      selectionMode === 'pod' ? 'bg-sky-600 text-white' : 'text-ink-muted',
                    )}
                  >
                    Pod lẻ
                  </button>
                </div>
              </div>

              {selectionMode === 'workload' ? (
                <CustomSelect
                  size="sm"
                  value={value.workload || ''}
                  onChange={(wl) => onChange({ ...value, selectionMode: 'workload', workload: wl, podName: '' })}
                  options={
                    workloadOptions.length > 0
                      ? workloadOptions.map((w) => ({
                          value: w.workload,
                          label: `${w.workload} (${w.readyCount}/${w.total} Ready)`,
                        }))
                      : [
                          {
                            value: value.workload || '',
                            label: loadingPods
                              ? 'Đang tải danh sách Service...'
                              : value.workload || 'Bấm "Tải Pods" để chọn Service',
                          },
                        ]
                  }
                  className="w-full"
                />
              ) : (
                <CustomSelect
                  size="sm"
                  value={value.podName || ''}
                  onChange={(podName) => {
                    const hit = pods.find((p) => p.name === podName)
                    onChange({
                      ...value,
                      selectionMode: 'pod',
                      podName,
                      ...(hit?.ownerWorkload ? { workload: hit.ownerWorkload } : {}),
                      container: hit?.containers?.[0]?.name || '',
                    })
                  }}
                  options={
                    pods.length > 0
                      ? pods.map((p) => ({
                          value: p.name,
                          label: `${p.name} [${p.statusReason} · ${p.readyCount}/${p.totalContainers}]`,
                        }))
                      : [
                          {
                            value: value.podName || '',
                            label: loadingPods
                              ? 'Đang tải danh sách Pod...'
                              : value.podName || 'Chưa có Pod nào',
                          },
                        ]
                  }
                  className="w-full"
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              {activePod ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Đang dùng: {activePod.name} [{activePod.statusReason} {activePod.readyCount}/{activePod.totalContainers}]
                </span>
              ) : (
                <span className="text-[11px] text-ink-muted">
                  {transport ? 'Chọn Service/Workload (khuyên dùng để không gãy khi Pod restart).' : 'Kết nối PC Agent hoặc chọn PC Online để tải Pods.'}
                </span>
              )}

              {containerList.length > 1 && (
                <CustomSelect
                  size="sm"
                  value={value.container || containerList[0]?.name || ''}
                  onChange={(container) => onChange({ ...value, container })}
                  options={containerList.map((c) => ({ value: c.name, label: `Container: ${c.name}` }))}
                  className="min-w-[140px]"
                />
              )}
            </div>

            {/* Tool preference + 1-click internal URL helper chips */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas p-0.5 text-[10px] font-semibold dark:border-gray-700 dark:bg-dark">
                <button
                  type="button"
                  onClick={() => onChange({ ...value, preferTool: 'auto' })}
                  className={cn(
                    'rounded px-1.5 py-0.5 transition',
                    value.preferTool !== 'wget' ? 'bg-sky-600 text-white' : 'text-ink-muted hover:text-ink',
                  )}
                  title="Tự động dùng curl, nếu Pod thiếu curl sẽ fallback sang wget"
                >
                  Auto (curl/wget)
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ ...value, preferTool: 'wget' })}
                  className={cn(
                    'rounded px-1.5 py-0.5 transition',
                    value.preferTool === 'wget' ? 'bg-amber-600 text-white' : 'text-ink-muted hover:text-ink',
                  )}
                  title="Ưu tiên chạy wget trong Pod (tự fallback sang curl nếu Pod không có wget)"
                >
                  Ưu tiên wget
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-muted">
                  <Sparkles size={10} /> Chèn URL:
                </span>
                <button
                  type="button"
                  onClick={() => onInsertUrlHint('http://127.0.0.1:8080/')}
                  className="rounded border border-sky-500/30 bg-canvas-card px-1.5 py-0.5 font-mono text-[10px] text-sky-700 hover:bg-sky-500 hover:text-white dark:bg-dark-elevated dark:text-sky-300"
                >
                  127.0.0.1:8080
                </button>
                {serviceShortName && (
                  <button
                    type="button"
                    onClick={() => onInsertUrlHint(`http://${serviceShortName}:8080/`)}
                    className="rounded border border-sky-500/30 bg-canvas-card px-1.5 py-0.5 font-mono text-[10px] text-sky-700 hover:bg-sky-500 hover:text-white dark:bg-dark-elevated dark:text-sky-300"
                  >
                    {`${serviceShortName}:8080`}
                  </button>
                )}
              </div>
            </div>
          </div>

          {podsError && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-700 dark:text-red-300">
              {podsError}
            </div>
          )}
        </>
      )}
    </div>
  )

  if (variant === 'pill') {
    const shortTarget =
      selectionMode === 'pod'
        ? value.podName
        : serviceShortName || value.workload
    const hasAlert = Boolean(podsError) || needsAgentUpgrade || !hasConfiguredTarget || envOptions.length === 0
    return (
      <Popover open={pillOpen} onOpenChange={setPillOpen} modal={false}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              'inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition',
              podsError
                ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
                : hasAlert
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                  : 'border-hairline bg-canvas text-ink-body hover:border-sky-500/50 dark:border-gray-700/80 dark:bg-dark dark:text-gray-200',
            )}
            title={
              activePod
                ? `Pod đang dùng: ${activePod.name} [${activePod.statusReason} ${activePod.readyCount}/${activePod.totalContainers}] — Bấm để đổi Pod/Namespace`
                : 'Chọn Pod K8s đích thực thi'
            }
          >
            <Server size={12} className="shrink-0 text-sky-500" />
            {effectiveEnvId && (
              <span className="shrink-0 font-mono text-[10px] font-bold uppercase text-ink-muted">
                {effectiveEnvId}
              </span>
            )}
            <span className="max-w-[170px] truncate font-mono text-[11px] font-semibold text-ink dark:text-gray-100">
              {shortTarget || 'Chọn Pod'}
            </span>
            {loadingPods ? (
              <Loader2 size={10} className="shrink-0 animate-spin text-sky-500" />
            ) : podsError ? (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
            ) : activePod ? (
              <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10px] text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>
                  {activePod.readyCount}/{activePod.totalContainers}
                </span>
              </span>
            ) : null}
            {value.preferTool === 'wget' && (
              <span className="shrink-0 rounded bg-amber-500/15 px-1 font-mono text-[9px] font-bold uppercase text-amber-700 dark:text-amber-300">
                wget
              </span>
            )}
            <ChevronDown size={11} className="shrink-0 text-ink-muted" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[560px] max-w-[92vw] p-3">
          {renderFullSelectorContent(true)}
        </PopoverContent>
      </Popover>
    )
  }

  if (!showFullControls) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 px-2.5 py-1.5 dark:border-sky-500/25 dark:bg-sky-950/20">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
          <Server size={13} className="shrink-0 text-sky-600 dark:text-sky-300" />
          <span
            className={cn(
              'shrink-0 rounded border px-1.5 py-0 font-mono text-[10px] font-bold uppercase',
              envBadgeClass,
            )}
          >
            {effectiveEnvId.toUpperCase()}
          </span>
          <span
            className="truncate font-mono text-[11px] font-semibold text-ink dark:text-gray-100"
            title={`${effectiveNs || 'default'} · ${selectionMode === 'pod' ? value.podName : value.workload}`}
          >
            {effectiveNs || 'default'} · {selectionMode === 'pod' ? value.podName : value.workload}
          </span>
          {activePod ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
              title={`Pod đang dùng: ${activePod.name} [${activePod.statusReason}]`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span className="max-w-[160px] truncate">{activePod.name}</span>
              <span>
                [{activePod.readyCount}/{activePod.totalContainers}]
              </span>
            </span>
          ) : loadingPods ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-sky-700 dark:text-sky-300">
              <Loader2 size={11} className="animate-spin" /> Đang dò Pod...
            </span>
          ) : (
            <span className="text-[10px] text-ink-muted">Tự chọn Pod sống khi chạy</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {value.preferTool === 'wget' && (
            <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-amber-800 dark:text-amber-200">
              wget
            </span>
          )}
          <span className="hidden items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 sm:inline-flex dark:text-emerald-300">
            <ShieldCheck size={10} /> HTTP-Only
          </span>
          {needsAgentUpgrade && (
            <button
              type="button"
              onClick={onUpgradeAgent}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-primary-hover"
            >
              <Download size={10} /> Agent v2.4.0
            </button>
          )}
          <button
            type="button"
            disabled={loadingPods || !transport || !sourceRef}
            onClick={() => void handleLoadPods()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-hairline bg-canvas-card text-ink-muted hover:border-primary/50 hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark-elevated"
            title="Tải lại danh sách Pods"
            aria-label="Tải lại danh sách Pods"
          >
            {loadingPods ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
          </button>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-sky-500/35 bg-canvas-card px-2 text-[10px] font-semibold text-sky-700 hover:bg-sky-600 hover:text-white dark:bg-dark-elevated dark:text-sky-300"
          >
            Đổi Pod ▾
          </button>
        </div>
      </div>
    )
  }

  return renderFullSelectorContent(false)
}

const PodApiTargetBar = memo(PodApiTargetBarInner)
export default PodApiTargetBar
