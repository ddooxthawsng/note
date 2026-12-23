import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  FileEdit,
  Layers,
  Link2,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Power,
  RefreshCw,
  ScanSearch,
  Share2,
  ShieldCheck,
  Terminal as TerminalIcon,
  Variable,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { apiRequest } from '@/shared/lib/apiClient'
import { onDataChanged } from '@/shared/lib/localCache'
import { useAuth } from '@/shared/hooks/useAuth'
import { cn } from '@/shared/utils/cn'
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
  checkWorkspacePaths,
  collectK8sImages,
  collectK8sImagesFromWebApi,
  connectOrAutoPairAgent,
  createProfile,
  deleteProfile,
  execLocalCommand,
  exportProfilesJson,
  getActiveProfile,
  getEffectiveProfileForConfig,
  importProfilesJson,
  loadAgentEnabled,
  loadBuildToolStore,
  renameProfile,
  resolveTargetCwd,
  saveAgentEnabled,
  saveBuildToolStore,
  startBuildRun,
  stopBuildRun,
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
  MAX_TERMINAL_LINES,
  type TerminalRunSession,
} from './components/AnsiTerminalPanel'
import BuildDeploySidebar from './components/BuildDeploySidebar'
import BuildEnvTab from './components/BuildEnvTab'
import BuildStructuredEditor from './components/BuildStructuredEditor'
import BuildTargetCard, { type PlannedVarInfo } from './components/BuildTargetCard'
import K8sCheckPanel, { type K8sEnvScanStatus } from './components/K8sCheckPanel'
import LocalAgentTab from './components/LocalAgentTab'

type BuildSubTab = 'deploy' | 'editor' | 'env' | 'agent'

function appendLinesWithCap(
  existing: TerminalRunSession['lines'],
  next: TerminalRunSession['lines'],
): TerminalRunSession['lines'] {
  const combined = [...existing, ...next]
  if (combined.length <= MAX_TERMINAL_LINES) return combined
  return combined.slice(combined.length - MAX_TERMINAL_LINES)
}

interface QueuedRunJob {
  sessionId: string
  kind: 'steps' | 'exec'
  title: string
  cwd: string
  allowHomeFallback?: boolean
  steps?: BuildCommandStep[]
  command?: string
  waitedInQueue: boolean
  profileSnapshot: BuildMachineProfile
  onCompletedEnvs?: (envs: string[]) => Promise<string | null>
}

function appendSessionWithCap(
  existing: TerminalRunSession[],
  next: TerminalRunSession,
): TerminalRunSession[] {
  const maxFinished = 10
  const finished = existing.filter((r) => r.status !== 'running' && r.status !== 'queued')
  const dropCount = Math.max(0, finished.length - maxFinished + 1)
  const dropIds = new Set(finished.slice(0, dropCount).map((r) => r.id))
  return [...existing.filter((r) => !dropIds.has(r.id)), next]
}

