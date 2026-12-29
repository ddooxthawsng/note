import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  CheckCircle2,
  Globe,
  Loader2,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Terminal,
  Trash2,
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
} from '@/shared/ui'
import { useAuth } from '@/shared/hooks/useAuth'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  deleteSharedEnv,
  fetchBuildBootstrap,
  fetchSharedEnvFast,
  fetchTokenPresets,
  getCachedBuildBootstrap,
  upsertSharedEnv,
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
import { useNoteStore } from '@/tools/notes/store/noteStore'

const BuildShellTab = lazy(() => import('@/tools/build/components/BuildShellTab'))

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
  const isAdmin = user?.role === 'admin'
  const isMobileMode = useMemo(() => isMobileOrTauriAndroid(), [])
  const storeNotes = useNoteStore((s) => s.notes)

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

  // Inline modals
  const [pcPickerOpen, setPcPickerOpen] = useState(false)
  const [envModalOpen, setEnvModalOpen] = useState(false)
  const [envKeyDraft, setEnvKeyDraft] = useState('')
  const [envValueDraft, setEnvValueDraft] = useState('')
  const [envDescDraft, setEnvDescDraft] = useState('')
  const [envSecretDraft, setEnvSecretDraft] = useState(false)
  const [savingEnvItem, setSavingEnvItem] = useState(false)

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

  const effectiveTerminalEnvVars = useMemo(() => {
    const out: Record<string, string> = {}
    for (const item of cloudSharedEnv) {
      if (item.envKey && item.envValue) out[item.envKey] = item.envValue
    }
    for (const [k, v] of Object.entries(templateVars)) {
      if (v) out[k] = v
    }
    for (const [k, v] of Object.entries(effectiveProfile.envVars ?? {})) {
      if (v) out[k] = v
    }
    return out
  }, [cloudSharedEnv, effectiveProfile.envVars, templateVars])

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

  const handleSaveSharedEnv = async () => {
    const key = envKeyDraft.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')
    if (!key) {
      toast.error('Nhập tên biến Env (vd: IAM_POD_URL).')
      return
    }
    setSavingEnvItem(true)
    try {
      const saved = await upsertSharedEnv(key, {
        value: envValueDraft,
        isSecret: envSecretDraft,
        description: envDescDraft.trim(),
      })
      setCloudSharedEnv((prev) => {
        const idx = prev.findIndex((i) => i.envKey === saved.envKey)
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = saved
          return next
        }
        return [saved, ...prev].sort((a, b) => a.envKey.localeCompare(b.envKey))
      })
      setEnvKeyDraft('')
      setEnvValueDraft('')
      setEnvDescDraft('')
      setEnvSecretDraft(false)
      toast.success(`Đã lưu biến ${saved.envKey}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được biến Env')
    } finally {
      setSavingEnvItem(false)
    }
  }

  const handleDeleteSharedEnv = async (envKey: string) => {
    const ok = await confirmDialog('Xoá biến Env dùng chung?', `Xoá biến "${envKey}"?`, 'Xoá')
    if (!ok) return
    try {
      await deleteSharedEnv(envKey)
      setCloudSharedEnv((prev) => prev.filter((i) => i.envKey !== envKey))
      toast.success(`Đã xoá ${envKey}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được biến Env')
    }
  }

  const apiCommands = useMemo(
    () => cloudShellCommands.filter((c) => c.kind === 'curl'),
    [cloudShellCommands],
  )
  const sharedApiCount = useMemo(
    () => apiCommands.filter((c) => c.scope === 'shared').length,
    [apiCommands],
  )
  const personalApiCount = useMemo(
    () => apiCommands.filter((c) => c.scope === 'personal').length,
    [apiCommands],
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
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-card/90 px-3 py-2 shadow-sm backdrop-blur-xl dark:border-gray-800 dark:bg-dark-elevated/90">
        <div
          className="flex min-w-0 flex-wrap items-center gap-2"
          title="Gọi HTTP/cURL trực tiếp trong Pod K8s (HTTP-only an toàn), tự lấy IAM S2S Token & xem JSON Tree."
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-300">
            <Globe size={16} />
          </div>
          <h1 className="font-serif text-base font-semibold leading-none text-ink dark:text-gray-100">
            Pod API
          </h1>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
            {sharedApiCount} dùng chung · {personalApiCount} cá nhân · {cloudTokenPresets.length} Preset
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={checkingAgent}
            onClick={handleHeaderAgentClick}
            className={cn(
              'inline-flex h-8 max-w-[230px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition',
              hasActiveTarget
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                : 'border-amber-500/45 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-200',
            )}
            title="Chọn máy tính thực thi hoặc kết nối Local Agent"
          >
            {checkingAgent ? (
              <Loader2 size={12} className="shrink-0 animate-spin" />
            ) : hasActiveTarget ? (
              <>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                {activeRemoteAgent ? <Monitor size={12} className="shrink-0" /> : <Wifi size={12} className="shrink-0" />}
              </>
            ) : (
              <WifiOff size={12} className="shrink-0" />
            )}
            <span className="truncate">{targetLabel}</span>
          </button>

          {templateOptions.length > 0 && (
            <CustomSelect
              size="sm"
              ariaLabel="Chọn cấu hình K8s"
              value={activeTemplateId}
              onChange={setActiveTemplateId}
              options={templateOptions.map((t) => ({ value: t.id, label: `K8s: ${t.title}` }))}
              className="min-w-[170px] max-w-[230px]"
            />
          )}

          <button
            type="button"
            onClick={() => setEnvModalOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            <Variable size={13} className="text-primary" />
            <span>Env ({cloudSharedEnv.length})</span>
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshBootstrap(false)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/50 hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark"
            title="Làm mới danh sách API & Token Preset"
          >
            <RefreshCw size={13} className={cn(refreshing && 'animate-spin')} />
          </button>

          <button
            type="button"
            onClick={() => navigate('/tools/build')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            <Terminal size={13} />
            <span className="hidden sm:inline">Build Tool →</span>
          </button>
        </div>
      </header>

      {/* Main API-Only Workspace */}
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
                Đang tải giao diện Pod API...
              </div>
            }
          >
            <BuildShellTab
              commands={cloudShellCommands}
              mode="api-only"
              hideExecutionBar
              currentUserId={user.uid}
            isAdmin={isAdmin}
            sharedEnv={cloudSharedEnv}
            templateVars={templateVars}
            profileEnvVars={effectiveProfile.envVars ?? {}}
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
            onOpenPcPicker={() => setPcPickerOpen(true)}
            onConnectLocalAgent={() => void connectLocalAgent()}
            onGoToEnvTab={() => setEnvModalOpen(true)}
            onCommandsChange={setCloudShellCommands}
            onRunCommand={handleRunPcApiCommand}
          />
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

      {/* Shared Env Manager Dialog */}
      <Dialog open={envModalOpen} onOpenChange={setEnvModalOpen}>
        <DialogContent size="lg" className="max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Variable size={16} className="text-primary" />
              Biến Env dùng chung ({cloudSharedEnv.length})
            </DialogTitle>
            <DialogDescription>
              Dùng cú pháp <code className="font-mono text-primary">{'{{TEN_BIEN}}'}</code> trong URL, Header hoặc Body.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 pt-1">
            {isAdmin && (
              <div className="space-y-2 rounded-xl border border-hairline bg-canvas/70 p-3 dark:border-gray-700 dark:bg-dark/60">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    value={envKeyDraft}
                    onChange={(e) => setEnvKeyDraft(e.target.value.toUpperCase())}
                    placeholder="TEN_BIEN (VD: IAM_POD_URL)"
                    className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary sm:col-span-4 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                  />
                  <input
                    type={envSecretDraft ? 'password' : 'text'}
                    value={envValueDraft}
                    onChange={(e) => setEnvValueDraft(e.target.value)}
                    placeholder="Giá trị URL / key..."
                    className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary sm:col-span-5 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                  />
                  <button
                    type="button"
                    disabled={savingEnvItem}
                    onClick={() => void handleSaveSharedEnv()}
                    className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-50 sm:col-span-3"
                  >
                    {savingEnvItem ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                    <span>Lưu biến</span>
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={envDescDraft}
                    onChange={(e) => setEnvDescDraft(e.target.value)}
                    placeholder="Mô tả ngắn (tuỳ chọn)"
                    className="min-w-[200px] flex-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-muted">
                    <input
                      type="checkbox"
                      checked={envSecretDraft}
                      onChange={(e) => setEnvSecretDraft(e.target.checked)}
                    />
                    <span>Ẩn / mã hóa Secret</span>
                  </label>
                </div>
              </div>
            )}

            <div className="max-h-[48vh] space-y-1.5 overflow-y-auto pr-1">
              {cloudSharedEnv.length === 0 ? (
                <p className="rounded-xl border border-dashed border-hairline p-5 text-center text-xs text-ink-muted dark:border-gray-700">
                  Chưa có biến Env dùng chung nào.
                </p>
              ) : (
                cloudSharedEnv.map((item) => (
                  <div
                    key={item.envKey}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas p-2.5 text-xs dark:border-gray-800 dark:bg-dark"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="font-mono font-semibold text-primary">{`{{${item.envKey}}}`}</code>
                        {item.isSecret && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800 dark:text-amber-200">
                            Secret
                          </span>
                        )}
                      </div>
                      <p className="truncate font-mono text-[11px] text-ink-body dark:text-gray-300">
                        {item.isSecret ? '••••••••••' : item.envValue}
                      </p>
                      {item.description && (
                        <p className="text-[10px] text-ink-muted">{item.description}</p>
                      )}
                    </div>
                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEnvKeyDraft(item.envKey)
                            setEnvValueDraft(item.isSecret ? '' : item.envValue)
                            setEnvDescDraft(item.description || '')
                            setEnvSecretDraft(item.isSecret)
                          }}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-hairline text-ink-muted hover:text-primary dark:border-gray-700"
                          title="Sửa biến"
                        >
                          <Pencil size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSharedEnv(item.envKey)}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-hairline text-ink-muted hover:text-error dark:border-gray-700"
                          title="Xoá biến"
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {!isAdmin && (
              <p className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                <Server size={12} /> Chỉ Admin mới có thể chỉnh sửa biến Env dùng chung.
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
