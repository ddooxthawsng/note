import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BarChart3,
  CornerDownLeft,
  LayoutDashboard,
  Moon,
  PanelLeft,
  Search,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { isStaffAdmin, isSuperAdmin } from '@/shared/utils/permissions'
import { getPermittedToolIds, TOOLS_BY_ID } from '@/app/navigation/toolsRegistry'

interface CommandItem {
  id: string
  group: string
  label: string
  subtitle?: string
  keywords?: string
  icon: LucideIcon
  shortcut?: string
  run: () => void
}

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
}

export default function CommandPalette() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const {
    commandPaletteOpen,
    setCommandPaletteOpen,
    theme,
    toggleTheme,
    sidebarCollapsed,
    toggleSidebarCollapsed,
  } = useUiStore(
    useShallow((s) => ({
      commandPaletteOpen: s.commandPaletteOpen,
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      theme: s.theme,
      toggleTheme: s.toggleTheme,
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebarCollapsed: s.toggleSidebarCollapsed,
    })),
  )
  const config = useWorkspaceNavStore((s) => s.config)
  const openConfigModal = useWorkspaceNavStore((s) => s.openConfigModal)

  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const permittedToolIds = useMemo(() => getPermittedToolIds(user), [user])

  useEffect(() => {
    if (commandPaletteOpen) {
      setQuery('')
      setActiveIndex(0)
      const raf = window.requestAnimationFrame(() => inputRef.current?.focus())
      return () => window.cancelAnimationFrame(raf)
    }
  }, [commandPaletteOpen])

  const allItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: 'nav:dashboard',
        group: 'Điều hướng',
        label: 'Dashboard',
        subtitle: 'Tổng quan toàn bộ công cụ workspace',
        keywords: 'home trang chu workspace',
        icon: LayoutDashboard,
        run: () => navigate('/'),
      },
    ]

    for (const toolId of permittedToolIds) {
      const tool = TOOLS_BY_ID[toolId]
      if (!tool) continue
      const grp = config.groups.find((g) => g.toolIds.includes(toolId))
      items.push({
        id: `tool:${tool.id}`,
        group: 'Công cụ',
        label: tool.title,
        subtitle: grp ? `${grp.name} · ${tool.description}` : tool.description,
        keywords: `${tool.desktopLabel} ${tool.mobileLabel} ${tool.href} ${grp?.name ?? ''}`,
        icon: tool.icon,
        run: () => navigate(tool.href),
      })
    }

    items.push(
      {
        id: 'nav:download',
        group: 'Hệ thống',
        label: 'Tải ứng dụng Android (APK)',
        subtitle: 'Tải file cài đặt Android APK phiên bản mới nhất',
        keywords: 'android apk download mobile app tai ung dung',
        icon: Smartphone,
        run: () => navigate('/download'),
      },
      {
        id: 'nav:settings',
        group: 'Hệ thống',
        label: 'Cài đặt hệ thống',
        subtitle: isSuperAdmin(user)
          ? 'Hồ sơ, mật khẩu, AI, Storage, Agent, Quản lý Users & Cloudflare Monitor'
          : isStaffAdmin(user)
            ? 'Hồ sơ, mật khẩu, AI, Storage, Agent & Quản lý Users'
            : 'Hồ sơ, mật khẩu, AI, Storage & Agent',
        keywords: 'settings preferences profile password',
        icon: Settings,
        run: () => navigate('/settings'),
      },
    )

    if (isStaffAdmin(user)) {
      items.push({
        id: 'admin:users',
        group: 'Quản trị',
        label: 'Quản lý Users',
        subtitle: 'Duyệt tài khoản, phân quyền tính năng, reset mật khẩu',
        keywords: 'admin user rbac permission',
        icon: Users,
        run: () => navigate('/settings?tab=users'),
      })
    }

    if (isSuperAdmin(user)) {
      items.push({
        id: 'admin:cloudflare',
        group: 'Quản trị',
        label: 'Cloudflare Monitor',
        subtitle: 'Theo dõi Workers, D1, R2 và lưu lượng',
        keywords: 'admin monitor stats d1 r2',
        icon: BarChart3,
        run: () => navigate('/settings?tab=cloudflare'),
      })
    }

    items.push(
      {
        id: 'action:theme',
        group: 'Thao tác nhanh',
        label: theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối',
        keywords: 'theme dark light sang toi',
        icon: theme === 'dark' ? Sun : Moon,
        run: () => toggleTheme(),
      },
      {
        id: 'action:sidebar',
        group: 'Thao tác nhanh',
        label: sidebarCollapsed ? 'Mở rộng thanh menu trái' : 'Thu gọn thanh menu trái',
        keywords: 'sidebar rail menu collapse expand',
        icon: PanelLeft,
        shortcut: '[',
        run: () => toggleSidebarCollapsed(),
      },
      {
        id: 'action:customize-nav',
        group: 'Thao tác nhanh',
        label: 'Tùy chỉnh nhóm & ghim công cụ',
        keywords: 'customize pin group nav menu',
        icon: SlidersHorizontal,
        run: () => openConfigModal(),
      },
    )

    return items
  }, [
    config.groups,
    navigate,
    openConfigModal,
    permittedToolIds,
    sidebarCollapsed,
    theme,
    toggleSidebarCollapsed,
    toggleTheme,
    user?.role,
  ])

  const filtered = useMemo(() => {
    const trimmed = query.trim()
    if (!trimmed) return allItems
    const tokens = normalizeText(trimmed).split(/\s+/).filter(Boolean)
    return allItems.filter((item) => {
      const hay = normalizeText([item.label, item.subtitle, item.group, item.keywords].filter(Boolean).join(' '))
      return tokens.every((tok) => hay.includes(tok))
    })
  }, [allItems, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  function runItem(item: CommandItem | undefined) {
    if (!item) return
    setCommandPaletteOpen(false)
    item.run()
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      if (filtered.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => {
        const next = (prev + 1) % filtered.length
        itemRefs.current[next]?.scrollIntoView({ block: 'nearest' })
        return next
      })
      return
    }
    if (e.key === 'ArrowUp') {
      if (filtered.length === 0) return
      e.preventDefault()
      setActiveIndex((prev) => {
        const next = (prev - 1 + filtered.length) % filtered.length
        itemRefs.current[next]?.scrollIntoView({ block: 'nearest' })
        return next
      })
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      runItem(filtered[activeIndex])
    }
  }

  return (
    <Dialog open={commandPaletteOpen} onOpenChange={setCommandPaletteOpen}>
      <DialogContent
        size="xl"
        hideCloseButton
        className="top-[18%] translate-y-0 p-0 sm:top-[20%]"
      >
        <DialogTitle className="sr-only">Bảng lệnh tìm kiếm nhanh</DialogTitle>
        <DialogDescription className="sr-only">
          Tìm và mở công cụ hoặc thực hiện thao tác nhanh bằng bàn phím.
        </DialogDescription>

        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search size={16} className="shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Tìm công cụ, trang hoặc thao tác nhanh..."
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
          />
          <kbd className="hidden shrink-0 rounded border border-line bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-ink-muted sm:inline">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="max-h-[55dvh] overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-ink-muted">
              Không tìm thấy kết quả cho &ldquo;{query.trim()}&rdquo;.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null
              const showGroup = item.group !== prevGroup
              const active = idx === activeIndex
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-ink-faint first:pt-1">
                      {item.group}
                    </div>
                  )}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el
                    }}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => runItem(item)}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors duration-100',
                      active ? 'bg-accent-soft text-accent-text' : 'text-ink-body hover:bg-subtle',
                    )}
                  >
                    <Icon
                      size={16}
                      className={cn('shrink-0', active ? 'text-accent-text' : 'text-ink-muted')}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{item.label}</div>
                      {item.subtitle && (
                        <div
                          className={cn(
                            'truncate text-[11px]',
                            active ? 'text-accent-text/75' : 'text-ink-muted',
                          )}
                        >
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                    {item.shortcut ? (
                      <kbd className="shrink-0 rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                        {item.shortcut}
                      </kbd>
                    ) : active ? (
                      <CornerDownLeft size={13} className="shrink-0 opacity-75" />
                    ) : null}
                  </button>
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
