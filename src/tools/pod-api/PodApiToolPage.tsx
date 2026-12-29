import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  CheckCircle2,
  ChevronDown,
  Globe,
  KeyRound,
  Loader2,
  Monitor,
  RefreshCw,
  Settings2,
  Variable,
  Wifi,
  WifiOff,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/shared/ui'
import { useAuth } from '@/shared/hooks/useAuth'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import {
  fetchBuildBootstrap,
  fetchSharedEnvFast,
  fetchTokenPresets,
  getCachedBuildBootstrap,
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type CloudShellCommand,
  type OnlinePcAgent,
} from '@/tools/build/buildApiClient'
import {
  connectBuildHub,
  isBuildHubConnected,
  sendHubMessage,
} from '@/tools/build/buildHubSocket'
import {
  extractNoteEnvVars,
  isBuildTemplateNote,
} from '@/tools/build/buildNoteParser'
import {
  parseStructuredTemplateJson,
  resolveTemplateVariablesMap,
} from '@/tools/build/buildTemplateSchema'
import {
  connectOrAutoPairAgent,
  downloadWindowsOneClickInstaller,
  execLocalCommand,
  getActiveProfile,
  getEffectiveProfileForConfig,
  isMobileOrTauriAndroid,
  loadAgentEnabled,
  loadBuildToolStore,
  saveAgentEnabled,
  stopBuildRun,
  type AgentHealthResponse,
} from '@/tools/build/localBuildAgentClient'
import { useShallow } from 'zustand/react/shallow'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { detectPresetEnv } from '@/tools/build/podApiTokenLinks'
import {
  buildLogicalEnvPairs,
  expandSharedEnvWithActiveAliases,
  type ActivePodEnv,
} from './podEnvVariables'

const BuildShellTab = lazy(() => import('@/tools/build/components/BuildShellTab'))
const PodAuthConfigTab = lazy(() => import('./PodAuthConfigTab'))
const PodEnvManagerTab = lazy(() => import('./PodEnvManagerTab'))

interface PendingRemoteExec {
  onOutputChunk?: (chunk: string) => void
  onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
  rawOutput: string
  resolveExec: () => void
  rejectExec: (err: Error) => void
  timeoutTimer: number
}

