import { useEffect, useMemo } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  ChevronDown,
  Download,
  LayoutDashboard,
  LogOut,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
  Sun,
  Users,
  WifiOff,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useAuth } from '@/shared/hooks/useAuth'
import { useAppUpdateStore } from '@/shared/store/appUpdateStore'
import { useNetworkStore } from '@/shared/store/networkStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { compareSemver } from '@/shared/utils/semver'
import { logOut } from '@/shared/services/authService'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { TOOLS_REGISTRY } from '@/app/navigation/toolsRegistry'
import { prefetchRoute } from '@/app/navigation/routePrefetch'
import { FaroMark } from '@/shared/components/FaroLogo'

function getUserInitials(displayName?: string | null, email?: string | null): string {
  const base = (displayName || '').trim() || (email || '').split('@')[0] || ''
  const parts = base.split(/[\s._-]+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${Array.from(parts[0])[0]}${Array.from(parts[parts.length - 1])[0]}`.toUpperCase()
  }
  const chars = Array.from(base)
  if (chars.length >= 2) return `${chars[0]}${chars[1]}`.toUpperCase()
  return chars.length === 1 ? chars[0].toUpperCase() : 'U'
}

export default function TopCommandBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const { theme, toggleTheme, openCommandPalette } = useUiStore(
    useShallow((s) => ({
      theme: s.theme,
      toggleTheme: s.toggleTheme,
      openCommandPalette: s.openCommandPalette,
    })),
  )
  const isOnline = useNetworkStore((s) => s.isOnline)
  const syncStatus = useNetworkStore((s) => s.syncStatus)
  const hasPendingWrites = useNetworkStore((s) => s.hasPendingWrites)
  const syncNow = useNetworkStore((s) => s.syncNow)
  const config = useWorkspaceNavStore((s) => s.config)
  const {
    installedVersion,
    isAndroidApk,
    release,
    updateStatus,
    updatePercent,
    webUpdateReady,
    checkForUpdate,
    quickUpdate,
  } = useAppUpdateStore(
    useShallow((s) => ({
      installedVersion: s.installedVersion,
      isAndroidApk: s.isAndroidApk,
      release: s.release,
      updateStatus: s.status,
      updatePercent: s.percent,
      webUpdateReady: s.webUpdateReady,
      checkForUpdate: s.checkForUpdate,
      quickUpdate: s.quickUpdate,
    })),
  )

  useEffect(() => {
    void checkForUpdate(false)
  }, [checkForUpdate])

  const hasNewerApk = Boolean(release && compareSemver(release.tagName, installedVersion) > 0)
  const showQuickUpdatePill =
    isAndroidApk || hasNewerApk || webUpdateReady || updateStatus === 'downloading'

  const displayName = user?.displayName?.trim() || user?.email?.split('@')[0] || 'Tài khoản'
  const userInitials = useMemo(
    () => getUserInitials(user?.displayName, user?.email),
    [user?.displayName, user?.email],
  )

  const routeMeta = useMemo(() => {
    const pathname = location.pathname
    if (pathname === '/') {
      return { group: null, label: 'Dashboard', icon: LayoutDashboard }
    }
    if (pathname.startsWith('/download')) {
      return { group: 'Ứng dụng', label: 'Tải Android APK', icon: Smartphone }
    }
    if (pathname.startsWith('/settings')) {
      const tab = new URLSearchParams(location.search).get('tab')
      if (tab === 'users') {
        return { group: 'Cài đặt', label: 'Quản lý Users', icon: Users }
      }
      if (tab === 'cloudflare') {
        return { group: 'Cài đặt', label: 'Cloudflare Monitor', icon: BarChart3 }
      }
      return { group: 'Hệ thống', label: 'Cài đặt', icon: Settings }
    }
    const matched = TOOLS_REGISTRY.find(
      (t) => pathname === t.href || pathname.startsWith(`${t.href}/`),
    )
    if (matched) {
      const grp = config.groups.find((g) => g.toolIds.includes(matched.id))
      return {
        group: grp?.name ?? null,
        label: matched.desktopLabel,
        icon: matched.icon,
      }
    }
    return { group: null, label: 'FARO', icon: LayoutDashboard }
  }, [config.groups, location.pathname, location.search])

  const ActiveIcon = routeMeta.icon

  async function handleLogout() {
    try {
      await logOut()
      toast.success('Đã đăng xuất')
      navigate('/login')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <header className="relative z-30 min-h-11 shrink-0 border-b border-line bg-ground px-3 pt-[env(safe-area-inset-top)] sm:px-4">
      <div className="flex h-11 w-full items-center justify-between gap-2">
      {/* Left: Mobile brand + Active route breadcrumb */}
      <div className="flex min-w-0 items-center gap-2">
        <Link
          to="/"
          className="flex shrink-0 items-center justify-center rounded-md transition-opacity hover:opacity-85 md:hidden"
          aria-label="Trang chủ FARO"
        >
          <FaroMark size={24} />
        </Link>

        <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
          {routeMeta.group && (
            <>
              <span className="hidden truncate text-ink-muted sm:inline">{routeMeta.group}</span>
              <span className="hidden text-ink-faint sm:inline">/</span>
            </>
          )}
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-ink">
            <ActiveIcon size={14} className="hidden shrink-0 text-ink-muted sm:inline" />
            <span className="truncate">{routeMeta.label}</span>
          </span>
        </div>
      </div>

      {/* Right controls */}
      <div className="flex shrink-0 items-center gap-1.5">
        {/* Command Palette trigger (compact pill on sm+, icon on xs) */}
        <button
          type="button"
          onClick={openCommandPalette}
          aria-label="Mở bảng lệnh (Ctrl+K)"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line bg-panel text-ink-muted transition-colors hover:border-line-strong hover:text-ink sm:w-auto sm:gap-2 sm:px-2.5 sm:text-xs"
        >
          <Search size={13} className="shrink-0" />
          <span className="hidden sm:inline">Tìm nhanh</span>
          <kbd className="hidden rounded border border-line bg-subtle px-1 py-0.5 font-mono text-[10px] leading-none text-ink-muted md:inline">
            Ctrl K
          </kbd>
        </button>

        {/* Sync / Network Telemetry */}
        {!isOnline ? (
          <span
            title="Đang chạy Offline — thay đổi lưu cục bộ và tự đồng bộ khi có mạng"
            className="inline-flex items-center gap-1.5 rounded-md border border-status-warn/30 bg-status-warn-soft px-2 py-1 text-[11px] font-medium text-status-warn"
          >
            <WifiOff size={12} />
            <span className="hidden sm:inline">Offline</span>
            {hasPendingWrites && <span className="hidden lg:inline">· Chờ đồng bộ</span>}
          </span>
        ) : syncStatus === 'syncing' ? (
          <span
            title="Đang đồng bộ dữ liệu lên cloud..."
            className="inline-flex items-center gap-1.5 rounded-md border border-accent/25 bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent-text"
          >
            <RefreshCw size={12} className="animate-spin" />
            <span className="hidden sm:inline">Đang đồng bộ</span>
          </span>
        ) : hasPendingWrites ? (
          <button
            type="button"
            onClick={() => void syncNow(true)}
            title="Bấm để đồng bộ các thay đổi đang chờ lên cloud"
            className="inline-flex items-center gap-1.5 rounded-md border border-status-warn/30 bg-status-warn-soft px-2 py-1 text-[11px] font-medium text-status-warn transition-opacity hover:opacity-90"
          >
            <RefreshCw size={12} />
            <span className="hidden sm:inline">Chờ đồng bộ</span>
          </button>
        ) : syncStatus === 'synced' ? (
          <span
            role="status"
            title="Dữ liệu đã đồng bộ lên cloud"
            aria-label="Dữ liệu đã đồng bộ lên cloud"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-status-ok" aria-hidden="true" />
          </span>
        ) : null}

        {/* Quick In-App Update pill */}
        {showQuickUpdatePill && (
          <button
            type="button"
            disabled={updateStatus === 'downloading'}
            onClick={() => void quickUpdate({ onOpenDownload: () => navigate('/download') })}
            title={
              updateStatus === 'downloading'
                ? `Đang tải bản cập nhật (${updatePercent}%)`
                : hasNewerApk
                  ? `Cập nhật nhanh lên ${release?.tagName}`
                  : webUpdateReady
                    ? 'Tải lại để nhận bản web mới nhất'
                    : `Kiểm tra & cập nhật nhanh (v${installedVersion})`
            }
            className={cn(
              'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition-colors disabled:opacity-75',
              hasNewerApk || webUpdateReady || updateStatus === 'downloading'
                ? 'border-accent/40 bg-accent-soft text-accent-text hover:bg-accent/20'
                : 'border-line bg-panel text-ink-body hover:border-line-strong hover:text-ink',
            )}
          >
            {updateStatus === 'downloading' || updateStatus === 'checking' ? (
              <RefreshCw size={12} className="animate-spin shrink-0" />
            ) : (
              <Download size={12} className="shrink-0" />
            )}
            <span className="tabular-nums">
              {updateStatus === 'downloading'
                ? `${updatePercent}%`
                : hasNewerApk
                  ? `Cập nhật ${release?.tagName}`
                  : webUpdateReady
                    ? 'Cập nhật web'
                    : 'Cập nhật'}
            </span>
          </button>
        )}

        {/* Android App Download shortcut */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              to="/download"
              aria-label="Tải ứng dụng Android (APK)"
              aria-current={location.pathname.startsWith('/download') ? 'page' : undefined}
              onMouseEnter={() => prefetchRoute('/download')}
              onFocus={() => prefetchRoute('/download')}
              className={cn(
                'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors',
                location.pathname.startsWith('/download')
                  ? 'bg-accent-soft text-accent-text'
                  : 'text-ink-muted hover:bg-subtle hover:text-ink',
              )}
            >
              <Smartphone size={15} />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="bottom">Tải ứng dụng Android (APK)</TooltipContent>
        </Tooltip>

        {/* Theme toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        {/* Account menu */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Tài khoản và tùy chọn"
              className="group inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-panel pl-1 pr-1.5 text-xs font-medium text-ink transition-colors hover:border-line-strong hover:bg-subtle"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-accent-soft text-[10px] font-semibold uppercase text-accent-text">
                {userInitials}
              </span>
              <span className="hidden max-w-[110px] truncate lg:inline">{displayName}</span>
              <ChevronDown
                size={12}
                className="shrink-0 text-ink-muted transition-transform duration-150 group-data-[state=open]:rotate-180"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[220px]">
            <DropdownMenuLabel className="py-1.5">
              <div className="truncate text-xs font-semibold text-ink">{displayName}</div>
              {user?.email && (
                <div className="truncate text-[11px] font-normal text-ink-muted">{user.email}</div>
              )}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={toggleTheme}>
              {theme === 'dark' ? (
                <Sun size={14} className="shrink-0 text-ink-muted" />
              ) : (
                <Moon size={14} className="shrink-0 text-ink-muted" />
              )}
              <span>{theme === 'dark' ? 'Chế độ Sáng' : 'Chế độ Tối'}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void quickUpdate({ onOpenDownload: () => navigate('/download') })}
            >
              <Download size={14} className="shrink-0 text-ink-muted" />
              <span>
                {hasNewerApk
                  ? `Cập nhật nhanh ${release?.tagName}`
                  : `Cập nhật nhanh (v${installedVersion})`}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/settings">
                <Settings size={14} className="shrink-0 text-ink-muted" />
                <span>Cài đặt hệ thống</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => void handleLogout()}
              className="text-status-err data-[highlighted]:bg-status-err-soft data-[highlighted]:text-status-err"
            >
              <LogOut size={14} className="shrink-0" />
              <span>Đăng xuất</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      </div>
    </header>
  )
}