export default function BuildToolPage() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [searchParams, setSearchParams] = useSearchParams()
  const storeNotes = useNoteStore((s) => s.notes)
  const buildTemplates = useMemo(
    () => storeNotes.filter((n) => !n.isDeleted && isBuildTemplateNote(n)),
    [storeNotes],
  )

  useEffect(() => {
    if (!user) return
    const state = useNoteStore.getState()
    if (!state.unsub) {
      state.subscribe(user.uid, user.email)
    }
  }, [user])

  const [storeState, setStoreState] = useState<BuildToolStoreState>(() => loadBuildToolStore())
  const activeProfile = useMemo(() => getActiveProfile(storeState), [storeState])
  const queryNoteId = extractNoteIdFromInput(searchParams.get('note') || '')
  const activeNoteId = queryNoteId || storeState.noteId || DEFAULT_BUILD_NOTE_ID
  const effectiveProfile = useMemo(
    () => getEffectiveProfileForConfig(activeProfile, activeNoteId),
    [activeProfile, activeNoteId],
  )

  const [subTab, setSubTab] = useState<BuildSubTab>('deploy')
  useEffect(() => {
    if (!isAdmin && subTab === 'editor') {
      setSubTab('deploy')
    }
  }, [isAdmin, subTab])
  const [note, setNote] = useState<Note | null>(null)
  const [loadingNote, setLoadingNote] = useState(true)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteInput, setNoteInput] = useState(activeNoteId)
  const [isReadOnlyPublic, setIsReadOnlyPublic] = useState(false)

  const [agentHealth, setAgentHealth] = useState<AgentHealthResponse | null>(null)
  const [agentEnabled, setAgentEnabled] = useState<boolean>(() => loadAgentEnabled())
  const [checkingAgent, setCheckingAgent] = useState(false)
  const [openingAgent, setOpeningAgent] = useState(false)
  const [agentError, setAgentError] = useState<string | null>(null)
  const agentEnabledRef = useRef(agentEnabled)
  agentEnabledRef.current = agentEnabled
  const connectSeqRef = useRef(0)

  const [pathStatuses, setPathStatuses] = useState<Record<string, { fullPath: string; exists: boolean }>>({})
  const [checkingPaths, setCheckingPaths] = useState(false)
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [groupFilter, setGroupFilter] = useState<string>('ALL')
  const [setupOpen, setSetupOpen] = useState(false)
  const [selectedSetupProjectId, setSelectedSetupProjectId] = useState('')
  const [varOverrides, setVarOverrides] = useState<Record<string, string>>({})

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
  const [savingEnv, setSavingEnv] = useState(false)

  const [runs, setRuns] = useState<TerminalRunSession[]>([])
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [terminalCollapsed, setTerminalCollapsed] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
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
    return () => {
      if (flushRafRef.current !== null) {
        window.cancelAnimationFrame(flushRafRef.current)
        flushRafRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    setRecentBuilds(loadRecentBuilds(activeNoteId))
  }, [activeNoteId])

  const updateStore = useCallback((updater: (prev: BuildToolStoreState) => BuildToolStoreState) => {
    setStoreState((prev) => {
      const next = updater(prev)
      saveBuildToolStore(next)
      return next
    })
  }, [])

  const updateActiveProfile = useCallback(
    (patch: Partial<Omit<BuildMachineProfile, 'id'>>) => {
      updateStore((prev) => updateProfile(prev, getActiveProfile(prev).id, patch))
    },
    [updateStore],
  )

  const updateActiveConfigBinding = useCallback(
    (patch: Partial<ProfileConfigBinding>) => {
      updateStore((prev) =>
        updateProfileConfigBinding(prev, getActiveProfile(prev).id, activeNoteId, patch),
      )
    },
    [activeNoteId, updateStore],
  )

  useEffect(() => {
    setNoteInput(activeNoteId)
  }, [activeNoteId])

  const loadNote = useCallback(async (targetId: string, silent = false) => {
    if (!targetId) return
    if (!silent) setLoadingNote(true)
    setNoteError(null)
    try {
      const privateNote = await getNote(targetId, { bypassCache: true })
      if (privateNote) {
        setNote(privateNote)
        setIsReadOnlyPublic(false)
        return
      }
      const shared = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(targetId)}`, {
        cache: 'no-store',
      })
      if (shared.note) {
        setNote(shared.note)
        setIsReadOnlyPublic(true)
        return
      }
      setNote(null)
      setNoteError('Không tìm thấy template hoặc bạn không có quyền truy cập.')
    } catch {
      try {
        const shared = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(targetId)}`, {
          cache: 'no-store',
        })
        if (shared.note) {
          setNote(shared.note)
          setIsReadOnlyPublic(true)
          return
        }
      } catch {
        // ignore fallback failure
      }
      setNoteError('Không thể tải Build Template.')
    } finally {
      if (!silent) setLoadingNote(false)
    }
  }, [])

  useEffect(() => {
    void loadNote(activeNoteId)
  }, [activeNoteId, loadNote])

  useEffect(() => {
    const unsub1 = onDataChanged(`note-remote:${activeNoteId}`, () => void loadNote(activeNoteId, true))
    const unsub2 = onDataChanged(`note:${activeNoteId}`, () => void loadNote(activeNoteId, true))
    return () => {
      unsub1()
      unsub2()
    }
  }, [activeNoteId, loadNote])

  const probeAgent = useCallback(
    async (silent = false, targetProfile?: BuildMachineProfile, allowWhenDisabled = false) => {
      if (!allowWhenDisabled && !agentEnabledRef.current) return null
      const seq = ++connectSeqRef.current
      const profile = targetProfile ?? activeProfile
      if (!silent) setCheckingAgent(true)
      setAgentError(null)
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
          setAgentError(msg)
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
    if (agentEnabledRef.current) {
      void probeAgent(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleDisconnectAgent = useCallback(() => {
    connectSeqRef.current += 1
    agentEnabledRef.current = false
    setAgentEnabled(false)
    saveAgentEnabled(false)
    setAgentHealth(null)
    setAgentError(null)
    setCheckingAgent(false)
    setOpeningAgent(false)

    const queuedIds = new Set(queuedJobsRef.current.map((j) => j.sessionId))
    queuedJobsRef.current = []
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
    setAgentError(null)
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
      setAgentError('Chưa phát hiện Local Agent. Hãy cài bộ cài 1-click (.bat / .sh) 1 lần duy nhất.')
      setSubTab('agent')
      toast.error('Chưa thấy Agent phản hồi — bấm "Cài 1-click Windows (.bat)" để cài 1 lần.')
    } finally {
      setOpeningAgent(false)
    }
  }, [activeProfile, openingAgent, probeAgent, updateStore])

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
  const filteredProjects = useMemo(
    () =>
      homeProjects.filter((p) => {
        if (kindFilter !== 'all' && resolveProjectTabId(p, schemaTabs) !== kindFilter) return false
        if (groupFilter !== 'ALL' && p.group !== groupFilter) return false
        return true
      }),
    [homeProjects, schemaTabs, kindFilter, groupFilter],
  )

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
  const effectiveTerminalEnvVars = useMemo(
    () => ({
      ...profilePathEnvMap,
      ...(effectiveProfile.envVars ?? {}),
    }),
    [effectiveProfile.envVars, profilePathEnvMap],
  )

  const resolvedBuildVars = useMemo(() => {
    const base = resolveTemplateVariablesMap(schema)
    const plannedOverrides: Record<string, string> = {}
    for (const [key, info] of Object.entries(plannedVarsMap)) {
      plannedOverrides[key] = info.buildValue
    }
    return {
      ...base,
      ...profilePathEnvMap,
      ...(effectiveProfile.envVars ?? {}),
      ...plannedOverrides,
    }
  }, [effectiveProfile.envVars, plannedVarsMap, profilePathEnvMap, schema])

  // Compare K8s tags against SAVED template vars (never bumped build vars!)
  const templateCurrentVars = useMemo(() => resolveTemplateVariablesMap(schema), [schema])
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
  const hasUnpinnedK8sEnv = useMemo(
    () =>
      schema.environments.some((e) => {
        const cfg = effectiveProfile.k8sConfigs?.[e.id]
        return !(cfg?.fileContent || '').trim() && !(cfg?.path || '').trim()
      }),
    [effectiveProfile.k8sConfigs, schema.environments],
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
    async (onlyEnvId?: string, opts?: { openModal?: boolean; silent?: boolean }) => {
      const openModal = opts?.openModal !== false
      const silent = Boolean(opts?.silent)
      const targetEnvs = onlyEnvId
        ? schema.environments.filter((e) => e.id === onlyEnvId)
        : schema.environments
      const configured = targetEnvs.filter((e) => {
        const cfg = effectiveProfile.k8sConfigs?.[e.id]
        if (!cfg) return false
        return Boolean((cfg.fileContent || '').trim() || (cfg.path || '').trim())
      })
      if (configured.length === 0) {
        if (!silent) {
          setSidebarOpen(true)
          toast('Hãy nhập file .kubeconfig / .yml cho môi trường trước khi quét.', {
            icon: '📌',
          })
        }
        return
      }

      if (openModal) {
        setSidebarOpen(true)
        setK8sModalTab(onlyEnvId ? onlyEnvId : 'all')
        setK8sModalOpen(true)
      }

      if (!silent) {
        setK8sScanStatuses((prev) => {
          const next = { ...prev }
          for (const env of configured) {
            next[env.id] = { ...(prev[env.id] ?? {}), loading: true, error: undefined }
          }
          return next
        })
      }

      let okEnvs = 0
      await Promise.all(
        configured.map(async (env) => {
          const cfg = effectiveProfile.k8sConfigs[env.id]
          const hasFile = Boolean((cfg.fileContent || '').trim())
          const isLocalManifestFile =
            hasFile &&
            cfg.sourceType !== 'kubeconfig' &&
            cfg.sourceType !== 'web-api' &&
            !isLikelyKubeconfigContent(cfg.fileContent || '')

          if (isLocalManifestFile) {
            try {
              const images = parseYamlImagesFromText(cfg.fileContent || '', cfg.fileName || 'saved.yml')
              okEnvs += 1
              setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
              setK8sScanStatuses((prev) => ({
                ...prev,
                [env.id]: {
                  loading: false,
                  detectedSourceType: 'web-file',
                  transport: 'saved-file',
                  resolvedPath: cfg.fileName || 'saved.yml',
                  imageCount: images.length,
                  scannedAt: Date.now(),
                },
              }))
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Không đọc được file YAML đã lưu'
              if (!silent) {
                setK8sScanStatuses((prev) => ({
                  ...prev,
                  [env.id]: { ...(prev[env.id] ?? {}), loading: false, error: msg },
                }))
              }
            }
            return
          }

          if (cfg.sourceType !== 'web-api' && !agentHealth) {
            if (!silent) {
              setK8sScanStatuses((prev) => ({
                ...prev,
                [env.id]: {
                  ...(prev[env.id] ?? {}),
                  loading: false,
                  error: 'Local Agent đang Offline. Hãy bấm "Mở Terminal" để quét kubeconfig nội bộ.',
                },
              }))
            }
            return
          }

          try {
            const res =
              cfg.sourceType === 'web-api'
                ? await collectK8sImagesFromWebApi(cfg)
                : await collectK8sImages(effectiveProfile, cfg)
            okEnvs += 1
            setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: res.images || [] }))
            setK8sScanStatuses((prev) => ({
              ...prev,
              [env.id]: {
                loading: false,
                detectedSourceType: res.detectedSourceType,
                transport: res.transport,
                resolvedPath: res.resolvedPath,
                imageCount: (res.images || []).length,
                contexts: res.contexts,
                scannedAt: Date.now(),
              },
            }))
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Lỗi quét K8s'
            if (!silent) {
              setK8sScanStatuses((prev) => ({
                ...prev,
                [env.id]: {
                  ...(prev[env.id] ?? {}),
                  loading: false,
                  error: msg,
                },
              }))
            }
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
    },
    [agentHealth, effectiveProfile, schema.environments],
  )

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
      const envCfg = effectiveProfile.k8sConfigs?.[item.envId]
      const hasKubeFile = Boolean(envCfg?.fileContent?.trim() && isLikelyKubeconfigContent(envCfg.fileContent))
      const canDeploy = Boolean(
        envCfg &&
          ((envCfg.sourceType === 'web-api' && envCfg.path?.trim()) ||
            envCfg.path?.trim() ||
            hasKubeFile),
      )
      if (!envCfg || !canDeploy) {
        toast.error(`Môi trường ${item.envLabel} chưa nhập kubeconfig hoặc URL K8s API để cập nhật trực tiếp.`)
        return
      }
      if (envCfg.sourceType !== 'web-api' && !agentHealth) {
        toast.error('Local Agent đang Offline. Hãy mở Local Agent hoặc copy lệnh kubectl.')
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
        const res = await updateK8sWorkloadImage(effectiveProfile, envCfg, {
          workload: item.workload,
          namespace: item.namespace || envCfg.namespace,
          container: item.container,
          image: item.targetImage,
        })
        const deployLog = buildPreOverwriteLogEntry({
          action: 'k8s-deploy',
          profileId: effectiveProfile.id,
          profileName: effectiveProfile.name,
          noteId: activeNoteId,
          sources: [envCfg.path || envCfg.fileName || ''],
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
        clearRecentBuild(activeNoteId, item.varKey)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        // Optimistically update in-memory K8s image tag so UI reflects success immediately
        setK8sImagesByEnv((prev) => ({
          ...prev,
          [item.envId]: applyOptimisticK8sImageUpdate(prev[item.envId] ?? [], {
            workload: item.workload!,
            namespace: item.namespace || envCfg.namespace,
            container: item.container,
            image: item.targetImage!,
          }),
        }))
        toast.success(`Đã cập nhật ${res.workload} → ${item.templateFullTag} (${res.transport})!`)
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
    [activeNoteId, agentHealth, effectiveProfile, handleScanK8s],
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
      setAgentError(null)
      void probeAgent(true, target)
      toast.success(`Đã chuyển sang profile: ${target.name}`)
    },
    [activeNoteId, probeAgent, setSearchParams, storeState.activeProfileId, storeState.profiles, updateStore],
  )

  const handleCreateProfile = useCallback(
    (name: string, cloneFromActive: boolean) => {
      updateStore((prev) =>
        createProfile(prev, {
          name,
          cloneFromId: cloneFromActive ? prev.activeProfileId : undefined,
          includeToken: false,
        }),
      )
      setPathStatuses({})
      setAgentError(null)
      toast.success(`Đã tạo profile "${name}"`)
    },
    [updateStore],
  )

  const handleRenameProfile = useCallback(
    (profileId: string, nextName: string) => {
      updateStore((prev) => renameProfile(prev, profileId, nextName))
      toast.success(`Đã đổi tên profile thành "${nextName}"`)
    },
    [updateStore],
  )

  const handleDeleteProfile = useCallback(
    async (profile: BuildMachineProfile) => {
      if (storeState.profiles.length <= 1) {
        toast.error('Cần giữ lại ít nhất 1 profile.')
        return
      }
      const ok = await confirmDialog(
        'Xoá profile máy?',
        `Xoá profile "${profile.name}"? Các đường dẫn lưu riêng trong profile này sẽ bị gỡ khỏi trình duyệt.`,
        'Xoá profile',
      )
      if (!ok) return
      const remaining = storeState.profiles.filter((p) => p.id !== profile.id)
      const deletingActive = storeState.activeProfileId === profile.id
      updateStore((prev) => deleteProfile(prev, profile.id))
      if (deletingActive && remaining[0]) {
        setPathStatuses({})
        setAgentError(null)
        void probeAgent(true, remaining[0])
      }
      toast.success(`Đã xoá profile "${profile.name}"`)
    },
    [probeAgent, storeState.activeProfileId, storeState.profiles, updateStore],
  )

  const handleExportProfiles = useCallback(() => {
    const json = exportProfilesJson(storeState, false)
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'tool-build-profiles.json'
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1500)
    toast.success('Đã xuất file profiles (đã lược bỏ Token)')
  }, [storeState])

  const handleImportProfilesFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text()
        const { state: nextState, importedCount } = importProfilesJson(storeState, text)
        updateStore(() => nextState)
        setPathStatuses({})
        setAgentError(null)
        toast.success(`Đã nhập ${importedCount} profile!`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'File JSON profile không hợp lệ')
      }
    },
    [storeState, updateStore],
  )

  const handleCheckPaths = useCallback(async () => {
    if (!agentHealth) {
      toast.error('Cần kết nối Local Agent trước.')
      return
    }
    if (!effectiveProfile.workspaceRoot.trim()) {
      toast.error('Nhập Workspace Root trước (vd: C:\\Work\\a1-factory).')
      return
    }
    setCheckingPaths(true)
    try {
      const pathsToCheck = schema.projects.map((p) => effectiveProfile.pathOverrides[p.id] || p.relativePath).filter(Boolean)
      const res = await checkWorkspacePaths(effectiveProfile, pathsToCheck)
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
  }, [agentHealth, effectiveProfile, schema.projects])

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
            return {
              ...run,
              steps: run.steps.map((s) => (s.id === evt.stepId ? { ...s, status: 'running' } : s)),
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
            return {
              ...run,
              status: evt.aborted ? 'aborted' : evt.ok ? 'success' : 'error',
              durationMs: evt.durationMs,
              lines: baseLines,
            }
          }
          return run
        }),
      )
    },
    [scheduleFlushOutput],
  )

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

      try {
        if (job.kind === 'steps') {
          await startBuildRun(
            job.profileSnapshot,
            { cwd: job.cwd, allowHomeFallback: job.allowHomeFallback, steps: job.steps || [] },
            (evt) => {
              if (evt.type === 'run_end') completedEnvs = evt.completedEnvs || []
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
            (evt) => handleApplyStreamEvent(job.sessionId, evt),
            controller.signal,
          )
        }
      } catch (err) {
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
      cwd: string
      allowHomeFallback?: boolean
      steps: BuildCommandStep[]
      onCompletedEnvs?: (envs: string[]) => Promise<string | null>
    }) => {
      if (!agentHealth) {
        void handleOpenLocalAgent()
        return
      }
      if (opts.steps.length === 0) {
        toast.error('Không có lệnh để chạy.')
        return
      }

      const sessionId = crypto.randomUUID()
      const willQueue = activeRunningIdsRef.current.size >= maxConcurrentRunsRef.current
      const session: TerminalRunSession = {
        id: sessionId,
        agentRunId: null,
        title: opts.title,
        cwd: opts.cwd,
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
        steps: opts.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
      }

      queuedJobsRef.current.push({
        sessionId,
        kind: 'steps',
        title: opts.title,
        cwd: opts.cwd,
        allowHomeFallback: opts.allowHomeFallback,
        steps: opts.steps,
        waitedInQueue: willQueue,
        profileSnapshot: { ...effectiveProfile, envVars: effectiveTerminalEnvVars },
        onCompletedEnvs: opts.onCompletedEnvs,
      })

      setRuns((prev) => appendSessionWithCap(prev, session))
      setTerminalOpen(true)
      setTerminalCollapsed(false)
      if (!willQueue) {
        setActiveRunId(sessionId)
      } else {
        const queuePos = queuedJobsRef.current.length
        toast(`Đã xếp hàng chờ (#${queuePos}): ${opts.title}`, { icon: '⏳' })
      }
      drainRunQueue()
    },
    [agentHealth, drainRunQueue, effectiveProfile, effectiveTerminalEnvVars, handleOpenLocalAgent],
  )

  const syncCompletedProjectEnvs = useCallback(
    async (project: TemplateProject, completedEnvIds: string[]): Promise<string | null> => {
      const updates: Record<string, string> = {}
      const builtRecords: RecentBuildRecord[] = []
      const parts: string[] = []
      const envMap = new Map(schema.environments.map((e) => [e.id, e]))
      const now = Date.now()
      for (const envId of completedEnvIds) {
        const envSpec = project.envs.find((pe) => pe.envId === envId)
        if (!envSpec?.versionVarKey) continue
        const info = plannedVarsMap[envSpec.versionVarKey]
        if (!info || !info.isNumeric) continue
        updates[info.key] = info.savedValue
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
      if (Object.keys(updates).length === 0) return null
      if (!canEditNote) {
        toast('Build thành công nhưng bạn chỉ có quyền xem nên không tự lưu.')
        return 'Chưa lưu (chỉ xem)'
      }
      try {
        const res = await updateNoteEnvVarsSafely(activeNoteId, updates, user?.email ?? user?.displayName ?? null)
        recordRecentBuilds(builtRecords)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          for (const k of Object.keys(updates)) delete next[k]
          return next
        })
        await loadNote(activeNoteId, true)
        const label = `Đã cập nhật: ${parts.join(', ')}${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}`
        toast.success(label)
        return label
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi lưu version'
        toast.error(`Build xong nhưng lưu lỗi: ${errMsg}`)
        return `Lưu lỗi: ${errMsg}`
      }
    },
    [activeNoteId, canEditNote, loadNote, plannedVarsMap, schema.environments, user?.displayName, user?.email],
  )

  const handleRunProjectEnv = useCallback(
    async (project: TemplateProject, envId: string) => {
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
      const steps = buildStepsForSchemaEnv(schema, project, envId, resolvedBuildVars)
      await launchRun({
        title: `${project.name} · ${envMeta?.label || envId}`,
        cwd: cwd || effectiveProfile.workspaceRoot.trim(),
        allowHomeFallback: !cwd && !effectiveProfile.workspaceRoot.trim(),
        steps,
        onCompletedEnvs: (envs) => syncCompletedProjectEnvs(project, envs),
      })
    },
    [effectiveProfile.envVars, effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, launchRun, resolvedBuildVars, schema, syncCompletedProjectEnvs],
  )

  const handleRunProjectCombo = useCallback(
    async (project: TemplateProject, combo: TemplateComboBuild) => {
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
      const steps = buildStepsForSchemaCombo(schema, project, combo, resolvedBuildVars)
      await launchRun({
        title: `${project.name} · ${combo.label}`,
        cwd: cwd || effectiveProfile.workspaceRoot.trim(),
        allowHomeFallback: !cwd && !effectiveProfile.workspaceRoot.trim(),
        steps,
        onCompletedEnvs: (envs) => syncCompletedProjectEnvs(project, envs),
      })
    },
    [effectiveProfile.envVars, effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, launchRun, resolvedBuildVars, schema, syncCompletedProjectEnvs],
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
    async (command: string, cwd: string) => {
      if (!agentHealth) {
        void handleOpenLocalAgent()
        return
      }
      const sessionId = crypto.randomUUID()
      const willQueue = activeRunningIdsRef.current.size >= maxConcurrentRunsRef.current
      const session: TerminalRunSession = {
        id: sessionId,
        agentRunId: null,
        title: command.slice(0, 24),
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
    [agentHealth, drainRunQueue, effectiveProfile, effectiveTerminalEnvVars, handleOpenLocalAgent],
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
    [activeProfile],
  )

  async function handleSaveEnvUpdates(updates: Record<string, string>) {
    if (!canEditNote) {
      toast.error('Bạn chỉ có quyền xem template này.')
      return
    }
    if (Object.keys(updates).length === 0) return
    setSavingEnv(true)
    try {
      const res = await updateNoteEnvVarsSafely(activeNoteId, updates, user?.email ?? user?.displayName ?? null)
      setEnvDrafts((prev) => {
        const next = { ...prev }
        for (const k of Object.keys(updates)) delete next[k]
        return next
      })
      await loadNote(activeNoteId, true)
      toast.success(`Đã cập nhật ${res.changedCount} biến${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật template')
    } finally {
      setSavingEnv(false)
    }
  }

  async function handleRenameEnvKey(oldKey: string, rawNewKey: string) {
    if (!isAdmin || !canEditNote || !note) return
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
          { expectedUpdatedAt: fresh.updatedAt ?? undefined },
        )
      } else {
        const renamed = renameNoteEnvVarKey(fresh.content || '', oldKey, nextKey)
        if (renamed.changedCount === 0) return
        await updateNote(
          activeNoteId,
          { content: renamed.html, lastEditedBy: user?.email ?? user?.displayName ?? null },
          { expectedUpdatedAt: fresh.updatedAt ?? undefined },
        )
      }
      await loadNote(activeNoteId, true)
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
      canDelete: isAdmin && t.type === 'build',
    }))
    if (note && !items.some((i) => i.id === note.id)) {
      items.unshift({
        id: note.id,
        title: note.title || `Cấu hình (${note.id.slice(0, 8)})`,
        isStructured,
        canDelete: isAdmin && note.type === 'build',
      })
    }
    return items
  }, [buildTemplates, isAdmin, isStructured, note])

  function handleSelectTemplate(nextId: string) {
    if (!nextId) return
    updateStore((prev) => ({
      ...prev,
      noteId: nextId,
    }))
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
    if (!isAdmin) {
      toast.error('Chỉ Admin mới có quyền xoá bộ cấu hình.')
      return
    }
    const target = buildTemplates.find((t) => t.id === configId) ?? (note?.id === configId ? note : null)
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

  const profileSelectOptions = storeState.profiles.map((p) => ({
    value: p.id,
    label: p.hostname ? `${p.name} (${p.hostname})` : p.name,
  }))

  return (
    <div className="w-full flex-1 overflow-y-auto px-2.5 py-2.5 sm:px-3.5 animate-fade-in-up">
      <div className="flex w-full flex-col gap-3">
        {/* Compact Single-row Top Toolbar */}
        <section className="rounded-xl border border-hairline/80 bg-canvas-card/85 px-3 py-2 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Icon + Title + Status + Sub-tabs */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <TerminalIcon size={16} />
              </div>
              <h1 className="font-sans text-base font-semibold text-ink dark:text-gray-100 whitespace-nowrap">
                Build Tool
              </h1>
              {agentHealth ? (
                <div className="inline-flex items-center overflow-hidden rounded-full border border-emerald-500/35 bg-emerald-500/15">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <Wifi size={11} />
                    {agentHealth.defaultShell}
                  </span>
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
                      : 'border-hairline bg-canvas-soft text-ink-muted hover:border-emerald-500/40 hover:bg-emerald-500/15 hover:text-emerald-700 dark:border-gray-700 dark:bg-dark dark:hover:text-emerald-300',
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
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                  {runningCount > 0 && <Loader2 size={10} className="animate-spin" />}
                  {runningCount}/{activeProfile.maxConcurrentRuns} chạy
                  {queuedCount > 0 && (
                    <span className="text-sky-600 dark:text-sky-300">· {queuedCount} chờ</span>
                  )}
                </span>
              )}

              <div className="hidden h-4 w-px bg-hairline/70 sm:block dark:bg-gray-700" />

              <div className="inline-flex flex-wrap rounded-lg border border-hairline bg-canvas/80 p-0.5 dark:border-gray-800 dark:bg-dark/80">
                {(
                  [
                    { id: 'deploy', label: `Build (${homeProjects.length})`, icon: Layers },
                    ...(isAdmin ? [{ id: 'editor' as const, label: 'Cấu hình', icon: FileEdit }] : []),
                    { id: 'env', label: `Env (${schema.variables.length + profilePathEnvEntries.length})`, icon: Variable },
                    { id: 'agent', label: 'Agent', icon: ShieldCheck },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSubTab(id)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                      subTab === id
                        ? 'bg-primary text-white shadow-sm'
                        : 'text-ink-body hover:text-ink dark:text-gray-300 dark:hover:text-white',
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
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setNewTemplatePreset(!isStructured && note ? 'convert-current' : 'dual-docker')
                    setCreatingTemplate((v) => !v)
                  }}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-white transition hover:bg-primary-hover"
                  title="Tạo Cấu hình mới (chỉ Admin)"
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
                      ? 'border-success/40 bg-success/15 text-success hover:bg-success/20'
                      : 'border-hairline bg-canvas-soft text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200',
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
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas-soft text-ink-muted hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark"
                title="Mở template từ link /share/..."
              >
                <Link2 size={13} />
              </button>
              <button
                type="button"
                onClick={() => void loadNote(activeNoteId)}
                disabled={loadingNote}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas-soft text-ink-muted hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark"
                title="Làm mới template"
              >
                <RefreshCw size={13} className={cn(loadingNote && 'animate-spin')} />
              </button>
              {subTab === 'deploy' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarOpen(true)
                      void handleScanK8s()
                    }}
                    className="relative inline-flex h-8 items-center gap-1 rounded-lg border border-hairline bg-canvas-soft px-2 text-[11px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                    title="Quét lại & đối chiếu version K8s / YAML"
                  >
                    <ScanSearch size={12} />
                    <span className="hidden lg:inline">Quét K8s</span>
                    {k8sDiffCount > 0 ? (
                      <span className="rounded-full bg-amber-500/25 px-1.5 py-0 text-[9px] font-bold text-amber-800 dark:text-amber-200">
                        {k8sDiffCount}
                      </span>
                    ) : hasUnpinnedK8sEnv ? (
                      <span
                        className="h-1.5 w-1.5 rounded-full bg-amber-500"
                        title="Chưa pin đường dẫn file .yml cho môi trường"
                      />
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTerminalOpen((v) => !v)
                      setTerminalCollapsed(false)
                    }}
                    className={cn(
                      'inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition',
                      terminalOpen
                        ? 'border-primary/50 bg-primary/15 text-primary'
                        : 'border-hairline bg-canvas-soft text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200',
                    )}
                    title={terminalOpen ? 'Ẩn khung Log' : 'Mở khung Log'}
                  >
                    <TerminalIcon size={12} />
                    <span className="hidden xl:inline">Log</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen((v) => !v)}
                    className={cn(
                      'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition',
                      sidebarOpen
                        ? 'border-primary/40 bg-primary/10 text-primary'
                        : 'border-hairline bg-canvas-soft text-ink-muted hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark',
                    )}
                    title={sidebarOpen ? 'Ẩn cột Profile & K8s bên trái' : 'Hiện cột Profile & K8s bên trái'}
                  >
                    {sidebarOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
                  </button>
                </>
              )}
            </div>
          </div>

          {creatingTemplate && (
            <form
              onSubmit={(e) => void handleCreateTemplate(e)}
              className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2 dark:bg-primary/10"
            >
              <input
                type="text"
                autoFocus
                value={newTemplateTitle}
                onChange={(e) => setNewTemplateTitle(e.target.value)}
                placeholder="Tên Build Template mới (vd: KSG Production, Mobile CI)..."
                className="min-w-[200px] flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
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
                className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {creatingTemplateBusy ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                <span>Tạo</span>
              </button>
              <button
                type="button"
                onClick={() => setCreatingTemplate(false)}
                className="rounded-lg border border-hairline bg-canvas px-2 py-1 text-xs text-ink-muted dark:border-gray-700 dark:bg-dark"
              >
                Huỷ
              </button>
            </form>
          )}

          {importLinkOpen && (
            <form
              onSubmit={handleLoadNoteByInput}
              className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-hairline bg-canvas-soft/60 p-2 dark:border-gray-800 dark:bg-dark/40"
            >
              <input
                type="text"
                autoFocus
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Dán Template ID hoặc link /share/..."
                className="min-w-[220px] flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              <button type="submit" className="rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-white">
                Tải
              </button>
              <button type="button" onClick={() => setImportLinkOpen(false)} className="rounded p-1 text-ink-muted hover:text-ink">
                <X size={14} />
              </button>
            </form>
          )}
        </section>

        {loadingNote && !note ? (
          <div className="flex items-center justify-center rounded-2xl border border-hairline bg-canvas-card/70 p-12 text-sm text-ink-muted dark:border-gray-800 dark:bg-dark-elevated/70">
            <Loader2 size={20} className="mr-2 animate-spin text-primary" />
            Đang tải Build Template...
          </div>
        ) : noteError && !note ? (
          <div className="rounded-2xl border border-error/30 bg-error/10 p-6 text-center text-sm text-error">
            {noteError}
          </div>
        ) : null}

        {/* SUB-TAB 1: BUILD & DEPLOY (Full-width 2/5 Left: Profile + K8s, 3/5 Right: Build Cards + Terminal) */}
        {subTab === 'deploy' && note && (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-5 lg:items-start">
            {/* Left Column (2/5): Profile + Always-Visible K8s */}
            {sidebarOpen && (
              <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
                <BuildDeploySidebar
                  note={note}
                  schema={schema}
                  isStructured={isStructured}
                  isReadOnlyPublic={isReadOnlyPublic}
                  canEditNote={canEditNote}
                  profiles={storeState.profiles}
                  activeProfile={effectiveProfile}
                  profileSelectOptions={profileSelectOptions}
                  creatingProfile={creatingProfile}
                  newProfileName={newProfileName}
                  cloneCurrentProfile={cloneCurrentProfile}
                  renamingProfileId={renamingProfileId}
                  renameProfileDraft={renameProfileDraft}
                  checkingPaths={checkingPaths}
                  agentConnected={Boolean(agentHealth)}
                  pathStatuses={pathStatuses}
                  versionStrategy={storeState.versionStrategy}
                  setupOpen={setupOpen}
                  selectedSetupProjectId={selectedSetupProjectId}
                  feProjects={feProjects}
                  resolvedBuildVars={resolvedBuildVars}
                  onSelectProfile={handleSelectProfile}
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
                  onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
                  onCheckPaths={() => void handleCheckPaths()}
                  onChangeVersionStrategy={(strategy) =>
                    updateStore((prev) => ({ ...prev, versionStrategy: strategy }))
                  }
                  onChangeMaxConcurrentRuns={(maxConcurrentRuns) =>
                    updateActiveProfile({ maxConcurrentRuns })
                  }
                  onToggleSetupOpen={() => setSetupOpen((v) => !v)}
                  onChangeSelectedSetupProjectId={setSelectedSetupProjectId}
                  onCopyText={(text, label) => void handleCopyText(text, label)}
                  onRunSetup={(name, commands, cwd, allowHomeFallback) =>
                    void handleRunSetup(name, commands, cwd, allowHomeFallback)
                  }
                  onOpenTemplateEditor={isAdmin ? () => setSubTab('editor') : undefined}
                />

                <K8sCheckPanel
                  schema={schema}
                  k8sConfigs={effectiveProfile.k8sConfigs ?? {}}
                  scanStatuses={k8sScanStatuses}
                  driftItems={k8sDriftItems}
                  logs={k8sLogs}
                  agentConnected={Boolean(agentHealth)}
                  agentVersion={agentHealth?.version}
                  canEdit={canEditNote}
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
                  onRestoreLog={handleRestoreK8sLog}
                  onClearLogs={handleClearK8sLogs}
                />
              </div>
            )}

            {/* Right Column (3/5): Slim Filter Strip + Build Cards + Terminal */}
            <div className={cn('min-w-0 space-y-3', sidebarOpen ? 'lg:col-span-3' : 'lg:col-span-5')}>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-card/80 px-3 py-1.5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setKindFilter('all')}
                    className={cn(
                      'rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition',
                      kindFilter === 'all'
                        ? 'border-primary bg-primary text-white'
                        : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-300',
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
                          'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold transition',
                          active
                            ? 'border-primary bg-primary text-white'
                            : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                        )}
                        title={`Loại config: ${tab.configType}`}
                      >
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            active ? 'bg-white' : ENV_COLOR_STYLES[tab.color].dot,
                          )}
                        />
                        <span>{tab.label}</span>
                        <span className={cn('text-[10px]', active ? 'opacity-90' : 'text-ink-muted')}>
                          {count}
                        </span>
                      </button>
                    )
                  })}

                  {moduleGroups.length > 1 && (
                    <>
                      <div className="mx-0.5 h-3.5 w-px bg-hairline/70 dark:bg-gray-700" />
                      {['ALL', ...moduleGroups].map((group) => (
                        <button
                          key={group}
                          type="button"
                          onClick={() => setGroupFilter(group)}
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[11px] font-semibold transition',
                            groupFilter === group
                              ? 'bg-primary/15 text-primary'
                              : 'bg-canvas-soft text-ink-muted hover:text-ink dark:bg-dark dark:hover:text-gray-200',
                          )}
                        >
                          {group === 'ALL' ? 'Mọi nhóm' : group}
                        </button>
                      ))}
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[10px] font-medium text-ink-muted">
                  <span className="truncate">
                    {filteredProjects.length}/{homeProjects.length} dự án · {activeProfile.name}
                  </span>
                  {hiddenHomeCount > 0 && isAdmin && (
                    <button
                      type="button"
                      onClick={() => setSubTab('editor')}
                      className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                    >
                      Đang ẩn {hiddenHomeCount} · Chọn hiển thị
                    </button>
                  )}
                </div>
              </div>

              {filteredProjects.length === 0 ? (
                <div className="rounded-xl border border-hairline bg-canvas-card/70 p-8 text-center text-sm text-ink-muted dark:border-gray-800 dark:bg-dark-elevated/70">
                  Chưa có dự án nào khớp bộ lọc. Vào tab <strong>Cấu hình</strong> để thêm dự án.
                </div>
              ) : (
                <section
                  className={cn(
                    'grid gap-2.5 sm:grid-cols-2',
                    sidebarOpen ? '2xl:grid-cols-3' : 'xl:grid-cols-3 2xl:grid-cols-4',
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
                        agentConnected={Boolean(agentHealth)}
                        plannedVarsMap={plannedVarsMap}
                        resolvedBuildVars={resolvedBuildVars}
                        configType={projectConfigType}
                        tabLabel={projectTab?.label}
                        k8sDriftByEnv={k8sDriftByProject[project.id]}
                        deployingK8sKeys={deployingK8sKeys}
                        onDeployK8sImage={(drift) => void handleDeployK8sImage(drift)}
                        onChangeVarOverride={(key, val) =>
                          setVarOverrides((prev) => ({ ...prev, [key]: val }))
                        }
                        onSavePathOverride={handleSavePathOverride}
                        onRunEnv={(p, envId) => void handleRunProjectEnv(p, envId)}
                        onRunCombo={(p, combo) => void handleRunProjectCombo(p, combo)}
                        onCopyText={(text, label) => void handleCopyText(text, label)}
                      />
                    )
                  })}
                </section>
              )}

              {(terminalOpen || runs.length > 0) && (
                <AnsiTerminalPanel
                  runs={runs}
                  activeRunId={activeRunId}
                  onSelectRun={(id) => {
                    setActiveRunId(id)
                    setTerminalCollapsed(false)
                  }}
                  onCloseRun={(id) => {
                    queuedJobsRef.current = queuedJobsRef.current.filter((j) => j.sessionId !== id)
                    setRuns((prev) => prev.filter((r) => r.id !== id))
                    if (activeRunId === id) setActiveRunId(null)
                  }}
                  onStopRun={(run) => void handleStopRun(run)}
                  onClearRun={(id) =>
                    setRuns((prev) => prev.map((r) => (r.id === id ? { ...r, lines: [] } : r)))
                  }
                  cwdOptions={cwdOptions}
                  defaultCwd={effectiveProfile.workspaceRoot.trim()}
                  agentConnected={Boolean(agentHealth)}
                  agentEnabled={agentEnabled}
                  onConnectAgent={() => void handleOpenLocalAgent()}
                  onDisconnectAgent={handleDisconnectAgent}
                  onRunQuickCommand={(cmd, cwd) => void handleRunQuickCommand(cmd, cwd)}
                  collapsed={terminalCollapsed}
                  onToggleCollapsed={() => setTerminalCollapsed((v) => !v)}
                  maxConcurrentRuns={activeProfile.maxConcurrentRuns}
                />
              )}
            </div>
          </div>
        )}

        {/* SUB-TAB 2: STRUCTURED CONFIGURATION MANAGER (Admin-only, no legacy HTML editor) */}
        {isAdmin && subTab === 'editor' && note && (
          <BuildStructuredEditor
            note={note}
            schema={schema}
            isStructured={isStructured}
            canEdit={isAdmin && canEditNote}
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
              isAdmin
                ? () => {
                    setNewTemplatePreset(!isStructured && note ? 'convert-current' : 'dual-docker')
                    setCreatingTemplate(true)
                  }
                : undefined
            }
            onSaved={(saved) => setNote(saved)}
            onConvertToStructured={handleConvertToStructured}
            onDelete={
              isAdmin && note.type === 'build'
                ? () => void handleDeleteConfigById(note.id, note.title || 'Cấu hình')
                : undefined
            }
            onDeleteConfig={
              isAdmin ? (id, title) => void handleDeleteConfigById(id, title) : undefined
            }
          />
        )}

        {/* SUB-TAB 3: ENV / BIẾN */}
        {subTab === 'env' && note && (
          <BuildEnvTab
            schema={schema}
            envDrafts={envDrafts}
            savingEnv={savingEnv}
            canEdit={canEditNote}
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
          />
        )}

        {/* SUB-TAB 4: LOCAL AGENT */}
        {subTab === 'agent' && (
          <LocalAgentTab
            profiles={storeState.profiles}
            activeProfile={effectiveProfile}
            agentHealth={agentHealth}
            agentEnabled={agentEnabled}
            checkingAgent={checkingAgent}
            openingAgent={openingAgent}
            agentError={agentError}
            buildTemplates={buildTemplates}
            activeNoteId={activeNoteId}
            activeNoteTitle={note?.title}
            onOpenLocalAgent={() => void handleOpenLocalAgent()}
            onDisconnectAgent={handleDisconnectAgent}
            onSelectProfile={handleSelectProfile}
            onCreateProfile={handleCreateProfile}
            onCloneProfile={(p) => {
              updateStore((prev) =>
                createProfile(prev, {
                  name: `${p.name} (bản sao)`,
                  cloneFromId: p.id,
                  includeToken: false,
                }),
              )
              toast.success(`Đã nhân bản "${p.name}"`)
            }}
            onRenameProfile={handleRenameProfile}
            onDeleteProfile={(p) => void handleDeleteProfile(p)}
            onExportProfiles={handleExportProfiles}
            onImportProfilesFile={(file) => void handleImportProfilesFile(file)}
            onUpdateActiveProfile={updateActiveProfile}
            onSelectTemplate={handleSelectTemplate}
            onProbeAgent={() => void probeAgent(false)}
          />
        )}
      </div>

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
                  ? 'bg-success/15 text-success hover:bg-success/20'
                  : 'border border-hairline bg-canvas text-ink-body hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-300',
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
