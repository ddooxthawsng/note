import { useMemo, useState, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Cpu,
  Database,
  EyeOff,
  LayoutGrid,
  Pin,
  RotateCcw,
  Rows3,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import SeasonalDashboardBanner from '@/shared/components/SeasonalDashboardBanner'
import { useAuth } from '@/shared/hooks/useAuth'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { getPermittedToolIds, TOOLS_BY_ID, type ToolDefinition } from '@/app/navigation/toolsRegistry'
import { resolveVisibleWorkspace } from '@/app/navigation/workspaceNavModel'

const STAGGER_CLASSES = [
  'animate-stagger-1',
  'animate-stagger-2',
  'animate-stagger-3',
  'animate-stagger-4',
  'animate-stagger-5',
  'animate-stagger-6',
]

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

  let cardIndex = 0

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 sm:p-6 animate-fade-in-up">
      <div className="flex w-full flex-col gap-5">
        <SeasonalDashboardBanner />
        {/* Compact Header + Toolbar */}
        <div className="glass-card-pro rounded-2xl border border-hairline/80 bg-canvas-card/75 p-4 sm:p-5 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/75">
          <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="animate-badge-pulse inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-primary">
                  <Sparkles size={11} className="animate-shimmer-glow" />
                  3D Workspace
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-teal/30 bg-accent-teal/10 px-2.5 py-0.5 text-[11px] font-medium text-accent-teal">
                  <Database size={11} />
                  Cloudflare D1 + Durable Objects
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/70 px-2.5 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300">
                  <Cpu size={11} />
                  Rust/WASM
                </span>
              </div>
              <h1 className="mt-2 text-2xl sm:text-3xl font-serif font-normal text-ink dark:text-gray-100">
                Dashboard
              </h1>
              <p className="mt-0.5 text-xs sm:text-sm text-ink-muted">
                Các công cụ được gom nhóm linh hoạt — thu gọn, ghim lên thanh menu hoặc ẩn/hiện theo nhu cầu.
              </p>
            </div>

            {/* Action Toolbar */}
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
                  placeholder="Tìm công cụ..."
                  aria-label="Tìm công cụ trên Dashboard"
                  className="w-full rounded-xl border border-hairline bg-canvas/90 py-2 pl-8 pr-7 text-xs sm:text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Xóa tìm kiếm"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-muted hover:text-ink dark:hover:text-gray-100"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              {resolved.groups.length > 0 && !isSearching && (
                <button
                  type="button"
                  onClick={() => setAllGroupsCollapsed(!allCollapsed)}
                  title={allCollapsed ? 'Mở rộng tất cả nhóm' : 'Thu gọn tất cả nhóm'}
                  aria-label={allCollapsed ? 'Mở rộng tất cả nhóm' : 'Thu gọn tất cả nhóm'}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-hairline bg-canvas/90 px-2.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark/80 dark:text-gray-300 dark:hover:text-gray-100"
                >
                  {allCollapsed ? <ChevronsUpDown size={15} /> : <ChevronsDownUp size={15} />}
                  <span className="hidden sm:inline">{allCollapsed ? 'Mở hết' : 'Thu gọn'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setCompactCards(!config.compactCards)}
                title={
                  config.compactCards
                    ? 'Chuyển sang thẻ chi tiết'
                    : 'Chuyển sang thẻ gọn'
                }
                aria-label={
                  config.compactCards
                    ? 'Chuyển sang thẻ chi tiết'
                    : 'Chuyển sang thẻ gọn'
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-hairline bg-canvas/90 px-2.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark/80 dark:text-gray-300 dark:hover:text-gray-100"
              >
                {config.compactCards ? <LayoutGrid size={15} /> : <Rows3 size={15} />}
                <span className="hidden sm:inline">{config.compactCards ? 'Gọn' : 'Chi tiết'}</span>
              </button>

              <button
                type="button"
                onClick={openConfigModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-3 text-xs sm:text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
              >
                <SlidersHorizontal size={14} />
                <span>Tùy chỉnh</span>
                {resolved.hiddenCount > 0 && (
                  <span className="ml-0.5 rounded-full bg-white/25 px-1.5 py-0.2 text-[10px] font-semibold">
                    {resolved.hiddenCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Empty states */}
        {resolved.groups.length === 0 ? (
          <div className="rounded-2xl border border-hairline bg-canvas-card/75 p-8 text-center backdrop-blur-xl dark:border-gray-800 dark:bg-dark-elevated/75">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
              <EyeOff size={22} />
            </div>
            <h2 className="font-serif text-xl text-ink dark:text-gray-100">
              Chưa có công cụ nào đang hiển thị
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              {resolved.hiddenCount > 0
                ? `Bạn đang ẩn ${resolved.hiddenCount} công cụ. Mở tùy chỉnh để bật lại hoặc khôi phục bố cục mặc định.`
                : 'Tài khoản hiện chưa được cấp quyền truy cập công cụ nào.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={openConfigModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover"
              >
                <SlidersHorizontal size={15} />
                Mở tùy chỉnh hiển thị
              </button>
              {resolved.hiddenCount > 0 && (
                <button
                  type="button"
                  onClick={resetConfig}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                >
                  <RotateCcw size={15} />
                  Khôi phục mặc định
                </button>
              )}
            </div>
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="rounded-2xl border border-hairline bg-canvas-card/75 p-8 text-center backdrop-blur-xl dark:border-gray-800 dark:bg-dark-elevated/75">
            <h2 className="font-serif text-xl text-ink dark:text-gray-100">
              Không tìm thấy công cụ phù hợp
            </h2>
            <p className="mt-1 text-sm text-ink-muted">
              Không có công cụ nào khớp với &ldquo;{query.trim()}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark dark:text-gray-300"
            >
              <X size={15} />
              Xóa bộ lọc
            </button>
          </div>
        ) : (
          /* Grouped collapsible sections */
          <div className="space-y-4">
            {filteredGroups.map(({ group, tools }) => {
              const isCollapsed = !isSearching && Boolean(group.collapsed)
              return (
                <section key={group.id} className="space-y-2.5">
                  <div className="group/header flex items-center justify-between gap-2 px-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (!isSearching) toggleGroupCollapsed(group.id)
                      }}
                      className="flex min-w-0 items-center gap-2 rounded-lg py-1 pr-2 text-left transition hover:text-primary"
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-canvas-card/80 text-ink-muted dark:bg-dark-elevated/80">
                        {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                      </span>
                      <h2 className="truncate font-sans text-sm sm:text-[15px] font-semibold text-ink dark:text-gray-100">
                        {group.name}
                      </h2>
                      <span className="shrink-0 rounded-full bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:bg-dark-soft">
                        {tools.length}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={openConfigModal}
                      title="Tùy chỉnh nhóm"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-muted opacity-100 transition hover:bg-canvas-card hover:text-ink focus:opacity-100 sm:opacity-0 sm:group-hover/header:opacity-100 dark:hover:bg-dark-elevated dark:hover:text-gray-100"
                    >
                      <SlidersHorizontal size={12} />
                      <span className="hidden sm:inline">Tùy chỉnh nhóm</span>
                    </button>
                  </div>

                  {!isCollapsed && (
                    <div
                      className={cn(
                        config.compactCards
                          ? 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4'
                          : 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3',
                      )}
                    >
                      {tools.map((toolId) => {
                        const tool = TOOLS_BY_ID[toolId]
                        if (!tool) return null
                        const staggerClass = STAGGER_CLASSES[cardIndex % STAGGER_CLASSES.length]
                        cardIndex += 1
                        return config.compactCards ? (
                          <CompactToolCard
                            key={toolId}
                            tool={tool}
                            isPinned={pinnedSet.has(toolId)}
                            staggerClass={staggerClass}
                          />
                        ) : (
                          <DetailedToolCard
                            key={toolId}
                            tool={tool}
                            isPinned={pinnedSet.has(toolId)}
                            staggerClass={staggerClass}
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
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={openConfigModal}
              className="inline-flex items-center gap-2 rounded-full border border-hairline/80 bg-canvas-card/70 px-3.5 py-1.5 text-xs font-medium text-ink-muted transition hover:border-primary/40 hover:text-ink dark:border-gray-800 dark:bg-dark-elevated/70 dark:hover:text-gray-100"
            >
              <EyeOff size={13} />
              <span>Đang ẩn {resolved.hiddenCount} công cụ · Tùy chỉnh hiển thị</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

const cardRectCache = new WeakMap<HTMLElement, DOMRect>()

function handleCardMouseMove(e: MouseEvent<HTMLElement>) {
  const card = e.currentTarget
  let rect = cardRectCache.get(card)
  if (!rect) {
    rect = card.getBoundingClientRect()
    cardRectCache.set(card, rect)
  }
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const px = x / Math.max(1, rect.width) - 0.5
  const py = y / Math.max(1, rect.height) - 0.5
  card.style.setProperty('--mx', `${x.toFixed(1)}px`)
  card.style.setProperty('--my', `${y.toFixed(1)}px`)
  card.style.setProperty('--rx', `${(-py * 5.5).toFixed(2)}deg`)
  card.style.setProperty('--ry', `${(px * 6.5).toFixed(2)}deg`)
}

function handleCardMouseLeave(e: MouseEvent<HTMLElement>) {
  const card = e.currentTarget
  cardRectCache.delete(card)
  card.style.setProperty('--rx', '0deg')
  card.style.setProperty('--ry', '0deg')
}

function CompactToolCard({
  tool,
  isPinned,
  staggerClass,
}: {
  tool: ToolDefinition
  isPinned: boolean
  staggerClass?: string
}) {
  const Icon = tool.icon
  return (
    <Link
      to={tool.href}
      onMouseMove={handleCardMouseMove}
      onMouseLeave={handleCardMouseLeave}
      className={cn(
        'glass-card-pro group flex items-center gap-3 rounded-2xl border border-hairline/80 bg-canvas-card/80 p-3.5 backdrop-blur-xl hover:border-primary/50 hover:shadow-lg dark:border-gray-800/80 dark:bg-dark-elevated/80',
        staggerClass,
      )}
    >
      <span className="relative z-10 shrink-0 rounded-xl border border-primary/25 bg-primary/10 p-2 text-primary transition-transform duration-300 group-hover:scale-110">
        <Icon size={19} />
      </span>
      <div className="relative z-10 min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <h3 className="truncate font-sans text-sm sm:text-[15px] font-semibold text-ink dark:text-gray-100">
            {tool.title}
          </h3>
          {isPinned && (
            <Pin
              size={11}
              className="shrink-0 text-primary/80"
              aria-label="Đã ghim lên thanh menu"
            />
          )}
        </div>
        <p className="mt-0.5 line-clamp-2 text-xs text-ink-muted">{tool.description}</p>
      </div>
      <ArrowRight
        size={15}
        className="relative z-10 shrink-0 text-ink-muted transition-transform duration-200 group-hover:translate-x-1 group-hover:text-primary"
      />
    </Link>
  )
}

function DetailedToolCard({
  tool,
  isPinned,
  staggerClass,
}: {
  tool: ToolDefinition
  isPinned: boolean
  staggerClass?: string
}) {
  const Icon = tool.icon
  return (
    <div
      onMouseMove={handleCardMouseMove}
      onMouseLeave={handleCardMouseLeave}
      className={cn(
        'glass-card-pro group rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl hover:border-primary/50 hover:shadow-xl dark:border-gray-800/80 dark:bg-dark-elevated/80',
        staggerClass,
      )}
    >
      <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <span className="rounded-xl border border-primary/25 bg-primary/10 p-2.5 text-primary transition-transform duration-300 group-hover:scale-110">
            <Icon size={22} />
          </span>
          <div>
            <div className="flex items-center gap-1.5">
              <h3 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">
                {tool.title}
              </h3>
              {isPinned && (
                <Pin
                  size={12}
                  className="shrink-0 text-primary/80"
                  aria-label="Đã ghim lên thanh menu"
                />
              )}
            </div>
            <p className="mt-0.5 text-sm text-ink-muted">{tool.description}</p>
          </div>
        </div>
        <Link
          to={tool.href}
          className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
        >
          {tool.ctaLabel}
          <ArrowRight size={16} />
        </Link>
      </div>
    </div>
  )
}
