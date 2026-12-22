import { Suspense, lazy, useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import Navbar, { MobileBottomNav } from './Navbar'
import { useAuth } from '@/shared/hooks/useAuth'
import { connectRealtimeEvents } from '@/shared/lib/realtimeEvents'
import { bootstrapWorkspace, subscribeToSharedGeminiConfig } from '@/shared/services/authService'

const ThreeBackground = lazy(() => import('@/shared/components/ThreeBackground'))

export default function AppLayout() {
  const { user } = useAuth()
  const uid = user?.uid
  const [showBg, setShowBg] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(() => setShowBg(true), { timeout: 2500 })
      return () => win.cancelIdleCallback?.(id)
    }
    const timer = window.setTimeout(() => setShowBg(true), 1500)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!uid) return
    void bootstrapWorkspace()
    const unsubGemini = subscribeToSharedGeminiConfig(undefined, { skipInitial: true })
    const disconnectRealtime = connectRealtimeEvents(uid)
    return () => {
      unsubGemini()
      disconnectRealtime()
    }
  }, [uid])

  return (
    <div className="relative flex h-[100dvh] w-full max-w-[100vw] flex-col overflow-x-hidden">
      {showBg && (
        <Suspense fallback={null}>
          <ThreeBackground />
        </Suspense>
      )}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <Navbar />
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center p-8 text-sm text-ink-muted">
                <Loader2 size={20} className="mr-2 animate-spin text-primary" />
                <span>Đang tải...</span>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
        <MobileBottomNav />
      </div>
    </div>
  )
}