export default function PodApiToolPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const activeTab: 'call' | 'auth' | 'env' =
    tabParam === 'auth' ? 'auth' : tabParam === 'env' ? 'env' : 'call'
  const setActiveTab = useCallback(
    (nextTab: 'call' | 'auth' | 'env') => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextTab === 'auth' || nextTab === 'env') next.set('tab', nextTab)
          else next.delete('tab')
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  const remoteEnvPref = useUserPrefsStore((s) => s.prefs.podApi?.envFilter)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)
  const [activeEnv, setActiveEnvState] = useState<ActivePodEnv>(() =>
    remoteEnvPref === 'uat' || remoteEnvPref === 'ALL' ? remoteEnvPref : 'sit',
  )
  useEffect(() => {
    if (!prefsHydratedUid) return
    if (remoteEnvPref === 'sit' || remoteEnvPref === 'uat' || remoteEnvPref === 'ALL') {
      setActiveEnvState(remoteEnvPref)
    }
  }, [prefsHydratedUid, remoteEnvPref])
  const setActiveEnv = useCallback((nextEnv: ActivePodEnv) => {
    setActiveEnvState(nextEnv)
    useUserPrefsStore.getState().patchPrefs('podApi', { envFilter: nextEnv })
  }, [])

  const [personalEnvVars, setPersonalEnvVarsState] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!user?.uid) {
      setPersonalEnvVarsState({})
      return
    }
    try {
      const raw = window.localStorage.getItem(`tool-note:pod-api-personal-env:${user.uid}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          setPersonalEnvVarsState(parsed as Record<string, string>)
        }
      }
    } catch {
      // ignore storage errors
    }
  }, [user?.uid])
  const setPersonalEnvVars = useCallback(
    (next: Record<string, string>) => {
      setPersonalEnvVarsState(next)
      if (!user?.uid) return
      try {
        window.localStorage.setItem(
          `tool-note:pod-api-personal-env:${user.uid}`,
          JSON.stringify(next),
        )
      } catch {
        // ignore storage errors
      }
    },
    [user?.uid],
  )
  const [authFocusIntent, setAuthFocusIntent] = useState<{
    presetId?: string
    createNew?: boolean
    preferredEnv?: 'ALL' | 'SIT' | 'UAT'
  } | null>(null)
  const [pendingSelectCommandId, setPendingSelectCommandId] = useState<string | null>(null)
  const isAdmin = user?.role === 'admin'
  const isMobileMode = useMemo(() => isMobileOrTauriAndroid(), [])
  const storeNotes = useNoteStore(
    useShallow((s) => s.notes.filter((n) => !n.isDeleted && n.type === 'build')),
  )

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [cloudSharedEnv, setCloudSharedEnv] = useState<CloudSharedEnvItem[]>([])
  const [cloudK8sConfigs, setCloudK8sConfigs] = useState<CloudK8sConfigMeta[]>([])
  const [cloudShellCommands, setCloudShellCommands] = useState<CloudShellCommand[]>([])
  const [cloudTokenPresets, setCloudTokenPresets] = useState<CloudApiTokenPreset[]>([])
  const [onlineAgents, setOnlineAgents] = useState<OnlinePcAgent[]>([])
  const [selectedRemoteProfileId, setSelectedRemoteProfileId] = useState<string | null>(null)
  const [activeTemplateId, setActiveTemplateId] = useState('')
  const [agentHealth, setAgentHealth] = useState<AgentHealthResponse | null>(null)
  const [checkingAgent, setCheckingAgent] = useState(false)
  const [pairedTokenOverride, setPairedTokenOverride] = useState('')

  // Inline modals & popovers
  const [pcPickerOpen, setPcPickerOpen] = useState(false)
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false)

  const envEtagRef = useRef<string | null>(null)
  const onlineAgentsRef = useRef<OnlinePcAgent[]>([])
  onlineAgentsRef.current = onlineAgents
  const remoteExecCallbacksRef = useRef<Map<string, PendingRemoteExec>>(new Map())

  const storeState = useMemo(() => loadBuildToolStore(user?.uid), [user?.uid])
  const activeProfile = useMemo(() => getActiveProfile(storeState), [storeState])
  const effectiveProfile = useMemo(() => {
    const base = getEffectiveProfileForConfig(activeProfile, activeTemplateId)
    return pairedTokenOverride ? { ...base, token: pairedTokenOverride } : base
  }, [activeProfile, activeTemplateId, pairedTokenOverride])

  // Subscribe to notes so build template titles/vars resolve cleanly
  useEffect(() => {
    if (!user) return
    const st = useNoteStore.getState()
    if (!st.unsub) st.subscribe(user.uid, user.email)
  }, [user])

  const buildNotes = useMemo(
    () => storeNotes.filter((n) => isBuildTemplateNote(n)),
    [storeNotes],
  )

  const templateOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const n of buildNotes) {
      map.set(n.id, n.title || `Template ${n.id.slice(0, 8)}`)
    }
    for (const c of cloudK8sConfigs) {
      if (!map.has(c.configId)) {
        map.set(c.configId, `Config ${c.configId.slice(0, 8)}`)
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }))
  }, [buildNotes, cloudK8sConfigs])

  const activeBuildNote = useMemo(
    () => buildNotes.find((n) => n.id === activeTemplateId) ?? null,
    [activeTemplateId, buildNotes],
  )

  const templateVars = useMemo(() => {
    if (!activeBuildNote?.content) return {}
    const parsed = parseStructuredTemplateJson(activeBuildNote.content)
    if (parsed) return resolveTemplateVariablesMap(parsed)
    const out: Record<string, string> = {}
    for (const item of extractNoteEnvVars(activeBuildNote.content)) {
      if (item.key) out[item.key] = item.value
    }
    return out
  }, [activeBuildNote])

  const cwdOptions = useMemo(() => {
    const ws = (effectiveProfile.workspaceRoot || '').trim()
    return ws
      ? [{ label: `Workspace (${ws})`, value: ws }]
      : [{ label: '(Thư mục home PC Agent)', value: '' }]
  }, [effectiveProfile.workspaceRoot])

  const connectLocalAgent = useCallback(async () => {
    setCheckingAgent(true)
    try {
      saveAgentEnabled(true)
      const { health, pairedToken } = await connectOrAutoPairAgent(effectiveProfile)
      if (pairedToken) setPairedTokenOverride(pairedToken)
      setAgentHealth(health)
      setSelectedRemoteProfileId(null)
      toast.success(`Đã kết nối Local Agent v${health.version}`)
    } catch (err) {
      setAgentHealth(null)
      toast.error(`Không kết nối được Local Agent: ${(err as Error).message}`)
    } finally {
      setCheckingAgent(false)
    }
  }, [effectiveProfile])

  const refreshBootstrap = useCallback(
    async (quiet = false) => {
      if (!user) return
      if (!quiet) setRefreshing(true)
      try {
        const boot = await fetchBuildBootstrap(user.uid)
        setCloudSharedEnv(boot.sharedEnv ?? [])
        setCloudK8sConfigs(boot.k8sConfigs ?? [])
        setCloudShellCommands(boot.shellCommands ?? [])
        setCloudTokenPresets(boot.tokenPresets ?? [])
        setOnlineAgents(boot.onlineAgents ?? [])
        setActiveTemplateId((prev) => {
          if (prev) return prev
          if (activeProfile.defaultTemplateId) return activeProfile.defaultTemplateId
          return boot.k8sConfigs?.[0]?.configId || ''
        })
      } catch (err) {
        if (!quiet) {
          toast.error(err instanceof Error ? err.message : 'Không tải được dữ liệu Pod API')
        }
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [activeProfile.defaultTemplateId, user],
  )

  useEffect(() => {
    if (!user) return
    let cancelled = false

    void getCachedBuildBootstrap(user.uid).then((cached) => {
      if (cancelled || !cached) return
      setCloudSharedEnv(cached.sharedEnv ?? [])
      setCloudK8sConfigs(cached.k8sConfigs ?? [])
      setCloudShellCommands(cached.shellCommands ?? [])
      setCloudTokenPresets(cached.tokenPresets ?? [])
      setActiveTemplateId((prev) => {
        if (prev) return prev
        return activeProfile.defaultTemplateId || cached.k8sConfigs?.[0]?.configId || ''
      })
      setLoading(false)
    })

    void refreshBootstrap(true)

    if (!isMobileMode && loadAgentEnabled()) {
      void connectOrAutoPairAgent(activeProfile)
        .then(({ health, pairedToken }) => {
          if (cancelled) return
          if (pairedToken) setPairedTokenOverride(pairedToken)
          setAgentHealth(health)
        })
        .catch(() => undefined)
    }

    const unsubHub = connectBuildHub(user.uid, {
      onAgentsOnline: (agents) => {
        setOnlineAgents(agents)
        setSelectedRemoteProfileId((prev) =>
          prev && agents.some((a) => a.profileId === prev)
            ? prev
            : isMobileMode
              ? agents[0]?.profileId ?? null
              : prev,
        )
      },
      onSharedEnvChanged: () => {
        void fetchSharedEnvFast(user.uid, envEtagRef.current)
          .then((res) => {
            if (!res.notModified) {
              envEtagRef.current = res.etag
              setCloudSharedEnv(res.sharedEnv)
            }
          })
          .catch(() => undefined)
      },
      onShellCommandsChanged: () => {
        void fetchBuildBootstrap(user.uid)
          .then((boot) => {
            if (!cancelled) setCloudShellCommands(boot.shellCommands ?? [])
          })
          .catch(() => undefined)
      },
      onTokenPresetsChanged: () => {
        void fetchTokenPresets()
          .then((presets) => {
            if (!cancelled) setCloudTokenPresets(presets)
          })
          .catch(() => undefined)
      },
      onBuildEvent: (payload) => {
        const evt = payload.event
        const cb = remoteExecCallbacksRef.current.get(evt.runId)
        if (!cb) return
        if (evt.type === 'output') {
          const MAX_RAW_OUTPUT = 256 * 1024
          if (cb.rawOutput.length < MAX_RAW_OUTPUT) {
            cb.rawOutput += evt.data.slice(0, MAX_RAW_OUTPUT - cb.rawOutput.length)
          }
          cb.onOutputChunk?.(evt.data)
        } else if (evt.type === 'run_end') {
          window.clearTimeout(cb.timeoutTimer)
          const machineName =
            onlineAgentsRef.current.find((a) => a.profileId === payload.profileId)?.machineName ||
            'PC Remote'
          cb.onOutputComplete(cb.rawOutput, evt.exitCode, evt.durationMs, machineName)
          remoteExecCallbacksRef.current.delete(evt.runId)
          if (!evt.ok && evt.error && !cb.rawOutput) {
            cb.rejectExec(new Error(evt.error))
          } else {
            cb.resolveExec()
          }
        }
      },
    })

    return () => {
      cancelled = true
      unsubHub()
      for (const [, pending] of remoteExecCallbacksRef.current.entries()) {
        window.clearTimeout(pending.timeoutTimer)
      }
      remoteExecCallbacksRef.current.clear()
    }
  }, [activeProfile, isMobileMode, refreshBootstrap, user])

  // Fall back to first build note if still empty
  useEffect(() => {
    if (!activeTemplateId && templateOptions.length > 0) {
      setActiveTemplateId(templateOptions[0].id)
    }
  }, [activeTemplateId, templateOptions])

  const effectiveSharedEnv = useMemo(
    () => expandSharedEnvWithActiveAliases(cloudSharedEnv, activeEnv),
    [activeEnv, cloudSharedEnv],
  )

  const mergedProfileEnvVars = useMemo(
    () => ({
      ...(effectiveProfile.envVars ?? {}),
      ...personalEnvVars,
    }),
    [effectiveProfile.envVars, personalEnvVars],
  )

  const effectiveTerminalEnvVars = useMemo(() => {
    const out: Record<string, string> = {}
    for (const item of effectiveSharedEnv) {
      if (item.envKey && item.envValue) out[item.envKey] = item.envValue
    }
    for (const [k, v] of Object.entries(templateVars)) {
      if (v) out[k] = v
    }
    for (const [k, v] of Object.entries(mergedProfileEnvVars)) {
      if (v) out[k] = v
    }
    return out
  }, [effectiveSharedEnv, mergedProfileEnvVars, templateVars])

  const handleRunPcApiCommand = useCallback(
    async (opts: {
      command: string
      cwd: string
      parseHttpMeta: boolean
      maskedValues: string[]
      signal?: AbortSignal
      onOutputChunk?: (chunk: string) => void
      onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
    }) => {
      const activeRemoteAgent = selectedRemoteProfileId
        ? onlineAgentsRef.current.find((a) => a.profileId === selectedRemoteProfileId) ?? null
        : null
      const useRemote = Boolean(activeRemoteAgent && isBuildHubConnected())
      if (!useRemote && !agentHealth) {
        if (isMobileMode || onlineAgentsRef.current.length > 0) {
          setPcPickerOpen(true)
          return
        }
        throw new Error('Local Agent đang Offline — kết nối Local Agent hoặc chọn PC Online.')
      }

      if (useRemote && activeRemoteAgent) {
        const runId = crypto.randomUUID()
        return new Promise<void>((resolve, reject) => {
          let settled = false
          const cleanup = () => {
            window.clearTimeout(timeoutTimer)
            opts.signal?.removeEventListener('abort', onAbort)
          }
          const settleResolve = () => {
            if (settled) return
            settled = true
            cleanup()
            resolve()
          }
          const settleReject = (err: Error) => {
            if (settled) return
            settled = true
            cleanup()
            reject(err)
          }
          const onAbort = () => {
            remoteExecCallbacksRef.current.delete(runId)
            sendHubMessage({
              type: 'build_stop',
              targetProfileId: activeRemoteAgent.profileId,
              runId,
            })
            settleReject(new DOMException('Đã dừng lệnh', 'AbortError'))
          }
          const timeoutTimer = window.setTimeout(() => {
            if (remoteExecCallbacksRef.current.delete(runId)) {
              settleReject(new Error('PC Agent phản hồi quá thời gian (2.5 phút).'))
            }
          }, 150_000)

          if (opts.signal?.aborted) {
            settleReject(new DOMException('Đã dừng lệnh', 'AbortError'))
            return
          }
          opts.signal?.addEventListener('abort', onAbort, { once: true })

          remoteExecCallbacksRef.current.set(runId, {
            onOutputChunk: opts.onOutputChunk,
            onOutputComplete: opts.onOutputComplete,
            rawOutput: '',
            resolveExec: settleResolve,
            rejectExec: settleReject,
            timeoutTimer,
          })

          const sent = sendHubMessage({
            type: 'build_exec',
            targetProfileId: activeRemoteAgent.profileId,
            runId,
            cwd: opts.cwd,
            shell: effectiveProfile.shell || 'auto',
            command: opts.command,
            parseHttpMeta: opts.parseHttpMeta,
            maskedValues: opts.maskedValues,
            env: effectiveTerminalEnvVars,
            originClientId: CLIENT_TAB_ID,
          })
          if (!sent) {
            remoteExecCallbacksRef.current.delete(runId)
            settleReject(new Error('Mất kết nối Build Hub WebSocket.'))
          }
        })
      }

      let rawOutput = ''
      let exitCode = 0
      let durationMs = 0
      const MAX_RAW_OUTPUT = 256 * 1024
      let localRunId: string | null = null
      const onAbort = () => {
        if (localRunId) void stopBuildRun(effectiveProfile, localRunId).catch(() => {})
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      try {
        await execLocalCommand(
          { ...effectiveProfile, envVars: effectiveTerminalEnvVars },
          { cwd: opts.cwd, command: opts.command, maskedValues: opts.maskedValues },
          (evt) => {
            if (evt.type === 'run_start') {
              localRunId = evt.runId
              if (opts.signal?.aborted && localRunId) {
                void stopBuildRun(effectiveProfile, localRunId).catch(() => {})
              }
            } else if (evt.type === 'output') {
              if (rawOutput.length < MAX_RAW_OUTPUT) {
                rawOutput += evt.data.slice(0, MAX_RAW_OUTPUT - rawOutput.length)
              }
              opts.onOutputChunk?.(evt.data)
            } else if (evt.type === 'step_end') {
              exitCode = evt.exitCode
            } else if (evt.type === 'run_end') {
              durationMs = evt.durationMs
              exitCode = evt.exitCode
            }
          },
          opts.signal,
        )
        opts.onOutputComplete(rawOutput, exitCode, durationMs, effectiveProfile.name)
      } finally {
        opts.signal?.removeEventListener('abort', onAbort)
      }
    },
    [agentHealth, effectiveProfile, effectiveTerminalEnvVars, isMobileMode, selectedRemoteProfileId],
  )

  const apiCommands = useMemo(
    () => cloudShellCommands.filter((c) => c.kind === 'curl'),
    [cloudShellCommands],
  )

  const visibleEnvApiCount = useMemo(() => {
    if (activeEnv === 'ALL') return apiCommands.length
    const tagRe = new RegExp(`^\\[${activeEnv}\\]`, 'i')
    return apiCommands.filter(
      (c) =>
        c.meta?.podTarget?.envId?.toLowerCase() === activeEnv ||
        tagRe.test(c.name.trim()),
    ).length
  }, [activeEnv, apiCommands])

  const visibleEnvPresetCount = useMemo(() => {
    if (activeEnv === 'ALL') return cloudTokenPresets.length
    return cloudTokenPresets.filter((p) => detectPresetEnv(p) === activeEnv).length
  }, [activeEnv, cloudTokenPresets])

  const logicalEnvPairsCount = useMemo(
    () => buildLogicalEnvPairs(cloudSharedEnv).length,
    [cloudSharedEnv],
  )

  const activeRemoteAgent = useMemo(
    () =>
      selectedRemoteProfileId
        ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId) ?? null
        : null,
    [onlineAgents, selectedRemoteProfileId],
  )
  const hasActiveTarget = Boolean(activeRemoteAgent || agentHealth)
  const targetLabel = activeRemoteAgent
    ? `Remote: ${activeRemoteAgent.machineName}`
    : agentHealth
      ? `Máy này (${effectiveProfile.name}${agentHealth.defaultShell ? ` · ${agentHealth.defaultShell}` : ''})`
      : isMobileMode || onlineAgents.length > 0
        ? 'Chọn PC Online'
        : 'Kết nối Agent'

  const activeTemplateTitle = useMemo(() => {
    const match = templateOptions.find((t) => t.id === activeTemplateId)
    return match?.title || ''
  }, [activeTemplateId, templateOptions])
  const shortMachineLabel = activeRemoteAgent
    ? activeRemoteAgent.machineName
    : agentHealth
      ? effectiveProfile.name
      : isMobileMode || onlineAgents.length > 0
        ? 'Chọn PC'
        : 'Offline'
  const shortTemplateLabel = activeTemplateTitle
    ? activeTemplateTitle.replace(/\s*\([^)]*\)\s*/g, '').trim().slice(0, 22)
    : ''

  const handleHeaderAgentClick = () => {
    if (onlineAgents.length > 0 || isMobileMode || hasActiveTarget) {
      setPcPickerOpen(true)
    } else {
      void connectLocalAgent()
    }
  }

  return (
    <div className="flex w-full min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 py-2 sm:px-3 lg:h-full lg:overflow-hidden">
      {/* Single Compact 1-Line Top Header Bar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-card/90 px-3 py-1.5 shadow-sm backdrop-blur-xl dark:border-gray-800 dark:bg-dark-elevated/90">
        <div
          className="flex min-w-0 flex-wrap items-center gap-2.5"
          title="Gọi HTTP/cURL trực tiếp trong Pod K8s (HTTP-only an toàn), tự lấy IAM S2S Token & xem JSON Tree."
        >
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
              <Globe size={15} />
            </div>
            <h1 className="font-serif text-base font-semibold leading-none text-ink dark:text-gray-100">
              Pod API
            </h1>
          </div>

          <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700/80 dark:bg-dark">
            <button
              type="button"
              onClick={() => setActiveTab('call')}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold transition',
                activeTab === 'call'
                  ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                  : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
              )}
            >
              <Globe size={12} className="text-sky-500" />
              <span>Gọi API Pod</span>
              <span className="font-mono text-[10px] font-medium text-ink-muted">{visibleEnvApiCount}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('auth')}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold transition',
                activeTab === 'auth'
                  ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                  : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
              )}
            >
              <KeyRound size={12} className="text-amber-500" />
              <span>Authen</span>
              <span className="font-mono text-[10px] font-medium text-ink-muted">{visibleEnvPresetCount}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('env')}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold transition',
                activeTab === 'env'
                  ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                  : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
              )}
            >
              <Variable size={12} className="text-emerald-500" />
              <span>Env</span>
              <span className="font-mono text-[10px] font-medium text-ink-muted">{logicalEnvPairsCount}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Global Environment Switcher (calm neutral pill + 6px dot) */}
          <div
            className="inline-flex h-8 items-center rounded-lg border border-hairline bg-canvas p-0.5 text-[11px] font-semibold dark:border-gray-700/80 dark:bg-dark"
            title="Chuyển môi trường SIT / UAT đồng bộ cho cả Gọi API Pod, Authen và biến {{TEN_BIEN}}"
          >
            {(
              [
                { id: 'sit', label: 'SIT', dot: 'bg-emerald-500' },
                { id: 'uat', label: 'UAT', dot: 'bg-sky-500' },
                { id: 'ALL', label: 'Tất cả', dot: '' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setActiveEnv(opt.id)}
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-md px-2 transition',
                  activeEnv === opt.id
                    ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                )}
              >
                {opt.dot && <span className={cn('h-1.5 w-1.5 rounded-full', opt.dot)} />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          {/* Merged Agent + K8s Status Popover Pill */}
          <Popover open={statusPopoverOpen} onOpenChange={setStatusPopoverOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={cn(
                  'inline-flex h-8 max-w-[300px] items-center gap-1.5 rounded-lg border bg-canvas px-2.5 text-[11px] font-medium text-ink-body transition hover:border-primary/50 dark:bg-dark dark:text-gray-200',
                  hasActiveTarget
                    ? 'border-hairline dark:border-gray-700/80'
                    : 'border-amber-500/45 text-amber-800 dark:text-amber-200',
                )}
                title="Chọn máy tính (Agent) thực thi & cấu hình K8s"
              >
                {checkingAgent ? (
                  <Loader2 size={12} className="shrink-0 animate-spin text-ink-muted" />
                ) : (
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      hasActiveTarget ? 'bg-emerald-500' : 'bg-amber-500',
                    )}
                  />
                )}
                <span className="truncate font-semibold">{shortMachineLabel}</span>
                {shortTemplateLabel && (
                  <>
                    <span className="text-ink-muted/60">·</span>
                    <span className="max-w-[140px] truncate text-ink-muted">{shortTemplateLabel}</span>
                  </>
                )}
                <ChevronDown size={12} className="shrink-0 text-ink-muted" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 space-y-3 p-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Máy thực thi (Agent)
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 text-[10px] font-semibold',
                      hasActiveTarget
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-300',
                    )}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        hasActiveTarget ? 'bg-emerald-500' : 'bg-amber-500',
                      )}
                    />
                    {hasActiveTarget ? 'Online' : 'Offline'}
                  </span>
                </div>
                <p className="truncate text-xs text-ink dark:text-gray-100">{targetLabel}</p>
                <button
                  type="button"
                  disabled={checkingAgent}
                  onClick={() => {
                    setStatusPopoverOpen(false)
                    handleHeaderAgentClick()
                  }}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-hairline bg-canvas-card px-2.5 text-xs font-semibold text-ink transition hover:border-primary/50 hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                >
                  {checkingAgent ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : activeRemoteAgent ? (
                    <Monitor size={12} />
                  ) : hasActiveTarget ? (
                    <Wifi size={12} />
                  ) : (
                    <WifiOff size={12} />
                  )}
                  <span>
                    {onlineAgents.length > 0 || isMobileMode || hasActiveTarget
                      ? 'Chọn PC / Đổi Agent'
                      : 'Kết nối Local Agent'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatusPopoverOpen(false)
                    navigate('/settings?tab=agent')
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted transition hover:text-primary"
                >
                  <Settings2 size={11} />
                  <span>Cài đặt Local Agent →</span>
                </button>
              </div>

              {templateOptions.length > 0 && (
                <div className="space-y-1.5 border-t border-hairline/70 pt-2.5 dark:border-gray-800">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Cấu hình K8s
                  </span>
                  <CustomSelect
                    size="sm"
                    ariaLabel="Chọn cấu hình K8s"
                    value={activeTemplateId}
                    onChange={setActiveTemplateId}
                    options={templateOptions.map((t) => ({ value: t.id, label: t.title }))}
                    className="w-full"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setStatusPopoverOpen(false)
                      navigate('/tools/build')
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted transition hover:text-primary"
                  >
                    <Settings2 size={11} />
                    <span>Cấu hình K8s (Build Tool) →</span>
                  </button>
                </div>
              )}
            </PopoverContent>
          </Popover>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshBootstrap(false)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/50 hover:text-primary disabled:opacity-50 dark:border-gray-700/80 dark:bg-dark"
            title="Làm mới danh sách API & Token Preset"
            aria-label="Làm mới danh sách API & Token Preset"
          >
            <RefreshCw size={13} className={cn(refreshing && 'animate-spin')} />
          </button>
        </div>
      </header>

      {/* Main 2-Tab Workspace (Gọi API Pod | Cấu hình Authen) */}
      {loading && cloudShellCommands.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-hairline bg-canvas-card/70 p-12 text-sm text-ink-muted dark:border-gray-800 dark:bg-dark-elevated/70">
          <Loader2 size={20} className="mr-2 animate-spin text-primary" />
          Đang tải kho Pod API...
        </div>
      ) : user ? (
        <div className="flex min-h-0 flex-1 flex-col lg:overflow-hidden">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-10 text-xs text-ink-muted">
                <Loader2 size={18} className="mr-2 animate-spin text-primary" />
                Đang tải giao diện {activeTab === 'auth' ? 'Cấu hình Authen' : 'Pod API'}...
              </div>
            }
          >
            {activeTab === 'env' ? (
              <PodEnvManagerTab
                activeEnv={activeEnv}
                onSelectActiveEnv={setActiveEnv}
                sharedEnv={cloudSharedEnv}
                onSharedEnvChange={setCloudSharedEnv}
                personalEnvVars={personalEnvVars}
                onPersonalEnvVarsChange={setPersonalEnvVars}
                commands={cloudShellCommands}
                isAdmin={isAdmin}
                activeTemplateId={activeTemplateId}
                onSelectTemplateId={setActiveTemplateId}
                templateOptions={templateOptions}
                cloudK8sConfigs={cloudK8sConfigs}
                localK8sConfigs={effectiveProfile.k8sConfigs ?? {}}
                onOpenK8sSetup={() => navigate('/tools/build')}
                onOpenApiInCallTab={(commandId) => {
                  setPendingSelectCommandId(commandId)
                  setActiveTab('call')
                }}
              />
            ) : activeTab === 'auth' ? (
              <PodAuthConfigTab
                presets={cloudTokenPresets}
                onPresetsChange={setCloudTokenPresets}
                commands={cloudShellCommands}
                onCommandsChange={setCloudShellCommands}
                sharedEnv={effectiveSharedEnv}
                templateVars={templateVars}
                profileEnvVars={mergedProfileEnvVars}
                currentUserId={user.uid}
                isAdmin={isAdmin}
                activeTemplateId={activeTemplateId}
                activeTemplateTitle={activeBuildNote?.title || ''}
                allTemplateOptions={templateOptions}
                cloudK8sConfigs={cloudK8sConfigs}
                localK8sConfigs={effectiveProfile.k8sConfigs ?? {}}
                onlineAgents={onlineAgents}
                selectedRemoteProfileId={selectedRemoteProfileId}
                activeProfileName={effectiveProfile.name}
                localAgentConnected={Boolean(agentHealth)}
                localAgentUrl={effectiveProfile.agentUrl}
                localAgentToken={effectiveProfile.token}
                localAgentVersion={agentHealth?.version}
                isMobileMode={isMobileMode}
                onUpgradeAgent={() => void downloadWindowsOneClickInstaller()}
                onOpenK8sSetup={() => navigate('/tools/build')}
                onOpenPcPicker={() => setPcPickerOpen(true)}
                onConnectLocalAgent={() => void connectLocalAgent()}
                onRunPcCommand={handleRunPcApiCommand}
                initialSelectedPresetId={authFocusIntent?.presetId}
                initialCreateNew={authFocusIntent?.createNew}
                initialEnvFilter={authFocusIntent?.preferredEnv}
                controlledEnv={activeEnv === 'ALL' ? 'ALL' : activeEnv === 'uat' ? 'UAT' : 'SIT'}
                onControlledEnvChange={(next) =>
                  setActiveEnv(next === 'ALL' ? 'ALL' : next === 'UAT' ? 'uat' : 'sit')
                }
                onConsumeInitialIntent={() => setAuthFocusIntent(null)}
                onOpenApiInCallTab={(commandId) => {
                  setPendingSelectCommandId(commandId)
                  setActiveTab('call')
                }}
              />
            ) : (
              <BuildShellTab
                commands={cloudShellCommands}
                mode="api-only"
                hideExecutionBar
                currentUserId={user.uid}
                isAdmin={isAdmin}
                sharedEnv={effectiveSharedEnv}
                templateVars={templateVars}
                profileEnvVars={mergedProfileEnvVars}
                pathEnvMap={{}}
                cwdOptions={cwdOptions}
                defaultCwd={(effectiveProfile.workspaceRoot || '').trim()}
                activeProfileName={effectiveProfile.name}
                localAgentShell={agentHealth?.defaultShell ?? null}
                onlineAgents={onlineAgents}
                selectedRemoteProfileId={selectedRemoteProfileId}
                localAgentConnected={Boolean(agentHealth)}
                localAgentUrl={effectiveProfile.agentUrl}
                localAgentToken={effectiveProfile.token}
                localAgentVersion={agentHealth?.version}
                activeTemplateId={activeTemplateId}
                activeTemplateTitle={activeBuildNote?.title || ''}
                allTemplateOptions={templateOptions}
                cloudK8sConfigs={cloudK8sConfigs}
                localK8sConfigs={effectiveProfile.k8sConfigs ?? {}}
                tokenPresets={cloudTokenPresets}
                onTokenPresetsChange={setCloudTokenPresets}
                onUpgradeAgent={() => void downloadWindowsOneClickInstaller()}
                onOpenK8sSetup={() => navigate('/tools/build')}
                isMobileMode={isMobileMode}
                externalSelectCommandId={pendingSelectCommandId}
                onConsumeExternalSelectCommand={() => setPendingSelectCommandId(null)}
                controlledEnvFilter={activeEnv}
                onControlledEnvFilterChange={setActiveEnv}
                onOpenAuthConfigTab={(opts) => {
                  const envUpper = opts?.preferredEnv?.trim().toUpperCase()
                  if (envUpper === 'UAT') setActiveEnv('uat')
                  else if (envUpper === 'SIT') setActiveEnv('sit')
                  setAuthFocusIntent({
                    presetId: opts?.presetId,
                    createNew: opts?.createNew,
                    preferredEnv: envUpper === 'UAT' ? 'UAT' : envUpper === 'SIT' ? 'SIT' : undefined,
                  })
                  setActiveTab('auth')
                }}
                onOpenPcPicker={() => setPcPickerOpen(true)}
                onConnectLocalAgent={() => void connectLocalAgent()}
                onGoToEnvTab={() => setActiveTab('env')}
                onCommandsChange={setCloudShellCommands}
                onRunCommand={handleRunPcApiCommand}
              />
            )}
          </Suspense>
        </div>
      ) : null}

      {/* PC Picker Dialog */}
      <Dialog open={pcPickerOpen} onOpenChange={setPcPickerOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Monitor size={16} className="text-primary" />
              Chọn máy tính (Agent) thực thi
            </DialogTitle>
            <DialogDescription>
              Dùng Local Agent trên máy hiện tại hoặc điều khiển qua Cloud Relay tới PC đang Online.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2.5 pt-1">
            {!isMobileMode && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-700 dark:bg-dark">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-ink dark:text-gray-100">
                    Máy này ({effectiveProfile.name})
                  </p>
                  <p className="text-[11px] text-ink-muted">
                    {agentHealth
                      ? `Online · v${agentHealth.version} · ${agentHealth.defaultShell}`
                      : 'Đang Offline'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={checkingAgent}
                  onClick={() => {
                    if (agentHealth) {
                      setSelectedRemoteProfileId(null)
                      setPcPickerOpen(false)
                    } else {
                      void connectLocalAgent().then(() => setPcPickerOpen(false))
                    }
                  }}
                  className={cn(
                    'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white',
                    !selectedRemoteProfileId && agentHealth
                      ? 'bg-emerald-600'
                      : 'bg-primary hover:bg-primary-hover',
                  )}
                >
                  {checkingAgent ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : agentHealth ? (
                    <Wifi size={12} />
                  ) : (
                    <WifiOff size={12} />
                  )}
                  <span>
                    {!selectedRemoteProfileId && agentHealth
                      ? 'Đang chọn'
                      : agentHealth
                        ? 'Chọn máy này'
                        : 'Kết nối'}
                  </span>
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                PC Online qua Cloud Relay ({onlineAgents.length})
              </p>
              {onlineAgents.length === 0 ? (
                <p className="rounded-xl border border-dashed border-hairline p-4 text-center text-xs text-ink-muted dark:border-gray-700">
                  Chưa có PC nào bật Build Agent Online trên Cloud.
                </p>
              ) : (
                onlineAgents.map((agent) => {
                  const selected = selectedRemoteProfileId === agent.profileId
                  return (
                    <button
                      key={agent.profileId}
                      type="button"
                      onClick={() => {
                        setSelectedRemoteProfileId(agent.profileId)
                        setPcPickerOpen(false)
                        toast.success(`Đã chọn PC: ${agent.machineName}`)
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-xl border p-3 text-left transition',
                        selected
                          ? 'border-emerald-500/60 bg-emerald-500/10'
                          : 'border-hairline bg-canvas hover:border-primary/50 dark:border-gray-700 dark:bg-dark',
                      )}
                    >
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-ink dark:text-gray-100">
                          <span className="h-2 w-2 rounded-full bg-emerald-500" />
                          <span className="truncate">{agent.machineName}</span>
                        </p>
                        <p className="text-[10px] text-ink-muted">
                          {agent.hostname || 'PC'} · v{agent.agentVersion || '?'} · {agent.defaultShell || 'shell'}
                        </p>
                      </div>
                      {selected && <CheckCircle2 size={15} className="shrink-0 text-emerald-600" />}
                    </button>
                  )
                })
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
