import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import toast from 'react-hot-toast'
import type { SelectOption } from '@/shared/components/CustomSelect'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  fetchBuildBootstrap,
  getCachedBuildBootstrap,
  type CloudK8sConfigMeta,
  type OnlinePcAgent,
} from '@/tools/build/buildApiClient'
import { connectBuildHub } from '@/tools/build/buildHubSocket'
import {
  connectOrAutoPairAgent,
  getActiveProfile,
  loadBuildToolStore,
} from '@/tools/build/localBuildAgentClient'
import { isBuildTemplateNote } from '@/tools/build/buildNoteParser'
import {
  K8sLogAgentError,
  fetchK8sPodEvents,
  isAgentVersionAtLeast,
  listK8sPods,
  startK8sPodLogs,
  type K8sLogTransport,
} from '../k8sLogClient'
import {
  makeEnvHistoryKey,
  makeRecentTargetId,
  recordRecentK8sTarget,
  resolvePreferredPod,
  sanitizeK8sPickerHistoryObject,
  saveLastK8sPickerState,
  type K8sPickerHistoryStore,
  type RecentK8sLogTarget,
} from '../k8sPickerHistory'
import type { K8sPodEventDto, K8sPodSummary, LogSourceMeta } from '../types'

export interface UseLogK8sStreamParams {
  user: { uid: string; email?: string | null } | null
  hasBuildToolPerm: boolean
  hasUrlK8sParams: boolean
  searchParams: URLSearchParams
  storeNotes: Array<{ id: string; title?: string | null; type?: string | null }>
  initialHistory: K8sPickerHistoryStore
  initialLastState: K8sPickerHistoryStore['lastState']
  remoteK8sHistory: unknown
  prefsHydratedUid: string | null
  sourceMode: 'paste' | 'k8s'
  setSourceMode: (mode: 'paste' | 'k8s') => void
  sourceLabel: string
  setSourceLabel: (label: string) => void
  capRawLines: (text: string) => { text: string; lineCount: number; truncated: boolean }
  rawBufferRef: MutableRefObject<string>
  setRawText: (text: string) => void
  setRawLineCount: (count: number) => void
  setTruncatedNotice: (val: boolean) => void
  setSelectedClusterFp: (fp: string | null) => void
  setFocusEntryId: (id: number | null) => void
  setPasteDraftOpen: (open: boolean) => void
}

