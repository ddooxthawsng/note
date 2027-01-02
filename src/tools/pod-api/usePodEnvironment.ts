import { useCallback, useEffect, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  type ActivePodEnv
} from './podEnvVariables'


interface Options {
  user: { uid: string } | null
}

export function usePodEnvironment({ user }: Options) {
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

  return { activeEnv, personalEnvVars, setActiveEnv, setPersonalEnvVars }
}
