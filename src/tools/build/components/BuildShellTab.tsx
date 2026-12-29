import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Clock,
  Code2,
  Columns2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  MoreHorizontal,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Rows2,
  Save,
  Search,
  Server,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  User,
  Users,
  Variable,
  Wifi,
  WifiOff,
  WrapText,
  X,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'
import { isAgentVersionAtLeast, type K8sLogSourceRef, type K8sLogTransport } from '@/tools/logs/k8sLogClient'
import {
  createShellCommand,
  deleteShellCommand,
  patchShellCommand,
  recordShellCommandRun,
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type CloudShellCommand,
  type OnlinePcAgent,
  type ShellCommandMeta,
  type ShellCommandPodTarget,
} from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'
import {
  buildResolvedExternalHttpCommands,
  buildTokenCurlFromTemplate,
  compileCurlToPodHttpSpec,
  extractTokenByPath,
  injectAuthHeaderIntoSpec,
  rewriteSelfServicePodHttpSpec,
  type PodHttpRequestSpec,
} from '../podHttpValidator'
import { copyTextToClipboard } from '@/tools/pod-api/clipboardCopy'
import { executePodHttpRequest } from '../podHttpClient'
import {
  detectPresetEnv,
  findMatchingTokenEndpointCommand,
  formatShortTokenPresetLabel,
  isTokenEndpointCommand,
  suggestTokenPresetsForCommand,
} from '../podApiTokenLinks'
import ApiTokenPresetBar, { type TokenPresetDraft } from './ApiTokenPresetBar'
import JsonResponseViewer, { tryExtractJsonPayload } from './JsonResponseViewer'
import PodApiSourceTreeView from './PodApiSourceTreeView'
import PodApiTargetBar from './PodApiTargetBar'
import StructuredHttpParamsEditor, {
  type StructuredRequestTab,
} from './StructuredHttpParamsEditor'
import { buildPodApiSourceTree, type PodApiTreeMode } from '@/tools/pod-api/podApiSourceTree'
import { findEnvTwinCommand } from '@/tools/pod-api/podEnvVariables'
import {
  detectCommandKind,
  extractCurlMethod,
  extractCurlUrl,
  maskSecretsInText,
  normalizeMultilineForExec,
  parseCurlOutput,
  parseCurlToStructured,
  prepareCurlForMetadataCapture,
  resolveCommandVariables,
  type ParsedCurlOutput,
} from '../curlParser'

interface BuildShellTabProps {
  commands: CloudShellCommand[]
  mode?: 'all' | 'shell-only' | 'api-only'
  hideExecutionBar?: boolean
  onOpenPodApiTool?: () => void
  totalApiCommandsCount?: number
  currentUserId: string
  isAdmin: boolean
  sharedEnv: CloudSharedEnvItem[]
  templateVars: Record<string, string>
  profileEnvVars: Record<string, string>
  pathEnvMap: Record<string, string>
  cwdOptions: Array<{ label: string; value: string }>
  defaultCwd: string
  activeProfileName: string
  localAgentShell: string | null
  onlineAgents: OnlinePcAgent[]
  selectedRemoteProfileId: string | null
  localAgentConnected: boolean
  localAgentUrl?: string
  localAgentToken?: string
  localAgentVersion?: string
  activeTemplateId?: string
  activeTemplateTitle?: string
  allTemplateOptions?: Array<{ id: string; title: string }>
  cloudK8sConfigs?: CloudK8sConfigMeta[]
  localK8sConfigs?: Record<string, K8sEnvConfig>
  tokenPresets?: CloudApiTokenPreset[]
  onTokenPresetsChange?: (next: CloudApiTokenPreset[]) => void
  onUpgradeAgent?: () => void
  onOpenK8sSetup?: () => void
  isMobileMode: boolean
  initialDraftCommand?: string | null
  onConsumeInitialDraft?: () => void
  externalSelectCommandId?: string | null
  onConsumeExternalSelectCommand?: () => void
  onOpenAuthConfigTab?: (opts?: {
    presetId?: string
    createNew?: boolean
    preferredEnv?: string
  }) => void
  controlledEnvFilter?: 'ALL' | 'sit' | 'uat'
  onControlledEnvFilterChange?: (next: 'ALL' | 'sit' | 'uat') => void
  onOpenPcPicker: () => void
  onConnectLocalAgent: () => void
  onGoToEnvTab: () => void
  onCommandsChange: (next: CloudShellCommand[]) => void
  onRunCommand: (opts: {
    command: string
    cwd: string
    parseHttpMeta: boolean
    maskedValues: string[]
    signal?: AbortSignal
    onOutputChunk?: (chunk: string) => void
    onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
  }) => Promise<void>
}

interface VarMeta {
  key: string
  value: string
  source: 'shared' | 'template' | 'path' | 'profile'
  isSecret: boolean
}

interface QuickTemplate {
  label: string
  name: string
  groupTag: string
  kind: 'curl' | 'shell'
  command: string
}

const SECRET_KEY_RE = /TOKEN|SECRET|PASSWORD|PASS/i

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
  HEAD: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
}

const DEFAULT_GROUP_SUGGESTIONS = [
  'IAM',
  'FIS',
  'QLVB',
  'QLCB',
  'QLTS',
  'QLDTHD',
  'DMDC-KHV',
  'QLDMTC',
  'QLDTXDCB',
  'QLKSGTC',
  'QLNVKHSK',
  'PLATFORM',
  'HEALTH-FE',
  'API',
  'AUTH',
  'K8S',
  'DOCKER',
  'GIT',
  'DB',
  'HEALTH',
]

function detectCommandEnv(cmd: CloudShellCommand): 'sit' | 'uat' | null {
  const envId = cmd.meta?.podTarget?.envId?.trim().toLowerCase()
  if (envId === 'sit') return 'sit'
  if (envId === 'uat') return 'uat'
  const trimmedName = cmd.name.trim()
  if (/^\[SIT\]/i.test(trimmedName)) return 'sit'
  if (/^\[UAT\]/i.test(trimmedName)) return 'uat'
  return null
}

const QUICK_TEMPLATES: QuickTemplate[] = [
  {
    label: 'GET Kiểm tra IP/Echo',
    name: 'GET Echo',
    groupTag: 'API',
    kind: 'curl',
    command: 'curl https://httpbin.org/get',
  },
  {
    label: 'POST JSON mẫu',
    name: 'POST JSON mẫu',
    groupTag: 'API',
    kind: 'curl',
    command:
      'curl -X POST "https://httpbin.org/post" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"app":"tool-note"}\'',
  },
  {
    label: 'Git Status',
    name: 'Git Status',
    groupTag: 'GIT',
    kind: 'shell',
    command: 'git status -sb',
  },
  {
    label: 'Docker PS',
    name: 'Docker PS',
    groupTag: 'DOCKER',
    kind: 'shell',
    command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"',
  },
]

function parseHistoryExitCode(status: string): number | null {
  const s = (status || '').trim()
  const exitMatch = s.match(/^exit\s+(-?\d+)$/i)
  if (exitMatch) return Number.parseInt(exitMatch[1], 10)
  const httpMatch = s.match(/^(\d{3})$/)
  if (httpMatch) return 0
  return null
}

