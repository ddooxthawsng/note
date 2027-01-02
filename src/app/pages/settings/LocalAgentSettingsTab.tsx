import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import toast from 'react-hot-toast'
import { getApiBaseUrl } from '@/shared/lib/apiClient'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { confirmDialog } from '@/shared/utils/dialog'
import { loadUiPrefsLocal, saveCheckK8sBeforeBuildLocal } from '@/tools/build/buildRunHelpers'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { DEFAULT_BUILD_NOTE_ID, isBuildTemplateNote } from '@/tools/build/buildNoteParser'
import {
  buildUnixInstallCommand,
  buildWindowsInstallCommand,
  checkAgentHealth,
  cloudPairLocalAgent,
  cloudUnpairLocalAgent,
  connectOrAutoPairAgent,
  createProfile,
  deleteProfile,
  exportProfilesJson,
  fetchLatestAgentVersion,
  getActiveProfile,
  getEffectiveProfileForConfig,
  importProfilesJson,
  loadAgentEnabled,
  loadBuildToolStore,
  renameProfile,
  saveAgentEnabled,
  saveBuildToolStore,
  triggerAgentSelfUpdate,
  triggerLocalAgentProtocol,
  updateProfile,
  type AgentHealthResponse,
  type BuildMachineProfile,
  type BuildToolStoreState,
} from '@/tools/build/localBuildAgentClient'
import {
  createCloudProfile,
  deleteCloudProfile,
  fetchBuildBootstrap,
  getCachedBuildBootstrap,
  issueProfilePairToken,
  patchCloudProfile,
  revokeProfileToken,
  type CloudBuildProfile,
  type OnlinePcAgent,
} from '@/tools/build/buildApiClient'
import { connectBuildHub } from '@/tools/build/buildHubSocket'
import {
  buildCloudProfilePayload,
  isAgentVersionAtLeast,
  mergeCloudProfilesIntoStore,
  resolveAutoCloudPairProfileId,
} from '@/tools/build/buildSyncEngine'
import LocalAgentTab from '@/tools/build/components/LocalAgentTab'

