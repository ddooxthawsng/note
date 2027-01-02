import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '@/shared/hooks/useAuth'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { useBuildRuntimeStore } from '../buildRuntimeStore'
import GlobalBuildStatusBar from './GlobalBuildStatusBar'

export default function BuildBackgroundHost() {
  const { user } = useAuth()
  const location = useLocation()
  const canUseBuild = Boolean(user && hasFeaturePermission(user, 'buildTool'))
  const uid = canUseBuild ? user?.uid ?? null : null

  useEffect(() => {
    useBuildRuntimeStore.getState().connectForUser(uid)
  }, [uid])

  useEffect(() => {
    if (!uid) return

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!useBuildRuntimeStore.getState().shouldWarnOnUnload()) return
      e.preventDefault()
      // Legacy browsers require returnValue to trigger the standard confirmation prompt
      e.returnValue = ''
    }

    const onPageHide = () => {
      useBuildRuntimeStore.getState().stopOwnedActiveBuildOnUnload()
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onPageHide)
    }
  }, [uid])

  if (!canUseBuild) return null
  if (location.pathname.startsWith('/tools/build')) return null

  return <GlobalBuildStatusBar />
}
