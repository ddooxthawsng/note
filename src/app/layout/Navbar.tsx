import { NavLink, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  Blocks,
  Check,
  FileCode2,
  FileSearch,
  Flame,
  HardDrive,
  LayoutDashboard,
  LogOut,
  MessageSquareText,
  Moon,
  NotebookPen,
  Puzzle,
  RefreshCw,
  Settings,
  Smartphone,
  Sparkles,
  Sun,
  Terminal,
  Users,
  WifiOff,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useNetworkStore } from '@/shared/store/networkStore'
import { useUiStore } from '@/shared/store/uiStore'
import { cn } from '@/shared/utils/cn'
import { logOut } from '@/shared/services/authService'
import { hasFeaturePermission, type FeaturePermissionKey } from '@/shared/utils/permissions'

interface NavItem {
  to: string
  label: string
  desktopLabel: string
  icon: typeof LayoutDashboard
  end: boolean
  feature?: FeaturePermissionKey
  anyFeature?: FeaturePermissionKey[]
}

const links: NavItem[] = [
  { to: '/', label: 'Home', desktopLabel: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/tools/notes', label: 'Notes', desktopLabel: 'Notes', icon: NotebookPen, end: false, feature: 'notes' },
  { to: '/tools/chat', label: 'Chat', desktopLabel: 'Chat', icon: MessageSquareText, end: false, feature: 'chat' },
  { to: '/tools/ai', label: 'AI', desktopLabel: 'AI', icon: Sparkles, end: false, feature: 'ai' },
  { to: '/tools/markdown', label: 'Doc→MD', desktopLabel: 'Doc → MD', icon: FileCode2, end: false, feature: 'docToMarkdown' },
  { to: '/tools/skills', label: 'Skills', desktopLabel: 'Skills', icon: Blocks, end: false, feature: 'skills' },
  { to: '/tools/storage', label: 'Kho', desktopLabel: 'Kho lưu trữ', icon: HardDrive, end: false, feature: 'storage' },
  { to: '/tools/trending', label: 'Trending', desktopLabel: 'GitHub Trending', icon: Flame, end: false, feature: 'githubTrending' },
  { to: '/tools/jira', label: 'Jira', desktopLabel: 'Jira Tools', icon: Puzzle, end: false },
  { to: '/tools/build', label: 'Build', desktopLabel: 'Build Tool', icon: Terminal, end: false, feature: 'buildTool' },
  { to: '/tools/logs', label: 'Logs', desktopLabel: 'Log AI', icon: FileSearch, end: false, anyFeature: ['ai', 'buildTool'] },
  { to: '/download', label: 'APK', desktopLabel: 'Android', icon: Smartphone, end: false },
  { to: '/settings', label: 'Settings', desktopLabel: 'Settings', icon: Settings, end: false },
]

export default function Navbar() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { theme, toggleTheme } = useUiStore()
  const isOnline = useNetworkStore((s) => s.isOnline)
  const syncStatus = useNetworkStore((s) => s.syncStatus)
  const hasPendingWrites = useNetworkStore((s) => s.hasPendingWrites)
  const syncNow = useNetworkStore((s) => s.syncNow)
  const visibleLinks = links.filter(
    (item) =>
      (!item.feature || hasFeaturePermission(user, item.feature)) &&
      (!item.anyFeature || item.anyFeature.some((f) => hasFeaturePermission(user, f))),
  )

  async function handleLogout() {
    try {
      await logOut()
      toast.success('Signed out')
      navigate('/login')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <header className="flex min-h-14 shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-b border-hairline/80 bg-canvas/85 px-2.5 pt-[env(safe-area-inset-top)] sm:px-3 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark/85">
      <div className="flex shrink-0 items-center gap-2 font-serif text-lg font-normal text-ink dark:text-gray-100">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <LayoutDashboard size={18} />
        </div>
        <span className="font-serif text-lg font-semibold tracking-tight">Tool</span>
      </div>

      {/* Desktop navigation */}
      <nav className="hidden md:flex min-w-0 flex-1 items-center gap-0.5 xl:gap-1 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {visibleLinks.map(({ to, desktopLabel, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-xs xl:text-[13px] font-medium text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                isActive && 'bg-primary/15 text-primary dark:bg-primary/20',
              )
            }
          >
            <Icon size={15} />
            <span>{desktopLabel}</span>
          </NavLink>
        ))}

        {user?.role === 'admin' && (
          <>
            <AdminLink icon={Users} label="Users" to="/users" />
            <AdminLink icon={BarChart3} label="Cloudflare" to="/admin/cloudflare" />
          </>
        )}
      </nav>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {!isOnline ? (
          <span
            title="Đang chạy Offline — thay đổi được lưu tại trình duyệt và tự đồng bộ khi có mạng"
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400"
          >
            <WifiOff size={13} />
            <span>Offline</span>
            {hasPendingWrites && <span className="hidden sm:inline">· Chưa đồng bộ</span>}
          </span>
        ) : syncStatus === 'syncing' ? (
          <span
            title="Đang đồng bộ dữ liệu lên cloud..."
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/15 px-2.5 py-1 text-xs font-medium text-primary"
          >
            <RefreshCw size={13} className="animate-spin" />
            <span>Đang đồng bộ...</span>
          </span>
        ) : syncStatus === 'synced' ? (
          <span
            title="Dữ liệu đã đồng bộ lên cloud"
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400"
          >
            <Check size={13} />
            <span>Đã đồng bộ</span>
          </span>
        ) : hasPendingWrites ? (
          <button
            type="button"
            onClick={() => void syncNow(true)}
            title="Bấm để đồng bộ các thay đổi đang chờ lên cloud"
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-400"
          >
            <RefreshCw size={13} />
            <span>Chờ đồng bộ</span>
          </button>
        ) : null}

        {/* Mobile quick admin shortcuts */}
        {user?.role === 'admin' && (
          <div className="flex items-center gap-1 md:hidden">
            <AdminLink icon={Users} label="" to="/users" />
            <AdminLink icon={BarChart3} label="" to="/admin/cloudflare" />
          </div>
        )}

        <button
          onClick={toggleTheme}
          aria-label="Toggle theme"
          className="rounded-lg p-2 text-ink-body transition-colors hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated"
        >
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>

        <div className="hidden items-center gap-2 2xl:flex">
          <span className="max-w-[140px] truncate text-sm font-medium text-ink-muted dark:text-gray-400">
            {user?.displayName || user?.email}
          </span>
        </div>

        <button
          onClick={handleLogout}
          aria-label="Sign out"
          className="rounded-lg p-2 text-ink-muted transition-colors hover:bg-canvas-card hover:text-error dark:text-gray-400 dark:hover:bg-dark-elevated"
        >
          <LogOut size={18} />
        </button>
      </div>
    </header>
  )
}

