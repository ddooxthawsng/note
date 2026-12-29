import { Navigate, useLocation } from 'react-router-dom'
import { Clock, LogOut, ShieldAlert } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { logOut } from '@/shared/services/authService'
import { Button, Skeleton } from '@/shared/ui'

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return (
      <div className="flex h-[100dvh] bg-ground">
        <div className="hidden w-[228px] shrink-0 flex-col gap-2 border-r border-line bg-rail p-3 md:flex">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="mt-2 h-8 w-full" />
          <Skeleton className="mt-3 h-6 w-3/4" />
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-6 w-4/5" />
        </div>
        <div className="flex flex-1 flex-col gap-4 p-5">
          <Skeleton className="h-7 w-44" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
        </div>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  if (user.mustChangePassword && location.pathname !== '/settings') {
    return <Navigate to="/settings" replace />
  }

  if (user.status === 'pending' || user.status === 'rejected') {
    const isPending = user.status === 'pending'

    const handleSignOut = async () => {
      try {
        await logOut()
        toast.success('Đã đăng xuất')
      } catch (e) {
        toast.error((e as Error).message)
      }
    }

    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-ground p-4">
        <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 text-center shadow-popover animate-fade-in">
          <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-accent-soft text-accent-text">
            {isPending ? <Clock size={22} /> : <ShieldAlert size={22} />}
          </div>

          <h2 className="mb-2 text-base font-semibold tracking-tight text-ink">
            {isPending ? 'Đang chờ phê duyệt' : 'Truy cập bị từ chối'}
          </h2>

          <p className="mb-5 text-[13px] leading-relaxed text-ink-muted">
            {isPending
              ? 'Tài khoản của bạn đang chờ phê duyệt. Vui lòng liên hệ quản trị viên để được cấp quyền truy cập.'
              : 'Tài khoản của bạn đã bị từ chối truy cập. Vui lòng liên hệ quản trị viên.'}
          </p>

          <div className="flex flex-col gap-2.5">
            <div className="truncate rounded-md border border-line bg-subtle px-3 py-2 font-mono text-xs text-ink-body">
              {user.email}
            </div>

            <Button type="button" variant="primary" size="lg" onClick={() => void handleSignOut()} className="w-full">
              <LogOut size={15} />
              Đăng xuất
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return <>{children}</>
}
