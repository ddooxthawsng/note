import { LogConnectionStatus } from './LogConnectionStatus'
import { LogSourceActions } from './LogSourceActions'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  FileText, Server,
  Sparkles
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { cn } from '@/shared/utils/cn'
import { hasFeaturePermission } from '@/shared/utils/permissions'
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
          <LogConnectionStatus
            k8s={k8s}
            connPopoverOpen={connPopoverOpen}
            setConnPopoverOpen={setConnPopoverOpen}
            navigate={navigate}
          />
        )}

        <LogSourceActions
          sourceMode={sourceMode}
          fileInputRef={fileInputRef}
          handleFilePicked={handleFilePicked}
          handleApplyRawText={handleApplyRawText}
          entries={entries}
          setPasteDraftOpen={setPasteDraftOpen}
          pasteDraftOpen={pasteDraftOpen}
          setAiPanelOpen={setAiPanelOpen}
          setMobilePane={setMobilePane}
          aiPanelOpen={aiPanelOpen}
          ai={ai}
          focusLabel={focusLabel}
        />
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