export function MobileBottomNav() {
  const { user } = useAuth()
  const visibleLinks = links.filter(
    (item) =>
      (!item.feature || hasFeaturePermission(user, item.feature)) &&
      (!item.anyFeature || item.anyFeature.some((f) => hasFeaturePermission(user, f))),
  )

  return (
    <nav className="md:hidden shrink-0 border-t border-hairline/80 bg-canvas/90 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] dark:border-gray-800/80 dark:bg-dark/90">
      <div className="flex items-center gap-0.5 overflow-x-auto px-1 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {visibleLinks.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                'flex min-w-[54px] shrink-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1.5 py-1.5 text-[11px] font-medium transition',
                isActive
                  ? 'text-primary bg-primary/10 font-semibold'
                  : 'text-ink-muted hover:text-ink dark:text-gray-400',
              )
            }
          >
            <Icon size={18} />
            <span className="truncate">{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

function AdminLink({ icon: Icon, label, to }: { icon: typeof Users; label: string; to: string }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-xs xl:text-[13px] font-medium text-primary transition hover:bg-canvas-card dark:hover:bg-dark-elevated',
          isActive && 'bg-primary/15 dark:bg-primary/20',
        )
      }
    >
      <Icon size={15} />
      {label && <span className="hidden sm:inline">{label}</span>}
    </NavLink>
  )
}
