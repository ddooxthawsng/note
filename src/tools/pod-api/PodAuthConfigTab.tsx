import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Eye,
  EyeOff,
  Filter,
  Folder,
  FolderOpen,
  KeyRound,
  Link2,
  Loader2,
  Monitor,
  MoreHorizontal,
  Play,
  Plus,
  Save,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createTokenPreset,
  deleteTokenPreset,
  patchShellCommand,
  patchTokenPreset,
  type ApiTokenRequestConfig,
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type CloudShellCommand,
  type OnlinePcAgent,
  type ShellCommandPodTarget,
} from '@/tools/build/buildApiClient'
import type { K8sEnvConfig } from '@/tools/build/buildProfiles'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import JsonResponseViewer, { tryExtractJsonPayload } from '@/tools/build/components/JsonResponseViewer'
import PodApiTargetBar from '@/tools/build/components/PodApiTargetBar'
import {
  extractCurlMethod,
  maskSecretsInText,
  parseCurlOutput,
  prepareCurlForMetadataCapture,
  type ParsedCurlOutput,
} from '@/tools/build/curlParser'
import {
  detectPresetEnv,
  extractShortEndpointPath,
  isTokenEndpointCommand,
} from '@/tools/build/podApiTokenLinks'
import { executePodHttpRequest } from '@/tools/build/podHttpClient'
import {
  buildResolvedExternalHttpCommands,
  buildTokenCurlFromTemplate,
  compileCurlToPodHttpSpec,
  extractTokenByPath,
  rewriteSelfServicePodHttpSpec,
} from '@/tools/build/podHttpValidator'
import {
  buildFormUrlencodedBody,
  buildJsonObjectBody,
  detectHttpBodyMode,
  makeParamRowId,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  type KeyValueParamRow,
} from '@/tools/build/httpParamsCodec'
import { copyTextToClipboard } from './clipboardCopy'
import { isAgentVersionAtLeast, type K8sLogSourceRef, type K8sLogTransport } from '@/tools/logs/k8sLogClient'
import { decodeJwtPayloadSafe, maskTokenMiddle } from './jwtPreview'
import { buildAuthPresetSourceTree } from './podApiSourceTree'
import { findEnvTwinPreset } from './podEnvVariables'

export interface PodAuthConfigTabProps {
  presets: CloudApiTokenPreset[]
  onPresetsChange: (next: CloudApiTokenPreset[]) => void
  commands: CloudShellCommand[]
  onCommandsChange: (next: CloudShellCommand[]) => void
  sharedEnv: CloudSharedEnvItem[]
  templateVars: Record<string, string>
  profileEnvVars: Record<string, string>
  currentUserId: string
  isAdmin: boolean
  activeTemplateId: string
  activeTemplateTitle: string
  allTemplateOptions: Array<{ id: string; title: string }>
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  onlineAgents: OnlinePcAgent[]
  selectedRemoteProfileId: string | null
  activeProfileName: string
  localAgentConnected: boolean
  localAgentUrl: string
  localAgentToken: string
  localAgentVersion?: string
  isMobileMode: boolean
  onUpgradeAgent: () => void
  onOpenK8sSetup: () => void
  onOpenPcPicker: () => void
  onConnectLocalAgent: () => void
  onRunPcCommand: (opts: {
    command: string
    cwd: string
    parseHttpMeta: boolean
    maskedValues: string[]
    signal?: AbortSignal
    onOutputChunk?: (chunk: string) => void
    onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
  }) => Promise<void>
  initialSelectedPresetId?: string | null
  initialCreateNew?: boolean
  initialEnvFilter?: 'ALL' | 'SIT' | 'UAT'
  controlledEnv?: 'ALL' | 'SIT' | 'UAT'
  onControlledEnvChange?: (next: 'ALL' | 'SIT' | 'UAT') => void
  onConsumeInitialIntent?: () => void
  onOpenApiInCallTab: (commandId: string) => void
}

