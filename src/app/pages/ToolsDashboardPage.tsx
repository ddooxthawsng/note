import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  EyeOff,
  LayoutGrid,
  Pin,
  RotateCcw,
  Rows3,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { useAuth } from '@/shared/hooks/useAuth'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { Button, EmptyState } from '@/shared/ui'
import { getPermittedToolIds, TOOLS_BY_ID, type ToolDefinition } from '@/app/navigation/toolsRegistry'
import { prefetchRoute } from '@/app/navigation/routePrefetch'
import { resolveVisibleWorkspace } from '@/app/navigation/workspaceNavModel'

export default function ToolsDashboardPage() {
  const { user } = useAuth()
  const config = useWorkspaceNavStore((s) => s.config)
  const toggleGroupCollapsed = useWorkspaceNavStore((s) => s.toggleGroupCollapsed)
  const setAllGroupsCollapsed = useWorkspaceNavStore((s) => s.setAllGroupsCollapsed)
  const setCompactCards = useWorkspaceNavStore((s) => s.setCompactCards)
  const openConfigModal = useWorkspaceNavStore((s) => s.openConfigModal)
  const resetConfig = useWorkspaceNavStore((s) => s.resetConfig)

  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().toLowerCase()
  const isSearching = normalizedQuery.length > 0

  const permittedToolIds = useMemo(() => getPermittedToolIds(user), [user])
  const resolved = useMemo(
    () => resolveVisibleWorkspace(config, permittedToolIds),
    [config, permittedToolIds],
  )
  const pinnedSet = useMemo(() => new Set(resolved.pinnedTools), [resolved.pinnedTools])

  const filteredGroups = useMemo(() => {
    if (!isSearching) return resolved.groups
    return resolved.groups
      .map(({ group, tools }) => ({
        group,
        tools: tools.filter((id) => {
          const tool = TOOLS_BY_ID[id]
          if (!tool) return false
          return (
            tool.title.toLowerCase().includes(normalizedQuery) ||
            tool.desktopLabel.toLowerCase().includes(normalizedQuery) ||
            tool.description.toLowerCase().includes(normalizedQuery) ||
            group.name.toLowerCase().includes(normalizedQuery)
          )
        }),
      }))
      .filter((entry) => entry.tools.length > 0)
  }, [resolved.groups, isSearching, normalizedQuery])

  const allCollapsed =
    resolved.groups.length > 0 && resolved.groups.every((entry) => Boolean(entry.group.collapsed))

  return (
    <div className="relative w-full flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
      <div className="faro-beacon-wash" aria-hidden="true" />
      <div className="relative z-10 mx-auto flex w-full max-w-[1440px] flex-col gap-6">
        {/* Clean Workbench Header */}
        <header className="flex flex-col gap-3 border-b border-line pb-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-baseline gap-2.5">
              <h1 className="font-display text-2xl font-semibold tracking-normal text-ink">Workspace</h1>
              <span className="font-mono text-xs tabular-nums text-ink-muted">
                {resolved.allVisibleTools.length}/{permittedToolIds.size}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-ink-muted">
              Truy cập nhanh công cụ theo nhóm hoặc nhấn{' '}
              <kbd className="rounded border border-line bg-subtle px-1 py-0.5 font-mono text-[10px] text-ink-body">
                Ctrl+K
              </kbd>{' '}
              để nhảy tới bất kỳ màn hình nào.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-none">
              <Search
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Lọc công cụ..."
                aria-label="Lọc công cụ trên Dashboard"
                className="h-8 w-full rounded-md border border-line bg-panel pl-8 pr-7 text-[13px] text-ink outline-none transition-colors placeholder:text-ink-faint hover:border-line-strong focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-muted hover:text-ink"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            {resolved.groups.length > 0 && !isSearching && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAllGroupsCollapsed(!allCollapsed)}
                title={allCollapsed ? 'Mở rộng tất cả nhóm' : 'Thu gọn tất cả nhóm'}
                aria-label={allCollapsed ? 'Mở rộng tất cả nhóm' : 'Thu gọn tất cả nhóm'}
              >
                {allCollapsed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
                <span className="hidden sm:inline">{allCollapsed ? 'Mở hết' : 'Thu gọn'}</span>
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCompactCards(!config.compactCards)}
              title={config.compactCards ? 'Chuyển sang thẻ chi tiết' : 'Chuyển sang thẻ gọn'}
              aria-label={config.compactCards ? 'Chuyển sang thẻ chi tiết' : 'Chuyển sang thẻ gọn'}
            >
              {config.compactCards ? <LayoutGrid size={14} /> : <Rows3 size={14} />}
              <span className="hidden sm:inline">{config.compactCards ? 'Gọn' : 'Chi tiết'}</span>
            </Button>

            <Button type="button" variant="primary" size="sm" onClick={openConfigModal}>
              <SlidersHorizontal size={14} />
              <span>Tùy chỉnh</span>
              {resolved.hiddenCount > 0 && (
                <span className="ml-0.5 rounded bg-white/20 px-1 text-[10px] font-semibold tabular-nums">
                  {resolved.hiddenCount}
                </span>
              )}
            </Button>
          </div>
        </header>

        {/* Pinned Quick-Launch Strip */}
        {!isSearching && resolved.pinnedTools.length > 0 && (
          <section aria-label="Công cụ đã ghim" className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
              <Pin size={12} className="text-brass" />
              <span>Đã ghim</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {resolved.pinnedTools.map((toolId) => {
                const tool = TOOLS_BY_ID[toolId]
                if (!tool) return null
                const Icon = tool.icon
                return (
                  <Link
                    key={`quick-${toolId}`}
                    to={tool.href}
                    onMouseEnter={() => prefetchRoute(tool.href)}
                    onFocus={() => prefetchRoute(tool.href)}
                    className="group inline-flex h-8 items-center gap-2 rounded-md border border-line bg-panel px-3 text-[13px] font-medium text-ink transition-colors duration-150 hover:border-line-strong hover:bg-subtle"
                  >
                    <Icon size={14} className="shrink-0 text-accent-text" />
                    <span>{tool.desktopLabel}</span>
                    <ArrowRight
                      size={12}
                      className="shrink-0 text-ink-faint transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink-muted"
                    />
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        {/* Empty / Filter States */}
        {resolved.groups.length === 0 ? (
          <EmptyState
            icon={<EyeOff size={20} />}
            title="Chưa có công cụ nào đang hiển thị"
            description={
              resolved.hiddenCount > 0
                ? `Bạn đang ẩn ${resolved.hiddenCount} công cụ. Mở tùy chỉnh để bật lại hoặc khôi phục bố cục mặc định.`
                : 'Tài khoản hiện chưa được cấp quyền truy cập công cụ nào.'
            }
            action={
              <Button type="button" variant="primary" onClick={openConfigModal}>
                <SlidersHorizontal size={14} />
                Mở tùy chỉnh hiển thị
              </Button>
            }
            secondaryAction={
              resolved.hiddenCount > 0 ? (
                <Button type="button" variant="outline" onClick={resetConfig}>
                  <RotateCcw size={14} />
                  Khôi phục mặc định
                </Button>
              ) : undefined
            }
          />
        ) : filteredGroups.length === 0 ? (
          <EmptyState
            icon={<Search size={20} />}
            title="Không tìm thấy công cụ phù hợp"
            description={`Không có công cụ nào khớp với "${query.trim()}".`}
            action={
              <Button type="button" variant="outline" onClick={() => setQuery('')}>
                <X size={14} />
                Xóa bộ lọc
              </Button>
            }
          />
        ) : (
          /* Grouped Tool Grid */
          <div className="space-y-6">
            {filteredGroups.map(({ group, tools }) => {
              const isCollapsed = !isSearching && Boolean(group.collapsed)
              return (
                <section key={group.id} className="space-y-2.5">
                  <div className="group/header flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!isSearching) toggleGroupCollapsed(group.id)
                      }}
                      className="flex min-w-0 items-center gap-1.5 rounded-md py-0.5 pr-2 text-left transition-colors hover:text-accent-text"
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted">
                        {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </span>
                      <h2 className="truncate text-[13px] font-semibold text-ink">
                        {group.name}
                      </h2>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-faint">
                        {tools.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={openConfigModal}
                      title="Tùy chỉnh nhóm"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-ink-muted transition-opacity hover:bg-subtle hover:text-ink focus:opacity-100 sm:opacity-0 sm:group-hover/header:opacity-100"
                    >
                      <SlidersHorizontal size={12} />
                      <span className="hidden sm:inline">Sắp xếp</span>
                    </button>
                  </div>

                  {!isCollapsed && (
                    <div
                      className={cn(
                        config.compactCards
                          ? 'grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4'
                          : 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3',
                      )}
                    >
                      {tools.map((toolId) => {
                        const tool = TOOLS_BY_ID[toolId]
                        if (!tool) return null
                        return config.compactCards ? (
                          <CompactToolCard
                            key={toolId}
                            tool={tool}
                            isPinned={pinnedSet.has(toolId)}
                          />
                        ) : (
                          <DetailedToolCard
                            key={toolId}
                            tool={tool}
                            isPinned={pinnedSet.has(toolId)}
                          />
                        )
                      })}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )}

        {/* Discreet hidden-tools footer */}
        {!isSearching && resolved.hiddenCount > 0 && resolved.groups.length > 0 && (
          <div className="flex justify-center border-t border-line pt-4">
            <button
              type="button"
              onClick={openConfigModal}
              className="inline-flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              <EyeOff size={13} />
              <span className="tabular-nums">
                Đang ẩn {resolved.hiddenCount} công cụ · Tùy chỉnh hiển thị
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function CompactToolCard({
  tool,
  isPinned,
}: {
  tool: ToolDefinition
  isPinned: boolean
}) {
  const Icon = tool.icon
  return (
    <Link
      to={tool.href}
      onMouseEnter={() => prefetchRoute(tool.href)}
      onFocus={() => prefetchRoute(tool.href)}
      className="group flex items-center gap-3 rounded-xl border border-line bg-panel p-3.5 transition-colors duration-150 hover:border-line-strong hover:bg-subtle/50"
    >
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle text-ink-muted transition-colors duration-150 group-hover:border-accent/25 group-hover:bg-accent-soft group-hover:text-accent-text">
        <Icon size={16} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate text-[13px] font-semibold text-ink">{tool.title}</h3>
          {isPinned && (
            <Pin size={11} className="shrink-0 text-brass" aria-label="Đã ghim" />
          )}
        </div>
        <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">{tool.description}</p>
      </div>
      <ArrowRight
        size={14}
        className="shrink-0 text-ink-faint transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent-text"
      />
    </Link>
  )
}

function DetailedToolCard({
  tool,
  isPinned,
}: {
  tool: ToolDefinition
  isPinned: boolean
}) {
  const Icon = tool.icon
  return (
    <Link
      to={tool.href}
      onMouseEnter={() => prefetchRoute(tool.href)}
      onFocus={() => prefetchRoute(tool.href)}
      className="group flex flex-col justify-between gap-4 rounded-xl border border-line bg-panel p-4 transition-colors duration-150 hover:border-line-strong hover:bg-subtle/50"
    >
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle text-ink-muted transition-colors duration-150 group-hover:border-accent/25 group-hover:bg-accent-soft group-hover:text-accent-text">
          <Icon size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold text-ink">{tool.title}</h3>
            {isPinned && (
              <Pin size={11} className="shrink-0 text-brass" aria-label="Đã ghim" />
            )}
          </div>
          <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-ink-muted">
            {tool.description}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-line pt-2.5 text-xs font-medium text-accent-text">
        <span>{tool.ctaLabel}</span>
        <ArrowRight
          size={14}
          className="transition-transform duration-150 group-hover:translate-x-0.5"
        />
      </div>
    </Link>
  )
}
