import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  FileText,
  FlaskConical,
  Server,
  Sparkles,
  Upload,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import {
  FREE_AI_MODEL_OPTIONS,
  getAiConfig,
  type AiModelInfo,
  type AiProvider,
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import {
  fetchBuildBootstrap,
  getCachedBuildBootstrap,
  type CloudK8sConfigMeta,
  type OnlinePcAgent,
} from '@/tools/build/buildApiClient'
import { connectBuildHub } from '@/tools/build/buildHubSocket'
import {
  connectOrAutoPairAgent,
  downloadWindowsOneClickInstaller,
  getActiveProfile,
  loadBuildToolStore,
} from '@/tools/build/localBuildAgentClient'
import { listRooms, sendMessage } from '@/tools/chat/chatService'
import type { ChatRoom } from '@/tools/chat/types'
import { createNote } from '@/tools/notes/services/noteService'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { isBuildTemplateNote } from '@/tools/build/buildNoteParser'
import {
  clusterLogErrors,
  filterLogEntries,
  parseRawLogText,
} from './logParser'
import {
  buildAiLogContextPayload,
  formatDiagnosisToJiraMarkdown,
  formatDiagnosisToNoteHtml,
} from './logPromptBuilder'
import {
  analyzeLogsWithAi,
  askLogFollowUp,
  loadRecentLogAnalyses,
  saveRecentLogAnalysis,
  type FollowUpMessage,
} from './logAiService'
import {
  K8sLogAgentError,
  fetchK8sPodEvents,
  isAgentVersionAtLeast,
  listK8sPods,
  startK8sPodLogs,
  type K8sLogTransport,
} from './k8sLogClient'
import {
  addPinnedWorkload,
  clearRecentK8sTargets,
  findPinRank,
  loadK8sPickerHistory,
  makeEnvHistoryKey,
  makeRecentTargetId,
  recordRecentK8sTarget,
  removeRecentK8sTarget,
  resetPinnedWorkloadsToDefault,
  resolvePreferredPod,
  saveLastK8sPickerState,
  setShowOnlyPinnedPods,
  togglePinnedWorkload,
  type K8sPickerHistoryStore,
  type RecentK8sLogTarget,
} from './k8sPickerHistory'
import K8sPodPickerBar from './components/K8sPodPickerBar'
import LogViewerPanel from './components/LogViewerPanel'
import AiDiagnosisDrawer, { makeModelKey } from './components/AiDiagnosisDrawer'
import type {
  AiLogDiagnosis,
  ErrorCluster,
  K8sPodEventDto,
  K8sPodSummary,
  LogLevel,
  LogSourceMeta,
} from './types'

const MAX_LOG_RAW_LINES = 10_000
const MAX_DROP_FILE_BYTES = 10 * 1024 * 1024
const APP_PKG_STORAGE_KEY = 'tool_logs_app_pkg_v1'
const DEFAULT_LEVELS: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'UNKNOWN']