export function useLogK8sStream({
  user,
  hasBuildToolPerm,
  hasUrlK8sParams,
  searchParams,
  storeNotes,
  initialHistory,
  initialLastState,
  remoteK8sHistory,
  prefsHydratedUid,
  sourceMode,
  setSourceMode,
  sourceLabel,
  setSourceLabel,
  capRawLines,
  rawBufferRef,
  setRawText,
  setRawLineCount,
  setTruncatedNotice,
  setSelectedClusterFp,
  setFocusEntryId,
  setPasteDraftOpen,
}: UseLogK8sStreamParams) {
  const [k8sHistory, setK8sHistory] = useState<K8sPickerHistoryStore>(initialHistory)
  const [k8sConfigs, setK8sConfigs] = useState<CloudK8sConfigMeta[]>([])
  const [selectedConfigId, setSelectedConfigId] = useState(
    () => searchParams.get('configId') || initialLastState?.configId || '',
  )
  const [selectedEnvId, setSelectedEnvId] = useState(
    () => searchParams.get('envId') || initialLastState?.envId || '',
  )
  const [onlineAgents, setOnlineAgents] = useState<OnlinePcAgent[]>([])
  const [selectedRelayProfileId, setSelectedRelayProfileId] = useState('')
  const [localAgentHealth, setLocalAgentHealth] = useState<{
    connected: boolean
    agentUrl: string
    token: string
    version?: string
  }>({ connected: false, agentUrl: 'http://127.0.0.1:17420', token: '' })
  const [needsAgentUpgrade, setNeedsAgentUpgrade] = useState(false)
  const [namespaces, setNamespaces] = useState<string[]>([])
  const [selectedNamespace, setSelectedNamespace] = useState(
    () => searchParams.get('ns') || initialLastState?.namespace || '',
  )
  const [resolvedNamespace, setResolvedNamespace] = useState('')
  const [pods, setPods] = useState<K8sPodSummary[]>([])
  const [selectedPodName, setSelectedPodName] = useState('')
  const [selectedContainer, setSelectedContainer] = useState('')
  const [tailLines, setTailLines] = useState(() => initialLastState?.tailLines ?? 500)
  const [sinceSeconds, setSinceSeconds] = useState(() => initialLastState?.sinceSeconds ?? 0)
  const [previous, setPrevious] = useState(() => initialLastState?.previous ?? false)
  const [loadingPods, setLoadingPods] = useState(false)
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [podsError, setPodsError] = useState<string | null>(null)
  const [events, setEvents] = useState<K8sPodEventDto[]>([])
  const [streaming, setStreaming] = useState(false)

  const activeStreamRef = useRef<{ streamId: string; stop: () => void } | null>(null)
  const flushTimerRef = useRef<number | null>(null)
  const podsFetchSeqRef = useRef(0)
  const didHydrateHistoryUidRef = useRef<string>(user?.uid || 'anon')
  const lastCommittedK8sHistoryRef = useRef<unknown>(null)
  const lastHistoryUidRef = useRef<string>(user?.uid || 'anon')
  const k8sHistoryRef = useRef<K8sPickerHistoryStore>(k8sHistory)
  k8sHistoryRef.current = k8sHistory
  const didAutoFetchPodsRef = useRef('')

  const pendingPodHintRef = useRef<{
    podName?: string
    workload?: string
    container?: string
    autoNotifyFallback?: boolean
  } | null>(
    hasUrlK8sParams
      ? searchParams.get('workload')
        ? { workload: searchParams.get('workload') || '' }
        : null
      : initialLastState && (initialLastState.podName || initialLastState.workload)
        ? {
            podName: initialLastState.podName,
            workload: initialLastState.workload,
            container: initialLastState.container,
          }
        : null,
  )

  // Sync k8sHistory separately so unrelated pref changes never revert local recentTargets/lastState
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (!remoteK8sHistory || typeof remoteK8sHistory !== 'object') return
    if (remoteK8sHistory === lastCommittedK8sHistoryRef.current) return
    const sanitized = sanitizeK8sPickerHistoryObject(remoteK8sHistory)
    if (!sanitized) return

    const switchingUid = lastHistoryUidRef.current !== user.uid
    lastHistoryUidRef.current = user.uid

    let nextToApply = sanitized
    if (!switchingUid) {
      const local = k8sHistoryRef.current
      const localLastTs = local.lastState?.updatedAt ?? 0
      const remoteLastTs = sanitized.lastState?.updatedAt ?? 0
      const localRecentTs = local.recentTargets[0]?.usedAt ?? 0
      const remoteRecentTs = sanitized.recentTargets[0]?.usedAt ?? 0
      if (
        localLastTs > remoteLastTs ||
        (remoteRecentTs > 0 && localRecentTs > remoteRecentTs)
      ) {
        nextToApply = {
          ...sanitized,
          lastState: localLastTs > remoteLastTs ? local.lastState : sanitized.lastState,
          recentTargets:
            remoteRecentTs > 0 && localRecentTs > remoteRecentTs
              ? local.recentTargets
              : sanitized.recentTargets,
        }
      }
    }

    k8sHistoryRef.current = nextToApply
    setK8sHistory(nextToApply)
    try {
      localStorage.setItem(`tool_logs_k8s_history_v1:${user.uid}`, JSON.stringify(nextToApply))
    } catch {
      // ignore storage errors
    }
  }, [prefsHydratedUid, remoteK8sHistory, user?.uid])

  const commitK8sHistory = useCallback((next: K8sPickerHistoryStore) => {
    k8sHistoryRef.current = next
    lastCommittedK8sHistoryRef.current = next
    setK8sHistory(next)
    useUserPrefsStore.getState().patchPrefs('logs', {
      k8sHistory: next as unknown as Record<string, unknown>,
    })
  }, [])

  // Refresh K8s history on user switch
  useEffect(() => {
    const nextUid = user?.uid || 'anon'
    if (didHydrateHistoryUidRef.current === nextUid) return
    didHydrateHistoryUidRef.current = nextUid
    lastCommittedK8sHistoryRef.current = null
    lastHistoryUidRef.current = nextUid
    const loaded = initialHistory
    k8sHistoryRef.current = loaded
    setK8sHistory(loaded)
    if (!hasUrlK8sParams && hasBuildToolPerm && loaded.lastState) {
      if (loaded.lastState.sourceMode) setSourceMode(loaded.lastState.sourceMode)
      if (loaded.lastState.configId) setSelectedConfigId(loaded.lastState.configId)
      if (loaded.lastState.envId) setSelectedEnvId(loaded.lastState.envId)
      setSelectedNamespace(loaded.lastState.namespace || '')
      setTailLines(loaded.lastState.tailLines)
      setSinceSeconds(loaded.lastState.sinceSeconds)
      setPrevious(loaded.lastState.previous)
      pendingPodHintRef.current =
        loaded.lastState.podName || loaded.lastState.workload
          ? {
              podName: loaded.lastState.podName,
              workload: loaded.lastState.workload,
              container: loaded.lastState.container,
            }
          : null
    }
  }, [hasBuildToolPerm, hasUrlK8sParams, initialHistory, setSourceMode, user?.uid])

  const connectLocal = useCallback(async () => {
    const store = loadBuildToolStore(user?.uid)
    const active = getActiveProfile(store)
    try {
      const { health, pairedToken } = await connectOrAutoPairAgent(active)
      const token = pairedToken || active.token
      setLocalAgentHealth({
        connected: true,
        agentUrl: active.agentUrl,
        token,
        version: health.version,
      })
      setNeedsAgentUpgrade(!isAgentVersionAtLeast(health.version, '2.1.0'))
      toast.success(`Đã kết nối Local Agent v${health.version}`)
    } catch (err) {
      setLocalAgentHealth((prev) => ({ ...prev, connected: false }))
      toast.error(`Không kết nối được Local Agent: ${(err as Error).message}`)
    }
  }, [user?.uid])

  const userId = user?.uid ?? null
  useEffect(() => {
    if (!userId || !hasBuildToolPerm) return
    let cancelled = false

    const applyConfigs = (configs: CloudK8sConfigMeta[]) => {
      setK8sConfigs(configs)
      setSelectedConfigId((prev) =>
        prev && configs.some((c) => c.configId === prev) ? prev : configs[0]?.configId || '',
      )
    }

    void getCachedBuildBootstrap(userId).then((cached) => {
      if (!cancelled && cached) applyConfigs(cached.k8sConfigs || [])
    })
    void fetchBuildBootstrap(userId)
      .then((boot) => {
        if (cancelled) return
        applyConfigs(boot.k8sConfigs || [])
        setOnlineAgents(boot.onlineAgents || [])
        if (boot.onlineAgents?.length > 0) {
          setSelectedRelayProfileId((prev) => prev || boot.onlineAgents[0].profileId)
        }
      })
      .catch(() => undefined)

    // Probe local agent silently
    const store = loadBuildToolStore(userId)
    const active = getActiveProfile(store)
    if (active.token) {
      void connectOrAutoPairAgent(active)
        .then(({ health, pairedToken }) => {
          if (cancelled) return
          setLocalAgentHealth({
            connected: true,
            agentUrl: active.agentUrl,
            token: pairedToken || active.token,
            version: health.version,
          })
          setNeedsAgentUpgrade(!isAgentVersionAtLeast(health.version, '2.1.0'))
        })
        .catch(() => undefined)
    }

    const unsubHub = connectBuildHub(userId, {
      onAgentsOnline: (agents) => {
        setOnlineAgents(agents)
        setSelectedRelayProfileId((prev) =>
          agents.some((a) => a.profileId === prev) ? prev : agents[0]?.profileId || '',
        )
      },
    })

    return () => {
      cancelled = true
      unsubHub()
    }
  }, [hasBuildToolPerm, userId])

  const stopActiveStream = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
    if (activeStreamRef.current) {
      activeStreamRef.current.stop()
      activeStreamRef.current = null
    }
    setStreaming(false)
  }, [])

  useEffect(() => {
    const onUnload = () => stopActiveStream()
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      stopActiveStream()
    }
  }, [stopActiveStream])

  const configOptions = useMemo(() => {
    const ids = Array.from(new Set(k8sConfigs.map((c) => c.configId)))
    const noteMap = new Map(
      storeNotes.filter((n) => isBuildTemplateNote(n)).map((n) => [n.id, n.title || n.id]),
    )
    return ids.map((id) => ({
      value: id,
      label: noteMap.get(id) || `Config ${id.slice(0, 8)}`,
    }))
  }, [k8sConfigs, storeNotes])

  const envCountsByConfig = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const c of k8sConfigs) {
      counts[c.configId] = (counts[c.configId] ?? 0) + 1
    }
    return counts
  }, [k8sConfigs])

  const configLabelById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const o of configOptions) map[o.value] = o.label
    return map
  }, [configOptions])

  const envOptions = useMemo(
    () => k8sConfigs.filter((c) => c.configId === selectedConfigId),
    [k8sConfigs, selectedConfigId],
  )

  useEffect(() => {
    if (envOptions.length === 0) return
    if (!envOptions.some((e) => e.envId === selectedEnvId)) {
      setSelectedEnvId(envOptions[0].envId)
    }
  }, [envOptions, selectedEnvId])

  const recentNamespaces = useMemo(() => {
    if (!selectedConfigId || !selectedEnvId) return []
    return k8sHistory.recentNamespacesByKey[makeEnvHistoryKey(selectedConfigId, selectedEnvId)] ?? []
  }, [k8sHistory.recentNamespacesByKey, selectedConfigId, selectedEnvId])

  const groupedConfigOptions: SelectOption[] = useMemo(() => {
    if (configOptions.length === 0) {
      return [{ label: 'Chưa có cấu hình K8s', value: '', disabled: true }]
    }
    const recentSet = new Set(k8sHistory.recentConfigIds)
    const recentItems: SelectOption[] = []
    const otherItems: SelectOption[] = []
    for (const cfg of configOptions) {
      const envCount = envCountsByConfig[cfg.value]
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
    recentItems.sort(
      (a, b) => k8sHistory.recentConfigIds.indexOf(a.value) - k8sHistory.recentConfigIds.indexOf(b.value),
    )
    return [...recentItems, ...otherItems]
  }, [configOptions, envCountsByConfig, k8sHistory.recentConfigIds])

  const groupedNamespaceOptions: SelectOption[] = useMemo(() => {
    const allLabel = resolvedNamespace ? `Mặc định (${resolvedNamespace})` : 'Tất cả Namespace'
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

  const transport: K8sLogTransport | null = useMemo(() => {
    if (localAgentHealth.connected) {
      return {
        kind: 'local',
        agentUrl: localAgentHealth.agentUrl,
        token: localAgentHealth.token,
        agentVersion: localAgentHealth.version,
      }
    }
    if (user && selectedRelayProfileId && onlineAgents.some((a) => a.profileId === selectedRelayProfileId)) {
      const a = onlineAgents.find((x) => x.profileId === selectedRelayProfileId)!
      return {
        kind: 'cloud-relay',
        userId: user.uid,
        profileId: a.profileId,
        machineName: a.machineName,
        agentVersion: a.agentVersion ?? undefined,
      }
    }
    return null
  }, [localAgentHealth, onlineAgents, selectedRelayProfileId, user])

  const transportMode: 'local' | 'cloud-relay' | 'none' = transport ? transport.kind : 'none'

  const activeRelayAgent = useMemo(
    () => onlineAgents.find((a) => a.profileId === selectedRelayProfileId) ?? null,
    [onlineAgents, selectedRelayProfileId],
  )

  const handleSelectConfigId = useCallback(
    (id: string) => {
      if (id === selectedConfigId) return
      stopActiveStream()
      const recentForCfg = k8sHistory.recentTargets.find((t) => t.configId === id)
      const nextEnvs = k8sConfigs.filter((c) => c.configId === id)
      const nextEnvId =
        recentForCfg && nextEnvs.some((e) => e.envId === recentForCfg.envId)
          ? recentForCfg.envId
          : nextEnvs[0]?.envId || ''
      setSelectedConfigId(id)
      setSelectedEnvId(nextEnvId)
      setSelectedNamespace('')
      setResolvedNamespace('')
      setNamespaces([])
      setPods([])
      setSelectedPodName('')
      setSelectedContainer('')
      setEvents([])
      setPodsError(null)
      didAutoFetchPodsRef.current = ''
    },
    [k8sConfigs, k8sHistory.recentTargets, selectedConfigId, stopActiveStream],
  )

  const handleSelectEnvId = useCallback(
    (envId: string) => {
      if (envId === selectedEnvId) return
      stopActiveStream()
      setSelectedEnvId(envId)
      setSelectedNamespace('')
      setResolvedNamespace('')
      setNamespaces([])
      setPods([])
      setSelectedPodName('')
      setSelectedContainer('')
      setEvents([])
      setPodsError(null)
      didAutoFetchPodsRef.current = ''
    },
    [selectedEnvId, stopActiveStream],
  )

  const handleSelectNamespace = useCallback(
    (ns: string) => {
      if (ns === selectedNamespace) return
      stopActiveStream()
      setSelectedNamespace(ns)
      setEvents([])
      setPodsError(null)
    },
    [selectedNamespace, stopActiveStream],
  )

  const activePod = useMemo(
    () => pods.find((p) => p.name === selectedPodName) ?? null,
    [pods, selectedPodName],
  )

  const activeRecentTargetId = useMemo(() => {
    if (!selectedConfigId || !selectedEnvId || !activePod) return null
    return makeRecentTargetId({
      configId: selectedConfigId,
      envId: selectedEnvId,
      namespace: activePod.namespace || selectedNamespace,
      workload: activePod.ownerWorkload,
      podName: activePod.name,
      container: selectedContainer,
    })
  }, [activePod, selectedConfigId, selectedContainer, selectedEnvId, selectedNamespace])

  const recordTargetForPod = useCallback(
    (pod: K8sPodSummary, containerOverride?: string) => {
      if (!selectedConfigId || !selectedEnvId) return
      const container =
        containerOverride !== undefined
          ? containerOverride
          : selectedContainer || pod.containers[0]?.name || ''
      const next = recordRecentK8sTarget(user?.uid, {
        configId: selectedConfigId,
        configLabel: configLabelById[selectedConfigId] || `Config ${selectedConfigId.slice(0, 8)}`,
        envId: selectedEnvId,
        namespace: pod.namespace || selectedNamespace || '',
        podName: pod.name,
        workload: pod.ownerWorkload || '',
        container,
      })
      k8sHistoryRef.current = next
      setK8sHistory(next)
    },
    [configLabelById, selectedConfigId, selectedContainer, selectedEnvId, selectedNamespace, user?.uid],
  )

  // Persist lastState whenever user updates picker options (after configs exist)
  useEffect(() => {
    if (!hasBuildToolPerm) return
    if (sourceMode === 'k8s' && !selectedConfigId && !selectedEnvId) return
    const next = saveLastK8sPickerState(user?.uid, {
      sourceMode,
      ...(selectedConfigId ? { configId: selectedConfigId } : {}),
      ...(selectedEnvId ? { envId: selectedEnvId } : {}),
      ...(selectedConfigId && selectedEnvId ? { namespace: selectedNamespace } : {}),
      ...(activePod
        ? {
            podName: activePod.name,
            workload: activePod.ownerWorkload || '',
            container: selectedContainer || activePod.containers[0]?.name || '',
          }
        : {}),
      tailLines,
      sinceSeconds,
      previous,
    })
    k8sHistoryRef.current = next
    setK8sHistory(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasBuildToolPerm,
    previous,
    selectedConfigId,
    selectedContainer,
    selectedEnvId,
    selectedNamespace,
    selectedPodName,
    sinceSeconds,
    sourceMode,
    tailLines,
    user?.uid,
  ])

  useEffect(() => {
    if (!activePod) {
      setSelectedContainer('')
      return
    }
    const all = [...activePod.initContainers, ...activePod.containers]
    if (!all.some((c) => c.name === selectedContainer)) {
      setSelectedContainer(activePod.containers[0]?.name || all[0]?.name || '')
    }
  }, [activePod, selectedContainer])

  const handleRefreshPods = useCallback(async () => {
    if (!transport || !selectedConfigId || !selectedEnvId) return
    const seq = ++podsFetchSeqRef.current
    setLoadingPods(true)
    setPodsError(null)
    try {
      const res = await listK8sPods(transport, {
        cloudK8sRef: { configId: selectedConfigId, envId: selectedEnvId },
        ...(selectedNamespace ? { namespace: selectedNamespace } : {}),
      })
      if (seq !== podsFetchSeqRef.current) return
      const nextPods = res.pods || []
      setPods(nextPods)
      setResolvedNamespace(res.namespace || '')
      if (res.namespaces?.length) {
        setNamespaces((prev) => Array.from(new Set([...prev, ...res.namespaces])).sort())
      }

      const pending = pendingPodHintRef.current
      const activeTargets = k8sHistory.recentTargets.filter(
        (t) => t.configId === selectedConfigId && t.envId === selectedEnvId,
      )
      const recentPodNames = activeTargets.map((t) => t.podName).filter(Boolean)
      const recentWorkloads = activeTargets.map((t) => t.workload).filter(Boolean)

      const { pod: chosen, matchedBy } = resolvePreferredPod(nextPods, {
        podName: pending?.podName || selectedPodName,
        workload: pending?.workload,
        recentPodNames,
        recentWorkloads,
        pinnedWorkloads: k8sHistory.pinnedWorkloads,
      })

      if (chosen) {
        setSelectedPodName(chosen.name)
        const allContainers = [...chosen.initContainers, ...chosen.containers]
        if (pending?.container && allContainers.some((c) => c.name === pending.container)) {
          setSelectedContainer(pending.container)
        }
        if (
          pending?.autoNotifyFallback &&
          matchedBy === 'workload' &&
          pending.podName &&
          chosen.name !== pending.podName
        ) {
          toast(`Pod cũ đã restart — tự động chọn pod mới: ${chosen.name}`, { icon: 'ℹ️' })
        }
      } else {
        setSelectedPodName('')
        setSelectedContainer('')
      }
      pendingPodHintRef.current = null
    } catch (err) {
      if (seq !== podsFetchSeqRef.current) return
      const msg = (err as Error).message
      if (err instanceof K8sLogAgentError && err.code === 'AGENT_UPGRADE_REQUIRED') {
        setNeedsAgentUpgrade(true)
      }
      setPodsError(msg)
    } finally {
      if (seq === podsFetchSeqRef.current) setLoadingPods(false)
    }
  }, [k8sHistory.pinnedWorkloads, k8sHistory.recentTargets, selectedConfigId, selectedEnvId, selectedNamespace, selectedPodName, transport])

  // Auto-load pods when transport, config, env, or namespace changes in k8s mode
  useEffect(() => {
    if (sourceMode !== 'k8s' || !transport || !selectedConfigId || !selectedEnvId) return
    const key = `${selectedConfigId}::${selectedEnvId}::${selectedNamespace}::${transport.kind}`
    if (didAutoFetchPodsRef.current === key) return
    didAutoFetchPodsRef.current = key
    void handleRefreshPods()
  }, [handleRefreshPods, selectedConfigId, selectedEnvId, selectedNamespace, sourceMode, transport])

  const handleLoadEvents = useCallback(
    async (podOverride?: K8sPodSummary) => {
      const targetPod = podOverride ?? activePod
      if (!transport || !selectedConfigId || !selectedEnvId || !targetPod) return
      const allContainers = [...targetPod.initContainers, ...targetPod.containers]
      const targetContainer =
        podOverride && podOverride.name !== selectedPodName
          ? targetPod.containers[0]?.name || allContainers[0]?.name || ''
          : selectedContainer
      if (podOverride && podOverride.name !== selectedPodName) {
        stopActiveStream()
        setSelectedPodName(podOverride.name)
        setSelectedContainer(targetContainer)
        setEvents([])
      }
      recordTargetForPod(targetPod, targetContainer)
      setLoadingEvents(true)
      try {
        const res = await fetchK8sPodEvents(
          transport,
          {
            cloudK8sRef: { configId: selectedConfigId, envId: selectedEnvId },
            namespace: targetPod.namespace || selectedNamespace || 'default',
          },
          targetPod.name,
        )
        setEvents(res.events || [])
        toast.success(`Đã tải ${res.events?.length ?? 0} K8s events`)
      } catch (err) {
        toast.error((err as Error).message)
      } finally {
        setLoadingEvents(false)
      }
    },
    [
      activePod,
      recordTargetForPod,
      selectedConfigId,
      selectedContainer,
      selectedEnvId,
      selectedNamespace,
      selectedPodName,
      stopActiveStream,
      transport,
    ],
  )

  const runLogStream = useCallback(
    (follow: boolean, podOverride?: K8sPodSummary) => {
      const targetPod = podOverride ?? activePod
      if (!transport || !selectedConfigId || !selectedEnvId || !targetPod) return
      const allContainers = [...targetPod.initContainers, ...targetPod.containers]
      const targetContainer =
        podOverride && podOverride.name !== selectedPodName
          ? targetPod.containers[0]?.name || allContainers[0]?.name || ''
          : selectedContainer
      if (podOverride && podOverride.name !== selectedPodName) {
        setSelectedPodName(podOverride.name)
        setSelectedContainer(targetContainer)
        setEvents([])
      }
      recordTargetForPod(targetPod, targetContainer)
      stopActiveStream()
      rawBufferRef.current = ''
      setRawText('')
      setTruncatedNotice(false)
      setRawLineCount(0)
      setSelectedClusterFp(null)
      setFocusEntryId(null)
      setPasteDraftOpen(false)
      setSourceLabel(`${targetPod.namespace}/${targetPod.name}${targetContainer ? ` (${targetContainer})` : ''}`)
      setStreaming(true)

      const scheduleFlush = () => {
        if (flushTimerRef.current !== null) return
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null
          const capped = capRawLines(rawBufferRef.current)
          rawBufferRef.current = capped.text
          setRawText(capped.text)
          setRawLineCount(capped.lineCount)
          setTruncatedNotice(capped.truncated)
        }, 120)
      }

      activeStreamRef.current = startK8sPodLogs(
        transport,
        {
          cloudK8sRef: { configId: selectedConfigId, envId: selectedEnvId },
          namespace: targetPod.namespace || selectedNamespace || 'default',
        },
        {
          pod: targetPod.name,
          container: targetContainer || undefined,
          tailLines,
          ...(sinceSeconds > 0 ? { sinceSeconds } : {}),
          previous,
          follow,
        },
        {
          onChunk: (chunk) => {
            rawBufferRef.current += chunk
            scheduleFlush()
          },
          onEnd: (info) => {
            if (flushTimerRef.current !== null) {
              window.clearTimeout(flushTimerRef.current)
              flushTimerRef.current = null
            }
            const capped = capRawLines(rawBufferRef.current)
            rawBufferRef.current = capped.text
            setRawText(capped.text)
            setRawLineCount(capped.lineCount)
            setTruncatedNotice(capped.truncated)
            setStreaming(false)
            activeStreamRef.current = null
            if (!info.ok && info.error) {
              toast.error(info.error)
            }
          },
          onError: (err) => {
            setStreaming(false)
            activeStreamRef.current = null
            if (err instanceof K8sLogAgentError && err.code === 'AGENT_UPGRADE_REQUIRED') {
              setNeedsAgentUpgrade(true)
            }
            toast.error(err.message)
          },
        },
      )
    },
    [
      activePod,
      capRawLines,
      previous,
      rawBufferRef,
      recordTargetForPod,
      selectedConfigId,
      selectedContainer,
      selectedEnvId,
      selectedNamespace,
      selectedPodName,
      setFocusEntryId,
      setPasteDraftOpen,
      setRawLineCount,
      setRawText,
      setSelectedClusterFp,
      setSourceLabel,
      setTruncatedNotice,
      sinceSeconds,
      stopActiveStream,
      tailLines,
      transport,
    ],
  )

  const handleSelectRecentTarget = useCallback(
    (target: RecentK8sLogTarget) => {
      stopActiveStream()
      const hint = {
        podName: target.podName,
        workload: target.workload,
        container: target.container,
        autoNotifyFallback: true,
      }
      pendingPodHintRef.current = hint

      const sameTargetScope =
        target.configId === selectedConfigId &&
        target.envId === selectedEnvId &&
        target.namespace === selectedNamespace

      if (sameTargetScope && pods.length > 0) {
        const { pod: chosen, matchedBy } = resolvePreferredPod(pods, {
          podName: target.podName,
          workload: target.workload,
        })
        if (chosen && (matchedBy === 'exact' || matchedBy === 'workload')) {
          setSelectedPodName(chosen.name)
          setEvents([])
          const allContainers = [...chosen.initContainers, ...chosen.containers]
          const nextContainer =
            target.container && allContainers.some((c) => c.name === target.container)
              ? target.container
              : chosen.containers[0]?.name || allContainers[0]?.name || ''
          setSelectedContainer(nextContainer)
          recordTargetForPod(chosen, nextContainer)
          pendingPodHintRef.current = null
          if (matchedBy === 'workload' && target.podName && chosen.name !== target.podName) {
            toast(`Pod cũ đã restart — tự động chọn pod mới: ${chosen.name}`, { icon: 'ℹ️' })
          }
          return
        }
        void handleRefreshPods()
        return
      }

      const configOrEnvChanged =
        target.configId !== selectedConfigId || target.envId !== selectedEnvId
      if (configOrEnvChanged) {
        setNamespaces([])
        setResolvedNamespace('')
      }
      setPods([])
      setSelectedPodName('')
      setSelectedContainer('')
      setEvents([])
      setPodsError(null)
      setSelectedConfigId(target.configId)
      setSelectedEnvId(target.envId)
      setSelectedNamespace(target.namespace)
      didAutoFetchPodsRef.current = ''
    },
    [
      handleRefreshPods,
      pods,
      recordTargetForPod,
      selectedConfigId,
      selectedEnvId,
      selectedNamespace,
      stopActiveStream,
    ],
  )

  const sourceMeta: LogSourceMeta = useMemo(() => {
    if (sourceMode === 'k8s' && activePod) {
      const containerObj = activePod.containers.find((c) => c.name === selectedContainer)
      return {
        mode: 'k8s',
        label: sourceLabel,
        configId: selectedConfigId,
        envId: selectedEnvId,
        namespace: activePod.namespace,
        pod: activePod.name,
        container: selectedContainer || undefined,
        image: containerObj?.image,
        podStatus: activePod.statusReason,
        restarts: activePod.restarts,
        lastTerminationReason: containerObj?.lastTerminationReason || undefined,
        events,
      }
    }
    return {
      mode: 'paste',
      label: sourceLabel,
    }
  }, [activePod, events, selectedConfigId, selectedContainer, selectedEnvId, sourceLabel, sourceMode])

  const connDotClass =
    transportMode === 'local'
      ? 'bg-emerald-500'
      : transportMode === 'cloud-relay'
        ? 'bg-sky-500'
        : 'bg-amber-500'

  const connAgentShort =
    transportMode === 'local'
      ? `Local${localAgentHealth.version ? ` v${localAgentHealth.version.split('.').slice(0, 2).join('.')}` : ''}`
      : transportMode === 'cloud-relay'
        ? activeRelayAgent?.machineName || 'Relay'
        : 'Offline'

  const connConfigShort = selectedConfigId
    ? configLabelById[selectedConfigId] || selectedConfigId.slice(0, 8)
    : 'Chọn config'

  const connNsShort = selectedNamespace || resolvedNamespace || 'default ns'

  return {
    k8sHistory,
    commitK8sHistory,
    selectedConfigId,
    selectedEnvId,
    envOptions,
    onlineAgents,
    selectedRelayProfileId,
    setSelectedRelayProfileId,
    localAgentHealth,
    setLocalAgentHealth,
    needsAgentUpgrade,
    selectedNamespace,
    resolvedNamespace,
    pods,
    selectedPodName,
    setSelectedPodName,
    selectedContainer,
    setSelectedContainer,
    tailLines,
    setTailLines,
    sinceSeconds,
    setSinceSeconds,
    previous,
    setPrevious,
    loadingPods,
    loadingEvents,
    podsError,
    events,
    setEvents,
    streaming,
    activePod,
    activeRecentTargetId,
    activeRelayAgent,
    groupedConfigOptions,
    groupedNamespaceOptions,
    transportMode,
    sourceMeta,
    connDotClass,
    connAgentShort,
    connConfigShort,
    connNsShort,
    connectLocal,
    stopActiveStream,
    handleSelectConfigId,
    handleSelectEnvId,
    handleSelectNamespace,
    handleRefreshPods,
    handleLoadEvents,
    runLogStream,
    handleSelectRecentTarget,
    recordTargetForPod,
    resetAutoFetchPods: () => {
      didAutoFetchPodsRef.current = ''
    },
  }
}