export default function LocalAgentSettingsTab() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const userId = user?.uid ?? null

  const buildTemplates = useNoteStore(
    useShallow((s) => s.notes.filter((n) => !n.isDeleted && isBuildTemplateNote(n))),
  )

  useEffect(() => {
    if (!user) return
    const state = useNoteStore.getState()
    if (!state.unsub) {
      state.subscribe(user.uid, user.email)
    }
  }, [user])

  const [storeState, setStoreState] = useState<BuildToolStoreState>(() => loadBuildToolStore(userId))
  const remoteCheckK8sBeforeBuild = useUserPrefsStore((s) => s.prefs.build?.checkK8sBeforeBuild)
  const [localCheckK8sBeforeBuild, setLocalCheckK8sBeforeBuild] = useState<boolean>(
    () => loadUiPrefsLocal().checkK8sBeforeBuild,
  )
  const checkK8sBeforeBuild =
    typeof remoteCheckK8sBeforeBuild === 'boolean'
      ? remoteCheckK8sBeforeBuild
      : localCheckK8sBeforeBuild
  const handleToggleCheckK8sBeforeBuild = useCallback((checked: boolean) => {
    setLocalCheckK8sBeforeBuild(checked)
    saveCheckK8sBeforeBuildLocal(checked)
    useUserPrefsStore.getState().patchPrefs('build', { checkK8sBeforeBuild: checked })
  }, [])
  const [cloudProfiles, setCloudProfiles] = useState<CloudBuildProfile[]>([])
  const [onlineAgents, setOnlineAgents] = useState<OnlinePcAgent[]>([])
  const [pairedProfileIds, setPairedProfileIds] = useState<Set<string>>(() => new Set())
  const [agentHealth, setAgentHealth] = useState<AgentHealthResponse | null>(null)
  const [latestAgentVersion, setLatestAgentVersion] = useState<string | null>(null)
  const [updatingAgent, setUpdatingAgent] = useState(false)
  const [agentEnabled, setAgentEnabled] = useState<boolean>(() => loadAgentEnabled())
  const [checkingAgent, setCheckingAgent] = useState(false)
  const [openingAgent, setOpeningAgent] = useState(false)
  const [agentError, setAgentError] = useState<string | null>(null)

  const agentEnabledRef = useRef(agentEnabled)
  agentEnabledRef.current = agentEnabled
  const connectSeqRef = useRef(0)
  const cloudProfilesRef = useRef<CloudBuildProfile[]>([])
  cloudProfilesRef.current = cloudProfiles
  const syncedCloudProfileIdsRef = useRef<Set<string>>(new Set())
  const cloudSyncTimersRef = useRef<Map<string, number>>(new Map())
  const lastLoadedUserIdRef = useRef<string | null>(userId)

  useEffect(() => {
    if (lastLoadedUserIdRef.current === userId) return
    lastLoadedUserIdRef.current = userId
    setStoreState(loadBuildToolStore(userId))
  }, [userId])

  useEffect(() => {
    const timers = cloudSyncTimersRef.current
    return () => {
      for (const t of timers.values()) window.clearTimeout(t)
      timers.clear()
    }
  }, [])

  const activeProfile = useMemo(() => getActiveProfile(storeState), [storeState])
  const activeNoteId = storeState.noteId || DEFAULT_BUILD_NOTE_ID
  const effectiveProfile = useMemo(
    () => getEffectiveProfileForConfig(activeProfile, activeNoteId),
    [activeProfile, activeNoteId],
  )
  const activeNoteTitle = useMemo(
    () => buildTemplates.find((t) => t.id === activeNoteId)?.title,
    [activeNoteId, buildTemplates],
  )

  const updateStore = useCallback(
    (updater: (prev: BuildToolStoreState) => BuildToolStoreState) => {
      setStoreState((prev) => {
        const next = updater(prev)
        if (next === prev) return prev
        saveBuildToolStore(next, lastLoadedUserIdRef.current)
        return next
      })
    },
    [],
  )

  const scheduleCloudProfileSync = useCallback(
    (profile: BuildMachineProfile) => {
      if (!userId) return
      const existing = cloudSyncTimersRef.current.get(profile.id)
      if (existing !== undefined) window.clearTimeout(existing)
      const timer = window.setTimeout(() => {
        cloudSyncTimersRef.current.delete(profile.id)
        const payload = buildCloudProfilePayload(profile, { activeNoteId })
        const op = syncedCloudProfileIdsRef.current.has(profile.id)
          ? patchCloudProfile(profile.id, payload)
          : createCloudProfile(payload)
        void op
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [...prev.filter((p) => p.id !== saved.id), saved])
          })
          .catch(() => {})
      }, 600)
      cloudSyncTimersRef.current.set(profile.id, timer)
    },
    [activeNoteId, userId],
  )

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

  const isLocalAgentConnected = Boolean(agentHealth)
  useEffect(() => {
    if (!isLocalAgentConnected) return
    let cancelled = false
    void fetchLatestAgentVersion().then((ver) => {
      if (!cancelled && ver) setLatestAgentVersion(ver)
    })
    return () => {
      cancelled = true
    }
  }, [isLocalAgentConnected])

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
    if (!userId) return
    let cancelled = false

    const applyBootstrap = (data: Awaited<ReturnType<typeof fetchBuildBootstrap>>) => {
      if (cancelled) return
      const profiles = data.profiles || []
      setCloudProfiles(profiles)
      for (const p of profiles) syncedCloudProfileIdsRef.current.add(p.id)
      setOnlineAgents(data.onlineAgents || [])
      setPairedProfileIds(new Set(profiles.filter((p) => p.hasMachineToken).map((p) => p.id)))
      if (profiles.length > 0) {
        setStoreState((prev) => {
          const merged = mergeCloudProfilesIntoStore(prev, profiles)
          saveBuildToolStore(merged, userId)
          return merged
        })
      }
    }

    void getCachedBuildBootstrap(userId).then((cached) => {
      if (cached && !cancelled) applyBootstrap(cached)
    })
    void fetchBuildBootstrap(userId)
      .then((fresh) => applyBootstrap(fresh))
      .catch(() => {})

    const unsubHub = connectBuildHub(userId, {
      onAgentsOnline: (agents) => {
        if (!cancelled) setOnlineAgents(agents)
      },
    })

    if (agentEnabledRef.current) {
      void probeAgent(true)
    }

    return () => {
      cancelled = true
      unsubHub()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  const handleDisconnectAgent = useCallback(() => {
    connectSeqRef.current += 1
    agentEnabledRef.current = false
    setAgentEnabled(false)
    saveAgentEnabled(false)
    setAgentHealth(null)
    setAgentError(null)
    setCheckingAgent(false)
    setOpeningAgent(false)
    toast('Đã tắt kết nối Local Agent', { icon: '🔌' })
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
      setAgentError('Chưa phát hiện Local Agent. Hãy chạy lệnh cài nhanh hoặc tải file .bat / .sh 1 lần.')
      toast.error('Chưa thấy Agent phản hồi — hãy chạy lệnh cài nhanh 1 lần.')
    } finally {
      setOpeningAgent(false)
    }
  }, [activeProfile, openingAgent, probeAgent, updateStore])

  const handleCloudPair = useCallback(async () => {
    if (!agentHealth) {
      toast.error('Kết nối Local Agent trước khi ghép nối Cloud.')
      return
    }
    try {
      const resolved = resolveAutoCloudPairProfileId({
        activeProfile,
        cloudProfiles: cloudProfilesRef.current,
        health: agentHealth,
      })
      const profileToSync: BuildMachineProfile = {
        ...activeProfile,
        id: resolved.targetProfileId,
        hostname: agentHealth.hostname || activeProfile.hostname,
        platform: agentHealth.platform || activeProfile.platform,
      }
      const payload = buildCloudProfilePayload(profileToSync, {
        activeNoteId,
        isDefault: cloudProfilesRef.current.length === 0,
      })
      const saved = resolved.needsCreate
        ? await createCloudProfile(payload)
        : await patchCloudProfile(resolved.targetProfileId, payload)
      syncedCloudProfileIdsRef.current.add(saved.id)
      setCloudProfiles((prev) => [...prev.filter((p) => p.id !== saved.id), saved])

      const issued = await issueProfilePairToken(resolved.targetProfileId)
      const pairRes = await cloudPairLocalAgent(activeProfile, {
        apiBaseUrl: getApiBaseUrl(),
        machineToken: issued.machineToken,
        profileId: issued.profileId,
        profileName: issued.profileName,
      })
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
      setPairedProfileIds((prev) => new Set(prev).add(resolved.targetProfileId))
      if (resolved.shouldAdoptId) {
        updateStore((prev) => ({
          ...prev,
          activeProfileId: resolved.targetProfileId,
          profiles: prev.profiles.map((p) =>
            p.id === activeProfile.id ? { ...p, ...profileToSync } : p,
          ),
        }))
      }
      void probeAgent(true, { ...activeProfile, id: resolved.targetProfileId })
      toast.success('Đã ghép nối PC lên Cloud Relay!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi ghép nối Cloud Relay')
    }
  }, [activeNoteId, activeProfile, agentHealth, probeAgent, updateStore])

  const handleCloudRevoke = useCallback(async () => {
    try {
      await revokeProfileToken(activeProfile.id)
      await cloudUnpairLocalAgent(activeProfile).catch(() => {})
      setPairedProfileIds((prev) => {
        const next = new Set(prev)
        next.delete(activeProfile.id)
        return next
      })
      void probeAgent(true)
      toast.success('Đã thu hồi machine token & ngắt Cloud Relay.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thu hồi được token')
    }
  }, [activeProfile, probeAgent])

  const handleSelectProfile = useCallback(
    (profileId: string) => {
      const target = storeState.profiles.find((p) => p.id === profileId)
      if (!target) return
      updateStore((prev) => ({ ...prev, activeProfileId: profileId }))
      setAgentError(null)
      void probeAgent(true, target)
      toast.success(`Đã chuyển sang profile: ${target.name}`)
    },
    [probeAgent, storeState.profiles, updateStore],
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
        const payload = buildCloudProfilePayload(created, { activeNoteId })
        void createCloudProfile(payload)
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [...prev.filter((p) => p.id !== saved.id), saved])
          })
          .catch(() => {})
      }
      setAgentError(null)
      toast.success(`Đã tạo profile "${name}"`)
    },
    [activeNoteId, updateStore, userId],
  )

  const handleCloneProfile = useCallback(
    (profile: BuildMachineProfile) => {
      let cloned: BuildMachineProfile | null = null
      updateStore((prev) => {
        const next = createProfile(prev, {
          name: `${profile.name} (bản sao)`,
          cloneFromId: profile.id,
          includeToken: false,
        })
        cloned = getActiveProfile(next)
        return next
      })
      if (cloned && userId) {
        void createCloudProfile(buildCloudProfilePayload(cloned, { activeNoteId }))
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [...prev.filter((item) => item.id !== saved.id), saved])
          })
          .catch(() => {})
      }
      toast.success(`Đã nhân bản "${profile.name}"`)
    },
    [activeNoteId, updateStore, userId],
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
      if (deletingActive && remaining[0]) {
        setAgentError(null)
        void probeAgent(true, remaining[0])
      }
      toast.success(`Đã xoá profile "${profile.name}"`)
    },
    [probeAgent, storeState.activeProfileId, storeState.profiles, updateStore, userId],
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
        setAgentError(null)
        toast.success(`Đã nhập ${importedCount} profile!`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'File JSON profile không hợp lệ')
      }
    },
    [storeState, updateStore],
  )

  const handleUpdateActiveProfile = useCallback(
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

  const handleSelectTemplate = useCallback(
    (noteId: string) => {
      updateStore((prev) => ({ ...prev, noteId }))
      toast.success('Đã chọn Build Template mặc định')
    },
    [updateStore],
  )

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-4 py-2.5 text-xs text-ink-muted">
        <span>
          Cấu hình Local Agent &amp; Cloud Relay dùng chung cho{' '}
          <strong className="text-ink">Build Tool</strong>,{' '}
          <strong className="text-ink">Pod API</strong> và{' '}
          <strong className="text-ink">K8s Log AI</strong>.
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/tools/build')}
            className="rounded-lg border border-line bg-ground px-2.5 py-1 text-[11px] font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
          >
            Mở Build Tool →
          </button>
          <button
            type="button"
            onClick={() => navigate('/tools/pod-api')}
            className="rounded-lg border border-line bg-ground px-2.5 py-1 text-[11px] font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
          >
            Mở Pod API →
          </button>
          <button
            type="button"
            onClick={() => navigate('/tools/logs')}
            className="rounded-lg border border-line bg-ground px-2.5 py-1 text-[11px] font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
          >
            Mở Log AI →
          </button>
        </div>
      </div>

      <LocalAgentTab
        profiles={storeState.profiles}
        activeProfile={effectiveProfile}
        agentHealth={agentHealth}
        latestAgentVersion={latestAgentVersion}
        updatingAgent={updatingAgent}
        onSelfUpdateAgent={() => void handleSelfUpdateAgent()}
        agentEnabled={agentEnabled}
        checkingAgent={checkingAgent}
        openingAgent={openingAgent}
        agentError={agentError}
        buildTemplates={buildTemplates}
        activeNoteId={activeNoteId}
        activeNoteTitle={activeNoteTitle}
        cloudPaired={pairedProfileIds.has(activeProfile.id)}
        cloudOnline={onlineAgents.some((a) => a.profileId === activeProfile.id)}
        onCloudPair={handleCloudPair}
        onCloudRevoke={handleCloudRevoke}
        onOpenLocalAgent={() => void handleOpenLocalAgent()}
        onDisconnectAgent={handleDisconnectAgent}
        onSelectProfile={handleSelectProfile}
        onCreateProfile={handleCreateProfile}
        onCloneProfile={handleCloneProfile}
        onRenameProfile={handleRenameProfile}
        onDeleteProfile={(p) => void handleDeleteProfile(p)}
        onExportProfiles={handleExportProfiles}
        onImportProfilesFile={(file) => void handleImportProfilesFile(file)}
        onUpdateActiveProfile={handleUpdateActiveProfile}
        checkK8sBeforeBuild={checkK8sBeforeBuild}
        onToggleCheckK8sBeforeBuild={handleToggleCheckK8sBeforeBuild}
        onSelectTemplate={handleSelectTemplate}
        onProbeAgent={() => void probeAgent(false)}
      />
    </div>
  )
}