const DEMO_JAVA_ORACLE_LOG = `2026-12-26T03:12:00.100Z 2026-12-26 10:12:00.100  INFO 1 --- [http-nio-8080-exec-1] c.v.health : GET /actuator/health 200 OK kube-probe/1.28
2026-12-26T03:12:01.020Z 2026-12-26 10:12:01.020  INFO 1 --- [http-nio-8080-exec-5] c.v.o.OrderController : POST /api/v1/orders Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMSJ9.abc123def456
2026-12-26T03:12:01.410Z 2026-12-26 10:12:01.410 DEBUG 1 --- [http-nio-8080-exec-5] o.h.SQL : update inventory set qty = qty - 1 where sku_id = 40219
2026-12-26T03:12:04.512Z 2026-12-26 10:12:04.512  WARN 1 --- [http-nio-8080-exec-5] c.z.h.pool.ProxyConnection : HikariPool-1 - Connection jdbc:oracle:thin:app_order/MyDbPass2026@oracle-sit:1521/ORCL slow query 3092ms
2026-12-26T03:12:04.600Z 2026-12-26 10:12:04.600 ERROR 1 --- [http-nio-8080-exec-5] c.v.o.OrderService : Failed to commit order id=991823 req=550e8400-e29b-41d4-a716-446655440001
org.springframework.web.util.NestedServletException: Request processing failed
\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:897)
\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:162)
\tat com.viettel.order.OrderController.create(OrderController.java:74)
\tat com.viettel.order.OrderService.saveOrder(OrderService.java:142)
Caused by: java.sql.SQLException: ORA-00060: deadlock detected while waiting for resource
\tat oracle.jdbc.driver.T4CTTIoer11.processError(T4CTTIoer11.java:509)
\tat com.viettel.order.OrderRepo.updateInventory(OrderRepo.java:88)
2026-12-26T03:12:06.100Z 2026-12-26 10:12:06.100 ERROR 1 --- [http-nio-8080-exec-8] c.v.o.OrderService : Failed to commit order id=991829 req=550e8400-e29b-41d4-a716-446655440009
org.springframework.web.util.NestedServletException: Request processing failed
\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:897)
\tat com.viettel.order.OrderController.create(OrderController.java:74)
\tat com.viettel.order.OrderService.saveOrder(OrderService.java:142)
Caused by: java.sql.SQLException: ORA-00060: deadlock detected while waiting for resource
\tat oracle.jdbc.driver.T4CTTIoer11.processError(T4CTTIoer11.java:509)
\tat com.viettel.order.OrderRepo.updateInventory(OrderRepo.java:88)
2026-12-26T03:12:08.200Z 2026-12-26 10:12:08.200  INFO 1 --- [http-nio-8080-exec-1] c.v.health : GET /actuator/prometheus 200 OK`

function capRawLines(text: string): { text: string; lineCount: number; truncated: boolean } {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  if (lines.length <= MAX_LOG_RAW_LINES) {
    return { text, lineCount: lines.length, truncated: false }
  }
  return {
    text: lines.slice(lines.length - MAX_LOG_RAW_LINES).join('\n'),
    lineCount: MAX_LOG_RAW_LINES,
    truncated: true,
  }
}

