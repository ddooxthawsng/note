import { usePodEnvironment } from './usePodEnvironment'
import { PodStatus } from './PodStatus'
import { PodApiTabs } from './PodApiTabs'
import { PodMachinePicker } from './PodMachinePicker'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import { cn } from '@/shared/utils/cn'
import { isStaffAdmin } from '@/shared/utils/permissions'
import {
  fetchBuildBootstrap,
  fetchSharedEnvFast,
  fetchShellCommands,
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
  expandSharedEnvWithActiveAliases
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

  const { activeEnv, personalEnvVars, setActiveEnv, setPersonalEnvVars } = usePodEnvironment({ user })
  const [authFocusIntent, setAuthFocusIntent] = useState<{
    presetId?: string
    createNew?: boolean
    preferredEnv?: 'ALL' | 'SIT' | 'UAT'
  } | null>(null)
  const [pendingSelectCommandId, setPendingSelectCommandId] = useState<string | null>(null)
  const isAdmin = isStaffAdmin(user)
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

  const userId = user?.uid ?? null
  const storeState = useMemo(() => loadBuildToolStore(userId ?? undefined), [userId])
  const activeProfile = useMemo(() => getActiveProfile(storeState), [storeState])
  const activeProfileRef = useRef(activeProfile)
  activeProfileRef.current = activeProfile
  const effectiveProfile = useMemo(() => {
    const base = getEffectiveProfileForConfig(activeProfile, activeTemplateId)
    return pairedTokenOverride ? { ...base, token: pairedTokenOverride } : base
  }, [activeProfile, activeTemplateId, pairedTokenOverride])

  // Subscribe to notes so build template titles/vars resolve cleanly
  useEffect(() => {
    if (!userId) return
    const st = useNoteStore.getState()
    if (!st.unsub) st.subscribe(userId, user?.email ?? null)
  }, [userId, user?.email])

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
    async (quiet = false, force = false) => {
      if (!userId) return
      if (!quiet) setRefreshing(true)
      try {
        const boot = await fetchBuildBootstrap(userId, { force })
        setCloudSharedEnv(boot.sharedEnv ?? [])
        setCloudK8sConfigs(boot.k8sConfigs ?? [])
        setCloudShellCommands(boot.shellCommands ?? [])
        setCloudTokenPresets(boot.tokenPresets ?? [])
        setOnlineAgents(boot.onlineAgents ?? [])
        setActiveTemplateId((prev) => {
          if (prev) return prev
          if (activeProfileRef.current.defaultTemplateId) {
            return activeProfileRef.current.defaultTemplateId
          }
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
    [userId],
  )

  useEffect(() => {
    if (!userId) return
    let cancelled = false

    void getCachedBuildBootstrap(userId).then((cached) => {
      if (cancelled || !cached) return
      setCloudSharedEnv(cached.sharedEnv ?? [])
      setCloudK8sConfigs(cached.k8sConfigs ?? [])
      setCloudShellCommands(cached.shellCommands ?? [])
      setCloudTokenPresets(cached.tokenPresets ?? [])
      setActiveTemplateId((prev) => {
        if (prev) return prev
        return activeProfileRef.current.defaultTemplateId || cached.k8sConfigs?.[0]?.configId || ''
      })
      setLoading(false)
    })

    void refreshBootstrap(true, false)

    if (!isMobileMode && loadAgentEnabled()) {
      void connectOrAutoPairAgent(activeProfileRef.current)
        .then(({ health, pairedToken }) => {
          if (cancelled) return
          if (pairedToken) setPairedTokenOverride(pairedToken)
          setAgentHealth(health)
        })
        .catch(() => undefined)
    }

    const unsubHub = connectBuildHub(userId, {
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
        void fetchSharedEnvFast(userId, envEtagRef.current)
          .then((res) => {
            if (!res.notModified) {
              envEtagRef.current = res.etag
              setCloudSharedEnv(res.sharedEnv)
            }
          })
          .catch(() => undefined)
      },
      onShellCommandsChanged: () => {
        void fetchShellCommands()
          .then((commands) => {
            if (!cancelled) setCloudShellCommands(commands)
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
  }, [isMobileMode, refreshBootstrap, userId])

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
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-1.5 shadow-sm">
        <PodApiTabs
          setActiveTab={setActiveTab}
          activeTab={activeTab}
          visibleEnvApiCount={visibleEnvApiCount}
          visibleEnvPresetCount={visibleEnvPresetCount}
          logicalEnvPairsCount={logicalEnvPairsCount}
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Global Environment Switcher (calm neutral pill + 6px dot) */}
          <div
            className="inline-flex h-8 items-center rounded-lg border border-line bg-ground p-0.5 text-[11px] font-semibold"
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
                    ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {opt.dot && <span className={cn('h-1.5 w-1.5 rounded-full', opt.dot)} />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>

          {/* Merged Agent + K8s Status Popover Pill */}
          <PodStatus
            statusPopoverOpen={statusPopoverOpen}
            setStatusPopoverOpen={setStatusPopoverOpen}
            hasActiveTarget={hasActiveTarget}
            checkingAgent={checkingAgent}
            shortMachineLabel={shortMachineLabel}
            shortTemplateLabel={shortTemplateLabel}
            targetLabel={targetLabel}
            handleHeaderAgentClick={handleHeaderAgentClick}
            activeRemoteAgent={activeRemoteAgent}
            onlineAgents={onlineAgents}
            isMobileMode={isMobileMode}
            navigate={navigate}
            templateOptions={templateOptions}
            activeTemplateId={activeTemplateId}
            setActiveTemplateId={setActiveTemplateId}
          />

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshBootstrap(false, true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted transition hover:border-accent/50 hover:text-accent-text disabled:opacity-50"
            title="Làm mới danh sách API & Token Preset"
            aria-label="Làm mới danh sách API & Token Preset"
          >
            <RefreshCw size={13} className={cn(refreshing && 'animate-spin')} />
          </button>
        </div>
      </header>

      {/* Main 2-Tab Workspace (Gọi API Pod | Cấu hình Authen) */}
      {loading && cloudShellCommands.length === 0 ? (
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-line bg-panel p-12 text-sm text-ink-muted">
          <Loader2 size={20} className="mr-2 animate-spin text-accent-text" />
          Đang tải kho Pod API...
        </div>
      ) : user ? (
        <div className="flex min-h-0 flex-1 flex-col lg:overflow-hidden">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-10 text-xs text-ink-muted">
                <Loader2 size={18} className="mr-2 animate-spin text-accent-text" />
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
      <PodMachinePicker
        pcPickerOpen={pcPickerOpen}
        setPcPickerOpen={setPcPickerOpen}
        isMobileMode={isMobileMode}
        effectiveProfile={effectiveProfile}
        agentHealth={agentHealth}
        checkingAgent={checkingAgent}
        setSelectedRemoteProfileId={setSelectedRemoteProfileId}
        connectLocalAgent={connectLocalAgent}
        selectedRemoteProfileId={selectedRemoteProfileId}
        onlineAgents={onlineAgents}
      />
    </div>
  )
}
