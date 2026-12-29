import { Suspense, useEffect, useRef } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import AppSidebarRail from './AppSidebarRail'
import TopCommandBar from './TopCommandBar'
import CommandPalette from './CommandPalette'
import MobileBottomBar from './MobileBottomBar'
import WorkspaceNavConfigModal from '@/app/navigation/WorkspaceNavConfigModal'
import { RouteStage } from '@/shared/motion'
import { Skeleton } from '@/shared/ui'
import { useAuth } from '@/shared/hooks/useAuth'
import { connectRealtimeEvents } from '@/shared/lib/realtimeEvents'
import { bootstrapWorkspace, subscribeToSharedGeminiConfig } from '@/shared/services/authService'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'

function getRouteGroupKey(pathname: string): string {
  if (pathname === '/') return '/'
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] === 'tools' && parts[1]) return `/tools/${parts[1]}`
  if (parts[0] === 'admin' && parts[1]) return `/admin/${parts[1]}`
  return `/${parts[0] ?? ''}`
}

function RouteSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-7 w-44" />
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-48 rounded-xl" />
    </div>
  )
}

export default function AppLayout() {
  const { user } = useAuth()
  const location = useLocation()
  const uid = user?.uid
  const routeGroupKey = getRouteGroupKey(location.pathname)
  const hasMountedRouteRef = useRef(false)

  useEffect(() => {
    hasMountedRouteRef.current = true
  }, [])

  useEffect(() => {
    useWorkspaceNavStore.getState().syncForUser(uid ?? null)
  }, [uid])

  useEffect(() => {
    if (!uid) return
    const needsImmediateBootstrap =
      location.pathname === '/' || location.pathname.startsWith('/tools/notes')
    let deferTimer: number | null = null
    if (needsImmediateBootstrap) {
      void bootstrapWorkspace()
    } else {
      deferTimer = window.setTimeout(() => {
        void bootstrapWorkspace()
      }, 800)
    }
    const unsubGemini = subscribeToSharedGeminiConfig(undefined, { skipInitial: true })
    const disconnectRealtime = connectRealtimeEvents(uid)
    return () => {
      if (deferTimer !== null) window.clearTimeout(deferTimer)
      unsubGemini()
      disconnectRealtime()
    }
  }, [uid])

  return (
    <div className="relative z-10 flex h-[100dvh] w-full max-w-[100vw] overflow-hidden bg-ground text-ink-body">
      <AppSidebarRail />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopCommandBar />
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <RouteStage
            key={routeGroupKey}
            skipInitialAnimation={!hasMountedRouteRef.current}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <Suspense fallback={<RouteSkeleton />}>
              <Outlet />
            </Suspense>
          </RouteStage>
        </main>
        <MobileBottomBar />
      </div>
      <CommandPalette />
      <WorkspaceNavConfigModal />
    </div>
  )
}