const DEFAULT_TOKEN_HEADERS: Array<{ key: string; value: string }> = [
  { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
  { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
  { key: 'Accept', value: 'application/json' },
]

const DEFAULT_TOKEN_CONFIG: ApiTokenRequestConfig = {
  method: 'POST',
  url: '{{IAM_K8S_URL_SIT}}/oauth2/token',
  placement: 'iam-basic',
  headers: DEFAULT_TOKEN_HEADERS,
  bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
  tokenJsonPath: 'access_token',
  injectHeaderName: 'Authorization',
  injectPrefix: 'Bearer ',
  executeTarget: 'same',
  insecure: false,
}

const PLACEMENT_TEMPLATES: Record<
  'iam-basic' | 'form' | 'json' | 'headers',
  { label: string; shortDesc: string; patch: Partial<ApiTokenRequestConfig> }
> = {
  'iam-basic': {
    label: 'IAM Viettel (Basic)',
    shortDesc: '-u AppGửi:Secret + audience=AppNhận',
    patch: {
      placement: 'iam-basic',
      method: 'POST',
      headers: [
        { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
        { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
        { key: 'Accept', value: 'application/json' },
      ],
      bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
      tokenJsonPath: 'access_token',
    },
  },
  form: {
    label: 'OAuth2 Form',
    shortDesc: 'client_id & client_secret trong body',
    patch: {
      placement: 'form',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
      bodyTemplate:
        'client_id={{APP_SEND}}&client_secret={{APP_SECRET}}&audience={{APP_RECV}}&grant_type=client_credentials',
    },
  },
  json: {
    label: 'JSON Body',
    shortDesc: 'Gửi JSON senderApp / receiverApp / secret',
    patch: {
      placement: 'json',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/json' }],
      bodyTemplate: '{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}',
    },
  },
  headers: {
    label: 'Custom Headers',
    shortDesc: 'X-Sender-App / X-Receiver-App / X-App-Secret',
    patch: {
      placement: 'headers',
      method: 'POST',
      headers: [
        { key: 'X-Sender-App', value: '{{APP_SEND}}' },
        { key: 'X-Receiver-App', value: '{{APP_RECV}}' },
        { key: 'X-App-Secret', value: '{{APP_SECRET}}' },
      ],
      bodyTemplate: '',
    },
  },
}

const PLACEMENT_BADGE_LABEL: Record<string, string> = {
  'iam-basic': 'IAM Basic',
  form: 'OAuth2 Form',
  json: 'JSON Body',
  headers: 'Headers',
  custom: 'Tuỳ chỉnh',
}

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
}

function buildDefaultPodTarget(activeTemplateId: string, env: 'sit' | 'uat' = 'sit'): ShellCommandPodTarget {
  return {
    configId: activeTemplateId,
    envId: env,
    namespace: 'spec-finance-asset',
    selectionMode: 'workload',
    workload: 'Deployment/qlts-service',
    podName: '',
    container: '',
    preferTool: 'auto',
  }
}

function formatExpiryLabel(expiresAtMs: number | null): { text: string; expired: boolean } | null {
  if (!expiresAtMs) return null
  const diffMs = expiresAtMs - Date.now()
  const absMin = Math.round(Math.abs(diffMs) / 60_000)
  const dateStr = new Date(expiresAtMs).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
  })
  if (diffMs <= 0) {
    return { text: `Đã hết hạn (${dateStr})`, expired: true }
  }
  if (absMin < 60) {
    return { text: `Còn ~${Math.max(1, absMin)} phút (đến ${dateStr})`, expired: false }
  }
  const hrs = Math.floor(absMin / 60)
  const mins = absMin % 60
  return {
    text: `Còn ~${hrs}h${mins > 0 ? ` ${mins}p` : ''} (đến ${dateStr})`,
    expired: false,
  }
}

function presetToDraft(preset: CloudApiTokenPreset): TokenPresetDraft {
  return {
    id: preset.id,
    scope: preset.scope,
    name: preset.name,
    senderApp: preset.senderApp,
    receiverApp: preset.receiverApp,
    secret: preset.secret || '',
    config: {
      ...DEFAULT_TOKEN_CONFIG,
      ...(preset.config || {}),
      headers: Array.isArray(preset.config?.headers)
        ? preset.config.headers.map((h) => ({ ...h }))
        : DEFAULT_TOKEN_HEADERS.map((h) => ({ ...h })),
    },
  }
}

function serializeDraftForDirty(d: TokenPresetDraft): string {
  return JSON.stringify({
    scope: d.scope,
    name: d.name,
    senderApp: d.senderApp,
    receiverApp: d.receiverApp,
    secret: d.secret,
    method: d.config.method,
    url: d.config.url,
    placement: d.config.placement,
    headers: d.config.headers || [],
    bodyTemplate: d.config.bodyTemplate || '',
    tokenJsonPath: d.config.tokenJsonPath || '',
    injectHeaderName: d.config.injectHeaderName || 'Authorization',
    injectPrefix: d.config.injectPrefix ?? 'Bearer ',
    executeTarget: d.config.executeTarget || 'same',
    insecure: Boolean(d.config.insecure),
  })
}

const CALM_TAB_LIST_CLS =
  'w-full justify-start gap-4 rounded-none border-0 border-b border-hairline/70 bg-transparent px-3.5 py-0 dark:border-gray-800 dark:bg-transparent'

const CALM_TAB_TRIGGER_CLS =
  'rounded-none border-b-2 border-transparent bg-transparent px-0.5 py-2.5 text-xs font-semibold text-ink-muted shadow-none transition hover:text-ink data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-ink data-[state=active]:shadow-none dark:hover:text-gray-200 dark:data-[state=active]:text-gray-100'

interface PresetContextMenuState {
  preset: CloudApiTokenPreset
  x: number
  y: number
  align: 'start' | 'end'
}

function PodAuthConfigTabInner({
  presets,
  onPresetsChange,
  commands,
  onCommandsChange,
  sharedEnv,
  templateVars,
  profileEnvVars,
  currentUserId,
  isAdmin,
  activeTemplateId,
  activeTemplateTitle,
  allTemplateOptions,
  cloudK8sConfigs,
  localK8sConfigs,
  onlineAgents,
  selectedRemoteProfileId,
  activeProfileName,
  localAgentConnected,
  localAgentUrl,
  localAgentToken,
  localAgentVersion,
  isMobileMode,
  onUpgradeAgent,
  onOpenK8sSetup,
  onOpenPcPicker,
  onConnectLocalAgent,
  onRunPcCommand,
  initialSelectedPresetId,
  initialCreateNew,
  initialEnvFilter,
  controlledEnv,
  onControlledEnvChange,
  onConsumeInitialIntent,
  onOpenApiInCallTab,
}: PodAuthConfigTabProps) {
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'shared' | 'personal'>('ALL')
  const [envFilter, setEnvFilter] = useState<'ALL' | 'SIT' | 'UAT'>(controlledEnv ?? 'ALL')
  const [secretFilter, setSecretFilter] = useState<'ALL' | 'has' | 'missing'>('ALL')
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false)
  const prevControlledEnvRef = useRef<'ALL' | 'SIT' | 'UAT' | undefined>(controlledEnv)
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [attachApiId, setAttachApiId] = useState('')
  const [linkingApi, setLinkingApi] = useState(false)
  const [linkedApiFilter, setLinkedApiFilter] = useState('')
  const [previewFormat, setPreviewFormat] = useState<'curl' | 'wget'>('curl')
  const [revealPreviewSecret, setRevealPreviewSecret] = useState(false)
  const [bodyEditMode, setBodyEditMode] = useState<'kv' | 'raw'>('kv')
  const [bodyKvRows, setBodyKvRows] = useState<KeyValueParamRow[]>([])
  const lastBodyTplEmittedRef = useRef<string | null>(null)
  const [openAuthFolders, setOpenAuthFolders] = useState<Record<string, boolean>>({})
  const [authExpandCtrl, setAuthExpandCtrl] = useState<{ epoch: number; open: boolean }>({
    epoch: 0,
    open: false,
  })
  const [editorTab, setEditorTab] = useState<'credentials' | 'request' | 'token'>('credentials')
  const [mobilePane, setMobilePane] = useState<'list' | 'editor' | 'result'>('list')
  const [presetCtxMenu, setPresetCtxMenu] = useState<PresetContextMenuState | null>(null)
  const linkedSectionRef = useRef<HTMLDivElement | null>(null)

  const [draft, setDraft] = useState<TokenPresetDraft>({
    scope: 'personal',
    name: '',
    senderApp: '',
    receiverApp: '',
    secret: '',
    config: {
      ...DEFAULT_TOKEN_CONFIG,
      headers: DEFAULT_TOKEN_HEADERS.map((h) => ({ ...h })),
    },
  })

  const [podTarget, setPodTarget] = useState<ShellCommandPodTarget>(() =>
    buildDefaultPodTarget(activeTemplateId, 'sit'),
  )
  const [, setResolvedPodName] = useState<string | null>(null)

  // Live Test Response state
  const [testRaw, setTestRaw] = useState('')
  const [testParsed, setTestParsed] = useState<ParsedCurlOutput | null>(null)
  const [testStderr, setTestStderr] = useState('')
  const [testExitCode, setTestExitCode] = useState<number | null>(null)
  const [testDurationMs, setTestDurationMs] = useState<number | null>(null)
  const [testPodLabel, setTestPodLabel] = useState<string | null>(null)
  const [testMachineName, setTestMachineName] = useState<string | null>(null)
  const [extractedToken, setExtractedToken] = useState<string | null>(null)
  const [extractedPath, setExtractedPath] = useState<string | null>(null)
  const [extractError, setExtractError] = useState<string | null>(null)
  const [revealToken, setRevealToken] = useState(false)
  const [resultTab, setResultTab] = useState<'body' | 'jwt' | 'headers' | 'raw' | 'stderr'>('body')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const didAutoSelectRef = useRef(false)

  const activeRemoteAgent = useMemo(
    () =>
      selectedRemoteProfileId
        ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId) ?? null
        : null,
    [onlineAgents, selectedRemoteProfileId],
  )
  const hasActiveTarget = Boolean(activeRemoteAgent || localAgentConnected)

  const k8sTransport = useMemo<K8sLogTransport | null>(() => {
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
  }, [
    activeRemoteAgent,
    currentUserId,
    localAgentConnected,
    localAgentToken,
    localAgentUrl,
    localAgentVersion,
  ])

  const effectiveAgentVersion = activeRemoteAgent?.agentVersion ?? localAgentVersion
  const needsPodAgentUpgrade = Boolean(
    hasActiveTarget && effectiveAgentVersion && !isAgentVersionAtLeast(effectiveAgentVersion, '2.4.0'),
  )

  const mergedVars = useMemo(() => {
    const out: Record<string, string> = {}
    for (const item of sharedEnv) {
      if (item.envKey && item.envValue) out[item.envKey] = item.envValue
    }
    for (const [k, v] of Object.entries(templateVars)) {
      if (v) out[k] = v
    }
    for (const [k, v] of Object.entries(profileEnvVars)) {
      if (v) out[k] = v
    }
    return out
  }, [profileEnvVars, sharedEnv, templateVars])

  const secretValues = useMemo(() => {
    const list: string[] = []
    for (const item of sharedEnv) {
      if (item.isSecret && item.envValue && item.envValue.length >= 3) {
        list.push(item.envValue)
      }
    }
    if (draft.secret && draft.secret.length >= 3) {
      list.push(draft.secret)
    }
    return Array.from(new Set(list))
  }, [draft.secret, sharedEnv])

  const apiCommands = useMemo(() => commands.filter((c) => c.kind === 'curl'), [commands])

  const linkedCommandsByPresetId = useMemo(() => {
    const map = new Map<string, CloudShellCommand[]>()
    for (const cmd of apiCommands) {
      const pid = cmd.meta?.tokenPresetId
      if (!pid) continue
      const list = map.get(pid)
      if (list) list.push(cmd)
      else map.set(pid, [cmd])
    }
    return map
  }, [apiCommands])

  const selectedPreset = useMemo(
    () => (creating ? null : presets.find((p) => p.id === selectedId) ?? null),
    [creating, presets, selectedId],
  )

  const canModifyPreset = (preset: CloudApiTokenPreset) =>
    preset.scope === 'personal'
      ? preset.userId === currentUserId
      : preset.userId === currentUserId || isAdmin

  const canModifySelected = creating || !selectedPreset || canModifyPreset(selectedPreset)

  const isDirty = useMemo(() => {
    if (creating) {
      return Boolean(draft.senderApp.trim() || draft.receiverApp.trim() || draft.secret.trim())
    }
    if (!selectedPreset) return false
    return serializeDraftForDirty(draft) !== serializeDraftForDirty(presetToDraft(selectedPreset))
  }, [creating, draft, selectedPreset])

  const sharedCount = useMemo(
    () => presets.filter((p) => p.scope === 'shared').length,
    [presets],
  )
  const personalCount = useMemo(
    () => presets.filter((p) => p.scope === 'personal').length,
    [presets],
  )

  const scopedPresets = useMemo(
    () => (scopeFilter === 'ALL' ? presets : presets.filter((p) => p.scope === scopeFilter)),
    [presets, scopeFilter],
  )
  const sitCount = useMemo(
    () => scopedPresets.filter((p) => detectPresetEnv(p) === 'sit').length,
    [scopedPresets],
  )
  const uatCount = useMemo(
    () => scopedPresets.filter((p) => detectPresetEnv(p) === 'uat').length,
    [scopedPresets],
  )

  const activeFilterCount =
    (scopeFilter !== 'ALL' ? 1 : 0) +
    (secretFilter !== 'ALL' ? 1 : 0) +
    (controlledEnv === undefined && envFilter !== 'ALL' ? 1 : 0)

  // Sync global controlled environment & auto-switch open preset to its SIT/UAT twin
  useEffect(() => {
    if (controlledEnv === undefined) return
    const prevEnv = prevControlledEnvRef.current
    prevControlledEnvRef.current = controlledEnv
    setEnvFilter(controlledEnv)
    if (
      prevEnv !== undefined &&
      prevEnv !== controlledEnv &&
      (controlledEnv === 'SIT' || controlledEnv === 'UAT') &&
      selectedPreset &&
      !creating
    ) {
      const twin = findEnvTwinPreset(
        selectedPreset,
        controlledEnv === 'UAT' ? 'uat' : 'sit',
        presets,
      )
      if (twin) loadPresetIntoEditor(twin, false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlledEnv])

  const filteredPresets = useMemo(() => {
    const q = search.trim().toLowerCase()
    return scopedPresets
      .filter((p) => {
        if (envFilter !== 'ALL' && detectPresetEnv(p) !== envFilter.toLowerCase()) return false
        if (secretFilter === 'has' && !p.hasSecret) return false
        if (secretFilter === 'missing' && p.hasSecret) return false
        if (!q) return true
        return (
          p.name.toLowerCase().includes(q) ||
          p.senderApp.toLowerCase().includes(q) ||
          p.receiverApp.toLowerCase().includes(q) ||
          (p.config?.url || '').toLowerCase().includes(q)
        )
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [envFilter, scopedPresets, search, secretFilter])

  const authTreeNodes = useMemo(
    () => buildAuthPresetSourceTree(filteredPresets),
    [filteredPresets],
  )

  useEffect(() => {
    if (!selectedId) return
    for (const node of authTreeNodes) {
      if (node.presets.some((p) => p.id === selectedId)) {
        setOpenAuthFolders((prev) => (prev[node.id] ? prev : { ...prev, [node.id]: true }))
        return
      }
    }
  }, [authTreeNodes, selectedId])

  useEffect(() => {
    if (authExpandCtrl.epoch === 0) return
    const next: Record<string, boolean> = {}
    for (const node of authTreeNodes) next[node.id] = authExpandCtrl.open
    setOpenAuthFolders(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authExpandCtrl.epoch, authExpandCtrl.open])

  const clearTestResult = () => {
    setTestRaw('')
    setTestParsed(null)
    setTestStderr('')
    setTestExitCode(null)
    setTestDurationMs(null)
    setTestPodLabel(null)
    setTestMachineName(null)
    setExtractedToken(null)
    setExtractedPath(null)
    setExtractError(null)
    setRevealToken(false)
  }

  const syncPodTargetForEnv = (env: 'sit' | 'uat' | null) => {
    const nextEnv = env || (envFilter === 'UAT' ? 'uat' : 'sit')
    setPodTarget((prev) => ({
      ...prev,
      configId: prev.configId || activeTemplateId,
      envId: nextEnv,
      namespace: prev.namespace || 'spec-finance-asset',
      workload: prev.workload || 'Deployment/qlts-service',
      podName: prev.envId === nextEnv ? prev.podName : '',
    }))
  }

  const loadPresetIntoEditor = (preset: CloudApiTokenPreset, switchMobile = true) => {
    setCreating(false)
    setSelectedId(preset.id)
    setDraft(presetToDraft(preset))
    setShowSecret(false)
    setLinkedApiFilter('')
    syncPodTargetForEnv(detectPresetEnv(preset))
    clearTestResult()
    if (switchMobile) setMobilePane('editor')
  }

  const startCreateNew = (preferredEnv?: 'SIT' | 'UAT') => {
    const env = preferredEnv
      ? (preferredEnv.toLowerCase() as 'sit' | 'uat')
      : envFilter === 'UAT'
        ? 'uat'
        : 'sit'
    setCreating(true)
    setSelectedId(null)
    setShowSecret(false)
    setLinkedApiFilter('')
    setDraft({
      scope: 'personal',
      name: `[${env.toUpperCase()}] `,
      senderApp: '',
      receiverApp: '',
      secret: '',
      config: {
        ...DEFAULT_TOKEN_CONFIG,
        url: env === 'uat' ? '{{IAM_K8S_URL_UAT}}/oauth2/token' : '{{IAM_K8S_URL_SIT}}/oauth2/token',
        headers: DEFAULT_TOKEN_HEADERS.map((h) => ({ ...h })),
      },
    })
    syncPodTargetForEnv(env)
    clearTestResult()
    setEditorTab('credentials')
    setMobilePane('editor')
  }

  // Handle cross-tab intent (from "Cấu hình Authen →" or "+ Tạo Authen" in Tab 1)
  useEffect(() => {
    if (!initialSelectedPresetId && !initialCreateNew && !initialEnvFilter) return
    if (initialEnvFilter) {
      setEnvFilter(initialEnvFilter)
      onControlledEnvChange?.(initialEnvFilter)
    }
    if (initialCreateNew) {
      startCreateNew(initialEnvFilter === 'UAT' ? 'UAT' : initialEnvFilter === 'SIT' ? 'SIT' : undefined)
      onConsumeInitialIntent?.()
      return
    }
    if (initialSelectedPresetId) {
      const target = presets.find((p) => p.id === initialSelectedPresetId)
      if (target) {
        loadPresetIntoEditor(target, true)
        onConsumeInitialIntent?.()
      }
    } else if (initialEnvFilter) {
      onConsumeInitialIntent?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedPresetId, initialCreateNew, initialEnvFilter, presets])

  // Auto-select first preset once on initial mount
  useEffect(() => {
    if (didAutoSelectRef.current || creating || selectedId || presets.length === 0) return
    if (initialCreateNew || initialSelectedPresetId) return
    didAutoSelectRef.current = true
    const first = filteredPresets[0] ?? presets[0]
    if (first) loadPresetIntoEditor(first, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presets, filteredPresets, creating, selectedId, initialCreateNew, initialSelectedPresetId])

  // Keep draft templateId populated once bootstrap finishes
  useEffect(() => {
    if (!podTarget.configId && activeTemplateId) {
      setPodTarget((prev) => ({ ...prev, configId: activeTemplateId }))
    }
  }, [activeTemplateId, podTarget.configId])

  // Keep Auth Body Template Key-Value rows synchronized with draft.config.bodyTemplate
  useEffect(() => {
    const raw = draft.config.bodyTemplate || ''
    if (lastBodyTplEmittedRef.current === raw) return
    lastBodyTplEmittedRef.current = raw
    const detected = detectHttpBodyMode(raw, draft.config.headers)
    if (detected === 'json-kv') {
      const parsed = parseJsonObjectRows(raw)
      if (parsed.ok) {
        setBodyKvRows(
          parsed.rows.map((r) => ({ id: r.id, key: r.key, value: r.value, enabled: r.enabled })),
        )
        setBodyEditMode('kv')
        return
      }
    }
    if (detected === 'form' || !raw.trim()) {
      setBodyKvRows(parseFormUrlencodedRows(raw))
      setBodyEditMode('kv')
      return
    }
    setBodyEditMode('raw')
  }, [draft.config.bodyTemplate, draft.config.headers])

  const commitBodyKvRows = (nextRows: KeyValueParamRow[]) => {
    setBodyKvRows(nextRows)
    const isJson =
      draft.config.placement === 'json' ||
      (draft.config.headers || []).some(
        (h) =>
          h.key.trim().toLowerCase() === 'content-type' &&
          h.value.toLowerCase().includes('application/json'),
      )
    const serialized = isJson
      ? buildJsonObjectBody(nextRows.map((r) => ({ ...r, valueType: 'string' as const })))
      : buildFormUrlencodedBody(nextRows)
    lastBodyTplEmittedRef.current = serialized
    setDraft((prev) => ({
      ...prev,
      config: { ...prev.config, bodyTemplate: serialized },
    }))
  }

  const liveTokenCommands = useMemo(() => {
    if (!draft.config.url.trim()) return null
    try {
      const rawUnmaskedCurl = buildTokenCurlFromTemplate({
        method: draft.config.method,
        url: draft.config.url,
        placement: draft.config.placement,
        headers: draft.config.headers,
        bodyTemplate: draft.config.bodyTemplate,
        senderApp: draft.senderApp || '<APP_SEND>',
        receiverApp: draft.receiverApp || '<APP_RECV>',
        secret: draft.secret || '<APP_SECRET>',
        vars: mergedVars,
        insecure: draft.config.insecure,
      })
      const built = buildResolvedExternalHttpCommands({
        rawCommand: rawUnmaskedCurl,
        vars: mergedVars,
      })
      const curlFull = built.ok ? built.curl : built.fallbackCommand
      const wgetFull = built.ok ? built.wget : ''
      const basicAuthVal =
        draft.senderApp && draft.secret
          ? (() => {
              try {
                const bytes = new TextEncoder().encode(`${draft.senderApp}:${draft.secret}`)
                let bin = ''
                for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
                return btoa(bin)
              } catch {
                return ''
              }
            })()
          : ''
      const maskList = basicAuthVal ? [...secretValues, basicAuthVal] : secretValues
      return {
        curlFull,
        wgetFull,
        curlMasked: maskSecretsInText(curlFull, maskList),
        wgetMasked: wgetFull ? maskSecretsInText(wgetFull, maskList) : '',
        errorVi: built.ok ? null : built.errorVi,
      }
    } catch {
      return null
    }
  }, [draft, mergedVars, secretValues])

  const decodedJwt = useMemo(
    () => (extractedToken ? decodeJwtPayloadSafe(extractedToken) : { isJwt: false as const }),
    [extractedToken],
  )

  const jwtExpiryInfo = useMemo(
    () => (decodedJwt.isJwt ? formatExpiryLabel(decodedJwt.summary.expiresAtMs) : null),
    [decodedJwt],
  )

  const linkedApisForSelected = useMemo(
    () => (selectedPreset ? linkedCommandsByPresetId.get(selectedPreset.id) ?? [] : []),
    [linkedCommandsByPresetId, selectedPreset],
  )

  const visibleLinkedApis = useMemo(() => {
    const q = linkedApiFilter.trim().toLowerCase()
    if (!q) return linkedApisForSelected
    return linkedApisForSelected.filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(q) ||
        extractShortEndpointPath(cmd.command).toLowerCase().includes(q),
    )
  }, [linkedApiFilter, linkedApisForSelected])

  const attachableApiOptions = useMemo(() => {
    if (!selectedPreset) return []
    const presetEnv = detectPresetEnv(selectedPreset)
    return apiCommands
      .filter((c) => {
        if (c.meta?.tokenPresetId === selectedPreset.id) return false
        if (isTokenEndpointCommand({ id: c.id, name: c.name, command: c.command })) return false
        const canEdit =
          c.scope === 'personal' ? c.userId === currentUserId : c.userId === currentUserId || isAdmin
        return canEdit
      })
      .sort((a, b) => {
        if (presetEnv) {
          const aMatch = new RegExp(`^\\[${presetEnv}\\]`, 'i').test(a.name.trim()) ? 0 : 1
          const bMatch = new RegExp(`^\\[${presetEnv}\\]`, 'i').test(b.name.trim()) ? 0 : 1
          if (aMatch !== bMatch) return aMatch - bMatch
        }
        return a.name.localeCompare(b.name)
      })
      .map((c) => ({
        value: c.id,
        label: `[${extractCurlMethod(c.command)}] ${c.name}${c.meta?.tokenPresetId ? ' (đang gắn preset khác)' : ''}`,
      }))
  }, [apiCommands, currentUserId, isAdmin, selectedPreset])

  const handleCopy = async (text: string, key: string, label: string) => {
    if (!text) {
      toast.error(`Chưa có dữ liệu ${label} để copy`)
      return
    }
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedKey(key)
      toast.success(`Đã copy ${label}`)
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600)
    } else {
      toast.error('Không copy được vào clipboard')
    }
  }

  const handleApplyPlacement = (tpl: 'iam-basic' | 'form' | 'json' | 'headers') => {
    const patch = PLACEMENT_TEMPLATES[tpl].patch
    setDraft((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        ...patch,
        headers: (patch.headers || prev.config.headers || []).map((h) => ({ ...h })),
      },
    }))
  }

  const handleDuplicatePreset = (sourcePreset?: CloudApiTokenPreset) => {
    const baseDraft = sourcePreset ? presetToDraft(sourcePreset) : draft
    const baseName = baseDraft.name.trim() || 'Authen mới'
    setCreating(true)
    setSelectedId(null)
    setDraft({
      ...baseDraft,
      id: undefined,
      scope: 'personal',
      name: `${baseName} (bản sao)`,
    })
    clearTestResult()
    setEditorTab('credentials')
    setMobilePane('editor')
    toast('Đã nhân bản sang bản nháp Cá nhân — bấm "Lưu" để lưu.', { icon: '📋' })
  }

  const handleSave = async (forceClonePersonal = false) => {
    const envHint = envFilter === 'UAT' ? 'UAT' : envFilter === 'SIT' ? 'SIT' : ''
    const autoName =
      draft.senderApp.trim() && draft.receiverApp.trim()
        ? `${envHint ? `[${envHint}] ` : ''}${draft.senderApp.trim()} → ${draft.receiverApp.trim()}`
        : ''
    const finalName = draft.name.trim() || autoName
    if (!finalName) {
      toast.error('Nhập tên cấu hình Authen (VD: [SIT] QLKSGTC → QLDTXDCB).')
      return
    }
    if (!draft.config.url.trim()) {
      toast.error('Nhập URL API lấy Token.')
      return
    }
    setSaving(true)
    try {
      if (creating || forceClonePersonal || !selectedPreset) {
        const created = await createTokenPreset({
          scope: forceClonePersonal ? 'personal' : draft.scope,
          name: forceClonePersonal ? `${finalName} (bản sao)` : finalName,
          senderApp: draft.senderApp.trim(),
          receiverApp: draft.receiverApp.trim(),
          secret: draft.secret,
          config: draft.config,
        })
        onPresetsChange([created, ...presets])
        setCreating(false)
        setSelectedId(created.id)
        setDraft(presetToDraft(created))
        toast.success('Đã lưu cấu hình Authen (Secret đã mã hóa AES-256-GCM)!')
      } else {
        const updated = await patchTokenPreset(selectedPreset.id, {
          scope: draft.scope,
          name: finalName,
          senderApp: draft.senderApp.trim(),
          receiverApp: draft.receiverApp.trim(),
          secret: draft.secret,
          config: draft.config,
        })
        onPresetsChange(presets.map((p) => (p.id === updated.id ? updated : p)))
        setDraft(presetToDraft(updated))
        toast.success('Đã cập nhật cấu hình Authen!')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được cấu hình Authen')
    } finally {
      setSaving(false)
    }
  }

  const handleDeletePreset = async (target: CloudApiTokenPreset) => {
    const linkedCount = linkedCommandsByPresetId.get(target.id)?.length ?? 0
    const ok = await confirmDialog(
      'Xoá cấu hình Authen?',
      `Xoá preset "${target.name}"? (${linkedCount} API đang tham chiếu sẽ mất liên kết.)`,
      'Xoá',
    )
    if (!ok) return
    try {
      await deleteTokenPreset(target.id)
      const next = presets.filter((p) => p.id !== target.id)
      onPresetsChange(next)
      if (selectedId === target.id) {
        setSelectedId(null)
        setCreating(false)
        clearTestResult()
      }
      toast.success('Đã xoá cấu hình Authen.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được cấu hình Authen')
    }
  }

  const handleAttachApi = async () => {
    if (!selectedPreset || !attachApiId) return
    const targetCmd = commands.find((c) => c.id === attachApiId)
    if (!targetCmd) return
    setLinkingApi(true)
    try {
      const nextMeta = { ...(targetCmd.meta || {}), tokenPresetId: selectedPreset.id }
      const updated = await patchShellCommand(targetCmd.id, { meta: nextMeta })
      onCommandsChange(commands.map((c) => (c.id === updated.id ? updated : c)))
      setAttachApiId('')
      toast.success(`Đã gắn "${selectedPreset.name}" vào API "${targetCmd.name}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không gắn được API')
    } finally {
      setLinkingApi(false)
    }
  }

  const handleDetachApi = async (cmd: CloudShellCommand) => {
    const ok = await confirmDialog(
      'Gỡ liên kết Authen?',
      `Gỡ cấu hình Authen khỏi API "${cmd.name}"?`,
      'Gỡ',
    )
    if (!ok) return
    setLinkingApi(true)
    try {
      const nextMeta = { ...(cmd.meta || {}) }
      delete nextMeta.tokenPresetId
      const updated = await patchShellCommand(cmd.id, { meta: nextMeta })
      onCommandsChange(commands.map((c) => (c.id === updated.id ? updated : c)))
      toast.success(`Đã gỡ liên kết khỏi "${cmd.name}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không gỡ được liên kết')
    } finally {
      setLinkingApi(false)
    }
  }

  const handleTestGetToken = async (overridePreset?: CloudApiTokenPreset) => {
    if (testing) return
    const activeDraft = overridePreset ? presetToDraft(overridePreset) : draft
    if (!activeDraft.config.url.trim()) {
      toast.error('Nhập URL API lấy Token trước khi test.')
      return
    }
    if (!hasActiveTarget) {
      if (isMobileMode || onlineAgents.length > 0) onOpenPcPicker()
      else onConnectLocalAgent()
      return
    }

    const overrideEnv = overridePreset ? detectPresetEnv(overridePreset) : null
    const effectivePodTarget: ShellCommandPodTarget = overridePreset
      ? {
          ...podTarget,
          configId: podTarget.configId || activeTemplateId,
          envId: overrideEnv || podTarget.envId || (envFilter === 'UAT' ? 'uat' : 'sit'),
          namespace: podTarget.namespace || 'spec-finance-asset',
          workload: podTarget.workload || 'Deployment/qlts-service',
          podName:
            overrideEnv && podTarget.envId !== overrideEnv ? '' : podTarget.podName,
        }
      : podTarget

    if (overridePreset) {
      setCreating(false)
      setSelectedId(overridePreset.id)
      setDraft(activeDraft)
      setShowSecret(false)
      setPodTarget(effectivePodTarget)
    }

    const runSecretValues = Array.from(
      new Set([
        ...sharedEnv
          .filter((item) => item.isSecret && item.envValue && item.envValue.length >= 3)
          .map((item) => item.envValue),
        ...(activeDraft.secret && activeDraft.secret.length >= 3 ? [activeDraft.secret] : []),
      ]),
    )

    const runInPod = activeDraft.config.executeTarget !== 'pc'
    setTesting(true)
    clearTestResult()
    setMobilePane('result')
    try {
      const tokenCurl = buildTokenCurlFromTemplate({
        method: activeDraft.config.method,
        url: activeDraft.config.url,
        placement: activeDraft.config.placement,
        headers: activeDraft.config.headers,
        bodyTemplate: activeDraft.config.bodyTemplate,
        senderApp: activeDraft.senderApp,
        receiverApp: activeDraft.receiverApp,
        secret: activeDraft.secret,
        vars: mergedVars,
        insecure: activeDraft.config.insecure,
      })

      let rawOutput = ''
      let stderr = ''
      let exitCode = 0
      let durationMs = 0
      let machineName = activeRemoteAgent?.machineName ?? activeProfileName
      let podLabel: string | null = null

      if (runInPod) {
        if (!k8sTransport) throw new Error('Agent chưa kết nối để gọi vào Pod K8s.')
        const effectiveConfigId = effectivePodTarget.configId || activeTemplateId
        const effectiveEnvId = effectivePodTarget.envId || (envFilter === 'UAT' ? 'uat' : 'sit')
        const hasCloud = cloudK8sConfigs.some(
          (c) => c.configId === effectiveConfigId && c.envId === effectiveEnvId,
        )
        const sourceRef: K8sLogSourceRef | null = hasCloud
          ? {
              cloudK8sRef: { configId: effectiveConfigId, envId: effectiveEnvId },
              ...(effectivePodTarget.namespace ? { namespace: effectivePodTarget.namespace } : {}),
            }
          : effectiveConfigId === activeTemplateId && localK8sConfigs[effectiveEnvId]
            ? {
                envCfg: localK8sConfigs[effectiveEnvId],
                ...(effectivePodTarget.namespace ? { namespace: effectivePodTarget.namespace } : {}),
              }
            : null
        if (!sourceRef) {
          throw new Error('Chưa có cấu hình K8s hợp lệ để gọi lấy Token trong Pod.')
        }
        const compiled = compileCurlToPodHttpSpec(tokenCurl)
        if (!compiled.ok) throw new Error(compiled.errorVi)
        const spec = effectivePodTarget.preferTool
          ? { ...compiled.spec, preferTool: effectivePodTarget.preferTool }
          : compiled.spec
        const targetOpts = {
          ...(effectivePodTarget.selectionMode === 'pod' && effectivePodTarget.podName
            ? { pod: effectivePodTarget.podName }
            : { workload: effectivePodTarget.workload, pod: effectivePodTarget.podName || undefined }),
          ...(effectivePodTarget.container ? { container: effectivePodTarget.container } : {}),
          maskedValues: runSecretValues,
        }
        const selfRewrite = rewriteSelfServicePodHttpSpec(spec, effectivePodTarget)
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
        rawOutput = res.rawOutput
        stderr = res.stderr
        exitCode = res.exitCode
        durationMs = res.durationMs
        podLabel = `${res.podName}${res.toolUsed ? ` · ${res.toolUsed}` : ''}`
      } else {
        await onRunPcCommand({
          command: prepareCurlForMetadataCapture(tokenCurl),
          cwd: '',
          parseHttpMeta: true,
          maskedValues: runSecretValues,
          onOutputComplete: (o, code, dur, mach) => {
            rawOutput = o
            exitCode = code
            durationMs = dur
            machineName = mach
          },
        })
      }

      const maskedRaw = maskSecretsInText(rawOutput, runSecretValues)
      const parsed = parseCurlOutput(maskedRaw, durationMs)
      setTestRaw(maskedRaw)
      setTestParsed(parsed)
      setTestStderr(maskSecretsInText(stderr, runSecretValues))
      setTestExitCode(exitCode)
      setTestDurationMs(durationMs)
      setTestMachineName(machineName)
      setTestPodLabel(podLabel)

      const extracted = extractTokenByPath(parsed.body, activeDraft.config.tokenJsonPath)
      if (parsed.statusCode >= 200 && parsed.statusCode < 300 && extracted.token) {
        setExtractedToken(extracted.token)
        setExtractedPath(extracted.matchedPath || activeDraft.config.tokenJsonPath || 'auto')
        setExtractError(null)
        setResultTab('body')
        toast.success(`Lấy Token thành công! (${extracted.matchedPath || 'auto'})`)
      } else {
        setExtractedToken(null)
        setExtractedPath(null)
        setExtractError(
          extracted.errorVi ||
            (parsed.statusCode > 0
              ? `API trả lỗi HTTP ${parsed.statusCode}`
              : `Lệnh kết thúc với exit ${exitCode}`),
        )
        setResultTab(parsed.isJson ? 'body' : 'raw')
        toast.error(extracted.errorVi || `Test Authen thất bại (HTTP ${parsed.statusCode || exitCode})`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi test lấy Token'
      setExtractError(msg)
      setTestRaw(msg)
      setTestExitCode(1)
      toast.error(msg)
    } finally {
      setTesting(false)
    }
  }

  const displayBodyText = useMemo(() => {
    const raw = testParsed?.body || testRaw
    if (!raw) return ''
    if (extractedToken && !revealToken) {
      return maskSecretsInText(raw, [extractedToken])
    }
    return raw
  }, [extractedToken, revealToken, testParsed?.body, testRaw])

  const displayRawText = useMemo(() => {
    if (!testRaw) return ''
    if (extractedToken && !revealToken) {
      return maskSecretsInText(testRaw, [extractedToken])
    }
    return testRaw
  }, [extractedToken, revealToken, testRaw])

  const extractedJsonBody = useMemo(
    () => (displayBodyText ? tryExtractJsonPayload(displayBodyText) : { ok: false as const }),
    [displayBodyText],
  )
  const jwtJsonPayload = useMemo(() => {
    if (!decodedJwt.isJwt) return null
    const value = { header: decodedJwt.header, payload: decodedJwt.payload }
    return { value, pretty: JSON.stringify(value, null, 2) }
  }, [decodedJwt])

  const headerEntries = testParsed ? Object.entries(testParsed.headers) : []

  const handleCopyActiveResult = () => {
    if (resultTab === 'jwt' && jwtJsonPayload) {
      void handleCopy(jwtJsonPayload.pretty, 'result-copy', 'JWT Payload')
      return
    }
    if (resultTab === 'headers') {
      const txt = headerEntries.map(([k, v]) => `${k}: ${v}`).join('\n')
      void handleCopy(txt, 'result-copy', 'Headers')
      return
    }
    if (resultTab === 'stderr') {
      void handleCopy(testStderr, 'result-copy', 'Stderr')
      return
    }
    if (resultTab === 'raw') {
      void handleCopy(displayRawText, 'result-copy', 'Raw output')
      return
    }
    const bodyOut = extractedJsonBody.ok ? extractedJsonBody.pretty : displayBodyText
    void handleCopy(bodyOut, 'result-copy', extractedJsonBody.ok ? 'JSON response' : 'Response body')
  }

  const responseTabsSlot = testRaw ? (
    <div className="flex flex-wrap items-center gap-0.5 text-[10px] font-semibold">
      {(
        [
          { id: 'body', label: 'BODY JSON', show: true },
          { id: 'jwt', label: 'JWT PAYLOAD', show: decodedJwt.isJwt },
          { id: 'headers', label: `HEADERS (${headerEntries.length})`, show: true },
          { id: 'raw', label: 'RAW', show: true },
          { id: 'stderr', label: 'STDERR', show: Boolean(testStderr) },
        ] as const
      )
        .filter((t) => t.show)
        .map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setResultTab(t.id)}
            className={cn(
              'rounded px-2 py-1 transition',
              resultTab === t.id
                ? 'bg-gray-800 text-white'
                : 'text-gray-400 hover:bg-gray-800/50 hover:text-gray-200',
            )}
          >
            {t.label}
          </button>
        ))}
    </div>
  ) : null

  const isJsonBodyActive =
    (resultTab === 'body' && extractedJsonBody.ok) || (resultTab === 'jwt' && Boolean(jwtJsonPayload))

  const openLinkedApisForPreset = (preset: CloudApiTokenPreset) => {
    loadPresetIntoEditor(preset, true)
    setEditorTab('token')
    window.setTimeout(() => {
      linkedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }, 80)
  }

  const ctxMenuPreset = presetCtxMenu?.preset ?? null
  const ctxMenuLinkedCount = ctxMenuPreset
    ? linkedCommandsByPresetId.get(ctxMenuPreset.id)?.length ?? 0
    : 0
  const ctxMenuCanModify = ctxMenuPreset ? canModifyPreset(ctxMenuPreset) : false

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 lg:h-full lg:overflow-hidden">
      {/* Mobile Pane Switcher */}
      <div className="flex shrink-0 items-center gap-1 rounded-xl border border-hairline bg-canvas-card/90 p-1 lg:hidden dark:border-gray-800 dark:bg-dark-elevated/90">
        {(
          [
            { id: 'list', label: `Danh sách (${filteredPresets.length})` },
            { id: 'editor', label: 'Cấu hình' },
            { id: 'result', label: 'Kết quả' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={cn(
              'flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition',
              mobilePane === tab.id
                ? 'bg-canvas text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark dark:text-gray-100 dark:ring-gray-700'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 3-Column Full-Height Desktop Workspace */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row lg:overflow-hidden">
        {/* Column 1: Preset Sidebar */}
        <aside
          className={cn(
            'min-h-0 flex-col gap-2 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-2.5 shadow-sm backdrop-blur-xl lg:flex lg:w-[320px] lg:shrink-0 xl:w-[345px] dark:border-gray-800 dark:bg-dark-elevated/90',
            mobilePane === 'list' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
          )}
        >
          {/* Compact 2-row header */}
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 text-[11px] dark:border-gray-700/80 dark:bg-dark">
              {(
                [
                  { id: 'personal', label: 'Cá nhân', count: personalCount },
                  { id: 'shared', label: 'Chung', count: sharedCount },
                ] as const
              ).map((t) => {
                const active = scopeFilter === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setScopeFilter((prev) => (prev === t.id ? 'ALL' : t.id))}
                    title={active ? 'Bấm lại để hiện tất cả' : `Chỉ hiện ${t.label}`}
                    className={cn(
                      'inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-semibold transition',
                      active
                        ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                        : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                    )}
                  >
                    <span>{t.label}</span>
                    <span className="font-mono text-[10px] font-medium text-ink-muted">{t.count}</span>
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              onClick={() => startCreateNew()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-semibold text-ink transition hover:border-primary/50 hover:text-primary dark:border-gray-700/80 dark:bg-dark dark:text-gray-100"
            >
              <Plus size={13} /> Mới
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên, App gửi, App nhận..."
                className="h-8 w-full rounded-lg border border-hairline bg-canvas pl-8 pr-7 text-xs outline-none focus:border-primary dark:border-gray-700/80 dark:bg-dark dark:text-gray-100"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                  title="Xoá tìm kiếm"
                  aria-label="Xoá tìm kiếm"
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
                    'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-canvas text-ink-muted transition hover:border-primary/50 hover:text-ink dark:bg-dark',
                    activeFilterCount > 0
                      ? 'border-primary/50 text-primary dark:border-primary/50'
                      : 'border-hairline dark:border-gray-700/80',
                  )}
                  title="Lọc theo môi trường, phạm vi & Secret"
                  aria-label="Bộ lọc Preset"
                >
                  <Filter size={13} />
                  {activeFilterCount > 0 && (
                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 space-y-3 p-3">
                <div className="space-y-1.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Phạm vi
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-hairline bg-canvas p-0.5 text-[10.5px] dark:border-gray-700 dark:bg-dark">
                    {(
                      [
                        { id: 'ALL', label: 'Tất cả' },
                        { id: 'shared', label: 'Chung' },
                        { id: 'personal', label: 'Cá nhân' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setScopeFilter(opt.id)}
                        className={cn(
                          'rounded-md py-1 font-semibold transition',
                          scopeFilter === opt.id
                            ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100'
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
                    Môi trường
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-hairline bg-canvas p-0.5 text-[10.5px] dark:border-gray-700 dark:bg-dark">
                    {(
                      [
                        { id: 'ALL', label: 'Tất cả', dot: '' },
                        { id: 'SIT', label: `SIT (${sitCount})`, dot: 'bg-emerald-500' },
                        { id: 'UAT', label: `UAT (${uatCount})`, dot: 'bg-sky-500' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setEnvFilter(opt.id)
                          onControlledEnvChange?.(opt.id)
                        }}
                        className={cn(
                          'inline-flex items-center justify-center gap-1 rounded-md py-1 font-semibold transition',
                          envFilter === opt.id
                            ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {opt.dot && <span className={cn('h-1.5 w-1.5 rounded-full', opt.dot)} />}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Trạng thái Secret
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-hairline bg-canvas p-0.5 text-[10.5px] dark:border-gray-700 dark:bg-dark">
                    {(
                      [
                        { id: 'ALL', label: 'Tất cả' },
                        { id: 'has', label: 'Có' },
                        { id: 'missing', label: 'Thiếu' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSecretFilter(opt.id)}
                        className={cn(
                          'rounded-md py-1 font-semibold transition',
                          secretFilter === opt.id
                            ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setScopeFilter('ALL')
                      setSecretFilter('ALL')
                      if (controlledEnv === undefined) setEnvFilter('ALL')
                    }}
                    className="w-full rounded-lg border border-hairline bg-canvas py-1.5 text-[11px] font-semibold text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark"
                  >
                    Đặt lại bộ lọc
                  </button>
                )}
              </PopoverContent>
            </Popover>

            <button
              type="button"
              onClick={() =>
                setAuthExpandCtrl((prev) => ({ epoch: prev.epoch + 1, open: !prev.open }))
              }
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted hover:border-primary/50 hover:text-ink dark:border-gray-700/80 dark:bg-dark"
              title={authExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
              aria-label={authExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
            >
              {authExpandCtrl.open ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
            {filteredPresets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-hairline p-6 text-center text-xs text-ink-muted dark:border-gray-700">
                Không có cấu hình Authen phù hợp.
              </div>
            ) : (
              authTreeNodes.map((node) => {
                const isOpen = Boolean(search.trim()) || Boolean(openAuthFolders[node.id])
                return (
                  <div key={node.id} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenAuthFolders((prev) => ({ ...prev, [node.id]: !isOpen }))
                      }
                      className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left transition hover:border-hairline hover:bg-canvas dark:hover:border-gray-800 dark:hover:bg-dark"
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-1.5">
                        {isOpen ? (
                          <ChevronDown size={13} className="shrink-0 text-ink-muted" />
                        ) : (
                          <ChevronRight size={13} className="shrink-0 text-ink-muted" />
                        )}
                        {isOpen ? (
                          <FolderOpen size={14} className="shrink-0 text-ink-muted" />
                        ) : (
                          <Folder size={14} className="shrink-0 text-ink-muted" />
                        )}
                        <span className="shrink-0 font-mono text-[11.5px] font-semibold text-ink dark:text-gray-100">
                          {node.label}
                        </span>
                        <span className="truncate text-[10px] text-ink-muted">{node.subtitle}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-canvas px-1.5 py-0 font-mono text-[10px] font-medium text-ink-muted dark:bg-dark">
                        {node.presets.length}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="ml-3 space-y-1 border-l border-hairline/70 pl-1.5 dark:border-gray-800">
                        {node.presets.map((preset) => {
                          const env = detectPresetEnv(preset)
                          const linkedCount = linkedCommandsByPresetId.get(preset.id)?.length ?? 0
                          const isSelected = !creating && selectedId === preset.id
                          const placementLabel =
                            PLACEMENT_BADGE_LABEL[preset.config?.placement || 'custom'] || 'Tuỳ chỉnh'
                          return (
                            <div
                              key={preset.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => loadPresetIntoEditor(preset, true)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  loadPresetIntoEditor(preset, true)
                                }
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                                setPresetCtxMenu({
                                  preset,
                                  x: e.clientX,
                                  y: e.clientY,
                                  align: 'start',
                                })
                              }}
                              className={cn(
                                'group/card flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                                isSelected
                                  ? 'border-primary/50 bg-primary/10 shadow-sm dark:border-primary/50 dark:bg-primary/15'
                                  : 'border-hairline/60 bg-canvas/70 hover:border-hairline hover:bg-canvas dark:border-gray-800 dark:bg-dark/60 dark:hover:border-gray-700',
                              )}
                            >
                              <div className="flex items-start justify-between gap-1.5">
                                <span className="line-clamp-2 min-w-0 flex-1 text-[11.5px] font-semibold leading-snug text-ink dark:text-gray-100">
                                  {preset.name.replace(/^\[(SIT|UAT)\]\s*/i, '')}
                                </span>
                                <div className="flex shrink-0 items-center gap-0.5">
                                  {env && envFilter === 'ALL' && (
                                    <span className="mr-0.5 inline-flex items-center gap-1 rounded border border-hairline bg-canvas-card px-1 py-0 font-mono text-[8.5px] font-semibold uppercase text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
                                      <span
                                        className={cn(
                                          'h-1.5 w-1.5 rounded-full',
                                          env === 'sit' ? 'bg-emerald-500' : 'bg-sky-500',
                                        )}
                                      />
                                      {env}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    disabled={testing}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      void handleTestGetToken(preset)
                                    }}
                                    className={cn(
                                      'inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-canvas-card hover:text-primary disabled:opacity-45 dark:hover:bg-dark-elevated',
                                      isSelected
                                        ? 'opacity-100'
                                        : 'opacity-100 lg:opacity-0 lg:group-hover/card:opacity-100 lg:focus-visible:opacity-100',
                                    )}
                                    title="Test lấy Token"
                                    aria-label="Test lấy Token"
                                  >
                                    <Zap size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      const rect = e.currentTarget.getBoundingClientRect()
                                      setPresetCtxMenu({
                                        preset,
                                        x: rect.right,
                                        y: rect.bottom + 4,
                                        align: 'end',
                                      })
                                    }}
                                    className={cn(
                                      'inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated',
                                      isSelected
                                        ? 'opacity-100'
                                        : 'opacity-100 lg:opacity-0 lg:group-hover/card:opacity-100 lg:focus-visible:opacity-100',
                                    )}
                                    title="Tuỳ chọn Preset"
                                    aria-label="Tuỳ chọn Preset"
                                  >
                                    <MoreHorizontal size={12} />
                                  </button>
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1.5 text-[10px]">
                                <span className="truncate font-mono text-ink-muted">
                                  {preset.senderApp || '?'} → {preset.receiverApp || '?'}
                                </span>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <span className="rounded bg-canvas-card px-1 py-0 text-[9px] text-ink-muted dark:bg-dark-elevated">
                                    {placementLabel}
                                  </span>
                                  <span
                                    className={cn(
                                      'h-1.5 w-1.5 shrink-0 rounded-full',
                                      preset.hasSecret ? 'bg-emerald-500' : 'bg-red-500',
                                    )}
                                    title={preset.hasSecret ? 'Đã lưu Secret' : 'Thiếu Secret'}
                                  />
                                  {linkedCount > 0 && (
                                    <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-medium text-ink-muted">
                                      <Link2 size={9} /> {linkedCount}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </aside>

        {/* Column 2: Tabbed Calm Editor */}
        <section
          className={cn(
            'min-h-0 min-w-0 flex-1 flex-col rounded-2xl border border-hairline/80 bg-canvas-card/90 shadow-sm backdrop-blur-xl lg:flex lg:overflow-hidden dark:border-gray-800 dark:bg-dark-elevated/90',
            mobilePane === 'editor' ? 'flex' : 'hidden lg:flex',
          )}
        >
          {/* Calm Top Action Bar: 1 primary CTA + neutral Save + overflow DropdownMenu */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline/70 px-3.5 py-2.5 dark:border-gray-800">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted dark:border-gray-700/80 dark:bg-dark">
                <KeyRound size={13} />
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold text-ink dark:text-gray-100">
                  {creating ? 'Tạo cấu hình Authen mới' : draft.name || 'Cấu hình Authen'}
                </h2>
                {!creating && selectedPreset && !canModifySelected && (
                  <span className="rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark">
                    Chỉ xem
                  </span>
                )}
                {isDirty && canModifySelected && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                    Chưa lưu
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {/* 1 solid primary CTA */}
              <button
                type="button"
                disabled={testing || !draft.config.url.trim()}
                onClick={() => void handleTestGetToken()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[11.5px] font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:opacity-45"
              >
                {testing ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                <span>Test lấy Token</span>
              </button>

              {/* Neutral Save (subtly highlighted when dirty) */}
              {canModifySelected ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(false)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-semibold transition disabled:opacity-45',
                    isDirty || creating
                      ? 'border-primary/50 bg-primary/10 text-primary hover:bg-primary/15'
                      : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700/80 dark:bg-dark dark:text-gray-200',
                  )}
                >
                  {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                  <span>Lưu</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-[11.5px] font-semibold text-ink-body transition hover:border-primary/40 hover:text-primary disabled:opacity-45 dark:border-gray-700/80 dark:bg-dark dark:text-gray-200"
                >
                  <Copy size={12} /> <span>Lưu bản sao</span>
                </button>
              )}

              {/* Overflow DropdownMenu */}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink dark:border-gray-700/80 dark:bg-dark dark:hover:text-gray-100"
                    title="Thao tác khác"
                    aria-label="Thao tác khác"
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuItem
                    disabled={!liveTokenCommands?.curlFull}
                    onSelect={() =>
                      void handleCopy(
                        liveTokenCommands?.curlFull || '',
                        'top-curl',
                        'cURL lấy Token (đủ URL, Secret & param)',
                      )
                    }
                  >
                    {copiedKey === 'top-curl' ? (
                      <Check size={13} className="text-emerald-500" />
                    ) : (
                      <Copy size={13} className="text-ink-muted" />
                    )}
                    <span>Copy cURL lấy Token</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!liveTokenCommands?.wgetFull}
                    onSelect={() =>
                      void handleCopy(
                        liveTokenCommands?.wgetFull || '',
                        'top-wget',
                        'wget lấy Token (đủ URL, Secret & param)',
                      )
                    }
                  >
                    {copiedKey === 'top-wget' ? (
                      <Check size={13} className="text-emerald-500" />
                    ) : (
                      <Copy size={13} className="text-ink-muted" />
                    )}
                    <span>Copy wget lấy Token</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {!creating && selectedPreset && (
                    <DropdownMenuItem onSelect={() => handleDuplicatePreset()}>
                      <Copy size={13} className="text-ink-muted" />
                      <span>Nhân bản vào Cá nhân</span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => startCreateNew()}>
                    <Plus size={13} className="text-ink-muted" />
                    <span>Tạo Preset mới</span>
                  </DropdownMenuItem>
                  {!creating && selectedPreset && canModifySelected && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => {
                          void handleDeletePreset(selectedPreset)
                        }}
                        className="text-red-600 focus:bg-red-500/10 focus:text-red-600 data-[highlighted]:bg-red-500/10 data-[highlighted]:text-red-600 dark:text-red-400"
                      >
                        <Trash2 size={13} />
                        <span>Xoá Preset...</span>
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* 3-Step Calm Bottom-Border Tabs */}
          <Tabs
            value={editorTab}
            onValueChange={(v) => setEditorTab(v as 'credentials' | 'request' | 'token')}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <TabsList className={CALM_TAB_LIST_CLS}>
              <TabsTrigger value="credentials" className={CALM_TAB_TRIGGER_CLS}>
                <span>1. Xác thực</span>
              </TabsTrigger>
              <TabsTrigger value="request" className={CALM_TAB_TRIGGER_CLS}>
                <span>2. Request &amp; Đích</span>
              </TabsTrigger>
              <TabsTrigger value="token" className={CALM_TAB_TRIGGER_CLS}>
                <span>3. Token &amp; API</span>
                {linkedApisForSelected.length > 0 && (
                  <span className="font-mono text-[10px] font-medium text-ink-muted">
                    {linkedApisForSelected.length}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>

            {/* Step 1: Credentials / Identity */}
            <TabsContent
              value="credentials"
              className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <label className="flex flex-col gap-1 sm:col-span-8">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Tên cấu hình Authen
                  </span>
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={draft.name}
                    onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="VD: [SIT] QLKSGTC → QLDTXDCB Đầu tư XDCB"
                    className="min-h-[36px] rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                </label>

                <div className="flex flex-col gap-1 sm:col-span-4">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Phạm vi lưu
                  </span>
                  <CustomSelect
                    size="sm"
                    disabled={!canModifySelected}
                    value={draft.scope}
                    onChange={(v) =>
                      setDraft((prev) => ({ ...prev, scope: v === 'shared' ? 'shared' : 'personal' }))
                    }
                    options={[
                      { value: 'personal', label: 'Cá nhân' },
                      { value: 'shared', label: 'Dùng chung team' },
                    ]}
                    className="w-full"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Mẫu truyền thông tin xác thực
                </span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(['iam-basic', 'form', 'json', 'headers'] as const).map((tplId) => {
                    const tpl = PLACEMENT_TEMPLATES[tplId]
                    const active = draft.config.placement === tplId
                    return (
                      <button
                        key={tplId}
                        type="button"
                        disabled={!canModifySelected}
                        onClick={() => handleApplyPlacement(tplId)}
                        className={cn(
                          'flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition disabled:opacity-60',
                          active
                            ? 'border-primary/55 bg-primary/10 text-ink dark:text-gray-100'
                            : 'border-hairline bg-canvas text-ink-body hover:border-hairline hover:bg-canvas-soft dark:border-gray-700/80 dark:bg-dark dark:text-gray-200',
                        )}
                      >
                        <span className="text-[11px] font-semibold">{tpl.label}</span>
                        <span className="line-clamp-1 text-[9.5px] text-ink-muted">{tpl.shortDesc}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <label className="flex flex-col gap-1 sm:col-span-4">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    App gửi (Client ID)
                  </span>
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={draft.senderApp}
                    onChange={(e) => setDraft((prev) => ({ ...prev, senderApp: e.target.value }))}
                    placeholder="VD: APP_012"
                    className="min-h-[36px] rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                </label>

                <label className="flex flex-col gap-1 sm:col-span-4">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    App nhận (Audience)
                  </span>
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={draft.receiverApp}
                    onChange={(e) => setDraft((prev) => ({ ...prev, receiverApp: e.target.value }))}
                    placeholder="VD: GSGDCK, APP_011"
                    className="min-h-[36px] rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                </label>

                <label className="flex flex-col gap-1 sm:col-span-4">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Secret (AES-256-GCM)
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type={showSecret ? 'text' : 'password'}
                      disabled={!canModifySelected}
                      value={draft.secret}
                      onChange={(e) => setDraft((prev) => ({ ...prev, secret: e.target.value }))}
                      placeholder={selectedPreset?.hasSecret ? '•••••• (đã lưu)' : 'Nhập client secret'}
                      className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((v) => !v)}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark"
                      title={showSecret ? 'Ẩn Secret' : 'Hiện Secret'}
                      aria-label={showSecret ? 'Ẩn Secret' : 'Hiện Secret'}
                    >
                      {showSecret ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  </div>
                </label>
              </div>

              <div className="rounded-lg border border-hairline/70 bg-canvas/70 px-3 py-2 text-[11px] text-ink-muted dark:border-gray-800 dark:bg-dark/60">
                Biến tự động trong Headers / Body:{' '}
                <code className="font-mono text-primary">{'{{APP_SEND}}'}</code>,{' '}
                <code className="font-mono text-primary">{'{{APP_RECV}}'}</code>,{' '}
                <code className="font-mono text-primary">{'{{APP_SECRET}}'}</code>,{' '}
                <code className="font-mono text-primary">{'{{BASIC_AUTH}}'}</code> (Base64 của{' '}
                <code className="font-mono">APP_SEND:APP_SECRET</code>).
              </div>
            </TabsContent>

            {/* Step 2: Endpoint, Target Pill, Headers, Body & Preview */}
            <TabsContent
              value="request"
              className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 text-[11px] dark:border-gray-700/80 dark:bg-dark">
                  <button
                    type="button"
                    disabled={!canModifySelected}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        config: { ...prev.config, executeTarget: 'same' },
                      }))
                    }
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-semibold transition',
                      draft.config.executeTarget !== 'pc'
                        ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <Server size={12} className="text-sky-500" /> Trong Pod K8s
                  </button>
                  <button
                    type="button"
                    disabled={!canModifySelected}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        config: { ...prev.config, executeTarget: 'pc' },
                      }))
                    }
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-semibold transition',
                      draft.config.executeTarget === 'pc'
                        ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <Monitor size={12} className="text-emerald-500" /> Từ PC Agent
                  </button>
                </div>

                {draft.config.executeTarget !== 'pc' && (
                  <PodApiTargetBar
                    variant="pill"
                    activeTemplateId={activeTemplateId}
                    activeTemplateTitle={activeTemplateTitle}
                    allTemplateOptions={allTemplateOptions}
                    cloudK8sConfigs={cloudK8sConfigs}
                    localK8sConfigs={localK8sConfigs}
                    transport={k8sTransport}
                    needsAgentUpgrade={needsPodAgentUpgrade}
                    onUpgradeAgent={onUpgradeAgent}
                    onOpenK8sSetup={onOpenK8sSetup}
                    value={podTarget}
                    onChange={setPodTarget}
                    onResolvedPodChange={setResolvedPodName}
                    onInsertUrlHint={(prefix) =>
                      setDraft((prev) => ({
                        ...prev,
                        config: { ...prev.config, url: `${prefix}oauth2/token` },
                      }))
                    }
                  />
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="w-full shrink-0 sm:w-24">
                    <CustomSelect
                      size="sm"
                      disabled={!canModifySelected}
                      value={draft.config.method}
                      onChange={(v) =>
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, method: v === 'GET' ? 'GET' : 'POST' },
                        }))
                      }
                      options={[
                        { value: 'POST', label: 'POST' },
                        { value: 'GET', label: 'GET' },
                      ]}
                      className="w-full"
                    />
                  </div>
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={draft.config.url}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        config: { ...prev.config, url: e.target.value },
                      }))
                    }
                    placeholder="http://iam-be.cdt-qtht.svc.cluster.local:3012/iam-be/oauth2/token"
                    className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="font-medium text-ink-muted">Điền nhanh:</span>
                  {['{{IAM_K8S_URL_SIT}}/oauth2/token', '{{IAM_K8S_URL_UAT}}/oauth2/token'].map(
                    (urlTpl) => (
                      <button
                        key={urlTpl}
                        type="button"
                        disabled={!canModifySelected}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            config: { ...prev.config, url: urlTpl },
                          }))
                        }
                        className="rounded border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                      >
                        {urlTpl}
                      </button>
                    ),
                  )}
                </div>
              </div>

              {/* Headers Editor */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Headers
                  </span>
                  {canModifySelected && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          config: {
                            ...prev.config,
                            headers: [...(prev.config.headers || []), { key: '', value: '' }],
                          },
                        }))
                      }
                      className="text-[10.5px] font-semibold text-primary hover:underline"
                    >
                      + Thêm Header
                    </button>
                  )}
                </div>
                {(draft.config.headers || []).map((h, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
                    <input
                      type="text"
                      disabled={!canModifySelected}
                      value={h.key}
                      onChange={(e) => {
                        const next = [...(draft.config.headers || [])]
                        next[idx] = { ...next[idx], key: e.target.value }
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, headers: next },
                        }))
                      }}
                      placeholder="Authorization"
                      className="rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] outline-none focus:border-primary sm:col-span-4 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    <div className="flex items-center gap-1 sm:col-span-8">
                      <input
                        type="text"
                        disabled={!canModifySelected}
                        value={h.value}
                        onChange={(e) => {
                          const next = [...(draft.config.headers || [])]
                          next[idx] = { ...next[idx], value: e.target.value }
                          setDraft((prev) => ({
                            ...prev,
                            config: { ...prev.config, headers: next },
                          }))
                        }}
                        placeholder="Basic {{BASIC_AUTH}}"
                        className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                      />
                      {canModifySelected && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = (draft.config.headers || []).filter((_, i) => i !== idx)
                            setDraft((prev) => ({
                              ...prev,
                              config: { ...prev.config, headers: next },
                            }))
                          }}
                          className="rounded p-1 text-ink-muted hover:text-error"
                          title="Xoá header"
                          aria-label="Xoá header"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {draft.config.method !== 'GET' && (
                <div className="space-y-1.5 rounded-lg border border-hairline/75 bg-canvas/70 p-2.5 dark:border-gray-800 dark:bg-dark/60">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                        Body Params
                      </span>
                      <div className="inline-flex rounded-md border border-hairline bg-canvas-card p-0.5 text-[9.5px] dark:border-gray-700 dark:bg-dark-elevated">
                        {(['kv', 'raw'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              if (m === 'kv') {
                                const raw = draft.config.bodyTemplate || ''
                                const detected = detectHttpBodyMode(raw, draft.config.headers)
                                if (detected === 'json-kv') {
                                  const parsed = parseJsonObjectRows(raw)
                                  if (parsed.ok) {
                                    setBodyKvRows(
                                      parsed.rows.map((r) => ({
                                        id: r.id,
                                        key: r.key,
                                        value: r.value,
                                        enabled: r.enabled,
                                      })),
                                    )
                                  }
                                } else {
                                  setBodyKvRows(parseFormUrlencodedRows(raw))
                                }
                              }
                              setBodyEditMode(m)
                            }}
                            className={cn(
                              'rounded px-1.5 py-0.5 font-semibold transition',
                              bodyEditMode === m
                                ? 'bg-canvas text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark dark:text-gray-100'
                                : 'text-ink-muted hover:text-ink',
                            )}
                          >
                            {m === 'kv' ? 'Key-Value' : 'Raw'}
                          </button>
                        ))}
                      </div>
                    </div>
                    {canModifySelected && bodyEditMode === 'kv' && (
                      <button
                        type="button"
                        onClick={() =>
                          commitBodyKvRows([
                            ...bodyKvRows,
                            { id: makeParamRowId(), key: '', value: '', enabled: true },
                          ])
                        }
                        className="text-[10.5px] font-semibold text-primary hover:underline"
                      >
                        + Thêm Param
                      </button>
                    )}
                  </div>

                  {bodyEditMode === 'kv' ? (
                    bodyKvRows.length === 0 ? (
                      <p className="text-[11px] text-ink-muted">
                        Chưa có body param — bấm <strong>+ Thêm Param</strong> (vd:{' '}
                        <code className="font-mono">grant_type=client_credentials</code>,{' '}
                        <code className="font-mono">audience={'{{APP_RECV}}'}</code>).
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {bodyKvRows.map((row) => (
                          <div key={row.id} className="grid grid-cols-12 items-center gap-1.5">
                            <div className="col-span-5 flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                disabled={!canModifySelected}
                                checked={row.enabled}
                                onChange={(e) =>
                                  commitBodyKvRows(
                                    bodyKvRows.map((r) =>
                                      r.id === row.id ? { ...r, enabled: e.target.checked } : r,
                                    ),
                                  )
                                }
                                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                              />
                              <input
                                type="text"
                                disabled={!canModifySelected}
                                value={row.key}
                                onChange={(e) =>
                                  commitBodyKvRows(
                                    bodyKvRows.map((r) =>
                                      r.id === row.id ? { ...r, key: e.target.value } : r,
                                    ),
                                  )
                                }
                                placeholder="Key (vd: audience)"
                                className={cn(
                                  'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11px] outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                                  !row.enabled && 'opacity-50 line-through',
                                )}
                              />
                            </div>
                            <div className="col-span-7 flex items-center gap-1">
                              <input
                                type="text"
                                disabled={!canModifySelected}
                                value={row.value}
                                onChange={(e) =>
                                  commitBodyKvRows(
                                    bodyKvRows.map((r) =>
                                      r.id === row.id ? { ...r, value: e.target.value } : r,
                                    ),
                                  )
                                }
                                placeholder="Value (vd: {{APP_RECV}})"
                                className={cn(
                                  'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11px] outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                                  !row.enabled && 'opacity-50',
                                )}
                              />
                              {canModifySelected && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitBodyKvRows(bodyKvRows.filter((r) => r.id !== row.id))
                                  }
                                  className="rounded p-1 text-ink-muted hover:text-error"
                                  title="Xoá param"
                                  aria-label="Xoá param"
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : (
                    <textarea
                      rows={3}
                      disabled={!canModifySelected}
                      value={draft.config.bodyTemplate || ''}
                      onChange={(e) => {
                        const val = e.target.value
                        lastBodyTplEmittedRef.current = val
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, bodyTemplate: val, placement: 'custom' },
                        }))
                      }}
                      placeholder="grant_type=client_credentials&audience={{APP_RECV}}"
                      className="w-full rounded-lg border border-hairline bg-[#0d1117] p-2 font-mono text-[11px] text-gray-100 outline-none focus:border-primary dark:border-gray-700"
                    />
                  )}
                </div>
              )}

              <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                <Switch
                  id="auth-insecure-switch"
                  disabled={!canModifySelected}
                  checked={Boolean(draft.config.insecure)}
                  onCheckedChange={(checked) =>
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, insecure: checked },
                    }))
                  }
                />
                <label htmlFor="auth-insecure-switch" className="cursor-pointer">
                  Bỏ qua lỗi SSL nội bộ (<code className="font-mono">-k</code>)
                </label>
              </div>

              {/* Live cURL / wget Preview */}
              {liveTokenCommands && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider">
                        <ShieldCheck size={11} className="text-emerald-500" />
                        Xem trước lệnh
                      </span>
                      <div className="inline-flex rounded-md border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
                        {(['curl', 'wget'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => setPreviewFormat(fmt)}
                            className={cn(
                              'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                              previewFormat === fmt
                                ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark-elevated dark:text-gray-100'
                                : 'text-ink-muted hover:text-ink',
                            )}
                          >
                            {fmt === 'curl' ? 'cURL' : 'wget'}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => setRevealPreviewSecret((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark"
                      >
                        {revealPreviewSecret ? <EyeOff size={10} /> : <Eye size={10} />}
                        <span>{revealPreviewSecret ? 'Ẩn Secret' : 'Hiện đủ'}</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={previewFormat === 'wget' ? !liveTokenCommands.wgetFull : !liveTokenCommands.curlFull}
                      onClick={() =>
                        void handleCopy(
                          previewFormat === 'wget'
                            ? liveTokenCommands.wgetFull
                            : liveTokenCommands.curlFull,
                          'preview-cmd',
                          `${previewFormat === 'wget' ? 'wget' : 'cURL'} lấy Token (đủ value)`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded border border-hairline bg-canvas px-2 py-0.5 font-semibold text-ink-body hover:border-primary/40 hover:text-primary disabled:opacity-40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                    >
                      {copiedKey === 'preview-cmd' ? (
                        <Check size={10} className="text-emerald-500" />
                      ) : (
                        <Copy size={10} />
                      )}
                      <span>Copy {previewFormat === 'wget' ? 'wget' : 'cURL'}</span>
                    </button>
                  </div>
                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-gray-800 bg-[#0d1117] p-2.5 font-mono text-[10.5px] leading-relaxed text-emerald-200">
                    {previewFormat === 'wget'
                      ? (revealPreviewSecret
                          ? liveTokenCommands.wgetFull
                          : liveTokenCommands.wgetMasked) ||
                        liveTokenCommands.errorVi ||
                        'Không tạo được lệnh wget.'
                      : revealPreviewSecret
                        ? liveTokenCommands.curlFull
                        : liveTokenCommands.curlMasked}
                  </pre>
                </div>
              )}
            </TabsContent>

            {/* Step 3: Token Extraction, JWT preview & Linked APIs */}
            <TabsContent
              value="token"
              className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
            >
              <div className="space-y-2.5 rounded-xl border border-hairline/75 bg-canvas/70 p-3 dark:border-gray-800 dark:bg-dark/60">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                  <label className="flex flex-col gap-1 sm:col-span-5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      JSON Path lấy Token (trống = tự dò)
                    </span>
                    <input
                      type="text"
                      disabled={!canModifySelected}
                      value={draft.config.tokenJsonPath || ''}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, tokenJsonPath: e.target.value },
                        }))
                      }
                      placeholder="access_token"
                      className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                  </label>

                  <label className="flex flex-col gap-1 sm:col-span-4">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Header gắn vào API
                    </span>
                    <input
                      type="text"
                      disabled={!canModifySelected}
                      value={draft.config.injectHeaderName || 'Authorization'}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, injectHeaderName: e.target.value },
                        }))
                      }
                      placeholder="Authorization"
                      className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                  </label>

                  <label className="flex flex-col gap-1 sm:col-span-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Prefix
                    </span>
                    <input
                      type="text"
                      disabled={!canModifySelected}
                      value={draft.config.injectPrefix ?? 'Bearer '}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, injectPrefix: e.target.value },
                        }))
                      }
                      placeholder="Bearer "
                      className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                  </label>
                </div>

                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 font-mono text-[10.5px] text-emerald-800 dark:text-emerald-200">
                  Tự chèn vào API: <strong>{draft.config.injectHeaderName || 'Authorization'}:</strong>{' '}
                  {draft.config.injectPrefix ?? 'Bearer '}
                  &lt;token&gt; <span className="text-ink-muted">· hoặc dùng biến {'{{AUTO_TOKEN}}'}</span>
                </div>

                {/* Compact JWT preview snapshot when test already succeeded */}
                {extractedToken && (
                  <div className="space-y-1.5 rounded-lg border border-hairline bg-canvas-card p-2.5 text-[11px] dark:border-gray-700 dark:bg-dark-elevated">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-ink dark:text-gray-100">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        Token mới nhất ({extractedPath || 'auto'})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setResultTab(decodedJwt.isJwt ? 'jwt' : 'body')
                          setMobilePane('result')
                        }}
                        className="text-[10.5px] font-semibold text-primary hover:underline"
                      >
                        Xem đầy đủ ở cột Kết quả →
                      </button>
                    </div>
                    <p className="break-all font-mono text-[10.5px] text-ink-muted">
                      {revealToken ? extractedToken : maskTokenMiddle(extractedToken)}
                    </p>
                    {decodedJwt.isJwt && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-ink-muted">
                        <span>
                          sub/client:{' '}
                          <strong className="text-ink dark:text-gray-100">
                            {decodedJwt.summary.clientId || decodedJwt.summary.subject || '—'}
                          </strong>
                        </span>
                        <span>
                          aud:{' '}
                          <strong className="text-ink dark:text-gray-100">
                            {decodedJwt.summary.audiences.join(', ') || '—'}
                          </strong>
                        </span>
                        {jwtExpiryInfo && (
                          <span className={jwtExpiryInfo.expired ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}>
                            {jwtExpiryInfo.text}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Linked APIs Manager */}
              {!creating && selectedPreset ? (
                <div
                  ref={linkedSectionRef}
                  className="space-y-2.5 rounded-xl border border-hairline/75 bg-canvas/70 p-3 dark:border-gray-800 dark:bg-dark/60"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink dark:text-gray-100">
                      API đang dùng cấu hình này ({linkedApisForSelected.length})
                    </span>
                    {linkedApisForSelected.length > 3 && (
                      <div className="relative w-full sm:w-52">
                        <Search
                          size={11}
                          className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-muted"
                        />
                        <input
                          type="text"
                          value={linkedApiFilter}
                          onChange={(e) => setLinkedApiFilter(e.target.value)}
                          placeholder="Lọc API liên kết..."
                          className="h-7 w-full rounded-md border border-hairline bg-canvas-card pl-6 pr-6 text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                        />
                        {linkedApiFilter && (
                          <button
                            type="button"
                            onClick={() => setLinkedApiFilter('')}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                          >
                            <X size={11} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {attachableApiOptions.length > 0 && (
                    <div className="flex flex-col gap-1.5 sm:flex-row">
                      <div className="min-w-0 flex-1">
                        <CustomSelect
                          size="sm"
                          ariaLabel="Chọn API để gắn Authen"
                          value={attachApiId}
                          onChange={setAttachApiId}
                          options={[
                            { value: '', label: '+ Chọn API Pod để gắn vào preset này...' },
                            ...attachableApiOptions,
                          ]}
                          className="w-full"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={!attachApiId || linkingApi}
                        onClick={() => void handleAttachApi()}
                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas-card px-3 text-[11px] font-semibold text-ink hover:border-primary/50 hover:text-primary disabled:opacity-45 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      >
                        {linkingApi ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />}
                        <span>Gắn API</span>
                      </button>
                    </div>
                  )}

                  {linkedApisForSelected.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-hairline px-3 py-3 text-center text-[11px] text-ink-muted dark:border-gray-700">
                      Chưa có API nào gắn cấu hình Authen này.
                    </p>
                  ) : visibleLinkedApis.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-hairline px-3 py-3 text-center text-[11px] text-ink-muted dark:border-gray-700">
                      Không có API liên kết khớp từ khoá &ldquo;{linkedApiFilter}&rdquo;.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {visibleLinkedApis.map((cmd) => {
                        const method = extractCurlMethod(cmd.command)
                        const endpointPath = extractShortEndpointPath(cmd.command)
                        const canEditCmd =
                          cmd.scope === 'personal'
                            ? cmd.userId === currentUserId
                            : cmd.userId === currentUserId || isAdmin
                        return (
                          <div
                            key={cmd.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline/75 bg-canvas-card px-2.5 py-2 dark:border-gray-800 dark:bg-dark-elevated"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={cn(
                                    'shrink-0 rounded px-1.5 py-0 font-mono text-[9.5px] font-bold',
                                    METHOD_BADGE[method] || METHOD_BADGE.GET,
                                  )}
                                >
                                  {method}
                                </span>
                                <span className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                                  {cmd.name}
                                </span>
                              </div>
                              {endpointPath && (
                                <p className="truncate pl-10 font-mono text-[10px] text-ink-muted">
                                  {endpointPath}
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenApiInCallTab(cmd.id)}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-semibold text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                                title="Mở API này bên tab Gọi API Pod"
                              >
                                <Play size={10} />
                                <span>Gọi API</span>
                                <ArrowUpRight size={10} />
                              </button>
                              {canEditCmd && (
                                <button
                                  type="button"
                                  disabled={linkingApi}
                                  onClick={() => void handleDetachApi(cmd)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-hairline text-ink-muted hover:border-error/50 hover:text-error dark:border-gray-700"
                                  title="Gỡ liên kết Authen khỏi API này"
                                  aria-label="Gỡ liên kết Authen"
                                >
                                  <Unlink size={11} />
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-hairline px-3 py-4 text-center text-xs text-ink-muted dark:border-gray-700">
                  Lưu cấu hình Authen trước để gắn các API sử dụng chung.
                </p>
              )}
            </TabsContent>
          </Tabs>
        </section>

        {/* Column 3: Live Test Output & JWT Claims Inspector */}
        <section
          className={cn(
            'min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-sm lg:flex lg:w-[37%] lg:shrink-0 xl:w-[38%]',
            mobilePane === 'result' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
          )}
        >
          {/* Result Header with single Copy button */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-3 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
              <KeyRound size={13} className="text-gray-400" />
              <span className="font-semibold text-gray-100">Kết quả Test</span>
              {testParsed && testParsed.statusCode > 0 && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold',
                    testParsed.statusCode >= 200 && testParsed.statusCode < 300
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-red-500/30 bg-red-500/10 text-red-300',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      testParsed.statusCode >= 200 && testParsed.statusCode < 300
                        ? 'bg-emerald-500'
                        : 'bg-red-500',
                    )}
                  />
                  {testParsed.statusCode} {testParsed.statusText}
                </span>
              )}
              {testExitCode !== null && (!testParsed || testParsed.statusCode === 0) && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold',
                    testExitCode === 0
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-red-500/30 bg-red-500/10 text-red-300',
                  )}
                >
                  exit {testExitCode}
                </span>
              )}
              {testDurationMs !== null && (
                <span className="font-mono text-[10px] text-gray-400">{testDurationMs}ms</span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {testRaw && (
                <button
                  type="button"
                  onClick={handleCopyActiveResult}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-700 bg-[#161b22] px-2 text-[10.5px] font-semibold text-gray-200 transition hover:border-gray-500 hover:text-white"
                  title="Copy nội dung tab đang xem"
                >
                  {copiedKey === 'result-copy' ? (
                    <Check size={11} className="text-emerald-400" />
                  ) : (
                    <Copy size={11} />
                  )}
                  <span>Copy</span>
                </button>
              )}
              {testRaw && (
                <button
                  type="button"
                  disabled={testing || !draft.config.url.trim()}
                  onClick={() => void handleTestGetToken()}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-700 bg-[#161b22] px-2 text-[10.5px] font-semibold text-gray-200 transition hover:border-gray-500 hover:text-white disabled:opacity-45"
                  title="Chạy lại test lấy Token"
                >
                  {testing ? <Loader2 size={11} className="animate-spin" /> : <Zap size={11} />}
                  <span>Test lại</span>
                </button>
              )}
            </div>
          </div>

          {(testPodLabel || testMachineName) && (
            <div className="shrink-0 truncate border-b border-gray-800/80 bg-[#161b22] px-3 py-1 font-mono text-[10px] text-gray-400">
              {testPodLabel ? `Pod: ${testPodLabel}` : `PC: ${testMachineName}`}
            </div>
          )}

          {/* Extracted Token & JWT Claims Summary */}
          {(extractedToken || extractError) && (
            <div className="shrink-0 space-y-2 border-b border-gray-800 bg-[#111827]/90 p-3">
              {extractedToken ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                      <CheckCircle2 size={13} /> Đã lấy Token{' '}
                      <code className="rounded bg-emerald-500/15 px-1 font-mono text-[10px]">
                        {extractedPath || 'auto'}
                      </code>
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setRevealToken((v) => !v)}
                        className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-gray-800 px-1.5 text-[10px] text-gray-200 hover:bg-gray-700"
                      >
                        {revealToken ? <EyeOff size={10} /> : <Eye size={10} />}
                        {revealToken ? 'Ẩn' : 'Hiện'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopy(extractedToken, 'tok', 'Token')}
                        className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-gray-800 px-2 text-[10px] font-semibold text-gray-100 hover:bg-gray-700"
                      >
                        {copiedKey === 'tok' ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
                        Token
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            `${draft.config.injectHeaderName || 'Authorization'}: ${draft.config.injectPrefix ?? 'Bearer '}${extractedToken}`,
                            'hdr',
                            'Header Authorization',
                          )
                        }
                        className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-gray-800 px-2 text-[10px] font-semibold text-gray-100 hover:bg-gray-700"
                      >
                        {copiedKey === 'hdr' ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
                        Header
                      </button>
                    </div>
                  </div>

                  <div className="break-all rounded-lg border border-gray-800 bg-[#0d1117] px-2.5 py-1.5 font-mono text-[10.5px] text-emerald-200">
                    {revealToken ? extractedToken : maskTokenMiddle(extractedToken)}
                  </div>

                  {decodedJwt.isJwt && (
                    <div className="space-y-1.5 rounded-lg border border-gray-700/80 bg-[#161b22] p-2.5 text-[10.5px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-gray-200">JWT Claims (client-side)</span>
                        <button
                          type="button"
                          onClick={() => setResultTab('jwt')}
                          className="text-[10px] font-semibold text-sky-300 hover:underline"
                        >
                          Xem JSON →
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-1 font-mono sm:grid-cols-2">
                        <div className="truncate">
                          <span className="text-gray-400">client/sub:</span>{' '}
                          <span className="font-semibold text-white">
                            {decodedJwt.summary.clientId || decodedJwt.summary.subject || '—'}
                          </span>
                        </div>
                        <div className="truncate">
                          <span className="text-gray-400">aud:</span>{' '}
                          <span className="font-semibold text-amber-200">
                            {decodedJwt.summary.audiences.length > 0
                              ? decodedJwt.summary.audiences.join(', ')
                              : '—'}
                          </span>
                        </div>
                        {decodedJwt.summary.issuer && (
                          <div className="truncate sm:col-span-2">
                            <span className="text-gray-400">iss:</span>{' '}
                            <span className="text-gray-200">{decodedJwt.summary.issuer}</span>
                          </div>
                        )}
                        {jwtExpiryInfo && (
                          <div className="sm:col-span-2">
                            <span className="text-gray-400">exp:</span>{' '}
                            <span className={jwtExpiryInfo.expired ? 'text-red-300' : 'text-emerald-300'}>
                              {jwtExpiryInfo.text}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 p-2.5 text-[11px] text-red-200">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-red-400" />
                  <span className="break-words">{extractError}</span>
                </div>
              )}
            </div>
          )}

          {/* Result Body */}
          {testRaw ? (
            <>
              {!isJsonBodyActive && (
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
                  {responseTabsSlot}
                </div>
              )}

              {resultTab === 'body' && extractedJsonBody.ok ? (
                <JsonResponseViewer
                  value={extractedJsonBody.value}
                  pretty={extractedJsonBody.pretty}
                  prefixNote={extractedJsonBody.prefixNote}
                  fillHeight
                  compactToolbar
                  hideCopyButton
                  leadingSlot={responseTabsSlot}
                />
              ) : resultTab === 'jwt' && jwtJsonPayload ? (
                <JsonResponseViewer
                  value={jwtJsonPayload.value}
                  pretty={jwtJsonPayload.pretty}
                  fillHeight
                  compactToolbar
                  hideCopyButton
                  leadingSlot={responseTabsSlot}
                />
              ) : (
                <div className="min-h-0 flex-1 overflow-auto p-3">
                  {resultTab === 'headers' ? (
                    <div className="space-y-1 font-mono text-[11px]">
                      {headerEntries.length === 0 ? (
                        <p className="text-gray-500">Không có response headers.</p>
                      ) : (
                        headerEntries.map(([k, v]) => (
                          <div key={k} className="flex gap-2 border-b border-gray-800/60 pb-1">
                            <span className="shrink-0 font-semibold text-sky-300">{k}:</span>
                            <span className="break-all text-gray-200">{v}</span>
                          </div>
                        ))
                      )}
                    </div>
                  ) : resultTab === 'stderr' ? (
                    <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-amber-200">
                      {testStderr}
                    </pre>
                  ) : (
                    <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-gray-200">
                      {resultTab === 'body' ? displayBodyText : displayRawText}
                    </pre>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-800 bg-[#161b22] text-gray-400">
                <KeyRound size={20} />
              </div>
              <div className="max-w-xs space-y-1">
                <p className="text-sm font-semibold text-gray-100">Test lấy Token trực tiếp</p>
                <p className="text-xs leading-relaxed text-gray-400">
                  Bấm <strong className="text-gray-200">Test lấy Token</strong> để chạy thử trong Pod K8s
                  (hoặc PC), xem cây JSON và giải mã claims <code className="font-mono">aud / exp</code>.
                </p>
              </div>
              <button
                type="button"
                disabled={testing || !draft.config.url.trim()}
                onClick={() => void handleTestGetToken()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-700 bg-[#161b22] px-3 text-xs font-semibold text-gray-100 transition hover:border-gray-500 hover:bg-gray-800 disabled:opacity-45"
              >
                {testing ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
                <span>Chạy Test ngay</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Right-click & "..." Preset Context Menu */}
      <FloatingPopover
        open={Boolean(presetCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setPresetCtxMenu(null)
        }}
        point={presetCtxMenu ? { x: presetCtxMenu.x, y: presetCtxMenu.y } : null}
        align={presetCtxMenu?.align ?? 'start'}
        className="w-56 select-none p-1.5"
        modal={false}
      >
        {ctxMenuPreset && (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              disabled={testing}
              onClick={() => {
                const target = ctxMenuPreset
                setPresetCtxMenu(null)
                void handleTestGetToken(target)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-45 dark:text-gray-200 dark:hover:bg-dark"
            >
              <Zap size={13} className="text-primary" />
              <span>Test lấy Token</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = ctxMenuPreset
                setPresetCtxMenu(null)
                handleDuplicatePreset(target)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Nhân bản vào Cá nhân</span>
            </button>
            {ctxMenuLinkedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenuPreset
                  setPresetCtxMenu(null)
                  openLinkedApisForPreset(target)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Link2 size={13} className="text-sky-500" />
                <span>Lọc API liên kết ({ctxMenuLinkedCount})</span>
              </button>
            )}
            <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
            {ctxMenuCanModify ? (
              <button
                type="button"
                onClick={() => {
                  const target = ctxMenuPreset
                  setPresetCtxMenu(null)
                  void handleDeletePreset(target)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
              >
                <Trash2 size={13} />
                <span>Xoá Preset...</span>
              </button>
            ) : (
              <p className="px-2.5 py-1.5 text-[10.5px] leading-snug text-ink-muted">
                Chỉ xem — cần chủ sở hữu hoặc Admin để xoá.
              </p>
            )}
          </div>
        )}
      </FloatingPopover>
    </div>
  )
}

const PodAuthConfigTab = memo(PodAuthConfigTabInner)
export default PodAuthConfigTab
