import { useEffect } from 'react'
import { Outlet } from 'react-router-dom'
import Navbar, { MobileBottomNav } from './Navbar'
import ThreeBackground from '@/shared/components/ThreeBackground'
import { useAuth } from '@/shared/hooks/useAuth'
import { bootstrapWorkspace, subscribeToSharedGeminiConfig } from '@/shared/services/authService'

export default function AppLayout() {
  const { user } = useAuth()
  const uid = user?.uid

  useEffect(() => {
    if (!uid) return
    void bootstrapWorkspace()
    const unsubGemini = subscribeToSharedGeminiConfig()
    return () => {
      unsubGemini()
    }
  }, [uid])

  return (
    <div className="relative flex h-[100dvh] w-full max-w-[100vw] flex-col overflow-x-hidden">
      <ThreeBackground />
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        <Navbar />
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
          <Outlet />
        </main>
        <MobileBottomNav />
      </div>
    </div>
  )
}
