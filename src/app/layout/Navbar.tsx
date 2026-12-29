import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Moon,
  Pin,
  RefreshCw,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Users,
  WifiOff,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { SeasonIcon } from '@/shared/components/SeasonIcon'
import { SeasonalLogoAccent, SeasonalNavbarGarland } from '@/shared/components/SeasonalDecor'
import { triggerSeasonalBurst } from '@/shared/theme/seasonalBurst'
import { useShallow } from 'zustand/react/shallow'
import { useAuth } from '@/shared/hooks/useAuth'
import { useNetworkStore } from '@/shared/store/networkStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import {
  SEASONAL_THEMES,
  SEASONAL_THEME_ORDER,
  resolveSeasonForDate,
  type SeasonalIntensity,
} from '@/shared/theme/seasonalTheme'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { logOut } from '@/shared/services/authService'
import { getPermittedToolIds, TOOLS_BY_ID } from '@/app/navigation/toolsRegistry'
import {
  MAX_BAR_PINNED,
  resolveVisibleWorkspace,
  type ResolvedWorkspaceGroup,
} from '@/app/navigation/workspaceNavModel'

const MAX_BAR_GROUPS = 4

function isPathActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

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

export default function Navbar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const {
    theme,
    toggleTheme,
    seasonalConfig,
    seasonalMode,
    activeSeason,
    seasonalEffects,
    setSeasonalMode,
    setSeasonalEffects,
    setSeasonalIntensity,
    openSeasonalModal,
  } = useUiStore(
    useShallow((s) => ({
      theme: s.theme,
      toggleTheme: s.toggleTheme,
      seasonalConfig: s.seasonalConfig,
      seasonalMode: s.seasonalMode,
      activeSeason: s.activeSeason,
      seasonalEffects: s.seasonalEffects,
      setSeasonalMode: s.setSeasonalMode,
      setSeasonalEffects: s.setSeasonalEffects,
      setSeasonalIntensity: s.setSeasonalIntensity,
      openSeasonalModal: s.openSeasonalModal,
    })),
  )
  const activeSeasonMeta = SEASONAL_THEMES[activeSeason]
  const calendarSeasonMeta = SEASONAL_THEMES[resolveSeasonForDate(undefined, seasonalConfig.customEvents)]
  const isOnline = useNetworkStore((s) => s.isOnline)
  const syncStatus = useNetworkStore((s) => s.syncStatus)
  const hasPendingWrites = useNetworkStore((s) => s.hasPendingWrites)
  const syncNow = useNetworkStore((s) => s.syncNow)
  const config = useWorkspaceNavStore((s) => s.config)
  const openConfigModal = useWorkspaceNavStore((s) => s.openConfigModal)

  const [openMenu, setOpenMenu] = useState<string | null>(null)

  const permittedToolIds = useMemo(() => getPermittedToolIds(user), [user])
  const resolved = useMemo(
    () => resolveVisibleWorkspace(config, permittedToolIds),
    [config, permittedToolIds],
  )
  const pinnedSet = useMemo(() => new Set(resolved.pinnedTools), [resolved.pinnedTools])

  const barPinnedTools = useMemo(
    () => resolved.pinnedTools.slice(0, MAX_BAR_PINNED),
    [resolved.pinnedTools],
  )
  const showDashboardLink = config.showDashboardLink !== false
  const barGroups = useMemo(() => resolved.groups.slice(0, MAX_BAR_GROUPS), [resolved.groups])
  const overflowGroups = useMemo(() => resolved.groups.slice(MAX_BAR_GROUPS), [resolved.groups])

  const isAdminActive =
    isPathActive(location.pathname, '/users') ||
    isPathActive(location.pathname, '/admin/cloudflare')
  const isSettingsActive = isPathActive(location.pathname, '/settings')
  const displayName = user?.displayName?.trim() || user?.email?.split('@')[0] || 'Tài khoản'
  const userInitials = useMemo(
    () => getUserInitials(user?.displayName, user?.email),
    [user?.displayName, user?.email],
  )

  useEffect(() => {
    setOpenMenu(null)
  }, [location.pathname])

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
    <header className="relative z-30 flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-hairline/80 bg-canvas/85 px-2.5 pt-[env(safe-area-inset-top)] sm:px-3 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark/85">
      <SeasonalNavbarGarland />
      <Link
        to="/"
        className="relative z-10 flex shrink-0 items-center gap-2 rounded-lg px-1 py-0.5 font-serif text-lg font-normal text-ink transition hover:opacity-85 dark:text-gray-100"
      >
        <div className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <LayoutDashboard size={18} />
          <SeasonalLogoAccent />
        </div>
        <span className="font-serif text-lg font-semibold tracking-tight">Tool</span>
      </Link>

      {/* Desktop navigation — dropdowns are Radix-portaled to document.body at z-[70] */}
      <nav className="hidden md:flex min-w-0 flex-1 items-center gap-1">
        {showDashboardLink && (
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs xl:text-[13px] font-medium text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                isActive && 'bg-primary/15 text-primary dark:bg-primary/20',
              )
            }
          >
            <LayoutDashboard size={15} />
            <span>Dashboard</span>
          </NavLink>
        )}

        {/* Pinned tool shortcuts (visible on xl+) */}
        {barPinnedTools.length > 0 && (
          <div className="hidden xl:flex items-center gap-1">
            {barPinnedTools.map((toolId) => {
              const tool = TOOLS_BY_ID[toolId]
              if (!tool) return null
              const Icon = tool.icon
              return (
                <NavLink
                  key={toolId}
                  to={tool.href}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                      isActive && 'bg-primary/15 text-primary dark:bg-primary/20',
                    )
                  }
                >
                  <Icon size={14} />
                  <span>{tool.desktopLabel}</span>
                </NavLink>
              )
            })}
          </div>
        )}

        {barPinnedTools.length > 0 && resolved.groups.length > 0 && (
          <span
            className="mx-1 hidden h-4 w-px bg-hairline dark:bg-gray-800 xl:block"
            aria-hidden="true"
          />
        )}

        {/* Medium screens (md -> <lg): single grouped dropdown */}
        {resolved.groups.length > 0 && (
          <div className="flex lg:hidden">
            <DropdownMenu
              modal={false}
              open={openMenu === 'all-tools'}
              onOpenChange={(next) => setOpenMenu(next ? 'all-tools' : null)}
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'group inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                    (openMenu === 'all-tools' ||
                      resolved.allVisibleTools.some((id) =>
                        isPathActive(location.pathname, TOOLS_BY_ID[id].href),
                      )) &&
                      'bg-primary/15 text-primary dark:bg-primary/20',
                  )}
                >
                  <LayoutGrid size={14} />
                  <span>Công cụ</span>
                  <ChevronDown
                    size={13}
                    className="transition-transform group-data-[state=open]:rotate-180"
                  />
                </button>
              </DropdownMenuTrigger>
              <MultiGroupDropdownContent
                groups={resolved.groups}
                pinnedSet={pinnedSet}
                pathname={location.pathname}
                onSelect={() => setOpenMenu(null)}
                onCustomize={() => {
                  setOpenMenu(null)
                  openConfigModal()
                }}
              />
            </DropdownMenu>
          </div>
        )}

        {/* Large+ screens (lg+): up to 4 group dropdowns + overflow "Thêm" */}
        <div className="hidden lg:flex items-center gap-0.5 xl:gap-1">
          {barGroups.map(({ group, tools }) => {
            const menuKey = `group:${group.id}`
            const isOpen = openMenu === menuKey
            const hasActiveTool = tools.some((id) =>
              isPathActive(location.pathname, TOOLS_BY_ID[id].href),
            )
            return (
              <DropdownMenu
                key={group.id}
                modal={false}
                open={isOpen}
                onOpenChange={(next) => setOpenMenu(next ? menuKey : null)}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      'group inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs xl:text-[13px] font-medium text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                      (isOpen || hasActiveTool) && 'bg-primary/15 text-primary dark:bg-primary/20',
                    )}
                  >
                    <span className="max-w-[170px] truncate">{group.name}</span>
                    <ChevronDown
                      size={13}
                      className="shrink-0 transition-transform group-data-[state=open]:rotate-180"
                    />
                  </button>
                </DropdownMenuTrigger>
                <SingleGroupDropdownContent
                  group={group}
                  tools={tools}
                  pinnedSet={pinnedSet}
                  pathname={location.pathname}
                  onSelect={() => setOpenMenu(null)}
                  onCustomize={() => {
                    setOpenMenu(null)
                    openConfigModal()
                  }}
                />
              </DropdownMenu>
            )
          })}

          {overflowGroups.length > 0 && (
            <DropdownMenu
              modal={false}
              open={openMenu === 'more'}
              onOpenChange={(next) => setOpenMenu(next ? 'more' : null)}
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'group inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs xl:text-[13px] font-medium text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                    (openMenu === 'more' ||
                      overflowGroups.some((g) =>
                        g.tools.some((id) => isPathActive(location.pathname, TOOLS_BY_ID[id].href)),
                      )) &&
                      'bg-primary/15 text-primary dark:bg-primary/20',
                  )}
                >
                  <span>Thêm</span>
                  <ChevronDown
                    size={13}
                    className="transition-transform group-data-[state=open]:rotate-180"
                  />
                </button>
              </DropdownMenuTrigger>
              <MultiGroupDropdownContent
                groups={overflowGroups}
                pinnedSet={pinnedSet}
                pathname={location.pathname}
                onSelect={() => setOpenMenu(null)}
                onCustomize={() => {
                  setOpenMenu(null)
                  openConfigModal()
                }}
              />
            </DropdownMenu>
          )}
        </div>
      </nav>

      {/* Right controls */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        {!isOnline ? (
          <span
            title="Đang chạy Offline — thay đổi được lưu tại trình duyệt và tự đồng bộ khi có mạng"
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-600 dark:text-amber-400"
          >
            <WifiOff size={13} />
            <span className="hidden sm:inline">Offline</span>
            {hasPendingWrites && <span className="hidden md:inline">· Chưa đồng bộ</span>}
          </span>
        ) : syncStatus === 'syncing' ? (
          <span
            title="Đang đồng bộ dữ liệu lên cloud..."
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/15 px-2.5 py-1 text-xs font-medium text-primary"
          >
            <RefreshCw size={13} className="animate-spin" />
            <span className="hidden sm:inline">Đang đồng bộ...</span>
          </span>
        ) : hasPendingWrites ? (
          <button
            type="button"
            onClick={() => void syncNow(true)}
            title="Bấm để đồng bộ các thay đổi đang chờ lên cloud"
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-600 transition hover:bg-amber-500/20 dark:text-amber-400"
          >
            <RefreshCw size={13} />
            <span className="hidden sm:inline">Chờ đồng bộ</span>
          </button>
        ) : syncStatus === 'synced' ? (
          <span
            role="status"
            title="Dữ liệu đã đồng bộ lên cloud"
            aria-label="Dữ liệu đã đồng bộ lên cloud"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          </span>
        ) : null}

        {/* Admin dropdown */}
        {user?.role === 'admin' && (
          <DropdownMenu
            modal={false}
            open={openMenu === 'admin'}
            onOpenChange={(next) => setOpenMenu(next ? 'admin' : null)}
          >
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title="Quản trị Admin"
                className={cn(
                  'group inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs xl:text-[13px] font-medium text-primary transition hover:bg-canvas-card dark:hover:bg-dark-elevated',
                  (openMenu === 'admin' || isAdminActive) && 'bg-primary/15 dark:bg-primary/20',
                )}
              >
                <Shield size={15} />
                <span className="hidden sm:inline">Admin</span>
                <ChevronDown
                  size={12}
                  className="hidden sm:inline transition-transform group-data-[state=open]:rotate-180"
                />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[210px]">
              <DropdownMenuLabel>Quản trị hệ thống</DropdownMenuLabel>
              <DropdownMenuItem asChild>
                <Link
                  to="/users"
                  onClick={() => setOpenMenu(null)}
                  className={cn(
                    isPathActive(location.pathname, '/users') &&
                      'bg-primary/15 text-primary data-[highlighted]:bg-primary/20 data-[highlighted]:text-primary',
                  )}
                >
                  <Users size={15} className="shrink-0 text-primary" />
                  <span>Quản lý Users</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link
                  to="/admin/cloudflare"
                  onClick={() => setOpenMenu(null)}
                  className={cn(
                    isPathActive(location.pathname, '/admin/cloudflare') &&
                      'bg-primary/15 text-primary data-[highlighted]:bg-primary/20 data-[highlighted]:text-primary',
                  )}
                >
                  <BarChart3 size={15} className="shrink-0 text-primary" />
                  <span>Cloudflare Monitor</span>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <DropdownMenu
          modal={false}
          open={openMenu === 'season'}
          onOpenChange={(next) => setOpenMenu(next ? 'season' : null)}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title={`Chủ đề theo mùa: ${activeSeasonMeta.label}${seasonalMode === 'auto' ? ' (Tự động theo lịch)' : ''}`}
              aria-label="Chủ đề theo mùa"
              className={cn(
                'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg p-0 transition hover:bg-canvas-card dark:hover:bg-dark-elevated',
                activeSeason !== 'default'
                  ? 'bg-primary/10 text-primary'
                  : 'text-ink-body dark:text-gray-300',
              )}
            >
              <SeasonIcon season={activeSeason} size={16} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[250px]">
            <DropdownMenuLabel className="flex items-center justify-between">
              <span>Chủ đề theo mùa</span>
              <span className="font-normal normal-case tracking-normal text-primary">
                {activeSeasonMeta.shortLabel}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={() => {
                setSeasonalMode('auto')
                setOpenMenu(null)
              }}
              className={cn(
                'justify-between py-2',
                seasonalMode === 'auto' && 'bg-primary/15 text-primary',
              )}
            >
              <span className="flex items-center gap-2">
                <CalendarDays size={14} className="shrink-0 text-primary" />
                <span className="flex flex-col leading-tight">
                  <span>Tự động theo lịch</span>
                  <span className="text-[10px] font-normal text-ink-muted">
                    Hôm nay: {calendarSeasonMeta.label}
                  </span>
                </span>
              </span>
              {seasonalMode === 'auto' && <Check size={14} className="shrink-0" />}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setSeasonalMode('default')
                setOpenMenu(null)
              }}
              className={cn(
                'justify-between',
                seasonalMode === 'default' && 'bg-primary/15 text-primary',
              )}
            >
              <span className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: SEASONAL_THEMES.default.swatchHex }}
                />
                <span>Mặc định (Tắt mùa)</span>
              </span>
              {seasonalMode === 'default' && <Check size={14} className="shrink-0" />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Chọn thủ công</DropdownMenuLabel>
            {SEASONAL_THEME_ORDER.map((id) => {
              const meta = SEASONAL_THEMES[id]
              const isSelected = seasonalMode === id
              return (
                <DropdownMenuItem
                  key={id}
                  onSelect={() => {
                    setSeasonalMode(id)
                    setOpenMenu(null)
                  }}
                  className={cn(
                    'justify-between py-1.5',
                    isSelected && 'bg-primary/15 text-primary',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10"
                      style={{ backgroundColor: meta.swatchHex }}
                    />
                    <span className="truncate">{meta.label}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-[10px] font-normal text-ink-muted">
                      {meta.shortLabel === 'Tết' || meta.shortLabel === 'Trung Thu'
                        ? 'Âm lịch'
                        : meta.scheduleLabel}
                    </span>
                    {isSelected && <Check size={13} className="text-primary" />}
                  </span>
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuSeparator />
            <div className="px-2 py-1.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Cường độ hiệu ứng
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    ['off', 'Tắt'],
                    ['subtle', 'Nhẹ'],
                    ['balanced', 'Vừa'],
                    ['festive', 'Lễ hội'],
                  ] as Array<[SeasonalIntensity, string]>
                ).map(([lvl, label]) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setSeasonalIntensity(lvl)}
                    className={cn(
                      'rounded-md border px-1.5 py-1 text-[11px] font-medium transition',
                      seasonalConfig.intensity === lvl
                        ? 'border-primary bg-primary text-white'
                        : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <DropdownMenuCheckboxItem
              checked={seasonalEffects}
              onCheckedChange={(checked) => setSeasonalEffects(checked === true)}
              onSelect={(e) => e.preventDefault()}
            >
              Hiệu ứng rơi theo mùa
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                triggerSeasonalBurst()
                setOpenMenu(null)
              }}
              className="py-1.5 text-xs"
            >
              <Sparkles size={14} className="text-primary" />
              <span>Thử hiệu ứng bung hạt</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setOpenMenu(null)
                openSeasonalModal()
              }}
              className="py-1.5 text-xs font-semibold text-primary"
            >
              <SlidersHorizontal size={14} className="text-primary" />
              <span>Mở Studio Chủ Đề...</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Unified Account & Preferences dropdown */}
        <DropdownMenu
          modal={false}
          open={openMenu === 'account'}
          onOpenChange={(next) => setOpenMenu(next ? 'account' : null)}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Tài khoản và tùy chọn"
              title={displayName}
              className={cn(
                'group inline-flex shrink-0 items-center gap-1.5 rounded-full border border-hairline/80 bg-canvas-card/70 py-1 pl-1 pr-2 text-xs font-medium text-ink transition hover:bg-canvas-card dark:border-gray-800 dark:bg-dark-elevated/70 dark:text-gray-200 dark:hover:bg-dark-elevated',
                (openMenu === 'account' || isSettingsActive) &&
                  'border-primary/40 bg-primary/10 text-primary dark:border-primary/40 dark:bg-primary/15',
              )}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold uppercase text-primary">
                {userInitials}
              </span>
              <span className="hidden max-w-[120px] truncate lg:inline">{displayName}</span>
              <ChevronDown
                size={13}
                className="shrink-0 text-ink-muted transition-transform group-data-[state=open]:rotate-180"
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[230px]">
            <DropdownMenuLabel className="py-1.5 normal-case tracking-normal">
              <div className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                {displayName}
              </div>
              {user?.email && (
                <div className="truncate text-[11px] font-normal text-ink-muted">
                  {user.email}
                </div>
              )}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                toggleTheme()
                setOpenMenu(null)
              }}
            >
              {theme === 'dark' ? (
                <Sun size={15} className="shrink-0 text-ink-muted" />
              ) : (
                <Moon size={15} className="shrink-0 text-ink-muted" />
              )}
              <span>{theme === 'dark' ? 'Chế độ Sáng' : 'Chế độ Tối'}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setOpenMenu(null)
                openConfigModal()
              }}
            >
              <SlidersHorizontal size={15} className="shrink-0 text-ink-muted" />
              <span>Tùy chỉnh thanh công cụ &amp; nhóm</span>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link
                to="/settings"
                onClick={() => setOpenMenu(null)}
                className={cn(
                  isSettingsActive &&
                    'bg-primary/15 text-primary data-[highlighted]:bg-primary/20 data-[highlighted]:text-primary',
                )}
              >
                <Settings
                  size={15}
                  className={cn('shrink-0', isSettingsActive ? 'text-primary' : 'text-ink-muted')}
                />
                <span>Cài đặt hệ thống</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                setOpenMenu(null)
                void handleLogout()
              }}
              className="text-red-600 hover:bg-red-500/10 hover:text-red-600 data-[highlighted]:bg-red-500/10 data-[highlighted]:text-red-600 dark:text-red-400 dark:hover:bg-red-500/15 dark:hover:text-red-400 dark:data-[highlighted]:bg-red-500/15 dark:data-[highlighted]:text-red-400"
            >
              <LogOut size={15} className="shrink-0" />
              <span>Đăng xuất</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}

