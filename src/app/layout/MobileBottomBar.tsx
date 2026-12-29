import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { LayoutDashboard, LayoutGrid, Settings, SlidersHorizontal } from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { Button, Sheet, SheetContent, SheetDescription, SheetTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { getPermittedToolIds, TOOLS_BY_ID } from '@/app/navigation/toolsRegistry'
import { resolveVisibleWorkspace } from '@/app/navigation/workspaceNavModel'

function isPathActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

export default function MobileBottomBar() {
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
          <div className="mb-3 flex items-center justify-between pr-9">
            <div>
              <SheetTitle className="text-base font-semibold">Tất cả công cụ</SheetTitle>
              <SheetDescription className="text-[11px] tabular-nums">
                {resolved.allVisibleTools.length} đang hiện
                {resolved.hiddenCount > 0 ? ` · ${resolved.hiddenCount} đang ẩn` : ''}
              </SheetDescription>
            </div>
            <Button
              type="button"
              variant="subtle"
              size="sm"
              onClick={() => {
                setSheetOpen(false)
                openConfigModal()
              }}
            >
              <SlidersHorizontal size={13} />
              Tùy chỉnh
            </Button>
          </div>

          {resolved.groups.length === 0 ? (
            <div className="rounded-lg border border-line bg-subtle p-4 text-center text-xs text-ink-muted">
              Tất cả công cụ đang bị ẩn. Nhấn <strong>Tùy chỉnh</strong> để bật lại.
            </div>
          ) : (
            <div className="space-y-4">
              {resolved.groups.map(({ group, tools }) => (
                <div key={group.id}>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-ink-muted">
                    <span>{group.name}</span>
                    <span className="tabular-nums">{tools.length}</span>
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
                            'flex items-center gap-2.5 rounded-lg border p-2.5 text-xs font-medium transition-colors',
                            active
                              ? 'border-accent/30 bg-accent-soft text-accent-text'
                              : 'border-line bg-panel text-ink-body hover:bg-subtle',
                          )}
                        >
                          <Icon
                            size={15}
                            className={cn('shrink-0', active ? 'text-accent-text' : 'text-ink-muted')}
                          />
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

      <nav className="shrink-0 border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="grid grid-cols-6 gap-0.5 px-1">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              cn(
                'relative flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[10px] font-medium transition-colors',
                isActive ? 'text-accent-text' : 'text-ink-muted hover:text-ink',
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive && <span className="absolute inset-x-3 top-0 h-[2px] rounded-b-full bg-accent" />}
                <LayoutDashboard size={17} />
                <span className="max-w-full truncate">Home</span>
              </>
            )}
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
                    'relative flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[10px] font-medium transition-colors',
                    isActive ? 'text-accent-text' : 'text-ink-muted hover:text-ink',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span className="absolute inset-x-3 top-0 h-[2px] rounded-b-full bg-accent" />
                    )}
                    <Icon size={17} />
                    <span className="max-w-full truncate">{tool.mobileLabel}</span>
                  </>
                )}
              </NavLink>
            )
          })}

          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={cn(
              'relative flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[10px] font-medium transition-colors',
              sheetOpen ? 'text-accent-text' : 'text-ink-muted hover:text-ink',
            )}
          >
            <LayoutGrid size={17} />
            <span className="max-w-full truncate">Công cụ</span>
          </button>

          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn(
                'relative flex min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 py-2 text-[10px] font-medium transition-colors',
                isActive ? 'text-accent-text' : 'text-ink-muted hover:text-ink',
              )
            }
          >
            {({ isActive }) => (
              <>
                {isActive && <span className="absolute inset-x-3 top-0 h-[2px] rounded-b-full bg-accent" />}
                <Settings size={17} />
                <span className="max-w-full truncate">Cài đặt</span>
              </>
            )}
          </NavLink>
        </div>
      </nav>
    </>
  )
}
