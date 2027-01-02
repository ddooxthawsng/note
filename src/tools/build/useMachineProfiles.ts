import type { SetURLSearchParams } from 'react-router-dom'
import { activateProfile } from './buildProfiles'
import { useBuildProfiles } from './useBuildProfiles'
import { useCallback, useState } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createProfile,
  deleteProfile, getActiveProfile, type BuildMachineProfile
} from './localBuildAgentClient'
import {
  createCloudProfile, deleteCloudProfile
} from './buildApiClient'
import {
  buildCloudProfilePayload
} from './buildSyncEngine'
import {
  type K8sDiscoveredImage
} from './k8sVersionCheck'
import { type K8sEnvScanStatus } from './components/K8sCheckPanel'
import type { useBuildStore } from './useBuildStore'
import type { useBuildPreferences } from './useBuildPreferences'
import type { useBuildTemplate } from './useBuildTemplate'
import type { useBuildAgent } from './useBuildAgent'
import type { useBuildCloud } from './useBuildCloud'
import type { useBuildFilters } from './useBuildFilters'

interface Options {
  setSearchParams: SetURLSearchParams
  setPathStatuses: React.Dispatch<React.SetStateAction<Record<string, { fullPath: string; exists: boolean; }>>>
  setK8sImagesByEnv: React.Dispatch<React.SetStateAction<Record<string, K8sDiscoveredImage[]>>>
  setK8sScanStatuses: React.Dispatch<React.SetStateAction<Record<string, K8sEnvScanStatus>>>
  profiles: Pick<ReturnType<typeof useBuildStore>,
    'storeState' | 'updateStore' | 'cloudProfilesRef' | 'activeNoteId' | 'userId'
    | 'syncedCloudProfileIdsRef'
    | 'setCloudProfiles'
  >
  preferences: Pick<ReturnType<typeof useBuildPreferences>,
    'setAutoDeployK8s' | 'isMobileMode' | 'autoDeployK8s' | 'layoutMode'
    | 'cardDensity'
    | 'cardColumns'
  >
  template: Pick<ReturnType<typeof useBuildTemplate>,
    'setVarOverrides'
    | 'setEnvDrafts'
  >
  agent: Pick<ReturnType<typeof useBuildAgent>,
    'agentHealthRef'
    | 'probeAgent'
  >
  cloud: Pick<ReturnType<typeof useBuildCloud>,
    'onlineAgentsRef' | 'lastPreferredRemoteProfileIdRef'
    | 'selectedRemoteProfileIdRef' | 'setSelectedRemoteProfileId'
    | 'attachRemoteRunsForProfile'
    | 'selectedRemoteProfileId'
  >
  filters: Pick<ReturnType<typeof useBuildFilters>,
    'setKindFilter'
    | 'setGroupFilter'
  >
}

export function useMachineProfiles({
  setSearchParams, setPathStatuses, setK8sImagesByEnv, setK8sScanStatuses, profiles,
  preferences, template, agent, cloud, filters,
}: Options) {
  const {
    storeState, updateStore, cloudProfilesRef, activeNoteId, userId,
    syncedCloudProfileIdsRef, setCloudProfiles
  } = profiles
  const {
    setAutoDeployK8s, isMobileMode, autoDeployK8s, layoutMode, cardDensity,
    cardColumns
  } = preferences
  const {
    setVarOverrides, setEnvDrafts
  } = template
  const {
    agentHealthRef, probeAgent
  } = agent
  const {
    onlineAgentsRef, lastPreferredRemoteProfileIdRef, selectedRemoteProfileIdRef,
    setSelectedRemoteProfileId, attachRemoteRunsForProfile,
    selectedRemoteProfileId
  } = cloud
  const {
    setKindFilter, setGroupFilter
  } = filters
  const [creatingProfile, setCreatingProfile] = useState(false)
  const [newProfileName, setNewProfileName] = useState('')
  const [cloneCurrentProfile, setCloneCurrentProfile] = useState(true)
  const [renamingProfileId, setRenamingProfileId] = useState<string | null>(null)
  const [renameProfileDraft, setRenameProfileDraft] = useState('')

  const handleSelectProfile = useCallback(
    (profileId: string) => {
      const target = storeState.profiles.find((p) => p.id === profileId)
      if (!target || target.id === storeState.activeProfileId) return
      const nextTemplateId = target.defaultTemplateId
      updateStore((prev) => activateProfile(prev, target))
      const matchedCloud = cloudProfilesRef.current.find((p) => p.id === profileId)
      if (matchedCloud) {
        setAutoDeployK8s(Boolean(matchedCloud.autoDeployK8s))
      }
      if (nextTemplateId && nextTemplateId !== activeNoteId) {
        setSearchParams({ note: nextTemplateId })
        setVarOverrides({})
        setEnvDrafts({})
        setKindFilter('all')
        setGroupFilter('ALL')
      }
      setPathStatuses({})
      setK8sImagesByEnv({})
      setK8sScanStatuses({})
      if (isMobileMode && onlineAgentsRef.current.some((a) => a.profileId === profileId)) {
        lastPreferredRemoteProfileIdRef.current = profileId
        selectedRemoteProfileIdRef.current = profileId
        setSelectedRemoteProfileId(profileId)
        void attachRemoteRunsForProfile(profileId)
      } else {
        if (!isMobileMode && (agentHealthRef.current || !onlineAgentsRef.current.some((a) => a.profileId === profileId))) {
          lastPreferredRemoteProfileIdRef.current = null
          selectedRemoteProfileIdRef.current = null
          setSelectedRemoteProfileId(null)
        }
        void probeAgent(true, target)
      }
      toast.success(`Đã chuyển sang profile: ${target.name}`)
    },
    [activeNoteId, attachRemoteRunsForProfile, isMobileMode, probeAgent, setSearchParams, storeState.activeProfileId, storeState.profiles, updateStore],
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
        const payload = buildCloudProfilePayload(created, {
          activeNoteId,
          autoDeployK8s,
          layoutMode,
          cardDensity,
          cardColumns,
        })
        void createCloudProfile(payload)
          .then((saved) => {
            syncedCloudProfileIdsRef.current.add(saved.id)
            setCloudProfiles((prev) => [...prev.filter((p) => p.id !== saved.id), saved])
          })
          .catch(() => {})
      }
      setPathStatuses({})
      toast.success(`Đã tạo profile "${name}"`)
    },
    [activeNoteId, autoDeployK8s, cardColumns, cardDensity, layoutMode, updateStore, userId],
  )

  const { handleRenameProfile } = useBuildProfiles({
    updateStore,
    userId,
    syncedCloudProfileIdsRef,
    setCloudProfiles,
  })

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
      if (selectedRemoteProfileId === profile.id) {
        setSelectedRemoteProfileId(null)
      }
      if (deletingActive && remaining[0]) {
        setPathStatuses({})
        void probeAgent(true, remaining[0])
      }
      toast.success(`Đã xoá profile "${profile.name}"`)
    },
    [probeAgent, selectedRemoteProfileId, storeState.activeProfileId, storeState.profiles, updateStore, userId],
  )

  return {
    creatingProfile, newProfileName, cloneCurrentProfile, renamingProfileId,
    renameProfileDraft, handleSelectProfile, setCreatingProfile, setNewProfileName,
    setCloneCurrentProfile, handleCreateProfile, setRenameProfileDraft, setRenamingProfileId,
    handleRenameProfile, handleDeleteProfile,
  }
}