function SingleGroupDropdownContent({
  group,
  tools,
  pinnedSet,
  pathname,
  onSelect,
  onCustomize,
}: {
  group: ResolvedWorkspaceGroup['group']
  tools: ResolvedWorkspaceGroup['tools']
  pinnedSet: ReadonlySet<string>
  pathname: string
  onSelect: () => void
  onCustomize: () => void
}) {
  return (
    <DropdownMenuContent align="start" className="min-w-[240px]">
      <DropdownMenuLabel className="flex items-center justify-between">
        <span>{group.name}</span>
        <span className="font-normal">{tools.length}</span>
      </DropdownMenuLabel>
      <div className="space-y-0.5">
        {tools.map((toolId) => {
          const tool = TOOLS_BY_ID[toolId]
          if (!tool) return null
          const Icon = tool.icon
          const active = isPathActive(pathname, tool.href)
          return (
            <DropdownMenuItem key={toolId} asChild>
              <Link
                to={tool.href}
                onClick={onSelect}
                className={cn(
                  'justify-between',
                  active &&
                    'bg-primary/15 text-primary data-[highlighted]:bg-primary/20 data-[highlighted]:text-primary',
                )}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    size={15}
                    className={cn('shrink-0', active ? 'text-primary' : 'text-ink-muted')}
                  />
                  <span className="truncate">{tool.title}</span>
                </span>
                {pinnedSet.has(toolId) && (
                  <Pin size={11} className="shrink-0 text-primary/75" aria-label="Đã ghim" />
                )}
              </Link>
            </DropdownMenuItem>
          )
        })}
      </div>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={onCustomize}
        className="py-1.5 text-[11px] text-ink-muted"
      >
        <SlidersHorizontal size={12} />
        <span>Tùy chỉnh nhóm &amp; ẩn/hiện</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}

function MultiGroupDropdownContent({
  groups,
  pinnedSet,
  pathname,
  onSelect,
  onCustomize,
}: {
  groups: ResolvedWorkspaceGroup[]
  pinnedSet: ReadonlySet<string>
  pathname: string
  onSelect: () => void
  onCustomize: () => void
}) {
  return (
    <DropdownMenuContent align="start" className="max-h-[70dvh] min-w-[260px]">
      {groups.map(({ group, tools }, idx) => (
        <div key={group.id}>
          {idx > 0 && <DropdownMenuSeparator />}
          <DropdownMenuLabel className="flex items-center justify-between">
            <span>{group.name}</span>
            <span className="font-normal">{tools.length}</span>
          </DropdownMenuLabel>
          <div className="space-y-0.5">
            {tools.map((toolId) => {
              const tool = TOOLS_BY_ID[toolId]
              if (!tool) return null
              const Icon = tool.icon
              const active = isPathActive(pathname, tool.href)
              return (
                <DropdownMenuItem key={toolId} asChild>
                  <Link
                    to={tool.href}
                    onClick={onSelect}
                    className={cn(
                      'justify-between',
                      active &&
                        'bg-primary/15 text-primary data-[highlighted]:bg-primary/20 data-[highlighted]:text-primary',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        size={15}
                        className={cn('shrink-0', active ? 'text-primary' : 'text-ink-muted')}
                      />
                      <span className="truncate">{tool.title}</span>
                    </span>
                    {pinnedSet.has(toolId) && (
                      <Pin size={11} className="shrink-0 text-primary/75" aria-label="Đã ghim" />
                    )}
                  </Link>
                </DropdownMenuItem>
              )
            })}
          </div>
        </div>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onSelect={onCustomize}
        className="py-1.5 text-[11px] text-ink-muted"
      >
        <SlidersHorizontal size={12} />
        <span>Tùy chỉnh nhóm &amp; ẩn/hiện</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  )
}

export function MobileBottomNav() {
  const location = useLocation()
  const { user } = useAuth()
  const config = useWorkspaceNavStore((s) => s.config)
  const openConfigModal = useWorkspaceNavStore((s) => s.openConfigModal)
  const [sheetOpen, setSheetOpen] = useState(false)

  const permittedToolIds = useMemo(() => getPermittedToolIds(user), [user])
  const resolved = useMemo(
    () => resolveVisibleWorkspace(config, permittedToolIds),
    [config, permittedToolIds],
  )

  const quickTools = useMemo(() => {
    const picked = [...resolved.pinnedTools]
    for (const id of resolved.allVisibleTools) {
      if (picked.length >= 3) break
      if (!picked.includes(id)) picked.push(id)
    }
    return picked.slice(0, 3)
  }, [resolved.pinnedTools, resolved.allVisibleTools])

  useEffect(() => {
    setSheetOpen(false)
  }, [location.pathname])

  return (
    <>
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[78dvh] overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 md:hidden"
        >
          <div className="mb-3 flex items-center justify-between pr-8">
            <div>
              <SheetTitle className="font-serif text-xl font-normal">Tất cả công cụ</SheetTitle>
              <SheetDescription className="text-[11px]">
                {resolved.allVisibleTools.length} đang hiện
                {resolved.hiddenCount > 0 ? ` · ${resolved.hiddenCount} đang ẩn` : ''}
              </SheetDescription>
            </div>
            <button
              type="button"
              onClick={() => {
                setSheetOpen(false)
                openConfigModal()
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-primary/15 px-2.5 py-1.5 text-xs font-medium text-primary"
            >
              <SlidersHorizontal size={13} />
              Tùy chỉnh
            </button>
          </div>

          {resolved.groups.length === 0 ? (
            <div className="rounded-xl border border-hairline bg-canvas-card/50 p-4 text-center text-xs text-ink-muted dark:border-gray-800 dark:bg-dark/40">
              Tất cả công cụ đang bị ẩn. Nhấn <strong>Tùy chỉnh</strong> để bật lại.
            </div>
          ) : (
            <div className="space-y-4">
              {resolved.groups.map(({ group, tools }) => (
                <div key={group.id}>
                  <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    <span>{group.name}</span>
                    <span className="rounded-full bg-canvas-card px-1.5 py-0.5 text-[10px] dark:bg-dark">
                      {tools.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {tools.map((toolId) => {
                      const tool = TOOLS_BY_ID[toolId]
                      if (!tool) return null
                      const Icon = tool.icon
                      const active = isPathActive(location.pathname, tool.href)
                      return (
                        <Link
                          key={toolId}
                          to={tool.href}
                          onClick={() => setSheetOpen(false)}
                          className={cn(
                            'flex items-center gap-2.5 rounded-xl border p-2.5 text-xs font-medium transition',
                            active
                              ? 'border-primary/40 bg-primary/10 text-primary'
                              : 'border-hairline bg-canvas-card/60 text-ink-body dark:border-gray-800 dark:bg-dark/60 dark:text-gray-200',
                          )}
                        >
                          <Icon size={16} className="shrink-0 text-primary" />
                          <span className="truncate">{tool.desktopLabel}</span>
                        </Link>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <nav className="md:hidden shrink-0 border-t border-hairline/80 bg-canvas/90 backdrop-blur-xl pb-[env(safe-area-inset-bottom)] dark:border-gray-800/80 dark:bg-dark/90">
        <div className="grid grid-cols-6 gap-0.5 px-1 py-1">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[10px] font-medium transition',
                isActive
                  ? 'text-primary bg-primary/10 font-semibold'
                  : 'text-ink-muted hover:text-ink dark:text-gray-400',
              )
            }
          >
            <LayoutDashboard size={18} />
            <span className="max-w-full truncate">Home</span>
          </NavLink>

          {quickTools.map((toolId) => {
            const tool = TOOLS_BY_ID[toolId]
            if (!tool) return null
            const Icon = tool.icon
            return (
              <NavLink
                key={toolId}
                to={tool.href}
                className={({ isActive }) =>
                  cn(
                    'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[10px] font-medium transition',
                    isActive
                      ? 'text-primary bg-primary/10 font-semibold'
                      : 'text-ink-muted hover:text-ink dark:text-gray-400',
                  )
                }
              >
                <Icon size={18} />
                <span className="max-w-full truncate">{tool.mobileLabel}</span>
              </NavLink>
            )
          })}

          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={cn(
              'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[10px] font-medium transition',
              sheetOpen
                ? 'text-primary bg-primary/10 font-semibold'
                : 'text-ink-muted hover:text-ink dark:text-gray-400',
            )}
          >
            <LayoutGrid size={18} />
            <span className="max-w-full truncate">Công cụ</span>
          </button>

          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn(
                'flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[10px] font-medium transition',
                isActive
                  ? 'text-primary bg-primary/10 font-semibold'
                  : 'text-ink-muted hover:text-ink dark:text-gray-400',
              )
            }
          >
            <Settings size={18} />
            <span className="max-w-full truncate">Cài đặt</span>
          </NavLink>
        </div>
      </nav>
    </>
  )
}
