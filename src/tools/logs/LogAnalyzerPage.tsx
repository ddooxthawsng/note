import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ChevronDown,
  Download,
  FileText,
  FlaskConical,
  Loader2,
  RefreshCw,
  Server,
  Sparkles,
  Upload,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect, { type SelectOption } from '@/shared/components/CustomSelect'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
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
  sanitizeK8sPickerHistoryObject,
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
  const storeNotes = useNoteStore(useShallow((s) => s.notes.filter((n) => !n.isDeleted && isBuildTemplateNote(n))))
  const remoteLogsPrefs = useUserPrefsStore((s) => s.prefs.logs)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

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
  const [viewerTab, setViewerTab] = useState<'logs' | 'events'>('logs')
  const [aiPanelOpen, setAiPanelOpen] = useState(false)
  const [connPopoverOpen, setConnPopoverOpen] = useState(false)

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

  // Removed passive mount localStorage write — synced via explicit user actions below
  const remoteAppPackagePrefix = remoteLogsPrefs?.appPackagePrefix
  const remoteHideNoise = remoteLogsPrefs?.hideNoise
  const remoteFoldFramework = remoteLogsPrefs?.foldFramework
  const remoteUseRegex = remoteLogsPrefs?.useRegex
  const remoteSelectedModelKey = remoteLogsPrefs?.selectedModelKey
  const remoteK8sHistory = remoteLogsPrefs?.k8sHistory

  const lastCommittedK8sHistoryRef = useRef<unknown>(null)
  const lastHistoryUidRef = useRef<string>(user?.uid || 'anon')
  const k8sHistoryRef = useRef<K8sPickerHistoryStore>(k8sHistory)
  k8sHistoryRef.current = k8sHistory

  const lastPatchedPkgRef = useRef<string | null>(null)
  const appPackagePrefixRef = useRef(appPackagePrefix)
  appPackagePrefixRef.current = appPackagePrefix

  // Sync scalar log preferences from account (decoupled from k8sHistory & appPackagePrefix)
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (typeof remoteHideNoise === 'boolean') setHideNoise(remoteHideNoise)
    if (typeof remoteFoldFramework === 'boolean') setFoldFramework(remoteFoldFramework)
    if (typeof remoteUseRegex === 'boolean') setUseRegex(remoteUseRegex)
    if (typeof remoteSelectedModelKey === 'string' && remoteSelectedModelKey.trim()) {
      setSelectedModelKey(remoteSelectedModelKey)
    }
  }, [
    prefsHydratedUid,
    remoteFoldFramework,
    remoteHideNoise,
    remoteSelectedModelKey,
    remoteUseRegex,
    user?.uid,
  ])

  // Sync appPackagePrefix separately and skip our own trimmed patch echo mid-typing
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (typeof remoteAppPackagePrefix !== 'string') return
    if (lastPatchedPkgRef.current !== null && remoteAppPackagePrefix === lastPatchedPkgRef.current) {
      return
    }
    if (remoteAppPackagePrefix === appPackagePrefixRef.current.trim()) {
      return
    }
    lastPatchedPkgRef.current = null
    setAppPackagePrefix(remoteAppPackagePrefix)
    try {
      if (remoteAppPackagePrefix.trim()) {
        localStorage.setItem(APP_PKG_STORAGE_KEY, remoteAppPackagePrefix.trim())
      } else {
        localStorage.removeItem(APP_PKG_STORAGE_KEY)
      }
    } catch {
      // ignore storage errors
    }
  }, [prefsHydratedUid, remoteAppPackagePrefix, user?.uid])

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
        (localLastTs > remoteLastTs) ||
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

  const handleAppPackagePrefixChange = useCallback((value: string) => {
    setAppPackagePrefix(value)
    const trimmed = value.trim()
    lastPatchedPkgRef.current = trimmed
    try {
      if (trimmed) localStorage.setItem(APP_PKG_STORAGE_KEY, trimmed)
      else localStorage.removeItem(APP_PKG_STORAGE_KEY)
    } catch {
      // ignore storage errors
    }
    useUserPrefsStore.getState().patchPrefs('logs', { appPackagePrefix: trimmed })
  }, [])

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
        const savedKey = useUserPrefsStore.getState().prefs.logs?.selectedModelKey
        const savedValid =
          savedKey && merged.some((m) => makeModelKey(m.provider, m.id) === savedKey)
        if (!savedValid) {
          const preferred =
            merged.find((m) => m.id.includes('qwen2.5-coder')) ??
            merged.find((m) => m.provider === cfg.provider && m.id === cfg.model) ??
            merged[0]
          if (preferred) setSelectedModelKey(makeModelKey(preferred.provider, preferred.id))
        }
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
    lastCommittedK8sHistoryRef.current = null
    lastHistoryUidRef.current = nextUid
    lastPatchedPkgRef.current = null
    const loaded = loadK8sPickerHistory(user?.uid)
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
  const didAutoFetchPodsRef = useRef('')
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
      previous,
      recordTargetForPod,
      selectedConfigId,
      selectedContainer,
      selectedEnvId,
      selectedNamespace,
      selectedPodName,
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

  const deferredSearch = useDeferredValue(search)

  const { entries: filteredEntries, regexError } = useMemo(
    () =>
      filterLogEntries(entries, {
        levels: activeLevels,
        search: deferredSearch,
        useRegex,
        hideNoise,
        onlyClusterFingerprint: selectedClusterFp,
      }),
    [activeLevels, deferredSearch, entries, hideNoise, selectedClusterFp, useRegex],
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
    setAiPanelOpen(true)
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
  const useEnvPills = envOptions.length > 0 && envOptions.length <= 4

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5 pb-20 sm:p-3 lg:overflow-hidden lg:pb-3"
      onDragOver={(e) => {
        e.preventDefault()
        setDraggingFile(true)
      }}
      onDragLeave={() => setDraggingFile(false)}
      onDrop={handleDrop}
    >
      {/* Row 1: Unified Page Header */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline/80 bg-canvas-card/85 px-3 py-2 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/85">
        {/* Title */}
        <div
          className="flex shrink-0 items-center gap-2"
          title="Gộp multi-line Java/Oracle, ẩn secret tự động, gom cụm lỗi trùng & chẩn đoán bằng AI"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Sparkles size={15} />
          </div>
          <h1 className="text-sm font-semibold leading-tight text-ink dark:text-gray-100">
            Pod Log AI
          </h1>
        </div>

        {/* Calm neutral mode switch */}
        <div className="inline-flex shrink-0 rounded-lg border border-hairline bg-canvas p-0.5 text-xs dark:border-gray-700 dark:bg-dark">
          <button
            type="button"
            onClick={() => setSourceMode('k8s')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition',
              sourceMode === 'k8s'
                ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
                : 'border-transparent text-ink-muted hover:text-ink',
            )}
          >
            <Server size={12} className={sourceMode === 'k8s' ? 'text-emerald-500' : undefined} />
            Live K8s
          </button>
          <button
            type="button"
            onClick={() => setSourceMode('paste')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition',
              sourceMode === 'paste'
                ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
                : 'border-transparent text-ink-muted hover:text-ink',
            )}
          >
            <FileText size={12} className={sourceMode === 'paste' ? 'text-sky-500' : undefined} />
            Dán file
          </button>
        </div>

        {/* Merged Connection / Config / Namespace Popover + Env pills + Refresh Pods */}
        {sourceMode === 'k8s' && hasBuildToolPerm && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Popover open={connPopoverOpen} onOpenChange={setConnPopoverOpen} modal={false}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  title={`${connAgentShort} · ${connConfigShort} · ${connNsShort}`}
                  className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-medium text-ink transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                >
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', connDotClass)} />
                  <span className="shrink-0">{connAgentShort}</span>
                  <span className="text-ink-muted/60">·</span>
                  <span className="max-w-[140px] truncate">{connConfigShort}</span>
                  <span className="hidden text-ink-muted/60 sm:inline">·</span>
                  <span className="hidden max-w-[115px] truncate font-mono text-[11px] text-ink-muted sm:inline">
                    {connNsShort}
                  </span>
                  <ChevronDown size={12} className="shrink-0 text-ink-muted" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" sideOffset={6} className="w-80 p-3 shadow-2xl">
                <div className="flex flex-col gap-3 text-xs">
                  {/* Agent connection status & controls */}
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink dark:text-gray-100">
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', connDotClass)} />
                        <span className="truncate">
                          {transportMode === 'local'
                            ? `Local Agent ${localAgentHealth.version ? `v${localAgentHealth.version}` : ''}`
                            : transportMode === 'cloud-relay'
                              ? `Cloud Relay: ${activeRelayAgent?.machineName || ''}`
                              : 'Chưa kết nối Agent'}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void connectLocal()}
                        className="shrink-0 rounded-md border border-hairline bg-canvas px-2 py-1 text-[10.5px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                      >
                        {localAgentHealth.connected ? 'Kết nối lại' : 'Kết nối Local'}
                      </button>
                    </div>

                    {onlineAgents.length > 0 && (
                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px] font-medium text-ink-muted">
                          Chọn Agent
                        </span>
                        <CustomSelect
                          size="sm"
                          className="w-full"
                          value={transportMode === 'local' ? '__local__' : selectedRelayProfileId}
                          onChange={(val) => {
                            if (val === '__local__') void connectLocal()
                            else {
                              setLocalAgentHealth((p) => ({ ...p, connected: false }))
                              setSelectedRelayProfileId(val)
                              didAutoFetchPodsRef.current = ''
                            }
                          }}
                          options={[
                            ...(localAgentHealth.connected
                              ? [{ label: `Local Agent (${localAgentHealth.version || 'ok'})`, value: '__local__' }]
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
                        onClick={() => {
                          void downloadWindowsOneClickInstaller().catch((err) =>
                            toast.error((err as Error).message),
                          )
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary transition hover:bg-primary/20"
                      >
                        <Download size={12} /> Cập nhật Agent v2.1+
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => navigate('/settings?tab=agent')}
                      className="inline-flex items-center gap-1 self-start text-[11px] font-medium text-ink-muted transition hover:text-primary"
                    >
                      <span>Cài đặt Local Agent →</span>
                    </button>
                  </div>

                  <div className="border-t border-hairline/70 pt-2.5 dark:border-gray-800">
                    <div className="flex flex-col gap-2.5">
                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px] font-medium text-ink-muted">
                          Cấu hình K8s
                        </span>
                        <CustomSelect
                          size="sm"
                          className="w-full"
                          value={selectedConfigId}
                          onChange={handleSelectConfigId}
                          options={groupedConfigOptions}
                          searchable
                          searchPlaceholder="Tìm cấu hình K8s..."
                          emptyText="Không thấy cấu hình phù hợp"
                          menuMinWidth={260}
                        />
                      </div>

                      <div className="flex flex-col gap-1">
                        <span className="text-[10.5px] font-medium text-ink-muted">
                          Namespace
                        </span>
                        <CustomSelect
                          size="sm"
                          className="w-full"
                          value={selectedNamespace}
                          onChange={handleSelectNamespace}
                          options={groupedNamespaceOptions}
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

            {/* Compact SIT | UAT pill switcher (or CustomSelect if >4 envs) */}
            {useEnvPills ? (
              <div className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
                {envOptions.map((e) => {
                  const active = e.envId === selectedEnvId
                  return (
                    <button
                      key={e.envId}
                      type="button"
                      onClick={() => handleSelectEnvId(e.envId)}
                      title={e.namespace ? `${e.envId.toUpperCase()} (${e.namespace})` : e.envId.toUpperCase()}
                      className={cn(
                        'inline-flex h-full items-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold uppercase transition',
                        active
                          ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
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
            ) : envOptions.length > 4 ? (
              <CustomSelect
                size="sm"
                className="min-w-[100px]"
                value={selectedEnvId}
                onChange={handleSelectEnvId}
                options={envOptions.map((e) => ({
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

            {/* Refresh Pods icon button */}
            <button
              type="button"
              onClick={() => void handleRefreshPods()}
              disabled={loadingPods || !selectedEnvId || transportMode === 'none'}
              title="Tải lại danh sách Pods"
              aria-label="Tải lại danh sách Pods"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-300"
            >
              {loadingPods ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            </button>
          </div>
        )}

        {/* Right actions */}
        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-1.5">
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
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-medium text-ink transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              >
                <Upload size={13} /> Mở file .log
              </button>
              <button
                type="button"
                onClick={() => {
                  handleApplyRawText(DEMO_JAVA_ORACLE_LOG, 'Demo: Spring Boot + Oracle ORA-00060')
                  toast.success('Đã nạp log mẫu!')
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <FlaskConical size={13} className="text-primary" /> Log mẫu
              </button>
              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPasteDraftOpen((o) => !o)}
                  className="inline-flex h-8 items-center rounded-lg border border-hairline bg-canvas px-2.5 text-xs text-ink-muted transition hover:text-ink dark:border-gray-700 dark:bg-dark"
                >
                  {pasteDraftOpen ? 'Ẩn ô dán' : 'Sửa log dán'}
                </button>
              )}
            </>
          )}

          {/* AI Drawer Toggle */}
          <button
            type="button"
            onClick={() => {
              setAiPanelOpen((prev) => {
                const next = !prev
                setMobilePane(next ? 'ai' : 'logs')
                return next
              })
            }}
            title={aiPanelOpen ? 'Ẩn bảng Chẩn đoán AI' : 'Mở bảng Chẩn đoán AI'}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition',
              aiPanelOpen
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200',
            )}
          >
            <Sparkles size={13} className={aiPanelOpen ? 'text-primary' : 'text-ink-muted'} />
            <span>AI</span>
            {!aiPanelOpen && (diagnosis || focusLabel) && (
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            )}
          </button>
        </div>
      </div>

      {/* Row 2: Slim K8s Pod Picker */}
      {sourceMode === 'k8s' && (
        <K8sPodPickerBar
          hasBuildToolPerm={hasBuildToolPerm}
          selectedConfigId={selectedConfigId}
          selectedEnvId={selectedEnvId}
          transportMode={transportMode}
          onConnectLocalAgent={() => void connectLocal()}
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
          onFetchSnapshot={() => {
            setViewerTab('logs')
            runLogStream(false)
          }}
          onStartTail={() => {
            setViewerTab('logs')
            runLogStream(true)
          }}
          onStopTail={stopActiveStream}
          onLoadEvents={() => {
            setViewerTab('events')
            void handleLoadEvents()
          }}
          onTailPod={(pod) => {
            setViewerTab('logs')
            runLogStream(true, pod)
          }}
          onSnapshotPod={(pod) => {
            setViewerTab('logs')
            runLogStream(false, pod)
          }}
          onLoadEventsForPod={(pod) => {
            setViewerTab('events')
            void handleLoadEvents(pod)
          }}
          recentTargets={k8sHistory.recentTargets}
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
            commitK8sHistory(removeRecentK8sTarget(user?.uid, id))
          }}
          onClearRecentTargets={() => {
            commitK8sHistory(clearRecentK8sTargets(user?.uid))
          }}
          pinnedWorkloads={k8sHistory.pinnedWorkloads}
          showOnlyPinnedPods={k8sHistory.showOnlyPinnedPods}
          onTogglePinWorkload={(wl) => {
            commitK8sHistory(togglePinnedWorkload(user?.uid, wl))
          }}
          onAddPinWorkload={(wl) => {
            commitK8sHistory(addPinnedWorkload(user?.uid, wl))
          }}
          onResetPinnedWorkloads={() => {
            commitK8sHistory(resetPinnedWorkloadsToDefault(user?.uid))
            toast.success('Đã khôi phục 8 pod ghim mặc định')
          }}
          onToggleShowOnlyPinnedPods={(onlyPinned) => {
            commitK8sHistory(setShowOnlyPinnedPods(user?.uid, onlyPinned))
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
      <div className="flex gap-1 rounded-lg border border-hairline bg-canvas p-0.5 lg:hidden dark:border-gray-700 dark:bg-dark">
        <button
          type="button"
          onClick={() => setMobilePane('logs')}
          className={cn(
            'flex-1 rounded-md border py-1.5 text-xs font-semibold transition',
            mobilePane === 'logs'
              ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
              : 'border-transparent text-ink-muted',
          )}
        >
          Logs ({filteredEntries.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setMobilePane('ai')
            setAiPanelOpen(true)
          }}
          className={cn(
            'flex-1 rounded-md border py-1.5 text-xs font-semibold transition',
            mobilePane === 'ai'
              ? 'border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-600/80 dark:bg-dark-elevated dark:text-gray-100'
              : 'border-transparent text-ink-muted',
          )}
        >
          Phân tích AI
        </button>
      </div>

      {/* Main Responsive Split */}
      <div
        className={cn(
          'grid min-h-0 flex-1 grid-cols-1 gap-2.5',
          aiPanelOpen ? 'lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)]' : 'lg:grid-cols-1',
        )}
      >
        <div className={cn('flex min-h-[420px] flex-col lg:min-h-0', mobilePane !== 'logs' && 'hidden lg:flex')}>
          <LogViewerPanel
            entries={entries}
            filteredEntries={filteredEntries}
            clusters={clusters}
            events={events}
            showEventsTab={sourceMode === 'k8s'}
            activeSubTab={sourceMode === 'k8s' ? viewerTab : 'logs'}
            onChangeSubTab={setViewerTab}
            loadingEvents={loadingEvents}
            onLoadEvents={() => void handleLoadEvents()}
            activeLevels={activeLevels}
            onToggleLevel={(lvl) => {
              setActiveLevels((prev) => {
                const next = new Set(prev)
                if (next.has(lvl)) next.delete(lvl)
                else next.add(lvl)
                return next
              })
            }}
            onSetLevels={(levels) => setActiveLevels(new Set(levels))}
            search={search}
            onChangeSearch={setSearch}
            useRegex={useRegex}
            onToggleRegex={() => {
              setUseRegex((r) => {
                const next = !r
                useUserPrefsStore.getState().patchPrefs('logs', { useRegex: next })
                return next
              })
            }}
            regexError={regexError}
            hideNoise={hideNoise}
            onToggleHideNoise={() => {
              setHideNoise((h) => {
                const next = !h
                useUserPrefsStore.getState().patchPrefs('logs', { hideNoise: next })
                return next
              })
            }}
            foldFramework={foldFramework}
            onToggleFoldFramework={() => {
              setFoldFramework((f) => {
                const next = !f
                useUserPrefsStore.getState().patchPrefs('logs', { foldFramework: next })
                return next
              })
            }}
            appPackagePrefix={appPackagePrefix}
            onChangeAppPackagePrefix={handleAppPackagePrefixChange}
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
              setAiPanelOpen(true)
              setMobilePane('ai')
              void handleRunAnalysis({ entryId: entry.id })
            }}
            onAnalyzeCluster={(cluster: ErrorCluster) => {
              setSelectedClusterFp(cluster.fingerprint)
              setFocusEntryId(null)
              setAiPanelOpen(true)
              setMobilePane('ai')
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

        <div
          className={cn(
            'flex min-h-[420px] flex-col lg:min-h-0',
            mobilePane !== 'ai' && 'hidden',
            aiPanelOpen ? 'lg:flex' : 'lg:hidden',
          )}
        >
          <AiDiagnosisDrawer
            hasAiPerm={hasAiPerm}
            modelOptions={modelOptions}
            selectedModelKey={selectedModelKey}
            onSelectModelKey={(key) => {
              setSelectedModelKey(key)
              useUserPrefsStore.getState().patchPrefs('logs', { selectedModelKey: key })
            }}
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
              setAiPanelOpen(true)
              setMobilePane('ai')
            }}
            onSaveToNote={() => void handleSaveToNote()}
            savingNote={savingNote}
            chatRooms={chatRooms}
            onLoadChatRooms={handleLoadChatRooms}
            onSendToChat={(roomId) => void handleSendToChat(roomId)}
            sendingChat={sendingChat}
            onCopyJiraMarkdown={handleCopyJiraMarkdown}
            canAnalyze={entries.length > 0}
            onClose={() => {
              setAiPanelOpen(false)
              setMobilePane('logs')
            }}
          />
        </div>
      </div>
    </div>
  )
}
