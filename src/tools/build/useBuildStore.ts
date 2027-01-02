import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_BUILD_NOTE_ID, extractNoteIdFromInput
} from './buildNoteParser'
import {
  getActiveProfile,
  getEffectiveProfileForConfig, loadBuildToolStore, saveBuildToolStore, updateProfile,
  updateProfileConfigBinding, type BuildMachineProfile,
  type BuildToolStoreState,
  type ProfileConfigBinding
} from './localBuildAgentClient'
import {
  createCloudProfile, patchCloudProfile, type CloudBuildProfile,
  type CloudBuildUiPrefs
} from './buildApiClient'
import {
  buildCloudProfilePayload
} from './buildSyncEngine'
import type { AppUser } from '@/shared/types/user'

interface Options {
  user: AppUser | null
  searchParams: URLSearchParams
}

export function useBuildStore({ user, searchParams }: Options) {
  const userId = user?.uid ?? null
  const [storeState, setStoreState] = useState<BuildToolStoreState>(() => loadBuildToolStore(userId))
  const storeSaveTimerRef = useRef<number | null>(null)
  const pendingStoreStateRef = useRef<BuildToolStoreState | null>(null)
  const lastLoadedUserIdRef = useRef<string | null>(userId)

  useEffect(() => {
    if (lastLoadedUserIdRef.current === userId) return
    // Flush previous user's pending save before switching
    if (storeSaveTimerRef.current !== null && pendingStoreStateRef.current) {
      window.clearTimeout(storeSaveTimerRef.current)
      storeSaveTimerRef.current = null
      saveBuildToolStore(pendingStoreStateRef.current, lastLoadedUserIdRef.current)
      pendingStoreStateRef.current = null
    }
    lastLoadedUserIdRef.current = userId
    setStoreState(loadBuildToolStore(userId))
  }, [userId])

  useEffect(() => {
    return () => {
      if (storeSaveTimerRef.current !== null && pendingStoreStateRef.current) {
        window.clearTimeout(storeSaveTimerRef.current)
        storeSaveTimerRef.current = null
        saveBuildToolStore(pendingStoreStateRef.current, lastLoadedUserIdRef.current)
        pendingStoreStateRef.current = null
      }
    }
  }, [])
  const activeProfile = useMemo(() => getActiveProfile(storeState), [storeState])
  const queryNoteId = extractNoteIdFromInput(searchParams.get('note') || '')
  const activeNoteId = queryNoteId || storeState.noteId || DEFAULT_BUILD_NOTE_ID
  const effectiveProfile = useMemo(
    () => getEffectiveProfileForConfig(activeProfile, activeNoteId),
    [activeProfile, activeNoteId],
  )

  const [cloudProfiles, setCloudProfiles] = useState<CloudBuildProfile[]>([])
  const cloudProfilesRef = useRef<CloudBuildProfile[]>([])
  cloudProfilesRef.current = cloudProfiles
  const syncedCloudProfileIdsRef = useRef<Set<string>>(new Set())
  const cloudSyncTimersRef = useRef<Map<string, number>>(new Map())
  const hydratingFromCloudRef = useRef(false)

  useEffect(() => {
    const syncTimers = cloudSyncTimersRef.current
    return () => {
      for (const timer of syncTimers.values()) {
        window.clearTimeout(timer)
      }
      syncTimers.clear()
    }
  }, [])

  const scheduleCloudProfileSync = useCallback(
    (
      profile: BuildMachineProfile,
      extra?: { autoDeployK8s?: boolean; uiPrefs?: CloudBuildUiPrefs },
    ) => {
      if (!userId || hydratingFromCloudRef.current) return
      const existingTimer = cloudSyncTimersRef.current.get(profile.id)
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer)
      }
      const timer = window.setTimeout(() => {
        cloudSyncTimersRef.current.delete(profile.id)
        const payload = buildCloudProfilePayload(profile, {
          activeNoteId,
          ...(extra?.autoDeployK8s !== undefined ? { autoDeployK8s: extra.autoDeployK8s } : {}),
          ...(extra?.uiPrefs?.layoutMode ? { layoutMode: extra.uiPrefs.layoutMode } : {}),
          ...(extra?.uiPrefs?.cardDensity ? { cardDensity: extra.uiPrefs.cardDensity } : {}),
          ...(extra?.uiPrefs?.cardColumns ? { cardColumns: extra.uiPrefs.cardColumns } : {}),
        })
        const op = syncedCloudProfileIdsRef.current.has(profile.id)
          ? patchCloudProfile(profile.id, payload)
          : createCloudProfile(payload)
        void op
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [
              ...prev.filter((p) => p.id !== saved.id),
              saved,
            ])
          })
          .catch(() => {
            // Keep local state working when offline
          })
      }, 600)
      cloudSyncTimersRef.current.set(profile.id, timer)
    },
    [activeNoteId, userId],
  )

  const updateStore = useCallback(
    (updater: (prev: BuildToolStoreState) => BuildToolStoreState) => {
      setStoreState((prev) => {
        const next = updater(prev)
        if (next === prev) return prev
        pendingStoreStateRef.current = next
        if (storeSaveTimerRef.current !== null) {
          window.clearTimeout(storeSaveTimerRef.current)
        }
        storeSaveTimerRef.current = window.setTimeout(() => {
          storeSaveTimerRef.current = null
          if (pendingStoreStateRef.current) {
            saveBuildToolStore(pendingStoreStateRef.current, lastLoadedUserIdRef.current)
            pendingStoreStateRef.current = null
          }
        }, 180)
        return next
      })
    },
    [],
  )

  const updateActiveProfile = useCallback(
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

  const updateActiveConfigBinding = useCallback(
    (patch: Partial<ProfileConfigBinding>) => {
      updateStore((prev) => {
        const next = updateProfileConfigBinding(prev, getActiveProfile(prev).id, activeNoteId, patch)
        const updated = getActiveProfile(next)
        const hasCloudFields =
          patch.workspaceRoot !== undefined ||
          patch.pathOverrides !== undefined ||
          patch.k8sConfigs !== undefined
        if (hasCloudFields) {
          scheduleCloudProfileSync(updated)
        }
        return next
      })
    },
    [activeNoteId, scheduleCloudProfileSync, updateStore],
  )

  return {
    activeNoteId, activeProfile, updateStore, userId, setCloudProfiles,
    syncedCloudProfileIdsRef, hydratingFromCloudRef, setStoreState, queryNoteId,
    cloudProfilesRef, cloudProfiles, storeState, effectiveProfile, updateActiveConfigBinding,
    updateActiveProfile,
  }
}
