import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  FolderOpen,
  Globe,
  Loader2,
  Monitor,
  Pin,
  Play,
  Plus,
  Save,
  Search,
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
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createShellCommand,
  deleteShellCommand,
  patchShellCommand,
  recordShellCommandRun,
  type CloudShellCommand,
  type CloudSharedEnvItem,
  type OnlinePcAgent,
} from '../buildApiClient'
import {
  buildCurlFromStructured,
  detectCommandKind,
  extractCurlMethod,
  extractCurlUrl,
  maskSecretsInText,
  normalizeMultilineForExec,
  parseCurlOutput,
  parseCurlToStructured,
  prepareCurlForMetadataCapture,
  resolveCommandVariables,
  type CurlHeaderEntry,
  type ParsedCurlOutput,
} from '../curlParser'

interface BuildShellTabProps {
  commands: CloudShellCommand[]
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
  isMobileMode: boolean
  initialDraftCommand?: string | null
  onConsumeInitialDraft?: () => void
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

const DEFAULT_GROUP_SUGGESTIONS = ['API', 'AUTH', 'K8S', 'DOCKER', 'GIT', 'DB', 'HEALTH']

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
  onlineAgents,
  selectedRemoteProfileId,
  isMobileMode,
  initialDraftCommand,
  onConsumeInitialDraft,
  onOpenPcPicker,
  onConnectLocalAgent,
  onGoToEnvTab,
  onCommandsChange,
  onRunCommand,
}: BuildShellTabProps) {
  const commandsRef = useRef(commands)
  commandsRef.current = commands
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const streamedRawRef = useRef('')

  const [scopeFilter, setScopeFilter] = useState<'personal' | 'shared'>('personal')
  const [groupFilter, setGroupFilter] = useState<string>('ALL')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mobilePane, setMobilePane] = useState<'library' | 'editor'>('editor')

  // Editor state
  const [draftScope, setDraftScope] = useState<'personal' | 'shared'>('personal')
  const [draftName, setDraftName] = useState('')
  const [draftGroup, setDraftGroup] = useState('API')
  const [draftKind, setDraftKind] = useState<'curl' | 'shell'>('curl')
  const [curlInputMode, setCurlInputMode] = useState<'raw' | 'form'>('raw')
  const [draftCommand, setDraftCommand] = useState('')
  const [draftCwd, setDraftCwd] = useState(defaultCwd)
  const [showApiCwd, setShowApiCwd] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [varTab, setVarTab] = useState<'all' | 'shared' | 'template' | 'path'>('all')
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [streamedRaw, setStreamedRaw] = useState('')

  // Result viewer
  const [responseTab, setResponseTab] = useState<'body' | 'headers' | 'raw'>('body')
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
      const detected = detectCommandKind(initialDraftCommand)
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
  }, [initialDraftCommand, onConsumeInitialDraft, scopeFilter])

  // Keep default cwd updated when profile changes on blank draft
  useEffect(() => {
    if (!selectedId && !draftCwd && defaultCwd) {
      setDraftCwd(defaultCwd)
    }
  }, [defaultCwd, draftCwd, selectedId])

  const selectedCmd = useMemo(
    () => commands.find((c) => c.id === selectedId) ?? null,
    [commands, selectedId],
  )

  const canModifySelected = useMemo(() => {
    if (!selectedCmd) return true
    if (selectedCmd.scope === 'personal') return selectedCmd.userId === currentUserId
    return selectedCmd.userId === currentUserId || isAdmin
  }, [currentUserId, isAdmin, selectedCmd])

  const personalCount = useMemo(
    () => commands.filter((c) => c.scope === 'personal').length,
    [commands],
  )
  const sharedCount = useMemo(
    () => commands.filter((c) => c.scope === 'shared').length,
    [commands],
  )

  const availableGroups = useMemo(() => {
    const set = new Set<string>()
    for (const c of commands) {
      if (c.scope === scopeFilter && c.groupTag.trim()) {
        set.add(c.groupTag.trim().toUpperCase())
      }
    }
    return Array.from(set).sort()
  }, [commands, scopeFilter])

  useEffect(() => {
    if (groupFilter !== 'ALL' && !availableGroups.includes(groupFilter)) {
      setGroupFilter('ALL')
    }
  }, [availableGroups, groupFilter])

  const groupSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_GROUP_SUGGESTIONS)
    for (const c of commands) {
      if (c.groupTag.trim()) set.add(c.groupTag.trim().toUpperCase())
    }
    return Array.from(set).sort()
  }, [commands])

  const scopeCommands = useMemo(
    () => commands.filter((c) => c.scope === scopeFilter),
    [commands, scopeFilter],
  )

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase()
    return scopeCommands.filter((c) => {
      if (groupFilter !== 'ALL' && c.groupTag.trim().toUpperCase() !== groupFilter) return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.groupTag.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q)
      )
    })
  }, [groupFilter, scopeCommands, search])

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

  const filteredVars = useMemo(() => {
    if (varTab === 'all') return varMetaList
    if (varTab === 'shared') return varMetaList.filter((v) => v.source === 'shared' || v.source === 'profile')
    if (varTab === 'template') return varMetaList.filter((v) => v.source === 'template')
    return varMetaList.filter((v) => v.source === 'path')
  }, [varMetaList, varTab])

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

  const parsedCurlStruct = useMemo(
    () => (draftKind === 'curl' ? parseCurlToStructured(draftCommand) : null),
    [draftCommand, draftKind],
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
    setSelectedHistoryIdx(null)
  }

  function loadCommandIntoEditor(cmd: CloudShellCommand, switchMobile = true) {
    setSelectedId(cmd.id)
    setDraftScope(cmd.scope)
    setDraftName(cmd.name)
    setDraftGroup(cmd.groupTag)
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    setCurlInputMode('raw')
    setVarTab(
      cmd.kind === 'curl'
        ? varCounts.shared > 0
          ? 'shared'
          : 'all'
        : varCounts.path > 0
          ? 'path'
          : 'all',
    )
    clearResult()
    if (switchMobile) setMobilePane('editor')
  }

  function handleNewDraft() {
    setSelectedId(null)
    setDraftScope(scopeFilter)
    setDraftName('')
    setDraftGroup(draftKind === 'curl' ? 'API' : 'SHELL')
    setDraftCommand('')
    setDraftCwd(defaultCwd)
    setCurlInputMode('raw')
    clearResult()
    setMobilePane('editor')
  }

  function handleDuplicateCommand(cmd: CloudShellCommand) {
    setSelectedId(null)
    setDraftScope('personal')
    setDraftName(`${cmd.name} (bản sao)`)
    setDraftGroup(cmd.groupTag || 'API')
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    setCurlInputMode('raw')
    clearResult()
    setMobilePane('editor')
    toast.success('Đã mở bản sao nháp — bấm "Lưu lệnh" để lưu vào ngăn Cá nhân.')
  }

  function handleApplyTemplate(tpl: QuickTemplate) {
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
    if (wasEmpty && val.trim()) {
      const detected = detectCommandKind(val)
      setDraftKind(detected)
      if (detected === 'shell') {
        setCurlInputMode('raw')
      }
    }
  }

  function updateStructuredCurl(patch: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
    url?: string
    headers?: CurlHeaderEntry[]
    body?: string
    insecure?: boolean
    followRedirects?: boolean
  }) {
    if (!parsedCurlStruct) return
    const next = {
      method: patch.method ?? parsedCurlStruct.method,
      url: patch.url ?? parsedCurlStruct.url,
      headers: patch.headers ?? parsedCurlStruct.headers,
      body: patch.body ?? parsedCurlStruct.body,
      insecure: patch.insecure ?? parsedCurlStruct.insecure,
      followRedirects: patch.followRedirects ?? parsedCurlStruct.followRedirects,
    }
    setDraftCommand(buildCurlFromStructured(next))
  }

  function handleInsertVarAtCursor(key: string) {
    const token = `{{${key}}}`
    if (draftKind === 'curl' && curlInputMode === 'form') {
      void navigator.clipboard
        .writeText(token)
        .then(() => toast.success(`Đã copy ${token} — dán vào ô URL, Header hoặc Body`))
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

      if (!forceAsNewPersonal && selectedCmd && canModifySelected) {
        const updated = await patchShellCommand(selectedCmd.id, {
          scope: targetScope,
          name: finalName,
          groupTag: finalGroup,
          kind: draftKind,
          command: cmdText,
          cwdOverride: draftCwd || null,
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
    const resolved = resolveCommandVariables(rawCmd, mergedVars, secretKeySet, secretValues)
    const finalCommand =
      kind === 'curl'
        ? prepareCurlForMetadataCapture(resolved.execCommand)
        : normalizeMultilineForExec(resolved.execCommand)
    const cwd = (targetCmd?.cwdOverride || draftCwd || defaultCwd || '').trim()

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
    setSelectedHistoryIdx(null)
    setResponseTab('raw')

    try {
      await onRunCommand({
        command: finalCommand,
        cwd,
        parseHttpMeta: kind === 'curl',
        maskedValues: secretValues,
        signal: controller.signal,
        onOutputChunk: (chunk) => {
          const maskedChunk = maskSecretsInText(chunk, secretValues)
          const MAX_PREVIEW = 256 * 1024
          if (streamedRawRef.current.length < MAX_PREVIEW) {
            streamedRawRef.current += maskedChunk.slice(0, MAX_PREVIEW - streamedRawRef.current.length)
            setStreamedRaw(streamedRawRef.current)
          }
        },
        onOutputComplete: (rawOutput, exitCode, durationMs, machineName) => {
          const maskedOut = maskSecretsInText(rawOutput, secretValues)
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
          if (kind === 'curl') setResponseTab(parsed?.isJson ? 'body' : 'raw')
          else setResponseTab('raw')

          const savedTarget = targetCmd ?? selectedCmd
          if (savedTarget) {
            const statusLabel =
              kind === 'curl' && parsed && parsed.statusCode > 0
                ? String(parsed.statusCode)
                : `exit ${exitCode}`
            void recordShellCommandRun(savedTarget.id, {
              status: statusLabel,
              durationMs: effectiveDuration,
              machineName,
              snippet: maskedOut.slice(0, 4000),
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
              .catch(() => {
                // ignore history sync failure
              })
          }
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

  return (
    <div className="flex min-w-0 flex-col gap-3" onKeyDown={handleEditorKeyDown}>
      {/* Execution Bar (Mode + Target PC + Env shortcut) */}
      <section className="rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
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
            <p className="text-[11px] leading-snug text-ink-muted">
              {draftKind === 'curl'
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
          <span>Kho lệnh ({commands.length})</span>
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

      {/* Main 2-Column Workspace */}
      <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Left Library Column */}
        <aside
          className={cn(
            'min-w-0 flex-col gap-2.5 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3 shadow-sm lg:col-span-4 xl:col-span-3 dark:border-gray-800 dark:bg-dark-elevated/90',
            mobilePane === 'library' ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex min-w-0 rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
              <button
                type="button"
                onClick={() => setScopeFilter('personal')}
                className={cn(
                  'inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition sm:min-h-0 sm:py-1',
                  scopeFilter === 'personal' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                <User size={12} /> Cá nhân ({personalCount})
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter('shared')}
                className={cn(
                  'inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition sm:min-h-0 sm:py-1',
                  scopeFilter === 'shared' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                <Users size={12} /> Chung ({sharedCount})
              </button>
            </div>
            <button
              type="button"
              onClick={handleNewDraft}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-white hover:bg-primary-hover sm:h-8 sm:min-h-0"
            >
              <Plus size={12} /> Mới
            </button>
          </div>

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

          {availableGroups.length > 0 && (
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
          )}

          <div className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-0.5">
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
                    {QUICK_TEMPLATES.map((tpl) => (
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
            ) : (
              filteredList.map((cmd) => {
                const method = cmd.kind === 'curl' ? extractCurlMethod(cmd.command) : 'SH'
                const isSelected = selectedId === cmd.id
                const canEditItem =
                  cmd.scope === 'personal'
                    ? cmd.userId === currentUserId
                    : cmd.userId === currentUserId || isAdmin
                return (
                  <div
                    key={cmd.id}
                    onClick={() => loadCommandIntoEditor(cmd)}
                    className={cn(
                      'flex cursor-pointer flex-col gap-1.5 rounded-xl border p-2.5 transition',
                      isSelected
                        ? 'border-primary bg-primary/5 dark:bg-primary/10'
                        : 'border-hairline bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                            cmd.kind === 'curl'
                              ? METHOD_BADGE[method] || METHOD_BADGE.GET
                              : 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
                          )}
                        >
                          {method}
                        </span>
                        <span className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                          {cmd.name}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          disabled={running}
                          onClick={(e) => {
                            e.stopPropagation()
                            loadCommandIntoEditor(cmd)
                            void handleExecute(cmd)
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-500/15 disabled:opacity-40 sm:h-6 sm:w-6"
                          title="Chạy ngay"
                        >
                          <Play size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDuplicateCommand(cmd)
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-primary/10 hover:text-primary sm:h-6 sm:w-6"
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
                                'inline-flex h-8 w-8 items-center justify-center rounded-md hover:text-primary sm:h-6 sm:w-6',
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
                              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:text-error sm:h-6 sm:w-6"
                              title="Xoá"
                            >
                              <Trash2 size={11} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
                      <span className="truncate">
                        {cmd.groupTag}
                        {cmd.scope === 'shared' && cmd.ownerName ? ` · ${cmd.ownerName}` : ''}
                      </span>
                      {cmd.lastStatus && (
                        <span className="shrink-0 font-mono">
                          {cmd.lastStatus}
                          {cmd.lastDurationMs ? ` · ${cmd.lastDurationMs}ms` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </aside>

        {/* Right Editor & Response Column */}
        <section
          className={cn(
            'min-w-0 flex-col gap-3 lg:col-span-8 xl:col-span-9',
            mobilePane === 'editor' ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div className="space-y-3 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3.5 shadow-sm sm:p-4 dark:border-gray-800 dark:bg-dark-elevated/90">
            {/* Draft header */}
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
                  onClick={handleNewDraft}
                  className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-semibold text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark"
                >
                  <Plus size={12} /> Lệnh mới
                </button>
              )}
            </div>

            {/* Labeled metadata inputs */}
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

            {/* Adaptive Command Editor */}
            {draftKind === 'curl' ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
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
                    <button
                      type="button"
                      onClick={() => setCurlInputMode('form')}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                        curlInputMode === 'form' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
                      )}
                    >
                      Form nhanh
                    </button>
                  </div>

                  {curlSummary && (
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
                  )}
                </div>

                {curlInputMode === 'raw' ? (
                  <textarea
                    ref={textareaRef}
                    rows={6}
                    value={draftCommand}
                    onChange={(e) => handleRawCommandChange(e.target.value)}
                    placeholder={
                      'Ví dụ (hiện đang trống — dán cURL từ DevTools / Postman hoặc gõ vào đây):\ncurl -X POST "{{API_URL}}/auth/login" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"user":"demo"}\''
                    }
                    className="w-full rounded-xl border border-hairline bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-primary dark:border-gray-700"
                  />
                ) : parsedCurlStruct?.hasUnsupportedFlags ? (
                  <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
                    <p className="font-semibold">
                      Lệnh này có cờ / toán tử nâng cao chưa hỗ trợ ở Form nhanh:{' '}
                      <code className="font-mono">{parsedCurlStruct.unsupportedFlags.join(', ')}</code>
                    </p>
                    <p className="text-[11px] opacity-90">
                      Để tránh làm hỏng lệnh gốc, hãy chỉnh sửa trực tiếp ở chế độ <strong>cURL gốc</strong>.
                    </p>
                    <button
                      type="button"
                      onClick={() => setCurlInputMode('raw')}
                      className="inline-flex min-h-[36px] items-center rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 sm:min-h-0"
                    >
                      Quay về cURL gốc
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-hairline bg-canvas/70 p-3 dark:border-gray-700 dark:bg-dark/60">
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <div className="w-full sm:w-28 shrink-0">
                        <CustomSelect
                          size="sm"
                          ariaLabel="HTTP Method"
                          value={parsedCurlStruct?.method ?? 'GET'}
                          onChange={(v) =>
                            updateStructuredCurl({
                              method: v as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD',
                            })
                          }
                          options={[
                            { value: 'GET', label: 'GET' },
                            { value: 'POST', label: 'POST' },
                            { value: 'PUT', label: 'PUT' },
                            { value: 'PATCH', label: 'PATCH' },
                            { value: 'DELETE', label: 'DELETE' },
                            { value: 'HEAD', label: 'HEAD' },
                          ]}
                          className="w-full"
                        />
                      </div>
                      <input
                        type="text"
                        value={parsedCurlStruct?.url ?? ''}
                        onChange={(e) => updateStructuredCurl({ url: e.target.value })}
                        placeholder="https://api.example.com/v1/items hoặc {{API_URL}}/items"
                        className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-3 py-1.5 font-mono text-xs outline-none focus:border-primary sm:min-h-0 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      />
                    </div>

                    {/* Headers */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Headers ({parsedCurlStruct?.headers.length ?? 0})
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateStructuredCurl({
                              headers: [...(parsedCurlStruct?.headers ?? []), { key: '', value: '' }],
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary hover:text-white"
                        >
                          <Plus size={11} /> Thêm Header
                        </button>
                      </div>
                      {(parsedCurlStruct?.headers ?? []).length === 0 ? (
                        <p className="text-[11px] text-ink-muted">Chưa có header nào.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {(parsedCurlStruct?.headers ?? []).map((h, idx) => (
                            <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
                              <input
                                type="text"
                                value={h.key}
                                onChange={(e) => {
                                  const nextHeaders = [...(parsedCurlStruct?.headers ?? [])]
                                  nextHeaders[idx] = { ...nextHeaders[idx], key: e.target.value }
                                  updateStructuredCurl({ headers: nextHeaders })
                                }}
                                placeholder="Header Key (vd: Authorization)"
                                className="min-h-[36px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary sm:col-span-4 sm:min-h-0 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                              />
                              <div className="flex items-center gap-1.5 sm:col-span-8">
                                <input
                                  type="text"
                                  value={h.value}
                                  onChange={(e) => {
                                    const nextHeaders = [...(parsedCurlStruct?.headers ?? [])]
                                    nextHeaders[idx] = { ...nextHeaders[idx], value: e.target.value }
                                    updateStructuredCurl({ headers: nextHeaders })
                                  }}
                                  placeholder="Value (vd: Bearer {{TOKEN}})"
                                  className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary sm:min-h-0 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextHeaders = (parsedCurlStruct?.headers ?? []).filter(
                                      (_, i) => i !== idx,
                                    )
                                    updateStructuredCurl({ headers: nextHeaders })
                                  }}
                                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline text-ink-muted hover:text-error dark:border-gray-700"
                                  title="Xoá header"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Body */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                          Body (JSON / Raw)
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const rawBody = (parsedCurlStruct?.body ?? '').trim()
                            if (!rawBody) return
                            try {
                              updateStructuredCurl({ body: JSON.stringify(JSON.parse(rawBody), null, 2) })
                              toast.success('Đã format JSON!')
                            } catch {
                              toast.error('Body không phải JSON hợp lệ.')
                            }
                          }}
                          className="rounded-md border border-hairline bg-canvas-card px-2 py-0.5 text-[10px] font-semibold text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated"
                        >
                          Format JSON
                        </button>
                      </div>
                      <textarea
                        rows={4}
                        value={parsedCurlStruct?.body ?? ''}
                        onChange={(e) => updateStructuredCurl({ body: e.target.value })}
                        placeholder='{"key": "value"}'
                        className="w-full rounded-lg border border-hairline bg-[#0d1117] p-2.5 font-mono text-xs text-gray-100 placeholder:text-gray-500 outline-none focus:border-primary dark:border-gray-700"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-ink-body dark:text-gray-300">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={Boolean(parsedCurlStruct?.insecure)}
                          onChange={(e) => updateStructuredCurl({ insecure: e.target.checked })}
                        />
                        <span>
                          <code className="font-mono">-k</code> Bỏ qua lỗi SSL nội bộ
                        </span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={Boolean(parsedCurlStruct?.followRedirects)}
                          onChange={(e) => updateStructuredCurl({ followRedirects: e.target.checked })}
                        />
                        <span>
                          <code className="font-mono">-L</code> Theo dõi redirect
                        </span>
                      </label>
                    </div>
                  </div>
                )}

                {/* Collapsible optional CWD for API */}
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

            {/* Unified Variable Bar (all 4 Env sources) */}
            {varMetaList.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-hairline/70 bg-canvas/50 p-2.5 dark:border-gray-800 dark:bg-dark/40">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Chèn biến:
                    </span>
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
                  <button
                    type="button"
                    onClick={onGoToEnvTab}
                    className="text-[10px] font-semibold text-primary hover:underline"
                  >
                    Quản lý ở tab Env →
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1">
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

            {/* Missing variable warning */}
            {resolvedPreview.missingVars.length > 0 && (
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

            {/* Preview rendered command */}
            {draftCommand.trim() && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => setShowPreview((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200"
                >
                  {showPreview ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <Eye size={12} />
                  <span>Xem trước lệnh thực tế sau khi thay biến (đã ẩn secret)</span>
                </button>
                {showPreview && (
                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-hairline bg-[#0d1117] p-2.5 font-mono text-[11px] text-emerald-300 dark:border-gray-700">
                    {draftKind === 'curl'
                      ? resolvedPreview.previewCommand
                      : normalizeMultilineForExec(resolvedPreview.previewCommand)}
                  </pre>
                )}
              </div>
            )}

            {/* Action buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline/60 pt-2.5 dark:border-gray-800">
              <span className="hidden text-[10px] text-ink-muted sm:inline">
                Phím tắt: <code className="rounded bg-canvas px-1 dark:bg-dark">Ctrl+Enter</code> chạy ·{' '}
                <code className="rounded bg-canvas px-1 dark:bg-dark">Ctrl+S</code> lưu
              </span>
              <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
                {selectedCmd && !canModifySelected ? (
                  <button
                    type="button"
                    disabled={saving || !draftCommand.trim()}
                    onClick={() => void handleSave(true)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-45 sm:h-9 sm:min-h-0 sm:flex-none"
                  >
                    {saving ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />}
                    <span>Lưu bản sao vào Cá nhân</span>
                  </button>
                ) : (
                  <>
                    {selectedCmd && (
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
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-45 sm:h-9 sm:min-h-0 sm:flex-none"
                    >
                      {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                      <span>{selectedCmd ? 'Cập nhật' : 'Lưu lệnh'}</span>
                    </button>
                  </>
                )}

                {running ? (
                  <button
                    type="button"
                    onClick={handleStopRun}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-red-700 sm:h-9 sm:min-h-0 sm:flex-none"
                  >
                    <Square size={12} className="fill-current" />
                    <span>Dừng</span>
                  </button>
                ) : !hasActiveTarget ? (
                  <button
                    type="button"
                    onClick={handleTargetClick}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-amber-700 sm:h-9 sm:min-h-0 sm:flex-none"
                  >
                    <Wifi size={13} />
                    <span>{isMobileMode || onlineAgents.length > 0 ? 'Chọn PC Online' : 'Kết nối Agent'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!draftCommand.trim()}
                    onClick={() => void handleExecute()}
                    title="Chạy trên PC (Ctrl+Enter)"
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-45 sm:h-9 sm:min-h-0 sm:flex-none"
                  >
                    <Play size={13} />
                    <span>Chạy trên PC</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Output / Response Viewer */}
          <div className="overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-[#161b22] px-3 py-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {running ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <Loader2 size={13} className="animate-spin" />
                    <span className="truncate">Đang chạy trên {targetLabel}...</span>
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
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-gray-400">
                    {draftKind === 'curl' ? <Globe size={13} /> : <TerminalIcon size={13} />}
                    Kết quả
                  </span>
                )}

                {!running && (lastDurationMs !== null || lastParsed || lastMachineName) && (
                  <span className="font-mono text-[10px] text-gray-400">
                    {[
                      lastDurationMs !== null ? `${lastDurationMs}ms` : null,
                      activeResultKind === 'curl' && lastParsed && lastParsed.sizeBytes > 0
                        ? `${lastParsed.sizeBytes}B`
                        : null,
                      lastMachineName || null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {activeResultKind === 'curl' &&
                  (['body', 'headers', 'raw'] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setResponseTab(tab)}
                      className={cn(
                        'rounded-md px-2 py-1 text-[10px] font-semibold uppercase',
                        responseTab === tab ? 'bg-primary text-white' : 'text-gray-400 hover:text-gray-200',
                      )}
                    >
                      {tab === 'body'
                        ? 'Body (JSON)'
                        : tab === 'headers'
                          ? `Headers (${headerCount})`
                          : 'Raw'}
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => setWrapOutput((v) => !v)}
                  className={cn(
                    'rounded p-1.5 transition',
                    wrapOutput ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white',
                  )}
                  title={wrapOutput ? 'Tắt tự xuống dòng' : 'Bật tự xuống dòng'}
                >
                  <WrapText size={12} />
                </button>
                {hasResultContent && (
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
                      void navigator.clipboard.writeText(text).then(() => toast.success('Đã copy kết quả!'))
                    }}
                    className="rounded p-1.5 text-gray-400 hover:text-white"
                    title="Copy"
                  >
                    <Copy size={12} />
                  </button>
                )}
              </div>
            </div>

            {isCurlNetworkError && (
              <div className="flex items-center gap-2 border-b border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-200">
                <AlertTriangle size={13} className="shrink-0" />
                <span>
                  cURL không nhận được phản hồi HTTP — hãy kiểm tra URL, VPN/mạng nội bộ hoặc biến{' '}
                  <code className="font-mono">{'{{...}}'}</code>.
                </span>
              </div>
            )}

            <pre
              className={cn(
                'min-h-[240px] max-h-[52vh] overflow-auto p-3 font-mono text-xs leading-relaxed text-gray-200 sm:min-h-[280px]',
                wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre',
              )}
            >
              {running
                ? streamedRaw || 'Đang gửi lệnh tới PC Agent...'
                : !lastRaw
                  ? hasActiveTarget
                    ? `Đã sẵn sàng trên ${targetLabel}. Bấm "Chạy trên PC" (hoặc Ctrl+Enter) để thực thi.`
                    : 'Chưa kết nối PC Agent. Hãy bấm nút "Kết nối Agent / Chọn PC Online" ở phía trên rồi chạy lệnh.'
                  : activeResultKind === 'curl' && responseTab === 'body' && lastParsed
                    ? lastParsed.prettyBody
                    : activeResultKind === 'curl' && responseTab === 'headers' && lastParsed
                      ? Object.entries(lastParsed.headers)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join('\n') || '(Không có headers)'
                      : lastRaw}
            </pre>
          </div>

          {/* Last 10 Runs History */}
          {selectedCmd && selectedCmd.history.length > 0 && (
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
