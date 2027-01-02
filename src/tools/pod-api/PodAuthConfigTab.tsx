import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Filter,
  Folder,
  FolderOpen,
  Link2,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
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
import { tryExtractJsonPayload } from '@/tools/build/components/JsonResponseViewer'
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
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  type KeyValueParamRow,
} from '@/tools/build/httpParamsCodec'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import { isAgentVersionAtLeast, type AgentK8sSourceRef as K8sLogSourceRef, type AgentTransport as K8sLogTransport } from '@/shared/agent/agentTransport'
import { decodeJwtPayloadSafe } from './jwtPreview'
import { buildAuthPresetSourceTree } from './podApiSourceTree'
import { findEnvTwinPreset } from './podEnvVariables'
import AuthPresetEditorPanel from './components/AuthPresetEditorPanel'
import AuthPresetResultPanel from './components/AuthPresetResultPanel'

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
      <div className="flex shrink-0 items-center gap-1 rounded-xl border border-line bg-panel p-1 lg:hidden">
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
                ? 'bg-ground text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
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
            'min-h-0 flex-col gap-2 rounded-2xl border border-line bg-panel p-2.5 shadow-sm lg:flex lg:w-[320px] lg:shrink-0 xl:w-[345px]',
            mobilePane === 'list' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
          )}
        >
          {/* Compact 2-row header */}
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-line bg-ground p-0.5 text-[11px]">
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
                        ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                        : 'text-ink-muted hover:text-ink',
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
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-ground px-2.5 text-[11px] font-semibold text-ink transition hover:border-accent/50 hover:text-accent-text"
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
                className="h-8 w-full rounded-lg border border-line bg-ground pl-8 pr-7 text-xs outline-none focus:border-accent"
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
                    'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-ground text-ink-muted transition hover:border-accent/50 hover:text-ink',
                    activeFilterCount > 0
                      ? 'border-accent/50 text-accent-text'
                      : 'border-line',
                  )}
                  title="Lọc theo môi trường, phạm vi & Secret"
                  aria-label="Bộ lọc Preset"
                >
                  <Filter size={13} />
                  {activeFilterCount > 0 && (
                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 space-y-3 p-3">
                <div className="space-y-1.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Phạm vi
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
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
                            ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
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
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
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
                            ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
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
                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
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
                            ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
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
                    className="w-full rounded-lg border border-line bg-ground py-1.5 text-[11px] font-semibold text-ink-muted hover:border-accent/40 hover:text-accent-text"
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
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted hover:border-accent/50 hover:text-ink"
              title={authExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
              aria-label={authExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
            >
              {authExpandCtrl.open ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
            {filteredPresets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-ink-muted">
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
                      className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left transition hover:border-line hover:bg-ground"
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
                        <span className="shrink-0 font-mono text-[11.5px] font-semibold text-ink">
                          {node.label}
                        </span>
                        <span className="truncate text-[10px] text-ink-muted">{node.subtitle}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-ground px-1.5 py-0 font-mono text-[10px] font-medium text-ink-muted">
                        {node.presets.length}
                      </span>
                    </button>

                    {isOpen && (
                      <div className="ml-3 space-y-1 border-l border-line pl-1.5">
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
                                'group/card flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
                                isSelected
                                  ? 'border-accent/50 bg-accent/10 shadow-sm'
                                  : 'border-line bg-ground hover:border-line hover:bg-ground',
                              )}
                            >
                              <div className="flex items-start justify-between gap-1.5">
                                <span className="line-clamp-2 min-w-0 flex-1 text-[11.5px] font-semibold leading-snug text-ink">
                                  {preset.name.replace(/^\[(SIT|UAT)\]\s*/i, '')}
                                </span>
                                <div className="flex shrink-0 items-center gap-0.5">
                                  {env && envFilter === 'ALL' && (
                                    <span className="mr-0.5 inline-flex items-center gap-1 rounded border border-line bg-panel px-1 py-0 font-mono text-[8.5px] font-semibold uppercase text-ink-muted">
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
                                      'inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-accent-text disabled:opacity-45',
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
                                      'inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink',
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
                                  <span className="rounded bg-panel px-1 py-0 text-[9px] text-ink-muted">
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
        <AuthPresetEditorPanel
          mobilePane={mobilePane}
          setMobilePane={setMobilePane}
          creating={creating}
          selectedPreset={selectedPreset}
          canModifySelected={canModifySelected}
          isDirty={isDirty}
          testing={testing}
          saving={saving}
          copiedKey={copiedKey}
          draft={draft}
          setDraft={setDraft}
          showSecret={showSecret}
          setShowSecret={setShowSecret}
          editorTab={editorTab}
          setEditorTab={setEditorTab}
          liveTokenCommands={liveTokenCommands}
          handleTestGetToken={handleTestGetToken}
          handleSave={handleSave}
          handleCopy={handleCopy}
          handleDuplicatePreset={handleDuplicatePreset}
          startCreateNew={startCreateNew}
          handleDeletePreset={handleDeletePreset}
          handleApplyPlacement={handleApplyPlacement}
          activeTemplateId={activeTemplateId}
          activeTemplateTitle={activeTemplateTitle}
          allTemplateOptions={allTemplateOptions}
          cloudK8sConfigs={cloudK8sConfigs}
          localK8sConfigs={localK8sConfigs}
          k8sTransport={k8sTransport}
          needsPodAgentUpgrade={needsPodAgentUpgrade}
          onUpgradeAgent={onUpgradeAgent}
          onOpenK8sSetup={onOpenK8sSetup}
          podTarget={podTarget}
          setPodTarget={setPodTarget}
          setResolvedPodName={setResolvedPodName}
          bodyEditMode={bodyEditMode}
          setBodyEditMode={setBodyEditMode}
          bodyKvRows={bodyKvRows}
          setBodyKvRows={setBodyKvRows}
          commitBodyKvRows={commitBodyKvRows}
          lastBodyTplEmittedRef={lastBodyTplEmittedRef}
          previewFormat={previewFormat}
          setPreviewFormat={setPreviewFormat}
          revealPreviewSecret={revealPreviewSecret}
          setRevealPreviewSecret={setRevealPreviewSecret}
          extractedToken={extractedToken}
          extractedPath={extractedPath}
          revealToken={revealToken}
          decodedJwt={decodedJwt}
          jwtExpiryInfo={jwtExpiryInfo}
          setResultTab={setResultTab}
          linkedSectionRef={linkedSectionRef}
          linkedApisForSelected={linkedApisForSelected}
          linkedApiFilter={linkedApiFilter}
          setLinkedApiFilter={setLinkedApiFilter}
          attachableApiOptions={attachableApiOptions}
          attachApiId={attachApiId}
          setAttachApiId={setAttachApiId}
          linkingApi={linkingApi}
          handleAttachApi={handleAttachApi}
          visibleLinkedApis={visibleLinkedApis}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          onOpenApiInCallTab={onOpenApiInCallTab}
          handleDetachApi={handleDetachApi}
        />

        {/* Column 3: Live Test Output & JWT Claims Inspector */}
        <AuthPresetResultPanel
          mobilePane={mobilePane}
          draft={draft}
          testing={testing}
          testRaw={testRaw}
          testParsed={testParsed}
          testStderr={testStderr}
          testExitCode={testExitCode}
          testDurationMs={testDurationMs}
          testPodLabel={testPodLabel}
          testMachineName={testMachineName}
          extractedToken={extractedToken}
          extractedPath={extractedPath}
          extractError={extractError}
          revealToken={revealToken}
          onToggleRevealToken={() => setRevealToken((v) => !v)}
          decodedJwt={decodedJwt}
          jwtExpiryInfo={jwtExpiryInfo}
          resultTab={resultTab}
          onSelectResultTab={setResultTab}
          isJsonBodyActive={isJsonBodyActive}
          extractedJsonBody={extractedJsonBody}
          jwtJsonPayload={jwtJsonPayload}
          headerEntries={headerEntries}
          displayBodyText={displayBodyText}
          displayRawText={displayRawText}
          responseTabsSlot={responseTabsSlot}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onCopyActiveResult={handleCopyActiveResult}
          onTestGetToken={handleTestGetToken}
        />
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
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-45"
            >
              <Zap size={13} className="text-accent-text" />
              <span>Test lấy Token</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = ctxMenuPreset
                setPresetCtxMenu(null)
                handleDuplicatePreset(target)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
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
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Link2 size={13} className="text-sky-500" />
                <span>Lọc API liên kết ({ctxMenuLinkedCount})</span>
              </button>
            )}
            <div className="my-1 h-px bg-line dark:bg-gray-800" />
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
