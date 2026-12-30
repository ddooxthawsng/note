import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowUpCircle,
  Columns2,
  FileEdit,
  Layers,
  Link2,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  ScanSearch,
  Share2,
  Terminal as TerminalIcon,
  Variable,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { apiRequest, getApiBaseUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID, onDataChanged } from '@/shared/lib/localCache'
import { useAuth } from '@/shared/hooks/useAuth'
import { useMediaQuery } from '@/shared/hooks/useMediaQuery'
import { Sheet, SheetContent, SheetTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { callGemini } from '@/shared/utils/ai'
import { confirmDialog } from '@/shared/utils/dialog'
import CollaboratorPicker, { type ShareSelectionChange } from '@/tools/notes/components/CollaboratorPicker'
import ShareModal from '@/tools/notes/components/ShareModal'
import { createNote, getNote, softDeleteNote, updateNote } from '@/tools/notes/services/noteService'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import type { Note } from '@/tools/notes/types/note'
import {
  DEFAULT_BUILD_NOTE_ID,
  computeNextVersion,
  extractNoteIdFromInput,
  incrementNumericString,
  isBuildTemplateNote,
  maskSecretCommand,
  renameNoteEnvVarKey,
  sanitizeEnvKey,
  type BuildCommandStep,
} from './buildNoteParser'
import {
  buildStepsForSchemaCombo,
  buildStepsForSchemaEnv,
  createStarterSchema,
  interpolateCommandVars,
  isStructuredTemplateContent,
  isVisibleOnHome,
  loadTemplateSchemaFromContent,
  parseStructuredTemplateJson,
  patchSchemaVariables,
  renameSchemaVariable,
  resolveProjectConfigType,
  resolveProjectTabId,
  resolveSchemaTabs,
  resolveTemplateVariablesMap,
  serializeBuildTemplateSchema,
  type BuildTemplateSchema,
  type TemplateComboBuild,
  type TemplateProject,
} from './buildTemplateSchema'
import { ENV_COLOR_STYLES } from './buildEnvColors'
import {
  buildProfilePathEnvEntries,
  buildProfilePathEnvMap,
  buildUnixInstallCommand,
  buildWindowsInstallCommand,
  checkAgentHealth,
  checkWorkspacePaths,
  cloudPairLocalAgent,
  collectK8sImages,
  collectK8sImagesFromWebApi,
  connectOrAutoPairAgent,
  createProfile,
  deleteProfile,
  execLocalCommand,
  fetchLatestAgentVersion,
  getActiveProfile,
  getEffectiveProfileForConfig,
  isMobileOrTauriAndroid,
  loadAgentEnabled,
  loadBuildToolStore,
  renameProfile,
  resolveTargetCwd,
  revertNoteEnvVarSafely,
  saveAgentEnabled,
  saveBuildToolStore,
  startBuildRun,
  stopBuildRun,
  triggerAgentSelfUpdate,
  triggerLocalAgentProtocol,
  updateK8sWorkloadImage,
  updateNoteEnvVarsSafely,
  updateProfile,
  updateProfileConfigBinding,
  type AgentHealthResponse,
  type AgentStreamEvent,
  type BuildMachineProfile,
  type BuildToolStoreState,
  type K8sEnvConfig,
  type ProfileConfigBinding,
} from './localBuildAgentClient'
import {
  createCloudProfile,
  deleteCloudK8sConfig,
  deleteCloudProfile,
  deleteSharedEnv,
  fetchBuildBootstrap,
  fetchCloudK8sMaterialFallback,
  fetchSharedEnvFast,
  fetchTemplateVersionsFast,
  getCachedBuildBootstrap,
  issueProfilePairToken,
  patchCloudProfile,
  upsertCloudK8sConfig,
  upsertSharedEnv,
  type CloudBuildProfile,
  type CloudBuildUiPrefs,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type OnlinePcAgent,
} from './buildApiClient'
import {
  connectBuildHub,
  connectBuildTemplateLive,
  isBuildHubConnected,
  sendBuildRpc,
  sendHubMessage,
  sendListRuns,
  sendRunAttach,
  sendTemplateLiveMessage,
  type ActiveBuildPresence,
  type RemoteRunAttachPayload,
} from './buildHubSocket'
import {
  buildCloudProfilePayload,
  evaluatePendingDeployGuard,
  isAgentVersionAtLeast,
  isAgentVersionNewer,
  mapLegacyLocalStoreToCloudPayload,
  mergeCloudProfilesIntoStore,
  planPostBuildK8sActions,
  reconcilePreBuildK8sVersions,
  reconcilePreBuildVersions,
  reconcileRemoteTemplateUpdate,
  resetStepsForInPlaceRetry,
  resolveAutoCloudPairProfileId,
  resolveTargetedK8sFastPath,
  shouldAcceptLoadedNote,
  shouldOwnRunSideEffects,
  shouldTriggerAutoCloudPair,
  sliceStepsForRetry,
} from './buildSyncEngine'
import {
  appendK8sVersionLog,
  applyOptimisticK8sImageUpdate,
  buildKubectlSetImageCommand,
  buildPreOverwriteLogEntry,
  buildRollbackPatchFromLog,
  clearK8sVersionLogs,
  clearRecentBuild,
  compareSchemaWithK8sImages,
  isLikelyKubeconfigContent,
  loadK8sVersionLogs,
  loadRecentBuilds,
  parseYamlImagesFromText,
  recordRecentBuilds,
  type K8sDiscoveredImage,
  type K8sDriftItem,
  type K8sVersionLogEntry,
  type RecentBuildRecord,
} from './k8sVersionCheck'
import AnsiTerminalPanel, {
  type TerminalRunSession,
} from './components/AnsiTerminalPanel'
import BuildSetupDrawer from './components/BuildSetupDrawer'
import BuildPendingGuardModal, { type PendingGuardState } from './components/BuildPendingGuardModal'
import MobileLiveRunBar from './components/MobileLiveRunBar'
import {
  UI_PREFS_STORAGE_KEY,
  appendLinesWithCap,
  appendSessionWithCap,
  isValidCardColumns,
  loadUiPrefsLocal,
  type BuildCardColumns,
  type QueuedRunJob,
  type RunRetryMeta,
} from './buildRunHelpers'
import BuildEnvTab from './components/BuildEnvTab'
import BuildTargetCard, { type PlannedVarInfo } from './components/BuildTargetCard'
import BuildTopControlStrip, {
  type BuildCardDensity,
  type BuildLayoutMode,
} from './components/BuildTopControlStrip'
import AiPathDetectModal from './components/AiPathDetectModal'
import K8sCheckPanel, { type K8sEnvScanStatus } from './components/K8sCheckPanel'
import OnlinePcPickerModal from './components/OnlinePcPickerModal'
import {
  detectWorkspacePathsWithAi,
  type PathMatchSuggestion,
  type ProjectPathMatchInput,
  type ScannedWorkspaceDir,
} from './workspacePathAi'

const BuildStructuredEditor = lazy(() => import('./components/BuildStructuredEditor'))

type BuildSubTab = 'deploy' | 'editor' | 'env'

const CARD_GRID_COLS_CLASS: Record<BuildCardColumns, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
  5: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5',
}

const CARD_GRID_COLS_SPLIT_CLASS: Record<BuildCardColumns, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 xl:grid-cols-2',
  3: 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3',
  4: 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3',
  5: 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3',
}

