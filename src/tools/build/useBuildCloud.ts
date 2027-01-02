import { useCallback, useEffect, useRef, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import toast from 'react-hot-toast'
import { getApiBaseUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  cloudPairLocalAgent, loadBuildToolStore, saveBuildToolStore, type BuildMachineProfile
} from './localBuildAgentClient'
import {
  createCloudProfile,
  deleteCloudK8sConfig, deleteSharedEnv,
  fetchBuildBootstrap, fetchSharedEnvFast, getCachedBuildBootstrap,
  issueProfilePairToken,
  patchCloudProfile,
  upsertCloudK8sConfig,
  upsertSharedEnv, type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type OnlinePcAgent
} from './buildApiClient'
import { useBuildRuntimeStore } from './buildRuntimeStore'
import {
  buildCloudProfilePayload,
  isAgentVersionAtLeast, mapLegacyLocalStoreToCloudPayload,
  mergeCloudProfilesIntoStore, resolveAutoCloudPairProfileId, shouldTriggerAutoCloudPair
} from './buildSyncEngine'
import {
  isLikelyKubeconfigContent
} from './k8sVersionCheck'
import {
  isValidCardColumns
} from './buildRunHelpers'
import type { useBuildStore } from './useBuildStore'
import type { useBuildPreferences } from './useBuildPreferences'
import type { useBuildAgent } from './useBuildAgent'

interface Options {
  profiles: Pick<ReturnType<typeof useBuildStore>,
    'userId' | 'setCloudProfiles' | 'syncedCloudProfileIdsRef'
    | 'hydratingFromCloudRef' | 'setStoreState' | 'queryNoteId' | 'cloudProfilesRef'
    | 'activeProfile' | 'cloudProfiles' | 'activeNoteId'
    | 'storeState'
  >
  preferences: ReturnType<typeof useBuildPreferences>
  agent: Pick<ReturnType<typeof useBuildAgent>,
    'agentHealthRef' | 'agentEnabledRef' | 'activeProfileRef' | 'lastLocalProbeAtRef'
    | 'probeAgent' | 'agentHealth'
    | 'setAgentHealth'
  >
}

export function useBuildCloud({ profiles, preferences, agent }: Options) {
  const {
    userId, setCloudProfiles, syncedCloudProfileIdsRef, hydratingFromCloudRef,
    setStoreState, queryNoteId, cloudProfilesRef, activeProfile, cloudProfiles,
    activeNoteId, storeState
  } = profiles
  const {
    isMobileMode, setAutoDeployK8s, setLayoutMode, setCardDensity, setCardColumns,
    autoDeployK8s, layoutMode, cardDensity, cardColumns
  } = preferences
  const {
    agentHealthRef, agentEnabledRef, activeProfileRef, lastLocalProbeAtRef,
    probeAgent, agentHealth, setAgentHealth
  } = agent
  const [cloudBootstrapLoaded, setCloudBootstrapLoaded] = useState(false)
  const [refreshingAgents, setRefreshingAgents] = useState(false)
  const [cloudSharedEnv, setCloudSharedEnv] = useState<CloudSharedEnvItem[]>([])
  const [cloudK8sConfigs, setCloudK8sConfigs] = useState<CloudK8sConfigMeta[]>([])
  const onlineAgents = useBuildRuntimeStore((s) => s.onlineAgents)
  const setOnlineAgents = useBuildRuntimeStore((s) => s.setOnlineAgents)
  const [selectedRemoteProfileId, setSelectedRemoteProfileId] = useState<string | null>(null)
  const manualCloudRevokedRef = useRef(false)
  const autoCloudPairAttemptedRef = useRef<string | null>(null)
  const lastPreferredRemoteProfileIdRef = useRef<string | null>(null)
  const selectedRemoteProfileIdRef = useRef<string | null>(null)
  selectedRemoteProfileIdRef.current = selectedRemoteProfileId
  const sharedEnvEtagRef = useRef<string | null>(null)
  const onlineAgentsRef = useRef<OnlinePcAgent[]>([])
  onlineAgentsRef.current = onlineAgents

  const attachRemoteRunsForProfile = useCallback(
    (profileId: string) => useBuildRuntimeStore.getState().attachRemoteRunsForProfile(profileId),
    [],
  )

  // Build Tool v2: Cloud Bootstrap (SWR IndexedDB first) + Runtime page callbacks + One-time legacy migration
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    useBuildRuntimeStore.getState().connectForUser(userId)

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
      if (isFresh && useBuildRuntimeStore.getState().onlineAgents.length === 0 && (data.onlineAgents?.length ?? 0) > 0) {
        setOnlineAgents(data.onlineAgents || [])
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

    const unregCallbacks = useBuildRuntimeStore.getState().registerPageCallbacks({
      onHubReconnected: () => {
        void fetchSharedEnvFast(userId, sharedEnvEtagRef.current)
          .then((res) => {
            if (!cancelled && !res.notModified) {
              sharedEnvEtagRef.current = res.etag
              setCloudSharedEnv(res.sharedEnv)
            }
          })
          .catch(() => undefined)
      },
      onAgentsOnlineExtra: (agents, reconnectedIds) => {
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
      onSharedEnvChanged: (payload) => {
        void fetchSharedEnvFast(userId, null)
          .then((res) => {
            if (!cancelled && !res.notModified) {
              sharedEnvEtagRef.current = res.etag
              setCloudSharedEnv(res.sharedEnv)
            }
          })
          .catch(() => undefined)
        if (payload?.actorClientId !== CLIENT_TAB_ID) {
          if (payload?.deleted && payload.envKey) {
            toast(`Env dùng chung đã xoá ${payload.envKey}`, { icon: '🔄' })
          } else if (payload?.envKey) {
            toast(`Env dùng chung ${payload.envKey} vừa được cập nhật`, { icon: '🔄' })
          }
        }
      },
      onProfilesChanged: () => {
        void fetchBuildBootstrap(userId, { force: true }).then((fresh) => applyBootstrap(fresh, true)).catch(() => undefined)
      },
    })

    return () => {
      cancelled = true
      unregCallbacks()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isMobileMode])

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

  const hasRemoteTarget = Boolean(selectedRemoteProfileId && onlineAgents.some((a) => a.profileId === selectedRemoteProfileId))
  const isTargetConnected = Boolean(hasRemoteTarget || agentHealth)

  return {
    setCloudK8sConfigs, cloudSharedEnv, cloudK8sConfigs, selectedRemoteProfileId,
    onlineAgentsRef, lastPreferredRemoteProfileIdRef, selectedRemoteProfileIdRef,
    setSelectedRemoteProfileId, attachRemoteRunsForProfile, onlineAgents, sharedEnvEtagRef,
    setCloudSharedEnv, hasRemoteTarget, refreshingAgents, handleRefreshOnlineAgents,
    isTargetConnected, handleMigrateLegacyEnv, handleUpsertSharedEnv, handleDeleteSharedEnv,
    handleUploadCloudK8s, handleDeleteCloudK8s, selectRemotePc,
  }
}
