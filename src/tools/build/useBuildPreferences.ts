import { useCallback, useMemo, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  isMobileOrTauriAndroid, type BuildMachineProfile
} from './localBuildAgentClient'
import {
  patchCloudProfile
} from './buildApiClient'
import {
  UI_PREFS_STORAGE_KEY,
  loadUiPrefsLocal,
  saveCheckK8sBeforeBuildLocal,
  type BuildCardColumns
} from './buildRunHelpers'
import {
  type BuildCardDensity,
  type BuildLayoutMode,
} from './components/BuildTopControlStrip'

interface Options {
  activeNoteId: string
  activeProfile: BuildMachineProfile
}

export function useBuildPreferences({ activeNoteId, activeProfile }: Options) {
  // Build Tool v2 Layout, Drawers, Cloud Relay & Shared State
  const isMobileMode = useMemo(() => isMobileOrTauriAndroid(), [])
  const [layoutMode, setLayoutMode] = useState<BuildLayoutMode>(() => loadUiPrefsLocal().layoutMode)
  const [cardDensity, setCardDensity] = useState<BuildCardDensity>(() => loadUiPrefsLocal().cardDensity)
  const [cardColumns, setCardColumns] = useState<BuildCardColumns>(() => loadUiPrefsLocal().cardColumns)
  const [autoDeployK8s, setAutoDeployK8s] = useState<boolean>(false)
  const [checkK8sBeforeBuild, setCheckK8sBeforeBuild] = useState<boolean>(
    () => loadUiPrefsLocal().checkK8sBeforeBuild,
  )

  const persistUiPrefs = useCallback(
    (
      nextLayout: BuildLayoutMode,
      nextDensity: BuildCardDensity,
      nextColumns: BuildCardColumns,
      nextActiveNoteId?: string,
    ) => {
      try {
        localStorage.setItem(
          UI_PREFS_STORAGE_KEY,
          JSON.stringify({
            layoutMode: nextLayout,
            cardDensity: nextDensity,
            cardColumns: nextColumns,
            checkK8sBeforeBuild,
          }),
        )
      } catch {
        // ignore
      }
      const noteIdToSave = nextActiveNoteId ?? activeNoteId
      useUserPrefsStore.getState().patchPrefs('build', {
        layoutMode: nextLayout,
        cardDensity: nextDensity,
        cardColumns: nextColumns,
        ...(noteIdToSave ? { activeNoteId: noteIdToSave } : {}),
      })
      void patchCloudProfile(activeProfile.id, {
        uiPrefs: {
          layoutMode: nextLayout,
          cardDensity: nextDensity,
          cardColumns: nextColumns,
          activeNoteId: noteIdToSave,
        },
      }).catch(() => {})
    },
    [activeNoteId, activeProfile.id, checkK8sBeforeBuild],
  )

  const handleToggleAutoDeployK8s = useCallback(
    (checked: boolean) => {
      setAutoDeployK8s(checked)
      void patchCloudProfile(activeProfile.id, { autoDeployK8s: checked }).catch(() => {})
    },
    [activeProfile.id],
  )

  const handleToggleCheckK8sBeforeBuild = useCallback((checked: boolean) => {
    setCheckK8sBeforeBuild(checked)
    saveCheckK8sBeforeBuildLocal(checked)
    useUserPrefsStore.getState().patchPrefs('build', { checkK8sBeforeBuild: checked })
  }, [])

  return {
    isMobileMode, setAutoDeployK8s, setLayoutMode, setCardDensity, setCardColumns,
    autoDeployK8s, layoutMode, cardDensity, cardColumns, handleToggleAutoDeployK8s,
    checkK8sBeforeBuild, setCheckK8sBeforeBuild, handleToggleCheckK8sBeforeBuild,
    persistUiPrefs,
  }
}
