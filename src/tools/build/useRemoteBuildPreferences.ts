import { useEffect, useRef } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  isValidCardColumns
} from './buildRunHelpers'
import type { AppUser } from '@/shared/types/user'
import type { BuildLayoutMode } from '@/tools/build/components/BuildTopControlStrip'
import type { BuildCardDensity } from '@/tools/build/components/BuildTopControlStrip'
import type { BuildCardColumns } from '@/tools/build/buildRunHelpers'
import type { BuildToolStoreState } from '@/tools/build/localBuildAgentClient'
import type { Note } from '@/tools/notes/types/note'

interface Options {
  user: AppUser | null
  setLayoutMode: React.Dispatch<React.SetStateAction<BuildLayoutMode>>
  setCardDensity: React.Dispatch<React.SetStateAction<BuildCardDensity>>
  setCardColumns: React.Dispatch<React.SetStateAction<BuildCardColumns>>
  setCheckK8sBeforeBuild: React.Dispatch<React.SetStateAction<boolean>>
  updateStore: (updater: (prev: BuildToolStoreState) => BuildToolStoreState) => void
  queryNoteId: string
  buildTemplates: Note[]
}

export function useRemoteBuildPreferences({
  user, setLayoutMode, setCardDensity, setCardColumns, setCheckK8sBeforeBuild, updateStore, queryNoteId,
  buildTemplates,
}: Options) {
  const remoteBuildPrefs = useUserPrefsStore((s) => s.prefs.build)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)
  const appliedRemoteActiveNoteUidRef = useRef<string | null>(null)

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid || !remoteBuildPrefs) return
    if (remoteBuildPrefs.layoutMode === 'vertical' || remoteBuildPrefs.layoutMode === 'horizontal') {
      setLayoutMode(remoteBuildPrefs.layoutMode)
    }
    if (remoteBuildPrefs.cardDensity === 'compact' || remoteBuildPrefs.cardDensity === 'full') {
      setCardDensity(remoteBuildPrefs.cardDensity)
    }
    if (isValidCardColumns(remoteBuildPrefs.cardColumns)) {
      setCardColumns(remoteBuildPrefs.cardColumns)
    }
    if (typeof remoteBuildPrefs.checkK8sBeforeBuild === 'boolean') {
      setCheckK8sBeforeBuild(remoteBuildPrefs.checkK8sBeforeBuild)
    }
    if (
      remoteBuildPrefs.versionStrategy === 'bump-then-build' ||
      remoteBuildPrefs.versionStrategy === 'build-then-bump'
    ) {
      updateStore((prev) =>
        prev.versionStrategy === remoteBuildPrefs.versionStrategy
          ? prev
          : { ...prev, versionStrategy: remoteBuildPrefs.versionStrategy! },
      )
    }
  }, [prefsHydratedUid, remoteBuildPrefs, setCheckK8sBeforeBuild, updateStore, user?.uid])

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (appliedRemoteActiveNoteUidRef.current === user.uid) return
    if (queryNoteId || !remoteBuildPrefs?.activeNoteId) return
    if (!buildTemplates.some((t) => t.id === remoteBuildPrefs.activeNoteId)) return
    appliedRemoteActiveNoteUidRef.current = user.uid
    updateStore((prev) =>
      prev.noteId ? prev : { ...prev, noteId: remoteBuildPrefs.activeNoteId! },
    )
  }, [buildTemplates, prefsHydratedUid, queryNoteId, remoteBuildPrefs?.activeNoteId, updateStore, user?.uid])
}
