import { useCallback } from 'react'
import toast from 'react-hot-toast'
import {
  renameProfile,type BuildToolStoreState
} from './localBuildAgentClient'
import {
  patchCloudProfile,type CloudBuildProfile
} from './buildApiClient'

interface Options {
  updateStore: (updater: (prev: BuildToolStoreState) => BuildToolStoreState) => void
  userId: string | null
  syncedCloudProfileIdsRef: React.MutableRefObject<Set<string>>
  setCloudProfiles: React.Dispatch<React.SetStateAction<CloudBuildProfile[]>>
}

export function useBuildProfiles({
  updateStore,
  userId,
  syncedCloudProfileIdsRef,
  setCloudProfiles,
}: Options) {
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

  return {
    handleRenameProfile,
  }
}
