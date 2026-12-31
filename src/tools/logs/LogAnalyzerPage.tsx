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
import CustomSelect from '@/shared/components/CustomSelect'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { downloadWindowsOneClickInstaller } from '@/tools/build/localBuildAgentClient'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { isBuildTemplateNote } from '@/tools/build/buildNoteParser'
import { clusterLogErrors, filterLogEntries, parseRawLogText } from './logParser'
import { buildAiLogContextPayload } from './logPromptBuilder'
import {
  addPinnedWorkload,
  clearRecentK8sTargets,
  findPinRank,
  loadK8sPickerHistory,
  removeRecentK8sTarget,
  resetPinnedWorkloadsToDefault,
  setShowOnlyPinnedPods,
  togglePinnedWorkload,
  type K8sPickerHistoryStore,
} from './k8sPickerHistory'
import K8sPodPickerBar from './components/K8sPodPickerBar'
import LogViewerPanel from './components/LogViewerPanel'
import AiDiagnosisDrawer from './components/AiDiagnosisDrawer'
import { useLogK8sStream } from './hooks/useLogK8sStream'
import { useLogAiDiagnosis } from './hooks/useLogAiDiagnosis'
import type { ErrorCluster, LogLevel } from './types'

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
\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:162)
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
  const [searchParams] = useSearchParams()
  const storeNotes = useNoteStore(
    useShallow((s) => s.notes.filter((n) => !n.isDeleted && isBuildTemplateNote(n))),
  )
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
  const rawBufferRef = useRef('')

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
  const [userQuestion, setUserQuestion] = useState('')

  // Load notes if needed for template labels
  useEffect(() => {
    if (!user || !hasBuildToolPerm) return
    const st = useNoteStore.getState()
    if (!st.unsub) st.subscribe(user.uid, user.email)
  }, [hasBuildToolPerm, user])

  const remoteAppPackagePrefix = remoteLogsPrefs?.appPackagePrefix
  const remoteHideNoise = remoteLogsPrefs?.hideNoise
  const remoteFoldFramework = remoteLogsPrefs?.foldFramework
  const remoteUseRegex = remoteLogsPrefs?.useRegex
  const remoteSelectedModelKey = remoteLogsPrefs?.selectedModelKey
  const remoteK8sHistory = remoteLogsPrefs?.k8sHistory

  const lastPatchedPkgRef = useRef<string | null>(null)
  const appPackagePrefixRef = useRef(appPackagePrefix)
  appPackagePrefixRef.current = appPackagePrefix

  // Sync scalar log preferences from account
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (typeof remoteHideNoise === 'boolean') setHideNoise(remoteHideNoise)
    if (typeof remoteFoldFramework === 'boolean') setFoldFramework(remoteFoldFramework)
    if (typeof remoteUseRegex === 'boolean') setUseRegex(remoteUseRegex)
  }, [prefsHydratedUid, remoteFoldFramework, remoteHideNoise, remoteUseRegex, user?.uid])

  // Sync appPackagePrefix separately and skip our own trimmed patch echo mid-typing
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (typeof remoteAppPackagePrefix !== 'string') return
    if (lastPatchedPkgRef.current !== null && remoteAppPackagePrefix === lastPatchedPkgRef.current) {
      return
    }
    if (remoteAppPackagePrefix === appPackagePrefixRef.current.trim()) return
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

  const k8s = useLogK8sStream({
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
  })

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

  const aiContext = useMemo(
    () =>
      buildAiLogContextPayload({
        entries,
        clusters,
        focusClusterFingerprint: selectedClusterFp,
        focusEntryId,
        sourceMeta: k8s.sourceMeta,
        userQuestion,
        appPackagePrefixes: appPrefixes,
      }),
    [appPrefixes, clusters, entries, focusEntryId, k8s.sourceMeta, selectedClusterFp, userQuestion],
  )

  const ai = useLogAiDiagnosis({
    user,
    hasAiPerm,
    entries,
    clusters,
    sourceMeta: k8s.sourceMeta,
    appPrefixes,
    userQuestion,
    aiContext,
    setAiPanelOpen,
    setMobilePane,
  })

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (typeof remoteSelectedModelKey === 'string' && remoteSelectedModelKey.trim()) {
      ai.setSelectedModelKey(remoteSelectedModelKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefsHydratedUid, remoteSelectedModelKey, user?.uid])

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
    handleFilePicked(e.dataTransfer.files?.[0])
  }

  function handleDownloadLog() {
    if (!rawText) return
    const blob = new Blob([rawText], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${(k8s.activePod?.name || 'analyzed').replace(/[^a-zA-Z0-9._-]/g, '_')}.log`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  }

  const useEnvPills = k8s.envOptions.length > 0 && k8s.envOptions.length <= 4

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
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel px-3 py-2 shadow-sm">
        <div
          className="flex shrink-0 items-center gap-2"
          title="Gộp multi-line Java/Oracle, ẩn secret tự động, gom cụm lỗi trùng & chẩn đoán bằng AI"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
            <Sparkles size={15} />
          </div>
          <h1 className="font-display text-base font-medium leading-tight tracking-normal text-ink">
            Pod Log AI
          </h1>
        </div>

        <div className="inline-flex shrink-0 rounded-lg border border-line bg-ground p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSourceMode('k8s')}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition',
              sourceMode === 'k8s'
                ? 'border-line bg-panel text-ink shadow-sm dark:border-gray-600/80'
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
                ? 'border-line bg-panel text-ink shadow-sm dark:border-gray-600/80'
                : 'border-transparent text-ink-muted hover:text-ink',
            )}
          >
            <FileText size={12} className={sourceMode === 'paste' ? 'text-sky-500' : undefined} />
            Dán file
          </button>
        </div>

        {sourceMode === 'k8s' && hasBuildToolPerm && (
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
        )}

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
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink transition hover:border-accent/40"
              >
                <Upload size={13} /> Mở file .log
              </button>
              <button
                type="button"
                onClick={() => {
                  handleApplyRawText(DEMO_JAVA_ORACLE_LOG, 'Demo: Spring Boot + Oracle ORA-00060')
                  toast.success('Đã nạp log mẫu!')
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
              >
                <FlaskConical size={13} className="text-accent-text" /> Log mẫu
              </button>
              {entries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPasteDraftOpen((o) => !o)}
                  className="inline-flex h-8 items-center rounded-lg border border-line bg-ground px-2.5 text-xs text-ink-muted transition hover:text-ink"
                >
                  {pasteDraftOpen ? 'Ẩn ô dán' : 'Sửa log dán'}
                </button>
              )}
            </>
          )}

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
                ? 'border-accent/40 bg-accent/10 text-accent-text'
                : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-ink',
            )}
          >
            <Sparkles size={13} className={aiPanelOpen ? 'text-accent-text' : 'text-ink-muted'} />
            <span>AI</span>
            {!aiPanelOpen && (ai.diagnosis || focusLabel) && (
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
            )}
          </button>
        </div>
      </div>

      {/* Row 2: Slim K8s Pod Picker */}
      {sourceMode === 'k8s' && (
        <K8sPodPickerBar
          hasBuildToolPerm={hasBuildToolPerm}
          selectedConfigId={k8s.selectedConfigId}
          selectedEnvId={k8s.selectedEnvId}
          transportMode={k8s.transportMode}
          onConnectLocalAgent={() => void k8s.connectLocal()}
          pods={k8s.pods}
          selectedPodName={k8s.selectedPodName}
          onSelectPodName={(name) => {
            k8s.stopActiveStream()
            k8s.setSelectedPodName(name)
            k8s.setEvents([])
            const hit = k8s.pods.find((p) => p.name === name)
            if (hit) k8s.recordTargetForPod(hit)
          }}
          selectedContainer={k8s.selectedContainer}
          onSelectContainer={(cName) => {
            k8s.setSelectedContainer(cName)
            if (k8s.activePod) k8s.recordTargetForPod(k8s.activePod, cName)
          }}
          tailLines={k8s.tailLines}
          onChangeTailLines={k8s.setTailLines}
          sinceSeconds={k8s.sinceSeconds}
          onChangeSinceSeconds={k8s.setSinceSeconds}
          previous={k8s.previous}
          onTogglePrevious={k8s.setPrevious}
          loadingPods={k8s.loadingPods}
          loadingEvents={k8s.loadingEvents}
          streaming={k8s.streaming}
          podsError={k8s.podsError}
          onFetchSnapshot={() => {
            setViewerTab('logs')
            k8s.runLogStream(false)
          }}
          onStartTail={() => {
            setViewerTab('logs')
            k8s.runLogStream(true)
          }}
          onStopTail={k8s.stopActiveStream}
          onLoadEvents={() => {
            setViewerTab('events')
            void k8s.handleLoadEvents()
          }}
          onTailPod={(pod) => {
            setViewerTab('logs')
            k8s.runLogStream(true, pod)
          }}
          onSnapshotPod={(pod) => {
            setViewerTab('logs')
            k8s.runLogStream(false, pod)
          }}
          onLoadEventsForPod={(pod) => {
            setViewerTab('events')
            void k8s.handleLoadEvents(pod)
          }}
          recentTargets={k8s.k8sHistory.recentTargets}
          activeRecentTargetId={k8s.activeRecentTargetId}
          onSelectRecentTarget={k8s.handleSelectRecentTarget}
          onRemoveRecentTarget={(id) => {
            k8s.commitK8sHistory(removeRecentK8sTarget(user?.uid, id))
          }}
          onClearRecentTargets={() => {
            k8s.commitK8sHistory(clearRecentK8sTargets(user?.uid))
          }}
          pinnedWorkloads={k8s.k8sHistory.pinnedWorkloads}
          showOnlyPinnedPods={k8s.k8sHistory.showOnlyPinnedPods}
          onTogglePinWorkload={(wl) => {
            k8s.commitK8sHistory(togglePinnedWorkload(user?.uid, wl))
          }}
          onAddPinWorkload={(wl) => {
            k8s.commitK8sHistory(addPinnedWorkload(user?.uid, wl))
          }}
          onResetPinnedWorkloads={() => {
            k8s.commitK8sHistory(resetPinnedWorkloadsToDefault(user?.uid))
            toast.success('Đã khôi phục 8 pod ghim mặc định')
          }}
          onToggleShowOnlyPinnedPods={(onlyPinned) => {
            k8s.commitK8sHistory(setShowOnlyPinnedPods(user?.uid, onlyPinned))
            if (
              onlyPinned &&
              !k8s.streaming &&
              k8s.activePod &&
              findPinRank(k8s.activePod, k8s.k8sHistory.pinnedWorkloads) < 0
            ) {
              const firstPinned = k8s.pods
                .map((pod) => ({ pod, rank: findPinRank(pod, k8s.k8sHistory.pinnedWorkloads) }))
                .filter((x) => x.rank >= 0)
                .sort((a, b) => a.rank - b.rank || a.pod.name.localeCompare(b.pod.name))[0]?.pod
              if (firstPinned) {
                k8s.setSelectedPodName(firstPinned.name)
                k8s.setEvents([])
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
            draggingFile ? 'border-accent bg-accent/10' : 'border-line bg-panel',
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
            className="w-full resize-y rounded-lg border border-line bg-ground p-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
          />
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="flex gap-1 rounded-lg border border-line bg-ground p-0.5 lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('logs')}
          className={cn(
            'flex-1 rounded-md border py-1.5 text-xs font-semibold transition',
            mobilePane === 'logs'
              ? 'border-line bg-panel text-ink shadow-sm dark:border-gray-600/80'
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
              ? 'border-line bg-panel text-ink shadow-sm dark:border-gray-600/80'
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
            events={k8s.events}
            showEventsTab={sourceMode === 'k8s'}
            activeSubTab={sourceMode === 'k8s' ? viewerTab : 'logs'}
            onChangeSubTab={setViewerTab}
            loadingEvents={k8s.loadingEvents}
            onLoadEvents={() => void k8s.handleLoadEvents()}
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
              void ai.handleRunAnalysis({ entryId: entry.id })
            }}
            onAnalyzeCluster={(cluster: ErrorCluster) => {
              setSelectedClusterFp(cluster.fingerprint)
              setFocusEntryId(null)
              setAiPanelOpen(true)
              setMobilePane('ai')
              void ai.handleRunAnalysis({ clusterFp: cluster.fingerprint })
            }}
            onDownloadLog={handleDownloadLog}
            onClearLog={() => {
              k8s.stopActiveStream()
              rawBufferRef.current = ''
              setRawText('')
              setRawLineCount(0)
              setTruncatedNotice(false)
              setSelectedClusterFp(null)
              setFocusEntryId(null)
              setPasteDraftOpen(true)
            }}
            streaming={k8s.streaming}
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
            modelOptions={ai.modelOptions}
            selectedModelKey={ai.selectedModelKey}
            onSelectModelKey={(key) => {
              ai.setSelectedModelKey(key)
              useUserPrefsStore.getState().patchPrefs('logs', { selectedModelKey: key })
            }}
            redaction={aiContext.redaction}
            previewPrompt={aiContext.promptText}
            analyzing={ai.analyzing}
            focusLabel={focusLabel}
            onClearFocus={() => {
              setFocusEntryId(null)
              setSelectedClusterFp(null)
            }}
            userQuestion={userQuestion}
            onChangeUserQuestion={setUserQuestion}
            onRunAnalysis={() => void ai.handleRunAnalysis()}
            diagnosis={ai.diagnosis}
            followUpHistory={ai.followUpHistory}
            askingFollowUp={ai.askingFollowUp}
            onAskFollowUp={(q) => void ai.handleAskFollowUp(q)}
            recentAnalyses={ai.recentAnalyses}
            onSelectRecent={(item) => {
              ai.setDiagnosis(item)
              ai.setFollowUpHistory([])
              setAiPanelOpen(true)
              setMobilePane('ai')
            }}
            onSaveToNote={() => void ai.handleSaveToNote()}
            savingNote={ai.savingNote}
            chatRooms={ai.chatRooms}
            onLoadChatRooms={ai.handleLoadChatRooms}
            onSendToChat={(roomId) => void ai.handleSendToChat(roomId)}
            sendingChat={ai.sendingChat}
            onCopyJiraMarkdown={ai.handleCopyJiraMarkdown}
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