function BuildShellTabInner({
  commands,
  mode = 'all',
  hideExecutionBar = false,
  onOpenPodApiTool,
  totalApiCommandsCount,
  currentUserId,
  isAdmin,
  sharedEnv,
  templateVars,
  profileEnvVars,
  pathEnvMap,
  cwdOptions,
  defaultCwd,
  activeProfileName,
  localAgentShell,
  localAgentConnected,
  localAgentUrl = 'http://127.0.0.1:17420',
  localAgentToken = '',
  localAgentVersion,
  activeTemplateId = '',
  activeTemplateTitle = '',
  allTemplateOptions = [],
  cloudK8sConfigs = [],
  localK8sConfigs = {},
  tokenPresets = [],
  onTokenPresetsChange,
  onUpgradeAgent,
  onOpenK8sSetup,
  onlineAgents,
  selectedRemoteProfileId,
  isMobileMode,
  initialDraftCommand,
  onConsumeInitialDraft,
  externalSelectCommandId,
  onConsumeExternalSelectCommand,
  onOpenAuthConfigTab,
  controlledEnvFilter,
  onControlledEnvFilterChange,
  onOpenPcPicker,
  onConnectLocalAgent,
  onGoToEnvTab,
  onCommandsChange,
  onRunCommand,
}: BuildShellTabProps) {
  const commandsRef = useRef(commands)
  commandsRef.current = commands
  const didAutoSelectScopeRef = useRef(false)
  const didAutoSelectInitialCmdRef = useRef(false)
  const loadedCmdSnapshotRef = useRef<CloudShellCommand | null>(null)
  const prevControlledEnvRef = useRef<'ALL' | 'sit' | 'uat' | undefined>(controlledEnvFilter)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const structuredInsertRef = useRef<((token: string) => boolean) | null>(null)
  const pasteCurlFnRef = useRef<(() => Promise<void>) | null>(null)
  const resultPanelRef = useRef<HTMLDivElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const streamedRawRef = useRef('')

  const remotePodPrefs = useUserPrefsStore((s) => s.prefs.podApi)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

  const [scopeFilter, setScopeFilter] = useState<'personal' | 'shared'>(() =>
    remotePodPrefs?.scopeFilter === 'shared' ? 'shared' : 'personal',
  )
  const [envFilter, setEnvFilter] = useState<'ALL' | 'sit' | 'uat'>(() =>
    remotePodPrefs?.envFilter === 'ALL' || remotePodPrefs?.envFilter === 'uat'
      ? remotePodPrefs.envFilter
      : 'sit',
  )
  const [groupFilter, setGroupFilter] = useState<string>('ALL')
  const [tokenFilter, setTokenFilter] = useState<string>('ALL')
  const [treeMode, setTreeMode] = useState<PodApiTreeMode>(() => {
    try {
      return window.localStorage.getItem('tool-note:pod-api-tree-mode') === 'caller'
        ? 'caller'
        : 'source'
    } catch {
      return 'source'
    }
  })
  const [treeExpandCtrl, setTreeExpandCtrl] = useState<{ epoch: number; open: boolean }>({
    epoch: 0,
    open: false,
  })
  const [returnToCmdId, setReturnToCmdId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mobilePane, setMobilePane] = useState<'library' | 'editor'>('editor')
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number.parseInt(window.localStorage.getItem('tool-note:pod-api-sidebar-w') || '', 10)
      if (Number.isFinite(saved)) return Math.min(620, Math.max(320, saved))
    } catch {
      // ignore storage errors
    }
    return 380
  })

  // Editor state
  const [draftScope, setDraftScope] = useState<'personal' | 'shared'>('personal')
  const [draftName, setDraftName] = useState('')
  const [draftGroup, setDraftGroup] = useState(mode === 'shell-only' ? 'SHELL' : 'API')
  const [draftKind, setDraftKind] = useState<'curl' | 'shell'>(
    mode === 'shell-only' ? 'shell' : 'curl',
  )
  const [curlInputMode, setCurlInputMode] = useState<'raw' | 'form'>(() =>
    remotePodPrefs?.curlInputMode === 'raw'
      ? 'raw'
      : remotePodPrefs?.curlInputMode === 'form'
        ? 'form'
        : mode === 'api-only'
          ? 'form'
          : 'raw',
  )
  const [requestTab, setRequestTab] = useState<StructuredRequestTab>(() =>
    remotePodPrefs?.curlInputMode === 'raw' ? 'curl' : 'params',
  )
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false)
  const [metaPopoverOpen, setMetaPopoverOpen] = useState(false)
  const [authQuickPopoverOpen, setAuthQuickPopoverOpen] = useState(false)
  const [tracePopoverOpen, setTracePopoverOpen] = useState(false)
  const [cardCtxMenu, setCardCtxMenu] = useState<{
    cmd: CloudShellCommand
    x: number
    y: number
  } | null>(null)
  const [rawCtxMenu, setRawCtxMenu] = useState<{ x: number; y: number } | null>(null)
  const [draftCommand, setDraftCommand] = useState('')
  const [draftCwd, setDraftCwd] = useState(defaultCwd)
  const [showApiCwd, setShowApiCwd] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [varsExpanded, setVarsExpanded] = useState(() =>
    typeof remotePodPrefs?.varsExpanded === 'boolean'
      ? remotePodPrefs.varsExpanded
      : mode !== 'api-only',
  )
  const [showAllEnvVars, setShowAllEnvVars] = useState(false)
  const [splitLayout, setSplitLayout] = useState<'side' | 'stack'>(() => {
    try {
      return window.localStorage.getItem('tool-note:pod-api-layout') === 'stack' ? 'stack' : 'side'
    } catch {
      return 'side'
    }
  })
  const [wideResponse, setWideResponse] = useState(() => Boolean(remotePodPrefs?.wideResponse))

  useEffect(() => {
    if (!prefsHydratedUid || !remotePodPrefs) return
    if (remotePodPrefs.scopeFilter === 'personal' || remotePodPrefs.scopeFilter === 'shared') {
      setScopeFilter(remotePodPrefs.scopeFilter)
    }
    if (
      remotePodPrefs.envFilter === 'ALL' ||
      remotePodPrefs.envFilter === 'sit' ||
      remotePodPrefs.envFilter === 'uat'
    ) {
      setEnvFilter(remotePodPrefs.envFilter)
    }
    if (remotePodPrefs.curlInputMode === 'raw' || remotePodPrefs.curlInputMode === 'form') {
      setCurlInputMode(remotePodPrefs.curlInputMode)
    }
    if (typeof remotePodPrefs.varsExpanded === 'boolean') {
      setVarsExpanded(remotePodPrefs.varsExpanded)
    }
    if (typeof remotePodPrefs.wideResponse === 'boolean') {
      setWideResponse(remotePodPrefs.wideResponse)
    }
  }, [prefsHydratedUid, remotePodPrefs])
  const [varTab, setVarTab] = useState<'all' | 'shared' | 'template' | 'path'>('all')
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [testingToken, setTestingToken] = useState(false)
  const [copyingExternalFmt, setCopyingExternalFmt] = useState<'curl' | 'wget' | null>(null)
  const [copiedExternalFmt, setCopiedExternalFmt] = useState<'curl' | 'wget' | null>(null)
  const [previewHttpFmt, setPreviewHttpFmt] = useState<'curl' | 'wget'>('curl')
  const [revealPreviewValues, setRevealPreviewValues] = useState(false)
  const [streamedRaw, setStreamedRaw] = useState('')

  // Pod API execution & Auto Get Token state
  const [targetMode, setTargetMode] = useState<'pc' | 'pod'>(mode === 'api-only' ? 'pod' : 'pc')
  const [podTarget, setPodTarget] = useState<ShellCommandPodTarget>({
    configId: activeTemplateId,
    envId: '',
    namespace: '',
    selectionMode: 'workload',
    workload: '',
    podName: '',
    container: '',
  })
  const [resolvedPodName, setResolvedPodName] = useState<string | null>(null)
  const [selectedTokenPresetId, setSelectedTokenPresetId] = useState<string>('')
  const [tokenCacheVersion, setTokenCacheVersion] = useState(0)
  // RAM-only session token cache (never persisted to localStorage or IndexedDB)
  const tokenCacheRef = useRef<Map<string, { token: string; fetchedAt: number; matchedPath?: string | null }>>(
    new Map(),
  )
  const [stepTimeline, setStepTimeline] = useState<
    Array<{ step: number; label: string; status: string; durationMs: number; ok: boolean }>
  >([])
  const [lastStderr, setLastStderr] = useState('')
  const [lastPodLabel, setLastPodLabel] = useState<string | null>(null)

  // Result viewer
  const [responseTab, setResponseTab] = useState<'body' | 'headers' | 'raw' | 'stderr' | 'history'>('body')
  const [wrapOutput, setWrapOutput] = useState(true)
  const [lastRaw, setLastRaw] = useState('')
  const [lastParsed, setLastParsed] = useState<ParsedCurlOutput | null>(null)
  const [lastExitCode, setLastExitCode] = useState<number | null>(null)
  const [lastKind, setLastKind] = useState<'curl' | 'shell' | null>(null)
  const [lastDurationMs, setLastDurationMs] = useState<number | null>(null)
  const [lastMachineName, setLastMachineName] = useState<string | null>(null)
  const [selectedHistoryIdx, setSelectedHistoryIdx] = useState<number | null>(null)

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (initialDraftCommand) {
      const detected =
        mode === 'api-only' ? 'curl' : mode === 'shell-only' ? 'shell' : detectCommandKind(initialDraftCommand)
      setSelectedId(null)
      setDraftCommand(initialDraftCommand)
      setDraftKind(detected)
      setDraftGroup(detected === 'curl' ? 'API' : 'SHELL')
      setDraftName('')
      setDraftScope(scopeFilter)
      setCurlInputMode('raw')
      setMobilePane('editor')
      setSelectedHistoryIdx(null)
      onConsumeInitialDraft?.()
    }
  }, [initialDraftCommand, mode, onConsumeInitialDraft, scopeFilter])

  // Keep default cwd updated when profile changes on blank draft
  useEffect(() => {
    if (!selectedId && !draftCwd && defaultCwd) {
      setDraftCwd(defaultCwd)
    }
  }, [defaultCwd, draftCwd, selectedId])

  const visibleCommands = useMemo(() => {
    if (mode === 'api-only') return commands.filter((c) => c.kind === 'curl')
    if (mode === 'shell-only') return commands.filter((c) => c.kind === 'shell')
    return commands
  }, [commands, mode])

  const selectedCmd = useMemo(
    () => visibleCommands.find((c) => c.id === selectedId) ?? null,
    [visibleCommands, selectedId],
  )

  const canModifySelected = useMemo(() => {
    if (!selectedCmd) return true
    if (selectedCmd.scope === 'personal') return selectedCmd.userId === currentUserId
    return selectedCmd.userId === currentUserId || isAdmin
  }, [currentUserId, isAdmin, selectedCmd])

  const isDirty = useMemo(() => {
    const snap = loadedCmdSnapshotRef.current
    if (!selectedCmd || !snap) return Boolean(draftCommand.trim())
    const snapMeta = snap.meta ?? {}
    return (
      draftName !== snap.name ||
      draftGroup !== snap.groupTag ||
      draftScope !== snap.scope ||
      draftCommand !== snap.command ||
      (draftCwd || '') !== (snap.cwdOverride || defaultCwd || '') ||
      (draftKind === 'curl' && targetMode !== (snapMeta.targetMode === 'pod' ? 'pod' : 'pc')) ||
      (draftKind === 'curl' && (selectedTokenPresetId || '') !== (snapMeta.tokenPresetId || ''))
    )
  }, [
    defaultCwd,
    draftCommand,
    draftCwd,
    draftGroup,
    draftKind,
    draftName,
    draftScope,
    selectedCmd,
    selectedTokenPresetId,
    targetMode,
  ])

  const personalCount = useMemo(
    () => visibleCommands.filter((c) => c.scope === 'personal').length,
    [visibleCommands],
  )
  const sharedCount = useMemo(
    () => visibleCommands.filter((c) => c.scope === 'shared').length,
    [visibleCommands],
  )

  useEffect(() => {
    if (mode !== 'api-only' || didAutoSelectScopeRef.current) return
    if (visibleCommands.length === 0) return
    didAutoSelectScopeRef.current = true
    if (personalCount === 0 && sharedCount > 0) {
      setScopeFilter('shared')
    }
  }, [mode, personalCount, sharedCount, visibleCommands.length])

  const scopeCommands = useMemo(
    () => visibleCommands.filter((c) => c.scope === scopeFilter),
    [visibleCommands, scopeFilter],
  )

  const sitCount = useMemo(
    () => scopeCommands.filter((c) => detectCommandEnv(c) === 'sit').length,
    [scopeCommands],
  )
  const uatCount = useMemo(
    () => scopeCommands.filter((c) => detectCommandEnv(c) === 'uat').length,
    [scopeCommands],
  )
  const effectiveEnvFilter: 'ALL' | 'sit' | 'uat' =
    mode === 'api-only' && (sitCount > 0 || uatCount > 0) ? envFilter : 'ALL'

  const envFilteredCommands = useMemo(() => {
    if (effectiveEnvFilter === 'ALL') return scopeCommands
    return scopeCommands.filter((c) => detectCommandEnv(c) === effectiveEnvFilter)
  }, [effectiveEnvFilter, scopeCommands])

  const availableGroups = useMemo(() => {
    const set = new Set<string>()
    for (const c of envFilteredCommands) {
      if (c.groupTag.trim()) {
        set.add(c.groupTag.trim().toUpperCase())
      }
    }
    return Array.from(set).sort()
  }, [envFilteredCommands])

  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of envFilteredCommands) {
      const g = c.groupTag.trim().toUpperCase()
      if (g) counts.set(g, (counts.get(g) ?? 0) + 1)
    }
    return counts
  }, [envFilteredCommands])

  useEffect(() => {
    if (groupFilter !== 'ALL' && !availableGroups.includes(groupFilter)) {
      setGroupFilter('ALL')
    }
  }, [availableGroups, groupFilter])

  const groupSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_GROUP_SUGGESTIONS)
    for (const c of visibleCommands) {
      if (c.groupTag.trim()) set.add(c.groupTag.trim().toUpperCase())
    }
    return Array.from(set).sort()
  }, [visibleCommands])

  const visibleQuickTemplates = useMemo(() => {
    if (mode === 'api-only') return QUICK_TEMPLATES.filter((t) => t.kind === 'curl')
    if (mode === 'shell-only') return QUICK_TEMPLATES.filter((t) => t.kind === 'shell')
    return QUICK_TEMPLATES
  }, [mode])

  const tokenPresetMap = useMemo(
    () => new Map(tokenPresets.map((p) => [p.id, p])),
    [tokenPresets],
  )

  const linkedCommandsByPresetId = useMemo(() => {
    const map = new Map<string, CloudShellCommand[]>()
    for (const c of scopeCommands) {
      const pid = c.meta?.tokenPresetId
      if (!pid) continue
      const arr = map.get(pid)
      if (arr) arr.push(c)
      else map.set(pid, [c])
    }
    return map
  }, [scopeCommands])

  const tokenFilterOptions = useMemo(() => {
    const withTokenCount = scopeCommands.filter((c) => Boolean(c.meta?.tokenPresetId)).length
    const noTokenCount = scopeCommands.length - withTokenCount
    const presetItems = tokenPresets
      .filter((p) => {
        if (effectiveEnvFilter === 'ALL') return true
        return detectPresetEnv(p) === effectiveEnvFilter
      })
      .map((p) => ({
        preset: p,
        count: linkedCommandsByPresetId.get(p.id)?.length ?? 0,
      }))
      .sort((a, b) => b.count - a.count || a.preset.name.localeCompare(b.preset.name))
    return [
      { value: 'ALL', label: `Tất cả Token (${scopeCommands.length})` },
      { value: '__WITH_TOKEN__', label: `🔑 Có gắn Token (${withTokenCount})` },
      { value: '__NO_TOKEN__', label: `⚪ Không Token (${noTokenCount})` },
      ...presetItems.map(({ preset, count }) => ({
        value: preset.id,
        label: `🔑 ${formatShortTokenPresetLabel(preset)} (${count})`,
      })),
    ]
  }, [effectiveEnvFilter, linkedCommandsByPresetId, scopeCommands, tokenPresets])

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase()
    return envFilteredCommands.filter((c) => {
      if (groupFilter !== 'ALL' && c.groupTag.trim().toUpperCase() !== groupFilter) return false
      if (tokenFilter === '__WITH_TOKEN__' && !c.meta?.tokenPresetId) return false
      if (tokenFilter === '__NO_TOKEN__' && c.meta?.tokenPresetId) return false
      if (
        tokenFilter !== 'ALL' &&
        tokenFilter !== '__WITH_TOKEN__' &&
        tokenFilter !== '__NO_TOKEN__' &&
        c.meta?.tokenPresetId !== tokenFilter
      ) {
        return false
      }
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.groupTag.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q)
      )
    })
  }, [envFilteredCommands, groupFilter, search, tokenFilter])

  const treeNodes = useMemo(
    () =>
      mode === 'api-only'
        ? buildPodApiSourceTree(filteredList, treeMode, tokenPresetMap)
        : [],
    [filteredList, mode, tokenPresetMap, treeMode],
  )

  const returnToCommand = useMemo(
    () => (returnToCmdId ? visibleCommands.find((c) => c.id === returnToCmdId) ?? null : null),
    [returnToCmdId, visibleCommands],
  )

  const isCurrentTokenEndpoint = useMemo(
    () =>
      draftKind === 'curl' &&
      isTokenEndpointCommand({ id: selectedCmd?.id, name: draftName, command: draftCommand }),
    [draftCommand, draftKind, draftName, selectedCmd?.id],
  )

  const matchedTokenEndpointCommand = useMemo(
    () =>
      findMatchingTokenEndpointCommand({
        preset: selectedTokenPresetId ? tokenPresetMap.get(selectedTokenPresetId) ?? null : null,
        envId: targetMode === 'pod' ? podTarget.envId : effectiveEnvFilter !== 'ALL' ? effectiveEnvFilter : '',
        commands: visibleCommands,
      }),
    [effectiveEnvFilter, podTarget.envId, selectedTokenPresetId, targetMode, tokenPresetMap, visibleCommands],
  )

  const suggestedPresets = useMemo(
    () =>
      suggestTokenPresetsForCommand({
        command: draftCommand,
        groupTag: draftGroup,
        envId: targetMode === 'pod' ? podTarget.envId : effectiveEnvFilter !== 'ALL' ? effectiveEnvFilter : '',
        presets: tokenPresets,
      }),
    [draftCommand, draftGroup, effectiveEnvFilter, podTarget.envId, targetMode, tokenPresets],
  )

  // Auto-select first visible API command on initial load in standalone Pod API tool
  useEffect(() => {
    if (mode !== 'api-only' || didAutoSelectInitialCmdRef.current) return
    if (selectedId || draftCommand.trim()) {
      didAutoSelectInitialCmdRef.current = true
      return
    }
    if (filteredList.length > 0) {
      didAutoSelectInitialCmdRef.current = true
      loadCommandIntoEditor(filteredList[0], false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredList, mode, selectedId, draftCommand])

  // Merge all 4 variable sources with exact precedence:
  // sharedEnv (lowest) < profileEnvVars < pathEnvMap < templateVars (highest)
  const { varMetaList, mergedVars, secretKeySet, secretValues } = useMemo(() => {
    const map = new Map<string, VarMeta>()
    const secrets = new Set<string>()
    const rawSecretValues: string[] = []

    for (const item of sharedEnv) {
      if (item.isSecret && item.envValue.length >= 3) {
        rawSecretValues.push(item.envValue)
      }
      map.set(item.envKey, {
        key: item.envKey,
        value: item.envValue,
        source: 'shared',
        isSecret: item.isSecret,
      })
    }
    for (const [k, v] of Object.entries(profileEnvVars)) {
      const isSecret = SECRET_KEY_RE.test(k)
      if (isSecret && v.length >= 3) rawSecretValues.push(v)
      map.set(k, { key: k, value: v, source: 'profile', isSecret })
    }
    for (const [k, v] of Object.entries(pathEnvMap)) {
      map.set(k, { key: k, value: v, source: 'path', isSecret: false })
    }
    for (const [k, v] of Object.entries(templateVars)) {
      map.set(k, { key: k, value: v, source: 'template', isSecret: false })
    }

    const vars: Record<string, string> = {}
    const list: VarMeta[] = []
    for (const meta of map.values()) {
      vars[meta.key] = meta.value
      list.push(meta)
      if (meta.isSecret) secrets.add(meta.key)
    }

    return {
      varMetaList: list,
      mergedVars: vars,
      secretKeySet: secrets,
      secretValues: Array.from(new Set(rawSecretValues)),
    }
  }, [pathEnvMap, profileEnvVars, sharedEnv, templateVars])

  const activeEnvForVars =
    mode === 'api-only' && targetMode === 'pod'
      ? (podTarget.envId || '').trim().toLowerCase()
      : effectiveEnvFilter !== 'ALL'
        ? effectiveEnvFilter
        : ''

  const filteredVars = useMemo(() => {
    const bySource =
      varTab === 'all'
        ? varMetaList
        : varTab === 'shared'
          ? varMetaList.filter((v) => v.source === 'shared' || v.source === 'profile')
          : varTab === 'template'
            ? varMetaList.filter((v) => v.source === 'template')
            : varMetaList.filter((v) => v.source === 'path')
    if (mode !== 'api-only' || showAllEnvVars) return bySource
    if (activeEnvForVars === 'sit') {
      return bySource.filter((v) => !/_UAT$/i.test(v.key))
    }
    if (activeEnvForVars === 'uat') {
      return bySource.filter((v) => !/_SIT$/i.test(v.key))
    }
    return bySource
  }, [activeEnvForVars, mode, showAllEnvVars, varMetaList, varTab])

  const varCounts = useMemo(
    () => ({
      all: varMetaList.length,
      shared: varMetaList.filter((v) => v.source === 'shared' || v.source === 'profile').length,
      template: varMetaList.filter((v) => v.source === 'template').length,
      path: varMetaList.filter((v) => v.source === 'path').length,
    }),
    [varMetaList],
  )

  const resolvedPreview = useMemo(
    () => resolveCommandVariables(draftCommand, mergedVars, secretKeySet, secretValues),
    [draftCommand, mergedVars, secretKeySet, secretValues],
  )

  const curlSummary = useMemo(() => {
    if (draftKind !== 'curl' || !draftCommand.trim()) return null
    return {
      method: extractCurlMethod(draftCommand),
      url: extractCurlUrl(draftCommand),
    }
  }, [draftCommand, draftKind])

  const activeRemoteAgent = selectedRemoteProfileId
    ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId) ?? null
    : null
  const hasActiveTarget = Boolean(activeRemoteAgent || localAgentConnected)
  const k8sTransport: K8sLogTransport | null = useMemo(() => {
    if (activeRemoteAgent) {
      return {
        kind: 'cloud-relay',
        userId: currentUserId,
        profileId: activeRemoteAgent.profileId,
        machineName: activeRemoteAgent.machineName,
        agentVersion: activeRemoteAgent.agentVersion ?? undefined,
      }
    }
    if (localAgentConnected) {
      return {
        kind: 'local',
        agentUrl: localAgentUrl,
        token: localAgentToken,
        agentVersion: localAgentVersion,
      }
    }
    return null
  }, [activeRemoteAgent, currentUserId, localAgentConnected, localAgentToken, localAgentUrl, localAgentVersion])
  const effectiveAgentVersion = activeRemoteAgent?.agentVersion ?? localAgentVersion
  const needsPodAgentUpgrade = Boolean(
    hasActiveTarget && effectiveAgentVersion && !isAgentVersionAtLeast(effectiveAgentVersion, '2.4.0'),
  )
  const selectedTokenPreset = useMemo(
    () => tokenPresets.find((p) => p.id === selectedTokenPresetId) ?? null,
    [selectedTokenPresetId, tokenPresets],
  )
  const getTokenCacheKey = (preset: CloudApiTokenPreset) =>
    [
      preset.id,
      preset.updatedAt,
      preset.senderApp,
      preset.receiverApp,
      preset.config?.executeTarget === 'pc' ? 'pc' : targetMode,
      targetMode === 'pod' ? `${podTarget.configId || ''}:${podTarget.envId || ''}:${podTarget.namespace || ''}:${podTarget.workload || podTarget.podName || ''}` : 'pc',
    ].join('|')
  const cachedTokenInfo = useMemo(() => {
    void tokenCacheVersion
    if (!selectedTokenPreset) return null
    const hit = tokenCacheRef.current.get(getTokenCacheKey(selectedTokenPreset))
    if (!hit) return null
    const preview = hit.token.length > 12 ? `${hit.token.slice(0, 6)}…${hit.token.slice(-4)}` : '••••••'
    return { tokenPreview: preview, fetchedAt: hit.fetchedAt, matchedPath: hit.matchedPath }
  }, [podTarget.configId, podTarget.envId, podTarget.namespace, podTarget.podName, podTarget.workload, selectedTokenPreset, targetMode, tokenCacheVersion])

  const targetLabel = activeRemoteAgent
    ? `Remote: ${activeRemoteAgent.machineName}`
    : localAgentConnected
      ? `Máy này (${activeProfileName}${localAgentShell ? ` · ${localAgentShell}` : ''})`
      : 'Chưa kết nối PC'

  const activeCwdLabel = useMemo(() => {
    const match = cwdOptions.find((o) => o.value === draftCwd)
    return match ? match.label : draftCwd || '(home)'
  }, [cwdOptions, draftCwd])

  const activeResultKind = lastKind ?? draftKind
  const hasResultContent = Boolean(running ? streamedRaw : lastRaw)
  const headerCount = lastParsed ? Object.keys(lastParsed.headers).length : 0
  const isSideBySide = mode === 'api-only' && splitLayout === 'side'

  function toggleSplitLayout() {
    setSplitLayout((prev) => {
      const next = prev === 'side' ? 'stack' : 'side'
      try {
        window.localStorage.setItem('tool-note:pod-api-layout', next)
      } catch {
        // ignore storage errors
      }
      useUserPrefsStore.getState().patchPrefs('podApi', { splitLayout: next })
      return next
    })
  }

  function scrollResultIntoViewIfNeeded() {
    if (!isSideBySide || window.innerWidth < 1024) {
      requestAnimationFrame(() => {
        resultPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }
  }
  const extractedJson = useMemo(() => {
    if (running) return { ok: false as const }
    if (activeResultKind === 'curl' && lastParsed?.isJson) {
      return tryExtractJsonPayload(lastParsed.body)
    }
    return tryExtractJsonPayload(lastRaw)
  }, [activeResultKind, lastParsed, lastRaw, running])
  const isCurlNetworkError =
    activeResultKind === 'curl' &&
    lastExitCode !== null &&
    lastExitCode !== 0 &&
    lastExitCode !== 130 &&
    (!lastParsed || lastParsed.statusCode === 0)

  function switchEditorMode(nextKind: 'curl' | 'shell') {
    setDraftKind(nextKind)
    if (nextKind === 'curl') {
      if (varCounts.shared > 0) setVarTab('shared')
      else setVarTab('all')
    } else {
      setCurlInputMode('raw')
      if (varCounts.path > 0) setVarTab('path')
      else setVarTab('all')
    }
  }

  function clearResult() {
    streamedRawRef.current = ''
    setLastRaw('')
    setStreamedRaw('')
    setLastParsed(null)
    setLastExitCode(null)
    setLastKind(null)
    setLastDurationMs(null)
    setLastMachineName(null)
    setLastStderr('')
    setLastPodLabel(null)
    setStepTimeline([])
    setSelectedHistoryIdx(null)
  }

  function loadCommandIntoEditor(cmd: CloudShellCommand, switchMobile = true, preserveResult = false) {
    loadedCmdSnapshotRef.current = cmd
    setSelectedId(cmd.id)
    setDraftScope(cmd.scope)
    setDraftName(cmd.name)
    setDraftGroup(cmd.groupTag)
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    if (cmd.kind === 'shell') {
      setCurlInputMode('raw')
    } else if (mode === 'api-only') {
      const parsed = parseCurlToStructured(cmd.command)
      if (parsed.hasUnsupportedFlags) {
        setRequestTab('curl')
      } else if (
        (parsed.method === 'POST' || parsed.method === 'PUT' || parsed.method === 'PATCH') &&
        parsed.body.trim() &&
        !parsed.url.includes('?')
      ) {
        setRequestTab('body')
      } else {
        setRequestTab('params')
      }
    }
    const meta = cmd.meta ?? {}
    setTargetMode(cmd.kind === 'curl' && meta.targetMode === 'pod' ? 'pod' : 'pc')
    setPodTarget(
      meta.podTarget
        ? { selectionMode: 'workload', ...meta.podTarget }
        : {
            configId: activeTemplateId,
            envId: '',
            namespace: '',
            selectionMode: 'workload',
            workload: '',
            podName: '',
            container: '',
          },
    )
    setSelectedTokenPresetId(cmd.kind === 'curl' && meta.tokenPresetId ? meta.tokenPresetId : '')
    setVarTab(
      cmd.kind === 'curl'
        ? varCounts.shared > 0
          ? 'shared'
          : 'all'
        : varCounts.path > 0
          ? 'path'
          : 'all',
    )
    if (!preserveResult) clearResult()
    if (switchMobile) setMobilePane('editor')
  }

  // Upgrade clean editor state when fresh /api/build/bootstrap replaces stale IndexedDB SWR snapshot
  useEffect(() => {
    const snap = loadedCmdSnapshotRef.current
    if (!selectedCmd || !snap) return
    if (selectedCmd.id !== snap.id || selectedCmd.updatedAt === snap.updatedAt) return
    const isClean = draftCommand === snap.command && draftName === snap.name
    if (isClean) {
      loadCommandIntoEditor(selectedCmd, false, running)
    } else {
      loadedCmdSnapshotRef.current = selectedCmd
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCmd?.id, selectedCmd?.updatedAt])

  // Sync global controlled environment & auto-switch open command to its SIT/UAT twin
  useEffect(() => {
    if (controlledEnvFilter === undefined) return
    const prevEnv = prevControlledEnvRef.current
    prevControlledEnvRef.current = controlledEnvFilter
    setEnvFilter(controlledEnvFilter)
    if (
      prevEnv !== undefined &&
      prevEnv !== controlledEnvFilter &&
      (controlledEnvFilter === 'sit' || controlledEnvFilter === 'uat')
    ) {
      const snap = loadedCmdSnapshotRef.current
      if (selectedCmd && snap && draftCommand === snap.command) {
        const twin = findEnvTwinCommand(selectedCmd, controlledEnvFilter, visibleCommands)
        if (twin) {
          loadCommandIntoEditor(twin, false, false)
          return
        }
      }
      if (!selectedCmd) {
        setPodTarget((prev) => ({ ...prev, envId: controlledEnvFilter }))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlledEnvFilter])

  // Select a specific command when jumped here from another tab (e.g., PodAuthConfigTab)
  useEffect(() => {
    if (!externalSelectCommandId) return
    const target = commands.find((c) => c.id === externalSelectCommandId)
    if (!target) return
    setScopeFilter(target.scope)
    const targetEnv = detectCommandEnv(target)
    if (targetEnv && envFilter !== 'ALL' && envFilter !== targetEnv) {
      setEnvFilter(targetEnv)
      onControlledEnvFilterChange?.(targetEnv)
    }
    setGroupFilter('ALL')
    setTokenFilter('ALL')
    loadCommandIntoEditor(target, true, false)
    onConsumeExternalSelectCommand?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSelectCommandId, commands])

  function handleNewDraft(presetGroupTag?: string, sourceLabel?: string) {
    loadedCmdSnapshotRef.current = null
    setSelectedId(null)
    setDraftScope(scopeFilter)
    const defaultEnv =
      mode === 'api-only' && (envFilter === 'sit' || envFilter === 'uat') ? envFilter : ''
    const envPrefix = defaultEnv ? `[${defaultEnv.toUpperCase()}] ` : ''
    const srcPrefix = sourceLabel ? `[${sourceLabel.toUpperCase()}] ` : ''
    setDraftName(`${envPrefix}${srcPrefix}`)
    setDraftGroup(
      presetGroupTag || (mode === 'shell-only' ? 'SHELL' : draftKind === 'curl' ? 'API' : 'SHELL'),
    )
    if (mode === 'api-only') setDraftKind('curl')
    if (mode === 'shell-only') setDraftKind('shell')
    setDraftCommand('')
    setDraftCwd(defaultCwd)
    if (mode !== 'api-only') setCurlInputMode('raw')
    setTargetMode(mode === 'api-only' ? 'pod' : 'pc')
    if (mode === 'api-only' && defaultEnv) {
      setPodTarget((prev) => ({
        ...prev,
        configId: prev.configId || activeTemplateId,
        envId: defaultEnv,
      }))
    }
    setSelectedTokenPresetId('')
    clearResult()
    setMobilePane('editor')
  }

  function handleDuplicateCommand(cmd: CloudShellCommand) {
    loadedCmdSnapshotRef.current = null
    setSelectedId(null)
    setDraftScope('personal')
    setDraftName(`${cmd.name} (bản sao)`)
    setDraftGroup(cmd.groupTag || 'API')
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    if (cmd.kind === 'shell') {
      setCurlInputMode('raw')
    } else if (mode === 'api-only') {
      const parsed = parseCurlToStructured(cmd.command)
      if (parsed.hasUnsupportedFlags) {
        setRequestTab('curl')
      } else if (
        (parsed.method === 'POST' || parsed.method === 'PUT' || parsed.method === 'PATCH') &&
        parsed.body.trim() &&
        !parsed.url.includes('?')
      ) {
        setRequestTab('body')
      } else {
        setRequestTab('params')
      }
    }
    const meta = cmd.meta ?? {}
    setTargetMode(cmd.kind === 'curl' && meta.targetMode === 'pod' ? 'pod' : 'pc')
    if (meta.podTarget) setPodTarget({ selectionMode: 'workload', ...meta.podTarget })
    setSelectedTokenPresetId(meta.tokenPresetId || '')
    clearResult()
    setMobilePane('editor')
    toast.success('Đã mở bản sao nháp — bấm "Lưu lệnh" để lưu vào ngăn Cá nhân.')
  }

  function handleApplyTemplate(tpl: QuickTemplate) {
    loadedCmdSnapshotRef.current = null
    setSelectedId(null)
    setDraftScope(scopeFilter)
    setDraftName(tpl.name)
    setDraftGroup(tpl.groupTag)
    setDraftKind(tpl.kind)
    setDraftCommand(tpl.command)
    setDraftCwd(defaultCwd)
    setCurlInputMode('raw')
    setVarTab(tpl.kind === 'curl' ? (varCounts.shared > 0 ? 'shared' : 'all') : varCounts.path > 0 ? 'path' : 'all')
    clearResult()
    setMobilePane('editor')
  }

  function handleRawCommandChange(val: string) {
    const wasEmpty = !draftCommand.trim()
    setDraftCommand(val)
    if (mode === 'all' && wasEmpty && val.trim()) {
      const detected = detectCommandKind(val)
      setDraftKind(detected)
      if (detected === 'shell') {
        setCurlInputMode('raw')
      }
    }
  }

  function handleInsertVarAtCursor(key: string) {
    const token = `{{${key}}}`
    const isUsingStructured =
      mode === 'api-only'
        ? draftKind === 'curl' && requestTab !== 'curl'
        : draftKind === 'curl' && curlInputMode === 'form'
    if (isUsingStructured) {
      if (structuredInsertRef.current?.(token)) return
      void navigator.clipboard
        .writeText(token)
        .then(() => toast.success(`Đã copy ${token} — dán vào ô URL, Param hoặc Header`))
        .catch(() => toast.error('Không copy được biến'))
      return
    }
    const el = textareaRef.current
    if (!el) {
      setDraftCommand((prev) => `${prev}${token}`)
      return
    }
    const start = el.selectionStart ?? draftCommand.length
    const end = el.selectionEnd ?? draftCommand.length
    const next = draftCommand.slice(0, start) + token + draftCommand.slice(end)
    setDraftCommand(next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  async function handleSave(forceAsNewPersonal = false) {
    const cmdText = draftCommand.trim()
    if (!cmdText) {
      toast.error('Nhập lệnh shell hoặc cURL trước khi lưu.')
      return
    }
    setSaving(true)
    try {
      const targetScope = forceAsNewPersonal ? 'personal' : draftScope
      const baseName =
        draftName.trim() || `${draftKind.toUpperCase()} ${new Date().toLocaleTimeString('vi-VN')}`
      const finalName =
        forceAsNewPersonal && selectedCmd && baseName === selectedCmd.name
          ? `${baseName} (bản sao)`
          : baseName
      const finalGroup = (draftGroup.trim() || (draftKind === 'curl' ? 'API' : 'SHELL')).toUpperCase()
      const meta: ShellCommandMeta =
        draftKind === 'curl'
          ? {
              targetMode,
              ...(targetMode === 'pod' ? { podTarget } : {}),
              tokenMode: selectedTokenPresetId ? 'preset' : 'none',
              ...(selectedTokenPresetId ? { tokenPresetId: selectedTokenPresetId } : {}),
            }
          : {}

      if (!forceAsNewPersonal && selectedCmd && canModifySelected) {
        const updated = await patchShellCommand(selectedCmd.id, {
          scope: targetScope,
          name: finalName,
          groupTag: finalGroup,
          kind: draftKind,
          command: cmdText,
          cwdOverride: draftCwd || null,
          meta,
        })
        onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
        setScopeFilter(updated.scope)
        toast.success('Đã cập nhật lệnh!')
      } else {
        const created = await createShellCommand({
          scope: targetScope,
          name: finalName,
          groupTag: finalGroup,
          kind: draftKind,
          command: cmdText,
          cwdOverride: draftCwd || undefined,
          meta,
        })
        onCommandsChange([created, ...commandsRef.current])
        setSelectedId(created.id)
        setScopeFilter(created.scope)
        setDraftScope(created.scope)
        setDraftName(created.name)
        setDraftGroup(created.groupTag)
        toast.success(`Đã lưu vào ngăn ${created.scope === 'shared' ? 'Dùng chung' : 'Cá nhân'}!`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được lệnh')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(cmd: CloudShellCommand) {
    const ok = await confirmDialog('Xoá lệnh đã lưu?', `Xoá "${cmd.name}" khỏi kho lệnh?`, 'Xoá')
    if (!ok) return
    try {
      await deleteShellCommand(cmd.id)
      onCommandsChange(commandsRef.current.filter((c) => c.id !== cmd.id))
      if (selectedId === cmd.id) handleNewDraft()
      toast.success('Đã xoá lệnh')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được lệnh')
    }
  }

  async function handleRenameCommand(cmd: CloudShellCommand) {
    const nextNameRaw = await promptDialog('Đổi tên lệnh API', 'Nhập tên mới:', cmd.name)
    const nextName = nextNameRaw?.trim()
    if (!nextName || nextName === cmd.name) return
    try {
      const updated = await patchShellCommand(cmd.id, { name: nextName })
      onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
      if (selectedId === cmd.id) {
        setDraftName(updated.name)
        loadedCmdSnapshotRef.current = updated
      }
      toast.success('Đã đổi tên lệnh!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không đổi tên được lệnh')
    }
  }

  async function handleTogglePin(cmd: CloudShellCommand) {
    try {
      const updated = await patchShellCommand(cmd.id, { isPinned: !cmd.isPinned })
      onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không cập nhật được ghim')
    }
  }

  function handleStopRun() {
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
  }

  function buildPodSourceRef(pt: ShellCommandPodTarget): K8sLogSourceRef | null {
    const cfgId = pt.configId || activeTemplateId
    const envId = pt.envId || ''
    if (!cfgId || !envId) return null
    const hasCloud = cloudK8sConfigs.some((c) => c.configId === cfgId && c.envId === envId)
    if (hasCloud) {
      return {
        cloudK8sRef: { configId: cfgId, envId },
        ...(pt.namespace ? { namespace: pt.namespace } : {}),
      }
    }
    if (cfgId === activeTemplateId && localK8sConfigs[envId]) {
      return {
        envCfg: localK8sConfigs[envId],
        ...(pt.namespace ? { namespace: pt.namespace } : {}),
      }
    }
    return null
  }

  async function runSingleHttpRequest(opts: {
    curlCommand: string
    runInPod: boolean
    pt: ShellCommandPodTarget
    specOverride?: PodHttpRequestSpec
    maskedValues: string[]
    signal?: AbortSignal
  }): Promise<{
    rawOutput: string
    stderr: string
    exitCode: number
    durationMs: number
    machineName: string
    podName?: string
  }> {
    if (opts.runInPod) {
      if (!k8sTransport) throw new Error('Chưa kết nối PC Agent hoặc PC Online.')
      const sourceRef = buildPodSourceRef(opts.pt)
      if (!sourceRef) {
        throw new Error('Chưa chọn cấu hình K8s (Môi trường SIT/UAT) để gọi trong Pod.')
      }
      if (opts.pt.selectionMode === 'pod' ? !opts.pt.podName : !opts.pt.workload && !opts.pt.podName) {
        throw new Error('Hãy chọn Service/Workload hoặc Pod đích trước khi chạy.')
      }
      let spec = opts.specOverride
      if (!spec) {
        const compiled = compileCurlToPodHttpSpec(opts.curlCommand)
        if (!compiled.ok) throw new Error(compiled.errorVi)
        spec = compiled.spec
      }
      if (opts.pt.preferTool && !spec.preferTool) {
        spec = { ...spec, preferTool: opts.pt.preferTool }
      }
      const targetOpts = {
        ...(opts.pt.selectionMode === 'pod' && opts.pt.podName
          ? { pod: opts.pt.podName }
          : { workload: opts.pt.workload, pod: opts.pt.podName || undefined }),
        ...(opts.pt.container ? { container: opts.pt.container } : {}),
        maskedValues: opts.maskedValues,
      }
      const selfRewrite = rewriteSelfServicePodHttpSpec(spec, opts.pt)
      let res = await executePodHttpRequest(k8sTransport, sourceRef, {
        ...targetOpts,
        request: selfRewrite ? selfRewrite.rewrittenSpec : spec,
      })
      if (
        selfRewrite &&
        (res.exitCode === 7 || /Connection refused/i.test(`${res.stderr || ''}\n${res.rawOutput || ''}`))
      ) {
        res = await executePodHttpRequest(k8sTransport, sourceRef, {
          ...targetOpts,
          request: spec,
        })
      }
      return {
        rawOutput: res.rawOutput,
        stderr: res.stderr,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        machineName: activeRemoteAgent?.machineName ?? activeProfileName,
        podName: `${res.podName}${res.toolUsed ? ` · ${res.toolUsed}` : ''}`,
      }
    }

    // Run on PC Agent via existing handler
    let rawOut = ''
    let exitCode = 0
    let durationMs = 0
    let machineName = activeRemoteAgent?.machineName ?? activeProfileName
    await onRunCommand({
      command: prepareCurlForMetadataCapture(opts.curlCommand),
      cwd: (draftCwd || defaultCwd || '').trim(),
      parseHttpMeta: true,
      maskedValues: opts.maskedValues,
      signal: opts.signal,
      onOutputChunk: (chunk) => {
        const maskedChunk = maskSecretsInText(chunk, opts.maskedValues)
        if (streamedRawRef.current.length < 256 * 1024) {
          streamedRawRef.current += maskedChunk.slice(0, 256 * 1024 - streamedRawRef.current.length)
          setStreamedRaw(streamedRawRef.current)
        }
      },
      onOutputComplete: (o, code, dur, mach) => {
        rawOut = o
        exitCode = code
        durationMs = dur
        machineName = mach
      },
    })
    return { rawOutput: rawOut, stderr: '', exitCode, durationMs, machineName }
  }

  const findCachedTokenForPreset = (preset: CloudApiTokenPreset): string => {
    const exact = tokenCacheRef.current.get(getTokenCacheKey(preset))
    if (exact?.token) return exact.token
    const prefix = `${preset.id}|${preset.updatedAt}|`
    for (const [k, v] of tokenCacheRef.current.entries()) {
      if (k.startsWith(prefix) && v.token) return v.token
    }
    return ''
  }

  const externalPreviewInfo = useMemo(() => {
    if (draftKind !== 'curl' || !draftCommand.trim()) return null
    void tokenCacheVersion
    const cachedTok = selectedTokenPreset ? findCachedTokenForPreset(selectedTokenPreset) : ''
    const runtimeVars = {
      ...mergedVars,
      ...(cachedTok ? { AUTO_TOKEN: cachedTok } : {}),
    }
    const built = buildResolvedExternalHttpCommands({
      rawCommand: draftCommand,
      vars: runtimeVars,
      authHeader: selectedTokenPreset
        ? {
            name: selectedTokenPreset.config?.injectHeaderName || 'Authorization',
            value: cachedTok || '<AUTO_TOKEN_KHI_CHAY>',
            prefix: selectedTokenPreset.config?.injectPrefix ?? 'Bearer ',
          }
        : null,
    })
    const rawText = built.ok
      ? previewHttpFmt === 'wget'
        ? built.wget
        : built.curl
      : built.fallbackCommand
    const maskList = Array.from(
      new Set([
        ...secretValues,
        ...(selectedTokenPreset?.secret && selectedTokenPreset.secret.length >= 3
          ? [selectedTokenPreset.secret]
          : []),
        ...(cachedTok && cachedTok.length >= 3 ? [cachedTok] : []),
      ]),
    )
    return {
      text: revealPreviewValues ? rawText : maskSecretsInText(rawText, maskList),
      unresolvedVars: built.unresolvedVars,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftCommand,
    draftKind,
    mergedVars,
    previewHttpFmt,
    revealPreviewValues,
    secretValues,
    selectedTokenPreset,
    tokenCacheVersion,
  ])

  async function handleCopyExternalCommand(format: 'curl' | 'wget', targetCmd?: CloudShellCommand) {
    const rawCmd = targetCmd ? targetCmd.command : draftCommand
    if (!rawCmd.trim()) {
      toast.error('Chưa có lệnh API để copy.')
      return
    }
    if (copyingExternalFmt) return

    const effectivePreset = targetCmd
      ? targetCmd.meta?.tokenPresetId
        ? tokenPresetMap.get(targetCmd.meta.tokenPresetId) ?? null
        : null
      : selectedTokenPreset
    const effectiveTargetMode: 'pc' | 'pod' = targetCmd
      ? targetCmd.meta?.targetMode === 'pod'
        ? 'pod'
        : 'pc'
      : targetMode
    const effectivePodTarget: ShellCommandPodTarget =
      targetCmd && targetCmd.meta?.podTarget
        ? { selectionMode: 'workload', ...targetCmd.meta.podTarget }
        : podTarget

    let tokenValue = ''
    try {
      if (effectivePreset) {
        tokenValue = findCachedTokenForPreset(effectivePreset)
        if (!tokenValue && hasActiveTarget) {
          setCopyingExternalFmt(format)
          const runtimeSecrets = Array.from(
            new Set([
              ...secretValues,
              ...(effectivePreset.secret && effectivePreset.secret.length >= 3
                ? [effectivePreset.secret]
                : []),
            ]),
          )
          const tokenRunInPod =
            effectivePreset.config?.executeTarget === 'pc' ? false : effectiveTargetMode === 'pod'
          const tokenCurl = buildTokenCurlFromTemplate({
            method: effectivePreset.config.method,
            url: effectivePreset.config.url,
            placement: effectivePreset.config.placement,
            headers: effectivePreset.config.headers,
            bodyTemplate: effectivePreset.config.bodyTemplate,
            senderApp: effectivePreset.senderApp,
            receiverApp: effectivePreset.receiverApp,
            secret: effectivePreset.secret,
            vars: mergedVars,
            insecure: effectivePreset.config.insecure,
          })
          const tokenRes = await runSingleHttpRequest({
            curlCommand: tokenCurl,
            runInPod: tokenRunInPod,
            pt: effectivePodTarget,
            maskedValues: runtimeSecrets,
          })
          const tokenParsed = parseCurlOutput(tokenRes.rawOutput, tokenRes.durationMs)
          const extracted = extractTokenByPath(
            tokenParsed.body,
            effectivePreset.config.tokenJsonPath,
          )
          if (tokenParsed.statusCode >= 200 && tokenParsed.statusCode < 300 && extracted.token) {
            tokenValue = extracted.token
            tokenCacheRef.current.set(getTokenCacheKey(effectivePreset), {
              token: tokenValue,
              fetchedAt: Date.now(),
              matchedPath: extracted.matchedPath,
            })
            setTokenCacheVersion((n) => n + 1)
          }
        }
      }

      const runtimeVars: Record<string, string> = {
        ...mergedVars,
        ...(tokenValue ? { AUTO_TOKEN: tokenValue } : {}),
      }
      const built = buildResolvedExternalHttpCommands({
        rawCommand: rawCmd,
        vars: runtimeVars,
        authHeader: effectivePreset
          ? {
              name: effectivePreset.config?.injectHeaderName || 'Authorization',
              value: tokenValue || '<BEARER_TOKEN>',
              prefix: effectivePreset.config?.injectPrefix ?? 'Bearer ',
            }
          : null,
      })

      let textToCopy = ''
      if (built.ok) {
        textToCopy = format === 'wget' ? built.wget : built.curl
      } else if (format === 'curl') {
        textToCopy = built.fallbackCommand
      } else {
        toast.error(built.errorVi)
        return
      }

      const ok = await copyTextToClipboard(textToCopy)
      if (!ok) {
        toast.error('Không copy được vào clipboard — hãy mở phần Xem trước và copy thủ công.')
        return
      }
      setCopiedExternalFmt(format)
      window.setTimeout(() => setCopiedExternalFmt((prev) => (prev === format ? null : prev)), 1800)

      if (effectivePreset && !tokenValue) {
        toast(
          `Đã copy ${format.toUpperCase()} (đã điền URL & param; chỗ <BEARER_TOKEN> chưa lấy tự động vì Agent chưa kết nối hoặc lỗi lấy token)`,
          { icon: '⚠️' },
        )
      } else if (built.unresolvedVars.length > 0) {
        toast(
          `Đã copy ${format.toUpperCase()} (lưu ý biến chưa có giá trị: ${built.unresolvedVars.join(', ')})`,
          { icon: '⚠️' },
        )
      } else {
        toast.success(
          `Đã copy lệnh ${format.toUpperCase()} đầy đủ (URL, param${effectivePreset ? ' & Bearer Token' : ''}) để paste ngoài!`,
        )
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Lỗi tạo lệnh ${format.toUpperCase()}`)
    } finally {
      setCopyingExternalFmt(null)
    }
  }

  async function handleTestGetToken(draftPreset: TokenPresetDraft) {
    if (running || testingToken) return
    if (!hasActiveTarget) {
      handleTargetClick()
      return
    }
    const runInPod = draftPreset.config.executeTarget === 'pc' ? false : targetMode === 'pod'
    const allSecrets = Array.from(
      new Set([...secretValues, ...(draftPreset.secret.length >= 3 ? [draftPreset.secret] : [])]),
    )
    setTestingToken(true)
    clearResult()
    setLastKind('curl')
    scrollResultIntoViewIfNeeded()
    try {
      const tokenCurl = buildTokenCurlFromTemplate({
        method: draftPreset.config.method,
        url: draftPreset.config.url,
        placement: draftPreset.config.placement,
        headers: draftPreset.config.headers,
        bodyTemplate: draftPreset.config.bodyTemplate,
        senderApp: draftPreset.senderApp,
        receiverApp: draftPreset.receiverApp,
        secret: draftPreset.secret,
        vars: mergedVars,
        insecure: draftPreset.config.insecure,
      })
      const res = await runSingleHttpRequest({
        curlCommand: tokenCurl,
        runInPod,
        pt: podTarget,
        maskedValues: allSecrets,
      })
      const parsed = parseCurlOutput(res.rawOutput, res.durationMs)
      setLastParsed(parsed)
      setLastExitCode(res.exitCode)
      setLastDurationMs(res.durationMs)
      setLastMachineName(res.machineName)
      setLastStderr(res.stderr)
      setLastPodLabel(res.podName ?? null)
      const maskedBody = maskSecretsInText(res.rawOutput, allSecrets)
      setLastRaw(maskedBody)
      const extracted = extractTokenByPath(parsed.body, draftPreset.config.tokenJsonPath)
      if (parsed.statusCode >= 200 && parsed.statusCode < 300 && extracted.token) {
        const redactedToken = maskSecretsInText(maskedBody, [extracted.token])
        setLastRaw(redactedToken)
        setLastParsed(parseCurlOutput(redactedToken, res.durationMs))
        setStepTimeline([
          {
            step: 1,
            label: `Test Get Token (${extracted.matchedPath || 'ok'})`,
            status: `${parsed.statusCode} ${parsed.statusText || 'OK'}`.trim(),
            durationMs: res.durationMs,
            ok: true,
          },
        ])
        setResponseTab(parsed.isJson ? 'body' : 'raw')
        toast.success(`Lấy token thành công! (đường dẫn: ${extracted.matchedPath})`)
      } else {
        setStepTimeline([
          {
            step: 1,
            label: 'Test Get Token (thất bại)',
            status: parsed.statusCode > 0 ? `${parsed.statusCode}` : `exit ${res.exitCode}`,
            durationMs: res.durationMs,
            ok: false,
          },
        ])
        setResponseTab(parsed.isJson ? 'body' : 'raw')
        toast.error(extracted.errorVi || `API Get Token trả lỗi HTTP ${parsed.statusCode || res.exitCode}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi test lấy token')
    } finally {
      setTestingToken(false)
    }
  }

  async function handleExecute(targetCmd?: CloudShellCommand) {
    if (running) return
    const rawCmd = targetCmd ? targetCmd.command : draftCommand
    if (!rawCmd.trim()) {
      toast.error('Nhập lệnh trước khi chạy.')
      return
    }
    if (!hasActiveTarget) {
      if (isMobileMode || onlineAgents.length > 0) onOpenPcPicker()
      else onConnectLocalAgent()
      return
    }

    const kind = targetCmd ? targetCmd.kind : draftKind
    const cmdMeta = targetCmd ? targetCmd.meta ?? {} : {}
    const effectiveTargetMode: 'pc' | 'pod' =
      kind === 'curl' ? (targetCmd ? (cmdMeta.targetMode === 'pod' ? 'pod' : 'pc') : targetMode) : 'pc'
    const effectivePodTarget: ShellCommandPodTarget =
      targetCmd && cmdMeta.podTarget ? { selectionMode: 'workload', ...cmdMeta.podTarget } : podTarget
    const effectivePresetId = targetCmd ? cmdMeta.tokenPresetId || '' : selectedTokenPresetId
    const effectivePreset =
      kind === 'curl' && effectivePresetId
        ? tokenPresets.find((p) => p.id === effectivePresetId) ?? null
        : null

    if (targetCmd) {
      setMobilePane('editor')
    }

    const controller = new AbortController()
    abortControllerRef.current = controller
    const startedAt = Date.now()
    setRunning(true)
    streamedRawRef.current = ''
    setStreamedRaw('')
    setLastRaw('')
    setLastParsed(null)
    setLastExitCode(null)
    setLastKind(kind)
    setLastDurationMs(null)
    setLastMachineName(activeRemoteAgent?.machineName ?? activeProfileName)
    setLastStderr('')
    setLastPodLabel(null)
    setStepTimeline([])
    setSelectedHistoryIdx(null)
    setResponseTab('raw')
    scrollResultIntoViewIfNeeded()

    const runtimeSecretValues = Array.from(
      new Set([
        ...secretValues,
        ...(effectivePreset?.secret && effectivePreset.secret.length >= 3 ? [effectivePreset.secret] : []),
      ]),
    )
    const runtimeVars: Record<string, string> = { ...mergedVars }
    const timeline: Array<{ step: number; label: string; status: string; durationMs: number; ok: boolean }> = []

    try {
      // Step 1: Optional Auto Get Token (App gửi -> App nhận + Secret)
      let fetchedTokenValue = ''
      if (effectivePreset) {
        const cacheKey = [
          effectivePreset.id,
          effectivePreset.updatedAt,
          effectivePreset.senderApp,
          effectivePreset.receiverApp,
          effectivePreset.config?.executeTarget === 'pc' ? 'pc' : effectiveTargetMode,
          effectiveTargetMode === 'pod'
            ? `${effectivePodTarget.configId || ''}:${effectivePodTarget.envId || ''}:${effectivePodTarget.namespace || ''}:${effectivePodTarget.workload || effectivePodTarget.podName || ''}`
            : 'pc',
        ].join('|')
        const cached = tokenCacheRef.current.get(cacheKey)
        if (cached) {
          fetchedTokenValue = cached.token
          timeline.push({
            step: 1,
            label: `Get Token (${effectivePreset.name} · cache)`,
            status: 'CACHED',
            durationMs: 0,
            ok: true,
          })
          setStepTimeline([...timeline])
        } else {
          const tokenRunInPod =
            effectivePreset.config.executeTarget === 'pc' ? false : effectiveTargetMode === 'pod'
          const tokenCurl = buildTokenCurlFromTemplate({
            method: effectivePreset.config.method,
            url: effectivePreset.config.url,
            placement: effectivePreset.config.placement,
            headers: effectivePreset.config.headers,
            bodyTemplate: effectivePreset.config.bodyTemplate,
            senderApp: effectivePreset.senderApp,
            receiverApp: effectivePreset.receiverApp,
            secret: effectivePreset.secret,
            vars: mergedVars,
            insecure: effectivePreset.config.insecure,
          })
          const tokenRes = await runSingleHttpRequest({
            curlCommand: tokenCurl,
            runInPod: tokenRunInPod,
            pt: effectivePodTarget,
            maskedValues: runtimeSecretValues,
            signal: controller.signal,
          })
          const tokenParsed = parseCurlOutput(tokenRes.rawOutput, tokenRes.durationMs)
          const extracted = extractTokenByPath(tokenParsed.body, effectivePreset.config.tokenJsonPath)
          if (tokenParsed.statusCode < 200 || tokenParsed.statusCode >= 300 || !extracted.token) {
            timeline.push({
              step: 1,
              label: `Get Token (${effectivePreset.name})`,
              status: tokenParsed.statusCode > 0 ? `${tokenParsed.statusCode}` : `exit ${tokenRes.exitCode}`,
              durationMs: tokenRes.durationMs,
              ok: false,
            })
            setStepTimeline([...timeline])
            const maskedErr = maskSecretsInText(tokenRes.rawOutput, runtimeSecretValues)
            setLastRaw(maskedErr)
            setLastParsed(tokenParsed)
            setLastExitCode(tokenRes.exitCode || 1)
            setLastDurationMs(tokenRes.durationMs)
            setLastStderr(tokenRes.stderr)
            setLastPodLabel(tokenRes.podName ?? null)
            setResponseTab(tokenParsed.isJson ? 'body' : 'raw')
            toast.error(extracted.errorVi || `Bước 1 Get Token thất bại (HTTP ${tokenParsed.statusCode || tokenRes.exitCode}).`)
            return
          }
          fetchedTokenValue = extracted.token
          tokenCacheRef.current.set(cacheKey, {
            token: fetchedTokenValue,
            fetchedAt: Date.now(),
            matchedPath: extracted.matchedPath,
          })
          setTokenCacheVersion((n) => n + 1)
          timeline.push({
            step: 1,
            label: `Get Token (${effectivePreset.name})`,
            status: `${tokenParsed.statusCode} ${tokenParsed.statusText || 'OK'}`.trim(),
            durationMs: tokenRes.durationMs,
            ok: true,
          })
          setStepTimeline([...timeline])
        }
        runtimeVars.AUTO_TOKEN = fetchedTokenValue
        if (fetchedTokenValue.length >= 3) runtimeSecretValues.push(fetchedTokenValue)
      }

      // Step 2: Execute Main API (Pod K8s or PC Agent) or Shell Command
      const runtimeSecretKeys = new Set(secretKeySet)
      if (fetchedTokenValue) runtimeSecretKeys.add('AUTO_TOKEN')
      const resolved = resolveCommandVariables(
        rawCmd,
        runtimeVars,
        runtimeSecretKeys,
        runtimeSecretValues,
      )

      const recordRun = (
        rawOut: string,
        exitCode: number,
        durationMs: number,
        machineName: string,
        parsed: ParsedCurlOutput | null,
      ) => {
        const savedTarget = targetCmd ?? selectedCmd
        if (!savedTarget) return
        const statusLabel =
          kind === 'curl' && parsed && parsed.statusCode > 0
            ? String(parsed.statusCode)
            : `exit ${exitCode}`
        void recordShellCommandRun(savedTarget.id, {
          status: statusLabel,
          durationMs,
          machineName,
          snippet: rawOut.slice(0, 4000),
        })
          .then((res) => {
            onCommandsChange(
              commandsRef.current.map((c) =>
                c.id === savedTarget.id
                  ? {
                      ...c,
                      lastStatus: res.lastStatus,
                      lastDurationMs: res.lastDurationMs,
                      lastRunAt: res.lastRunAt,
                      history: res.history,
                    }
                  : c,
              ),
            )
          })
          .catch(() => undefined)
      }

      if (kind === 'curl' && effectiveTargetMode === 'pod') {
        const compiled = compileCurlToPodHttpSpec(resolved.execCommand)
        if (!compiled.ok) {
          toast.error(compiled.errorVi)
          setLastRaw(`⛔ Bị chặn bởi Rule Bảo mật Pod (${compiled.ruleCode}):\n${compiled.errorVi}`)
          setLastExitCode(1)
          return
        }
        const finalSpec =
          effectivePreset && fetchedTokenValue
            ? injectAuthHeaderIntoSpec(
                compiled.spec,
                effectivePreset.config.injectHeaderName || 'Authorization',
                fetchedTokenValue,
                effectivePreset.config.injectPrefix ?? 'Bearer ',
              )
            : compiled.spec
        const podRes = await runSingleHttpRequest({
          curlCommand: resolved.execCommand,
          runInPod: true,
          pt: effectivePodTarget,
          specOverride: finalSpec,
          maskedValues: runtimeSecretValues,
          signal: controller.signal,
        })
        const maskedOut = maskSecretsInText(podRes.rawOutput, runtimeSecretValues)
        const parsed = parseCurlOutput(maskedOut, podRes.durationMs)
        const hasJson = parsed.isJson || tryExtractJsonPayload(maskedOut).ok
        if (timeline.length > 0) {
          timeline.push({
            step: 2,
            label: `Call API (Pod ${podRes.podName || ''})`,
            status: parsed.statusCode > 0 ? `${parsed.statusCode}` : `exit ${podRes.exitCode}`,
            durationMs: podRes.durationMs,
            ok: podRes.exitCode === 0 && parsed.statusCode < 400,
          })
          setStepTimeline([...timeline])
        }
        setLastRaw(maskedOut)
        setStreamedRaw(maskedOut)
        setLastExitCode(podRes.exitCode)
        setLastKind('curl')
        setLastDurationMs(podRes.durationMs)
        setLastMachineName(podRes.machineName)
        setLastStderr(maskSecretsInText(podRes.stderr, runtimeSecretValues))
        setLastPodLabel(podRes.podName ?? null)
        setLastParsed(parsed)
        setResponseTab(hasJson ? 'body' : 'raw')
        recordRun(
          maskedOut,
          podRes.exitCode,
          podRes.durationMs,
          `${podRes.machineName}${podRes.podName ? ` → Pod ${podRes.podName}` : ''}`,
          parsed,
        )
        return
      }

      // PC Agent execution path (cURL or Shell)
      let commandForExec = resolved.execCommand
      if (kind === 'curl' && effectivePreset && fetchedTokenValue) {
        const hdrName = (effectivePreset.config.injectHeaderName || 'Authorization').trim()
        const hdrPrefix = effectivePreset.config.injectPrefix ?? 'Bearer '
        const alreadyInCmd = new RegExp(`-H\\s+['"]${hdrName}\\s*:`, 'i').test(commandForExec)
        if (!alreadyInCmd && hdrName) {
          const escapedVal = `${hdrName}: ${hdrPrefix}${fetchedTokenValue}`.replace(/"/g, '\\"')
          commandForExec = `${normalizeMultilineForExec(commandForExec)} -H "${escapedVal}"`
        }
      }
      const finalCommand =
        kind === 'curl'
          ? prepareCurlForMetadataCapture(commandForExec)
          : normalizeMultilineForExec(commandForExec)
      const cwd = (targetCmd?.cwdOverride || draftCwd || defaultCwd || '').trim()

      await onRunCommand({
        command: finalCommand,
        cwd,
        parseHttpMeta: kind === 'curl',
        maskedValues: runtimeSecretValues,
        signal: controller.signal,
        onOutputChunk: (chunk) => {
          const maskedChunk = maskSecretsInText(chunk, runtimeSecretValues)
          const MAX_PREVIEW = 256 * 1024
          if (streamedRawRef.current.length < MAX_PREVIEW) {
            streamedRawRef.current += maskedChunk.slice(0, MAX_PREVIEW - streamedRawRef.current.length)
            setStreamedRaw(streamedRawRef.current)
          }
        },
        onOutputComplete: (rawOutput, exitCode, durationMs, machineName) => {
          const maskedOut = maskSecretsInText(rawOutput, runtimeSecretValues)
          const effectiveDuration = durationMs || Date.now() - startedAt
          streamedRawRef.current = maskedOut
          setLastRaw(maskedOut)
          setStreamedRaw(maskedOut)
          setLastExitCode(exitCode)
          setLastKind(kind)
          setLastDurationMs(effectiveDuration)
          setLastMachineName(machineName)
          const parsed = kind === 'curl' ? parseCurlOutput(maskedOut, effectiveDuration) : null
          setLastParsed(parsed)
          const hasJson = Boolean(parsed?.isJson || tryExtractJsonPayload(maskedOut).ok)
          setResponseTab(hasJson ? 'body' : 'raw')
          if (timeline.length > 0) {
            timeline.push({
              step: 2,
              label: `Call API (${machineName})`,
              status: parsed && parsed.statusCode > 0 ? `${parsed.statusCode}` : `exit ${exitCode}`,
              durationMs: effectiveDuration,
              ok: exitCode === 0 && (!parsed || parsed.statusCode < 400),
            })
            setStepTimeline([...timeline])
          }
          recordRun(maskedOut, exitCode, effectiveDuration, machineName, parsed)
        },
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLastRaw((prev) => prev || streamedRawRef.current)
        setLastExitCode(130)
        setLastDurationMs(Date.now() - startedAt)
        toast('Đã dừng lệnh trên PC Agent.', { icon: '⏹' })
      } else {
        toast.error(err instanceof Error ? err.message : 'Lỗi chạy lệnh')
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setRunning(false)
    }
  }

  function handleTargetClick() {
    if (hasActiveTarget) {
      if (onlineAgents.length > 0 || isMobileMode) onOpenPcPicker()
      else onConnectLocalAgent()
    } else if (isMobileMode || onlineAgents.length > 0) {
      onOpenPcPicker()
    } else {
      onConnectLocalAgent()
    }
  }

  function handleEditorKeyDown(e: React.KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      void handleExecute()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void handleSave(Boolean(selectedCmd && !canModifySelected))
    }
  }

  function handleHistoryClick(entry: CloudShellCommand['history'][number], idx: number) {
    if (!selectedCmd) return
    const parsed = selectedCmd.kind === 'curl' ? parseCurlOutput(entry.snippet, entry.durationMs) : null
    setSelectedHistoryIdx(idx)
    setLastRaw(entry.snippet)
    setStreamedRaw(entry.snippet)
    setLastKind(selectedCmd.kind)
    setLastParsed(parsed)
    setLastExitCode(parseHistoryExitCode(entry.status))
    setLastDurationMs(entry.durationMs)
    setLastMachineName(entry.machineName || entry.ranBy)
    if (selectedCmd.kind === 'curl') {
      setResponseTab(parsed?.isJson ? 'body' : 'raw')
    } else {
      setResponseTab('raw')
    }
  }

  const renderActionButtons = (compact = false) => (
    <div className={cn('flex flex-wrap items-center gap-1.5', compact ? 'justify-end' : 'w-full justify-end gap-2 sm:w-auto')}>
      {selectedCmd && !canModifySelected ? (
        <button
          type="button"
          disabled={saving || !draftCommand.trim()}
          onClick={() => void handleSave(true)}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-45',
            compact ? 'h-8 px-2.5 text-[11px]' : 'min-h-[40px] flex-1 px-3 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
          )}
          title="Lưu bản sao vào ngăn Cá nhân (Ctrl+S)"
        >
          {saving ? <Loader2 size={12} className="animate-spin" /> : <Copy size={12} />}
          <span>{compact ? 'Lưu bản sao' : 'Lưu bản sao vào Cá nhân'}</span>
        </button>
      ) : (
        <>
          {selectedCmd && !compact && (
            <button
              type="button"
              disabled={saving || !draftCommand.trim()}
              onClick={() => void handleSave(true)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 text-xs font-semibold text-ink-body hover:border-primary/40 hover:text-primary disabled:opacity-45 sm:h-9 sm:min-h-0 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <Copy size={13} />
              <span>Lưu thành mới</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving || !draftCommand.trim()}
            onClick={() => void handleSave(false)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-45',
              compact ? 'h-8 px-2.5 text-[11px]' : 'min-h-[40px] flex-1 px-3 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
            )}
            title="Lưu (Ctrl+S)"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            <span>{selectedCmd ? 'Cập nhật' : 'Lưu lệnh'}</span>
          </button>
        </>
      )}

      {running ? (
        <button
          type="button"
          onClick={handleStopRun}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 font-semibold text-white shadow-sm hover:bg-red-700',
            compact ? 'h-8 px-3 text-[11px]' : 'min-h-[40px] flex-1 px-4 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
          )}
        >
          <Square size={11} className="fill-current" />
          <span>Dừng</span>
        </button>
      ) : !hasActiveTarget ? (
        <button
          type="button"
          onClick={handleTargetClick}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 font-semibold text-white shadow-sm hover:bg-amber-700',
            compact ? 'h-8 px-3 text-[11px]' : 'min-h-[40px] flex-1 px-4 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
          )}
        >
          <Wifi size={12} />
          <span>{isMobileMode || onlineAgents.length > 0 ? 'Chọn PC Online' : 'Kết nối Agent'}</span>
        </button>
      ) : (
        <button
          type="button"
          disabled={!draftCommand.trim()}
          onClick={() => void handleExecute()}
          title="Chạy (Ctrl+Enter)"
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold text-white shadow-sm disabled:opacity-45',
            compact ? 'h-8 px-3 text-[11px]' : 'min-h-[40px] flex-1 px-4 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
            draftKind === 'curl' && targetMode === 'pod'
              ? 'bg-sky-600 hover:bg-sky-700'
              : 'bg-emerald-600 hover:bg-emerald-700',
          )}
        >
          <Play size={12} />
          <span>
            {draftKind === 'curl' && targetMode === 'pod'
              ? compact
                ? 'Chạy Pod'
                : `Chạy trong Pod${resolvedPodName ? '' : ` (${(podTarget.envId || 'K8s').toUpperCase()})`}`
              : compact
                ? 'Chạy PC'
                : 'Chạy trên PC'}
          </span>
        </button>
      )}
    </div>
  )

  function handleStartSidebarResize(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarWidth
    let latestW = startW
    const onMove = (ev: PointerEvent) => {
      latestW = Math.min(620, Math.max(320, startW + (ev.clientX - startX)))
      setSidebarWidth(latestW)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      try {
        window.localStorage.setItem('tool-note:pod-api-sidebar-w', String(latestW))
      } catch {
        // ignore storage errors
      }
      useUserPrefsStore.getState().patchPrefs('podApi', { sidebarWidth: latestW }, { debounceMs: 800 })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function handleJumpToCommand(target: CloudShellCommand, rememberCurrent = false) {
    if (rememberCurrent && selectedCmd && selectedCmd.id !== target.id) {
      setReturnToCmdId(selectedCmd.id)
    } else if (!rememberCurrent && target.id === returnToCmdId) {
      setReturnToCmdId(null)
    }
    if (target.scope !== scopeFilter) setScopeFilter(target.scope)
    loadCommandIntoEditor(target, true)
  }

  function handleFilterByPresetId(presetId: string) {
    setTokenFilter((prev) => (prev === presetId ? 'ALL' : presetId))
    setGroupFilter('ALL')
  }

  async function handleSelectAndPersistTokenPreset(nextPresetId: string) {
    setSelectedTokenPresetId(nextPresetId)
    if (!selectedCmd || !canModifySelected || draftKind !== 'curl') return
    const nextMeta: ShellCommandMeta = {
      targetMode,
      ...(targetMode === 'pod' ? { podTarget } : {}),
      tokenMode: nextPresetId ? 'preset' : 'none',
      ...(nextPresetId ? { tokenPresetId: nextPresetId } : {}),
    }
    try {
      const updated = await patchShellCommand(selectedCmd.id, { meta: nextMeta })
      loadedCmdSnapshotRef.current = updated
      onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
      const preset = nextPresetId ? tokenPresetMap.get(nextPresetId) : null
      toast.success(
        preset
          ? `Đã liên kết API với Token "${formatShortTokenPresetLabel(preset)}"!`
          : 'Đã gỡ liên kết Token khỏi API.',
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được liên kết Token')
    }
  }

  const getStatusClass = (status: string) => {
    const s = (status || '').trim()
    if (/^2\d\d$/.test(s)) return 'text-emerald-600 dark:text-emerald-400'
    if (/^[34]\d\d$/.test(s)) return 'text-amber-600 dark:text-amber-400'
    if (/^5\d\d$/.test(s) || /^exit\s+[1-9]/i.test(s)) return 'text-red-500 dark:text-red-400'
    return 'text-ink-muted'
  }

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2',
        mode === 'api-only' && 'lg:h-full lg:min-h-0 lg:flex-1 lg:overflow-hidden',
      )}
      onKeyDown={handleEditorKeyDown}
    >
      {/* Execution Bar (Mode + Target PC + Env shortcut) */}
      {!hideExecutionBar && (
        <section className="shrink-0 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
            {mode === 'all' ? (
              <div className="grid grid-cols-2 rounded-xl border border-hairline bg-canvas p-0.5 sm:inline-flex dark:border-gray-700 dark:bg-dark">
                <button
                  type="button"
                  onClick={() => switchEditorMode('curl')}
                  className={cn(
                    'inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:min-h-0',
                    draftKind === 'curl'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                  )}
                >
                  <Globe size={14} />
                  <span>Test API (cURL)</span>
                </button>
                <button
                  type="button"
                  onClick={() => switchEditorMode('shell')}
                  className={cn(
                    'inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:min-h-0',
                    draftKind === 'shell'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                  )}
                >
                  <TerminalIcon size={14} />
                  <span>Lệnh Shell</span>
                </button>
              </div>
            ) : mode === 'api-only' ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
                <Server size={14} />
                <span>Gọi API trực tiếp từ Pod Shell / PC</span>
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-1.5 text-xs font-semibold text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-100">
                  <TerminalIcon size={14} className="text-primary" />
                  <span>Kho Lệnh Terminal (Shell)</span>
                </span>
                {onOpenPodApiTool && (
                  <button
                    type="button"
                    onClick={onOpenPodApiTool}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-600 hover:text-white sm:min-h-0 dark:text-sky-300"
                  >
                    <Globe size={13} />
                    <span>
                      Mở công cụ Pod API
                      {typeof totalApiCommandsCount === 'number' ? ` (${totalApiCommandsCount})` : ''}
                    </span>
                  </button>
                )}
              </div>
            )}
            <p className="text-[11px] leading-snug text-ink-muted">
              {mode === 'api-only'
                ? 'Chọn Pod K8s đích, tự động lấy IAM S2S Token, format JSON Tree và lưu + đặt tên tái sử dụng.'
                : draftKind === 'curl'
                  ? 'Chạy cURL qua PC Agent (không bị CORS), tự tách Status, Headers & Pretty JSON.'
                  : 'Chạy lệnh terminal trong thư mục dự án trên PC và xem log trực tiếp.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTargetClick}
              className={cn(
                'inline-flex min-h-[40px] max-w-full items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition sm:h-9 sm:min-h-0',
                hasActiveTarget
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                  : 'border-amber-500/45 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-200',
              )}
              title="Chọn máy tính thực thi hoặc kết nối Local Agent"
            >
              {hasActiveTarget ? (
                <>
                  <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                  {activeRemoteAgent ? <Monitor size={13} className="shrink-0" /> : <Wifi size={13} className="shrink-0" />}
                  <span className="truncate">{targetLabel}</span>
                </>
              ) : (
                <>
                  <WifiOff size={13} className="shrink-0" />
                  <span className="truncate">
                    {isMobileMode || onlineAgents.length > 0 ? 'Chọn PC Online' : 'Kết nối Agent'}
                  </span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onGoToEnvTab}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 text-xs font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary sm:h-9 sm:min-h-0 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              title="Mở tab Env để quản lý biến {{...}}"
            >
              <Variable size={13} className="text-primary" />
              <span>Env ({varCounts.all})</span>
            </button>
          </div>
        </div>
      </section>
      )}

      {/* Mobile Pane Switcher (< lg) */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-hairline bg-canvas-card p-1 lg:hidden dark:border-gray-800 dark:bg-dark-elevated">
        <button
          type="button"
          onClick={() => setMobilePane('library')}
          className={cn(
            'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition',
            mobilePane === 'library'
              ? 'bg-primary text-white shadow-sm'
              : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
          )}
        >
          <span>Kho lệnh ({visibleCommands.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('editor')}
          className={cn(
            'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition',
            mobilePane === 'editor'
              ? 'bg-primary text-white shadow-sm'
              : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
          )}
        >
          <span>Soạn &amp; Chạy</span>
          {(running || lastRaw) && (
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                running ? 'animate-pulse bg-emerald-400' : 'bg-emerald-500',
              )}
            />
          )}
        </button>
      </div>

      {/* Main Workspace: 3-column IDE split in api-only mode, 2-column in shell/all mode */}
      <div
        className={cn(
          'min-w-0',
          mode === 'api-only'
            ? 'flex flex-col gap-2.5 lg:h-full lg:min-h-0 lg:flex-1 lg:flex-row lg:gap-0 lg:overflow-hidden'
            : 'grid grid-cols-1 gap-3 lg:grid-cols-12',
        )}
      >
        {/* Left Library Column */}
        <aside
          style={mode === 'api-only' ? ({ '--pod-sidebar-w': `${sidebarWidth}px` } as CSSProperties) : undefined}
          className={cn(
            'min-w-0 flex-col gap-2 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-2.5 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90',
            mode === 'api-only'
              ? 'lg:h-full lg:min-h-0 lg:w-[var(--pod-sidebar-w)] lg:shrink-0'
              : 'p-3 lg:col-span-4 xl:col-span-3',
            mobilePane === 'library' ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex min-w-0 rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700/80 dark:bg-dark">
              <button
                type="button"
                onClick={() => {
                  setScopeFilter('personal')
                  useUserPrefsStore.getState().patchPrefs('podApi', { scopeFilter: 'personal' })
                }}
                className={cn(
                  'inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition sm:min-h-0 sm:py-1',
                  scopeFilter === 'personal'
                    ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <User size={12} /> Cá nhân ({personalCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setScopeFilter('shared')
                  useUserPrefsStore.getState().patchPrefs('podApi', { scopeFilter: 'shared' })
                }}
                className={cn(
                  'inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition sm:min-h-0 sm:py-1',
                  scopeFilter === 'shared'
                    ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <Users size={12} /> Chung ({sharedCount})
              </button>
            </div>
            <button
              type="button"
              onClick={() => handleNewDraft()}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-semibold text-ink transition hover:border-primary/50 hover:text-primary sm:h-8 sm:min-h-0 dark:border-gray-700/80 dark:bg-dark dark:text-gray-100"
              title="Tạo lệnh API mới"
            >
              <Plus size={12} /> Mới
            </button>
          </div>

          {mode === 'api-only' && controlledEnvFilter === undefined && (sitCount > 0 || uatCount > 0) && (
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
              {(
                [
                  { id: 'sit', label: `SIT (${sitCount})`, activeClass: 'bg-emerald-600 text-white shadow-sm' },
                  { id: 'uat', label: `UAT (${uatCount})`, activeClass: 'bg-purple-600 text-white shadow-sm' },
                  { id: 'ALL', label: `Tất cả (${scopeCommands.length})`, activeClass: 'bg-primary text-white shadow-sm' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setEnvFilter(opt.id)
                    useUserPrefsStore.getState().patchPrefs('podApi', { envFilter: opt.id })
                  }}
                  className={cn(
                    'inline-flex min-h-[30px] items-center justify-center rounded-lg px-2 text-[10px] font-bold transition',
                    envFilter === opt.id
                      ? opt.activeClass
                      : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {mode === 'api-only' ? (
            <div className="flex items-center gap-1.5">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 dark:border-gray-700/80 dark:bg-dark">
                <Search size={13} className="shrink-0 text-ink-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên, lệnh, nhóm..."
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none dark:text-gray-100"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="text-ink-muted hover:text-ink"
                    title="Xoá tìm kiếm"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <Popover open={filterPopoverOpen} onOpenChange={setFilterPopoverOpen} modal={false}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-canvas text-ink-muted transition hover:border-primary/50 hover:text-primary dark:border-gray-700/80 dark:bg-dark',
                      tokenFilter !== 'ALL' || treeMode === 'caller'
                        ? 'border-amber-500/50 text-amber-600 dark:text-amber-300'
                        : 'border-hairline',
                    )}
                    title="Bộ lọc cây & Token liên kết"
                    aria-label="Bộ lọc cây & Token liên kết"
                  >
                    <SlidersHorizontal size={13} />
                    {(tokenFilter !== 'ALL' || treeMode === 'caller') && (
                      <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                    )}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 space-y-3 p-3">
                  <div className="space-y-1.5">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Nhóm cây thư mục
                    </span>
                    <div className="grid grid-cols-2 rounded-lg border border-hairline bg-canvas p-0.5 text-[11px] dark:border-gray-700 dark:bg-dark">
                      {(
                        [
                          { id: 'source', label: 'Theo Source' },
                          { id: 'caller', label: 'Theo App gọi' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setTreeMode(opt.id)
                            setGroupFilter('ALL')
                            try {
                              window.localStorage.setItem('tool-note:pod-api-tree-mode', opt.id)
                            } catch {
                              // ignore storage errors
                            }
                          }}
                          className={cn(
                            'rounded-md px-2 py-1 font-semibold transition',
                            treeMode === opt.id
                              ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                              : 'text-ink-muted hover:text-ink',
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Lọc theo Token liên kết
                    </span>
                    <CustomSelect
                      size="sm"
                      ariaLabel="Lọc theo Token liên kết"
                      value={tokenFilter}
                      onChange={setTokenFilter}
                      options={tokenFilterOptions}
                      className="w-full min-w-0"
                    />
                  </div>

                  {(tokenFilter !== 'ALL' || treeMode !== 'source') && (
                    <button
                      type="button"
                      onClick={() => {
                        setTokenFilter('ALL')
                        setTreeMode('source')
                        setGroupFilter('ALL')
                      }}
                      className="inline-flex h-7 w-full items-center justify-center rounded-lg border border-hairline bg-canvas text-[11px] font-semibold text-ink-muted hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark"
                    >
                      Đặt lại bộ lọc
                    </button>
                  )}
                </PopoverContent>
              </Popover>

              <button
                type="button"
                onClick={() =>
                  setTreeExpandCtrl((prev) => ({ epoch: prev.epoch + 1, open: !prev.open }))
                }
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/50 hover:text-primary dark:border-gray-700/80 dark:bg-dark"
                title={treeExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
                aria-label={treeExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
              >
                {treeExpandCtrl.open ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-2 sm:py-1.5 dark:border-gray-700 dark:bg-dark">
                <Search size={13} className="shrink-0 text-ink-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên, lệnh, nhóm..."
                  className="min-w-0 flex-1 bg-transparent text-xs outline-none dark:text-gray-100"
                />
              </div>
              {availableGroups.length > 0 &&
                (availableGroups.length > 6 ? (
                  <CustomSelect
                    size="sm"
                    ariaLabel="Lọc theo nhóm API"
                    value={groupFilter}
                    onChange={setGroupFilter}
                    options={[
                      { value: 'ALL', label: `Tất cả nhóm (${envFilteredCommands.length})` },
                      ...availableGroups.map((g) => ({
                        value: g,
                        label: `${g} (${groupCounts.get(g) ?? 0})`,
                      })),
                    ]}
                    className="w-full"
                  />
                ) : (
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setGroupFilter('ALL')}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                        groupFilter === 'ALL'
                          ? 'bg-primary text-white'
                          : 'bg-canvas text-ink-muted hover:text-ink dark:bg-dark',
                      )}
                    >
                      Tất cả
                    </button>
                    {availableGroups.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGroupFilter(g)}
                        className={cn(
                          'rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase transition',
                          groupFilter === g
                            ? 'bg-primary text-white'
                            : 'bg-canvas text-ink-muted hover:text-ink dark:bg-dark',
                        )}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                ))}
            </>
          )}

          {mode === 'api-only' && tokenFilter !== 'ALL' && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-900 dark:text-amber-200">
              <span className="truncate font-semibold">
                <Link2 size={10} className="mr-1 inline" />
                {tokenFilter === '__WITH_TOKEN__'
                  ? 'Đang lọc API có gắn Token'
                  : tokenFilter === '__NO_TOKEN__'
                    ? 'Đang lọc API không Token'
                    : `Đang lọc Token: ${
                        tokenPresetMap.get(tokenFilter)
                          ? formatShortTokenPresetLabel(tokenPresetMap.get(tokenFilter)!)
                          : tokenFilter
                      }`}
              </span>
              <button
                type="button"
                onClick={() => setTokenFilter('ALL')}
                className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 font-semibold hover:bg-amber-500/20"
              >
                <X size={10} /> Bỏ
              </button>
            </div>
          )}

          <div
            className={cn(
              'space-y-1.5 overflow-y-auto pr-0.5',
              mode === 'api-only' ? 'max-h-[60vh] lg:min-h-0 lg:max-h-none lg:flex-1' : 'max-h-[60vh]',
            )}
          >
            {scopeCommands.length === 0 && !search.trim() ? (
              <div className="space-y-3 rounded-xl border border-dashed border-hairline bg-canvas/60 p-3.5 dark:border-gray-700 dark:bg-dark/40">
                <div className="space-y-1 text-xs text-ink-muted">
                  <p className="font-semibold text-ink dark:text-gray-100">
                    Ngăn {scopeFilter === 'shared' ? 'Dùng chung' : 'Cá nhân'} chưa có lệnh nào
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    1. Chọn chế độ <strong>Test API</strong> hoặc <strong>Lệnh Shell</strong><br />
                    2. Dán lệnh &amp; chèn biến <code className="rounded bg-primary/10 px-1 text-primary">{'{{BIẾN}}'}</code><br />
                    3. Bấm <strong>Chạy trên PC</strong> hoặc <strong>Lưu lệnh</strong>
                  </p>
                </div>
                <div className="space-y-1.5 border-t border-hairline/70 pt-2.5 dark:border-gray-700">
                  <p className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-primary">
                    <Sparkles size={11} /> Mẫu dùng thử 1-click
                  </p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {visibleQuickTemplates.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => handleApplyTemplate(tpl)}
                        className="flex min-h-[38px] items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 text-left text-[11px] font-semibold text-ink transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      >
                        <span className="truncate">{tpl.label}</span>
                        <span
                          className={cn(
                            'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                            tpl.kind === 'curl'
                              ? METHOD_BADGE[extractCurlMethod(tpl.command)] || METHOD_BADGE.GET
                              : 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
                          )}
                        >
                          {tpl.kind === 'curl' ? extractCurlMethod(tpl.command) : 'SH'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : filteredList.length === 0 ? (
              <p className="rounded-xl border border-dashed border-hairline p-5 text-center text-xs text-ink-muted dark:border-gray-700">
                Không tìm thấy lệnh phù hợp bộ lọc.
              </p>
            ) : mode === 'api-only' ? (
              <PodApiSourceTreeView
                nodes={treeNodes}
                treeMode={treeMode}
                selectedId={selectedId}
                running={running}
                autoExpandAll={Boolean(search.trim()) || tokenFilter !== 'ALL'}
                expandAllCtrl={treeExpandCtrl}
                tokenPresetMap={tokenPresetMap}
                tokenFilter={tokenFilter}
                effectiveEnvFilter={effectiveEnvFilter}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
                onSelectCommand={(cmd) => loadCommandIntoEditor(cmd)}
                onRunCommand={(cmd) => {
                  loadCommandIntoEditor(cmd)
                  void handleExecute(cmd)
                }}
                onDuplicateCommand={handleDuplicateCommand}
                onTogglePin={(cmd) => void handleTogglePin(cmd)}
                onDeleteCommand={(cmd) => void handleDelete(cmd)}
                onFilterByPresetId={handleFilterByPresetId}
                onCreateInSource={(defaultGroupTag, sourceLabel) =>
                  handleNewDraft(defaultGroupTag, sourceLabel)
                }
                onRenameCommand={(cmd) => void handleRenameCommand(cmd)}
                onCopyExternalCommand={(cmd, fmt) => void handleCopyExternalCommand(fmt, cmd)}
              />
            ) : (
              filteredList.map((cmd) => {
                const method = cmd.kind === 'curl' ? extractCurlMethod(cmd.command) : 'SH'
                const isSelected = selectedId === cmd.id
                const canEditItem =
                  cmd.scope === 'personal'
                    ? cmd.userId === currentUserId
                    : cmd.userId === currentUserId || isAdmin
                let displayName = cmd.name
                if (effectiveEnvFilter !== 'ALL') {
                  displayName = displayName.replace(/^\[(SIT|UAT)\]\s*/i, '')
                }
                if (groupFilter !== 'ALL') {
                  const escGrp = groupFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                  displayName = displayName.replace(new RegExp(`^\\[${escGrp}\\]\\s*`, 'i'), '')
                }
                const isTokEndpoint = cmd.kind === 'curl' && isTokenEndpointCommand(cmd)
                const linkedPreset =
                  cmd.kind === 'curl' && cmd.meta?.tokenPresetId
                    ? tokenPresetMap.get(cmd.meta.tokenPresetId) ?? null
                    : null
                return (
                  <div
                    key={cmd.id}
                    onClick={() => loadCommandIntoEditor(cmd)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setCardCtxMenu({ cmd, x: e.clientX, y: e.clientY })
                    }}
                    className={cn(
                      'group/card flex cursor-pointer flex-col gap-1 rounded-xl border p-2.5 transition',
                      isSelected
                        ? 'border-primary bg-primary/5 dark:bg-primary/10'
                        : 'border-hairline bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark',
                    )}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="flex min-w-0 flex-1 items-start gap-1.5">
                        <span
                          className={cn(
                            'mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                            cmd.kind === 'curl'
                              ? METHOD_BADGE[method] || METHOD_BADGE.GET
                              : 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
                          )}
                        >
                          {method}
                        </span>
                        <span
                          className={cn(
                            'min-w-0 flex-1 break-words text-[12.5px] font-semibold leading-snug text-ink dark:text-gray-100',
                            !isSelected && 'line-clamp-2',
                          )}
                          title={cmd.name}
                        >
                          {displayName}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={running}
                        onClick={(e) => {
                          e.stopPropagation()
                          loadCommandIntoEditor(cmd)
                          void handleExecute(cmd)
                        }}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-500/15 disabled:opacity-40"
                        title="Chạy ngay"
                      >
                        <Play size={13} />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[10px] text-ink-muted">
                      <div className="flex min-w-0 flex-wrap items-center gap-1">
                        {cmd.meta?.targetMode === 'pod' && effectiveEnvFilter === 'ALL' && (
                          <span className="shrink-0 rounded bg-sky-500/15 px-1 py-0 font-mono text-[9px] font-bold uppercase text-sky-700 dark:text-sky-300">
                            POD{cmd.meta.podTarget?.envId ? `·${cmd.meta.podTarget.envId.toUpperCase()}` : ''}
                          </span>
                        )}
                        {groupFilter === 'ALL' && (
                          <span className="shrink-0 rounded bg-canvas-card px-1 py-0 font-semibold text-ink-muted dark:bg-dark-elevated">
                            {cmd.groupTag}
                          </span>
                        )}
                        {isTokEndpoint ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0 font-semibold text-amber-800 dark:text-amber-200">
                            🔑 API Cấp Token
                          </span>
                        ) : linkedPreset ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleFilterByPresetId(linkedPreset.id)
                            }}
                            className={cn(
                              'inline-flex max-w-[190px] items-center gap-0.5 truncate rounded border px-1.5 py-0 font-semibold transition',
                              tokenFilter === linkedPreset.id
                                ? 'border-amber-500 bg-amber-500 text-white'
                                : 'border-amber-500/30 bg-amber-500/10 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200',
                            )}
                            title={`${linkedPreset.name} (${linkedPreset.senderApp} → ${linkedPreset.receiverApp}) — Bấm để lọc các API dùng chung Token này`}
                          >
                            <span className="truncate">🔑 {formatShortTokenPresetLabel(linkedPreset)}</span>
                          </button>
                        ) : null}
                      </div>

                      <div className="ml-auto flex shrink-0 items-center gap-1">
                        {cmd.lastStatus && (
                          <span className={cn('font-mono font-semibold', getStatusClass(cmd.lastStatus))}>
                            {cmd.lastStatus}
                            {cmd.lastDurationMs ? ` · ${cmd.lastDurationMs}ms` : ''}
                          </span>
                        )}
                        <span
                          className={cn(
                            'items-center gap-0.5',
                            isSelected ? 'inline-flex' : 'hidden group-hover/card:inline-flex',
                          )}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDuplicateCommand(cmd)
                            }}
                            className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-muted hover:bg-primary/10 hover:text-primary"
                            title="Nhân bản vào Cá nhân"
                          >
                            <Copy size={11} />
                          </button>
                          {canEditItem && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleTogglePin(cmd)
                                }}
                                className={cn(
                                  'inline-flex h-5 w-5 items-center justify-center rounded hover:text-primary',
                                  cmd.isPinned ? 'text-primary' : 'text-ink-muted',
                                )}
                                title="Ghim"
                              >
                                <Pin size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleDelete(cmd)
                                }}
                                className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-muted hover:text-error"
                                title="Xoá"
                              >
                                <Trash2 size={11} />
                              </button>
                            </>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </aside>

        {mode === 'api-only' && (
          <div
            onPointerDown={handleStartSidebarResize}
            title="Kéo để thay đổi độ rộng danh sách API"
            className="hidden w-2.5 shrink-0 cursor-col-resize items-center justify-center transition hover:bg-primary/10 active:bg-primary/20 lg:flex"
          >
            <div className="h-12 w-0.5 rounded-full bg-hairline dark:bg-gray-700" />
          </div>
        )}

        {/* Center Request + Right Response Area */}
        <section
          className={cn(
            'min-w-0 gap-2.5',
            mode === 'api-only'
              ? isSideBySide
                ? 'flex-col lg:h-full lg:min-h-0 lg:flex-1 lg:flex-row lg:overflow-hidden'
                : 'flex-col lg:h-full lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-0.5'
              : 'flex-col gap-3 lg:col-span-8 xl:col-span-9',
            mobilePane === 'editor' ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div
            className={cn(
              'rounded-2xl border border-hairline/80 bg-canvas-card/90 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90',
              isSideBySide
                ? 'flex min-w-0 flex-1 flex-col overflow-hidden lg:h-full lg:min-h-0'
                : 'space-y-3 p-3.5 sm:p-4',
            )}
          >
            {/* Top Bar: in api-only mode, clean Title + Metadata Popover + Save + More menu */}
            {mode === 'api-only' ? (
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline/70 px-3 py-2 dark:border-gray-800">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Tên lệnh API (vd: [SIT] Lấy thông tin...)"
                    aria-label="Tên lệnh API"
                    className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-semibold text-ink outline-none transition hover:border-hairline focus:border-primary/60 focus:bg-canvas dark:text-gray-100 dark:hover:border-gray-700 dark:focus:bg-dark"
                  />

                  <Popover open={metaPopoverOpen} onOpenChange={setMetaPopoverOpen} modal={false}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-medium text-ink-muted transition hover:border-primary/50 hover:text-ink dark:border-gray-700/80 dark:bg-dark dark:hover:text-gray-100"
                        title="Sửa Nhóm / Tag & Ngăn lưu"
                      >
                        <span className="max-w-[90px] truncate font-mono font-semibold uppercase">
                          {draftGroup || 'API'}
                        </span>
                        <span className="opacity-50">·</span>
                        <span>{draftScope === 'shared' ? 'Chung' : 'Cá nhân'}</span>
                        <ChevronDown size={10} className="shrink-0 opacity-70" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-72 space-y-2.5 p-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Nhóm / Tag
                        </span>
                        <input
                          type="text"
                          list="shell-group-suggestions"
                          value={draftGroup}
                          onChange={(e) => setDraftGroup(e.target.value.toUpperCase())}
                          placeholder="API, K8S..."
                          className="h-8 rounded-lg border border-hairline bg-canvas px-2.5 text-xs uppercase outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                        />
                        <datalist id="shell-group-suggestions">
                          {groupSuggestions.map((g) => (
                            <option key={g} value={g} />
                          ))}
                        </datalist>
                      </label>

                      <div className="flex flex-col gap-1">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Ngăn lưu
                        </span>
                        <CustomSelect
                          size="sm"
                          ariaLabel="Ngăn lưu lệnh"
                          value={draftScope}
                          onChange={(v) => setDraftScope(v === 'shared' ? 'shared' : 'personal')}
                          options={[
                            { value: 'personal', label: 'Cá nhân' },
                            { value: 'shared', label: 'Dùng chung (team)' },
                          ]}
                          className="w-full"
                        />
                      </div>

                      <div className="space-y-1 border-t border-hairline/70 pt-2 text-[10px] text-ink-muted dark:border-gray-800">
                        <p>
                          Phím tắt: <code className="rounded bg-canvas px-1 dark:bg-dark">Ctrl+Enter</code> chạy ·{' '}
                          <code className="rounded bg-canvas px-1 dark:bg-dark">Ctrl+S</code> lưu
                        </p>
                        {selectedCmd && (
                          <p className="truncate font-mono" title={selectedCmd.id}>
                            ID: {selectedCmd.id}
                          </p>
                        )}
                      </div>

                      {selectedCmd && canModifySelected && (
                        <button
                          type="button"
                          onClick={() => {
                            setMetaPopoverOpen(false)
                            void handleDelete(selectedCmd)
                          }}
                          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/5 text-xs font-semibold text-red-600 transition hover:bg-red-500/15 dark:text-red-400"
                        >
                          <Trash2 size={12} /> Xoá API này...
                        </button>
                      )}
                    </PopoverContent>
                  </Popover>

                  {selectedCmd && !canModifySelected && (
                    <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                      Chỉ xem
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={saving || !draftCommand.trim()}
                    onClick={() => void handleSave(Boolean(selectedCmd && !canModifySelected))}
                    className={cn(
                      'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition disabled:opacity-45',
                      isDirty
                        ? 'border-primary/50 bg-primary/10 text-primary hover:bg-primary hover:text-white'
                        : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700/80 dark:bg-dark dark:text-gray-200',
                    )}
                    title={selectedCmd && !canModifySelected ? 'Lưu bản sao vào Cá nhân (Ctrl+S)' : 'Lưu thay đổi (Ctrl+S)'}
                  >
                    {saving ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : isDirty ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                    ) : (
                      <Save size={12} />
                    )}
                    <span>
                      {selectedCmd && !canModifySelected
                        ? 'Lưu bản sao'
                        : selectedCmd
                          ? 'Lưu'
                          : 'Lưu mới'}
                    </span>
                  </button>

                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/50 hover:text-ink dark:border-gray-700/80 dark:bg-dark dark:hover:text-gray-100"
                        title="Thêm thao tác"
                        aria-label="Thêm thao tác"
                      >
                        <MoreHorizontal size={14} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56">
                      <DropdownMenuItem
                        disabled={!draftCommand.trim() || copyingExternalFmt !== null}
                        onSelect={() => void handleCopyExternalCommand('curl')}
                      >
                        <Copy size={13} className="text-ink-muted" />
                        <span>Copy cURL (đủ value)</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={!draftCommand.trim() || copyingExternalFmt !== null}
                        onSelect={() => void handleCopyExternalCommand('wget')}
                      >
                        <TerminalIcon size={13} className="text-ink-muted" />
                        <span>Copy wget (BusyBox)</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void pasteCurlFnRef.current?.()}>
                        <ClipboardPaste size={13} className="text-ink-muted" />
                        <span>Dán cURL từ clipboard</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => handleNewDraft()}>
                        <Plus size={13} className="text-ink-muted" />
                        <span>Tạo API mới</span>
                      </DropdownMenuItem>
                      {selectedCmd && (
                        <DropdownMenuItem onSelect={() => void handleSave(true)}>
                          <Copy size={13} className="text-ink-muted" />
                          <span>Lưu bản sao vào Cá nhân</span>
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem onSelect={() => setRequestTab('curl')}>
                        <Code2 size={13} className="text-ink-muted" />
                        <span>Mở tab cURL gốc &amp; biến</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={onGoToEnvTab}>
                        <Variable size={13} className="text-ink-muted" />
                        <span>Quản lý Env →</span>
                      </DropdownMenuItem>
                      {selectedCmd && canModifySelected && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => void handleDelete(selectedCmd)}
                            className="text-red-600 focus:bg-red-500/10 focus:text-red-600 dark:text-red-400"
                          >
                            <Trash2 size={13} />
                            <span>Xoá API này...</span>
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/60 pb-2 dark:border-gray-800">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-ink dark:text-gray-100">
                    {selectedCmd ? `Đang sửa: ${selectedCmd.name}` : 'Tạo lệnh mới'}
                  </span>
                  {selectedCmd && !canModifySelected && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                      Chỉ xem · Lệnh dùng chung của {selectedCmd.ownerName || 'đồng nghiệp'}
                    </span>
                  )}
                </div>
                {selectedCmd && (
                  <button
                    type="button"
                    onClick={() => handleNewDraft()}
                    className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-semibold text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark"
                  >
                    <Plus size={12} /> Lệnh mới
                  </button>
                )}
              </div>
            )}

            <div className={cn('space-y-2.5', isSideBySide && 'flex min-h-0 flex-1 flex-col overflow-y-auto p-3')}>

            {/* Labeled metadata inputs (only shown outside api-only mode; api-only uses inline header + Popover) */}
            {mode !== 'api-only' && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <label className="flex flex-col gap-1 sm:col-span-6">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Tên lệnh
                  </span>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder={
                      draftKind === 'curl'
                        ? 'VD: Login SIT, Lấy thông tin user...'
                        : 'VD: Kiểm tra pod SIT, Git status...'
                    }
                    className="min-h-[38px] rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-semibold outline-none focus:border-primary sm:min-h-0 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                </label>

                <label className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Nhóm / Tag
                  </span>
                  <input
                    type="text"
                    list="shell-group-suggestions"
                    value={draftGroup}
                    onChange={(e) => setDraftGroup(e.target.value.toUpperCase())}
                    placeholder="API, K8S..."
                    className="min-h-[38px] rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs uppercase outline-none focus:border-primary sm:min-h-0 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  <datalist id="shell-group-suggestions">
                    {groupSuggestions.map((g) => (
                      <option key={g} value={g} />
                    ))}
                  </datalist>
                </label>

                <div className="flex flex-col gap-1 sm:col-span-3">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Ngăn lưu
                  </span>
                  <CustomSelect
                    size="sm"
                    ariaLabel="Ngăn lưu lệnh"
                    value={draftScope}
                    onChange={(v) => setDraftScope(v === 'shared' ? 'shared' : 'personal')}
                    options={[
                      { value: 'personal', label: 'Cá nhân' },
                      { value: 'shared', label: 'Dùng chung (team)' },
                    ]}
                    className="w-full"
                  />
                </div>
              </div>
            )}

            {/* Adaptive Command Editor */}
            {mode === 'api-only' && draftKind === 'curl' ? (
              <StructuredHttpParamsEditor
                layout="tabbed"
                activeTab={requestTab}
                onActiveTabChange={setRequestTab}
                hidePasteButton
                command={draftCommand}
                onChangeCommand={setDraftCommand}
                onSwitchToRawMode={() => setRequestTab('curl')}
                onRegisterInsertTarget={(fn) => {
                  structuredInsertRef.current = fn
                }}
                onParseClipboardCurlRef={(fn) => {
                  pasteCurlFnRef.current = fn
                }}
                hasAuthConfigured={Boolean(selectedTokenPreset)}
                urlRightSlot={
                  running ? (
                    <button
                      type="button"
                      onClick={handleStopRun}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-red-700"
                    >
                      <Square size={11} className="fill-current" />
                      <span>Dừng</span>
                    </button>
                  ) : !hasActiveTarget ? (
                    <button
                      type="button"
                      onClick={handleTargetClick}
                      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-amber-700"
                    >
                      <Wifi size={12} />
                      <span>{isMobileMode || onlineAgents.length > 0 ? 'Chọn PC' : 'Kết nối'}</span>
                    </button>
                  ) : (
                    <div className="inline-flex h-9 overflow-hidden rounded-xl shadow-sm">
                      <button
                        type="button"
                        disabled={!draftCommand.trim()}
                        onClick={() => void handleExecute()}
                        title="Chạy (Ctrl+Enter)"
                        className={cn(
                          'inline-flex h-full items-center gap-1.5 px-3.5 text-xs font-semibold text-white transition disabled:opacity-45',
                          targetMode === 'pod'
                            ? 'bg-sky-600 hover:bg-sky-700'
                            : 'bg-emerald-600 hover:bg-emerald-700',
                        )}
                      >
                        <Play size={12} />
                        <span>{targetMode === 'pod' ? 'Chạy Pod' : 'Chạy PC'}</span>
                      </button>
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label="Chọn đích thực thi"
                            className={cn(
                              'inline-flex h-full w-6 items-center justify-center border-l border-white/25 text-white transition',
                              targetMode === 'pod'
                                ? 'bg-sky-600 hover:bg-sky-700'
                                : 'bg-emerald-600 hover:bg-emerald-700',
                            )}
                          >
                            <ChevronDown size={12} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuLabel>Đích thực thi</DropdownMenuLabel>
                          <DropdownMenuCheckboxItem
                            checked={targetMode === 'pod'}
                            onCheckedChange={() => setTargetMode('pod')}
                          >
                            Chạy trong Pod K8s
                          </DropdownMenuCheckboxItem>
                          <DropdownMenuCheckboxItem
                            checked={targetMode === 'pc'}
                            onCheckedChange={() => setTargetMode('pc')}
                          >
                            Chạy từ Máy PC Agent
                          </DropdownMenuCheckboxItem>
                          {selectedTokenPreset && cachedTokenInfo && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onSelect={() => {
                                  tokenCacheRef.current.delete(getTokenCacheKey(selectedTokenPreset))
                                  setTokenCacheVersion((n) => n + 1)
                                  void handleExecute()
                                }}
                              >
                                <RefreshCw size={12} className="text-ink-muted" />
                                <span>Chạy lại (xoá cache Token)</span>
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )
                }
                belowUrlSlot={
                  <div className="space-y-1.5">
                    {returnToCommand && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-800 dark:text-sky-200">
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                          <Link2 size={12} className="shrink-0 text-sky-500" />
                          <span className="truncate">
                            Đang xem API Token từ: <strong>{returnToCommand.name}</strong>
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            handleJumpToCommand(returnToCommand, false)
                            setReturnToCmdId(null)
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-sky-700"
                        >
                          <ArrowLeft size={10} /> Quay lại
                        </button>
                      </div>
                    )}

                    {/* Slim 1-line Pod + Auth Context Strip */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {targetMode === 'pod' ? (
                        <PodApiTargetBar
                          variant="pill"
                          activeTemplateId={activeTemplateId}
                          activeTemplateTitle={activeTemplateTitle}
                          allTemplateOptions={allTemplateOptions}
                          cloudK8sConfigs={cloudK8sConfigs}
                          localK8sConfigs={localK8sConfigs}
                          transport={k8sTransport}
                          needsAgentUpgrade={needsPodAgentUpgrade}
                          onUpgradeAgent={() => onUpgradeAgent?.()}
                          onOpenK8sSetup={onOpenK8sSetup}
                          value={podTarget}
                          onChange={setPodTarget}
                          onResolvedPodChange={setResolvedPodName}
                          onInsertUrlHint={(prefix) => {
                            if (!draftCommand.trim()) {
                              setDraftCommand(`curl -X GET "${prefix}actuator/health"`)
                            } else {
                              void navigator.clipboard
                                .writeText(prefix)
                                .then(() => toast.success(`Đã copy ${prefix}`))
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setRequestTab('curl')}
                          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2 text-[11px] font-medium text-ink-body transition hover:border-emerald-500/50 dark:border-gray-700/80 dark:bg-dark dark:text-gray-200"
                          title="Đang chạy trực tiếp từ PC Agent — bấm để xem thư mục chạy"
                        >
                          <Monitor size={12} className="shrink-0 text-emerald-500" />
                          <span>Đích: PC</span>
                        </button>
                      )}

                      {/* Auth Quick Popover Pill */}
                      <Popover
                        open={authQuickPopoverOpen}
                        onOpenChange={setAuthQuickPopoverOpen}
                        modal={false}
                      >
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className={cn(
                              'inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition',
                              selectedTokenPreset && !selectedTokenPreset.hasSecret
                                ? 'border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                                : 'border-hairline bg-canvas text-ink-body hover:border-amber-500/50 dark:border-gray-700/80 dark:bg-dark dark:text-gray-200',
                            )}
                            title={
                              selectedTokenPreset
                                ? `${selectedTokenPreset.name} (${selectedTokenPreset.senderApp} → ${selectedTokenPreset.receiverApp})`
                                : 'Chọn IAM Token liên kết cho API này'
                            }
                          >
                            <KeyRound size={12} className="shrink-0 text-amber-500" />
                            <span className="truncate font-mono text-[10.5px] font-semibold">
                              {selectedTokenPreset
                                ? `${selectedTokenPreset.senderApp || '?'} → ${selectedTokenPreset.receiverApp || '?'}`
                                : suggestedPresets.length > 0
                                  ? `Gợi ý ${suggestedPresets.length} Token`
                                  : 'Không Token'}
                            </span>
                            {selectedTokenPreset && (
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 shrink-0 rounded-full',
                                  cachedTokenInfo
                                    ? 'bg-emerald-500'
                                    : selectedTokenPreset.hasSecret
                                      ? 'bg-sky-400'
                                      : 'bg-amber-500',
                                )}
                              />
                            )}
                            <ChevronDown size={11} className="shrink-0 text-ink-muted" />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-80 space-y-2.5 p-3">
                          <div className="space-y-1.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                              Token liên kết
                            </span>
                            <CustomSelect
                              size="sm"
                              ariaLabel="Chọn cấu hình Get Token"
                              value={selectedTokenPresetId}
                              onChange={(val) => {
                                if (val === '__new__') {
                                  setAuthQuickPopoverOpen(false)
                                  onOpenAuthConfigTab?.({
                                    createNew: true,
                                    preferredEnv:
                                      targetMode === 'pod'
                                        ? podTarget.envId
                                        : envFilter !== 'ALL'
                                          ? envFilter
                                          : '',
                                  })
                                  return
                                }
                                void handleSelectAndPersistTokenPreset(val)
                              }}
                              options={[
                                { value: '', label: 'Không dùng Auto Token' },
                                ...tokenPresets.map((p) => ({
                                  value: p.id,
                                  label: `${p.name} (${p.senderApp || '?'} → ${p.receiverApp || '?'})`,
                                })),
                                { value: '__new__', label: '+ Tạo cấu hình Get Token mới' },
                              ]}
                              className="w-full"
                            />
                          </div>

                          {selectedTokenPreset ? (
                            <>
                              <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-hairline/70 bg-canvas-card px-2.5 py-1.5 text-[10.5px] dark:border-gray-800 dark:bg-dark">
                                <span className="truncate font-mono text-ink-muted">
                                  {cachedTokenInfo ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                      <CheckCircle2 size={11} /> {cachedTokenInfo.tokenPreview}
                                    </span>
                                  ) : selectedTokenPreset.hasSecret ? (
                                    'Sẵn sàng tự lấy khi chạy'
                                  ) : (
                                    <span className="text-amber-600 dark:text-amber-300">
                                      Thiếu Secret!
                                    </span>
                                  )}
                                </span>
                                {cachedTokenInfo && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      tokenCacheRef.current.delete(
                                        getTokenCacheKey(selectedTokenPreset),
                                      )
                                      setTokenCacheVersion((n) => n + 1)
                                      toast.success('Đã xoá cache token.')
                                    }}
                                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted hover:bg-canvas hover:text-primary dark:hover:bg-dark-elevated"
                                    title="Xoá cache token"
                                  >
                                    <RefreshCw size={10} /> Làm mới
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-2 gap-1.5">
                                <button
                                  type="button"
                                  disabled={testingToken || !selectedTokenPreset.config?.url?.trim()}
                                  onClick={() => {
                                    setAuthQuickPopoverOpen(false)
                                    void handleTestGetToken({
                                      id: selectedTokenPreset.id,
                                      scope: selectedTokenPreset.scope,
                                      name: selectedTokenPreset.name,
                                      senderApp: selectedTokenPreset.senderApp,
                                      receiverApp: selectedTokenPreset.receiverApp,
                                      secret: selectedTokenPreset.secret || '',
                                      config: selectedTokenPreset.config,
                                    })
                                  }}
                                  className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas text-[11px] font-semibold text-ink-body hover:border-sky-500/50 hover:text-sky-600 disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                                >
                                  {testingToken ? (
                                    <Loader2 size={11} className="animate-spin" />
                                  ) : (
                                    <Zap size={11} />
                                  )}
                                  <span>Test Token</span>
                                </button>
                                {linkedCommandsByPresetId.get(selectedTokenPreset.id)?.length ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAuthQuickPopoverOpen(false)
                                      handleFilterByPresetId(selectedTokenPreset.id)
                                    }}
                                    className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas text-[11px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                                  >
                                    <Link2 size={11} />
                                    <span>
                                      {linkedCommandsByPresetId.get(selectedTokenPreset.id)?.length} API
                                    </span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAuthQuickPopoverOpen(false)
                                      setRequestTab('auth')
                                    }}
                                    className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas text-[11px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                                  >
                                    <span>Mở tab Auth</span>
                                  </button>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline/70 pt-2 text-[11px] dark:border-gray-800">
                                {matchedTokenEndpointCommand &&
                                  matchedTokenEndpointCommand.id !== selectedCmd?.id && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setAuthQuickPopoverOpen(false)
                                        handleJumpToCommand(matchedTokenEndpointCommand, true)
                                      }}
                                      className="inline-flex items-center gap-1 font-medium text-sky-600 hover:underline dark:text-sky-400"
                                    >
                                      <ArrowUpRight size={11} /> API Token gốc
                                    </button>
                                  )}
                                {onOpenAuthConfigTab && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAuthQuickPopoverOpen(false)
                                      onOpenAuthConfigTab({
                                        presetId: selectedTokenPreset.id,
                                        preferredEnv:
                                          targetMode === 'pod'
                                            ? podTarget.envId
                                            : envFilter !== 'ALL'
                                              ? envFilter
                                              : '',
                                      })
                                    }}
                                    className="ml-auto inline-flex items-center gap-1 font-medium text-ink-muted hover:text-primary"
                                  >
                                    <Settings2 size={11} /> Cấu hình Authen →
                                  </button>
                                )}
                              </div>
                            </>
                          ) : suggestedPresets.length > 0 ? (
                            <div className="space-y-1">
                              <span className="text-[10px] font-semibold text-ink-muted">
                                Gợi ý nhanh:
                              </span>
                              <div className="flex flex-wrap gap-1">
                                {suggestedPresets.map((p) => (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                      void handleSelectAndPersistTokenPreset(p.id)
                                      setAuthQuickPopoverOpen(false)
                                    }}
                                    className="rounded-md border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-semibold text-ink hover:border-amber-500/60 hover:text-amber-700 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                                  >
                                    + {formatShortTokenPresetLabel(p)}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </PopoverContent>
                      </Popover>
                    </div>

                    {resolvedPreview.missingVars.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">
                        <div className="flex min-w-0 items-center gap-2">
                          <AlertTriangle size={13} className="shrink-0" />
                          <span className="break-words text-[11px]">
                            Biến chưa khai báo:{' '}
                            <code className="font-mono font-semibold">
                              {resolvedPreview.missingVars.map((v) => `{{${v}}}`).join(', ')}
                            </code>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={onGoToEnvTab}
                          className="shrink-0 rounded-md bg-amber-600 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-amber-700"
                        >
                          Mở Env
                        </button>
                      </div>
                    )}
                  </div>
                }
                authTabSlot={
                  <ApiTokenPresetBar
                    variant="panel"
                    hideReturnBanner
                    presets={tokenPresets}
                    preferredEnvId={targetMode === 'pod' ? podTarget.envId : envFilter !== 'ALL' ? envFilter : ''}
                    currentUserId={currentUserId}
                    isAdmin={isAdmin}
                    selectedPresetId={selectedTokenPresetId}
                    onSelectPresetId={(id) => void handleSelectAndPersistTokenPreset(id)}
                    onPresetsChange={(next) => onTokenPresetsChange?.(next)}
                    cachedTokenInfo={cachedTokenInfo}
                    testingToken={testingToken}
                    onTestGetToken={(draftPreset) => void handleTestGetToken(draftPreset)}
                    onClearCachedToken={() => {
                      if (selectedTokenPreset) {
                        tokenCacheRef.current.delete(getTokenCacheKey(selectedTokenPreset))
                        setTokenCacheVersion((n) => n + 1)
                        toast.success('Đã xoá cache token — lần chạy tới sẽ gọi lại API Get Token.')
                      }
                    }}
                    isPodMode={targetMode === 'pod'}
                    linkedCommandsByPresetId={linkedCommandsByPresetId}
                    currentCommandId={selectedCmd?.id ?? null}
                    isCurrentTokenEndpoint={isCurrentTokenEndpoint}
                    tokenEndpointCommand={matchedTokenEndpointCommand}
                    suggestedPresets={suggestedPresets}
                    returnToCommand={returnToCommand}
                    onClearReturnToCommand={() => setReturnToCmdId(null)}
                    onJumpToCommand={handleJumpToCommand}
                    onFilterByPresetId={handleFilterByPresetId}
                    onOpenAuthConfigTab={onOpenAuthConfigTab}
                  />
                }
                rawCurlSlot={
                  <textarea
                    ref={textareaRef}
                    rows={8}
                    value={draftCommand}
                    onChange={(e) => handleRawCommandChange(e.target.value)}
                    placeholder={
                      'Dán cURL từ DevTools / Postman hoặc gõ vào đây:\ncurl -X POST "{{API_URL}}/auth/login" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"user":"demo"}\''
                    }
                    className="w-full rounded-xl border border-hairline bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-primary dark:border-gray-700"
                  />
                }
                extraOptionsSlot={
                  <div className="space-y-2.5">
                    {targetMode !== 'pod' && (
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          onClick={() => setShowApiCwd((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200"
                        >
                          {showApiCwd ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <FolderOpen size={12} />
                          <span>Thư mục chạy trên PC: {activeCwdLabel}</span>
                        </button>
                        {showApiCwd && (
                          <div className="flex flex-wrap items-center gap-2">
                            <CustomSelect
                              size="sm"
                              ariaLabel="Thư mục chạy lệnh"
                              value={draftCwd}
                              onChange={setDraftCwd}
                              options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
                              className="min-w-[200px] max-w-full"
                            />
                            {draftCwd && (
                              <code className="truncate font-mono text-[11px] text-ink-muted" title={draftCwd}>
                                {draftCwd}
                              </code>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {varMetaList.length > 0 && (
                      <div className="rounded-xl border border-hairline/70 bg-canvas/50 dark:border-gray-800 dark:bg-dark/40">
                        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setVarsExpanded((v) => {
                                const next = !v
                                useUserPrefsStore.getState().patchPrefs('podApi', { varsExpanded: next })
                                return next
                              })
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-ink dark:hover:text-gray-200"
                          >
                            {varsExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            <Variable size={12} className="text-primary" />
                            <span>
                              Chèn biến {'{{...}}'} ({filteredVars.length}
                              {filteredVars.length !== varMetaList.length ? `/${varMetaList.length}` : ''})
                            </span>
                          </button>
                          <div className="flex items-center gap-2">
                            {varsExpanded && (activeEnvForVars === 'sit' || activeEnvForVars === 'uat') && (
                              <button
                                type="button"
                                onClick={() => setShowAllEnvVars((v) => !v)}
                                className="text-[10px] font-medium text-ink-muted hover:text-primary"
                              >
                                {showAllEnvVars ? `Chỉ ${activeEnvForVars.toUpperCase()}` : 'Hiện cả SIT+UAT'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={onGoToEnvTab}
                              className="text-[10px] font-semibold text-primary hover:underline"
                            >
                              Quản lý Env →
                            </button>
                          </div>
                        </div>

                        {varsExpanded && (
                          <div className="space-y-1.5 border-t border-hairline/60 px-2.5 pb-2.5 pt-2 dark:border-gray-800">
                            {varCounts.template > 0 || varCounts.path > 0 ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {(
                                  [
                                    { id: 'all', label: `Tất cả (${varCounts.all})` },
                                    { id: 'shared', label: `Env chung (${varCounts.shared})` },
                                    { id: 'template', label: `Template (${varCounts.template})` },
                                    { id: 'path', label: `Đường dẫn (${varCounts.path})` },
                                  ] as const
                                ).map((t) => (
                                  <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setVarTab(t.id)}
                                    className={cn(
                                      'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                                      varTab === t.id
                                        ? 'bg-primary text-white'
                                        : 'text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated',
                                    )}
                                  >
                                    {t.label}
                                  </button>
                                ))}
                              </div>
                            ) : null}

                            <div className="flex max-h-28 flex-wrap items-center gap-1 overflow-y-auto pr-0.5">
                              {filteredVars.length === 0 ? (
                                <span className="text-[11px] text-ink-muted">Không có biến trong nhóm này.</span>
                              ) : (
                                filteredVars.map((meta) => (
                                  <button
                                    key={meta.key}
                                    type="button"
                                    onClick={() => handleInsertVarAtCursor(meta.key)}
                                    title={
                                      meta.isSecret
                                        ? `${meta.key} = •••••• (Secret · ${meta.source})`
                                        : `${meta.key} = ${meta.value || '(trống)'} (${meta.source})`
                                    }
                                    className={cn(
                                      'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition',
                                      meta.isSecret
                                        ? 'bg-amber-500/15 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200'
                                        : meta.source === 'path'
                                          ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300'
                                          : meta.source === 'template'
                                            ? 'bg-sky-500/15 text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300'
                                            : 'bg-primary/10 text-primary hover:bg-primary hover:text-white',
                                    )}
                                  >
                                    {`{{${meta.key}}}`}
                                  </button>
                                ))
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {draftCommand.trim() && (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setShowPreview((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200"
                          >
                            {showPreview ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            <Eye size={12} />
                            <span>Xem trước lệnh thực tế sau khi thay biến</span>
                          </button>

                          {showPreview && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              <div className="inline-flex rounded-md border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
                                {(['curl', 'wget'] as const).map((fmt) => (
                                  <button
                                    key={fmt}
                                    type="button"
                                    onClick={() => setPreviewHttpFmt(fmt)}
                                    className={cn(
                                      'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                                      previewHttpFmt === fmt
                                        ? 'bg-primary text-white'
                                        : 'text-ink-muted hover:text-ink',
                                    )}
                                  >
                                    {fmt === 'curl' ? 'cURL' : 'wget'}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={() => setRevealPreviewValues((v) => !v)}
                                className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark"
                              >
                                {revealPreviewValues ? <EyeOff size={10} /> : <Eye size={10} />}
                                <span>{revealPreviewValues ? 'Ẩn Secret' : 'Hiện đủ'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                        {showPreview && (
                          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-hairline bg-[#0d1117] p-2.5 font-mono text-[11px] text-emerald-300 dark:border-gray-700">
                            {externalPreviewInfo?.text || resolvedPreview.previewCommand}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                }
              />
            ) : draftKind === 'curl' ? (
              <div className="space-y-2.5">
                {mode !== 'api-only' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
                        <button
                          type="button"
                          onClick={() => setTargetMode('pc')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                            targetMode === 'pc' ? 'bg-emerald-600 text-white' : 'text-ink-muted hover:text-ink',
                          )}
                        >
                          <Monitor size={12} /> Gọi từ PC
                        </button>
                        <button
                          type="button"
                          onClick={() => setTargetMode('pod')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                            targetMode === 'pod' ? 'bg-sky-600 text-white' : 'text-ink-muted hover:text-ink',
                          )}
                        >
                          <Server size={12} /> Trong Pod K8s
                        </button>
                      </div>

                      <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
                        <button
                          type="button"
                          onClick={() => setCurlInputMode('form')}
                          className={cn(
                            'rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                            curlInputMode === 'form' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
                          )}
                        >
                          Key-Value
                        </button>
                        <button
                          type="button"
                          onClick={() => setCurlInputMode('raw')}
                          className={cn(
                            'rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                            curlInputMode === 'raw' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
                          )}
                        >
                          cURL gốc
                        </button>
                      </div>
                    </div>

                    {curlSummary && (
                      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                        <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-canvas px-2.5 py-1 dark:bg-dark">
                          <span
                            className={cn(
                              'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold',
                              METHOD_BADGE[curlSummary.method] || METHOD_BADGE.GET,
                            )}
                          >
                            {curlSummary.method}
                          </span>
                          <span className="truncate font-mono text-[11px] text-ink-muted">
                            {curlSummary.url || '(chưa có URL)'}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={!draftCommand.trim() || copyingExternalFmt !== null}
                          onClick={() => void handleCopyExternalCommand('curl')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 text-[10px] font-semibold text-ink-body hover:border-emerald-500/50 hover:text-emerald-700 disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                          title="Copy cURL đầy đủ (đã thay biến, param & Token)"
                        >
                          {copiedExternalFmt === 'curl' ? (
                            <Check size={11} className="text-emerald-500" />
                          ) : (
                            <Copy size={11} />
                          )}
                          <span>Copy cURL</span>
                        </button>
                        <button
                          type="button"
                          disabled={!draftCommand.trim() || copyingExternalFmt !== null}
                          onClick={() => void handleCopyExternalCommand('wget')}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 text-[10px] font-semibold text-ink-body hover:border-sky-500/50 hover:text-sky-700 disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                          title="Copy wget đầy đủ (đã thay biến, param & Token)"
                        >
                          {copiedExternalFmt === 'wget' ? (
                            <Check size={11} className="text-emerald-500" />
                          ) : (
                            <Copy size={11} />
                          )}
                          <span>Copy wget</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  curlSummary && (
                    <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-hairline/70 bg-canvas px-2.5 py-1 dark:border-gray-800 dark:bg-dark">
                      <span
                        className={cn(
                          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold',
                          METHOD_BADGE[curlSummary.method] || METHOD_BADGE.GET,
                        )}
                      >
                        {curlSummary.method}
                      </span>
                      <span className="truncate font-mono text-[11px] text-ink-muted" title={curlSummary.url || undefined}>
                        {curlSummary.url || '(chưa có URL)'}
                      </span>
                    </div>
                  )
                )}

                {targetMode === 'pod' && (
                  <PodApiTargetBar
                    activeTemplateId={activeTemplateId}
                    activeTemplateTitle={activeTemplateTitle}
                    allTemplateOptions={allTemplateOptions}
                    cloudK8sConfigs={cloudK8sConfigs}
                    localK8sConfigs={localK8sConfigs}
                    transport={k8sTransport}
                    needsAgentUpgrade={needsPodAgentUpgrade}
                    onUpgradeAgent={() => onUpgradeAgent?.()}
                    onOpenK8sSetup={onOpenK8sSetup}
                    value={podTarget}
                    onChange={setPodTarget}
                    onResolvedPodChange={setResolvedPodName}
                    onInsertUrlHint={(prefix) => {
                      if (!draftCommand.trim()) {
                        setDraftCommand(`curl -X GET "${prefix}actuator/health"`)
                      } else {
                        void navigator.clipboard
                          .writeText(prefix)
                          .then(() => toast.success(`Đã copy ${prefix}`))
                      }
                    }}
                  />
                )}

                <ApiTokenPresetBar
                  presets={tokenPresets}
                  preferredEnvId={targetMode === 'pod' ? podTarget.envId : envFilter !== 'ALL' ? envFilter : ''}
                  currentUserId={currentUserId}
                  isAdmin={isAdmin}
                  selectedPresetId={selectedTokenPresetId}
                  onSelectPresetId={(id) => void handleSelectAndPersistTokenPreset(id)}
                  onPresetsChange={(next) => onTokenPresetsChange?.(next)}
                  cachedTokenInfo={cachedTokenInfo}
                  testingToken={testingToken}
                  onTestGetToken={(draftPreset) => void handleTestGetToken(draftPreset)}
                  onClearCachedToken={() => {
                    if (selectedTokenPreset) {
                      tokenCacheRef.current.delete(getTokenCacheKey(selectedTokenPreset))
                      setTokenCacheVersion((n) => n + 1)
                      toast.success('Đã xoá cache token — lần chạy tới sẽ gọi lại API Get Token.')
                    }
                  }}
                  isPodMode={targetMode === 'pod'}
                  linkedCommandsByPresetId={linkedCommandsByPresetId}
                  currentCommandId={selectedCmd?.id ?? null}
                  isCurrentTokenEndpoint={isCurrentTokenEndpoint}
                  tokenEndpointCommand={matchedTokenEndpointCommand}
                  suggestedPresets={suggestedPresets}
                  returnToCommand={returnToCommand}
                  onClearReturnToCommand={() => setReturnToCmdId(null)}
                  onJumpToCommand={handleJumpToCommand}
                  onFilterByPresetId={handleFilterByPresetId}
                  onOpenAuthConfigTab={onOpenAuthConfigTab}
                />

                {curlInputMode === 'raw' ? (
                  <div className="space-y-1.5">
                    {draftCommand.trim() && (
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            setCurlInputMode('form')
                            useUserPrefsStore.getState().patchPrefs('podApi', { curlInputMode: 'form' })
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-primary/35 bg-primary/10 px-2 py-0.5 text-[10.5px] font-semibold text-primary hover:bg-primary hover:text-white"
                        >
                          <Sparkles size={11} /> Mở dạng Bảng Key-Value (sửa nhanh Param) →
                        </button>
                      </div>
                    )}
                    <textarea
                      ref={textareaRef}
                      rows={mode === 'api-only' ? 8 : 6}
                      value={draftCommand}
                      onChange={(e) => handleRawCommandChange(e.target.value)}
                      placeholder={
                        'Ví dụ (hiện đang trống — dán cURL từ DevTools / Postman hoặc gõ vào đây):\ncurl -X POST "{{API_URL}}/auth/login" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"user":"demo"}\''
                      }
                      className="w-full rounded-xl border border-hairline bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-primary dark:border-gray-700"
                    />
                  </div>
                ) : (
                  <StructuredHttpParamsEditor
                    command={draftCommand}
                    onChangeCommand={setDraftCommand}
                    onSwitchToRawMode={() => {
                      setCurlInputMode('raw')
                      useUserPrefsStore.getState().patchPrefs('podApi', { curlInputMode: 'raw' })
                    }}
                    onRegisterInsertTarget={(fn) => {
                      structuredInsertRef.current = fn
                    }}
                  />
                )}

                {/* Collapsible optional CWD for API (hidden in Pod mode where PC CWD is irrelevant) */}
                {targetMode !== 'pod' && (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => setShowApiCwd((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200"
                    >
                      {showApiCwd ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <FolderOpen size={12} />
                      <span>Thư mục chạy (tuỳ chọn): {activeCwdLabel}</span>
                    </button>
                    {showApiCwd && (
                      <div className="flex flex-wrap items-center gap-2">
                        <CustomSelect
                          size="sm"
                          ariaLabel="Thư mục chạy lệnh"
                          value={draftCwd}
                          onChange={setDraftCwd}
                          options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
                          className="min-w-[200px] max-w-full"
                        />
                        {draftCwd && (
                          <code className="truncate font-mono text-[11px] text-ink-muted" title={draftCwd}>
                            {draftCwd}
                          </code>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      <FolderOpen size={12} className="text-emerald-600 dark:text-emerald-400" />
                      Thư mục chạy (Working Directory)
                    </span>
                    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                      <CustomSelect
                        size="sm"
                        ariaLabel="Thư mục chạy lệnh"
                        value={draftCwd}
                        onChange={setDraftCwd}
                        options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
                        className="w-full sm:w-auto sm:min-w-[220px]"
                      />
                      <code
                        className="truncate font-mono text-[11px] text-emerald-700 dark:text-emerald-400"
                        title={draftCwd || '(home)'}
                      >
                        {draftCwd || '(Thư mục home của PC Agent)'}
                      </code>
                    </div>
                  </div>
                </div>

                <textarea
                  ref={textareaRef}
                  rows={6}
                  value={draftCommand}
                  onChange={(e) => handleRawCommandChange(e.target.value)}
                  placeholder={
                    'Ví dụ (hiện đang trống — nhập lệnh terminal):\nkubectl get pods -n sit\n# hoặc: git status -sb'
                  }
                  className="w-full rounded-xl border border-hairline bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-primary dark:border-gray-700"
                />
              </div>
            )}

            {/* Unified Variable Bar (outside api-only mode; in api-only it lives inside the cURL & Tuỳ chọn tab) */}
            {mode !== 'api-only' && varMetaList.length > 0 && (
              <div className="rounded-xl border border-hairline/70 bg-canvas/50 dark:border-gray-800 dark:bg-dark/40">
                <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setVarsExpanded((v) => {
                        const next = !v
                        useUserPrefsStore.getState().patchPrefs('podApi', { varsExpanded: next })
                        return next
                      })
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-ink dark:hover:text-gray-200"
                  >
                    {varsExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Variable size={12} className="text-primary" />
                    <span>
                      Chèn biến {'{{...}}'} ({filteredVars.length}
                      {filteredVars.length !== varMetaList.length ? `/${varMetaList.length}` : ''})
                    </span>
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onGoToEnvTab}
                      className="text-[10px] font-semibold text-primary hover:underline"
                    >
                      Quản lý Env →
                    </button>
                  </div>
                </div>

                {varsExpanded && (
                  <div className="space-y-1.5 border-t border-hairline/60 px-2.5 pb-2.5 pt-2 dark:border-gray-800">
                    {varCounts.template > 0 || varCounts.path > 0 ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: 'all', label: `Tất cả (${varCounts.all})` },
                            { id: 'shared', label: `Env chung (${varCounts.shared})` },
                            { id: 'template', label: `Template (${varCounts.template})` },
                            { id: 'path', label: `Đường dẫn (${varCounts.path})` },
                          ] as const
                        ).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setVarTab(t.id)}
                            className={cn(
                              'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                              varTab === t.id
                                ? 'bg-primary text-white'
                                : 'text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated',
                            )}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    <div className="flex max-h-28 flex-wrap items-center gap-1 overflow-y-auto pr-0.5">
                      {filteredVars.length === 0 ? (
                        <span className="text-[11px] text-ink-muted">Không có biến trong nhóm này.</span>
                      ) : (
                        filteredVars.map((meta) => (
                          <button
                            key={meta.key}
                            type="button"
                            onClick={() => handleInsertVarAtCursor(meta.key)}
                            title={
                              meta.isSecret
                                ? `${meta.key} = •••••• (Secret · ${meta.source})`
                                : `${meta.key} = ${meta.value || '(trống)'} (${meta.source})`
                            }
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition',
                              meta.isSecret
                                ? 'bg-amber-500/15 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200'
                                : meta.source === 'path'
                                  ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300'
                                  : meta.source === 'template'
                                    ? 'bg-sky-500/15 text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300'
                                    : 'bg-primary/10 text-primary hover:bg-primary hover:text-white',
                            )}
                          >
                            {`{{${meta.key}}}`}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Missing variable warning (outside api-only mode; in api-only it sits directly under the URL bar) */}
            {mode !== 'api-only' && resolvedPreview.missingVars.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span className="break-words">
                    Biến chưa khai báo:{' '}
                    <code className="font-mono font-semibold">
                      {resolvedPreview.missingVars.map((v) => `{{${v}}}`).join(', ')}
                    </code>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onGoToEnvTab}
                  className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                >
                  Mở tab Env
                </button>
              </div>
            )}

            {/* Preview rendered command (outside api-only mode) */}
            {mode !== 'api-only' && draftCommand.trim() && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPreview((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200"
                  >
                    {showPreview ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <Eye size={12} />
                    <span>Xem trước lệnh thực tế sau khi thay biến (đã ẩn secret)</span>
                  </button>

                  {showPreview && draftKind === 'curl' && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <div className="inline-flex rounded-md border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
                        {(['curl', 'wget'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => setPreviewHttpFmt(fmt)}
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                              previewHttpFmt === fmt
                                ? 'bg-primary text-white'
                                : 'text-ink-muted hover:text-ink',
                            )}
                          >
                            {fmt === 'curl' ? 'cURL' : 'wget'}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setRevealPreviewValues((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark"
                      >
                        {revealPreviewValues ? <EyeOff size={10} /> : <Eye size={10} />}
                        <span>{revealPreviewValues ? 'Ẩn Secret' : 'Hiện đủ value'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={copyingExternalFmt !== null}
                        onClick={() => void handleCopyExternalCommand('curl')}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600/15 px-2 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
                      >
                        <Copy size={10} /> Copy cURL (đủ value)
                      </button>
                      <button
                        type="button"
                        disabled={copyingExternalFmt !== null}
                        onClick={() => void handleCopyExternalCommand('wget')}
                        className="inline-flex items-center gap-1 rounded-md bg-sky-600/15 px-2 py-0.5 font-semibold text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300"
                      >
                        <Copy size={10} /> Copy wget (đủ value)
                      </button>
                    </div>
                  )}
                </div>
                {showPreview && (
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-hairline bg-[#0d1117] p-2.5 font-mono text-[11px] text-emerald-300 dark:border-gray-700">
                    {draftKind === 'curl'
                      ? externalPreviewInfo?.text || resolvedPreview.previewCommand
                      : normalizeMultilineForExec(resolvedPreview.previewCommand)}
                  </pre>
                )}
              </div>
            )}

            {/* Action buttons (kept at bottom in shell/all mode; already in header/URL bar for api-only) */}
            {mode !== 'api-only' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline/60 pt-2.5 dark:border-gray-800">
                <span className="hidden text-[10px] text-ink-muted sm:inline">
                  Phím tắt: <code className="rounded bg-canvas px-1 dark:bg-dark">Ctrl+Enter</code> chạy ·{' '}
                  <code className="rounded bg-canvas px-1 dark:bg-dark">Ctrl+S</code> lưu
                </span>
                {renderActionButtons(false)}
              </div>
            )}
            </div>
          </div>

          {/* Output / Response Viewer */}
          <div
            ref={resultPanelRef}
            className={cn(
              'flex flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-lg',
              isSideBySide &&
                cn(
                  'min-h-[320px] lg:h-full lg:min-h-0 lg:shrink-0',
                  wideResponse ? 'lg:w-[50%] xl:w-[52%]' : 'lg:w-[37%] xl:w-[40%]',
                ),
            )}
          >
            {/* Response Panel Header (Row 1: Status + Trace Popover + Copy + More menu) */}
            {(() => {
              const formatSize = (bytes: number) =>
                bytes >= 1024 ? `${(bytes / 1024).toFixed(1)}KB` : `${bytes}B`
              const handleCopyResponse = () => {
                const displayRaw = running ? streamedRaw : lastRaw
                const text =
                  activeResultKind === 'curl' && responseTab === 'body' && lastParsed
                    ? lastParsed.prettyBody
                    : activeResultKind === 'curl' && responseTab === 'headers' && lastParsed
                      ? Object.entries(lastParsed.headers)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join('\n')
                      : displayRaw
                void navigator.clipboard
                  .writeText(text)
                  .then(() => toast.success('Đã copy kết quả!'))
              }
              const availableTabs = (
                [
                  ...(activeResultKind === 'curl' || extractedJson.ok ? (['body'] as const) : []),
                  ...(activeResultKind === 'curl' ? (['headers'] as const) : []),
                  ...(activeResultKind === 'curl' || extractedJson.ok ? (['raw'] as const) : []),
                  ...(lastStderr ? (['stderr'] as const) : []),
                  ...(isSideBySide && responseTab === 'history' && selectedCmd?.history.length
                    ? (['history'] as const)
                    : []),
                ] as Array<'body' | 'headers' | 'raw' | 'stderr' | 'history'>
              )
              const hasStepFailure = stepTimeline.some((s) => !s.ok)
              const isJsonBodyActive =
                !running && responseTab === 'body' && extractedJson.ok

              const responseTabsSlot =
                availableTabs.length > 0 ? (
                  <div className="inline-flex flex-wrap items-center gap-0.5 rounded-md border border-gray-700/80 bg-[#0d1117] p-0.5">
                    {availableTabs.map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setResponseTab(tab)}
                        className={cn(
                          'rounded px-2 py-0.5 text-[10px] font-semibold transition',
                          responseTab === tab
                            ? 'bg-gray-700 text-white'
                            : 'text-gray-400 hover:text-gray-200',
                        )}
                      >
                        {tab === 'body'
                          ? 'Body'
                          : tab === 'headers'
                            ? `Hdr (${headerCount})`
                            : tab === 'stderr'
                              ? 'Stderr'
                              : tab === 'history'
                                ? `Lịch sử`
                                : 'Raw'}
                      </button>
                    ))}
                  </div>
                ) : null

              return (
                <>
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-[#161b22] px-3 py-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {running || testingToken ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                          <Loader2 size={13} className="animate-spin" />
                          <span className="truncate">
                            {testingToken
                              ? 'Đang test lấy Token...'
                              : targetMode === 'pod' && draftKind === 'curl'
                                ? 'Đang gọi trong Pod K8s...'
                                : `Đang chạy trên ${targetLabel}...`}
                          </span>
                        </span>
                      ) : activeResultKind === 'curl' && lastParsed && lastParsed.statusCode > 0 ? (
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                            lastParsed.statusCode >= 200 && lastParsed.statusCode < 300
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : lastParsed.statusCode >= 400 && lastParsed.statusCode < 500
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-red-500/20 text-red-300',
                          )}
                        >
                          {lastParsed.statusCode} {lastParsed.statusText}
                        </span>
                      ) : lastExitCode !== null ? (
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                            lastExitCode === 0
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : lastExitCode === 130
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-red-500/20 text-red-300',
                          )}
                        >
                          {lastExitCode === 130 ? 'Đã dừng (130)' : `exit ${lastExitCode}`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-300">
                          {draftKind === 'curl' ? (
                            <Globe size={13} className="text-sky-400" />
                          ) : (
                            <TerminalIcon size={13} />
                          )}
                          Kết quả
                        </span>
                      )}

                      {!running && !testingToken && (lastDurationMs !== null || (activeResultKind === 'curl' && lastParsed && lastParsed.sizeBytes > 0)) && (
                        <span className="truncate font-mono text-[10px] text-gray-400">
                          {[
                            lastDurationMs !== null ? `${lastDurationMs}ms` : null,
                            activeResultKind === 'curl' && lastParsed && lastParsed.sizeBytes > 0
                              ? formatSize(lastParsed.sizeBytes)
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}

                      {!running && !testingToken && (stepTimeline.length > 0 || lastPodLabel) && (
                        <Popover
                          open={tracePopoverOpen}
                          onOpenChange={setTracePopoverOpen}
                          modal={false}
                        >
                          <PopoverTrigger asChild>
                            <button
                              type="button"
                              className={cn(
                                'inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 font-mono text-[10px] font-semibold transition',
                                hasStepFailure
                                  ? 'border-red-500/45 bg-red-500/15 text-red-300 hover:bg-red-500/25'
                                  : 'border-gray-700 bg-[#0d1117] text-gray-300 hover:border-gray-500 hover:text-white',
                              )}
                              title="Xem chi tiết các bước thực thi & Pod đích"
                            >
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 rounded-full',
                                  hasStepFailure ? 'bg-red-400' : 'bg-emerald-400',
                                )}
                              />
                              <span>
                                {stepTimeline.length > 0
                                  ? `${stepTimeline.length} bước`
                                  : 'Chi tiết'}
                              </span>
                              <ChevronDown size={10} />
                            </button>
                          </PopoverTrigger>
                          <PopoverContent align="start" className="w-80 space-y-2 p-3">
                            {stepTimeline.length > 0 && (
                              <div className="space-y-1.5">
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                                  Chi tiết các bước chạy
                                </span>
                                {stepTimeline.map((st) => (
                                  <div
                                    key={st.step}
                                    className={cn(
                                      'flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]',
                                      st.ok
                                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                        : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
                                    )}
                                  >
                                    <span className="min-w-0 font-medium">
                                      B{st.step}: {st.label}
                                    </span>
                                    <span className="shrink-0 font-mono text-[10px] font-semibold">
                                      {st.status}
                                      {st.durationMs > 0 ? ` · ${st.durationMs}ms` : ''}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                            {(lastPodLabel || lastMachineName) && (
                              <div className="space-y-1 border-t border-hairline/70 pt-2 text-[11px] text-ink-muted dark:border-gray-800">
                                {lastPodLabel && (
                                  <p className="truncate font-mono">
                                    Pod: <span className="text-ink dark:text-gray-200">{lastPodLabel}</span>
                                  </p>
                                )}
                                {lastMachineName && (
                                  <p className="truncate">
                                    Máy: <span className="text-ink dark:text-gray-200">{lastMachineName}</span>
                                  </p>
                                )}
                              </div>
                            )}
                          </PopoverContent>
                        </Popover>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {hasResultContent && (
                        <button
                          type="button"
                          onClick={handleCopyResponse}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-700 bg-[#0d1117] px-2 text-[10.5px] font-medium text-gray-300 transition hover:border-gray-500 hover:text-white"
                          title="Copy kết quả"
                        >
                          <Copy size={11} />
                          <span>Copy</span>
                        </button>
                      )}
                      <DropdownMenu modal={false}>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-700 bg-[#0d1117] text-gray-300 transition hover:border-gray-500 hover:text-white"
                            title="Tuỳ chọn hiển thị kết quả"
                            aria-label="Tuỳ chọn hiển thị kết quả"
                          >
                            <MoreHorizontal size={13} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuCheckboxItem
                            checked={wrapOutput}
                            onCheckedChange={(checked) => setWrapOutput(Boolean(checked))}
                          >
                            <WrapText size={12} className="mr-1.5 inline text-ink-muted" />
                            Tự xuống dòng (Wrap)
                          </DropdownMenuCheckboxItem>
                          {isSideBySide && (
                            <DropdownMenuCheckboxItem
                              checked={wideResponse}
                              onCheckedChange={(checked) => {
                                const next = Boolean(checked)
                                setWideResponse(next)
                                useUserPrefsStore.getState().patchPrefs('podApi', { wideResponse: next })
                              }}
                            >
                              {wideResponse ? (
                                <Minimize2 size={12} className="mr-1.5 inline text-ink-muted" />
                              ) : (
                                <Maximize2 size={12} className="mr-1.5 inline text-ink-muted" />
                              )}
                              Mở rộng khung kết quả
                            </DropdownMenuCheckboxItem>
                          )}
                          {mode === 'api-only' && (
                            <DropdownMenuItem onSelect={toggleSplitLayout}>
                              {isSideBySide ? (
                                <Rows2 size={13} className="text-ink-muted" />
                              ) : (
                                <Columns2 size={13} className="text-ink-muted" />
                              )}
                              <span>
                                {isSideBySide ? 'Bố cục Trên–Dưới' : 'Bố cục 3 cột cạnh nhau'}
                              </span>
                            </DropdownMenuItem>
                          )}
                          {isSideBySide && selectedCmd && selectedCmd.history.length > 0 && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => setResponseTab('history')}>
                                <Clock size={13} className="text-ink-muted" />
                                <span>Lịch sử chạy ({selectedCmd.history.length})</span>
                              </DropdownMenuItem>
                            </>
                          )}
                          {lastStderr && (
                            <DropdownMenuItem onSelect={() => setResponseTab('stderr')}>
                              <AlertTriangle size={13} className="text-amber-500" />
                              <span>Xem Stderr</span>
                            </DropdownMenuItem>
                          )}
                          {hasResultContent && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={clearResult}>
                                <Trash2 size={13} className="text-ink-muted" />
                                <span>Xoá kết quả đang xem</span>
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  {/* Row 2 when NOT using compact JsonResponseViewer toolbar */}
                  {!isJsonBodyActive && responseTabsSlot && (running || testingToken || lastRaw || responseTab === 'history') && (
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
                      {responseTabsSlot}
                    </div>
                  )}

                  {isCurlNetworkError && responseTab !== 'history' && (
                    <div className="flex shrink-0 items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
                      <AlertTriangle size={13} className="shrink-0" />
                      <span>
                        cURL không nhận được phản hồi HTTP — hãy kiểm tra URL, Pod đích hoặc biến{' '}
                        <code className="font-mono">{'{{...}}'}</code>.
                      </span>
                    </div>
                  )}

                  {responseTab === 'history' && isSideBySide && selectedCmd && selectedCmd.history.length > 0 ? (
                    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
                      {selectedCmd.history.slice(0, 10).map((entry, idx) => (
                        <button
                          key={`${entry.ranAt}-${idx}`}
                          type="button"
                          onClick={() => handleHistoryClick(entry, idx)}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[11px] transition',
                            selectedHistoryIdx === idx
                              ? 'border-primary bg-primary/15 text-white'
                              : 'border-gray-800 bg-[#161b22] text-gray-300 hover:border-primary/50',
                          )}
                        >
                          <span className="shrink-0 font-mono font-bold text-primary">{entry.status}</span>
                          <span className="min-w-0 flex-1 truncate text-gray-400">
                            {entry.machineName || entry.ranBy}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-gray-400">
                            {entry.durationMs}ms ·{' '}
                            {new Date(entry.ranAt).toLocaleTimeString('vi-VN', { hour12: false })}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : !running && !testingToken && !lastRaw && mode === 'api-only' ? (
                    <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
                        <Globe size={20} />
                      </div>
                      <div className="max-w-sm space-y-1">
                        <p className="text-sm font-semibold text-gray-100">Kết quả gọi API sẽ hiển thị tại đây</p>
                        <p className="text-[11px] leading-relaxed text-gray-400">
                          Bấm nút <strong className="text-emerald-400">▷</strong> ở danh sách bên trái hoặc{' '}
                          <strong className="text-sky-300">Chạy Pod</strong> (<code className="rounded bg-gray-800 px-1 text-gray-200">Ctrl+Enter</code>).
                          HTTP Status, bước tự lấy IAM Token và cây JSON sẽ hiện ngay ở cột này.
                        </p>
                      </div>
                      {draftCommand.trim() && hasActiveTarget && (
                        <button
                          type="button"
                          onClick={() => void handleExecute()}
                          className={cn(
                            'inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold text-white shadow-sm transition',
                            targetMode === 'pod'
                              ? 'bg-sky-600 hover:bg-sky-700'
                              : 'bg-emerald-600 hover:bg-emerald-700',
                          )}
                        >
                          <Play size={13} />
                          <span>{targetMode === 'pod' ? 'Chạy trong Pod ngay' : 'Chạy trên PC ngay'}</span>
                        </button>
                      )}
                    </div>
                  ) : isJsonBodyActive ? (
                    <JsonResponseViewer
                      value={extractedJson.value}
                      pretty={extractedJson.pretty}
                      wrapOutput={wrapOutput}
                      prefixNote={extractedJson.prefixNote}
                      fillHeight={isSideBySide}
                      compactToolbar={mode === 'api-only'}
                      hideCopyButton={mode === 'api-only'}
                      leadingSlot={responseTabsSlot}
                    />
                  ) : (
                    <pre
                      onContextMenu={(e) => {
                        if (!hasResultContent) return
                        e.preventDefault()
                        e.stopPropagation()
                        setRawCtxMenu({ x: e.clientX, y: e.clientY })
                      }}
                      className={cn(
                        'overflow-auto p-3 font-mono text-xs leading-relaxed text-gray-200',
                        isSideBySide ? 'min-h-0 flex-1' : 'min-h-[240px] max-h-[52vh] sm:min-h-[280px]',
                        wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre',
                      )}
                    >
                {running || testingToken
                  ? streamedRaw ||
                    (testingToken
                      ? 'Đang gọi API lấy Token...'
                      : targetMode === 'pod' && draftKind === 'curl'
                        ? 'Đang gửi lệnh an toàn vào Pod K8s...'
                        : 'Đang gửi lệnh tới PC Agent...')
                  : responseTab === 'stderr'
                    ? lastStderr || '(Không có stderr)'
                    : !lastRaw
                      ? hasActiveTarget
                        ? `Đã sẵn sàng trên ${targetLabel}. Bấm "${draftKind === 'curl' && targetMode === 'pod' ? 'Chạy trong Pod' : 'Chạy trên PC'}" (hoặc Ctrl+Enter) để thực thi.`
                        : 'Chưa kết nối PC Agent. Hãy bấm nút "Kết nối Agent / Chọn PC Online" ở phía trên rồi chạy lệnh.'
                      : activeResultKind === 'curl' && responseTab === 'body' && lastParsed
                        ? lastParsed.prettyBody
                        : activeResultKind === 'curl' && responseTab === 'headers' && lastParsed
                          ? Object.entries(lastParsed.headers)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join('\n') || '(Không có headers)'
                                : lastRaw}
                    </pre>
                  )}
                </>
              )
            })()}
          </div>

          {/* Non-tree card right-click context menu */}
          <FloatingPopover
            open={Boolean(cardCtxMenu)}
            onOpenChange={(open) => {
              if (!open) setCardCtxMenu(null)
            }}
            point={cardCtxMenu ? { x: cardCtxMenu.x, y: cardCtxMenu.y } : null}
            className="w-52 select-none p-1.5"
            modal={false}
          >
            {cardCtxMenu && (() => {
              const cmd = cardCtxMenu.cmd
              const canEdit =
                cmd.scope === 'personal'
                  ? cmd.userId === currentUserId
                  : cmd.userId === currentUserId || isAdmin
              return (
                <div className="flex flex-col gap-0.5 text-xs">
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setCardCtxMenu(null)
                      loadCommandIntoEditor(cmd)
                      void handleExecute(cmd)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-45 dark:text-gray-200 dark:hover:bg-dark"
                  >
                    <Play size={13} className="text-emerald-500" />
                    <span>Chạy ngay</span>
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setCardCtxMenu(null)
                        void handleRenameCommand(cmd)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                    >
                      <Edit3 size={13} className="text-ink-muted" />
                      <span>Đổi tên...</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setCardCtxMenu(null)
                      handleDuplicateCommand(cmd)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                  >
                    <Copy size={13} className="text-ink-muted" />
                    <span>Nhân bản vào Cá nhân</span>
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setCardCtxMenu(null)
                        void handleTogglePin(cmd)
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                    >
                      <Pin size={13} className={cmd.isPinned ? 'text-primary' : 'text-ink-muted'} />
                      <span>{cmd.isPinned ? 'Bỏ ghim' : 'Ghim lên đầu'}</span>
                    </button>
                  )}
                  {canEdit && (
                    <>
                      <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
                      <button
                        type="button"
                        onClick={() => {
                          setCardCtxMenu(null)
                          void handleDelete(cmd)
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                      >
                        <Trash2 size={13} />
                        <span>Xoá lệnh...</span>
                      </button>
                    </>
                  )}
                </div>
              )
            })()}
          </FloatingPopover>

          {/* Raw response right-click context menu */}
          <FloatingPopover
            open={Boolean(rawCtxMenu)}
            onOpenChange={(open) => {
              if (!open) setRawCtxMenu(null)
            }}
            point={rawCtxMenu}
            className="w-48 select-none p-1.5"
            modal={false}
          >
            <div className="flex flex-col gap-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  const displayRaw = running ? streamedRaw : lastRaw
                  const text =
                    activeResultKind === 'curl' && responseTab === 'body' && lastParsed
                      ? lastParsed.prettyBody
                      : activeResultKind === 'curl' && responseTab === 'headers' && lastParsed
                        ? Object.entries(lastParsed.headers)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join('\n')
                        : displayRaw
                  setRawCtxMenu(null)
                  void navigator.clipboard
                    .writeText(text)
                    .then(() => toast.success('Đã copy kết quả!'))
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Copy kết quả</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRawCtxMenu(null)
                  setWrapOutput((v) => !v)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <WrapText size={13} className="text-ink-muted" />
                <span>{wrapOutput ? 'Tắt tự xuống dòng' : 'Bật tự xuống dòng'}</span>
              </button>
              <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
              <button
                type="button"
                onClick={() => {
                  setRawCtxMenu(null)
                  clearResult()
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
              >
                <Trash2 size={13} />
                <span>Xoá kết quả</span>
              </button>
            </div>
          </FloatingPopover>

          {/* Last 10 Runs History (below response in stacked mode; tab inside response in side-by-side mode) */}
          {!isSideBySide && selectedCmd && selectedCmd.history.length > 0 && (
            <div className="rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 dark:border-gray-800 dark:bg-dark-elevated/85">
              <h4 className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <Clock size={12} /> Lịch sử gần nhất ({selectedCmd.history.length}/10)
              </h4>
              <div className="space-y-1">
                {selectedCmd.history.slice(0, 10).map((entry, idx) => (
                  <button
                    key={`${entry.ranAt}-${idx}`}
                    type="button"
                    onClick={() => handleHistoryClick(entry, idx)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition',
                      selectedHistoryIdx === idx
                        ? 'border-primary bg-primary/10 dark:bg-primary/15'
                        : 'border-hairline/60 bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark',
                    )}
                  >
                    <span className="shrink-0 font-mono font-semibold text-primary">{entry.status}</span>
                    <span className="min-w-0 flex-1 truncate text-ink-muted">
                      {entry.machineName || entry.ranBy}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                      {entry.durationMs}ms ·{' '}
                      {new Date(entry.ranAt).toLocaleTimeString('vi-VN', { hour12: false })}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

const BuildShellTab = memo(BuildShellTabInner)
export default BuildShellTab