export default function LogAnalyzerPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const [searchParams] = useSearchParams()
  const storeNotes = useNoteStore((s) => s.notes)

  const hasAiPerm = hasFeaturePermission(user, 'ai')
  const hasBuildToolPerm = hasFeaturePermission(user, 'buildTool')

  const hasUrlK8sParams = Boolean(searchParams.get('configId') || searchParams.get('envId'))
  const initialHistoryRef = useRef<K8sPickerHistoryStore | null>(null)
  if (initialHistoryRef.current === null) {
    initialHistoryRef.current = loadK8sPickerHistory(user?.uid)
  }
  const initialHistory = initialHistoryRef.current
  const initialLastState = !hasUrlK8sParams && hasBuildToolPerm ? initialHistory.lastState : null

  const [sourceMode, setSourceMode] = useState<'paste' | 'k8s'>(() => {
    if (hasUrlK8sParams && hasBuildToolPerm) return 'k8s'
    if (initialLastState?.sourceMode === 'k8s' && hasBuildToolPerm) return 'k8s'
    return 'paste'
  })
  const [mobilePane, setMobilePane] = useState<'logs' | 'ai'>('logs')

  // Raw log state
  const [rawText, setRawText] = useState('')
  const [sourceLabel, setSourceLabel] = useState('Log dán thủ công')
  const [pasteDraftOpen, setPasteDraftOpen] = useState(true)
  const [truncatedNotice, setTruncatedNotice] = useState(false)
  const [rawLineCount, setRawLineCount] = useState(0)
  const [draggingFile, setDraggingFile] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Filters
  const [activeLevels, setActiveLevels] = useState<Set<LogLevel>>(() => new Set(DEFAULT_LEVELS))
  const [search, setSearch] = useState('')
  const [useRegex, setUseRegex] = useState(false)
  const [hideNoise, setHideNoise] = useState(true)
  const [foldFramework, setFoldFramework] = useState(true)
  const [appPackagePrefix, setAppPackagePrefix] = useState(() => {
    try {
      return localStorage.getItem(APP_PKG_STORAGE_KEY) ?? 'com.viettel'
    } catch {
      return 'com.viettel'
    }
  })
  const [selectedClusterFp, setSelectedClusterFp] = useState<string | null>(null)
  const [focusEntryId, setFocusEntryId] = useState<number | null>(null)

  // K8s state & history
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
  const rawBufferRef = useRef('')
  const flushTimerRef = useRef<number | null>(null)
  const podsFetchSeqRef = useRef(0)
  const didHydrateHistoryUidRef = useRef<string>(user?.uid || 'anon')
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

  // AI state
  const [modelOptions, setModelOptions] = useState<AiModelInfo[]>(() =>
    FREE_AI_MODEL_OPTIONS.map((m) => ({
      id: m.value,
      label: m.label,
      provider: m.provider,
      free: m.free,
      modalities: m.modalities,
    })),
  )
  const [selectedModelKey, setSelectedModelKey] = useState(
    makeModelKey('cloudflare', FREE_AI_MODEL_OPTIONS[0].value),
  )
  const [userQuestion, setUserQuestion] = useState('')
  const [analyzing, setAnalyzing] = useState(false)
  const [diagnosis, setDiagnosis] = useState<AiLogDiagnosis | null>(null)
  const [followUpHistory, setFollowUpHistory] = useState<FollowUpMessage[]>([])
  const [askingFollowUp, setAskingFollowUp] = useState(false)
  const [recentAnalyses, setRecentAnalyses] = useState<AiLogDiagnosis[]>(() =>
    loadRecentLogAnalyses(user?.uid),
  )
  const [savingNote, setSavingNote] = useState(false)
  const [chatRooms, setChatRooms] = useState<ChatRoom[]>([])
  const [sendingChat, setSendingChat] = useState(false)

  // Load notes if needed for template labels
  useEffect(() => {
    if (!user || !hasBuildToolPerm) return
    const st = useNoteStore.getState()
    if (!st.unsub) st.subscribe(user.uid, user.email)
  }, [hasBuildToolPerm, user])

  // Persist app package prefix
  useEffect(() => {
    try {
      localStorage.setItem(APP_PKG_STORAGE_KEY, appPackagePrefix)
    } catch { /* ignore */ }
  }, [appPackagePrefix])

  // Load AI config & models
  useEffect(() => {
    if (!hasAiPerm) return
    let cancelled = false
    void getAiConfig()
      .then((cfg) => {
        if (cancelled) return
        const base: AiModelInfo[] = FREE_AI_MODEL_OPTIONS.map((m) => ({
          id: m.value,
          label: m.label,
          provider: m.provider,
          free: m.free,
          modalities: m.modalities,
        }))
        const merged = [...base]
        for (const m of cfg.enabledModels ?? []) {
          if (!merged.some((x) => x.provider === m.provider && x.id === m.id)) {
            merged.push(m)
          }
        }
        setModelOptions(merged)
        const preferred =
          merged.find((m) => m.id.includes('qwen2.5-coder')) ??
          merged.find((m) => m.provider === cfg.provider && m.id === cfg.model) ??
          merged[0]
        if (preferred) setSelectedModelKey(makeModelKey(preferred.provider, preferred.id))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [hasAiPerm])

  // Refresh recent analyses & K8s history on user switch
  useEffect(() => {
    setRecentAnalyses(loadRecentLogAnalyses(user?.uid))
    const nextUid = user?.uid || 'anon'
    if (didHydrateHistoryUidRef.current === nextUid) return
    didHydrateHistoryUidRef.current = nextUid
    const loaded = loadK8sPickerHistory(user?.uid)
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
  }, [hasBuildToolPerm, hasUrlK8sParams, user?.uid])

  // Load Build Tool K8s configs + Hub WS when user has buildTool permission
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

  useEffect(() => {
    if (!user || !hasBuildToolPerm) return
    let cancelled = false

    const applyConfigs = (configs: CloudK8sConfigMeta[]) => {
      setK8sConfigs(configs)
      setSelectedConfigId((prev) =>
        prev && configs.some((c) => c.configId === prev) ? prev : configs[0]?.configId || '',
      )
    }

    void getCachedBuildBootstrap(user.uid).then((cached) => {
      if (!cancelled && cached) applyConfigs(cached.k8sConfigs || [])
    })
    void fetchBuildBootstrap(user.uid)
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
    const store = loadBuildToolStore(user.uid)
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

    const unsubHub = connectBuildHub(user.uid, {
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
  }, [hasBuildToolPerm, user])

  // Stop active stream on unmount / unload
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
  const didAutoFetchPodsRef = useRef('')
  useEffect(() => {
    if (sourceMode !== 'k8s' || !transport || !selectedConfigId || !selectedEnvId) return
    const key = `${selectedConfigId}::${selectedEnvId}::${selectedNamespace}::${transport.kind}`
    if (didAutoFetchPodsRef.current === key) return
    didAutoFetchPodsRef.current = key
    void handleRefreshPods()
  }, [handleRefreshPods, selectedConfigId, selectedEnvId, selectedNamespace, sourceMode, transport])

  const handleLoadEvents = useCallback(async () => {
    if (!transport || !selectedConfigId || !selectedEnvId || !activePod) return
    recordTargetForPod(activePod)
    setLoadingEvents(true)
    try {
      const res = await fetchK8sPodEvents(
        transport,
        {
          cloudK8sRef: { configId: selectedConfigId, envId: selectedEnvId },
          namespace: activePod.namespace || selectedNamespace || 'default',
        },
        activePod.name,
      )
      setEvents(res.events || [])
      toast.success(`Đã tải ${res.events?.length ?? 0} K8s events`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setLoadingEvents(false)
    }
  }, [activePod, recordTargetForPod, selectedConfigId, selectedEnvId, selectedNamespace, transport])

  const runLogStream = useCallback(
    (follow: boolean) => {
      if (!transport || !selectedConfigId || !selectedEnvId || !activePod) return
      recordTargetForPod(activePod)
      stopActiveStream()
      rawBufferRef.current = ''
      setRawText('')
      setTruncatedNotice(false)
      setRawLineCount(0)
      setSelectedClusterFp(null)
      setFocusEntryId(null)
      setPasteDraftOpen(false)
      setSourceLabel(`${activePod.namespace}/${activePod.name}${selectedContainer ? ` (${selectedContainer})` : ''}`)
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
          namespace: activePod.namespace || selectedNamespace || 'default',
        },
        {
          pod: activePod.name,
          container: selectedContainer || undefined,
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
      previous,
      recordTargetForPod,
      selectedConfigId,
      selectedContainer,
      selectedEnvId,
      selectedNamespace,
      sinceSeconds,
      stopActiveStream,
      tailLines,
      transport,
    ],
  )

  const appPrefixes = useMemo(
    () => appPackagePrefix.split(',').map((s) => s.trim()).filter(Boolean),
    [appPackagePrefix],
  )

  const entries = useMemo(
    () => parseRawLogText(rawText, { appPackagePrefixes: appPrefixes, maxEntries: MAX_LOG_RAW_LINES }),
    [appPrefixes, rawText],
  )

  const clusters = useMemo(() => clusterLogErrors(entries), [entries])

  const { entries: filteredEntries, regexError } = useMemo(
    () =>
      filterLogEntries(entries, {
        levels: activeLevels,
        search,
        useRegex,
        hideNoise,
        onlyClusterFingerprint: selectedClusterFp,
      }),
    [activeLevels, entries, hideNoise, search, selectedClusterFp, useRegex],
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

  const aiContext = useMemo(
    () =>
      buildAiLogContextPayload({
        entries,
        clusters,
        focusClusterFingerprint: selectedClusterFp,
        focusEntryId,
        sourceMeta,
        userQuestion,
        appPackagePrefixes: appPrefixes,
      }),
    [appPrefixes, clusters, entries, focusEntryId, selectedClusterFp, sourceMeta, userQuestion],
  )

  const focusLabel = useMemo(() => {
    if (focusEntryId !== null) {
      const e = entries.find((x) => x.id === focusEntryId)
      return e ? `Dòng L${e.lineStart}: ${e.rootException || e.message.slice(0, 50)}` : null
    }
    if (selectedClusterFp) {
      const c = clusters.find((x) => x.fingerprint === selectedClusterFp)
      return c ? `Cụm ×${c.count}: ${c.title}` : null
    }
    return null
  }, [clusters, entries, focusEntryId, selectedClusterFp])

  function handleApplyRawText(next: string, label: string) {
    const capped = capRawLines(next)
    rawBufferRef.current = capped.text
    setRawText(capped.text)
    setRawLineCount(capped.lineCount)
    setTruncatedNotice(capped.truncated)
    setSourceLabel(label)
    setSelectedClusterFp(null)
    setFocusEntryId(null)
    if (next.trim()) setPasteDraftOpen(false)
  }

  function handleFilePicked(file: File | undefined) {
    if (!file) return
    if (file.size > MAX_DROP_FILE_BYTES) {
      toast.error('File vượt quá giới hạn 10 MB.')
      return
    }
    void file.text().then((text) => {
      handleApplyRawText(text, file.name)
      toast.success(`Đã nạp ${file.name}`)
    })
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDraggingFile(false)
    const file = e.dataTransfer.files?.[0]
    handleFilePicked(file)
  }

  async function handleRunAnalysis(overrideFocus?: { clusterFp?: string | null; entryId?: number | null }) {
    if (!hasAiPerm) {
      toast.error('Bạn chưa có quyền sử dụng Trợ lý AI.')
      return
    }
    const ctx = overrideFocus
      ? buildAiLogContextPayload({
          entries,
          clusters,
          focusClusterFingerprint: overrideFocus.clusterFp ?? null,
          focusEntryId: overrideFocus.entryId ?? null,
          sourceMeta,
          userQuestion,
          appPackagePrefixes: appPrefixes,
        })
      : aiContext

    if (!ctx.promptText.trim()) {
      toast.error('Hãy dán hoặc tải log trước khi phân tích.')
      return
    }

    const [provRaw, ...idParts] = selectedModelKey.split('::')
    const provider = (provRaw || 'cloudflare') as AiProvider
    const model = idParts.join('::')

    setAnalyzing(true)
    setMobilePane('ai')
    try {
      const result = await analyzeLogsWithAi({
        promptText: ctx.promptText,
        redactedCount: ctx.redaction.redactedCount,
        sourceLabel: sourceMeta.label,
        provider,
        model,
      })
      setDiagnosis(result)
      setFollowUpHistory([])
      setRecentAnalyses(saveRecentLogAnalysis(user?.uid, result))
      toast.success('Đã phân tích xong!')
    } catch (err) {
      toast.error(`Lỗi phân tích AI: ${(err as Error).message}`)
    } finally {
      setAnalyzing(false)
    }
  }

  async function handleAskFollowUp(question: string) {
    if (!diagnosis) return
    const [provRaw, ...idParts] = selectedModelKey.split('::')
    const provider = (provRaw || 'cloudflare') as AiProvider
    const model = idParts.join('::')

    setAskingFollowUp(true)
    setFollowUpHistory((prev) => [...prev, { role: 'user', content: question }])
    try {
      const reply = await askLogFollowUp({
        diagnosis,
        redactedContext: aiContext.promptText,
        history: followUpHistory,
        question,
        provider,
        model,
      })
      setFollowUpHistory((prev) => [...prev, { role: 'assistant', content: reply }])
    } catch (err) {
      toast.error(`Lỗi hỏi tiếp: ${(err as Error).message}`)
    } finally {
      setAskingFollowUp(false)
    }
  }

  async function handleSaveToNote() {
    if (!user || !diagnosis) return
    setSavingNote(true)
    try {
      const html = formatDiagnosisToNoteHtml(diagnosis, sourceMeta, aiContext.promptText)
      const noteId = await createNote(user.uid, {
        title: `[Incident] ${diagnosis.title}`,
        content: html,
        tags: ['incident', 'k8s-log', diagnosis.category.toLowerCase()],
      })
      toast.success(
        <span>
          Đã lưu Incident Report vào Notes.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              setEditingNoteId(noteId)
              navigate('/tools/notes')
            }}
          >
            Mở ngay
          </button>
        </span>,
        { duration: 5000 },
      )
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingNote(false)
    }
  }

  function handleLoadChatRooms() {
    void listRooms()
      .then((rooms) => setChatRooms(rooms))
      .catch((err) => toast.error((err as Error).message))
  }

  async function handleSendToChat(roomId: string) {
    if (!diagnosis) return
    setSendingChat(true)
    try {
      const md = formatDiagnosisToJiraMarkdown(diagnosis, sourceMeta)
      await sendMessage(roomId, { text: md })
      toast.success('Đã gửi cảnh báo vào phòng Chat!')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSendingChat(false)
    }
  }

  function handleCopyJiraMarkdown() {
    if (!diagnosis) return
    const md = formatDiagnosisToJiraMarkdown(diagnosis, sourceMeta, aiContext.promptText)
    void navigator.clipboard.writeText(md).then(
      () => toast.success('Đã copy Markdown chuẩn Jira!'),
      () => toast.error('Không thể copy'),
    )
  }

  function handleDownloadLog() {
    if (!rawText) return
    const blob = new Blob([rawText], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(activePod?.name || 'analyzed').replace(/[^a-zA-Z0-9._-]/g, '_')}.log`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3 sm:p-4"
      onDragOver={(e) => {
        e.preventDefault()
        setDraggingFile(true)
      }}
      onDragLeave={() => setDraggingFile(false)}
      onDrop={handleDrop}
    >
      {/* Top Header & Source Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-card/85 px-3.5 py-2.5 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/85">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Sparkles size={18} />
          </div>
          <div>
            <h1 className="text-base font-semibold leading-tight text-ink dark:text-gray-100">
              K8s Pod Log &amp; Stack Trace Analyzer AI
            </h1>
            <p className="text-[11px] text-ink-muted">
              Gộp multi-line Java/Oracle, ẩn secret tự động, gom cụm lỗi trùng &amp; chẩn đoán bằng AI
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-hairline bg-canvas p-0.5 text-xs dark:border-gray-700 dark:bg-dark">
            <button
              type="button"
              onClick={() => setSourceMode('paste')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition',
                sourceMode === 'paste'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <FileText size={13} /> Dán / Thả file
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('k8s')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition',
                sourceMode === 'k8s'
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <Server size={13} /> Live K8s Pod
            </button>
          </div>

          {sourceMode === 'paste' && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".log,.txt,.out,.json,text/*"
                className="hidden"
                onChange={(e) => {
                  handleFilePicked(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/50 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              >
                <Upload size={13} /> Mở file .log
              </button>
              <button
                type="button"
                onClick={() => {
                  handleApplyRawText(DEMO_JAVA_ORACLE_LOG, 'Demo: Spring Boot + Oracle ORA-00060')
                  toast.success('Đã nạp log mẫu!')
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary transition hover:bg-primary/20"
              >
                <FlaskConical size={13} /> Log mẫu
              </button>
              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPasteDraftOpen((o) => !o)}
                  className="rounded-lg border border-hairline px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink dark:border-gray-700"
                >
                  {pasteDraftOpen ? 'Ẩn ô dán' : 'Sửa log dán'}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* K8s Pod Picker */}
      {sourceMode === 'k8s' && (
        <K8sPodPickerBar
          hasBuildToolPerm={hasBuildToolPerm}
          configOptions={configOptions}
          envCountsByConfig={envCountsByConfig}
          selectedConfigId={selectedConfigId}
          onSelectConfigId={(id) => {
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
          }}
          envOptions={envOptions}
          selectedEnvId={selectedEnvId}
          onSelectEnvId={(envId) => {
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
          }}
          transportMode={transportMode}
          localAgentConnected={localAgentHealth.connected}
          localAgentVersion={localAgentHealth.version}
          onlineAgents={onlineAgents}
          selectedRelayProfileId={selectedRelayProfileId}
          onSelectRelayProfileId={(pid) => {
            setLocalAgentHealth((p) => ({ ...p, connected: false }))
            setSelectedRelayProfileId(pid)
            didAutoFetchPodsRef.current = ''
          }}
          onConnectLocalAgent={() => void connectLocal()}
          onUpgradeAgent={() => {
            void downloadWindowsOneClickInstaller().catch((err) => toast.error((err as Error).message))
          }}
          needsAgentUpgrade={needsAgentUpgrade}
          namespaces={namespaces}
          selectedNamespace={selectedNamespace}
          resolvedNamespace={resolvedNamespace}
          onSelectNamespace={(ns) => {
            if (ns === selectedNamespace) return
            stopActiveStream()
            setSelectedNamespace(ns)
            setEvents([])
            setPodsError(null)
          }}
          pods={pods}
          selectedPodName={selectedPodName}
          onSelectPodName={(name) => {
            stopActiveStream()
            setSelectedPodName(name)
            setEvents([])
            const hit = pods.find((p) => p.name === name)
            if (hit) recordTargetForPod(hit)
          }}
          selectedContainer={selectedContainer}
          onSelectContainer={(cName) => {
            setSelectedContainer(cName)
            if (activePod) recordTargetForPod(activePod, cName)
          }}
          tailLines={tailLines}
          onChangeTailLines={setTailLines}
          sinceSeconds={sinceSeconds}
          onChangeSinceSeconds={setSinceSeconds}
          previous={previous}
          onTogglePrevious={setPrevious}
          loadingPods={loadingPods}
          loadingEvents={loadingEvents}
          streaming={streaming}
          podsError={podsError}
          onRefreshPods={() => void handleRefreshPods()}
          onFetchSnapshot={() => runLogStream(false)}
          onStartTail={() => runLogStream(true)}
          onStopTail={stopActiveStream}
          onLoadEvents={() => void handleLoadEvents()}
          recentTargets={k8sHistory.recentTargets}
          recentConfigIds={k8sHistory.recentConfigIds}
          recentNamespaces={recentNamespaces}
          activeRecentTargetId={activeRecentTargetId}
          onSelectRecentTarget={(target: RecentK8sLogTarget) => {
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
          }}
          onRemoveRecentTarget={(id) => {
            setK8sHistory(removeRecentK8sTarget(user?.uid, id))
          }}
          onClearRecentTargets={() => {
            setK8sHistory(clearRecentK8sTargets(user?.uid))
          }}
          pinnedWorkloads={k8sHistory.pinnedWorkloads}
          showOnlyPinnedPods={k8sHistory.showOnlyPinnedPods}
          onTogglePinWorkload={(wl) => {
            setK8sHistory(togglePinnedWorkload(user?.uid, wl))
          }}
          onAddPinWorkload={(wl) => {
            setK8sHistory(addPinnedWorkload(user?.uid, wl))
          }}
          onResetPinnedWorkloads={() => {
            setK8sHistory(resetPinnedWorkloadsToDefault(user?.uid))
            toast.success('Đã khôi phục 8 pod ghim mặc định')
          }}
          onToggleShowOnlyPinnedPods={(onlyPinned) => {
            setK8sHistory(setShowOnlyPinnedPods(user?.uid, onlyPinned))
            if (onlyPinned && !streaming && activePod && findPinRank(activePod, k8sHistory.pinnedWorkloads) < 0) {
              const firstPinned = pods
                .map((pod) => ({ pod, rank: findPinRank(pod, k8sHistory.pinnedWorkloads) }))
                .filter((x) => x.rank >= 0)
                .sort((a, b) => a.rank - b.rank || a.pod.name.localeCompare(b.pod.name))[0]?.pod
              if (firstPinned) {
                setSelectedPodName(firstPinned.name)
                setEvents([])
              }
            }
          }}
        />
      )}

      {/* Paste Box */}
      {sourceMode === 'paste' && (pasteDraftOpen || entries.length === 0) && (
        <div
          className={cn(
            'rounded-xl border border-dashed p-2.5 transition',
            draggingFile
              ? 'border-primary bg-primary/10'
              : 'border-hairline bg-canvas-card/70 dark:border-gray-700 dark:bg-dark-elevated/70',
          )}
        >
          <textarea
            value={rawText}
            onChange={(e) => {
              const capped = capRawLines(e.target.value)
              rawBufferRef.current = capped.text
              setRawText(capped.text)
              setRawLineCount(capped.lineCount)
              setTruncatedNotice(capped.truncated)
              setSourceLabel('Log dán thủ công')
            }}
            rows={entries.length > 0 ? 4 : 6}
            placeholder="Dán K8s pod log, Java/Spring stack trace, mã ORA-xxxxx, JSON log... hoặc kéo thả file .log / .txt (tối đa 10 MB) vào đây."
            className="w-full resize-y rounded-lg border border-hairline/70 bg-canvas p-2.5 font-mono text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="flex gap-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('logs')}
          className={cn(
            'flex-1 rounded-lg py-1.5 text-xs font-semibold transition',
            mobilePane === 'logs'
              ? 'bg-primary text-white'
              : 'border border-hairline bg-canvas-card text-ink-muted dark:border-gray-700 dark:bg-dark-elevated',
          )}
        >
          Logs ({filteredEntries.length})
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('ai')}
          className={cn(
            'flex-1 rounded-lg py-1.5 text-xs font-semibold transition',
            mobilePane === 'ai'
              ? 'bg-primary text-white'
              : 'border border-hairline bg-canvas-card text-ink-muted dark:border-gray-700 dark:bg-dark-elevated',
          )}
        >
          Phân tích AI
        </button>
      </div>

      {/* Main Responsive Split */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)]">
        <div className={cn('flex min-h-0 flex-col', mobilePane !== 'logs' && 'hidden lg:flex')}>
          <LogViewerPanel
            entries={entries}
            filteredEntries={filteredEntries}
            clusters={clusters}
            events={events}
            showEventsTab={sourceMode === 'k8s'}
            activeLevels={activeLevels}
            onToggleLevel={(lvl) => {
              setActiveLevels((prev) => {
                const next = new Set(prev)
                if (next.has(lvl)) next.delete(lvl)
                else next.add(lvl)
                return next
              })
            }}
            search={search}
            onChangeSearch={setSearch}
            useRegex={useRegex}
            onToggleRegex={() => setUseRegex((r) => !r)}
            regexError={regexError}
            hideNoise={hideNoise}
            onToggleHideNoise={() => setHideNoise((h) => !h)}
            foldFramework={foldFramework}
            onToggleFoldFramework={() => setFoldFramework((f) => !f)}
            appPackagePrefix={appPackagePrefix}
            onChangeAppPackagePrefix={setAppPackagePrefix}
            selectedClusterFp={selectedClusterFp}
            onSelectClusterFp={(fp) => {
              setSelectedClusterFp(fp)
              setFocusEntryId(null)
            }}
            truncatedNotice={truncatedNotice}
            rawLineCount={rawLineCount}
            onAnalyzeEntry={(entry) => {
              setFocusEntryId(entry.id)
              setSelectedClusterFp(null)
              void handleRunAnalysis({ entryId: entry.id })
            }}
            onAnalyzeCluster={(cluster: ErrorCluster) => {
              setSelectedClusterFp(cluster.fingerprint)
              setFocusEntryId(null)
              void handleRunAnalysis({ clusterFp: cluster.fingerprint })
            }}
            onDownloadLog={handleDownloadLog}
            onClearLog={() => {
              stopActiveStream()
              rawBufferRef.current = ''
              setRawText('')
              setRawLineCount(0)
              setTruncatedNotice(false)
              setSelectedClusterFp(null)
              setFocusEntryId(null)
              setPasteDraftOpen(true)
            }}
            streaming={streaming}
          />
        </div>

        <div className={cn('flex min-h-0 flex-col', mobilePane !== 'ai' && 'hidden lg:flex')}>
          <AiDiagnosisDrawer
            hasAiPerm={hasAiPerm}
            modelOptions={modelOptions}
            selectedModelKey={selectedModelKey}
            onSelectModelKey={setSelectedModelKey}
            redaction={aiContext.redaction}
            previewPrompt={aiContext.promptText}
            analyzing={analyzing}
            focusLabel={focusLabel}
            onClearFocus={() => {
              setFocusEntryId(null)
              setSelectedClusterFp(null)
            }}
            userQuestion={userQuestion}
            onChangeUserQuestion={setUserQuestion}
            onRunAnalysis={() => void handleRunAnalysis()}
            diagnosis={diagnosis}
            followUpHistory={followUpHistory}
            askingFollowUp={askingFollowUp}
            onAskFollowUp={(q) => void handleAskFollowUp(q)}
            recentAnalyses={recentAnalyses}
            onSelectRecent={(item) => {
              setDiagnosis(item)
              setFollowUpHistory([])
            }}
            onSaveToNote={() => void handleSaveToNote()}
            savingNote={savingNote}
            chatRooms={chatRooms}
            onLoadChatRooms={handleLoadChatRooms}
            onSendToChat={(roomId) => void handleSendToChat(roomId)}
            sendingChat={sendingChat}
            onCopyJiraMarkdown={handleCopyJiraMarkdown}
            canAnalyze={entries.length > 0}
          />
        </div>
      </div>
    </div>
  )
}