export default function BuildToolPage() {
  const { user } = useAuth()
  const isLg = useMediaQuery('(min-width: 1024px)')
  const navigate = useNavigate()
  const isAdmin = user?.role === 'admin'
  const [searchParams, setSearchParams] = useSearchParams()
  const buildTemplates = useNoteStore(
    useShallow((s) => s.notes.filter((n) => !n.isDeleted && isBuildTemplateNote(n))),
  )
  const remoteBuildPrefs = useUserPrefsStore((s) => s.prefs.build)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)
  const appliedRemoteActiveNoteUidRef = useRef<string | null>(null)

  useEffect(() => {
    if (!user) return
    const state = useNoteStore.getState()
    if (!state.unsub) {
      state.subscribe(user.uid, user.email)
    }
  }, [user])

  const userId = user?.uid ?? null
  const [storeState, setStoreState] = useState<BuildToolStoreState>(() => loadBuildToolStore(userId))
  const storeSaveTimerRef = useRef<number | null>(null)
  const pendingStoreStateRef = useRef<BuildToolStoreState | null>(null)
  const lastLoadedUserIdRef = useRef<string | null>(userId)

  useEffect(() => {
    if (lastLoadedUserIdRef.current === userId) return
    // Flush previous user's pending save before switching
    if (storeSaveTimerRef.current !== null && pendingStoreStateRef.current) {
      window.clearTimeout(storeSaveTimerRef.current)
      storeSaveTimerRef.current = null
      saveBuildToolStore(pendingStoreStateRef.current, lastLoadedUserIdRef.current)
      pendingStoreStateRef.current = null
    }
    lastLoadedUserIdRef.current = userId
    setStoreState(loadBuildToolStore(userId))
  }, [userId])

  useEffect(() => {
    return () => {
      if (storeSaveTimerRef.current !== null && pendingStoreStateRef.current) {
        window.clearTimeout(storeSaveTimerRef.current)
        storeSaveTimerRef.current = null
        saveBuildToolStore(pendingStoreStateRef.current, lastLoadedUserIdRef.current)
        pendingStoreStateRef.current = null
      }
    }
  }, [])
  const activeProfile = useMemo(() => getActiveProfile(storeState), [storeState])
  const queryNoteId = extractNoteIdFromInput(searchParams.get('note') || '')
  const activeNoteId = queryNoteId || storeState.noteId || DEFAULT_BUILD_NOTE_ID

  const handleViewPodLogs = useCallback(
    (params: { envId: string; namespace?: string; workload?: string }) => {
      const qs = new URLSearchParams()
      if (activeNoteId) qs.set('configId', activeNoteId)
      if (params.envId) qs.set('envId', params.envId)
      if (params.namespace) qs.set('ns', params.namespace)
      if (params.workload) qs.set('workload', params.workload)
      navigate(`/tools/logs?${qs.toString()}`)
    },
    [activeNoteId, navigate],
  )
  const effectiveProfile = useMemo(
    () => getEffectiveProfileForConfig(activeProfile, activeNoteId),
    [activeProfile, activeNoteId],
  )

  const [subTab, setSubTab] = useState<BuildSubTab>('deploy')
  const [note, setNote] = useState<Note | null>(null)
  const [loadingNote, setLoadingNote] = useState(true)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteInput, setNoteInput] = useState(activeNoteId)
  const [isReadOnlyPublic, setIsReadOnlyPublic] = useState(false)

  const [agentHealth, setAgentHealth] = useState<AgentHealthResponse | null>(null)
  const [agentEnabled, setAgentEnabled] = useState<boolean>(() => loadAgentEnabled())
  const [checkingAgent, setCheckingAgent] = useState(false)
  const [openingAgent, setOpeningAgent] = useState(false)
  const [latestAgentVersion, setLatestAgentVersion] = useState<string | null>(null)
  const [updatingAgent, setUpdatingAgent] = useState(false)
  const [dismissedAgentUpdateVersion, setDismissedAgentUpdateVersion] = useState<string | null>(null)
  const [preBuildCheckingProjectIds, setPreBuildCheckingProjectIds] = useState<Set<string>>(() => new Set())
  const agentEnabledRef = useRef(agentEnabled)
  agentEnabledRef.current = agentEnabled
  const connectSeqRef = useRef(0)

  const [pathStatuses, setPathStatuses] = useState<Record<string, { fullPath: string; exists: boolean }>>({})
  const [checkingPaths, setCheckingPaths] = useState(false)
  const [aiDetectingPaths, setAiDetectingPaths] = useState(false)
  const [aiPathModal, setAiPathModal] = useState<{
    open: boolean
    workspaceRoot: string
    usedAi: boolean
    aiError?: string
    suggestions: PathMatchSuggestion[]
    scannedDirs: ScannedWorkspaceDir[]
  } | null>(null)
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [groupFilter, setGroupFilter] = useState<string>('ALL')
  const [selectedSetupProjectId, setSelectedSetupProjectId] = useState('')
  const [varOverrides, setVarOverrides] = useState<Record<string, string>>({})
  const [searchQuery, setSearchQuery] = useState('')

  // Build Tool v2 Layout, Drawers, Cloud Relay & Shared State
  const isMobileMode = useMemo(() => isMobileOrTauriAndroid(), [])
  const [layoutMode, setLayoutMode] = useState<BuildLayoutMode>(() => loadUiPrefsLocal().layoutMode)
  const [cardDensity, setCardDensity] = useState<BuildCardDensity>(() => loadUiPrefsLocal().cardDensity)
  const [cardColumns, setCardColumns] = useState<BuildCardColumns>(() => loadUiPrefsLocal().cardColumns)
  const [autoDeployK8s, setAutoDeployK8s] = useState<boolean>(false)
  const [k8sDrawerOpen, setK8sDrawerOpen] = useState(false)
  const [setupDrawerOpen, setSetupDrawerOpen] = useState(false)
  const [pcPickerOpen, setPcPickerOpen] = useState(false)

  const [cloudProfiles, setCloudProfiles] = useState<CloudBuildProfile[]>([])
  const [cloudBootstrapLoaded, setCloudBootstrapLoaded] = useState(false)
  const [refreshingAgents, setRefreshingAgents] = useState(false)
  const [cloudSharedEnv, setCloudSharedEnv] = useState<CloudSharedEnvItem[]>([])
  const [cloudK8sConfigs, setCloudK8sConfigs] = useState<CloudK8sConfigMeta[]>([])
  const [onlineAgents, setOnlineAgents] = useState<OnlinePcAgent[]>([])
  const [hubConnected, setHubConnected] = useState(false)
  const [selectedRemoteProfileId, setSelectedRemoteProfileId] = useState<string | null>(null)
  const [activeBuilds, setActiveBuilds] = useState<ActiveBuildPresence[]>([])
  const cloudProfilesRef = useRef<CloudBuildProfile[]>([])
  cloudProfilesRef.current = cloudProfiles
  const syncedCloudProfileIdsRef = useRef<Set<string>>(new Set())
  const cloudSyncTimersRef = useRef<Map<string, number>>(new Map())
  const hydratingFromCloudRef = useRef(false)
  const manualCloudRevokedRef = useRef(false)
  const autoCloudPairAttemptedRef = useRef<string | null>(null)
  const autoAttachInFlightRef = useRef<Set<string>>(new Set())
  const hubAgentsSyncedRef = useRef(false)
  const activeLocalAgentRunIdsRef = useRef<Set<string>>(new Set())
  const prevOnlineAgentsMapRef = useRef<Map<string, number>>(new Map())
  const lastPreferredRemoteProfileIdRef = useRef<string | null>(null)
  const lastLocalProbeAtRef = useRef(0)
  const agentHealthRef = useRef<AgentHealthResponse | null>(null)
  agentHealthRef.current = agentHealth
  const activeProfileRef = useRef<BuildMachineProfile>(activeProfile)
  activeProfileRef.current = activeProfile
  const selectedRemoteProfileIdRef = useRef<string | null>(null)
  selectedRemoteProfileIdRef.current = selectedRemoteProfileId
  const runsRef = useRef<TerminalRunSession[]>([])
  const [pendingGuard, setPendingGuard] = useState<PendingGuardState | null>(null)
  const versionsEtagRef = useRef<string | null>(null)
  const sharedEnvEtagRef = useRef<string | null>(null)
  const hubWasDisconnectedRef = useRef(false)
  const lastVersionEventAtRef = useRef(0)
  const buildFinishFallbackTimerRef = useRef<number | null>(null)
  const activeNoteIdRef = useRef(activeNoteId)
  activeNoteIdRef.current = activeNoteId
  const noteRef = useRef<Note | null>(note)
  noteRef.current = note
  const varOverridesRef = useRef<Record<string, string>>(varOverrides)
  varOverridesRef.current = varOverrides
  const envDraftsRef = useRef<Record<string, string>>({})
  const templateCurrentVarsRef = useRef<Record<string, string>>({})
  const onlineAgentsRef = useRef<OnlinePcAgent[]>([])
  onlineAgentsRef.current = onlineAgents
  const k8sScanSeqRef = useRef<Record<string, number>>({})
  const handleScanK8sRef = useRef<
    (
      onlyEnvIds?: string | string[],
      opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean },
    ) => Promise<Record<string, K8sDiscoveredImage[]>>
  >(async () => ({}))
  const autoDeployCompletedEnvRef = useRef<
    (
      project: TemplateProject,
      envId: string,
      builtFullTag: string,
      updatedVars?: Record<string, string>,
    ) => Promise<void>
  >(async () => {})
  const syncCompletedProjectEnvsRef = useRef<
    (
      project: TemplateProject,
      completedEnvIds: string[],
      plannedOverride?: Record<string, PlannedVarInfo>,
    ) => Promise<string | null>
  >(async () => null)
  const handleApplyStreamEventRef = useRef<(sessionId: string, evt: AgentStreamEvent) => void>(() => {})
  const activeRemoteRunsRef = useRef<Map<string, { profileId: string; sessionId: string }>>(new Map()) // remoteRunId -> { profileId, sessionId }
  const runRetryMetaRef = useRef<Map<string, RunRetryMeta>>(new Map())
  const remoteRunCallbacksRef = useRef<
    Map<
      string,
      {
        sessionId: string
        onCompletedEnvs?: (envs: string[]) => Promise<string | null>
        onOutputChunk?: (chunk: string) => void
        onOutputComplete?: (raw: string, exitCode: number, durationMs: number, machineName: string) => void
        projectId?: string
        envId?: string
        isExec?: boolean
        rawOutput: string
        resolveExec?: () => void
        rejectExec?: (err: Error) => void
        timeoutTimer?: number
      }
    >
  >(new Map())
  const pendingBuildActionRef = useRef<((pickedRemoteId?: string | null) => void) | null>(null)

  const [creatingProfile, setCreatingProfile] = useState(false)
  const [newProfileName, setNewProfileName] = useState('')
  const [cloneCurrentProfile, setCloneCurrentProfile] = useState(true)
  const [renamingProfileId, setRenamingProfileId] = useState<string | null>(null)
  const [renameProfileDraft, setRenameProfileDraft] = useState('')

  const [creatingTemplate, setCreatingTemplate] = useState(false)
  const [newTemplateTitle, setNewTemplateTitle] = useState('')
  const [newTemplatePreset, setNewTemplatePreset] = useState<'convert-current' | 'dual-docker' | 'blank'>('dual-docker')
  const [creatingTemplateBusy, setCreatingTemplateBusy] = useState(false)
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [importLinkOpen, setImportLinkOpen] = useState(false)

  const [envDrafts, setEnvDrafts] = useState<Record<string, string>>({})
  envDraftsRef.current = envDrafts
  const [savingEnv, setSavingEnv] = useState(false)

  const [runs, setRuns] = useState<TerminalRunSession[]>([])
  runsRef.current = runs
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [terminalCollapsed, setTerminalCollapsed] = useState(false)
  const [k8sImagesByEnv, setK8sImagesByEnv] = useState<Record<string, K8sDiscoveredImage[]>>({})
  const [k8sScanStatuses, setK8sScanStatuses] = useState<Record<string, K8sEnvScanStatus>>({})
  const [k8sLogs, setK8sLogs] = useState<K8sVersionLogEntry[]>(() => loadK8sVersionLogs())
  const [recentBuilds, setRecentBuilds] = useState<Record<string, RecentBuildRecord>>(() =>
    loadRecentBuilds(activeNoteId),
  )
  const [savingK8sOverwrite, setSavingK8sOverwrite] = useState(false)
  const [deployingK8sKeys, setDeployingK8sKeys] = useState<Set<string>>(() => new Set())
  const [k8sModalOpen, setK8sModalOpen] = useState(false)
  const [k8sModalTab, setK8sModalTab] = useState<string>('all')
  const lineSeqRef = useRef(1)
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map())
  const activeRunningIdsRef = useRef<Set<string>>(new Set())
  const queuedJobsRef = useRef<QueuedRunJob[]>([])
  const pendingOutputRef = useRef<Map<string, Array<{ stream: 'stdout' | 'stderr' | 'meta'; text: string }>>>(new Map())
  const flushRafRef = useRef<number | null>(null)
  const maxConcurrentRunsRef = useRef<number>(activeProfile.maxConcurrentRuns)
  maxConcurrentRunsRef.current = activeProfile.maxConcurrentRuns
  const drainRunQueueRef = useRef<() => void>(() => {})

  useEffect(() => {
    const syncTimers = cloudSyncTimersRef.current
    return () => {
      if (flushRafRef.current !== null) {
        window.cancelAnimationFrame(flushRafRef.current)
        flushRafRef.current = null
      }
      for (const timer of syncTimers.values()) {
        window.clearTimeout(timer)
      }
      syncTimers.clear()
    }
  }, [])

  useEffect(() => {
    setRecentBuilds(loadRecentBuilds(activeNoteId))
  }, [activeNoteId])

  const scheduleCloudProfileSync = useCallback(
    (
      profile: BuildMachineProfile,
      extra?: { autoDeployK8s?: boolean; uiPrefs?: CloudBuildUiPrefs },
    ) => {
      if (!userId || hydratingFromCloudRef.current) return
      const existingTimer = cloudSyncTimersRef.current.get(profile.id)
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer)
      }
      const timer = window.setTimeout(() => {
        cloudSyncTimersRef.current.delete(profile.id)
        const payload = buildCloudProfilePayload(profile, {
          activeNoteId,
          ...(extra?.autoDeployK8s !== undefined ? { autoDeployK8s: extra.autoDeployK8s } : {}),
          ...(extra?.uiPrefs?.layoutMode ? { layoutMode: extra.uiPrefs.layoutMode } : {}),
          ...(extra?.uiPrefs?.cardDensity ? { cardDensity: extra.uiPrefs.cardDensity } : {}),
          ...(extra?.uiPrefs?.cardColumns ? { cardColumns: extra.uiPrefs.cardColumns } : {}),
        })
        const op = syncedCloudProfileIdsRef.current.has(profile.id)
          ? patchCloudProfile(profile.id, payload)
          : createCloudProfile(payload)
        void op
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [
              ...prev.filter((p) => p.id !== saved.id),
              saved,
            ])
          })
          .catch(() => {
            // Keep local state working when offline
          })
      }, 600)
      cloudSyncTimersRef.current.set(profile.id, timer)
    },
    [activeNoteId, userId],
  )

  const updateStore = useCallback(
    (updater: (prev: BuildToolStoreState) => BuildToolStoreState) => {
      setStoreState((prev) => {
        const next = updater(prev)
        if (next === prev) return prev
        pendingStoreStateRef.current = next
        if (storeSaveTimerRef.current !== null) {
          window.clearTimeout(storeSaveTimerRef.current)
        }
        storeSaveTimerRef.current = window.setTimeout(() => {
          storeSaveTimerRef.current = null
          if (pendingStoreStateRef.current) {
            saveBuildToolStore(pendingStoreStateRef.current, lastLoadedUserIdRef.current)
            pendingStoreStateRef.current = null
          }
        }, 180)
        return next
      })
    },
    [],
  )

  const updateActiveProfile = useCallback(
    (patch: Partial<Omit<BuildMachineProfile, 'id'>>) => {
      updateStore((prev) => {
        const next = updateProfile(prev, getActiveProfile(prev).id, patch)
        const updated = getActiveProfile(next)
        const hasCloudFields =
          patch.agentUrl !== undefined ||
          patch.shell !== undefined ||
          patch.buildkitPlain !== undefined ||
          patch.maxConcurrentRuns !== undefined ||
          patch.workspaceRoot !== undefined ||
          patch.pathOverrides !== undefined ||
          patch.k8sConfigs !== undefined ||
          patch.configBindings !== undefined ||
          patch.defaultTemplateId !== undefined ||
          patch.name !== undefined ||
          patch.hostname !== undefined ||
          patch.platform !== undefined
        if (hasCloudFields) {
          scheduleCloudProfileSync(updated)
        }
        return next
      })
    },
    [scheduleCloudProfileSync, updateStore],
  )

  const updateActiveConfigBinding = useCallback(
    (patch: Partial<ProfileConfigBinding>) => {
      updateStore((prev) => {
        const next = updateProfileConfigBinding(prev, getActiveProfile(prev).id, activeNoteId, patch)
        const updated = getActiveProfile(next)
        const hasCloudFields =
          patch.workspaceRoot !== undefined ||
          patch.pathOverrides !== undefined ||
          patch.k8sConfigs !== undefined
        if (hasCloudFields) {
          scheduleCloudProfileSync(updated)
        }
        return next
      })
    },
    [activeNoteId, scheduleCloudProfileSync, updateStore],
  )

  useEffect(() => {
    setNoteInput(activeNoteId)
  }, [activeNoteId])

  const reconcileIncomingTemplateVars = useCallback((nextVars: Record<string, string>) => {
    const rec = reconcileRemoteTemplateUpdate({
      prevVars: templateCurrentVarsRef.current,
      nextVars,
      varOverrides: varOverridesRef.current,
      envDrafts: envDraftsRef.current,
    })
    if (rec.prunedOverrideKeys.length > 0) {
      setVarOverrides(rec.nextVarOverrides)
    }
    if (rec.prunedDraftKeys.length > 0) {
      setEnvDrafts(rec.nextEnvDrafts)
    }
    return rec.changedKeys
  }, [])

  const loadNote = useCallback(async (targetId: string, silent = false, bypassCache = false) => {
    if (!targetId) return
    if (bypassCache) {
      versionsEtagRef.current = null
    }
    // Instant stale-while-revalidate render from in-memory store
    if (!silent) {
      const cached = useNoteStore.getState().notes.find((n) => n.id === targetId && !n.isDeleted)
      if (cached) {
        setNote(cached)
        setIsReadOnlyPublic(false)
        setLoadingNote(false)
        silent = true
      } else {
        setLoadingNote(true)
      }
    }
    setNoteError(null)
    const acceptIncomingNote = (incoming: Note, readOnly: boolean) => {
      if (
        !shouldAcceptLoadedNote({
          currentNoteId: noteRef.current?.id ?? null,
          currentUpdatedAt: noteRef.current?.updatedAt ?? null,
          incomingNoteId: incoming.id,
          incomingUpdatedAt: incoming.updatedAt ?? null,
          expectedActiveNoteId: activeNoteIdRef.current,
        })
      ) {
        return
      }
      const isSameNoteRefresh =
        noteRef.current?.id === incoming.id &&
        noteRef.current?.updatedAt !== incoming.updatedAt
      if (isSameNoteRefresh) {
        const nextVars = resolveTemplateVariablesMap(
          loadTemplateSchemaFromContent(incoming.content || '', incoming.id).schema,
        )
        reconcileIncomingTemplateVars(nextVars)
      }
      setNote(incoming)
      setIsReadOnlyPublic(readOnly)
    }
    try {
      const privateNote = await getNote(targetId, { bypassCache })
      if (privateNote) {
        acceptIncomingNote(privateNote, false)
        return
      }
      const shared = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(targetId)}`, {
        cache: 'no-store',
      })
      if (shared.note) {
        acceptIncomingNote(shared.note, true)
        return
      }
      if (activeNoteIdRef.current === targetId) {
        setNote(null)
        setNoteError('Không tìm thấy template hoặc bạn không có quyền truy cập.')
      }
    } catch {
      try {
        const shared = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(targetId)}`, {
          cache: 'no-store',
        })
        if (shared.note) {
          acceptIncomingNote(shared.note, true)
          return
        }
      } catch {
        // ignore fallback failure
      }
      if (activeNoteIdRef.current === targetId) {
        setNoteError('Không thể tải Build Template.')
      }
    } finally {
      if (!silent) setLoadingNote(false)
    }
  }, [reconcileIncomingTemplateVars])

  useEffect(() => {
    void loadNote(activeNoteId)
  }, [activeNoteId, loadNote])

  useEffect(() => {
    const unsub1 = onDataChanged(`note-remote:${activeNoteId}`, () => void loadNote(activeNoteId, true, true))
    const unsub2 = onDataChanged(`note:${activeNoteId}`, () => void loadNote(activeNoteId, true, true))
    return () => {
      unsub1()
      unsub2()
    }
  }, [activeNoteId, loadNote])

  const probeAgent = useCallback(
    async (silent = false, targetProfile?: BuildMachineProfile, allowWhenDisabled = false) => {
      if (!allowWhenDisabled && !agentEnabledRef.current) return null
      lastLocalProbeAtRef.current = Date.now()
      const seq = ++connectSeqRef.current
      const profile = targetProfile ?? activeProfile
      if (!silent) setCheckingAgent(true)
      try {
        const { health, pairedToken } = await connectOrAutoPairAgent(profile)
        if (seq !== connectSeqRef.current || !agentEnabledRef.current) return null
        setAgentHealth(health)
        const patch: Partial<Omit<BuildMachineProfile, 'id'>> = {}
        if (pairedToken) patch.token = pairedToken
        if (health.hostname && health.hostname !== profile.hostname) patch.hostname = health.hostname
        if (health.platform && health.platform !== profile.platform) patch.platform = health.platform
        if (Object.keys(patch).length > 0) {
          updateStore((prev) => updateProfile(prev, profile.id, patch))
        }
        if (!silent) {
          toast.success(
            pairedToken
              ? `Đã tự động ghép nối Local Agent (${health.defaultShell})!`
              : `Đã kết nối Local Agent (${health.defaultShell})`,
          )
        }
        return health
      } catch (err) {
        if (seq !== connectSeqRef.current) return null
        setAgentHealth(null)
        const msg = err instanceof Error ? err.message : 'Local Agent đang Offline'
        if (!silent) {
          toast.error(msg)
        }
        return null
      } finally {
        if (!silent && seq === connectSeqRef.current) setCheckingAgent(false)
      }
    },
    [activeProfile, updateStore],
  )

  useEffect(() => {
    if (!isMobileMode && agentEnabledRef.current) {
      void probeAgent(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobileMode])

  // Desktop local-agent liveness: re-probe on visibility/focus/online (3s throttle) + 15s heartbeat while connected
  useEffect(() => {
    if (isMobileMode || !agentEnabled) return
    const triggerProbe = () => {
      if (!agentEnabledRef.current) return
      if (typeof document !== 'undefined' && document.hidden) return
      if (Date.now() - lastLocalProbeAtRef.current < 3000) return
      void probeAgent(true, activeProfileRef.current)
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) triggerProbe()
    }
    window.addEventListener('focus', triggerProbe)
    window.addEventListener('online', triggerProbe)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', triggerProbe)
      window.removeEventListener('online', triggerProbe)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [agentEnabled, isMobileMode, probeAgent])

  const isLocalAgentConnected = Boolean(agentHealth)
  useEffect(() => {
    if (isMobileMode || !isLocalAgentConnected) return
    let cancelled = false
    void fetchLatestAgentVersion().then((ver) => {
      if (!cancelled && ver) setLatestAgentVersion(ver)
    })
    return () => {
      cancelled = true
    }
  }, [isLocalAgentConnected, isMobileMode])

  const hasAgentUpdate = Boolean(
    agentHealth && latestAgentVersion && isAgentVersionNewer(latestAgentVersion, agentHealth.version),
  )

  const handleSelfUpdateAgent = useCallback(async () => {
    if (updatingAgent || !latestAgentVersion) return
    const targetVer = latestAgentVersion
    const currentVer = agentHealth?.version || '?'
    setUpdatingAgent(true)
    const toastId = toast.loading(`Đang cập nhật Local Agent v${currentVer} → v${targetVer}...`)
    try {
      const res = await triggerAgentSelfUpdate(activeProfile)
      if (!res.supported) {
        const isMacOrLinux = /mac|linux/i.test(agentHealth?.platform || '')
        const cmd = isMacOrLinux ? buildUnixInstallCommand() : buildWindowsInstallCommand()
        try {
          await navigator.clipboard.writeText(cmd)
        } catch {
          // ignore clipboard permission errors
        }
        toast.dismiss(toastId)
        toast(`Đã copy lệnh cập nhật Agent lên v${targetVer} — dán vào terminal để hoàn tất 1 lần này.`, {
          icon: '📋',
          duration: 6000,
        })
        await confirmDialog(
          `Cập nhật Local Agent lên v${targetVer}`,
          `Agent đang chạy (v${currentVer}) là bản cũ chưa hỗ trợ tự cập nhật từ giao diện.\n\nLệnh đã được copy sẵn:\n${cmd}\n\nDán lệnh này vào ${isMacOrLinux ? 'Terminal' : 'PowerShell'} rồi Enter. Từ bản v${targetVer} trở đi bạn có thể bấm nút Cập nhật ngay trên web!`,
          'Đã hiểu',
        )
        return
      }
      if (!res.ok) {
        toast.error(res.error || 'Không thể cập nhật Local Agent.', { id: toastId })
        return
      }
      const expectedVer = res.toVersion || targetVer
      for (let attempt = 0; attempt < 22; attempt += 1) {
        await new Promise((r) => window.setTimeout(r, 700))
        try {
          const fresh = await checkAgentHealth(activeProfile)
          if (fresh && isAgentVersionAtLeast(fresh.version, expectedVer)) {
            setAgentHealth(fresh)
            toast.success(`Đã cập nhật Local Agent lên v${fresh.version} ✓`, { id: toastId })
            return
          }
        } catch {
          // agent is restarting
        }
      }
      toast('Đã gửi lệnh cập nhật — hãy bấm kiểm tra lại sau vài giây.', { id: toastId, icon: '⏳' })
      void probeAgent(true, activeProfile)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật Local Agent', { id: toastId })
    } finally {
      setUpdatingAgent(false)
    }
  }, [activeProfile, agentHealth?.platform, agentHealth?.version, latestAgentVersion, probeAgent, updatingAgent])

  useEffect(() => {
    if (isMobileMode || !agentEnabled || !isLocalAgentConnected) return
    const timer = window.setInterval(() => {
      if (!agentEnabledRef.current) return
      if (typeof document !== 'undefined' && document.hidden) return
      void probeAgent(true, activeProfileRef.current)
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [agentEnabled, isLocalAgentConnected, isMobileMode, probeAgent])

  const reattachActiveRemoteRuns = useCallback((onlyProfileId?: string) => {
    if (!isBuildHubConnected() || activeRemoteRunsRef.current.size === 0) return
    for (const [remoteRunId, info] of Array.from(activeRemoteRunsRef.current.entries())) {
      if (onlyProfileId && info.profileId !== onlyProfileId) continue
      const targetSessionId = info.sessionId
      void sendRunAttach<RemoteRunAttachPayload>(info.profileId, remoteRunId)
        .then((buf) => {
          if (!buf || !Array.isArray(buf.lines)) return
          pendingOutputRef.current.delete(targetSessionId)
          setRuns((prev) =>
            prev.map((r) => {
              if (r.id !== targetSessionId) return r
              let nextSteps = r.steps
              if (Array.isArray(buf.steps) && buf.steps.length > 0) {
                if (r.steps.length > buf.steps.length) {
                  const byId = new Map(buf.steps.map((s) => [s.id, s]))
                  nextSteps = r.steps.map((s) => byId.get(s.id) ?? s)
                } else {
                  nextSteps = buf.steps
                }
              }
              return {
                ...r,
                steps: nextSteps,
                lines:
                  targetSessionId !== remoteRunId
                    ? r.lines
                    : appendLinesWithCap(
                        [],
                        buf.lines.map((l) => ({
                          id: lineSeqRef.current++,
                          stream: l.stream,
                          text: l.data,
                        })),
                      ),
              }
            }),
          )
          if (buf.pendingCompletion) {
            const pendingEvt = buf.pendingCompletion
            const cb = remoteRunCallbacksRef.current.get(remoteRunId)
            if (cb?.timeoutTimer !== undefined) {
              window.clearTimeout(cb.timeoutTimer)
            }
            remoteRunCallbacksRef.current.delete(remoteRunId)
            handleApplyStreamEventRef.current(targetSessionId, pendingEvt)
            activeRemoteRunsRef.current.delete(remoteRunId)
            if (pendingEvt.type === 'run_end') {
              if (pendingEvt.completedEnvs?.length && cb?.onCompletedEnvs) {
                void cb.onCompletedEnvs(pendingEvt.completedEnvs).then((syncNote) => {
                  if (syncNote) {
                    setRuns((prev) =>
                      prev.map((r) => (r.id === targetSessionId ? { ...r, noteSyncStatus: syncNote } : r)),
                    )
                  }
                })
              }
              if (cb?.projectId && cb?.envId) {
                sendTemplateLiveMessage({
                  type: 'build_finished',
                  projectId: cb.projectId,
                  envId: cb.envId,
                  status: pendingEvt.ok ? 'success' : 'error',
                })
              }
              if (cb?.isExec && !pendingEvt.ok && pendingEvt.error && !cb.rawOutput) {
                cb.rejectExec?.(new Error(pendingEvt.error))
              } else {
                cb?.resolveExec?.()
              }
            }
          }
        })
        .catch(() => {
          // Keep entry if agent temporarily offline during reconnect
        })
    }
  }, [])

  const attachRemoteRunsForProfile = useCallback(async (profileId: string) => {
    if (!profileId || !isBuildHubConnected()) return
    if (autoAttachInFlightRef.current.has(profileId)) return
    autoAttachInFlightRef.current.add(profileId)
    try {
      const res = await sendListRuns(profileId)
      const remoteRuns = Array.isArray(res?.runs) ? res.runs : []
      const candidates = remoteRuns.filter((r) => r.active).slice(0, 3)
      if (candidates.length === 0 && runsRef.current.length === 0 && remoteRuns.length > 0) {
        candidates.push(remoteRuns[0])
      }
      for (const summary of candidates) {
        if (!summary?.runId) continue
        const existing = runsRef.current.find((r) => r.id === summary.runId)
        if (existing && existing.status === 'running' && existing.lines.length > 0 && !summary.active) {
          // fall through to refresh final state
        } else if (existing && existing.status === summary.status && existing.lines.length > 0) {
          continue
        }
        const buf = await sendRunAttach<RemoteRunAttachPayload>(profileId, summary.runId).catch(() => null)
        if (!buf) continue
        const lines = Array.isArray(buf.lines)
          ? buf.lines.map((l) => ({
              id: lineSeqRef.current++,
              stream: l.stream,
              text: l.data,
            }))
          : []
        const machineName =
          onlineAgentsRef.current.find((a) => a.profileId === profileId)?.machineName || 'PC Remote'
        if (buf.active !== false && !buf.pendingCompletion) {
          activeRemoteRunsRef.current.set(summary.runId, { profileId, sessionId: summary.runId })
        }
        const finalStatus = buf.pendingCompletion?.type === 'run_end'
          ? buf.pendingCompletion.aborted
            ? 'aborted'
            : buf.pendingCompletion.ok
              ? 'success'
              : 'error'
          : (buf.status || summary.status || 'running')
        setRuns((prev) => {
          const idx = prev.findIndex((r) => r.id === summary.runId)
          pendingOutputRef.current.delete(summary.runId)
          const restoredSteps = Array.isArray(buf.steps) ? buf.steps : []
          if (idx >= 0) {
            return prev.map((r) =>
              r.id === summary.runId
                ? {
                    ...r,
                    status: finalStatus,
                    durationMs: buf.durationMs ?? r.durationMs,
                    steps: restoredSteps.length > 0 ? restoredSteps : r.steps,
                    lines: lines.length > 0 ? appendLinesWithCap([], lines) : r.lines,
                  }
                : r,
            )
          }
          return appendSessionWithCap(prev, {
            id: summary.runId,
            agentRunId: summary.runId,
            title: buf.title || summary.title || `Remote · ${machineName}`,
            cwd: buf.cwd || summary.cwd || '',
            status: finalStatus,
            startedAt: buf.startedAt || summary.startedAt || Date.now(),
            durationMs: buf.durationMs ?? summary.durationMs ?? undefined,
            lines: appendLinesWithCap([], lines),
            steps: restoredSteps,
            isObserver: true,
            remoteLabel: machineName,
          })
        })
        if (summary.active) {
          setActiveRunId((prev) => prev || summary.runId)
        }
      }
    } catch {
      // Agent may be < v2.1.0 without list_runs support
    } finally {
      autoAttachInFlightRef.current.delete(profileId)
    }
  }, [])

  // Build Tool v2: Cloud Bootstrap (SWR IndexedDB first) + Hub WS + One-time legacy migration
  useEffect(() => {
    if (!userId) return
    let cancelled = false

    const applyBootstrap = (
      data: Awaited<ReturnType<typeof fetchBuildBootstrap>>,
      isFresh = false,
    ) => {
      if (cancelled) return
      const profiles = data.profiles || []
      setCloudProfiles(profiles)
      for (const p of profiles) syncedCloudProfileIdsRef.current.add(p.id)
      setCloudSharedEnv(data.sharedEnv || [])
      setCloudK8sConfigs(data.k8sConfigs || [])
      if (isFresh && !hubAgentsSyncedRef.current) {
        setOnlineAgents(data.onlineAgents || [])
        const map = new Map<string, number>()
        for (const a of data.onlineAgents || []) map.set(a.profileId, a.connectedAt)
        prevOnlineAgentsMapRef.current = map
      }

      const autoTargetId =
        isMobileMode && !selectedRemoteProfileIdRef.current && data.onlineAgents?.length === 1
          ? data.onlineAgents[0].profileId
          : selectedRemoteProfileIdRef.current

      if (profiles.length > 0) {
        hydratingFromCloudRef.current = true
        setStoreState((prev) => {
          const merged = mergeCloudProfilesIntoStore(prev, profiles, {
            preferredActiveId: autoTargetId,
            isMobileMode,
          })
          if (isMobileMode && !queryNoteId) {
            const chosenCloud =
              profiles.find((p) => p.id === merged.activeProfileId) ??
              profiles.find((p) => p.isDefault) ??
              profiles[0]
            const cloudNoteId = chosenCloud?.defaultTemplateId || chosenCloud?.uiPrefs?.activeNoteId
            if (cloudNoteId && cloudNoteId !== merged.noteId) {
              merged.noteId = cloudNoteId
            }
          }
          saveBuildToolStore(merged, userId)
          return merged
        })
        window.setTimeout(() => {
          hydratingFromCloudRef.current = false
        }, 0)
      }

      const activeCloudProf =
        profiles.find((p) => p.id === autoTargetId) ??
        profiles.find((p) => p.isDefault) ??
        profiles[0]
      if (activeCloudProf) {
        setAutoDeployK8s(Boolean(activeCloudProf.autoDeployK8s))
        const prefsBuild = useUserPrefsStore.getState().prefs.build
        if (!prefsBuild?.layoutMode && activeCloudProf.uiPrefs?.layoutMode) {
          setLayoutMode(activeCloudProf.uiPrefs.layoutMode)
        }
        if (!prefsBuild?.cardDensity && activeCloudProf.uiPrefs?.cardDensity) {
          setCardDensity(activeCloudProf.uiPrefs.cardDensity)
        }
        if (!prefsBuild?.cardColumns && isValidCardColumns(activeCloudProf.uiPrefs?.cardColumns)) {
          setCardColumns(activeCloudProf.uiPrefs.cardColumns)
        }
      }
      if (isMobileMode && data.onlineAgents?.length === 1) {
        setSelectedRemoteProfileId((prev) => prev || data.onlineAgents[0].profileId)
      }
      if (isFresh) {
        setCloudBootstrapLoaded(true)
      }
    }

    void getCachedBuildBootstrap(userId).then((cached) => {
      if (cached && !cancelled) applyBootstrap(cached, false)
    })
    void fetchBuildBootstrap(userId)
      .then(async (fresh) => {
        if (cancelled) return
        applyBootstrap(fresh, true)
        // One-time silent migration of legacy localStorage profiles (strips loopback token)
        const migKey = `tool_build_cloud_migrated_v2:${userId}`
        if (fresh.profiles.length === 0 && !localStorage.getItem(migKey)) {
          const payload = mapLegacyLocalStoreToCloudPayload(loadBuildToolStore(userId))
          for (const p of payload.profiles) {
            await createCloudProfile(p).catch(() => {})
          }
          localStorage.setItem(migKey, '1')
          const refreshed = await fetchBuildBootstrap(userId).catch(() => null)
          if (refreshed) applyBootstrap(refreshed, true)
        }
      })
      .catch(() => {
        // Offline or unmigrated D1 — local fallback stays functional
        if (!cancelled) setCloudBootstrapLoaded(true)
      })

    const unsubHub = connectBuildHub(userId, {
      onConnectionChange: (connected) => {
        setHubConnected(connected)
        if (!connected) {
          hubWasDisconnectedRef.current = true
          return
        }
        if (hubWasDisconnectedRef.current) {
          hubWasDisconnectedRef.current = false
          void fetchSharedEnvFast(userId, sharedEnvEtagRef.current)
            .then((res) => {
              if (!cancelled && !res.notModified) {
                sharedEnvEtagRef.current = res.etag
                setCloudSharedEnv(res.sharedEnv)
              }
            })
            .catch(() => {})
        }
        reattachActiveRemoteRuns()
        const targetId = selectedRemoteProfileIdRef.current
        if (targetId) {
          void attachRemoteRunsForProfile(targetId)
        }
      },
      onAgentsOnline: (agents) => {
        hubAgentsSyncedRef.current = true
        const prevMap = prevOnlineAgentsMapRef.current
        const nextMap = new Map<string, number>()
        const reconnectedIds: string[] = []
        for (const a of agents) {
          nextMap.set(a.profileId, a.connectedAt)
          const prevConnectedAt = prevMap.get(a.profileId)
          if (prevConnectedAt === undefined || prevConnectedAt !== a.connectedAt) {
            reconnectedIds.push(a.profileId)
          }
        }
        prevOnlineAgentsMapRef.current = nextMap
        setOnlineAgents(agents)

        const curSelected = selectedRemoteProfileIdRef.current
        let nextSelected = curSelected && agents.some((a) => a.profileId === curSelected) ? curSelected : null
        if (!nextSelected && lastPreferredRemoteProfileIdRef.current) {
          if (agents.some((a) => a.profileId === lastPreferredRemoteProfileIdRef.current)) {
            nextSelected = lastPreferredRemoteProfileIdRef.current
          }
        }
        if (!nextSelected && isMobileMode && agents.length === 1) {
          nextSelected = agents[0].profileId
        }
        if (nextSelected !== curSelected) {
          setSelectedRemoteProfileId(nextSelected)
          if (nextSelected && isMobileMode) {
            setStoreState((s) =>
              s.profiles.some((p) => p.id === nextSelected) && s.activeProfileId !== nextSelected
                ? { ...s, activeProfileId: nextSelected }
                : s,
            )
          }
        }

        // Re-attach missed run output when a PC reconnects mid-build
        for (const profId of reconnectedIds) {
          reattachActiveRemoteRuns(profId)
          if (nextSelected === profId) {
            void attachRemoteRunsForProfile(profId)
          }
        }
        // On desktop, if local agent is offline and our active profile came online remotely, re-probe local
        if (
          !isMobileMode &&
          !agentHealthRef.current &&
          agentEnabledRef.current &&
          reconnectedIds.includes(activeProfileRef.current.id) &&
          Date.now() - lastLocalProbeAtRef.current >= 3000
        ) {
          void probeAgent(true, activeProfileRef.current)
        }
      },
      onAgentStatus: (status) => {
        if (!status.profileId) return
        setOnlineAgents((prev) =>
          prev.map((a) =>
            a.profileId === status.profileId
              ? {
                  ...a,
                  ...(status.activeRuns !== undefined ? { activeRuns: status.activeRuns } : {}),
                  ...(status.hostname ? { hostname: status.hostname } : {}),
                  ...(status.platform ? { platform: status.platform } : {}),
                  ...(status.agentVersion ? { agentVersion: status.agentVersion } : {}),
                  ...(status.defaultShell ? { defaultShell: status.defaultShell } : {}),
                  ...(status.detectedShells ? { detectedShells: status.detectedShells } : {}),
                }
              : a,
          ),
        )
      },
      onSharedEnvChanged: (payload) => {
        void fetchSharedEnvFast(userId, null)
          .then((res) => {
            if (!cancelled && !res.notModified) {
              sharedEnvEtagRef.current = res.etag
              setCloudSharedEnv(res.sharedEnv)
            }
          })
          .catch(() => {})
        if (payload?.actorClientId !== CLIENT_TAB_ID) {
          if (payload?.deleted && payload.envKey) {
            toast(`Env dùng chung đã xoá ${payload.envKey}`, { icon: '🔄' })
          } else if (payload?.envKey) {
            toast(`Env dùng chung ${payload.envKey} vừa được cập nhật`, { icon: '🔄' })
          }
        }
      },
      onProfilesChanged: () => {
        void fetchBuildBootstrap(userId, { force: true }).then((fresh) => applyBootstrap(fresh, true)).catch(() => {})
      },
      onBuildEvent: (payload) => {
        const evt = payload.event
        const runId = evt.runId
        // Ignore mirrored cloud events for runs already streaming locally via HTTP NDJSON
        if (activeLocalAgentRunIdsRef.current.has(runId)) return
        const isOwnerTab = shouldOwnRunSideEffects(payload.originClientId, CLIENT_TAB_ID)
        const cb = remoteRunCallbacksRef.current.get(runId)
        const sessionId = cb?.sessionId ?? activeRemoteRunsRef.current.get(runId)?.sessionId ?? runId

        if (evt.type === 'run_start') {
          if ((cb?.isExec || evt.isExec) && !cb) return
          if (!cb?.isExec) {
            if (payload.profileId) {
              activeRemoteRunsRef.current.set(runId, { profileId: payload.profileId, sessionId })
            }
            const machineName =
              onlineAgentsRef.current.find((a) => a.profileId === payload.profileId)?.machineName ||
              'PC Remote'
            setRuns((prev) => {
              if (prev.some((r) => r.id === sessionId)) {
                return prev.map((r) =>
                  r.id === sessionId && r.steps.length === 0 && evt.steps?.length
                    ? {
                        ...r,
                        agentRunId: runId,
                        steps: evt.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' as const })),
                      }
                    : r.id === sessionId
                      ? { ...r, agentRunId: runId }
                      : r,
                )
              }
              return appendSessionWithCap(prev, {
                id: sessionId,
                agentRunId: runId,
                title: evt.title || (isOwnerTab ? 'Remote Build' : `Remote · ${machineName}`),
                cwd: evt.cwd,
                status: 'running',
                startedAt: evt.startedAt || Date.now(),
                lines: [],
                steps: (evt.steps ?? []).map((s) => ({ id: s.id, label: s.label, status: 'pending' as const })),
                isObserver: !isOwnerTab,
                remoteLabel: machineName,
              })
            })
            if (isOwnerTab) {
              setTerminalOpen(true)
              setTerminalCollapsed(false)
              setActiveRunId(sessionId)
            }
          }
        } else if (evt.type === 'output' && cb) {
          const MAX_RAW_OUTPUT = 256 * 1024
          if (cb.rawOutput.length < MAX_RAW_OUTPUT) {
            cb.rawOutput += evt.data.slice(0, MAX_RAW_OUTPUT - cb.rawOutput.length)
          }
          cb.onOutputChunk?.(evt.data)
        }
        if (!cb?.isExec) {
          handleApplyStreamEventRef.current(sessionId, evt)
        }
        if (evt.type === 'run_end') {
          if (cb?.timeoutTimer !== undefined) {
            window.clearTimeout(cb.timeoutTimer)
          }
          activeRemoteRunsRef.current.delete(runId)
          if (cb?.onOutputComplete) {
            const machineName =
              onlineAgentsRef.current.find((a) => a.profileId === payload.profileId)?.machineName || 'PC Remote'
            cb.onOutputComplete(cb.rawOutput, evt.exitCode, evt.durationMs, machineName)
          }
          if (isOwnerTab && evt.completedEnvs?.length && cb?.onCompletedEnvs) {
            void cb.onCompletedEnvs(evt.completedEnvs).then((syncNote) => {
              if (syncNote) {
                setRuns((prev) =>
                  prev.map((r) => (r.id === sessionId ? { ...r, noteSyncStatus: syncNote } : r)),
                )
              }
            })
          }
          if (isOwnerTab && cb?.projectId && cb?.envId) {
            sendTemplateLiveMessage({
              type: 'build_finished',
              projectId: cb.projectId,
              envId: cb.envId,
              status: evt.ok ? 'success' : 'error',
            })
          }
          if (cb?.isExec && !evt.ok && evt.error && !cb.rawOutput) {
            cb.rejectExec?.(new Error(evt.error))
          } else {
            cb?.resolveExec?.()
          }
          remoteRunCallbacksRef.current.delete(runId)
        }
      },
    })

    return () => {
      cancelled = true
      for (const cb of remoteRunCallbacksRef.current.values()) {
        if (cb.timeoutTimer !== undefined) window.clearTimeout(cb.timeoutTimer)
      }
      unsubHub()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isMobileMode])

  // Build Tool v2: Template Live WS (`build-template:{noteId}`)
  useEffect(() => {
    if (!activeNoteId || !userId) return
    versionsEtagRef.current = null
    setActiveBuilds([])
    let wasDisconnected = false
    const unsubTpl = connectBuildTemplateLive(activeNoteId, {
      onConnectionChange: (connected) => {
        if (!connected) {
          wasDisconnected = true
          return
        }
        if (wasDisconnected) {
          wasDisconnected = false
          void loadNote(activeNoteId, true, true)
        }
      },
      onActiveBuildsSnapshot: (builds) => setActiveBuilds(builds),
      onBuildStarted: (build) =>
        setActiveBuilds((prev) => [
          ...prev.filter((b) => !(b.projectId === build.projectId && b.envId === build.envId)),
          build,
        ]),
      onBuildFinished: ({ projectId, envId, status }) => {
        setActiveBuilds((prev) =>
          prev.filter((b) => !(b.projectId === projectId && b.envId === envId)),
        )
        if (status === 'success') {
          const finishedAt = Date.now()
          if (buildFinishFallbackTimerRef.current !== null) {
            window.clearTimeout(buildFinishFallbackTimerRef.current)
          }
          buildFinishFallbackTimerRef.current = window.setTimeout(() => {
            buildFinishFallbackTimerRef.current = null
            if (lastVersionEventAtRef.current >= finishedAt) return
            void fetchTemplateVersionsFast(activeNoteId, versionsEtagRef.current)
              .then((fast) => {
                if (!fast.notModified) {
                  versionsEtagRef.current = fast.etag
                  void loadNote(activeNoteId, true, true)
                }
              })
              .catch(() => {})
          }, 1500)
        }
      },
      onVersionUpdated: (payload) => {
        if (payload.reason === 'k8s-config-updated' || payload.reason === 'k8s-config-deleted') {
          void fetchBuildBootstrap(userId, { force: true })
            .then((fresh) => {
              setCloudK8sConfigs(fresh.k8sConfigs || [])
            })
            .catch(() => {})
          return
        }
        lastVersionEventAtRef.current = Date.now()
        if (buildFinishFallbackTimerRef.current !== null) {
          window.clearTimeout(buildFinishFallbackTimerRef.current)
          buildFinishFallbackTimerRef.current = null
        }
        versionsEtagRef.current = null
        if (payload.actorClientId === CLIENT_TAB_ID) return
        if (payload.variables && Object.keys(payload.variables).length > 0 && noteRef.current?.id === activeNoteId) {
          const currentNote = noteRef.current
          if ((payload.updatedAt ?? 0) >= (currentNote.updatedAt ?? 0)) {
            const parsed = parseStructuredTemplateJson(currentNote.content || '')
            if (parsed) {
              const patched = patchSchemaVariables(parsed, payload.variables)
              if (patched.changedCount > 0) {
                const optimisticNote: Note = {
                  ...currentNote,
                  content: serializeBuildTemplateSchema(patched.schema),
                  updatedAt: payload.updatedAt ?? currentNote.updatedAt,
                  lastEditedBy: payload.lastEditedBy ?? currentNote.lastEditedBy,
                }
                setNote(optimisticNote)
              }
            }
            const changed = reconcileIncomingTemplateVars(payload.variables)
            if (payload.reason === 'revert') {
              toast('Một máy khác vừa hoàn tác version — đã tự đồng bộ!', { icon: '↩️' })
            } else if (changed.length > 0) {
              const preview = changed
                .slice(0, 3)
                .map((c) => `${c.key}=${c.nextValue}`)
                .join(', ')
              const extra = changed.length > 3 ? ` +${changed.length - 3}` : ''
              toast(`Đã đồng bộ version mới: ${preview}${extra}`, { icon: '🔄' })
            }
          }
        } else if (payload.reason === 'revert') {
          toast('Một máy khác vừa hoàn tác version — đã tự đồng bộ!', { icon: '↩️' })
        }
        void loadNote(activeNoteId, true, true)
      },
      onK8sSynced: (payload) => {
        if (payload.actorClientId === CLIENT_TAB_ID) return
        toast(`K8s ${payload.envId.toUpperCase()} đã đồng bộ ${payload.versionTag || ''}`, { icon: '✓' })
        void handleScanK8sRef.current(payload.envId, { openModal: false, silent: true })
      },
    })
    return () => {
      if (buildFinishFallbackTimerRef.current !== null) {
        window.clearTimeout(buildFinishFallbackTimerRef.current)
        buildFinishFallbackTimerRef.current = null
      }
      unsubTpl()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteId, userId])

  const handleRefreshOnlineAgents = useCallback(async () => {
    if (!userId) return
    setRefreshingAgents(true)
    try {
      const fresh = await fetchBuildBootstrap(userId, { force: true })
      const profiles = fresh.profiles || []
      setCloudProfiles(profiles)
      for (const p of profiles) syncedCloudProfileIdsRef.current.add(p.id)
      setOnlineAgents(fresh.onlineAgents || [])
      if (profiles.length > 0) {
        hydratingFromCloudRef.current = true
        setStoreState((prev) => {
          const merged = mergeCloudProfilesIntoStore(prev, profiles, {
            preferredActiveId: selectedRemoteProfileIdRef.current,
            isMobileMode,
          })
          saveBuildToolStore(merged, userId)
          return merged
        })
        window.setTimeout(() => {
          hydratingFromCloudRef.current = false
        }, 0)
      }
      if (fresh.onlineAgents?.length > 0) {
        toast.success(`Có ${fresh.onlineAgents.length} PC đang Online`)
      } else {
        toast('Chưa có PC nào đang Online', { icon: '💻' })
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không làm mới được danh sách PC')
    } finally {
      setRefreshingAgents(false)
    }
  }, [isMobileMode, userId])

  const selectRemotePc = useCallback(
    (agent: OnlinePcAgent) => {
      lastPreferredRemoteProfileIdRef.current = agent.profileId
      selectedRemoteProfileIdRef.current = agent.profileId
      setSelectedRemoteProfileId(agent.profileId)
      const matchedCloud = cloudProfilesRef.current.find((p) => p.id === agent.profileId)
      if (matchedCloud) {
        setAutoDeployK8s(Boolean(matchedCloud.autoDeployK8s))
      }
      setStoreState((prev) => {
        if (!prev.profiles.some((p) => p.id === agent.profileId) || prev.activeProfileId === agent.profileId) {
          return prev
        }
        const next = { ...prev, activeProfileId: agent.profileId }
        saveBuildToolStore(next, userId)
        return next
      })
      void attachRemoteRunsForProfile(agent.profileId)
    },
    [attachRemoteRunsForProfile, userId],
  )

  // Auto Cloud-Pair on PC: whenever Local Agent v2.0+ is connected & logged in,
  // pair automatically with a unique per-PC profile so mobile immediately sees it Online!
  useEffect(() => {
    if (!userId || isMobileMode || !agentHealth || !cloudBootstrapLoaded) return
    if (manualCloudRevokedRef.current) return
    if (!isAgentVersionAtLeast(agentHealth.version, '2.0.0')) return

    const attemptKey = `${userId}:${agentHealth.hostname || ''}:${agentHealth.platform || ''}:${activeProfile.id}`
    if (autoCloudPairAttemptedRef.current === attemptKey) return

    if (
      !shouldTriggerAutoCloudPair({
        activeProfile,
        cloudProfiles,
        health: agentHealth,
      })
    ) {
      autoCloudPairAttemptedRef.current = attemptKey
      return
    }

    autoCloudPairAttemptedRef.current = attemptKey
    let cancelled = false
    void (async () => {
      try {
        const resolved = resolveAutoCloudPairProfileId({
          activeProfile,
          cloudProfiles,
          health: agentHealth,
        })
        const nextName =
          resolved.shouldAdoptId && activeProfile.name === 'Mặc định' && agentHealth.hostname
            ? agentHealth.hostname
            : activeProfile.name
        const profileToSync: BuildMachineProfile = {
          ...activeProfile,
          id: resolved.targetProfileId,
          name: nextName,
          hostname: agentHealth.hostname || activeProfile.hostname,
          platform: agentHealth.platform || activeProfile.platform,
        }
        const payload = buildCloudProfilePayload(profileToSync, {
          activeNoteId,
          autoDeployK8s,
          layoutMode,
          cardDensity,
          cardColumns,
          isDefault: cloudProfiles.length === 0,
        })
        const savedProfile = resolved.needsCreate
          ? await createCloudProfile(payload)
          : await patchCloudProfile(resolved.targetProfileId, payload)
        syncedCloudProfileIdsRef.current.add(savedProfile.id)
        if (cancelled) return

        setCloudProfiles((prev) => [
          ...prev.filter((p) => p.id !== savedProfile.id),
          savedProfile,
        ])

        const issued = await issueProfilePairToken(resolved.targetProfileId)
        const pairRes = await cloudPairLocalAgent(activeProfile, {
          apiBaseUrl: getApiBaseUrl(),
          machineToken: issued.machineToken,
          profileId: issued.profileId,
          profileName: issued.profileName,
        })
        if (cancelled) return

        setAgentHealth((prev) =>
          prev
            ? {
                ...prev,
                cloudConnected: Boolean(pairRes.cloudConnected),
                cloudProfileId: issued.profileId,
                cloudProfileName: issued.profileName,
                cloudError: pairRes.cloudError ?? null,
              }
            : prev,
        )
        if (resolved.shouldAdoptId) {
          hydratingFromCloudRef.current = true
          setStoreState((prev) => {
            const exists = prev.profiles.some((p) => p.id === resolved.targetProfileId)
            const nextProfiles = exists
              ? prev.profiles.map((p) =>
                  p.id === resolved.targetProfileId ? { ...p, ...profileToSync } : p,
                )
              : prev.profiles.map((p) =>
                  p.id === activeProfile.id ? { ...p, ...profileToSync } : p,
                )
            const next = {
              ...prev,
              activeProfileId: resolved.targetProfileId,
              profiles: nextProfiles,
            }
            saveBuildToolStore(next, userId)
            return next
          })
          window.setTimeout(() => {
            hydratingFromCloudRef.current = false
          }, 0)
        }

        // Refresh agent health silently so cloudConnected reflects true immediately
        void probeAgent(true, { ...activeProfile, id: resolved.targetProfileId })
        toast.success('PC đã tự kết nối Cloud — điện thoại cùng account có thể thao tác ngay!')
      } catch {
        // Non-blocking: user can still pair manually in Agent tab
      }
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteId, activeProfile, agentHealth, autoDeployK8s, cardColumns, cardDensity, cloudBootstrapLoaded, cloudProfiles, isMobileMode, layoutMode, userId])

  const handleDisconnectAgent = useCallback(() => {
    connectSeqRef.current += 1
    agentEnabledRef.current = false
    setAgentEnabled(false)
    saveAgentEnabled(false)
    setAgentHealth(null)
    setCheckingAgent(false)
    setOpeningAgent(false)

    const queuedIds = new Set(queuedJobsRef.current.map((j) => j.sessionId))
    for (const j of queuedJobsRef.current) {
      if (j.projectId && j.envId) {
        sendTemplateLiveMessage({ type: 'build_finished', projectId: j.projectId, envId: j.envId, status: 'aborted' })
      }
    }
    queuedJobsRef.current = []
    for (const cb of remoteRunCallbacksRef.current.values()) {
      if (cb.timeoutTimer !== undefined) window.clearTimeout(cb.timeoutTimer)
      cb.rejectExec?.(new Error('Đã tắt kết nối Terminal Build.'))
    }
    remoteRunCallbacksRef.current.clear()
    activeRemoteRunsRef.current.clear()
    for (const ctrl of abortControllersRef.current.values()) {
      ctrl.abort()
    }
    abortControllersRef.current.clear()
    activeRunningIdsRef.current.clear()
    pendingOutputRef.current.clear()
    if (flushRafRef.current !== null) {
      window.cancelAnimationFrame(flushRafRef.current)
      flushRafRef.current = null
    }
    setRuns((prev) =>
      prev.map((r) =>
        r.status === 'running' || r.status === 'queued' || queuedIds.has(r.id)
          ? {
              ...r,
              status: 'aborted',
              durationMs: r.status === 'running' ? Date.now() - r.startedAt : 0,
              lines: appendLinesWithCap(r.lines, [
                {
                  id: lineSeqRef.current++,
                  stream: 'meta',
                  text: '\n⊘ Đã tắt kết nối Terminal Build.\n',
                },
              ]),
            }
          : r,
      ),
    )
    toast('Đã tắt kết nối Terminal Build', { icon: '🔌' })
  }, [])

  const handleOpenLocalAgent = useCallback(async () => {
    if (openingAgent) return
    agentEnabledRef.current = true
    setAgentEnabled(true)
    saveAgentEnabled(true)
    const seq = ++connectSeqRef.current
    setOpeningAgent(true)
    try {
      const direct = await probeAgent(true, undefined, true)
      if (direct) {
        toast.success(`Đã kết nối Terminal local (${direct.defaultShell})!`)
        return
      }
      if (!agentEnabledRef.current) return
      triggerLocalAgentProtocol()
      toast('Đang mở Local Terminal Agent...', { icon: '🚀' })

      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        await new Promise((r) => window.setTimeout(r, 600))
        if (!agentEnabledRef.current || connectSeqRef.current > seq + 1) return
        try {
          const { health, pairedToken } = await connectOrAutoPairAgent(activeProfile)
          if (!agentEnabledRef.current) return
          setAgentHealth(health)
          const patch: Partial<Omit<BuildMachineProfile, 'id'>> = {}
          if (pairedToken) patch.token = pairedToken
          if (health.hostname) patch.hostname = health.hostname
          if (health.platform) patch.platform = health.platform
          if (Object.keys(patch).length > 0) {
            updateStore((prev) => updateProfile(prev, activeProfile.id, patch))
          }
          toast.success(`Đã mở & tự kết nối Terminal (${health.defaultShell})!`)
          return
        } catch {
          // continue polling
        }
      }

      if (!agentEnabledRef.current) return
      navigate('/settings?tab=agent')
      toast.error('Chưa thấy Agent phản hồi — đã mở Cài đặt → Local Agent.')
    } finally {
      setOpeningAgent(false)
    }
  }, [activeProfile, navigate, openingAgent, probeAgent, updateStore])

  // Single source of truth: Structured Schema (auto-parsed from legacy HTML if needed)
  const { schema, isStructured } = useMemo(
    () => loadTemplateSchemaFromContent(note?.content ?? '', note?.id),
    [note?.content, note?.id],
  )

  const role = useMemo(() => {
    if (!note || isReadOnlyPublic) return 'view'
    return resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email)
  }, [note, isReadOnlyPublic, user?.uid, user?.email])
  const isOwner = role === 'owner'
  const canEditNote = Boolean(note && !isReadOnlyPublic && canEditRole(role))

  const schemaTabs = useMemo(() => resolveSchemaTabs(schema), [schema])
  const tabMap = useMemo(() => new Map(schemaTabs.map((t) => [t.id, t])), [schemaTabs])
  const homeTabs = useMemo(() => schemaTabs.filter(isVisibleOnHome), [schemaTabs])
  const homeProjects = useMemo(
    () =>
      schema.projects.filter((p) => {
        if (!isVisibleOnHome(p)) return false
        const tab = tabMap.get(resolveProjectTabId(p, schemaTabs))
        return tab ? isVisibleOnHome(tab) : true
      }),
    [schema.projects, schemaTabs, tabMap],
  )
  const hiddenHomeCount = schema.projects.length - homeProjects.length
  const moduleGroups = useMemo(
    () => Array.from(new Set(homeProjects.map((p) => p.group).filter(Boolean))),
    [homeProjects],
  )
  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return homeProjects.filter((p) => {
      if (kindFilter !== 'all' && resolveProjectTabId(p, schemaTabs) !== kindFilter) return false
      if (groupFilter !== 'ALL' && p.group !== groupFilter) return false
      if (q && !p.name.toLowerCase().includes(q) && !p.group.toLowerCase().includes(q) && !p.relativePath.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [homeProjects, schemaTabs, kindFilter, groupFilter, searchQuery])

  const feProjects = useMemo(() => schema.projects.filter((p) => p.kind === 'fe'), [schema.projects])
  useEffect(() => {
    if (!selectedSetupProjectId && (feProjects[0] || schema.projects[0])) {
      setSelectedSetupProjectId((feProjects[0] || schema.projects[0]).id)
    }
  }, [feProjects, schema.projects, selectedSetupProjectId])

  const plannedVarsMap = useMemo<Record<string, PlannedVarInfo>>(() => {
    const out: Record<string, PlannedVarInfo> = {}
    for (const v of schema.variables) {
      const hasOverride = varOverrides[v.key] !== undefined
      if (v.isNumeric) {
        const computed = computeNextVersion(v.value, storeState.versionStrategy)
        const buildValue = hasOverride ? varOverrides[v.key] : computed.buildVersion
        const savedValue = hasOverride
          ? storeState.versionStrategy === 'bump-then-build'
            ? varOverrides[v.key]
            : incrementNumericString(varOverrides[v.key], 1) ?? varOverrides[v.key]
          : computed.savedVersion
        out[v.key] = {
          key: v.key,
          prefix: v.prefix || '',
          currentValue: v.value,
          buildValue,
          savedValue,
          isNumeric: true,
        }
      } else {
        const val = hasOverride ? varOverrides[v.key] : v.value
        out[v.key] = {
          key: v.key,
          prefix: v.prefix || '',
          currentValue: v.value,
          buildValue: val,
          savedValue: val,
          isNumeric: false,
        }
      }
    }
    return out
  }, [schema.variables, storeState.versionStrategy, varOverrides])

  const profilePathEnvEntries = useMemo(
    () => buildProfilePathEnvEntries(effectiveProfile, schema.projects),
    [effectiveProfile, schema.projects],
  )
  const profilePathEnvMap = useMemo(
    () => buildProfilePathEnvMap(profilePathEnvEntries),
    [profilePathEnvEntries],
  )
  const sharedEnvMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of cloudSharedEnv) {
      if (item.isSecret && !item.envValue) continue
      map[item.envKey] = item.envValue
    }
    return map
  }, [cloudSharedEnv])

  const effectiveTerminalEnvVars = useMemo(
    () => ({
      ...sharedEnvMap,
      ...profilePathEnvMap,
      ...(effectiveProfile.envVars ?? {}),
    }),
    [effectiveProfile.envVars, profilePathEnvMap, sharedEnvMap],
  )

  const resolvedBuildVars = useMemo(() => {
    const base = resolveTemplateVariablesMap(schema)
    const plannedOverrides: Record<string, string> = {}
    for (const [key, info] of Object.entries(plannedVarsMap)) {
      plannedOverrides[key] = info.buildValue
    }
    return {
      ...sharedEnvMap,
      ...base,
      ...profilePathEnvMap,
      ...(effectiveProfile.envVars ?? {}),
      ...plannedOverrides,
    }
  }, [effectiveProfile.envVars, plannedVarsMap, profilePathEnvMap, schema, sharedEnvMap])

  // Compare K8s tags against SAVED template vars (never bumped build vars!)
  const templateCurrentVars = useMemo(() => resolveTemplateVariablesMap(schema), [schema])
  templateCurrentVarsRef.current = templateCurrentVars
  const k8sDriftItems = useMemo(
    () =>
      compareSchemaWithK8sImages(schema, templateCurrentVars, k8sImagesByEnv, {
        recentBuilds,
      }),
    [k8sImagesByEnv, recentBuilds, schema, templateCurrentVars],
  )
  const k8sDriftByProject = useMemo(() => {
    const map: Record<string, Record<string, K8sDriftItem>> = {}
    for (const item of k8sDriftItems) {
      if (!map[item.projectId]) map[item.projectId] = {}
      map[item.projectId][item.envId] = item
    }
    return map
  }, [k8sDriftItems])
  const k8sDiffCount = useMemo(
    () =>
      k8sDriftItems.filter(
        (i) =>
          i.status === 'k8s-ahead' ||
          i.status === 'pending-deploy' ||
          i.status === 'template-ahead' ||
          i.status === 'diff',
      ).length,
    [k8sDriftItems],
  )
  const cloudK8sByEnv = useMemo(() => {
    const map: Record<string, CloudK8sConfigMeta> = {}
    for (const c of cloudK8sConfigs) {
      if (c.configId === activeNoteId) map[c.envId] = c
    }
    return map
  }, [activeNoteId, cloudK8sConfigs])

  const hasUnpinnedK8sEnv = useMemo(
    () =>
      schema.environments.some((e) => {
        const cfg = effectiveProfile.k8sConfigs?.[e.id]
        const cloud = cloudK8sByEnv[e.id]
        return !(cfg?.fileContent || '').trim() && !(cfg?.path || '').trim() && !cloud?.hasContent
      }),
    [cloudK8sByEnv, effectiveProfile.k8sConfigs, schema.environments],
  )

  const handleUpdateK8sEnvConfig = useCallback(
    (envId: string, patch: Partial<K8sEnvConfig>) => {
      const current = effectiveProfile.k8sConfigs?.[envId] ?? { path: '', sourceType: 'auto' as const }
      const nextConfigs: Record<string, K8sEnvConfig> = {
        ...(effectiveProfile.k8sConfigs ?? {}),
        [envId]: {
          ...current,
          ...patch,
        },
      }
      updateActiveConfigBinding({ k8sConfigs: nextConfigs })
    },
    [effectiveProfile.k8sConfigs, updateActiveConfigBinding],
  )

  const handleSaveK8sFiles = useCallback(
    async (envId: string, files: FileList) => {
      const fileArr = Array.from(files)
      if (fileArr.length === 0) return
      try {
        const parts: string[] = []
        let totalSize = 0
        for (const file of fileArr) {
          totalSize += file.size
          if (totalSize > 512 * 1024) {
            toast.error('File quá lớn (giới hạn 512 KB để lưu trong trình duyệt).')
            return
          }
          parts.push(await file.text())
        }
        const fileContent = parts.join('\n---\n')
        const fileName =
          fileArr.length === 1
            ? fileArr[0].name
            : `${fileArr.length} files (${fileArr[0].name}...)`
        handleUpdateK8sEnvConfig(envId, {
          fileName,
          fileContent,
          sourceType: 'auto',
        })
        const isKube = isLikelyKubeconfigContent(fileContent)
        const envLabel = schema.environments.find((e) => e.id === envId)?.label || envId
        toast.success(
          `Đã lưu ${isKube ? 'Kubeconfig' : 'Manifest YAML'} "${fileName}" cho ${envLabel} (chỉ lưu local).`,
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không đọc được file')
      }
    },
    [handleUpdateK8sEnvConfig, schema.environments],
  )

  const handleClearK8sFile = useCallback(
    (envId: string) => {
      handleUpdateK8sEnvConfig(envId, { fileName: undefined, fileContent: undefined })
      toast.success('Đã xoá file đã lưu.')
    },
    [handleUpdateK8sEnvConfig],
  )

  const handleScanK8s = useCallback(
    async (
      onlyEnvIds?: string | string[],
      opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean },
    ): Promise<Record<string, K8sDiscoveredImage[]>> => {
      const openModal = opts?.openModal !== false
      const silent = Boolean(opts?.silent)
      const showLoading = opts?.showLoading ?? !silent
      const requestedEnvIdList =
        onlyEnvIds === undefined
          ? null
          : Array.from(new Set((Array.isArray(onlyEnvIds) ? onlyEnvIds : [onlyEnvIds]).filter(Boolean)))
      const requestedEnvIdSet = requestedEnvIdList ? new Set(requestedEnvIdList) : null
      const targetEnvs = requestedEnvIdSet
        ? schema.environments.filter((e) => requestedEnvIdSet.has(e.id))
        : schema.environments
      const configured = targetEnvs.filter((e) => {
        const cfg = effectiveProfile.k8sConfigs?.[e.id]
        const cloud = cloudK8sByEnv[e.id]
        return Boolean((cfg?.fileContent || '').trim() || (cfg?.path || '').trim() || cloud?.hasContent)
      })
      if (configured.length === 0) {
        if (!silent) {
          setK8sDrawerOpen(true)
          toast('Hãy nhập file .kubeconfig / .yml cho môi trường trước khi quét.', {
            icon: '📌',
          })
        }
        return {}
      }

      if (openModal) {
        setK8sDrawerOpen(true)
        setK8sModalTab(
          requestedEnvIdList && requestedEnvIdList.length === 1 ? requestedEnvIdList[0] : 'all',
        )
        setK8sModalOpen(true)
      }

      const seqByEnv: Record<string, number> = {}
      for (const env of configured) {
        const nextSeq = (k8sScanSeqRef.current[env.id] ?? 0) + 1
        k8sScanSeqRef.current[env.id] = nextSeq
        seqByEnv[env.id] = nextSeq
      }

      if (showLoading) {
        setK8sScanStatuses((prev) => {
          const next = { ...prev }
          for (const env of configured) {
            next[env.id] = {
              ...(prev[env.id] ?? {}),
              loading: true,
              ...(!silent ? { error: undefined } : {}),
            }
          }
          return next
        })
      }

      const markEnvFailed = (envId: string, envSeq: number, msg: string) => {
        if (k8sScanSeqRef.current[envId] !== envSeq) return
        if (!silent) {
          setK8sScanStatuses((prev) => ({
            ...prev,
            [envId]: { ...(prev[envId] ?? {}), loading: false, error: msg },
          }))
        } else if (showLoading) {
          setK8sScanStatuses((prev) => ({
            ...prev,
            [envId]: { ...(prev[envId] ?? {}), loading: false },
          }))
        }
      }

      const collectedByEnv: Record<string, K8sDiscoveredImage[]> = {}
      let okEnvs = 0
      await Promise.all(
        configured.map(async (env) => {
          const envSeq = seqByEnv[env.id]
          const cfg: K8sEnvConfig = effectiveProfile.k8sConfigs?.[env.id] ?? { path: '', sourceType: 'auto' }
          const cloudMeta = cloudK8sByEnv[env.id]
          const hasLocalFile = Boolean((cfg.fileContent || '').trim())
          const hasLocalPath = Boolean((cfg.path || '').trim())
          const isCfgLocalManifestFile =
            hasLocalFile &&
            cfg.sourceType !== 'kubeconfig' &&
            cfg.sourceType !== 'web-api' &&
            !isLikelyKubeconfigContent(cfg.fileContent || '')

          // Remote PC Online direct-pull path (cloud kubeconfig or remote local kubeconfig/path)
          const shouldUseRemoteCloud = Boolean(
            selectedRemoteProfileId &&
              isBuildHubConnected() &&
              !hasLocalFile &&
              !hasLocalPath &&
              cloudMeta?.hasContent,
          )
          const shouldUseRemoteLocal = Boolean(
            selectedRemoteProfileId &&
              isBuildHubConnected() &&
              !agentHealth &&
              (hasLocalFile || hasLocalPath) &&
              !isCfgLocalManifestFile &&
              cfg.sourceType !== 'web-api',
          )
          if (shouldUseRemoteCloud || shouldUseRemoteLocal) {
            try {
              const res = await sendBuildRpc<{
                detectedSourceType: 'kubeconfig' | 'manifest' | 'web-api'
                transport?: string
                resolvedPath: string
                contexts?: string[]
                images: K8sDiscoveredImage[]
              }>(selectedRemoteProfileId!, {
                type: 'k8s_collect',
                ...cfg,
                envCfg: cfg,
                ...(shouldUseRemoteCloud ? { cloudK8sRef: { configId: activeNoteId, envId: env.id } } : {}),
              })
              const images = res.images || []
              okEnvs += 1
              collectedByEnv[env.id] = images
              if (k8sScanSeqRef.current[env.id] === envSeq) {
                setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
                setK8sScanStatuses((prev) => ({
                  ...prev,
                  [env.id]: {
                    loading: false,
                    detectedSourceType: res.detectedSourceType,
                    transport: res.transport,
                    resolvedPath: res.resolvedPath,
                    imageCount: images.length,
                    contexts: res.contexts,
                    scannedAt: Date.now(),
                  },
                }))
              }
              return
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Lỗi quét K8s từ xa'
              markEnvFailed(env.id, envSeq, msg)
              return
            }
          }

          let effectiveCfg = cfg
          if (!hasLocalFile && !hasLocalPath && cloudMeta?.hasContent && agentHealth) {
            try {
              const mat = await fetchCloudK8sMaterialFallback(activeNoteId, env.id)
              effectiveCfg = {
                path: mat.sourceType === 'web-api' ? mat.filePathHint || '' : '',
                sourceType: mat.sourceType,
                fileName: mat.fileName || undefined,
                fileContent: mat.fileContent,
                namespace: mat.namespace || undefined,
                context: mat.context || undefined,
              }
            } catch (err) {
              markEnvFailed(
                env.id,
                envSeq,
                err instanceof Error ? err.message : 'Không tải được kubeconfig cloud',
              )
              return
            }
          }

          const hasFile = Boolean((effectiveCfg.fileContent || '').trim())
          const isLocalManifestFile =
            hasFile &&
            effectiveCfg.sourceType !== 'kubeconfig' &&
            effectiveCfg.sourceType !== 'web-api' &&
            !isLikelyKubeconfigContent(effectiveCfg.fileContent || '')

          if (isLocalManifestFile) {
            try {
              const images = parseYamlImagesFromText(effectiveCfg.fileContent || '', effectiveCfg.fileName || 'saved.yml')
              okEnvs += 1
              collectedByEnv[env.id] = images
              if (k8sScanSeqRef.current[env.id] === envSeq) {
                setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
                setK8sScanStatuses((prev) => ({
                  ...prev,
                  [env.id]: {
                    loading: false,
                    detectedSourceType: 'web-file',
                    transport: 'saved-file',
                    resolvedPath: effectiveCfg.fileName || 'saved.yml',
                    imageCount: images.length,
                    scannedAt: Date.now(),
                  },
                }))
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Không đọc được file YAML đã lưu'
              markEnvFailed(env.id, envSeq, msg)
            }
            return
          }

          if (effectiveCfg.sourceType !== 'web-api' && !agentHealth) {
            markEnvFailed(
              env.id,
              envSeq,
              'Local Agent đang Offline. Hãy bấm "Mở Terminal" hoặc chọn PC Online để quét kubeconfig nội bộ.',
            )
            return
          }

          try {
            const res =
              effectiveCfg.sourceType === 'web-api'
                ? await collectK8sImagesFromWebApi(effectiveCfg)
                : await collectK8sImages(effectiveProfile, effectiveCfg)
            const images = res.images || []
            okEnvs += 1
            collectedByEnv[env.id] = images
            if (k8sScanSeqRef.current[env.id] === envSeq) {
              setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
              setK8sScanStatuses((prev) => ({
                ...prev,
                [env.id]: {
                  loading: false,
                  detectedSourceType: res.detectedSourceType,
                  transport: res.transport,
                  resolvedPath: res.resolvedPath,
                  imageCount: images.length,
                  contexts: res.contexts,
                  scannedAt: Date.now(),
                },
              }))
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Lỗi quét K8s'
            markEnvFailed(env.id, envSeq, msg)
          }
        }),
      )

      if (!silent) {
        if (okEnvs > 0) {
          toast.success(`Đã quét K8s xong (${okEnvs}/${configured.length} môi trường)`)
        } else {
          toast.error('Không quét được môi trường K8s nào — xem chi tiết lỗi trong modal.')
        }
      }
      return collectedByEnv
    },
    [activeNoteId, agentHealth, cloudK8sByEnv, effectiveProfile, schema.environments, selectedRemoteProfileId],
  )
  handleScanK8sRef.current = handleScanK8s

  const handleOverwriteFromK8s = useCallback(
    async (items: K8sDriftItem[]): Promise<boolean> => {
      if (!canEditNote) {
        toast.error('Bạn chỉ có quyền xem template này.')
        return false
      }
      const valid = items.filter((i) => i.k8sExtractedValue && i.status !== 'match' && i.status !== 'not-found')
      if (valid.length === 0) return false

      const revertOrPendingItems = valid.filter((i) => i.isRevertRisk || i.status === 'pending-deploy')
      if (revertOrPendingItems.length > 0) {
        const preview = revertOrPendingItems
          .map((i) => `${i.varKey}: ${i.templateValue} → ${i.k8sExtractedValue}`)
          .join(', ')
        const hasPendingOnly = revertOrPendingItems.every((i) => i.status === 'pending-deploy')
        const confirmed = await confirmDialog(
          hasPendingOnly
            ? 'Xác nhận ghi đè bản vừa build?'
            : 'Cảnh báo: Nguy cơ K8s bị rollback/revert!',
          hasPendingOnly
            ? `Có ${revertOrPendingItems.length} mục vừa build xong, chưa đẩy lên K8s (${preview}). Ghi đè sẽ đưa version về bản cũ đang chạy trên K8s (hệ thống vẫn lưu snapshot log). Bạn vẫn muốn tiếp tục?`
            : `Có ${revertOrPendingItems.length} mục template đang cao hơn K8s (${preview}). Hệ thống sẽ lưu snapshot log version cũ trước khi ghi đè. Bạn vẫn muốn tiếp tục?`,
          'Vẫn ghi đè',
        )
        if (!confirmed) return false
      }

      const sources = Array.from(
        new Set(
          valid
            .map((i) => k8sScanStatuses[i.envId]?.resolvedPath || effectiveProfile.k8sConfigs?.[i.envId]?.path || '')
            .filter(Boolean),
        ),
      )

      // Mandatory: persist pre-overwrite snapshot log BEFORE calling updateNoteEnvVarsSafely
      const logEntry = buildPreOverwriteLogEntry({
        action: 'k8s-overwrite',
        profileId: effectiveProfile.id,
        profileName: effectiveProfile.name,
        noteId: activeNoteId,
        sources,
        items: valid,
      })
      const nextLogs = appendK8sVersionLog(logEntry)
      setK8sLogs(nextLogs)

      const updates: Record<string, string> = {}
      for (const item of valid) {
        if (item.k8sExtractedValue) updates[item.varKey] = item.k8sExtractedValue
      }

      setSavingK8sOverwrite(true)
      try {
        const res = await updateNoteEnvVarsSafely(
          activeNoteId,
          updates,
          user?.email ?? user?.displayName ?? null,
        )
        for (const k of Object.keys(updates)) {
          clearRecentBuild(activeNoteId, k)
        }
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          for (const k of Object.keys(updates)) delete next[k]
          return next
        })
        await loadNote(activeNoteId, true)
        toast.success(
          `Đã lưu log ver trước & ghi đè ${res.changedCount} biến từ K8s${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`,
        )
        return true
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi ghi đè version từ K8s (đã giữ snapshot log)')
        return false
      } finally {
        setSavingK8sOverwrite(false)
      }
    },
    [
      activeNoteId,
      canEditNote,
      effectiveProfile.id,
      effectiveProfile.k8sConfigs,
      effectiveProfile.name,
      k8sScanStatuses,
      loadNote,
      user?.displayName,
      user?.email,
    ],
  )

  const handleRestoreK8sLog = useCallback(
    async (entry: K8sVersionLogEntry) => {
      if (!canEditNote) {
        toast.error('Bạn chỉ có quyền xem template này.')
        return
      }
      const patch = buildRollbackPatchFromLog(entry)
      const keys = Object.keys(patch)
      if (keys.length === 0) return

      const confirmed = await confirmDialog(
        'Khôi phục version trước?',
        `Khôi phục ${keys.length} biến về giá trị trước bản ghi lúc ${new Date(entry.createdAt).toLocaleString('vi-VN')}? Hệ thống sẽ lưu thêm 1 bản ghi rollback trước khi ghi lại.`,
        'Khôi phục',
      )
      if (!confirmed) return

      // Mandatory: persist rollback snapshot log BEFORE calling updateNoteEnvVarsSafely
      const restoreLog = buildPreOverwriteLogEntry({
        action: 'rollback-restore',
        profileId: activeProfile.id,
        profileName: activeProfile.name,
        noteId: activeNoteId,
        sources: entry.sources,
        changes: entry.changes.map((ch) => ({
          varKey: ch.varKey,
          projectName: ch.projectName,
          envId: ch.envId,
          envLabel: ch.envLabel,
          previousValue: templateCurrentVars[ch.varKey] ?? ch.nextValue,
          nextValue: ch.previousValue,
          wasRevertRisk: false,
        })),
      })
      setK8sLogs(appendK8sVersionLog(restoreLog))

      setSavingK8sOverwrite(true)
      try {
        const res = await updateNoteEnvVarsSafely(
          activeNoteId,
          patch,
          user?.email ?? user?.displayName ?? null,
        )
        await loadNote(activeNoteId, true)
        toast.success(
          `Đã khôi phục ${res.changedCount} biến về version trước${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`,
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi khôi phục version trước')
      } finally {
        setSavingK8sOverwrite(false)
      }
    },
    [
      activeNoteId,
      activeProfile.id,
      activeProfile.name,
      canEditNote,
      loadNote,
      templateCurrentVars,
      user?.displayName,
      user?.email,
    ],
  )

  const handleClearK8sLogs = useCallback(() => {
    clearK8sVersionLogs()
    setK8sLogs([])
    toast.success('Đã xoá lịch sử log K8s trên trình duyệt này.')
  }, [])

  const handleDeployK8sImage = useCallback(
    async (item: K8sDriftItem) => {
      if (!item.workload || !item.targetImage) {
        toast.error('Thiếu thông tin workload hoặc image đích.')
        return
      }
      const envCfg = effectiveProfile.k8sConfigs?.[item.envId] ?? { path: '', sourceType: 'auto' as const }
      const cloudMeta = cloudK8sByEnv[item.envId]
      const hasKubeFile = Boolean(envCfg.fileContent?.trim() && isLikelyKubeconfigContent(envCfg.fileContent))
      const hasLocalSource = Boolean((envCfg.sourceType === 'web-api' && envCfg.path?.trim()) || envCfg.path?.trim() || hasKubeFile)
      const canDeploy = hasLocalSource || Boolean(cloudMeta?.hasContent)
      if (!canDeploy) {
        toast.error(`Môi trường ${item.envLabel} chưa nhập kubeconfig hoặc URL K8s API để cập nhật trực tiếp.`)
        return
      }
      const useRemote = Boolean(selectedRemoteProfileId && isBuildHubConnected() && (!hasLocalSource || isMobileMode))
      if (!useRemote && envCfg.sourceType !== 'web-api' && !agentHealth) {
        toast.error('Local Agent đang Offline. Hãy mở Local Agent, chọn PC Online hoặc copy lệnh kubectl.')
        return
      }

      const nsDisplay = item.namespace || envCfg.namespace || 'default'
      const containerDisplay = item.container || '(container đầu tiên)'
      const confirmed = await confirmDialog(
        'Cập nhật K8s Deployment?',
        `Cập nhật ${item.workload} (ns: ${nsDisplay}, container: ${containerDisplay})\ntừ: ${item.k8sImage || item.k8sTag || '?'}\nlên: ${item.targetImage}`,
        'Update K8s',
      )
      if (!confirmed) return

      const key = `${item.projectId}::${item.envId}::${item.varKey}`
      setDeployingK8sKeys((prev) => {
        const next = new Set(prev)
        next.add(key)
        return next
      })
      try {
        let res: {
          ok: boolean
          alreadySynced?: boolean
          syncState?: string
          transport: string
          workload: string
          image: string
        }
        if (useRemote && selectedRemoteProfileId) {
          const effectiveCfg = hasLocalSource ? envCfg : { path: '', sourceType: 'auto' as const }
          res = await sendBuildRpc(selectedRemoteProfileId, {
            type: 'k8s_set_image',
            ...effectiveCfg,
            envCfg: effectiveCfg,
            cloudK8sRef: !hasLocalSource && cloudMeta?.hasContent ? { configId: activeNoteId, envId: item.envId } : undefined,
            workload: item.workload,
            namespace: item.namespace || envCfg.namespace,
            container: item.container,
            image: item.targetImage,
          })
        } else {
          let deployCfg = envCfg
          if (!hasLocalSource && cloudMeta?.hasContent) {
            const mat = await fetchCloudK8sMaterialFallback(activeNoteId, item.envId)
            deployCfg = {
              path: mat.sourceType === 'web-api' ? mat.filePathHint || '' : '',
              sourceType: mat.sourceType,
              fileName: mat.fileName || undefined,
              fileContent: mat.fileContent,
              namespace: mat.namespace || undefined,
              context: mat.context || undefined,
            }
          }
          res = await updateK8sWorkloadImage(effectiveProfile, deployCfg, {
            workload: item.workload,
            namespace: item.namespace || deployCfg.namespace,
            container: item.container,
            image: item.targetImage,
          })
        }
        const syncState = res.syncState || (res.alreadySynced ? 'already-synced' : 'updated')
        if (syncState === 'already-synced') {
          toast.success(`Ver ${item.templateFullTag} đã đồng bộ K8s ✓ (không patch lại)`)
        } else if (syncState === 'cluster-ahead') {
          toast(`K8s đang chạy bản mới hơn (${res.image}), bỏ qua để tránh hạ ver.`, { icon: '⚠️' })
        } else {
          const deployLog = buildPreOverwriteLogEntry({
            action: 'k8s-deploy',
            profileId: effectiveProfile.id,
            profileName: effectiveProfile.name,
            noteId: activeNoteId,
            sources: [envCfg.path || envCfg.fileName || cloudMeta?.fileName || ''],
            changes: [
              {
                varKey: item.varKey,
                projectName: item.projectName,
                envId: item.envId,
                envLabel: item.envLabel,
                previousValue: item.k8sTag || item.k8sExtractedValue || '?',
                nextValue: item.templateFullTag,
                k8sTag: item.templateFullTag,
                wasRevertRisk: false,
              },
            ],
          })
          setK8sLogs(appendK8sVersionLog(deployLog))
          toast.success(`Đã cập nhật ${res.workload} → ${item.templateFullTag} (${res.transport})!`)
        }
        sendTemplateLiveMessage({
          type: 'k8s_synced',
          projectId: item.projectId,
          envId: item.envId,
          versionTag: item.templateFullTag,
          syncState,
          machineName: effectiveProfile.name,
        })
        clearRecentBuild(activeNoteId, item.varKey)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        // Optimistically update in-memory K8s image tag so UI reflects success immediately
        setK8sImagesByEnv((prev) => ({
          ...prev,
          [item.envId]: applyOptimisticK8sImageUpdate(prev[item.envId] ?? [], {
            workload: item.workload!,
            namespace: item.namespace || envCfg.namespace,
            container: item.container,
            image: res.image || item.targetImage!,
          }),
        }))
        // Silent background reconcile without forcing modal open or flickering loading state
        void handleScanK8s(item.envId, { openModal: false, silent: true })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật image trên K8s')
      } finally {
        setDeployingK8sKeys((prev) => {
          if (!prev.has(key)) return prev
          const next = new Set(prev)
          next.delete(key)
          return next
        })
      }
    },
    [activeNoteId, agentHealth, cloudK8sByEnv, effectiveProfile, handleScanK8s, isMobileMode, selectedRemoteProfileId],
  )

  const handleCopyKubectlCommand = useCallback(
    (item: K8sDriftItem) => {
      if (!item.workload || !item.targetImage) return
      const envCfg = effectiveProfile.k8sConfigs?.[item.envId]
      const cmd = buildKubectlSetImageCommand({
        workload: item.workload,
        container: item.container,
        image: item.targetImage,
        namespace: item.namespace || envCfg?.namespace,
        kubeconfigPath: envCfg && envCfg.sourceType !== 'web-api' && envCfg.sourceType !== 'web-file' ? envCfg.path : undefined,
        context: envCfg?.context,
      })
      void handleCopyText(cmd, `lệnh kubectl ${item.projectName}`)
    },
    [effectiveProfile.k8sConfigs],
  )

  const handleSelectProfile = useCallback(
    (profileId: string) => {
      const target = storeState.profiles.find((p) => p.id === profileId)
      if (!target || target.id === storeState.activeProfileId) return
      const nextTemplateId = target.defaultTemplateId
      updateStore((prev) => ({
        ...prev,
        activeProfileId: profileId,
        ...(nextTemplateId ? { noteId: nextTemplateId } : {}),
      }))
      const matchedCloud = cloudProfilesRef.current.find((p) => p.id === profileId)
      if (matchedCloud) {
        setAutoDeployK8s(Boolean(matchedCloud.autoDeployK8s))
      }
      if (nextTemplateId && nextTemplateId !== activeNoteId) {
        setSearchParams({ note: nextTemplateId })
        setVarOverrides({})
        setEnvDrafts({})
        setKindFilter('all')
        setGroupFilter('ALL')
      }
      setPathStatuses({})
      setK8sImagesByEnv({})
      setK8sScanStatuses({})
      if (isMobileMode && onlineAgentsRef.current.some((a) => a.profileId === profileId)) {
        lastPreferredRemoteProfileIdRef.current = profileId
        selectedRemoteProfileIdRef.current = profileId
        setSelectedRemoteProfileId(profileId)
        void attachRemoteRunsForProfile(profileId)
      } else {
        if (!isMobileMode && (agentHealthRef.current || !onlineAgentsRef.current.some((a) => a.profileId === profileId))) {
          lastPreferredRemoteProfileIdRef.current = null
          selectedRemoteProfileIdRef.current = null
          setSelectedRemoteProfileId(null)
        }
        void probeAgent(true, target)
      }
      toast.success(`Đã chuyển sang profile: ${target.name}`)
    },
    [activeNoteId, attachRemoteRunsForProfile, isMobileMode, probeAgent, setSearchParams, storeState.activeProfileId, storeState.profiles, updateStore],
  )

  const handleCreateProfile = useCallback(
    (name: string, cloneFromActive: boolean) => {
      let created: BuildMachineProfile | null = null
      updateStore((prev) => {
        const next = createProfile(prev, {
          name,
          cloneFromId: cloneFromActive ? prev.activeProfileId : undefined,
          includeToken: false,
        })
        created = getActiveProfile(next)
        return next
      })
      if (created && userId) {
        const payload = buildCloudProfilePayload(created, {
          activeNoteId,
          autoDeployK8s,
          layoutMode,
          cardDensity,
          cardColumns,
        })
        void createCloudProfile(payload)
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [...prev.filter((p) => p.id !== saved.id), saved])
          })
          .catch(() => {})
      }
      setPathStatuses({})
      toast.success(`Đã tạo profile "${name}"`)
    },
    [activeNoteId, autoDeployK8s, cardColumns, cardDensity, layoutMode, updateStore, userId],
  )

  const handleRenameProfile = useCallback(
    (profileId: string, nextName: string) => {
      updateStore((prev) => renameProfile(prev, profileId, nextName))
      if (userId && syncedCloudProfileIdsRef.current.has(profileId)) {
        void patchCloudProfile(profileId, { name: nextName.trim() })
          .then((saved) => {
            setCloudProfiles((prev) => [...prev.filter((p) => p.id !== saved.id), saved])
          })
          .catch(() => {})
      }
      toast.success(`Đã đổi tên profile thành "${nextName}"`)
    },
    [updateStore, userId],
  )

  const handleDeleteProfile = useCallback(
    async (profile: BuildMachineProfile) => {
      if (storeState.profiles.length <= 1) {
        toast.error('Cần giữ lại ít nhất 1 profile.')
        return
      }
      const ok = await confirmDialog(
        'Xoá profile máy?',
        `Xoá profile "${profile.name}"? Các đường dẫn lưu riêng trong profile này sẽ bị gỡ khỏi tài khoản.`,
        'Xoá profile',
      )
      if (!ok) return
      const remaining = storeState.profiles.filter((p) => p.id !== profile.id)
      const deletingActive = storeState.activeProfileId === profile.id
      updateStore((prev) => deleteProfile(prev, profile.id))
      if (userId && syncedCloudProfileIdsRef.current.has(profile.id)) {
        void deleteCloudProfile(profile.id)
          .then(() => {
            syncedCloudProfileIdsRef.current.delete(profile.id)
            setCloudProfiles((prev) => prev.filter((p) => p.id !== profile.id))
          })
          .catch(() => {})
      }
      if (selectedRemoteProfileId === profile.id) {
        setSelectedRemoteProfileId(null)
      }
      if (deletingActive && remaining[0]) {
        setPathStatuses({})
        void probeAgent(true, remaining[0])
      }
      toast.success(`Đã xoá profile "${profile.name}"`)
    },
    [probeAgent, selectedRemoteProfileId, storeState.activeProfileId, storeState.profiles, updateStore, userId],
  )

  const handleCheckPaths = useCallback(async () => {
    const useRemote = Boolean(selectedRemoteProfileId && isBuildHubConnected())
    if (!useRemote && !agentHealth) {
      toast.error('Cần kết nối Local Agent hoặc chọn PC đang Online trước.')
      return
    }
    if (!effectiveProfile.workspaceRoot.trim()) {
      toast.error('Nhập Workspace Root trước (vd: C:\\Work\\a1-factory).')
      return
    }
    setCheckingPaths(true)
    try {
      const pathsToCheck = schema.projects.map((p) => effectiveProfile.pathOverrides[p.id] || p.relativePath).filter(Boolean)
      const res = useRemote && selectedRemoteProfileId
        ? await sendBuildRpc<{
            workspaceRoot: string
            workspaceRootExists: boolean
            results: Record<string, { fullPath: string; exists: boolean }>
          }>(selectedRemoteProfileId, {
            type: 'check_paths',
            workspaceRoot: effectiveProfile.workspaceRoot,
            paths: pathsToCheck,
          })
        : await checkWorkspacePaths(effectiveProfile, pathsToCheck)
      setPathStatuses(res.results)
      if (!res.workspaceRootExists) {
        toast.error(`Workspace Root không tồn tại: ${res.workspaceRoot}`)
      } else {
        const okCount = Object.values(res.results).filter((r) => r.exists).length
        toast.success(`Tìm thấy ${okCount}/${pathsToCheck.length} thư mục project`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi kiểm tra thư mục')
    } finally {
      setCheckingPaths(false)
    }
  }, [agentHealth, effectiveProfile, schema.projects, selectedRemoteProfileId])

  const handleAiDetectPaths = useCallback(async () => {
    const useRemote = Boolean(selectedRemoteProfileId && isBuildHubConnected())
    if (!useRemote && !agentHealth) {
      if (isMobileMode || onlineAgents.length > 0) {
        setPcPickerOpen(true)
        toast('Hãy chọn PC đang Online để quét thư mục.', { icon: '💻' })
        return
      }
      toast.error('Cần kết nối Local Agent hoặc chọn PC đang Online trước.')
      return
    }
    if (!effectiveProfile.workspaceRoot.trim()) {
      toast.error('Nhập Workspace Root trước (vd: C:\\Work\\a1-factory).')
      return
    }
    if (schema.projects.length === 0) {
      toast.error('Template chưa có dự án nào để đối chiếu đường dẫn.')
      return
    }
    setAiDetectingPaths(true)
    try {
      const pathsToCheck = schema.projects.map((p) => effectiveProfile.pathOverrides[p.id] || p.relativePath).filter(Boolean)
      const scanRes = useRemote && selectedRemoteProfileId
        ? await sendBuildRpc<{
            workspaceRoot: string
            workspaceRootExists: boolean
            results: Record<string, { fullPath: string; exists: boolean }>
            scannedDirs?: ScannedWorkspaceDir[]
          }>(selectedRemoteProfileId, {
            type: 'check_paths',
            workspaceRoot: effectiveProfile.workspaceRoot,
            paths: pathsToCheck,
            scanDirs: true,
            maxDepth: 3,
            maxDirs: 200,
          })
        : await checkWorkspacePaths(effectiveProfile, pathsToCheck, {
            scanDirs: true,
            maxDepth: 3,
            maxDirs: 200,
          })

      setPathStatuses(scanRes.results)
      if (!scanRes.workspaceRootExists) {
        toast.error(`Workspace Root không tồn tại: ${scanRes.workspaceRoot}`)
        return
      }
      const scannedDirs = scanRes.scannedDirs || []
      if (scannedDirs.length === 0) {
        toast.error('Agent chưa trả về danh sách thư mục con — hãy cập nhật tool-build-agent.mjs mới nhất.')
        return
      }

      const projectInputs: ProjectPathMatchInput[] = schema.projects.map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        group: p.group || '',
        defaultRelativePath: p.relativePath || '',
        sampleCommand: p.envs[0]?.commands?.[0],
      }))

      const detected = await detectWorkspacePathsWithAi(
        projectInputs,
        scannedDirs,
        (systemPrompt, userContent) =>
          callGemini(systemPrompt, userContent, { temperature: 0.1, maxTokens: 1200 }),
      )

      setAiPathModal({
        open: true,
        workspaceRoot: scanRes.workspaceRoot,
        usedAi: detected.usedAi,
        aiError: detected.aiError,
        suggestions: detected.suggestions,
        scannedDirs,
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi AI quét đường dẫn')
    } finally {
      setAiDetectingPaths(false)
    }
  }, [agentHealth, effectiveProfile, isMobileMode, onlineAgents.length, schema.projects, selectedRemoteProfileId])

  const handleApplyAiDetectedPaths = useCallback(
    (selectedMap: Record<string, string>) => {
      const entries = Object.entries(selectedMap).filter(([, rel]) => rel.trim().length > 0)
      if (entries.length === 0) return
      const nextOverrides = { ...effectiveProfile.pathOverrides }
      const nextStatuses = { ...pathStatuses }
      const rootClean = effectiveProfile.workspaceRoot.trim().replace(/[\\/]+$/, '')
      const sep = rootClean.includes('\\') ? '\\' : '/'
      for (const [projectId, relPath] of entries) {
        nextOverrides[projectId] = relPath
        nextStatuses[relPath] = {
          fullPath: rootClean ? `${rootClean}${sep}${relPath.replace(/\//g, sep)}` : relPath,
          exists: true,
        }
      }
      updateActiveConfigBinding({ pathOverrides: nextOverrides })
      setPathStatuses(nextStatuses)
      setAiPathModal(null)
      toast.success(`Đã áp dụng ${entries.length} đường dẫn dự án (đã lưu theo profile)!`)
    },
    [effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, pathStatuses, updateActiveConfigBinding],
  )

  const cwdOptions = useMemo(() => {
    const opts: Array<{ label: string; value: string }> = []
    if (effectiveProfile.workspaceRoot.trim()) {
      opts.push({ label: '(Workspace Root)', value: effectiveProfile.workspaceRoot.trim() })
    }
    for (const p of schema.projects) {
      const rel = effectiveProfile.pathOverrides[p.id] || p.relativePath
      const cwd = resolveTargetCwd(effectiveProfile.workspaceRoot, rel, effectiveProfile.pathOverrides[p.id], effectiveProfile.envVars)
      if (cwd) opts.push({ label: `${p.name} (${rel || cwd})`, value: cwd })
    }
    return opts
  }, [effectiveProfile.workspaceRoot, effectiveProfile.pathOverrides, effectiveProfile.envVars, schema.projects])

  const flushPendingOutput = useCallback(() => {
    flushRafRef.current = null
    const pending = pendingOutputRef.current
    if (pending.size === 0) return
    const snapshot = new Map(pending)
    pending.clear()
    setRuns((prev) =>
      prev.map((run) => {
        const chunks = snapshot.get(run.id)
        if (!chunks || chunks.length === 0) return run
        return {
          ...run,
          lines: appendLinesWithCap(
            run.lines,
            chunks.map((c) => ({ id: lineSeqRef.current++, stream: c.stream, text: c.text })),
          ),
        }
      }),
    )
  }, [])

  const scheduleFlushOutput = useCallback(() => {
    if (flushRafRef.current !== null) return
    flushRafRef.current = window.requestAnimationFrame(flushPendingOutput)
  }, [flushPendingOutput])

  const handleApplyStreamEvent = useCallback(
    (sessionId: string, evt: AgentStreamEvent) => {
      if (evt.type === 'output') {
        const list = pendingOutputRef.current.get(sessionId)
        if (list) {
          list.push({ stream: evt.stream, text: evt.data })
        } else {
          pendingOutputRef.current.set(sessionId, [{ stream: evt.stream, text: evt.data }])
        }
        scheduleFlushOutput()
        return
      }
      // Flush any buffered output before applying step/run boundary markers to keep ordering exact
      const buffered = pendingOutputRef.current.get(sessionId)
      if (buffered && buffered.length > 0) {
        pendingOutputRef.current.delete(sessionId)
      }
      setRuns((prev) =>
        prev.map((run) => {
          if (run.id !== sessionId) return run
          const baseLines =
            buffered && buffered.length > 0
              ? appendLinesWithCap(
                  run.lines,
                  buffered.map((c) => ({ id: lineSeqRef.current++, stream: c.stream, text: c.text })),
                )
              : run.lines
          if (evt.type === 'run_start') {
            return {
              ...run,
              agentRunId: evt.runId,
              cwd: evt.cwd,
              lines: appendLinesWithCap(baseLines, [
                { id: lineSeqRef.current++, stream: 'meta', text: `[${evt.shellLabel || evt.shell}] cwd: ${evt.cwd}\n` },
              ]),
            }
          }
          if (evt.type === 'step_start') {
            const exists = run.steps.some((s) => s.id === evt.stepId)
            const nextSteps = exists
              ? run.steps.map((s) => (s.id === evt.stepId ? { ...s, status: 'running' as const } : s))
              : [...run.steps, { id: evt.stepId, label: evt.label, status: 'running' as const }]
            return {
              ...run,
              steps: nextSteps,
              lines: appendLinesWithCap(baseLines, [
                { id: lineSeqRef.current++, stream: 'meta', text: `\n▶ [${evt.index + 1}/${evt.total}] ${evt.label}\n$ ${evt.command}\n` },
              ]),
            }
          }
          if (evt.type === 'step_end') {
            return {
              ...run,
              steps: run.steps.map((s) =>
                s.id === evt.stepId
                  ? { ...s, status: evt.exitCode === 0 ? 'success' : 'error', durationMs: evt.durationMs }
                  : s,
              ),
              lines: appendLinesWithCap(baseLines, [
                {
                  id: lineSeqRef.current++,
                  stream: evt.exitCode === 0 ? 'meta' : 'stderr',
                  text: evt.exitCode === 0 ? `✓ Hoàn tất (${evt.durationMs}ms)\n` : `✗ Dừng với mã lỗi ${evt.exitCode} (${evt.durationMs}ms)\n`,
                },
              ]),
            }
          }
          if (evt.type === 'run_end') {
            const endLines = evt.error
              ? appendLinesWithCap(baseLines, [
                  { id: lineSeqRef.current++, stream: 'stderr', text: `\n✗ ${evt.error}\n` },
                ])
              : baseLines
            return {
              ...run,
              status: evt.aborted ? 'aborted' : evt.ok ? 'success' : 'error',
              durationMs: evt.durationMs,
              lines: endLines,
            }
          }
          return run
        }),
      )
    },
    [scheduleFlushOutput],
  )
  handleApplyStreamEventRef.current = handleApplyStreamEvent

  const executeQueuedJob = useCallback(
    async (job: QueuedRunJob) => {
      const startedAt = Date.now()
      setRuns((prev) =>
        prev.map((r) =>
          r.id === job.sessionId
            ? {
                ...r,
                status: 'running',
                startedAt,
                steps:
                  job.kind === 'exec'
                    ? r.steps.map((s, idx) => (idx === 0 ? { ...s, status: 'running' } : s))
                    : r.steps,
                lines: job.waitedInQueue
                  ? appendLinesWithCap(r.lines, [
                      {
                        id: lineSeqRef.current++,
                        stream: 'meta',
                        text: `▶ Đến lượt thực thi (${activeRunningIdsRef.current.size}/${maxConcurrentRunsRef.current} đang chạy)...\n`,
                      },
                    ])
                  : r.lines,
              }
            : r,
        ),
      )

      const controller = new AbortController()
      abortControllersRef.current.set(job.sessionId, controller)
      let completedEnvs: string[] = []
      let runFailed = false
      let localAgentRunId: string | null = null

      if (job.projectId && job.envId) {
        sendTemplateLiveMessage({
          type: 'build_started',
          projectId: job.projectId,
          envId: job.envId,
          versionValue: job.versionValue,
          machineName: job.machineName,
        })
      }

      try {
        if (job.kind === 'steps') {
          await startBuildRun(
            job.profileSnapshot,
            { title: job.title, cwd: job.cwd, allowHomeFallback: job.allowHomeFallback, steps: job.steps || [] },
            (evt) => {
              if (evt.type === 'run_start') {
                localAgentRunId = evt.runId
                activeLocalAgentRunIdsRef.current.add(evt.runId)
              }
              if (evt.type === 'run_end') {
                completedEnvs = evt.completedEnvs || []
                if (!evt.ok) runFailed = true
              }
              handleApplyStreamEvent(job.sessionId, evt)
            },
            controller.signal,
          )
          if (completedEnvs.length > 0 && job.onCompletedEnvs) {
            const syncNote = await job.onCompletedEnvs(completedEnvs)
            if (syncNote) {
              setRuns((prev) =>
                prev.map((r) => (r.id === job.sessionId ? { ...r, noteSyncStatus: syncNote } : r)),
              )
            }
          }
        } else {
          await execLocalCommand(
            job.profileSnapshot,
            { cwd: job.cwd, command: job.command || '' },
            (evt) => {
              if (evt.type === 'run_start') {
                localAgentRunId = evt.runId
                activeLocalAgentRunIdsRef.current.add(evt.runId)
              }
              handleApplyStreamEvent(job.sessionId, evt)
            },
            controller.signal,
          )
        }
      } catch (err) {
        runFailed = true
        const msg = err instanceof Error ? err.message : 'Lỗi chạy lệnh'
        setRuns((prev) =>
          prev.map((r) =>
            r.id === job.sessionId
              ? {
                  ...r,
                  status: 'error',
                  durationMs: Date.now() - r.startedAt,
                  lines: appendLinesWithCap(r.lines, [
                    { id: lineSeqRef.current++, stream: 'stderr', text: `\n✗ ${msg}\n` },
                  ]),
                }
              : r,
          ),
        )
        toast.error(msg)
      } finally {
        if (localAgentRunId) {
          activeLocalAgentRunIdsRef.current.delete(localAgentRunId)
        }
        if (job.projectId && job.envId) {
          sendTemplateLiveMessage({
            type: 'build_finished',
            projectId: job.projectId,
            envId: job.envId,
            status: !runFailed && completedEnvs.length > 0 ? 'success' : 'error',
          })
        }
        abortControllersRef.current.delete(job.sessionId)
        activeRunningIdsRef.current.delete(job.sessionId)
        drainRunQueueRef.current()
      }
    },
    [handleApplyStreamEvent],
  )

  const drainRunQueue = useCallback(() => {
    while (
      activeRunningIdsRef.current.size < maxConcurrentRunsRef.current &&
      queuedJobsRef.current.length > 0
    ) {
      const nextJob = queuedJobsRef.current.shift()
      if (!nextJob) break
      activeRunningIdsRef.current.add(nextJob.sessionId)
      void executeQueuedJob(nextJob)
    }
  }, [executeQueuedJob])

  drainRunQueueRef.current = drainRunQueue

  useEffect(() => {
    drainRunQueue()
  }, [activeProfile.maxConcurrentRuns, drainRunQueue])

  const launchRun = useCallback(
    async (opts: {
      title: string
      baseTitle?: string
      cwd: string
      allowHomeFallback?: boolean
      steps: BuildCommandStep[]
      projectId?: string
      envId?: string
      versionValue?: string
      overrideRemoteProfileId?: string | null
      overrideEnvVars?: Record<string, string>
      overrideSecretValues?: string[]
      onCompletedEnvs?: (envs: string[]) => Promise<string | null>
      reuseSession?: {
        sessionId: string
        startIndex: number
        mode: 'from-step' | 'single-step'
        retryLabel: string
      }
    }) => {
      if (opts.steps.length === 0) {
        toast.error('Không có lệnh để chạy.')
        return
      }
      const targetRemoteId =
        opts.overrideRemoteProfileId !== undefined
          ? opts.overrideRemoteProfileId
          : selectedRemoteProfileIdRef.current
      const liveOnlineAgents = onlineAgentsRef.current
      const remoteIsOnline = Boolean(
        targetRemoteId && liveOnlineAgents.some((a) => a.profileId === targetRemoteId),
      )
      const useRemote = Boolean(remoteIsOnline && isBuildHubConnected())
      if (!useRemote && !agentHealthRef.current) {
        if (isMobileMode || liveOnlineAgents.length > 0) {
          pendingBuildActionRef.current = (pickedRemoteId) => {
            void launchRun({ ...opts, overrideRemoteProfileId: pickedRemoteId })
          }
          setPcPickerOpen(true)
          return
        }
        void handleOpenLocalAgent()
        return
      }

      const reuse = opts.reuseSession
      const sessionId = reuse ? reuse.sessionId : crypto.randomUUID()
      if (!reuse) {
        runRetryMetaRef.current.set(sessionId, {
          baseTitle: opts.baseTitle || opts.title,
          cwd: opts.cwd,
          allowHomeFallback: opts.allowHomeFallback,
          steps: opts.steps,
          projectId: opts.projectId,
          envId: opts.envId,
          versionValue: opts.versionValue,
          onCompletedEnvs: opts.onCompletedEnvs,
        })
      }
      const pruneDroppedMeta = (ids: string[]) => {
        for (const id of ids) runRetryMetaRef.current.delete(id)
      }
      const secretValues =
        opts.overrideSecretValues ??
        cloudSharedEnv
          .filter((e) => e.isSecret && e.envValue.length >= 3)
          .map((e) => e.envValue)
      const runEnvVars = opts.overrideEnvVars ?? effectiveTerminalEnvVars
      const dividerLine = reuse
        ? {
            id: lineSeqRef.current++,
            stream: 'meta' as const,
            text: `\n──────── ↻ ${reuse.retryLabel} ────────\n`,
          }
        : null

      if (useRemote && targetRemoteId) {
        const remoteRunId = reuse ? crypto.randomUUID() : sessionId
        const machineName =
          liveOnlineAgents.find((a) => a.profileId === targetRemoteId)?.machineName || 'PC Remote'
        if (opts.projectId && opts.envId) {
          sendTemplateLiveMessage({
            type: 'build_started',
            projectId: opts.projectId,
            envId: opts.envId,
            versionValue: opts.versionValue,
            machineName,
          })
        }
        const remoteMetaLine = {
          id: lineSeqRef.current++,
          stream: 'meta' as const,
          text: `→ Đang gửi lệnh tới PC Online (${machineName})...\n`,
        }
        remoteRunCallbacksRef.current.set(remoteRunId, {
          sessionId,
          onCompletedEnvs: opts.onCompletedEnvs,
          projectId: opts.projectId,
          envId: opts.envId,
          rawOutput: '',
        })
        activeRemoteRunsRef.current.set(remoteRunId, { profileId: targetRemoteId, sessionId })
        if (reuse) {
          setRuns((prev) =>
            prev.map((r) =>
              r.id === sessionId
                ? {
                    ...r,
                    agentRunId: remoteRunId,
                    status: 'running',
                    startedAt: Date.now(),
                    durationMs: undefined,
                    noteSyncStatus: undefined,
                    steps: resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode),
                    lines: appendLinesWithCap(
                      r.lines,
                      dividerLine ? [dividerLine, remoteMetaLine] : [remoteMetaLine],
                    ),
                  }
                : r,
            ),
          )
        } else {
          const session: TerminalRunSession = {
            id: sessionId,
            agentRunId: remoteRunId,
            title: opts.title,
            cwd: opts.cwd,
            status: 'running',
            startedAt: Date.now(),
            canRetry: opts.steps.length > 0,
            lines: [remoteMetaLine],
            steps: opts.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
          }
          setRuns((prev) => appendSessionWithCap(prev, session, pruneDroppedMeta))
        }
        setTerminalOpen(true)
        setTerminalCollapsed(false)
        setActiveRunId(sessionId)
        const sent = sendHubMessage({
          type: 'build_run',
          targetProfileId: targetRemoteId,
          runId: remoteRunId,
          title: opts.title,
          cwd: opts.cwd,
          shell: effectiveProfile.shell || 'auto',
          allowHomeFallback: Boolean(opts.allowHomeFallback),
          env: {
            ...runEnvVars,
            ...(effectiveProfile.buildkitPlain ? { BUILDKIT_PROGRESS: 'plain' } : {}),
          },
          maskedValues: secretValues,
          steps: opts.steps,
          templateNoteId: activeNoteId,
        })
        if (!sent) {
          remoteRunCallbacksRef.current.delete(remoteRunId)
          activeRemoteRunsRef.current.delete(remoteRunId)
          if (opts.projectId && opts.envId) {
            sendTemplateLiveMessage({
              type: 'build_finished',
              projectId: opts.projectId,
              envId: opts.envId,
              status: 'error',
            })
          }
          toast.error('Mất kết nối Build Hub WebSocket.')
        }
        return
      }

      const willQueue = activeRunningIdsRef.current.size >= maxConcurrentRunsRef.current
      const queueLine = {
        id: lineSeqRef.current++,
        stream: 'meta' as const,
        text: `⏳ Đang chờ hàng đợi (tối đa ${maxConcurrentRunsRef.current} terminal chạy cùng lúc)...\n`,
      }
      if (reuse) {
        setRuns((prev) =>
          prev.map((r) =>
            r.id === sessionId
              ? {
                  ...r,
                  agentRunId: null,
                  status: willQueue ? 'queued' : 'running',
                  startedAt: Date.now(),
                  durationMs: undefined,
                  noteSyncStatus: undefined,
                  steps: resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode),
                  lines: appendLinesWithCap(
                    r.lines,
                    willQueue
                      ? dividerLine
                        ? [dividerLine, queueLine]
                        : [queueLine]
                      : dividerLine
                        ? [dividerLine]
                        : [],
                  ),
                }
              : r,
          ),
        )
      } else {
        const session: TerminalRunSession = {
          id: sessionId,
          agentRunId: null,
          title: opts.title,
          cwd: opts.cwd,
          status: willQueue ? 'queued' : 'running',
          startedAt: Date.now(),
          canRetry: opts.steps.length > 0,
          lines: willQueue ? [queueLine] : [],
          steps: opts.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
        }
        setRuns((prev) => appendSessionWithCap(prev, session, pruneDroppedMeta))
      }

      queuedJobsRef.current.push({
        sessionId,
        kind: 'steps',
        title: opts.title,
        cwd: opts.cwd,
        allowHomeFallback: opts.allowHomeFallback,
        steps: opts.steps,
        waitedInQueue: willQueue,
        projectId: opts.projectId,
        envId: opts.envId,
        versionValue: opts.versionValue,
        machineName: effectiveProfile.name,
        profileSnapshot: { ...effectiveProfile, envVars: runEnvVars },
        onCompletedEnvs: opts.onCompletedEnvs,
      })

      setTerminalOpen(true)
      setTerminalCollapsed(false)
      if (!willQueue || reuse) {
        setActiveRunId(sessionId)
      }
      if (willQueue) {
        const queuePos = queuedJobsRef.current.length
        toast(`Đã xếp hàng chờ (#${queuePos}): ${opts.title}`, { icon: '⏳' })
      }
      drainRunQueue()
    },
    [activeNoteId, agentHealth, cloudSharedEnv, drainRunQueue, effectiveProfile, effectiveTerminalEnvVars, handleOpenLocalAgent, isMobileMode, onlineAgents, selectedRemoteProfileId],
  )

  const autoDeployCompletedEnv = useCallback(
    async (
      project: TemplateProject,
      envId: string,
      builtFullTag: string,
      updatedVars?: Record<string, string>,
    ) => {
      if (!autoDeployK8s) return
      let drift: K8sDriftItem | undefined = k8sDriftByProject[project.id]?.[envId]
      let fastPath = resolveTargetedK8sFastPath(drift)
      let scannedThisCall = false
      if (!fastPath.canSkipScan || !fastPath.workload) {
        const scannedByEnv = await handleScanK8sRef.current(envId, {
          openModal: false,
          silent: true,
          showLoading: true,
        })
        scannedThisCall = true
        if (scannedByEnv[envId]?.length) {
          const mergedVars = { ...templateCurrentVars, ...(updatedVars ?? {}) }
          const freshDrifts = compareSchemaWithK8sImages(
            schema,
            mergedVars,
            { [envId]: scannedByEnv[envId] },
            { recentBuilds: loadRecentBuilds(activeNoteId) },
          )
          drift = freshDrifts.find((d) => d.projectId === project.id && d.envId === envId)
          fastPath = resolveTargetedK8sFastPath(drift)
        }
        if (!fastPath.canSkipScan || !fastPath.workload) {
          toast(
            `Tự đẩy K8s: đã quét ${envId.toUpperCase()} nhưng chưa tìm thấy workload khớp với ${project.name}.`,
            { icon: '⚠️' },
          )
          return
        }
      }
      const envCfg = effectiveProfile.k8sConfigs?.[envId] ?? { path: '', sourceType: 'auto' as const }
      const cloudMeta = cloudK8sByEnv[envId]
      const hasLocal = Boolean((envCfg.fileContent || '').trim() || (envCfg.path || '').trim())
      if (!hasLocal && !cloudMeta?.hasContent) return
      const targetImage = drift?.k8sRepo ? `${drift.k8sRepo}:${builtFullTag}` : drift?.targetImage
      if (!targetImage) return
      try {
        let res: { alreadySynced?: boolean; syncState?: string; workload: string; image: string }
        if (selectedRemoteProfileId && isBuildHubConnected()) {
          const effectiveCfg = hasLocal ? envCfg : { path: '', sourceType: 'auto' as const }
          res = await sendBuildRpc(selectedRemoteProfileId, {
            type: 'k8s_set_image',
            ...effectiveCfg,
            envCfg: effectiveCfg,
            cloudK8sRef: !hasLocal && cloudMeta?.hasContent ? { configId: activeNoteId, envId } : undefined,
            workload: fastPath.workload,
            namespace: fastPath.namespace || envCfg.namespace,
            container: fastPath.container,
            image: targetImage,
          })
        } else {
          let deployCfg = envCfg
          if (!hasLocal && cloudMeta?.hasContent) {
            const mat = await fetchCloudK8sMaterialFallback(activeNoteId, envId)
            deployCfg = {
              path: mat.sourceType === 'web-api' ? mat.filePathHint || '' : '',
              sourceType: mat.sourceType,
              fileName: mat.fileName || undefined,
              fileContent: mat.fileContent,
              namespace: mat.namespace || undefined,
              context: mat.context || undefined,
            }
          }
          res = await updateK8sWorkloadImage(effectiveProfile, deployCfg, {
            workload: fastPath.workload,
            namespace: fastPath.namespace || deployCfg.namespace,
            container: fastPath.container,
            image: targetImage,
          })
        }
        const state = res.syncState || (res.alreadySynced ? 'already-synced' : 'updated')
        if (state === 'already-synced') {
          toast.success(`Ver ${builtFullTag} đã đồng bộ K8s ✓ (không patch lại)`)
        } else if (state === 'cluster-ahead') {
          toast(`K8s đang chạy bản mới hơn (${res.image}), bỏ qua tự đẩy!`, { icon: '⚠️' })
        } else {
          toast.success(`Đã tự đẩy K8s: ${res.workload} → ${builtFullTag} ✓`)
        }
        if (drift?.varKey) {
          clearRecentBuild(activeNoteId, drift.varKey)
          setRecentBuilds(loadRecentBuilds(activeNoteId))
        }
        sendTemplateLiveMessage({
          type: 'k8s_synced',
          projectId: project.id,
          envId,
          versionTag: builtFullTag,
          syncState: state,
          machineName: effectiveProfile.name,
        })
        setK8sImagesByEnv((prev) => ({
          ...prev,
          [envId]: applyOptimisticK8sImageUpdate(prev[envId] ?? [], {
            workload: fastPath.workload!,
            namespace: fastPath.namespace || envCfg.namespace,
            container: fastPath.container,
            image: res.image || targetImage,
          }),
        }))
        void handleScanK8sRef.current(envId, { openModal: false, silent: true })
      } catch (err) {
        toast.error(`Tự đẩy K8s lỗi: ${err instanceof Error ? err.message : 'không rõ lỗi'}`)
        if (!scannedThisCall) {
          void handleScanK8sRef.current(envId, { openModal: false, silent: true, showLoading: true })
        }
      }
    },
    [activeNoteId, autoDeployK8s, cloudK8sByEnv, effectiveProfile, k8sDriftByProject, schema, selectedRemoteProfileId, templateCurrentVars],
  )
  autoDeployCompletedEnvRef.current = autoDeployCompletedEnv

  const syncCompletedProjectEnvs = useCallback(
    async (
      project: TemplateProject,
      completedEnvIds: string[],
      plannedOverride?: Record<string, PlannedVarInfo>,
    ): Promise<string | null> => {
      const updates: Record<string, string> = {}
      const builtRecords: RecentBuildRecord[] = []
      const parts: string[] = []
      const autoDeployQueue: Array<{ envId: string; fullTag: string }> = []
      const envMap = new Map(schema.environments.map((e) => [e.id, e]))
      const sourcePlanned = plannedOverride ?? plannedVarsMap
      const now = Date.now()
      for (const envId of completedEnvIds) {
        const envSpec = project.envs.find((pe) => pe.envId === envId)
        if (!envSpec?.versionVarKey) continue
        const info = sourcePlanned[envSpec.versionVarKey]
        if (!info || !info.isNumeric) continue
        updates[info.key] = info.savedValue
        autoDeployQueue.push({ envId, fullTag: `${info.prefix}${info.buildValue}` })
        builtRecords.push({
          noteId: activeNoteId,
          projectId: project.id,
          envId,
          varKey: info.key,
          previousValue: info.currentValue,
          builtValue: info.buildValue,
          savedValue: info.savedValue,
          builtAt: now,
        })
        parts.push(`${envMap.get(envId)?.label || envId}→${info.prefix}${info.savedValue}`)
      }
      const configuredEnvIds = schema.environments
        .filter((e) => {
          const cfg = effectiveProfile.k8sConfigs?.[e.id]
          const cloud = cloudK8sByEnv[e.id]
          return Boolean((cfg?.fileContent || '').trim() || (cfg?.path || '').trim() || cloud?.hasContent)
        })
        .map((e) => e.id)
      const k8sPlan = planPostBuildK8sActions({
        completedEnvIds,
        autoDeployK8s,
        autoDeployQueue,
        configuredEnvIds,
      })
      const triggerPostBuildK8s = (allowAutoDeploy: boolean, savedUpdates?: Record<string, string>) => {
        if (allowAutoDeploy && k8sPlan.autoDeployItems.length > 0) {
          for (const item of k8sPlan.autoDeployItems) {
            void autoDeployCompletedEnvRef.current(project, item.envId, item.fullTag, savedUpdates)
          }
        }
        const scanTargets = allowAutoDeploy
          ? k8sPlan.envsToScan
          : Array.from(new Set([...k8sPlan.envsToScan, ...k8sPlan.autoDeployItems.map((i) => i.envId)]))
        if (scanTargets.length > 0) {
          void handleScanK8sRef.current(scanTargets, {
            openModal: false,
            silent: true,
            showLoading: true,
          })
        }
      }
      if (Object.keys(updates).length === 0) {
        triggerPostBuildK8s(false)
        return null
      }
      if (!canEditNote) {
        toast('Build thành công nhưng bạn chỉ có quyền xem nên không tự lưu.')
        triggerPostBuildK8s(false)
        return 'Chưa lưu (chỉ xem)'
      }
      try {
        const res = await updateNoteEnvVarsSafely(
          activeNoteId,
          updates,
          user?.email ?? user?.displayName ?? null,
          { monotonic: true },
        )
        recordRecentBuilds(builtRecords)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          for (const k of Object.keys(updates)) delete next[k]
          return next
        })
        versionsEtagRef.current = null
        await loadNote(activeNoteId, true, true)
        const skippedMsg =
          res.skippedAlreadyAtOrAhead && res.skippedAlreadyAtOrAhead.length > 0
            ? ` (giữ ver server đã ≥)`
            : ''
        const label = `Đã cập nhật: ${parts.join(', ')}${skippedMsg}${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}`
        toast.success(label)
        triggerPostBuildK8s(true, updates)
        return label
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi lưu version'
        toast.error(`Build xong nhưng lưu lỗi: ${errMsg}`)
        triggerPostBuildK8s(false)
        return `Lưu lỗi: ${errMsg}`
      }
    },
    [activeNoteId, autoDeployK8s, canEditNote, cloudK8sByEnv, effectiveProfile.k8sConfigs, loadNote, plannedVarsMap, schema.environments, user?.displayName, user?.email],
  )
  syncCompletedProjectEnvsRef.current = syncCompletedProjectEnvs

  const getScannableK8sEnvIds = useCallback(
    (envIds: string[]): string[] => {
      const unique = Array.from(new Set(envIds.filter(Boolean)))
      return unique.filter((envId) => {
        const cfg = effectiveProfile.k8sConfigs?.[envId]
        const cloud = cloudK8sByEnv[envId]
        const hasLocalFile = Boolean((cfg?.fileContent || '').trim())
        const hasLocalPath = Boolean((cfg?.path || '').trim())
        const hasCloud = Boolean(cloud?.hasContent)
        if (!hasLocalFile && !hasLocalPath && !hasCloud) return false
        const isLocalManifest =
          hasLocalFile &&
          cfg?.sourceType !== 'kubeconfig' &&
          cfg?.sourceType !== 'web-api' &&
          !isLikelyKubeconfigContent(cfg?.fileContent || '')
        if (isLocalManifest || cfg?.sourceType === 'web-api') return true
        if (agentHealth) return true
        if (selectedRemoteProfileId && isBuildHubConnected()) return true
        return false
      })
    },
    [agentHealth, cloudK8sByEnv, effectiveProfile.k8sConfigs, selectedRemoteProfileId],
  )

  const applyPreBuildK8sCheck = useCallback(
    (params: {
      project: TemplateProject
      targetEnvIds: string[]
      scannableEnvIds: string[]
      k8sImagesResult: Record<string, K8sDiscoveredImage[]>
      freshStrategy: typeof storeState.versionStrategy
      freshPlannedMap: Record<string, PlannedVarInfo>
      freshResolvedBuildVars: Record<string, string>
      manualOverrideKeys: Set<string>
    }) => {
      const {
        project,
        scannableEnvIds,
        k8sImagesResult,
        freshStrategy,
        freshPlannedMap,
        freshResolvedBuildVars,
        manualOverrideKeys,
      } = params
      if (scannableEnvIds.length === 0) return

      const failedEnvLabels = scannableEnvIds
        .filter((id) => !Array.isArray(k8sImagesResult[id]) || k8sImagesResult[id].length === 0)
        .map((id) => schema.environments.find((e) => e.id === id)?.label || id.toUpperCase())
      if (failedEnvLabels.length > 0) {
        toast(
          `Không kiểm tra được K8s (${failedEnvLabels.join(', ')}) trước khi build — dùng version hiện tại trên template.`,
          { icon: '⚠️' },
        )
      }

      const k8sRec = reconcilePreBuildK8sVersions({
        schema,
        projectId: project.id,
        targetEnvIds: scannableEnvIds,
        plannedMap: freshPlannedMap,
        k8sImagesByEnv: k8sImagesResult,
        versionStrategy: freshStrategy,
        manualOverrideKeys,
      })

      if (k8sRec.overrideConflicts.length > 0) {
        const msg = k8sRec.overrideConflicts
          .map((c) => `${c.envLabel} K8s đã ở ${c.prefix}${c.k8sValue} (override tay: ${c.prefix}${c.overrideValue})`)
          .join(', ')
        toast(`Cảnh báo trùng version K8s: ${msg}`, { icon: '⚠️', duration: 6000 })
      }

      if (k8sRec.bumpedFromK8s.length > 0) {
        for (const bump of k8sRec.bumpedFromK8s) {
          freshPlannedMap[bump.varKey] = k8sRec.nextPlannedMap[bump.varKey]
          freshResolvedBuildVars[bump.varKey] = bump.nextBuildValue
        }
        const summary = k8sRec.bumpedFromK8s
          .map(
            (b) =>
              `${b.envLabel} ${b.prefix}${b.k8sValue} → build ${b.prefix}${b.nextBuildValue}`,
          )
          .join(', ')
        toast(`K8s vừa có người cập nhật! Tự nâng version trước khi build: ${summary}`, {
          icon: '🔄',
          duration: 6000,
        })
      }
    },
    [schema],
  )

  const executeRunProjectEnvDirect = useCallback(
    async (
      project: TemplateProject,
      envId: string,
      overrideVars?: Record<string, string>,
      explicitSavedValues?: Record<string, string>,
    ) => {
      let freshStrategy = storeState.versionStrategy
      let freshPlannedMap: Record<string, PlannedVarInfo> = { ...plannedVarsMap }
      let freshResolvedBuildVars: Record<string, string> = { ...resolvedBuildVars }
      let freshTerminalEnvVars: Record<string, string> = effectiveTerminalEnvVars
      let freshSecretValues: string[] | undefined

      const scannableEnvIds = getScannableK8sEnvIds([envId])
      setPreBuildCheckingProjectIds((prev) => {
        const next = new Set(prev)
        next.add(project.id)
        return next
      })
      let k8sImagesResult: Record<string, K8sDiscoveredImage[]> = {}
      let versionsResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchTemplateVersionsFast>>>
      let sharedEnvResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchSharedEnvFast>> | null>
      try {
        // Pre-build ETag/304 fast check for template versions, shared global env, AND live K8s check
        const [vRes, sRes, kRes] = await Promise.allSettled([
          fetchTemplateVersionsFast(activeNoteId, versionsEtagRef.current),
          userId ? fetchSharedEnvFast(userId, sharedEnvEtagRef.current) : Promise.resolve(null),
          scannableEnvIds.length > 0
            ? handleScanK8sRef.current(scannableEnvIds, {
                openModal: false,
                silent: true,
                showLoading: true,
              })
            : Promise.resolve({} as Record<string, K8sDiscoveredImage[]>),
        ])
        versionsResult = vRes
        sharedEnvResult = sRes
        if (kRes.status === 'fulfilled' && kRes.value) {
          k8sImagesResult = kRes.value
        }
      } finally {
        setPreBuildCheckingProjectIds((prev) => {
          if (!prev.has(project.id)) return prev
          const next = new Set(prev)
          next.delete(project.id)
          return next
        })
      }

      if (sharedEnvResult.status === 'fulfilled' && sharedEnvResult.value && !sharedEnvResult.value.notModified) {
        const freshSharedItems = sharedEnvResult.value.sharedEnv
        sharedEnvEtagRef.current = sharedEnvResult.value.etag
        setCloudSharedEnv(freshSharedItems)
        const freshSharedMap: Record<string, string> = {}
        for (const item of freshSharedItems) {
          if (item.isSecret && !item.envValue) continue
          freshSharedMap[item.envKey] = item.envValue
        }
        freshSecretValues = freshSharedItems
          .filter((e) => e.isSecret && e.envValue.length >= 3)
          .map((e) => e.envValue)
        freshTerminalEnvVars = {
          ...freshSharedMap,
          ...profilePathEnvMap,
          ...(effectiveProfile.envVars ?? {}),
        }
        const baseTemplate = resolveTemplateVariablesMap(schema)
        const plannedOverrides: Record<string, string> = {}
        for (const [k, info] of Object.entries(freshPlannedMap)) {
          plannedOverrides[k] = info.buildValue
        }
        freshResolvedBuildVars = {
          ...freshSharedMap,
          ...baseTemplate,
          ...profilePathEnvMap,
          ...(effectiveProfile.envVars ?? {}),
          ...plannedOverrides,
        }
      }

      if (versionsResult.status === 'fulfilled' && !versionsResult.value.notModified) {
        const fast = versionsResult.value
        versionsEtagRef.current = fast.etag
        freshStrategy = fast.versionStrategy ?? storeState.versionStrategy
        let freshServerVars = fast.variables
        if (
          !isStructured &&
          Object.keys(freshServerVars).length === 0 &&
          fast.updatedAt > (noteRef.current?.updatedAt ?? 0)
        ) {
          const freshNote = await getNote(activeNoteId, { bypassCache: true }).catch(() => null)
          if (freshNote) {
            freshServerVars = resolveTemplateVariablesMap(
              loadTemplateSchemaFromContent(freshNote.content || '', freshNote.id).schema,
            )
          }
        }
        const rec = reconcilePreBuildVersions({
          templateVars: templateCurrentVars,
          freshServerVars,
          varOverrides: overrideVars ?? varOverrides,
          versionStrategy: freshStrategy,
        })
        const conflictKeySet = new Set(rec.overrideConflicts.map((c) => c.key))
        if (rec.overrideConflicts.length > 0) {
          toast(`Lưu ý: Server vừa nâng ${rec.overrideConflicts.map((c) => `${c.key}=${c.serverValue}`).join(', ')}, đang dùng override tay của bạn.`, { icon: '⚠️' })
        }
        const nonConflictingUpdated = rec.updatedKeys.filter((k) => !conflictKeySet.has(k))
        if (nonConflictingUpdated.length > 0) {
          for (const key of nonConflictingUpdated) {
            const existing = freshPlannedMap[key]
            const freshVal = rec.effectiveVars[key]
            if (existing && freshVal !== undefined) {
              const isNum = /^\d+$/.test(freshVal.trim())
              const nextVal = isNum ? (incrementNumericString(freshVal) ?? freshVal) : freshVal
              const buildVal = freshStrategy === 'bump-then-build' ? nextVal : freshVal
              const savedVal = freshStrategy === 'bump-then-build' ? buildVal : nextVal
              freshPlannedMap[key] = {
                ...existing,
                currentValue: freshVal,
                buildValue: buildVal,
                savedValue: savedVal,
                isNumeric: isNum,
              }
              freshResolvedBuildVars[key] = buildVal
            }
          }
          toast(`Đã tự cập nhật config mới nhất trước khi build (${nonConflictingUpdated.join(', ')})`, { icon: '🔄' })
          void loadNote(activeNoteId, true, true)
        }
      }

      if (overrideVars) {
        for (const [key, val] of Object.entries(overrideVars)) {
          freshResolvedBuildVars[key] = val
          const existing = freshPlannedMap[key]
          if (existing) {
            const isNum = /^\d+$/.test(val.trim())
            const explicitSave = explicitSavedValues?.[key]
            const savedVal = explicitSave ?? (freshStrategy === 'bump-then-build' ? val : (isNum ? (incrementNumericString(val) ?? val) : val))
            freshPlannedMap[key] = {
              ...existing,
              buildValue: val,
              savedValue: savedVal,
              isNumeric: isNum,
            }
          }
        }
      }

      const manualOverrideKeys = new Set<string>([
        ...Object.keys(overrideVars ?? {}),
        ...Object.keys(varOverrides),
      ])
      applyPreBuildK8sCheck({
        project,
        targetEnvIds: [envId],
        scannableEnvIds,
        k8sImagesResult,
        freshStrategy,
        freshPlannedMap,
        freshResolvedBuildVars,
        manualOverrideKeys,
      })

      const cwd = resolveTargetCwd(
        effectiveProfile.workspaceRoot,
        project.relativePath,
        effectiveProfile.pathOverrides[project.id],
        effectiveProfile.envVars,
      )
      if (!cwd && !effectiveProfile.workspaceRoot.trim()) {
        toast.error('Vui lòng nhập Workspace Root hoặc đường dẫn riêng cho dự án.')
        return
      }
      const envMeta = schema.environments.find((e) => e.id === envId)
      const envSpec = project.envs.find((pe) => pe.envId === envId)
      const steps = buildStepsForSchemaEnv(schema, project, envId, freshResolvedBuildVars)
      const versionInfo = envSpec?.versionVarKey ? freshPlannedMap[envSpec.versionVarKey] : undefined
      await launchRun({
        title: `${project.name} · ${envMeta?.label || envId}`,
        cwd: cwd || effectiveProfile.workspaceRoot.trim(),
        allowHomeFallback: !cwd && !effectiveProfile.workspaceRoot.trim(),
        steps,
        projectId: project.id,
        envId,
        versionValue: versionInfo ? `${versionInfo.prefix}${versionInfo.buildValue}` : undefined,
        overrideEnvVars: freshTerminalEnvVars,
        overrideSecretValues: freshSecretValues,
        onCompletedEnvs: (envs) => syncCompletedProjectEnvsRef.current(project, envs, freshPlannedMap),
      })
    },
    [activeNoteId, applyPreBuildK8sCheck, effectiveProfile.envVars, effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, effectiveTerminalEnvVars, getScannableK8sEnvIds, isStructured, launchRun, loadNote, plannedVarsMap, profilePathEnvMap, resolvedBuildVars, schema, storeState.versionStrategy, templateCurrentVars, userId, varOverrides],
  )

  const handleRunProjectEnv = useCallback(
    async (project: TemplateProject, envId: string) => {
      const envSpec = project.envs.find((pe) => pe.envId === envId)
      if (envSpec?.versionVarKey) {
        const guard = evaluatePendingDeployGuard({
          projectId: project.id,
          envId,
          varKey: envSpec.versionVarKey,
          recentBuild: recentBuilds[envSpec.versionVarKey],
          drift: k8sDriftByProject[project.id]?.[envId],
        })
        if (guard.shouldPrompt && guard.builtValue) {
          setPendingGuard({
            project,
            envId,
            varKey: envSpec.versionVarKey,
            previousValue: guard.previousValue,
            builtValue: guard.builtValue,
            k8sTag: guard.k8sTag,
          })
          return
        }
      }
      await executeRunProjectEnvDirect(project, envId)
    },
    [executeRunProjectEnvDirect, k8sDriftByProject, recentBuilds],
  )

  const handleRevertPendingBuild = useCallback(
    async (project: TemplateProject, envId: string, varKey: string) => {
      if (!canEditNote) {
        toast.error('Bạn chỉ có quyền xem cấu hình này.')
        return
      }
      const recent = recentBuilds[varKey]
      const prevVal = recent?.previousValue
      if (!prevVal) {
        toast.error('Không tìm thấy version trước đó để hoàn tác.')
        return
      }
      const ok = await confirmDialog(
        'Hoàn tác version vừa build?',
        `Đưa ${varKey} từ ${templateCurrentVars[varKey] ?? '?'} về lại ${prevVal}? Hệ thống sẽ lưu snapshot log trước khi hoàn tác và đồng bộ cho các máy khác.`,
        'Hoàn tác ver',
      )
      if (!ok) return
      const envLabel = schema.environments.find((e) => e.id === envId)?.label || envId
      setK8sLogs(
        appendK8sVersionLog(
          buildPreOverwriteLogEntry({
            action: 'build-cancel-revert',
            profileId: effectiveProfile.id,
            profileName: effectiveProfile.name,
            noteId: activeNoteId,
            sources: ['manual-cancel-revert'],
            changes: [
              {
                varKey,
                projectName: project.name,
                envId,
                envLabel,
                previousValue: templateCurrentVars[varKey] ?? '?',
                nextValue: prevVal,
                wasRevertRisk: false,
              },
            ],
          }),
        ),
      )
      try {
        await revertNoteEnvVarSafely(
          activeNoteId,
          varKey,
          prevVal,
          user?.email ?? user?.displayName ?? null,
        )
        clearRecentBuild(activeNoteId, varKey)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          delete next[varKey]
          return next
        })
        versionsEtagRef.current = null
        await loadNote(activeNoteId, true, true)
        toast.success(`Đã hoàn tác ${varKey} → ${prevVal} ✓`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi hoàn tác version')
      }
    },
    [activeNoteId, effectiveProfile.id, effectiveProfile.name, loadNote, recentBuilds, schema.environments, templateCurrentVars, user?.displayName, user?.email],
  )

  const handleRunProjectCombo = useCallback(
    async (project: TemplateProject, combo: TemplateComboBuild) => {
      let freshStrategy = storeState.versionStrategy
      let freshPlannedMap: Record<string, PlannedVarInfo> = { ...plannedVarsMap }
      let freshResolvedBuildVars: Record<string, string> = { ...resolvedBuildVars }
      let freshTerminalEnvVars: Record<string, string> = effectiveTerminalEnvVars
      let freshSecretValues: string[] | undefined

      const scannableEnvIds = getScannableK8sEnvIds(combo.envIds)
      setPreBuildCheckingProjectIds((prev) => {
        const next = new Set(prev)
        next.add(project.id)
        return next
      })
      let k8sImagesResult: Record<string, K8sDiscoveredImage[]> = {}
      let versionsResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchTemplateVersionsFast>>>
      let sharedEnvResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchSharedEnvFast>> | null>
      try {
        const [vRes, sRes, kRes] = await Promise.allSettled([
          fetchTemplateVersionsFast(activeNoteId, versionsEtagRef.current),
          userId ? fetchSharedEnvFast(userId, sharedEnvEtagRef.current) : Promise.resolve(null),
          scannableEnvIds.length > 0
            ? handleScanK8sRef.current(scannableEnvIds, {
                openModal: false,
                silent: true,
                showLoading: true,
              })
            : Promise.resolve({} as Record<string, K8sDiscoveredImage[]>),
        ])
        versionsResult = vRes
        sharedEnvResult = sRes
        if (kRes.status === 'fulfilled' && kRes.value) {
          k8sImagesResult = kRes.value
        }
      } finally {
        setPreBuildCheckingProjectIds((prev) => {
          if (!prev.has(project.id)) return prev
          const next = new Set(prev)
          next.delete(project.id)
          return next
        })
      }

      if (sharedEnvResult.status === 'fulfilled' && sharedEnvResult.value && !sharedEnvResult.value.notModified) {
        const freshSharedItems = sharedEnvResult.value.sharedEnv
        sharedEnvEtagRef.current = sharedEnvResult.value.etag
        setCloudSharedEnv(freshSharedItems)
        const freshSharedMap: Record<string, string> = {}
        for (const item of freshSharedItems) {
          if (item.isSecret && !item.envValue) continue
          freshSharedMap[item.envKey] = item.envValue
        }
        freshSecretValues = freshSharedItems
          .filter((e) => e.isSecret && e.envValue.length >= 3)
          .map((e) => e.envValue)
        freshTerminalEnvVars = {
          ...freshSharedMap,
          ...profilePathEnvMap,
          ...(effectiveProfile.envVars ?? {}),
        }
        const baseTemplate = resolveTemplateVariablesMap(schema)
        const plannedOverrides: Record<string, string> = {}
        for (const [k, info] of Object.entries(freshPlannedMap)) {
          plannedOverrides[k] = info.buildValue
        }
        freshResolvedBuildVars = {
          ...freshSharedMap,
          ...baseTemplate,
          ...profilePathEnvMap,
          ...(effectiveProfile.envVars ?? {}),
          ...plannedOverrides,
        }
      }

      if (versionsResult.status === 'fulfilled' && !versionsResult.value.notModified) {
        const fast = versionsResult.value
        versionsEtagRef.current = fast.etag
        freshStrategy = fast.versionStrategy ?? storeState.versionStrategy
        let freshServerVars = fast.variables
        if (
          !isStructured &&
          Object.keys(freshServerVars).length === 0 &&
          fast.updatedAt > (noteRef.current?.updatedAt ?? 0)
        ) {
          const freshNote = await getNote(activeNoteId, { bypassCache: true }).catch(() => null)
          if (freshNote) {
            freshServerVars = resolveTemplateVariablesMap(
              loadTemplateSchemaFromContent(freshNote.content || '', freshNote.id).schema,
            )
          }
        }
        const rec = reconcilePreBuildVersions({
          templateVars: templateCurrentVars,
          freshServerVars,
          varOverrides,
          versionStrategy: freshStrategy,
        })
        const conflictKeySet = new Set(rec.overrideConflicts.map((c) => c.key))
        if (rec.overrideConflicts.length > 0) {
          toast(
            `Lưu ý: Server vừa nâng ${rec.overrideConflicts.map((c) => `${c.key}=${c.serverValue}`).join(', ')}, đang dùng override tay của bạn.`,
            { icon: '⚠️' },
          )
        }
        const nonConflictingUpdated = rec.updatedKeys.filter((k) => !conflictKeySet.has(k))
        if (nonConflictingUpdated.length > 0) {
          for (const key of nonConflictingUpdated) {
            const existing = freshPlannedMap[key]
            const freshVal = rec.effectiveVars[key]
            if (existing && freshVal !== undefined) {
              const isNum = /^\d+$/.test(freshVal.trim())
              const nextVal = isNum ? (incrementNumericString(freshVal) ?? freshVal) : freshVal
              const buildVal = freshStrategy === 'bump-then-build' ? nextVal : freshVal
              const savedVal = freshStrategy === 'bump-then-build' ? buildVal : nextVal
              freshPlannedMap[key] = {
                ...existing,
                currentValue: freshVal,
                buildValue: buildVal,
                savedValue: savedVal,
                isNumeric: isNum,
              }
              freshResolvedBuildVars[key] = buildVal
            }
          }
          toast(`Đã tự cập nhật config mới nhất trước khi build (${nonConflictingUpdated.join(', ')})`, { icon: '🔄' })
          void loadNote(activeNoteId, true, true)
        }
      }

      applyPreBuildK8sCheck({
        project,
        targetEnvIds: combo.envIds,
        scannableEnvIds,
        k8sImagesResult,
        freshStrategy,
        freshPlannedMap,
        freshResolvedBuildVars,
        manualOverrideKeys: new Set<string>(Object.keys(varOverrides)),
      })

      const cwd = resolveTargetCwd(
        effectiveProfile.workspaceRoot,
        project.relativePath,
        effectiveProfile.pathOverrides[project.id],
        effectiveProfile.envVars,
      )
      if (!cwd && !effectiveProfile.workspaceRoot.trim()) {
        toast.error('Vui lòng nhập Workspace Root hoặc đường dẫn riêng cho dự án.')
        return
      }
      const steps = buildStepsForSchemaCombo(schema, project, combo, freshResolvedBuildVars)
      await launchRun({
        title: `${project.name} · ${combo.label}`,
        cwd: cwd || effectiveProfile.workspaceRoot.trim(),
        allowHomeFallback: !cwd && !effectiveProfile.workspaceRoot.trim(),
        steps,
        projectId: project.id,
        envId: combo.envIds.join('+'),
        overrideEnvVars: freshTerminalEnvVars,
        overrideSecretValues: freshSecretValues,
        onCompletedEnvs: (envs) => syncCompletedProjectEnvsRef.current(project, envs, freshPlannedMap),
      })
    },
    [activeNoteId, applyPreBuildK8sCheck, effectiveProfile.envVars, effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, effectiveTerminalEnvVars, getScannableK8sEnvIds, isStructured, launchRun, loadNote, plannedVarsMap, profilePathEnvMap, resolvedBuildVars, schema, storeState.versionStrategy, templateCurrentVars, userId, varOverrides],
  )

  const handleRetryRunStep = useCallback(
    async (run: TerminalRunSession, startIndex: number, mode: 'from-step' | 'single-step') => {
      if (run.status === 'running' || run.status === 'queued') return
      const meta = runRetryMetaRef.current.get(run.id)
      if (!meta) {
        toast.error('Không tìm thấy thông tin bước để thử lại.')
        return
      }
      const nextSteps = sliceStepsForRetry(meta.steps, startIndex, mode)
      if (nextSteps.length === 0) return
      const stepLabel = meta.steps[startIndex]?.label || `Bước ${startIndex + 1}`
      const retryLabel =
        mode === 'single-step'
          ? `Chạy lại bước #${startIndex + 1}: ${stepLabel}`
          : `Chạy tiếp từ bước #${startIndex + 1}/${meta.steps.length}: ${stepLabel}`
      await launchRun({
        ...meta,
        title: run.title,
        baseTitle: meta.baseTitle,
        steps: nextSteps,
        reuseSession: {
          sessionId: run.id,
          startIndex,
          mode,
          retryLabel,
        },
      })
    },
    [launchRun],
  )

  const handleRunSetup = useCallback(
    async (name: string, rawCommands: string[], cwd: string, allowHomeFallback: boolean) => {
      const steps: BuildCommandStep[] = rawCommands
        .map((c) => interpolateCommandVars(c.trim(), resolvedBuildVars))
        .filter(Boolean)
        .map((cmd, i) => ({
          id: `setup-${i + 1}`,
          label: maskSecretCommand(cmd).slice(0, 42),
          command: cmd,
        }))
      await launchRun({ title: name, cwd, allowHomeFallback, steps })
    },
    [launchRun, resolvedBuildVars],
  )

  const handleRunQuickCommand = useCallback(
    async (command: string, cwd: string, overrideRemoteProfileId?: string | null) => {
      const targetRemoteId =
        overrideRemoteProfileId !== undefined
          ? overrideRemoteProfileId
          : selectedRemoteProfileIdRef.current
      const liveOnlineAgents = onlineAgentsRef.current
      const remoteIsOnline = Boolean(
        targetRemoteId && liveOnlineAgents.some((a) => a.profileId === targetRemoteId),
      )
      const useRemote = Boolean(remoteIsOnline && isBuildHubConnected())
      if (!useRemote && !agentHealthRef.current) {
        if (isMobileMode || liveOnlineAgents.length > 0) {
          pendingBuildActionRef.current = (pickedRemoteId) => {
            void handleRunQuickCommand(command, cwd, pickedRemoteId)
          }
          setPcPickerOpen(true)
          return
        }
        void handleOpenLocalAgent()
        return
      }

      const sessionId = crypto.randomUUID()
      const title = command.slice(0, 24)
      const secretValues = cloudSharedEnv
        .filter((e) => e.isSecret && e.envValue.length >= 3)
        .map((e) => e.envValue)

      if (useRemote && targetRemoteId) {
        const machineName =
          liveOnlineAgents.find((a) => a.profileId === targetRemoteId)?.machineName || 'PC Remote'
        const session: TerminalRunSession = {
          id: sessionId,
          agentRunId: sessionId,
          title,
          cwd,
          status: 'running',
          startedAt: Date.now(),
          remoteLabel: machineName,
          lines: [
            {
              id: lineSeqRef.current++,
              stream: 'meta',
              text: `→ Gửi lệnh nhanh tới PC (${machineName})...\n`,
            },
          ],
          steps: [{ id: 'exec', label: command.slice(0, 36), status: 'running' }],
        }
        remoteRunCallbacksRef.current.set(sessionId, {
          sessionId,
          isExec: false,
          rawOutput: '',
        })
        activeRemoteRunsRef.current.set(sessionId, { profileId: targetRemoteId, sessionId })
        setRuns((prev) => appendSessionWithCap(prev, session))
        setTerminalOpen(true)
        setTerminalCollapsed(false)
        setActiveRunId(sessionId)
        const sent = sendHubMessage({
          type: 'build_exec',
          targetProfileId: targetRemoteId,
          runId: sessionId,
          title,
          cwd,
          shell: effectiveProfile.shell || 'auto',
          command,
          maskedValues: secretValues,
          env: effectiveTerminalEnvVars,
        })
        if (!sent) {
          remoteRunCallbacksRef.current.delete(sessionId)
          activeRemoteRunsRef.current.delete(sessionId)
          toast.error('Mất kết nối Build Hub WebSocket.')
        }
        return
      }

      const willQueue = activeRunningIdsRef.current.size >= maxConcurrentRunsRef.current
      const session: TerminalRunSession = {
        id: sessionId,
        agentRunId: null,
        title,
        cwd,
        status: willQueue ? 'queued' : 'running',
        startedAt: Date.now(),
        lines: willQueue
          ? [
              {
                id: lineSeqRef.current++,
                stream: 'meta',
                text: `⏳ Đang chờ hàng đợi (tối đa ${maxConcurrentRunsRef.current} terminal chạy cùng lúc)...\n`,
              },
            ]
          : [],
        steps: [{ id: 'exec', label: command.slice(0, 36), status: willQueue ? 'pending' : 'running' }],
      }
      queuedJobsRef.current.push({
        sessionId,
        kind: 'exec',
        title: session.title,
        cwd,
        command,
        waitedInQueue: willQueue,
        profileSnapshot: { ...effectiveProfile, envVars: effectiveTerminalEnvVars },
      })
      setRuns((prev) => appendSessionWithCap(prev, session))
      setTerminalOpen(true)
      setTerminalCollapsed(false)
      if (!willQueue) {
        setActiveRunId(sessionId)
      } else {
        const queuePos = queuedJobsRef.current.length
        toast(`Đã xếp hàng chờ (#${queuePos}): ${session.title}`, { icon: '⏳' })
      }
      drainRunQueue()
    },
    [agentHealth, cloudSharedEnv, drainRunQueue, effectiveProfile, effectiveTerminalEnvVars, handleOpenLocalAgent, isMobileMode, onlineAgents, selectedRemoteProfileId],
  )

  const handleStopRun = useCallback(
    async (run: TerminalRunSession) => {
      if (run.status === 'queued') {
        queuedJobsRef.current = queuedJobsRef.current.filter((j) => j.sessionId !== run.id)
        setRuns((prev) =>
          prev.map((r) =>
            r.id === run.id
              ? {
                  ...r,
                  status: 'aborted',
                  durationMs: 0,
                  lines: appendLinesWithCap(r.lines, [
                    { id: lineSeqRef.current++, stream: 'meta', text: '⊘ Đã huỷ khỏi hàng đợi.\n' },
                  ]),
                }
              : r,
          ),
        )
        toast('Đã huỷ lệnh đang chờ')
        return
      }
      const activeRemote =
        (run.agentRunId ? activeRemoteRunsRef.current.get(run.agentRunId) : undefined) ??
        activeRemoteRunsRef.current.get(run.id)
      if (activeRemote && isBuildHubConnected() && run.agentRunId) {
        sendHubMessage({
          type: 'build_stop',
          targetProfileId: activeRemote.profileId,
          runId: run.agentRunId,
        })
        toast('Đã gửi tín hiệu dừng lệnh tới PC Remote')
        return
      }
      if (run.agentRunId) {
        try {
          await stopBuildRun(activeProfile, run.agentRunId)
          toast('Đã gửi tín hiệu dừng lệnh (Ctrl+C)')
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Không thể dừng tiến trình')
        }
      } else {
        abortControllersRef.current.get(run.id)?.abort()
      }
    },
    [activeProfile, selectedRemoteProfileId],
  )

  async function handleSaveEnvUpdates(updates: Record<string, string>) {
    if (!canEditNote) {
      toast.error('Bạn chỉ có quyền xem template này.')
      return
    }
    if (Object.keys(updates).length === 0) return
    setSavingEnv(true)
    try {
      const res = await updateNoteEnvVarsSafely(
        activeNoteId,
        updates,
        user?.email ?? user?.displayName ?? null,
        { reason: 'manual-env-save' },
      )
      setEnvDrafts((prev) => {
        const next = { ...prev }
        for (const k of Object.keys(updates)) delete next[k]
        return next
      })
      versionsEtagRef.current = null
      await loadNote(activeNoteId, true, true)
      toast.success(`Đã cập nhật ${res.changedCount} biến${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật template')
    } finally {
      setSavingEnv(false)
    }
  }

  async function handleRenameEnvKey(oldKey: string, rawNewKey: string) {
    if (!canEditNote || !note) return
    const nextKey = sanitizeEnvKey(rawNewKey)
    if (!nextKey || nextKey === oldKey) return
    setSavingEnv(true)
    try {
      const fresh = await getNote(activeNoteId, { bypassCache: true })
      if (!fresh) throw new Error('Không tìm thấy template')
      if (isStructured) {
        const { schema: nextSchema, changedCount } = renameSchemaVariable(schema, oldKey, nextKey)
        if (changedCount === 0) return
        await updateNote(
          activeNoteId,
          { content: serializeBuildTemplateSchema(nextSchema), lastEditedBy: user?.email ?? user?.displayName ?? null },
          { expectedUpdatedAt: fresh.updatedAt ?? undefined, notifyBuildTemplate: true, reason: 'env-key-renamed' },
        )
      } else {
        const renamed = renameNoteEnvVarKey(fresh.content || '', oldKey, nextKey)
        if (renamed.changedCount === 0) return
        await updateNote(
          activeNoteId,
          { content: renamed.html, lastEditedBy: user?.email ?? user?.displayName ?? null },
          { expectedUpdatedAt: fresh.updatedAt ?? undefined, notifyBuildTemplate: true, reason: 'env-key-renamed' },
        )
      }
      versionsEtagRef.current = null
      await loadNote(activeNoteId, true, true)
      toast.success(`Đã đổi tên biến thành ${nextKey}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đổi tên biến')
    } finally {
      setSavingEnv(false)
    }
  }

  function handlePinConfigToHome(configId: string) {
    if (!configId) return
    updateStore((prev) => {
      const activeId = getActiveProfile(prev).id
      return updateProfile({ ...prev, noteId: configId }, activeId, {
        defaultTemplateId: configId,
      })
    })
    if (configId !== activeNoteId) {
      setSearchParams({ note: configId })
    }
    toast.success('Đã chọn cấu hình hiển thị ở trang chủ!')
  }

  const allConfigsList = useMemo(() => {
    const items = buildTemplates.map((t) => ({
      id: t.id,
      title: t.title || 'Untitled',
      isStructured: isStructuredTemplateContent(t.content || ''),
      canDelete: (isAdmin || t.userId === user?.uid) && t.type === 'build',
    }))
    if (note && !items.some((i) => i.id === note.id)) {
      items.unshift({
        id: note.id,
        title: note.title || `Cấu hình (${note.id.slice(0, 8)})`,
        isStructured,
        canDelete: (isAdmin || isOwner) && note.type === 'build',
      })
    }
    return items
  }, [buildTemplates, isAdmin, isOwner, isStructured, note, user?.uid])

  function handleSelectTemplate(nextId: string) {
    if (!nextId) return
    updateStore((prev) => ({
      ...prev,
      noteId: nextId,
    }))
    useUserPrefsStore.getState().patchPrefs('build', { activeNoteId: nextId })
    setSearchParams({ note: nextId })
    setPathStatuses({})
    setVarOverrides({})
    setEnvDrafts({})
    setKindFilter('all')
    setGroupFilter('ALL')
    setK8sImagesByEnv({})
    setK8sScanStatuses({})
  }

  function handleLoadNoteByInput(e: React.FormEvent) {
    e.preventDefault()
    const extracted = extractNoteIdFromInput(noteInput)
    if (!extracted) {
      toast.error('Nhập ID hoặc link /share/... hợp lệ')
      return
    }
    handleSelectTemplate(extracted)
    setImportLinkOpen(false)
  }

  async function handleConvertToStructured(nextSchema: BuildTemplateSchema) {
    if (!user || !note) return
    try {
      const title = `${note.title || 'Build'} (Structured)`
      const createdId = await createNote(user.uid, {
        title,
        content: serializeBuildTemplateSchema(nextSchema),
        type: 'build',
      })
      handleSelectTemplate(createdId)
      setSubTab('editor')
      toast.success('Đã tạo Build Template cấu trúc chuẩn & liên kết đồng bộ về Note gốc!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo template cấu trúc chuẩn')
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (!user) return
    const title = newTemplateTitle.trim()
    if (!title) {
      toast.error('Nhập tên template build mới')
      return
    }
    setCreatingTemplateBusy(true)
    try {
      const nextSchema =
        newTemplatePreset === 'convert-current' && note
          ? { ...schema, linkedNoteId: !isStructured ? note.id : schema.linkedNoteId }
          : createStarterSchema(newTemplatePreset === 'blank' ? 'blank' : 'dual-docker', title)
      const createdId = await createNote(user.uid, {
        title,
        content: serializeBuildTemplateSchema(nextSchema),
        type: 'build',
      })
      setNewTemplateTitle('')
      setCreatingTemplate(false)
      handleSelectTemplate(createdId)
      setSubTab('editor')
      toast.success(`Đã tạo template "${title}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo template')
    } finally {
      setCreatingTemplateBusy(false)
    }
  }

  async function handleDeleteConfigById(configId: string, configTitle: string) {
    const target = buildTemplates.find((t) => t.id === configId) ?? (note?.id === configId ? note : null)
    const canDeleteTarget = isAdmin || (Boolean(user?.uid) && target?.userId === user?.uid)
    if (!canDeleteTarget) {
      toast.error('Bạn chỉ có thể xoá bộ cấu hình do bạn tạo (hoặc quyền Admin).')
      return
    }
    if (target && target.type !== 'build') {
      toast.error('Không thể xoá Note gốc (type: note) từ Build Tool — chỉ xoá được cấu hình type: build.')
      return
    }
    const ok = await confirmDialog(
      'Xoá bộ cấu hình?',
      `Xoá "${configTitle}"? Cấu hình sẽ được chuyển vào thùng rác.`,
      'Xoá cấu hình',
    )
    if (!ok) return
    try {
      await softDeleteNote(configId)
      const fallback = buildTemplates.find((t) => t.id !== configId)?.id ?? DEFAULT_BUILD_NOTE_ID
      updateStore((prev) => ({
        ...prev,
        noteId: prev.noteId === configId ? fallback : prev.noteId,
        profiles: prev.profiles.map((p) =>
          p.defaultTemplateId === configId ? { ...p, defaultTemplateId: fallback } : p,
        ),
      }))
      if (configId === activeNoteId) {
        handleSelectTemplate(fallback)
      }
      toast.success(`Đã xoá cấu hình "${configTitle}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xoá cấu hình')
    }
  }

  const handleDeleteProject = useCallback(
    async (project: TemplateProject) => {
      if (!canEditNote || !isStructured || !note) {
        toast.error('Bạn không có quyền xoá service trong template này.')
        return
      }
      const ok = await confirmDialog(
        'Xoá service?',
        `Xoá "${project.name}" khỏi template "${note.title || 'Build'}"?`,
        'Xoá',
      )
      if (!ok) return
      try {
        const fresh = await getNote(activeNoteId, { bypassCache: true })
        if (!fresh) throw new Error('Không tìm thấy template')
        const baseSchema = parseStructuredTemplateJson(fresh.content || '') ?? schema
        const nextProjects = baseSchema.projects.filter((p) => p.id !== project.id)
        if (nextProjects.length === baseSchema.projects.length) return
        const nextSchema: BuildTemplateSchema = {
          ...baseSchema,
          projects: nextProjects,
        }
        const saved = await updateNote(
          activeNoteId,
          {
            content: serializeBuildTemplateSchema(nextSchema),
            lastEditedBy: user?.email ?? user?.displayName ?? null,
          },
          {
            expectedUpdatedAt: fresh.updatedAt ?? undefined,
            notifyBuildTemplate: true,
            reason: 'project-deleted',
          },
        )
        versionsEtagRef.current = null
        if (saved) setNote(saved)
        else await loadNote(activeNoteId, true, true)
        toast.success(`Đã xoá service "${project.name}"`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không thể xoá service')
      }
    },
    [activeNoteId, canEditNote, isStructured, loadNote, note, schema, user?.displayName, user?.email],
  )

  async function handleUpdateShare(next: ShareSelectionChange) {
    if (!note || !isOwner) return
    try {
      const saved = await updateNote(note.id, {
        sharedWith: next.sharedWith,
        sharedPermissions: next.sharedPermissions,
      })
      if (saved) setNote(saved)
      else await loadNote(note.id, true)
      toast.success('Đã cập nhật chia sẻ template')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật chia sẻ')
    }
  }

  async function handleTogglePublicShare() {
    if (!note || !isOwner) return
    const nextShared = !note.isShared
    try {
      const saved = await updateNote(note.id, { isShared: nextShared })
      if (saved) setNote(saved)
      else await loadNote(note.id, true)
      if (nextShared) {
        await navigator.clipboard.writeText(`${window.location.origin}/share/${note.id}`)
        toast.success('Đã bật link xem công khai & copy link!')
      } else {
        toast.success('Đã tắt link công khai.')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật link chia sẻ')
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`Đã copy ${label}!`)
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  function handleSavePathOverride(projectId: string, nextPath: string) {
    const cleaned = nextPath.trim()
    const nextOverrides = { ...effectiveProfile.pathOverrides }
    if (cleaned) nextOverrides[projectId] = cleaned
    else delete nextOverrides[projectId]
    updateActiveConfigBinding({ pathOverrides: nextOverrides })
  }

  const runningCount = useMemo(() => runs.filter((r) => r.status === 'running').length, [runs])
  const queuedCount = useMemo(() => runs.filter((r) => r.status === 'queued').length, [runs])
  const runningTitles = useMemo(
    () => runs.filter((r) => r.status === 'running').map((r) => r.title),
    [runs],
  )
  const queuedTitles = useMemo(
    () => runs.filter((r) => r.status === 'queued').map((r) => r.title),
    [runs],
  )

  const templateSelectOptions = [
    ...(!buildTemplates.some((t) => t.id === activeNoteId)
      ? [{ value: activeNoteId, label: note?.title || `Template (${activeNoteId.slice(0, 8)})` }]
      : []),
    ...buildTemplates.map((t) => ({
      value: t.id,
      label: t.type === 'build' ? `${t.title || 'Untitled'}` : `${t.title || 'Untitled'} (Note gốc)`,
    })),
  ]

  const legacyEnvVarsCount = useMemo(() => {
    const keys = new Set<string>(Object.keys(effectiveProfile.envVars ?? {}))
    for (const k of Object.keys(activeProfile.envVars ?? {})) keys.add(k)
    return keys.size
  }, [activeProfile.envVars, effectiveProfile.envVars])

  const persistUiPrefs = useCallback(
    (
      nextLayout: BuildLayoutMode,
      nextDensity: BuildCardDensity,
      nextColumns: BuildCardColumns,
      nextActiveNoteId?: string,
    ) => {
      try {
        localStorage.setItem(
          UI_PREFS_STORAGE_KEY,
          JSON.stringify({ layoutMode: nextLayout, cardDensity: nextDensity, cardColumns: nextColumns }),
        )
      } catch {
        // ignore
      }
      const noteIdToSave = nextActiveNoteId ?? activeNoteId
      useUserPrefsStore.getState().patchPrefs('build', {
        layoutMode: nextLayout,
        cardDensity: nextDensity,
        cardColumns: nextColumns,
        ...(noteIdToSave ? { activeNoteId: noteIdToSave } : {}),
      })
      void patchCloudProfile(activeProfile.id, {
        uiPrefs: {
          layoutMode: nextLayout,
          cardDensity: nextDensity,
          cardColumns: nextColumns,
          activeNoteId: noteIdToSave,
        },
      }).catch(() => {})
    },
    [activeNoteId, activeProfile.id],
  )

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid || !remoteBuildPrefs) return
    if (remoteBuildPrefs.layoutMode === 'vertical' || remoteBuildPrefs.layoutMode === 'horizontal') {
      setLayoutMode(remoteBuildPrefs.layoutMode)
    }
    if (remoteBuildPrefs.cardDensity === 'compact' || remoteBuildPrefs.cardDensity === 'full') {
      setCardDensity(remoteBuildPrefs.cardDensity)
    }
    if (isValidCardColumns(remoteBuildPrefs.cardColumns)) {
      setCardColumns(remoteBuildPrefs.cardColumns)
    }
    if (
      remoteBuildPrefs.versionStrategy === 'bump-then-build' ||
      remoteBuildPrefs.versionStrategy === 'build-then-bump'
    ) {
      updateStore((prev) =>
        prev.versionStrategy === remoteBuildPrefs.versionStrategy
          ? prev
          : { ...prev, versionStrategy: remoteBuildPrefs.versionStrategy! },
      )
    }
  }, [prefsHydratedUid, remoteBuildPrefs, updateStore, user?.uid])

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (appliedRemoteActiveNoteUidRef.current === user.uid) return
    if (queryNoteId || !remoteBuildPrefs?.activeNoteId) return
    if (!buildTemplates.some((t) => t.id === remoteBuildPrefs.activeNoteId)) return
    appliedRemoteActiveNoteUidRef.current = user.uid
    updateStore((prev) =>
      prev.noteId ? prev : { ...prev, noteId: remoteBuildPrefs.activeNoteId! },
    )
  }, [buildTemplates, prefsHydratedUid, queryNoteId, remoteBuildPrefs?.activeNoteId, updateStore, user?.uid])

  const handleToggleAutoDeployK8s = useCallback(
    (checked: boolean) => {
      setAutoDeployK8s(checked)
      void patchCloudProfile(activeProfile.id, { autoDeployK8s: checked }).catch(() => {})
    },
    [activeProfile.id],
  )

  const handleUploadCloudK8s = useCallback(
    async (envId: string, files: FileList) => {
      const file = files[0]
      if (!file) return
      if (file.size > 512 * 1024) {
        toast.error('File vượt quá giới hạn 512 KB.')
        return
      }
      try {
        const content = await file.text()
        const sourceType = isLikelyKubeconfigContent(content) ? 'kubeconfig' : 'manifest'
        const meta = await upsertCloudK8sConfig(activeNoteId, envId, {
          sourceType,
          fileName: file.name,
          fileContent: content,
        })
        setCloudK8sConfigs((prev) => [
          ...prev.filter((c) => !(c.configId === activeNoteId && c.envId === envId)),
          meta,
        ])
        toast.success(`Đã upload ${sourceType} "${file.name}" lên Cloud (đã mã hoá)!`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi upload Kubeconfig lên Cloud')
      }
    },
    [activeNoteId],
  )

  const handleDeleteCloudK8s = useCallback(
    async (envId: string) => {
      const ok = await confirmDialog('Xoá Kubeconfig Cloud?', `Xoá file Kubeconfig dùng chung của môi trường ${envId.toUpperCase()}?`, 'Xoá')
      if (!ok) return
      try {
        await deleteCloudK8sConfig(activeNoteId, envId)
        setCloudK8sConfigs((prev) => prev.filter((c) => !(c.configId === activeNoteId && c.envId === envId)))
        toast.success('Đã xoá Kubeconfig Cloud')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không xoá được Kubeconfig Cloud')
      }
    },
    [activeNoteId],
  )

  const handleUpsertSharedEnv = useCallback(
    async (key: string, payload: { value: string; isSecret: boolean; description?: string }) => {
      try {
        const saved = await upsertSharedEnv(key, payload)
        setCloudSharedEnv((prev) => {
          const next = prev.filter((e) => e.envKey !== saved.envKey)
          return [...next, saved].sort((a, b) => a.envKey.localeCompare(b.envKey))
        })
        toast.success(`Đã lưu biến dùng chung ${saved.envKey}`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không lưu được biến dùng chung')
      }
    },
    [],
  )

  const handleDeleteSharedEnv = useCallback(async (key: string) => {
    const ok = await confirmDialog('Xoá biến dùng chung?', `Xoá ${key} khỏi toàn bộ account?`, 'Xoá')
    if (!ok) return
    try {
      await deleteSharedEnv(key)
      setCloudSharedEnv((prev) => prev.filter((e) => e.envKey !== key))
      toast.success(`Đã xoá biến ${key}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Chỉ Admin mới có quyền xoá biến')
    }
  }, [])

  const handleMigrateLegacyEnv = useCallback(async () => {
    const payload = mapLegacyLocalStoreToCloudPayload(storeState)
    const entries = Object.entries(payload.legacyEnvVars)
    if (entries.length === 0) return
    const existingKeys = new Set(cloudSharedEnv.map((e) => e.envKey))
    let migrated = 0
    for (const [k, v] of entries) {
      if (existingKeys.has(k)) continue
      try {
        const isSecret = /TOKEN|SECRET|PASSWORD|PASS|KEY/i.test(k)
        const saved = await upsertSharedEnv(k, { value: v, isSecret, description: 'Di trú từ local' })
        setCloudSharedEnv((prev) => [...prev, saved].sort((a, b) => a.envKey.localeCompare(b.envKey)))
        migrated += 1
      } catch {
        // skip invalid key
      }
    }
    toast.success(`Đã di trú ${migrated} biến lên Env dùng chung!`)
  }, [cloudSharedEnv, storeState])

  const liveBuildersByProject = useMemo(() => {
    const map: Record<string, ActiveBuildPresence[]> = {}
    for (const b of activeBuilds) {
      if (!map[b.projectId]) map[b.projectId] = []
      map[b.projectId].push(b)
    }
    return map
  }, [activeBuilds])

  const visibleSetupItems = useMemo(
    () => schema.setupItems.filter(isVisibleOnHome),
    [schema.setupItems],
  )

  const hasRemoteTarget = Boolean(selectedRemoteProfileId && onlineAgents.some((a) => a.profileId === selectedRemoteProfileId))
  const isTargetConnected = Boolean(hasRemoteTarget || agentHealth)
  const showRightTerminal = isLg && layoutMode === 'horizontal'

  return (
    <div className="w-full min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5 sm:px-3.5 animate-fade-in-up">
      <div className="flex w-full flex-col gap-3">
        {/* Compact Single-row Top Toolbar */}
        <section className="rounded-xl border border-line bg-panel px-3 py-2 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Icon + Title + Status + Sub-tabs */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
                <TerminalIcon size={16} />
              </div>
              <h1 className="font-sans text-base font-semibold text-ink whitespace-nowrap">
                Build Tool
              </h1>
              {isMobileMode ? (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPcPickerOpen(true)}
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition',
                      hasRemoteTarget
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : onlineAgents.length > 0
                          ? 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
                    )}
                    title="Chọn PC đang Online để thao tác từ xa"
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        hasRemoteTarget
                          ? 'bg-emerald-500'
                          : onlineAgents.length > 0
                            ? 'bg-sky-500'
                            : 'bg-amber-500',
                      )}
                    />
                    <span className="max-w-[130px] truncate">
                      {hasRemoteTarget
                        ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId)?.machineName || 'PC Online'
                        : onlineAgents.length > 0
                          ? `Chọn PC (${onlineAgents.length} online)`
                          : '0 PC online'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={refreshingAgents}
                    onClick={() => void handleRefreshOnlineAgents()}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-rail text-ink-muted hover:text-accent-text disabled:opacity-50"
                    title="Làm mới danh sách PC Online"
                    aria-label="Làm mới danh sách PC Online"
                  >
                    <RefreshCw size={11} className={cn(refreshingAgents && 'animate-spin')} />
                  </button>
                </div>
              ) : agentHealth ? (
                <div className="inline-flex items-center overflow-hidden rounded-full border border-emerald-500/35 bg-emerald-500/15">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <Wifi size={11} />
                    {agentHealth.defaultShell}
                  </span>
                  {(() => {
                    const isCloudOnlineNow = hubConnected
                      ? onlineAgents.some((a) => a.profileId === activeProfile.id)
                      : Boolean(agentHealth.cloudConnected)
                    if (isCloudOnlineNow) {
                      return (
                        <span
                          className="inline-flex items-center gap-1 border-l border-emerald-500/30 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-200"
                          title="PC đang Online trên Cloud — điện thoại cùng account thao tác được ngay"
                        >
                          Cloud ✓
                        </span>
                      )
                    }
                    if (hasAgentUpdate) {
                      return (
                        <button
                          type="button"
                          disabled={updatingAgent}
                          onClick={() => void handleSelfUpdateAgent()}
                          className="inline-flex items-center gap-0.5 border-l border-amber-500/40 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 transition hover:bg-amber-500/30 disabled:opacity-60 dark:text-amber-200"
                          title={`Có bản mới v${latestAgentVersion} (đang dùng v${agentHealth.version}) — bấm để cập nhật`}
                        >
                          {updatingAgent ? (
                            <Loader2 size={10} className="animate-spin" />
                          ) : (
                            <ArrowUpCircle size={10} />
                          )}
                          <span>Cập nhật v{latestAgentVersion}</span>
                        </button>
                      )
                    }
                    return (
                      <button
                        type="button"
                        onClick={() => navigate('/settings?tab=agent')}
                        className="inline-flex items-center gap-0.5 border-l border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200"
                        title={agentHealth.cloudError || 'Chưa kết nối Cloud Relay'}
                      >
                        {agentHealth.cloudError ? 'Cloud lỗi' : 'Cloud...'}
                      </button>
                    )
                  })()}
                  <button
                    type="button"
                    onClick={handleDisconnectAgent}
                    className="inline-flex items-center gap-0.5 border-l border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-red-500 hover:text-white dark:text-emerald-300"
                    title="Tắt kết nối Terminal Build"
                    aria-label="Tắt kết nối Terminal Build"
                  >
                    <Power size={10} />
                    <span className="hidden sm:inline">Tắt</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={openingAgent || checkingAgent}
                  onClick={() => void handleOpenLocalAgent()}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition disabled:opacity-50',
                    agentEnabled
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300'
                      : 'border-line bg-rail text-ink-muted hover:border-emerald-500/40 hover:bg-emerald-500/15 hover:text-emerald-700 dark:hover:text-emerald-300',
                  )}
                  title={agentEnabled ? 'Mở & tự kết nối Local Terminal Agent' : 'Terminal Build đang tắt — bấm để bật lại kết nối'}
                >
                  {openingAgent || checkingAgent ? (
                    <Loader2 size={10} className="animate-spin" />
                  ) : (
                    <WifiOff size={10} />
                  )}
                  <span>{agentEnabled ? 'Mở Terminal' : 'Bật Terminal'}</span>
                </button>
              )}
              {(runningCount > 0 || queuedCount > 0) && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
                  {runningCount > 0 && <Loader2 size={10} className="animate-spin" />}
                  {runningCount}/{activeProfile.maxConcurrentRuns} chạy
                  {queuedCount > 0 && (
                    <span className="text-sky-600 dark:text-sky-300">· {queuedCount} chờ</span>
                  )}
                </span>
              )}

              <div className="hidden h-4 w-px bg-line sm:block dark:bg-gray-700" />

              <div className="inline-flex max-w-full flex-nowrap overflow-x-auto rounded-lg border border-line bg-ground p-0.5 [scrollbar-width:none] sm:flex-wrap">
                {(
                  [
                    { id: 'deploy', label: `Build (${homeProjects.length})`, icon: Layers },
                    { id: 'editor' as const, label: 'Cấu hình', icon: FileEdit },
                    { id: 'env', label: `Env (${schema.variables.length + cloudSharedEnv.length})`, icon: Variable },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSubTab(id)}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px] font-medium transition sm:py-1',
                      subTab === id
                        ? 'border border-line bg-panel text-ink shadow-sm'
                        : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                    )}
                  >
                    <Icon size={12} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Right: Template picker + quick actions + Log & Sidebar toggles */}
            <div className="flex flex-wrap items-center gap-1.5">
              <CustomSelect
                size="sm"
                ariaLabel="Chọn Cấu hình Build"
                value={activeNoteId}
                options={templateSelectOptions}
                onChange={handleSelectTemplate}
                className="min-w-[160px] max-w-[240px]"
              />
              {Boolean(user && !isReadOnlyPublic) && (
                <button
                  type="button"
                  onClick={() => {
                    setNewTemplatePreset(!isStructured && note ? 'convert-current' : 'dual-docker')
                    setCreatingTemplate((v) => !v)
                  }}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-ground text-ink-body transition hover:border-accent/50 hover:text-accent-text"
                  title="Tạo Cấu hình mới"
                >
                  <Plus size={14} />
                </button>
              )}
              {note && !isReadOnlyPublic && (
                <button
                  type="button"
                  onClick={() => setShareModalOpen(true)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition',
                    note.isShared || (note.sharedWith?.length ?? 0) > 0
                      ? 'border-status-ok/40 bg-status-ok/15 text-status-ok hover:bg-status-ok/20'
                      : 'border-line bg-rail text-ink-body hover:border-accent/50 hover:text-accent-text',
                  )}
                  title="Chia sẻ template"
                >
                  <Share2 size={12} />
                  {(note.sharedWith?.length ?? 0) > 0 && <span>{note.sharedWith!.length}</span>}
                </button>
              )}
              <button
                type="button"
                onClick={() => setImportLinkOpen((v) => !v)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-rail text-ink-muted hover:border-accent/50 hover:text-accent-text"
                title="Mở template từ link /share/..."
              >
                <Link2 size={13} />
              </button>
              <button
                type="button"
                onClick={() => void loadNote(activeNoteId, false, true)}
                disabled={loadingNote}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-rail text-ink-muted hover:border-accent/50 hover:text-accent-text"
                title="Làm mới template"
              >
                <RefreshCw size={13} className={cn(loadingNote && 'animate-spin')} />
              </button>
              {subTab === 'deploy' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setTerminalOpen((v) => !v)
                      setTerminalCollapsed(false)
                    }}
                    className={cn(
                      'inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition',
                      terminalOpen
                        ? 'border-accent/50 bg-accent/15 text-accent-text'
                        : 'border-line bg-rail text-ink-body hover:border-accent/50 hover:text-accent-text',
                    )}
                    title={terminalOpen ? 'Ẩn khung Log' : 'Mở khung Log'}
                  >
                    <TerminalIcon size={12} />
                    <span className="hidden xl:inline">Log</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {creatingTemplate && (
            <form
              onSubmit={(e) => void handleCreateTemplate(e)}
              className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent/5 p-2"
            >
              <input
                type="text"
                autoFocus
                value={newTemplateTitle}
                onChange={(e) => setNewTemplateTitle(e.target.value)}
                placeholder="Tên Build Template mới (vd: KSG Production, Mobile CI)..."
                className="min-w-[200px] flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 text-xs text-ink outline-none focus:border-accent"
              />
              <CustomSelect
                size="sm"
                ariaLabel="Chọn preset template"
                value={newTemplatePreset}
                onChange={(v) => setNewTemplatePreset(v as 'convert-current' | 'dual-docker' | 'blank')}
                options={[
                  ...(note ? [{ value: 'convert-current', label: 'Chuyển từ template/note đang mở (cấu trúc chuẩn)' }] : []),
                  { value: 'dual-docker', label: 'Mẫu Docker đa môi trường (SIT / UAT)' },
                  { value: 'blank', label: 'Template trống (tự cấu hình động)' },
                ]}
                className="min-w-[240px]"
              />
              <button
                type="submit"
                disabled={creatingTemplateBusy}
                className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {creatingTemplateBusy ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                <span>Tạo</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatingTemplate(false)}
                className="rounded-lg border border-line bg-ground px-2 py-1 text-xs text-ink-muted"
              >
                Huỷ
              </button>
            </form>
          )}

          {importLinkOpen && (
            <form
              onSubmit={handleLoadNoteByInput}
              className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-rail p-2"
            >
              <input
                type="text"
                autoFocus
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Dán Template ID hoặc link /share/..."
                className="min-w-[220px] flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-accent"
              />
              <button type="submit" className="rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white">
                Tải
              </button>
              <button type="button" onClick={() => setImportLinkOpen(false)} className="rounded p-1 text-ink-muted hover:text-ink">
                <X size={14} />
              </button>
            </form>
          )}
        </section>

        {/* Local Terminal Agent Update Alert */}
        {hasAgentUpdate && agentHealth && latestAgentVersion && dismissedAgentUpdateVersion !== latestAgentVersion && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-ink"
          >
            <div className="flex min-w-0 items-center gap-2">
              <ArrowUpCircle size={15} className="shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="leading-snug">
                Có bản cập nhật <strong>Local Terminal Agent v{latestAgentVersion}</strong> (máy bạn đang chạy{' '}
                <code className="rounded border border-line bg-ground px-1 font-mono text-[11px]">
                  v{agentHealth.version || '?'}
                </code>
                ). Bấm nút để cập nhật ngay.
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={updatingAgent}
                onClick={() => void handleSelfUpdateAgent()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55"
              >
                {updatingAgent ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <ArrowUpCircle size={12} />
                )}
                <span>{updatingAgent ? 'Đang cập nhật…' : `Cập nhật v${latestAgentVersion}`}</span>
              </button>
              <button
                type="button"
                onClick={() => setDismissedAgentUpdateVersion(latestAgentVersion)}
                aria-label="Ẩn thông báo cập nhật Agent"
                title="Ẩn tạm thời"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-panel text-ink-muted transition hover:text-ink"
              >
                <X size={13} />
              </button>
            </div>
          </div>
        )}

        {loadingNote && !note ? (
          <div className="flex items-center justify-center rounded-2xl border border-line bg-panel p-12 text-sm text-ink-muted">
            <Loader2 size={20} className="mr-2 animate-spin text-accent-text" />
            Đang tải Build Template...
          </div>
        ) : noteError && !note ? (
          <div className="rounded-2xl border border-status-err/30 bg-status-err/10 p-6 text-center text-sm text-status-err">
            {noteError}
          </div>
        ) : null}

        {/* SUB-TAB 1: BUILD & DEPLOY (Full-width compact strip + Vertical / Horizontal split) */}
        {subTab === 'deploy' && note && (
          <div className="flex flex-col gap-3">
            <BuildTopControlStrip
              profiles={storeState.profiles}
              activeProfile={effectiveProfile}
              onlineAgents={onlineAgents}
              selectedRemoteProfileId={selectedRemoteProfileId}
              localAgentConnected={Boolean(agentHealth)}
              isMobileMode={isMobileMode}
              workspaceRoot={effectiveProfile.workspaceRoot}
              pathStatuses={pathStatuses}
              checkingPaths={checkingPaths}
              aiDetectingPaths={aiDetectingPaths}
              autoDeployK8s={autoDeployK8s}
              k8sScanning={Object.values(k8sScanStatuses).some((s) => s.loading)}
              k8sDiffCount={k8sDiffCount}
              hasUnpinnedK8sEnv={hasUnpinnedK8sEnv}
              setupCount={visibleSetupItems.length}
              layoutMode={layoutMode}
              cardDensity={cardDensity}
              cardColumns={cardColumns}
              versionStrategy={storeState.versionStrategy}
              maxConcurrentRuns={activeProfile.maxConcurrentRuns}
              creatingProfile={creatingProfile}
              newProfileName={newProfileName}
              cloneCurrentProfile={cloneCurrentProfile}
              renamingProfileId={renamingProfileId}
              renameProfileDraft={renameProfileDraft}
              onSelectProfile={handleSelectProfile}
              onOpenPcPicker={() => setPcPickerOpen(true)}
              onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
              onCheckPaths={() => void handleCheckPaths()}
              onAiDetectPaths={() => void handleAiDetectPaths()}
              onToggleAutoDeployK8s={handleToggleAutoDeployK8s}
              onOpenK8sDrawer={() => setK8sDrawerOpen(true)}
              onOpenSetupDrawer={() => setSetupDrawerOpen(true)}
              onChangeLayoutMode={(mode) => {
                setLayoutMode(mode)
                persistUiPrefs(mode, cardDensity, cardColumns)
              }}
              onChangeCardDensity={(density) => {
                setCardDensity(density)
                persistUiPrefs(layoutMode, density, cardColumns)
              }}
              onChangeCardColumns={(cols) => {
                setCardColumns(cols)
                persistUiPrefs(layoutMode, cardDensity, cols)
              }}
              onOpenAgentSettings={() => navigate('/settings?tab=agent')}
              onChangeVersionStrategy={(strategy) => {
                updateStore((prev) => ({ ...prev, versionStrategy: strategy }))
                useUserPrefsStore.getState().patchPrefs('build', { versionStrategy: strategy })
              }}
              onChangeMaxConcurrentRuns={(maxConcurrentRuns) =>
                updateActiveProfile({ maxConcurrentRuns })
              }
              onToggleCreatingProfile={() => {
                setCreatingProfile((v) => !v)
                setNewProfileName('')
              }}
              onChangeNewProfileName={setNewProfileName}
              onChangeCloneCurrentProfile={setCloneCurrentProfile}
              onSubmitCreateProfile={(e) => {
                e.preventDefault()
                const clean = newProfileName.trim()
                if (!clean) {
                  toast.error('Nhập tên profile')
                  return
                }
                handleCreateProfile(clean, cloneCurrentProfile)
                setNewProfileName('')
                setCreatingProfile(false)
              }}
              onCancelCreateProfile={() => setCreatingProfile(false)}
              onStartRenameProfile={(p) => {
                setRenameProfileDraft(p.name)
                setRenamingProfileId(p.id)
              }}
              onChangeRenameProfileDraft={setRenameProfileDraft}
              onSubmitRenameProfile={(e) => {
                e.preventDefault()
                const next = renameProfileDraft.trim()
                setRenamingProfileId(null)
                if (next) handleRenameProfile(activeProfile.id, next)
              }}
              onCancelRenameProfile={() => setRenamingProfileId(null)}
              onDeleteProfile={(p) => void handleDeleteProfile(p)}
            />

            {/* Main Split Region: Vertical (stacked) or Horizontal (always-visible right terminal on lg+) */}
            <div
              className={cn(
                'gap-3',
                showRightTerminal
                  ? 'grid grid-cols-1 lg:grid-cols-12 lg:items-start'
                  : 'flex flex-col',
              )}
            >
              {/* Service Cards Pane */}
              <div
                className={cn(
                  'min-w-0 space-y-2.5',
                  showRightTerminal
                    ? 'lg:col-span-7 lg:max-h-[calc(100vh-13.5rem)] lg:overflow-y-auto lg:pr-1'
                    : '',
                )}
              >
                {/* Filter & Search Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setKindFilter('all')}
                      className={cn(
                        'rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
                        kindFilter === 'all'
                          ? 'border-accent/40 bg-panel text-ink shadow-sm'
                          : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-ink',
                      )}
                    >
                      Tất cả ({homeProjects.length})
                    </button>
                    {homeTabs.map((tab) => {
                      const count = homeProjects.filter(
                        (p) => resolveProjectTabId(p, schemaTabs) === tab.id,
                      ).length
                      const active = kindFilter === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setKindFilter(tab.id)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
                            active
                              ? 'border-accent/40 bg-panel text-ink shadow-sm'
                              : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-ink',
                          )}
                          title={`Loại config: ${tab.configType}`}
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              ENV_COLOR_STYLES[tab.color].dot,
                            )}
                          />
                          <span>{tab.label}</span>
                          <span className="text-[10px] text-ink-muted">
                            {count}
                          </span>
                        </button>
                      )
                    })}

                    {moduleGroups.length > 1 && (
                      <>
                        <div className="mx-0.5 h-3.5 w-px bg-line dark:bg-gray-700" />
                        {['ALL', ...moduleGroups].map((group) => (
                          <button
                            key={group}
                            type="button"
                            onClick={() => setGroupFilter(group)}
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[11px] font-semibold transition',
                              groupFilter === group
                                ? 'bg-accent/15 text-accent-text'
                                : 'bg-rail text-ink-muted hover:text-ink',
                            )}
                          >
                            {group === 'ALL' ? 'Mọi nhóm' : group}
                          </button>
                        ))}
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-medium text-ink-muted">
                    <div
                      className="hidden items-center rounded-lg border border-line bg-ground p-0.5 sm:inline-flex"
                      title="Số card trên 1 dòng"
                    >
                      {([1, 2, 3, 4, 5] as const).map((cols) => (
                        <button
                          key={cols}
                          type="button"
                          onClick={() => {
                            setCardColumns(cols)
                            persistUiPrefs(layoutMode, cardDensity, cols)
                          }}
                          className={cn(
                            'inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold transition',
                            cardColumns === cols
                              ? 'border border-line bg-panel text-ink shadow-sm'
                              : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                          )}
                        >
                          {cols}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextMode: BuildLayoutMode = layoutMode === 'horizontal' ? 'vertical' : 'horizontal'
                        setLayoutMode(nextMode)
                        persistUiPrefs(nextMode, cardDensity, cardColumns)
                      }}
                      title="Luôn hiện Terminal bên phải"
                      aria-label="Luôn hiện Terminal bên phải"
                      className={cn(
                        'hidden h-6 items-center gap-1 rounded-lg border px-1.5 text-[10px] font-medium transition lg:inline-flex',
                        layoutMode === 'horizontal'
                          ? 'border-accent/45 bg-accent/15 text-accent-text'
                          : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-ink',
                      )}
                    >
                      <Columns2 size={12} />
                    </button>
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm nhanh service..."
                      className="h-6 w-36 rounded-lg border border-line bg-ground px-2 text-[11px] text-ink outline-none focus:border-accent"
                    />
                    <span className="truncate">
                      {filteredProjects.length}/{homeProjects.length}
                    </span>
                    {hiddenHomeCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setSubTab('editor')}
                        className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                      >
                        Ẩn {hiddenHomeCount}
                      </button>
                    )}
                  </div>
                </div>

                {filteredProjects.length === 0 ? (
                  <div className="rounded-xl border border-line bg-panel p-8 text-center text-sm text-ink-muted">
                    Chưa có dự án nào khớp bộ lọc. Vào tab <strong>Cấu hình</strong> để thêm dự án.
                  </div>
                ) : (
                  <section
                    className={cn(
                      'grid gap-2.5',
                      (showRightTerminal ? CARD_GRID_COLS_SPLIT_CLASS : CARD_GRID_COLS_CLASS)[cardColumns],
                    )}
                  >
                    {filteredProjects.map((project) => {
                      const effectiveRelPath = effectiveProfile.pathOverrides[project.id] || project.relativePath
                      const resolvedCwd = resolveTargetCwd(
                        effectiveProfile.workspaceRoot,
                        project.relativePath,
                        effectiveProfile.pathOverrides[project.id],
                        effectiveProfile.envVars,
                      )
                      const projectTabId = resolveProjectTabId(project, schemaTabs)
                      const projectTab = tabMap.get(projectTabId)
                      const projectConfigType = resolveProjectConfigType(project, schemaTabs)
                      return (
                        <BuildTargetCard
                          key={project.id}
                          schema={schema}
                          project={project}
                          effectiveRelPath={effectiveRelPath}
                          resolvedCwd={resolvedCwd}
                          overrideValue={effectiveProfile.pathOverrides[project.id] || ''}
                          pathCheck={effectiveRelPath ? pathStatuses[effectiveRelPath] : undefined}
                          isRunning={runningTitles.some((t) => t.startsWith(project.name))}
                          isQueued={queuedTitles.some((t) => t.startsWith(project.name))}
                          isCheckingK8s={preBuildCheckingProjectIds.has(project.id)}
                          agentConnected={isTargetConnected || isMobileMode || onlineAgents.length > 0}
                          density={cardDensity}
                          compactColumns={cardColumns >= 4 || (showRightTerminal && cardColumns >= 3)}
                          autoDeployK8s={autoDeployK8s}
                          liveBuilders={liveBuildersByProject[project.id]}
                          plannedVarsMap={plannedVarsMap}
                          resolvedBuildVars={resolvedBuildVars}
                          configType={projectConfigType}
                          tabLabel={projectTab?.label}
                          k8sDriftByEnv={k8sDriftByProject[project.id]}
                          deployingK8sKeys={deployingK8sKeys}
                          onDeployK8sImage={(drift) => void handleDeployK8sImage(drift)}
                          onViewPodLogs={handleViewPodLogs}
                          onRevertPendingBuild={(p, envId, varKey) =>
                            void handleRevertPendingBuild(p, envId, varKey)
                          }
                          onChangeVarOverride={(key, val) =>
                            setVarOverrides((prev) => ({ ...prev, [key]: val }))
                          }
                          onSavePathOverride={handleSavePathOverride}
                          onRunEnv={(p, envId) => void handleRunProjectEnv(p, envId)}
                          onRunCombo={(p, combo) => void handleRunProjectCombo(p, combo)}
                          onCopyText={(text, label) => void handleCopyText(text, label)}
                          onEditProject={canEditNote ? () => setSubTab('editor') : undefined}
                          onDeleteProject={
                            canEditNote && isStructured
                              ? (p) => void handleDeleteProject(p)
                              : undefined
                          }
                        />
                      )
                    })}
                  </section>
                )}
              </div>

              {/* Terminal Pane (Desktop inline/docked right; Mobile Radix bottom Sheet) */}
              {(showRightTerminal || terminalOpen || runs.length > 0) && (() => {
                const terminalNode = (
                  <AnsiTerminalPanel
                    runs={runs}
                    activeRunId={activeRunId}
                    onSelectRun={(id) => {
                      setActiveRunId(id)
                      setTerminalCollapsed(false)
                    }}
                    onCloseRun={(id) => {
                      queuedJobsRef.current = queuedJobsRef.current.filter((j) => j.sessionId !== id)
                      runRetryMetaRef.current.delete(id)
                      setRuns((prev) => prev.filter((r) => r.id !== id))
                      if (activeRunId === id) setActiveRunId(null)
                    }}
                    onStopRun={(run) => void handleStopRun(run)}
                    onRetryRunStep={(run, idx, mode) => void handleRetryRunStep(run, idx, mode)}
                    onClearRun={(id) =>
                      setRuns((prev) => prev.map((r) => (r.id === id ? { ...r, lines: [] } : r)))
                    }
                    cwdOptions={cwdOptions}
                    defaultCwd={effectiveProfile.workspaceRoot.trim()}
                    agentConnected={isTargetConnected}
                    agentEnabled={agentEnabled}
                    onConnectAgent={() =>
                      isMobileMode ? setPcPickerOpen(true) : void handleOpenLocalAgent()
                    }
                    onDisconnectAgent={handleDisconnectAgent}
                    onRunQuickCommand={(cmd, cwd) => void handleRunQuickCommand(cmd, cwd)}
                    collapsed={terminalCollapsed}
                    onToggleCollapsed={() => setTerminalCollapsed((v) => !v)}
                    maxConcurrentRuns={activeProfile.maxConcurrentRuns}
                    fillHeight={showRightTerminal && !terminalCollapsed}
                    className={
                      showRightTerminal
                        ? terminalCollapsed
                          ? undefined
                          : 'h-[calc(100vh-13.5rem)]'
                        : 'max-h-[80dvh] lg:max-h-none'
                    }
                  />
                )
                if (isLg) {
                  return (
                    <div
                      className={cn(
                        showRightTerminal
                          ? 'min-w-0 lg:col-span-5 lg:sticky lg:top-2'
                          : 'min-w-0',
                      )}
                    >
                      {terminalNode}
                    </div>
                  )
                }
                return (
                  <Sheet
                    open={terminalOpen && !terminalCollapsed}
                    onOpenChange={(open) => {
                      if (!open) setTerminalCollapsed(true)
                    }}
                  >
                    <SheetContent
                      side="bottom"
                      hideCloseButton
                      className="max-h-[85dvh] border-none bg-transparent px-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] shadow-none"
                    >
                      <SheetTitle className="sr-only">Terminal output</SheetTitle>
                      {terminalNode}
                    </SheetContent>
                  </Sheet>
                )
              })()}
            </div>
          </div>
        )}

        {/* SUB-TAB 2: STRUCTURED CONFIGURATION MANAGER */}
        {subTab === 'editor' && note && (
          <Suspense
            fallback={
              <div className="flex items-center justify-center p-10 text-xs text-ink-muted">
                <Loader2 size={18} className="mr-2 animate-spin text-accent-text" /> Đang tải trình cấu hình...
              </div>
            }
          >
            <BuildStructuredEditor
              note={note}
              schema={schema}
              isStructured={isStructured}
              canEdit={canEditNote}
              isOwner={isOwner}
              editorEmail={user?.email ?? user?.displayName ?? null}
              allConfigs={allConfigsList}
              activeHomeConfigId={activeProfile.defaultTemplateId || activeNoteId}
              profiles={storeState.profiles}
              activeProfile={effectiveProfile}
              onSelectProfile={handleSelectProfile}
              onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
              onSavePathOverride={handleSavePathOverride}
              onSelectConfig={handleSelectTemplate}
              onPinConfigToHome={handlePinConfigToHome}
              onOpenCreateConfig={
                user && !isReadOnlyPublic
                  ? () => {
                      setNewTemplatePreset(!isStructured && note ? 'convert-current' : 'dual-docker')
                      setCreatingTemplate(true)
                    }
                  : undefined
              }
              onSaved={(saved) => setNote(saved)}
              onConvertToStructured={handleConvertToStructured}
              onDelete={
                (isAdmin || isOwner) && note.type === 'build'
                  ? () => void handleDeleteConfigById(note.id, note.title || 'Cấu hình')
                  : undefined
              }
              onDeleteConfig={
                user && !isReadOnlyPublic
                  ? (id, title) => void handleDeleteConfigById(id, title)
                  : undefined
              }
            />
          </Suspense>
        )}

        {/* SUB-TAB 3: ENV / BIẾN (Split: Shared Global Env vs Profile-Scoped Paths) */}
        {subTab === 'env' && note && (
          <BuildEnvTab
            schema={schema}
            envDrafts={envDrafts}
            savingEnv={savingEnv}
            canEdit={canEditNote}
            isAdmin={isAdmin}
            sharedEnv={cloudSharedEnv}
            legacyEnvVarsCount={legacyEnvVarsCount}
            onMigrateLegacyEnv={isAdmin ? () => void handleMigrateLegacyEnv() : undefined}
            onUpsertSharedEnv={isAdmin ? handleUpsertSharedEnv : undefined}
            onDeleteSharedEnv={isAdmin ? handleDeleteSharedEnv : undefined}
            profiles={storeState.profiles}
            activeProfile={effectiveProfile}
            configTitle={note.title}
            pathEnvEntries={profilePathEnvEntries}
            onChangeDraft={(key, value) => setEnvDrafts((prev) => ({ ...prev, [key]: value }))}
            onSaveUpdates={(updates) => void handleSaveEnvUpdates(updates)}
            onRenameKey={(oldKey, newKey) => void handleRenameEnvKey(oldKey, newKey)}
            onSelectProfile={handleSelectProfile}
            onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
            onSavePathOverride={handleSavePathOverride}
            onRemovePathOverride={(projectId) => handleSavePathOverride(projectId, '')}
            onUpdateProfileEnvVars={(envVars) => updateActiveConfigBinding({ envVars })}
            canAiDetectPaths={isTargetConnected}
            aiDetectingPaths={aiDetectingPaths}
            onAiDetectPaths={() => void handleAiDetectPaths()}
          />
        )}
      </div>

      {/* Slide-over / Bottom-sheet K8s Drawer */}
      <Sheet open={k8sDrawerOpen} onOpenChange={setK8sDrawerOpen}>
        <SheetContent
          side="right"
          responsiveBottom
          hideCloseButton
          className="bg-panel sm:w-[440px]"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
            <SheetTitle className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <ScanSearch size={16} className="text-accent-text" />
              K8s / YAML &amp; Cloud Kubeconfig
            </SheetTitle>
            <button
              type="button"
              onClick={() => setK8sDrawerOpen(false)}
              aria-label="Đóng"
              className="rounded-lg p-1 text-ink-muted hover:bg-rail hover:text-ink"
            >
              <X size={16} />
            </button>
          </div>
            <div className="flex-1 overflow-y-auto p-3">
              <K8sCheckPanel
                schema={schema}
                k8sConfigs={effectiveProfile.k8sConfigs ?? {}}
                scanStatuses={k8sScanStatuses}
                driftItems={k8sDriftItems}
                logs={k8sLogs}
                agentConnected={isTargetConnected}
                agentVersion={agentHealth?.version}
                canEdit={canEditNote}
                isAdmin={isAdmin}
                cloudK8sConfigs={cloudK8sByEnv}
                onUploadCloudK8s={handleUploadCloudK8s}
                onDeleteCloudK8s={handleDeleteCloudK8s}
                savingOverwrite={savingK8sOverwrite}
                deployingKeys={deployingK8sKeys}
                activeProfileName={effectiveProfile.name}
                modalOpen={k8sModalOpen}
                modalActiveTab={k8sModalTab}
                onOpenModal={(tab) => {
                  setK8sModalTab(tab)
                  setK8sModalOpen(true)
                }}
                onCloseModal={() => setK8sModalOpen(false)}
                onSelectModalTab={setK8sModalTab}
                onUpdateEnvConfig={handleUpdateK8sEnvConfig}
                onSaveEnvFiles={handleSaveK8sFiles}
                onClearEnvFile={handleClearK8sFile}
                onScanAll={() => void handleScanK8s()}
                onScanEnv={(envId) => void handleScanK8s(envId)}
                onOverwriteItems={handleOverwriteFromK8s}
                onDeployK8sImage={handleDeployK8sImage}
                onCopyKubectlCommand={handleCopyKubectlCommand}
                onViewPodLogs={(item) =>
                  handleViewPodLogs({
                    envId: item.envId,
                    namespace: item.namespace,
                    workload: item.workload,
                  })
                }
                onRestoreLog={handleRestoreK8sLog}
                onClearLogs={handleClearK8sLogs}
              />
            </div>
        </SheetContent>
      </Sheet>

      {/* Slide-over / Bottom-sheet Setup Drawer */}
      <BuildSetupDrawer
        open={setupDrawerOpen}
        onClose={() => setSetupDrawerOpen(false)}
        setupItems={visibleSetupItems}
        allProjects={schema.projects}
        feProjects={feProjects}
        selectedSetupProjectId={selectedSetupProjectId}
        onChangeSelectedSetupProjectId={setSelectedSetupProjectId}
        profile={effectiveProfile}
        resolvedBuildVars={resolvedBuildVars}
        onCopyText={(text, label) => void handleCopyText(text, label)}
        onRunSetup={(name, commands, cwd, allowHomeFallback) =>
          void handleRunSetup(name, commands, cwd, allowHomeFallback)
        }
      />

      {/* 3-Option Pre-Build Pending-Deploy Guard Modal */}
      <BuildPendingGuardModal
        pendingGuard={pendingGuard}
        drift={
          pendingGuard
            ? k8sDriftByProject[pendingGuard.project.id]?.[pendingGuard.envId]
            : undefined
        }
        onClose={() => setPendingGuard(null)}
        onDeployBuilt={(drift) => void handleDeployK8sImage(drift)}
        onBuildNext={(g) => void executeRunProjectEnvDirect(g.project, g.envId)}
        onRevertAndRebuild={async (g) => {
          if (!canEditNote) {
            toast.error('Bạn chỉ có quyền xem cấu hình này.')
            return
          }
          try {
            const envLabel = schema.environments.find((e) => e.id === g.envId)?.label || g.envId
            setK8sLogs(
              appendK8sVersionLog(
                buildPreOverwriteLogEntry({
                  action: 'build-cancel-revert',
                  profileId: effectiveProfile.id,
                  profileName: effectiveProfile.name,
                  noteId: activeNoteId,
                  sources: ['pending-guard-rebuild'],
                  changes: [
                    {
                      varKey: g.varKey,
                      projectName: g.project.name,
                      envId: g.envId,
                      envLabel,
                      previousValue: templateCurrentVars[g.varKey] ?? g.builtValue,
                      nextValue: g.previousValue!,
                      wasRevertRisk: false,
                    },
                  ],
                }),
              ),
            )
            await revertNoteEnvVarSafely(
              activeNoteId,
              g.varKey,
              g.previousValue!,
              user?.email ?? user?.displayName ?? null,
            )
            clearRecentBuild(activeNoteId, g.varKey)
            setRecentBuilds(loadRecentBuilds(activeNoteId))
            sendTemplateLiveMessage({
              type: 'template_version_updated',
              noteId: activeNoteId,
              reason: 'revert',
              varKey: g.varKey,
              previousValue: g.builtValue,
              nextValue: g.previousValue,
            })
            await loadNote(activeNoteId, true, true)
            await executeRunProjectEnvDirect(
              g.project,
              g.envId,
              { [g.varKey]: g.builtValue },
              { [g.varKey]: g.builtValue },
            )
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Lỗi hoàn tác & build lại')
          }
        }}
      />

      {/* Online PC Picker Modal (for Android & Remote Build) */}
      {aiPathModal && (
        <AiPathDetectModal
          open={aiPathModal.open}
          workspaceRoot={aiPathModal.workspaceRoot}
          usedAi={aiPathModal.usedAi}
          aiError={aiPathModal.aiError}
          projects={schema.projects.map((p) => ({
            id: p.id,
            name: p.name,
            kind: p.kind,
            group: p.group || '',
            currentPath: effectiveProfile.pathOverrides[p.id] || p.relativePath || '',
          }))}
          suggestions={aiPathModal.suggestions}
          scannedDirs={aiPathModal.scannedDirs}
          onApply={handleApplyAiDetectedPaths}
          onClose={() => setAiPathModal(null)}
        />
      )}
      {/* Mobile Sticky Floating Live Bar (shown when terminal sheet is minimized) */}
      <MobileLiveRunBar
        visible={subTab === 'deploy' && (!terminalOpen || terminalCollapsed)}
        runs={runs}
        activeRunId={activeRunId}
        runningCount={runningCount}
        queuedCount={queuedCount}
        onOpenRun={(runId) => {
          setActiveRunId(runId)
          setTerminalOpen(true)
          setTerminalCollapsed(false)
        }}
        onStopRun={(run) => void handleStopRun(run)}
      />

      <OnlinePcPickerModal
        open={pcPickerOpen}
        onlineAgents={onlineAgents}
        allProfiles={cloudProfiles}
        refreshing={refreshingAgents}
        onRefresh={() => void handleRefreshOnlineAgents()}
        selectedProfileId={selectedRemoteProfileId}
        localAgentAvailable={Boolean(agentHealth) && !isMobileMode}
        onSelectLocal={() => {
          lastPreferredRemoteProfileIdRef.current = null
          selectedRemoteProfileIdRef.current = null
          setSelectedRemoteProfileId(null)
          const pending = pendingBuildActionRef.current
          pendingBuildActionRef.current = null
          pending?.(null)
        }}
        onSelectRemote={(agent) => {
          selectRemotePc(agent)
          toast.success(`Đã chọn PC: ${agent.machineName}`)
          const pending = pendingBuildActionRef.current
          pendingBuildActionRef.current = null
          if (pending) {
            window.setTimeout(() => pending(agent.profileId), 50)
          }
        }}
        onClose={() => {
          pendingBuildActionRef.current = null
          setPcPickerOpen(false)
        }}
      />

      <ShareModal
        open={shareModalOpen && Boolean(note)}
        title="Chia sẻ Build Template"
        subtitle={
          isOwner
            ? 'Chọn đồng nghiệp được xem hoặc cùng chỉnh sửa template build này.'
            : 'Danh sách thành viên đang dùng chung template build này.'
        }
        onClose={() => setShareModalOpen(false)}
        footer={
          isOwner && note ? (
            <button
              type="button"
              onClick={() => void handleTogglePublicShare()}
              className={cn(
                'flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                note.isShared
                  ? 'bg-status-ok/15 text-status-ok hover:bg-status-ok/20'
                  : 'border border-line bg-ground text-ink-body hover:border-accent hover:text-accent-text',
              )}
            >
              <Link2 size={14} />
              {note.isShared ? 'Đang bật Link công khai (Tắt)' : 'Tạo Link xem công khai'}
            </button>
          ) : null
        }
      >
        <CollaboratorPicker
          sharedWith={note?.sharedWith ?? []}
          sharedPermissions={note?.sharedPermissions ?? {}}
          canEdit={isOwner}
          onChange={(next) => void handleUpdateShare(next)}
          emptyText="Chưa chia sẻ với ai. Chọn tài khoản đã duyệt để cấp quyền xem hoặc sửa."
        />
      </ShareModal>
    </div>
  )
}
