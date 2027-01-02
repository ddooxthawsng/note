import { Suspense, lazy, useEffect, useRef } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import AppSidebarRail from './AppSidebarRail'
import TopCommandBar from './TopCommandBar'
import MobileBottomBar from './MobileBottomBar'
import { RouteStage } from '@/shared/motion'
import { Skeleton } from '@/shared/ui'
import { useAuth } from '@/shared/hooks/useAuth'
import { connectRealtimeEvents } from '@/shared/lib/realtimeEvents'
import { bootstrapWorkspace } from '@/shared/services/authService'
import { useUiStore } from '@/shared/store/uiStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'

const CommandPalette = lazy(() => import('./CommandPalette'))
const WorkspaceNavConfigModal = lazy(() => import('@/app/navigation/WorkspaceNavConfigModal'))
const BuildBackgroundHost = lazy(() => import('@/tools/build/components/BuildBackgroundHost'))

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
  const commandPaletteOpen = useUiStore((s) => s.commandPaletteOpen)
  const setCommandPaletteOpen = useUiStore((s) => s.setCommandPaletteOpen)
  const configModalOpen = useWorkspaceNavStore((s) => s.configModalOpen)

  useEffect(() => {
    hasMountedRouteRef.current = true
  }, [])

  // Global Ctrl+K / Cmd+K shortcut to lazy-load CommandPalette on demand
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandPaletteOpen(!useUiStore.getState().commandPaletteOpen)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setCommandPaletteOpen])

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
    const disconnectRealtime = connectRealtimeEvents(uid)
    return () => {
      if (deferTimer !== null) window.clearTimeout(deferTimer)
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
      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
      )}
      {configModalOpen && (
        <Suspense fallback={null}>
          <WorkspaceNavConfigModal />
        </Suspense>
      )}
      {uid && (
        <Suspense fallback={null}>
          <BuildBackgroundHost />
        </Suspense>
      )}
    </div>
  )
}
