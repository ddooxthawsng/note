import { useEffect, useMemo, useState, type DragEvent, type FormEvent, type MouseEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FolderPlus,
  GripVertical,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { LayoutGroup } from 'motion/react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { SharedIndicator } from '@/shared/motion'
import { FaroMark } from '@/shared/components/FaroLogo'
import { FloatingPopover, Switch, Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui'
import { promptDialog } from '@/shared/utils/dialog'
import { cn } from '@/shared/utils/cn'
import { getPermittedToolIds, TOOLS_BY_ID } from '@/app/navigation/toolsRegistry'
import { prefetchRoute } from '@/app/navigation/routePrefetch'
import {
  MAX_GROUP_NAME_LENGTH,
  MAX_GROUPS,
  resolveVisibleWorkspace,
  type ToolId,
} from '@/app/navigation/workspaceNavModel'

function isPathActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  if (target.isContentEditable) return true
  return Boolean(target.closest('.ProseMirror, [contenteditable="true"]'))
}

type DragPayload =
  | { kind: 'pinned'; toolId: ToolId }
  | { kind: 'tool'; toolId: ToolId; sourceGroupId: string }
  | { kind: 'group'; groupId: string }
  | null

type DropTarget =
  | { kind: 'pinned-zone' }
  | { kind: 'pinned'; toolId: ToolId; position: 'before' | 'after' }
  | { kind: 'group'; groupId: string; position: 'before' | 'after' }
  | { kind: 'group-body'; groupId: string }
  | { kind: 'tool'; groupId: string; toolId: ToolId; position: 'before' | 'after' }
  | null

type SidebarContextMenu =
  | { kind: 'tool'; toolId: ToolId; groupId?: string; x: number; y: number }
  | { kind: 'group'; groupId: string; groupName: string; collapsed: boolean; x: number; y: number }
  | null

const CTX_ITEM_CLS =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition-colors duration-[var(--motion-duration-instant)] hover:bg-subtle hover:text-ink'

function RailLinkItem({
  itemKey,
  to,
  label,
  icon: Icon,
  active,
  collapsed,
  pinned,
  showIndicator = true,
  isHovered = false,
  onHoverChange,
  onContextMenu,
}: {
  itemKey: string
  to: string
  label: string
  icon: LucideIcon
  active: boolean
  collapsed: boolean
  pinned?: boolean
  showIndicator?: boolean
  isHovered?: boolean
  onHoverChange?: (key: string | null) => void
  onContextMenu?: (e: MouseEvent<HTMLAnchorElement>) => void
}) {
  const link = (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      onMouseEnter={() => {
        onHoverChange?.(itemKey)
        prefetchRoute(to)
      }}
      onFocus={() => {
        onHoverChange?.(itemKey)
        prefetchRoute(to)
      }}
      onContextMenu={onContextMenu}
      className={cn(
        'relative flex items-center rounded-md text-[13px] font-medium transition-colors duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-out)]',
        collapsed ? 'mx-auto h-9 w-9 justify-center' : 'h-8 w-full gap-2.5 px-2.5',
        active ? 'bg-accent-soft text-accent-text' : 'text-ink-body hover:text-ink',
      )}
    >
      {!active && isHovered && (
        <SharedIndicator
          layoutId="nav-hover-indicator"
          className="pointer-events-none absolute inset-0 rounded-md bg-subtle"
        />
      )}
      {active && showIndicator && (
        <SharedIndicator
          layoutId="nav-active-indicator"
          className={cn(
            'absolute z-10 w-[2.5px] rounded-r-full bg-accent',
            collapsed ? '-left-2 top-1.5 bottom-1.5' : 'left-0 top-1.5 bottom-1.5',
          )}
        />
      )}
      <Icon
        size={16}
        className={cn('relative z-10 shrink-0', active ? 'text-accent-text' : 'text-ink-muted')}
      />
      {!collapsed && <span className="relative z-10 min-w-0 flex-1 truncate">{label}</span>}
      {!collapsed && pinned && (
        <Pin size={11} className="relative z-10 shrink-0 text-brass" aria-label="Đã ghim" />
      )}
    </Link>
  )

  if (!collapsed) return link

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}

export default function AppSidebarRail() {
  const location = useLocation()
  const { user } = useAuth()
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed)
  const toggleSidebarCollapsed = useUiStore((s) => s.toggleSidebarCollapsed)
  const openCommandPalette = useUiStore((s) => s.openCommandPalette)

  const config = useWorkspaceNavStore((s) => s.config)
  const toggleGroupCollapsed = useWorkspaceNavStore((s) => s.toggleGroupCollapsed)
  const toggleGroupHidden = useWorkspaceNavStore((s) => s.toggleGroupHidden)
  const toggleToolHidden = useWorkspaceNavStore((s) => s.toggleToolHidden)
  const toggleToolPinned = useWorkspaceNavStore((s) => s.toggleToolPinned)
  const createGroup = useWorkspaceNavStore((s) => s.createGroup)
  const renameGroup = useWorkspaceNavStore((s) => s.renameGroup)
  const moveToolToGroup = useWorkspaceNavStore((s) => s.moveToolToGroup)
  const reorderGroup = useWorkspaceNavStore((s) => s.reorderGroup)
  const reorderTool = useWorkspaceNavStore((s) => s.reorderTool)
  const pinToolAt = useWorkspaceNavStore((s) => s.pinToolAt)
  const reorderPinnedTool = useWorkspaceNavStore((s) => s.reorderPinnedTool)
  const setCompactCards = useWorkspaceNavStore((s) => s.setCompactCards)
  const setShowDashboardLink = useWorkspaceNavStore((s) => s.setShowDashboardLink)
  const resetConfig = useWorkspaceNavStore((s) => s.resetConfig)
  const openConfigModal = useWorkspaceNavStore((s) => s.openConfigModal)

  const [editMode, setEditMode] = useState(false)
  const [addingGroup, setAddingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [dragPayload, setDragPayload] = useState<DragPayload>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget>(null)
  const [ctxMenu, setCtxMenu] = useState<SidebarContextMenu>(null)

  const permittedToolIds = useMemo(() => getPermittedToolIds(user), [user])
  const resolved = useMemo(
    () => resolveVisibleWorkspace(config, permittedToolIds),
    [config, permittedToolIds],
  )
  const pinnedSet = useMemo(() => new Set(resolved.pinnedTools), [resolved.pinnedTools])
  const hiddenToolSet = useMemo(() => new Set(config.hiddenToolIds), [config.hiddenToolIds])
  const showDashboardLink = config.showDashboardLink !== false
  const isEditing = editMode && !sidebarCollapsed

  const hiddenGroupsList = useMemo(
    () => config.groups.filter((g) => g.hidden),
    [config.groups],
  )
  const hiddenToolsList = useMemo(() => {
    const list: ToolId[] = []
    for (const id of config.hiddenToolIds) {
      if (permittedToolIds.has(id) && TOOLS_BY_ID[id]) list.push(id)
    }
    return list
  }, [config.hiddenToolIds, permittedToolIds])
  const totalHiddenCount = hiddenGroupsList.length + hiddenToolsList.length

  // Auto-exit edit mode when collapsing the sidebar
  useEffect(() => {
    if (sidebarCollapsed && editMode) {
      setEditMode(false)
      setAddingGroup(false)
      setDragPayload(null)
      setDropTarget(null)
    }
  }, [sidebarCollapsed, editMode])

  // Keyboard shortcuts: `[` (outside editable inputs) or `Ctrl+B` / `Cmd+B` toggles rail
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !e.shiftKey && !e.altKey) {
        if (isEditableElement(e.target)) return
        e.preventDefault()
        toggleSidebarCollapsed()
        return
      }
      if (e.key === '[' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isEditableElement(e.target)) return
        e.preventDefault()
        toggleSidebarCollapsed()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleSidebarCollapsed])

  function clearDrag() {
    setDragPayload(null)
    setDropTarget(null)
  }

  function enterEditMode() {
    setCtxMenu(null)
    if (sidebarCollapsed) {
      toggleSidebarCollapsed()
    }
    setEditMode(true)
  }

  function handleCreateGroupSubmit(e: FormEvent) {
    e.preventDefault()
    const trimmed = newGroupName.trim()
    if (!trimmed) return
    if (config.groups.length >= MAX_GROUPS) {
      toast.error(`Tối đa ${MAX_GROUPS} nhóm`)
      return
    }
    createGroup(trimmed)
    setNewGroupName('')
    setAddingGroup(false)
    toast.success(`Đã tạo nhóm "${trimmed.slice(0, MAX_GROUP_NAME_LENGTH)}"`)
  }

  function ensureToolPinAllowed(toolId: ToolId, sourceGroupId?: string): boolean {
    const parentGroupId =
      sourceGroupId ?? config.groups.find((g) => g.toolIds.includes(toolId))?.id
    const parentGroup = config.groups.find((g) => g.id === parentGroupId)
    if (parentGroup?.hidden) {
      toast.error('Hãy hiện nhóm trước khi ghim công cụ')
      return false
    }
    if (hiddenToolSet.has(toolId)) {
      toggleToolHidden(toolId)
    }
    return true
  }

  function handleTogglePinWithToast(toolId: ToolId, groupId?: string) {
    const tool = TOOLS_BY_ID[toolId]
    const wasPinned = pinnedSet.has(toolId)
    if (!wasPinned && !ensureToolPinAllowed(toolId, groupId)) return
    toggleToolPinned(toolId)
    if (tool) {
      toast.success(wasPinned ? `Đã bỏ ghim ${tool.desktopLabel}` : `Đã ghim ${tool.desktopLabel}`)
    }
  }

  function handlePinnedZoneDragOver(e: DragEvent<HTMLDivElement>) {
    if (!dragPayload || (dragPayload.kind !== 'pinned' && dragPayload.kind !== 'tool')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropTarget({ kind: 'pinned-zone' })
  }

  function handlePinnedZoneDrop(e: DragEvent<HTMLDivElement>) {
    if (!dragPayload) return
    e.preventDefault()
    if (dragPayload.kind === 'tool') {
      if (ensureToolPinAllowed(dragPayload.toolId, dragPayload.sourceGroupId)) {
        pinToolAt(dragPayload.toolId)
      }
    } else if (dragPayload.kind === 'pinned') {
      pinToolAt(dragPayload.toolId)
    }
    clearDrag()
  }

  function handlePinnedItemDragOver(e: DragEvent<HTMLDivElement>, targetToolId: ToolId) {
    if (!dragPayload || (dragPayload.kind !== 'pinned' && dragPayload.kind !== 'tool')) return
    if (dragPayload.toolId === targetToolId) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setDropTarget({ kind: 'pinned', toolId: targetToolId, position })
  }

  function handlePinnedItemDrop(e: DragEvent<HTMLDivElement>, targetToolId: ToolId) {
    if (!dragPayload) return
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    if (dragPayload.kind === 'pinned' && dragPayload.toolId !== targetToolId) {
      reorderPinnedTool(dragPayload.toolId, targetToolId, position)
    } else if (dragPayload.kind === 'tool') {
      if (ensureToolPinAllowed(dragPayload.toolId, dragPayload.sourceGroupId)) {
        pinToolAt(dragPayload.toolId, targetToolId, position)
      }
    }
    clearDrag()
  }

  function handleGroupDragOver(e: DragEvent<HTMLDivElement>, groupId: string) {
    if (!dragPayload) return
    if (dragPayload.kind === 'group') {
      if (dragPayload.groupId === groupId) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      setDropTarget({ kind: 'group', groupId, position })
    } else if (dragPayload.kind === 'tool' || dragPayload.kind === 'pinned') {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setDropTarget({ kind: 'group-body', groupId })
    }
  }

  function handleGroupDrop(e: DragEvent<HTMLDivElement>, groupId: string) {
    if (!dragPayload) return
    e.preventDefault()
    if (dragPayload.kind === 'group' && dragPayload.groupId !== groupId) {
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      reorderGroup(dragPayload.groupId, groupId, position)
    } else if (dragPayload.kind === 'tool') {
      reorderTool(dragPayload.toolId, groupId)
    } else if (dragPayload.kind === 'pinned') {
      toggleToolPinned(dragPayload.toolId)
      reorderTool(dragPayload.toolId, groupId)
    }
    clearDrag()
  }

  function handleToolDragOver(e: DragEvent<HTMLDivElement>, groupId: string, toolId: ToolId) {
    if (!dragPayload || dragPayload.kind === 'group' || dragPayload.toolId === toolId) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setDropTarget({ kind: 'tool', groupId, toolId, position })
  }

  function handleToolDrop(e: DragEvent<HTMLDivElement>, groupId: string, toolId: ToolId) {
    if (!dragPayload || dragPayload.kind === 'group') return
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload.toolId !== toolId) {
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      if (dragPayload.kind === 'pinned') {
        toggleToolPinned(dragPayload.toolId)
      }
      reorderTool(dragPayload.toolId, groupId, toolId, position)
    }
    clearDrag()
  }

  function handleToolContextMenu(
    e: MouseEvent<HTMLElement>,
    toolId: ToolId,
    groupId?: string,
  ) {
    e.preventDefault()
    e.stopPropagation()
    setCtxMenu({ kind: 'tool', toolId, groupId, x: e.clientX, y: e.clientY })
  }

  function handleGroupContextMenu(
    e: MouseEvent<HTMLElement>,
    groupId: string,
    groupName: string,
    collapsed: boolean,
  ) {
    e.preventDefault()
    e.stopPropagation()
    setCtxMenu({ kind: 'group', groupId, groupName, collapsed, x: e.clientX, y: e.clientY })
  }

  const ctxTool = ctxMenu?.kind === 'tool' ? TOOLS_BY_ID[ctxMenu.toolId] : null
  const ctxToolCurrentGroupId = useMemo(() => {
    if (ctxMenu?.kind !== 'tool') return null
    return (
      ctxMenu.groupId ??
      config.groups.find((g) => g.toolIds.includes(ctxMenu.toolId))?.id ??
      null
    )
  }, [config.groups, ctxMenu])
  const ctxToolTargetGroups = useMemo(() => {
    if (ctxMenu?.kind !== 'tool' || config.groups.length <= 1) return []
    return config.groups.filter((g) => g.id !== ctxToolCurrentGroupId)
  }, [config.groups, ctxMenu, ctxToolCurrentGroupId])

  return (
    <aside
      aria-label="Điều hướng chính"
      className={cn(
        'relative z-30 hidden h-full shrink-0 flex-col border-r border-line bg-rail md:flex',
        sidebarCollapsed ? 'w-[56px]' : 'w-[232px]',
      )}
    >
      {/* Brand header + Edit + Collapse */}
      <div
        className={cn(
          'flex h-11 shrink-0 items-center border-b border-line',
          sidebarCollapsed ? 'justify-center px-1.5' : 'justify-between gap-1.5 px-3',
        )}
      >
        {!sidebarCollapsed && (
          <Link
            to="/"
            aria-label="Trang chủ FARO"
            className="flex min-w-0 items-center gap-2 rounded-md py-0.5 text-ink transition-opacity duration-[var(--motion-duration-instant)] hover:opacity-85"
          >
            <FaroMark size={22} />
            <span className="truncate font-display text-[15px] font-semibold tracking-[0.08em]">
              FARO
            </span>
          </Link>
        )}

        <div className="flex shrink-0 items-center gap-1">
          {!sidebarCollapsed && (
            editMode ? (
              <button
                type="button"
                onClick={() => {
                  setEditMode(false)
                  setAddingGroup(false)
                  clearDrag()
                }}
                aria-label="Hoàn tất chỉnh sửa menu"
                className="inline-flex h-7 items-center gap-1 rounded-full bg-accent px-2.5 text-[11px] font-semibold text-accent-ink transition-[background-color,transform] duration-[var(--motion-duration-instant)] ease-[var(--motion-ease-out)] hover:bg-accent-hover active:scale-[0.98]"
              >
                <Check size={12} />
                <span>Xong</span>
              </button>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => setEditMode(true)}
                    aria-label="Chỉnh sửa menu trái"
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-[var(--motion-duration-instant)] hover:bg-subtle hover:text-ink"
                  >
                    <Pencil size={14} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Chỉnh sửa menu (kéo thả &amp; cài đặt)</TooltipContent>
              </Tooltip>
            )
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                aria-label={sidebarCollapsed ? 'Mở rộng thanh menu' : 'Thu gọn thanh menu'}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-[var(--motion-duration-instant)] hover:bg-subtle hover:text-ink"
              >
                {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {sidebarCollapsed ? 'Mở rộng menu ( [ )' : 'Thu gọn menu ( [ )'}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Inline Edit & Quick Settings Panel */}
      {isEditing && (
        <div className="shrink-0 space-y-2 border-b border-line bg-panel/70 px-2.5 py-2.5 animate-slide-down">
          <p className="text-[11px] font-medium leading-snug text-ink-muted">
            Kéo thả để sắp xếp · Chuột phải để ghim
          </p>

          <div className="space-y-1.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] font-medium text-ink-body">
              <span>Hiện Dashboard</span>
              <Switch
                checked={showDashboardLink}
                onCheckedChange={setShowDashboardLink}
                aria-label="Hiện Dashboard trên menu trái"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] font-medium text-ink-body">
              <span>Thẻ gọn Dashboard</span>
              <Switch
                checked={config.compactCards}
                onCheckedChange={setCompactCards}
                aria-label="Thẻ gọn trên Dashboard"
              />
            </label>
          </div>

          {addingGroup ? (
            <form onSubmit={handleCreateGroupSubmit} className="flex items-center gap-1 pt-0.5">
              <input
                autoFocus
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                maxLength={MAX_GROUP_NAME_LENGTH}
                placeholder="Tên nhóm mới..."
                className="min-w-0 flex-1 rounded-md border border-accent bg-ground px-2 py-1 text-[11px] text-ink outline-none"
              />
              <button
                type="submit"
                disabled={!newGroupName.trim()}
                aria-label="Lưu nhóm mới"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-accent-ink disabled:opacity-45"
              >
                <Check size={12} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingGroup(false)
                  setNewGroupName('')
                }}
                aria-label="Hủy tạo nhóm"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-subtle hover:text-ink"
              >
                <X size={12} />
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => setAddingGroup(true)}
                disabled={config.groups.length >= MAX_GROUPS}
                className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded-md border border-line bg-ground px-2 text-[11px] font-medium text-ink-body transition-colors hover:border-line-strong hover:text-ink disabled:opacity-40"
              >
                <FolderPlus size={11} />
                <span>+ Nhóm</span>
              </button>
              <button
                type="button"
                onClick={openConfigModal}
                title="Mở cài đặt nâng cao"
                className="inline-flex h-6 items-center justify-center gap-1 rounded-md border border-line bg-ground px-2 text-[11px] font-medium text-ink-body transition-colors hover:border-line-strong hover:text-ink"
              >
                <SlidersHorizontal size={11} />
                <span>Nâng cao</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resetConfig()
                  toast.success('Đã khôi phục bố cục mặc định')
                }}
                title="Khôi phục bố cục mặc định"
                aria-label="Khôi phục bố cục mặc định"
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-ground text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                <RotateCcw size={11} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Quick Command Search trigger (shown only when collapsed; TopCommandBar holds expanded trigger) */}
      {sidebarCollapsed && (
        <div className="shrink-0 px-2 pt-2.5 pb-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="Tìm nhanh công cụ (Ctrl+K)"
                className="mx-auto flex h-9 w-9 items-center justify-center rounded-md border border-line bg-panel text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                <Search size={15} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">Tìm nhanh (Ctrl+K)</TooltipContent>
          </Tooltip>
        </div>
      )}

      {/* Main scrollable nav + footer wrapped in isolated LayoutGroup */}
      <LayoutGroup id="sidebar-rail">
        <nav
          onMouseLeave={() => setHoveredKey(null)}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-2"
        >
          {/* Primary Dashboard link */}
          {showDashboardLink && !isEditing && (
            <div className="space-y-0.5">
              <RailLinkItem
                itemKey="dashboard"
                to="/"
                label="Dashboard"
                icon={LayoutDashboard}
                active={location.pathname === '/'}
                collapsed={sidebarCollapsed}
                isHovered={hoveredKey === 'dashboard'}
                onHoverChange={setHoveredKey}
              />
            </div>
          )}

          {/* Pinned shortcuts */}
          {(resolved.pinnedTools.length > 0 || isEditing) && (
            <div
              onDragOver={isEditing ? handlePinnedZoneDragOver : undefined}
              onDragLeave={
                isEditing
                  ? (e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setDropTarget((prev) => (prev?.kind === 'pinned-zone' ? null : prev))
                      }
                    }
                  : undefined
              }
              onDrop={isEditing ? handlePinnedZoneDrop : undefined}
              className={cn(
                'space-y-0.5 rounded-lg transition-colors duration-[var(--motion-duration-fast)]',
                isEditing && 'p-1',
                isEditing &&
                  dropTarget?.kind === 'pinned-zone' &&
                  'bg-accent-soft/40 ring-1 ring-accent',
              )}
            >
              {!sidebarCollapsed && (
                <div className="flex items-center justify-between px-1.5 pb-1 text-[11px] font-medium text-ink-faint">
                  <span className="inline-flex items-center gap-1">
                    <Pin size={10} className="text-brass" aria-hidden="true" />
                    Đã ghim
                  </span>
                  <span className="tabular-nums">{resolved.pinnedTools.length}</span>
                </div>
              )}
              {sidebarCollapsed && <div className="mx-2 my-1 h-px bg-line" aria-hidden="true" />}

              {resolved.pinnedTools.length === 0 && isEditing ? (
                <div className="rounded-md border border-dashed border-line px-2 py-2.5 text-center text-[11px] text-ink-faint">
                  Kéo công cụ vào đây để ghim
                </div>
              ) : (
                resolved.pinnedTools.map((toolId) => {
                  const tool = TOOLS_BY_ID[toolId]
                  if (!tool) return null
                  if (!isEditing) {
                    return (
                      <RailLinkItem
                        key={`pin-${toolId}`}
                        itemKey={`pin-${toolId}`}
                        to={tool.href}
                        label={tool.desktopLabel}
                        icon={tool.icon}
                        active={isPathActive(location.pathname, tool.href)}
                        collapsed={sidebarCollapsed}
                        pinned
                        isHovered={hoveredKey === `pin-${toolId}`}
                        onHoverChange={setHoveredKey}
                        onContextMenu={(e) => handleToolContextMenu(e, toolId)}
                      />
                    )
                  }

                  const Icon = tool.icon
                  const isDragging =
                    dragPayload?.kind === 'pinned' && dragPayload.toolId === toolId
                  const dropBefore =
                    dropTarget?.kind === 'pinned' &&
                    dropTarget.toolId === toolId &&
                    dropTarget.position === 'before'
                  const dropAfter =
                    dropTarget?.kind === 'pinned' &&
                    dropTarget.toolId === toolId &&
                    dropTarget.position === 'after'

                  return (
                    <div
                      key={`pin-edit-${toolId}`}
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation()
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', toolId)
                        setDragPayload({ kind: 'pinned', toolId })
                      }}
                      onDragEnd={clearDrag}
                      onDragOver={(e) => handlePinnedItemDragOver(e, toolId)}
                      onDrop={(e) => handlePinnedItemDrop(e, toolId)}
                      onContextMenu={(e) => handleToolContextMenu(e, toolId)}
                      className={cn(
                        'relative flex h-8 w-full cursor-grab items-center gap-1.5 rounded-md border border-line/70 bg-panel px-1.5 text-[13px] font-medium text-ink-body active:cursor-grabbing',
                        isDragging && 'opacity-40',
                      )}
                    >
                      {dropBefore && (
                        <span className="pointer-events-none absolute -top-0.5 inset-x-1 h-[2px] rounded-full bg-accent" />
                      )}
                      {dropAfter && (
                        <span className="pointer-events-none absolute -bottom-0.5 inset-x-1 h-[2px] rounded-full bg-accent" />
                      )}
                      <GripVertical size={13} className="shrink-0 text-ink-faint" aria-hidden="true" />
                      <Icon size={14} className="shrink-0 text-ink-muted" />
                      <span className="min-w-0 flex-1 truncate">{tool.desktopLabel}</span>
                      <button
                        type="button"
                        onClick={() => handleTogglePinWithToast(toolId)}
                        title={`Bỏ ghim ${tool.desktopLabel}`}
                        aria-label={`Bỏ ghim ${tool.desktopLabel}`}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-brass transition-colors hover:bg-status-err-soft hover:text-status-err"
                      >
                        <PinOff size={12} />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {/* Tool groups (pinned tools are shown solely in Đã ghim above) */}
          {(isEditing
            ? config.groups
                .filter((g) => !g.hidden)
                .map((group) => ({
                  group,
                  tools: group.toolIds.filter(
                    (id) => permittedToolIds.has(id) && !hiddenToolSet.has(id) && !pinnedSet.has(id),
                  ),
                }))
            : resolved.groups
                .map(({ group, tools }) => ({
                  group,
                  tools: tools.filter((id) => !pinnedSet.has(id)),
                }))
                .filter((entry) => entry.tools.length > 0)
          ).map(({ group, tools }) => {
              const isGroupCollapsed = Boolean(group.collapsed)
              const isDraggingGroup =
                dragPayload?.kind === 'group' && dragPayload.groupId === group.id
              const dropGroupBefore =
                dropTarget?.kind === 'group' &&
                dropTarget.groupId === group.id &&
                dropTarget.position === 'before'
              const dropGroupAfter =
                dropTarget?.kind === 'group' &&
                dropTarget.groupId === group.id &&
                dropTarget.position === 'after'
              const dropGroupBody =
                dropTarget?.kind === 'group-body' && dropTarget.groupId === group.id

              return (
                <div
                  key={group.id}
                  onDragOver={isEditing ? (e) => handleGroupDragOver(e, group.id) : undefined}
                  onDragLeave={
                    isEditing
                      ? (e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                            setDropTarget((prev) =>
                              prev &&
                              ((prev.kind === 'group' && prev.groupId === group.id) ||
                                (prev.kind === 'group-body' && prev.groupId === group.id))
                                ? null
                                : prev,
                            )
                          }
                        }
                      : undefined
                  }
                  onDrop={isEditing ? (e) => handleGroupDrop(e, group.id) : undefined}
                  className={cn(
                    'relative space-y-0.5 rounded-lg transition-colors duration-[var(--motion-duration-fast)]',
                    isDraggingGroup && 'opacity-40',
                    isEditing && dropGroupBody && 'bg-accent-soft/40 ring-1 ring-accent',
                  )}
                >
                  {dropGroupBefore && (
                    <span className="pointer-events-none absolute -top-1 inset-x-1 h-[2px] rounded-full bg-accent" />
                  )}
                  {dropGroupAfter && (
                    <span className="pointer-events-none absolute -bottom-1 inset-x-1 h-[2px] rounded-full bg-accent" />
                  )}

                  {sidebarCollapsed ? (
                    <div className="mx-2 my-1 h-px bg-line" aria-hidden="true" />
                  ) : isEditing ? (
                    <div
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation()
                        e.dataTransfer.effectAllowed = 'move'
                        e.dataTransfer.setData('text/plain', group.id)
                        setDragPayload({ kind: 'group', groupId: group.id })
                      }}
                      onDragEnd={clearDrag}
                      onContextMenu={(e) =>
                        handleGroupContextMenu(e, group.id, group.name, isGroupCollapsed)
                      }
                      className="flex h-7 cursor-grab items-center gap-1 rounded-md bg-subtle/60 px-1 text-[11px] font-medium text-ink-body active:cursor-grabbing"
                    >
                      <GripVertical size={12} className="shrink-0 text-ink-faint" aria-hidden="true" />
                      <button
                        type="button"
                        onClick={() => toggleGroupCollapsed(group.id)}
                        aria-label={isGroupCollapsed ? `Mở rộng ${group.name}` : `Thu gọn ${group.name}`}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:text-ink"
                      >
                        {isGroupCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          const nextName = await promptDialog(
                            'Đổi tên nhóm',
                            group.name,
                            'Tên nhóm',
                          )
                          if (nextName && nextName.trim()) {
                            renameGroup(group.id, nextName.trim())
                          }
                        }}
                        title="Đổi tên nhóm"
                        aria-label={`Đổi tên nhóm ${group.name}`}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-panel hover:text-ink"
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleGroupHidden(group.id)}
                        title="Ẩn nhóm"
                        aria-label={`Ẩn nhóm ${group.name}`}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-panel hover:text-ink"
                      >
                        <EyeOff size={11} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapsed(group.id)}
                      onContextMenu={(e) =>
                        handleGroupContextMenu(e, group.id, group.name, isGroupCollapsed)
                      }
                      className="flex w-full items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-ink-faint transition-colors hover:bg-subtle hover:text-ink-muted"
                    >
                      {isGroupCollapsed ? (
                        <ChevronRight size={12} className="shrink-0" />
                      ) : (
                        <ChevronDown size={12} className="shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-left">{group.name}</span>
                      <span className="shrink-0 tabular-nums">{tools.length}</span>
                    </button>
                  )}

                  {(sidebarCollapsed || !isGroupCollapsed) && (
                    <div className="space-y-0.5">
                      {tools.length === 0 && isEditing ? (
                        <div className="rounded-md border border-dashed border-line px-2 py-1.5 text-center text-[10px] text-ink-faint">
                          Kéo công cụ vào nhóm
                        </div>
                      ) : (
                        tools.map((toolId) => {
                          const tool = TOOLS_BY_ID[toolId]
                          if (!tool) return null

                          if (!isEditing) {
                            return (
                              <RailLinkItem
                                key={toolId}
                                itemKey={toolId}
                                to={tool.href}
                                label={tool.desktopLabel}
                                icon={tool.icon}
                                active={isPathActive(location.pathname, tool.href)}
                                collapsed={sidebarCollapsed}
                                isHovered={hoveredKey === toolId}
                                onHoverChange={setHoveredKey}
                                onContextMenu={(e) => handleToolContextMenu(e, toolId, group.id)}
                              />
                            )
                          }

                          const Icon = tool.icon
                          const isPinned = pinnedSet.has(toolId)
                          const isDraggingTool =
                            dragPayload?.kind === 'tool' && dragPayload.toolId === toolId
                          const dropToolBefore =
                            dropTarget?.kind === 'tool' &&
                            dropTarget.groupId === group.id &&
                            dropTarget.toolId === toolId &&
                            dropTarget.position === 'before'
                          const dropToolAfter =
                            dropTarget?.kind === 'tool' &&
                            dropTarget.groupId === group.id &&
                            dropTarget.toolId === toolId &&
                            dropTarget.position === 'after'

                          return (
                            <div
                              key={toolId}
                              draggable
                              onDragStart={(e) => {
                                e.stopPropagation()
                                e.dataTransfer.effectAllowed = 'move'
                                e.dataTransfer.setData('text/plain', toolId)
                                setDragPayload({ kind: 'tool', toolId, sourceGroupId: group.id })
                              }}
                              onDragEnd={clearDrag}
                              onDragOver={(e) => handleToolDragOver(e, group.id, toolId)}
                              onDrop={(e) => handleToolDrop(e, group.id, toolId)}
                              onContextMenu={(e) => handleToolContextMenu(e, toolId, group.id)}
                              className={cn(
                                'relative flex h-8 w-full cursor-grab items-center gap-1.5 rounded-md border border-line/60 bg-panel px-1.5 text-[13px] font-medium text-ink-body active:cursor-grabbing',
                                isDraggingTool && 'opacity-40',
                              )}
                            >
                              {dropToolBefore && (
                                <span className="pointer-events-none absolute -top-0.5 inset-x-1 h-[2px] rounded-full bg-accent" />
                              )}
                              {dropToolAfter && (
                                <span className="pointer-events-none absolute -bottom-0.5 inset-x-1 h-[2px] rounded-full bg-accent" />
                              )}
                              <GripVertical
                                size={13}
                                className="shrink-0 text-ink-faint"
                                aria-hidden="true"
                              />
                              <Icon size={14} className="shrink-0 text-ink-muted" />
                              <span className="min-w-0 flex-1 truncate">{tool.desktopLabel}</span>
                              <button
                                type="button"
                                onClick={() => handleTogglePinWithToast(toolId, group.id)}
                                title={isPinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                                aria-label={
                                  isPinned
                                    ? `Bỏ ghim ${tool.desktopLabel}`
                                    : `Ghim ${tool.desktopLabel}`
                                }
                                className={cn(
                                  'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors hover:bg-subtle',
                                  isPinned ? 'text-brass' : 'text-ink-faint hover:text-ink',
                                )}
                              >
                                <Pin size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  toggleToolHidden(toolId)
                                  toast(`Đã ẩn ${tool.desktopLabel}`)
                                }}
                                title="Ẩn khỏi menu"
                                aria-label={`Ẩn ${tool.desktopLabel}`}
                                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-faint transition-colors hover:bg-subtle hover:text-ink"
                              >
                                <EyeOff size={11} />
                              </button>
                            </div>
                          )
                        })
                      )}
                    </div>
                  )}
                </div>
              )
            },
          )}

          {/* Hidden items restore section (Edit mode only) */}
          {isEditing && totalHiddenCount > 0 && (
            <div className="space-y-1 border-t border-line pt-2.5">
              <div className="flex items-center justify-between px-1.5 text-[11px] font-medium text-ink-faint">
                <span>Đang ẩn</span>
                <span className="tabular-nums">{totalHiddenCount}</span>
              </div>
              {hiddenGroupsList.map((group) => (
                <div
                  key={`hidden-group-${group.id}`}
                  className="flex h-7 items-center justify-between gap-1.5 rounded-md border border-dashed border-line px-2 text-xs text-ink-muted"
                >
                  <span className="truncate line-through">Nhóm: {group.name}</span>
                  <button
                    type="button"
                    onClick={() => toggleGroupHidden(group.id)}
                    aria-label={`Hiện lại nhóm ${group.name}`}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-subtle hover:text-ink"
                  >
                    <Eye size={12} />
                  </button>
                </div>
              ))}
              {hiddenToolsList.map((toolId) => {
                const tool = TOOLS_BY_ID[toolId]
                if (!tool) return null
                return (
                  <div
                    key={`hidden-tool-${toolId}`}
                    className="flex h-7 items-center justify-between gap-1.5 rounded-md border border-dashed border-line px-2 text-xs text-ink-muted"
                  >
                    <span className="truncate line-through">{tool.desktopLabel}</span>
                    <button
                      type="button"
                      onClick={() => toggleToolHidden(toolId)}
                      aria-label={`Hiện lại ${tool.desktopLabel}`}
                      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-subtle hover:text-ink"
                    >
                      <Eye size={12} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </nav>

        {/* Footer utilities */}
        <div
          onMouseLeave={() => setHoveredKey(null)}
          className="shrink-0 space-y-0.5 border-t border-line px-2 py-2"
        >
          {user?.role === 'admin' && (
            <>
              <RailLinkItem
                itemKey="admin-users"
                to="/users"
                label="Quản lý Users"
                icon={Users}
                active={isPathActive(location.pathname, '/users')}
                collapsed={sidebarCollapsed}
                isHovered={hoveredKey === 'admin-users'}
                onHoverChange={setHoveredKey}
              />
              <RailLinkItem
                itemKey="admin-cf"
                to="/admin/cloudflare"
                label="Cloudflare Monitor"
                icon={BarChart3}
                active={isPathActive(location.pathname, '/admin/cloudflare')}
                collapsed={sidebarCollapsed}
                isHovered={hoveredKey === 'admin-cf'}
                onHoverChange={setHoveredKey}
              />
            </>
          )}

          {sidebarCollapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={openConfigModal}
                  aria-label="Tùy chỉnh workspace"
                  className="mx-auto flex h-9 w-9 items-center justify-center rounded-md text-ink-body transition-colors hover:bg-subtle hover:text-ink"
                >
                  <SlidersHorizontal size={16} className="text-ink-muted" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Tùy chỉnh workspace</TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={openConfigModal}
              className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-ink-body transition-colors hover:bg-subtle hover:text-ink"
            >
              <SlidersHorizontal size={16} className="shrink-0 text-ink-muted" />
              <span className="truncate">Tùy chỉnh menu</span>
            </button>
          )}

          <RailLinkItem
            itemKey="settings"
            to="/settings"
            label="Cài đặt"
            icon={Settings}
            active={isPathActive(location.pathname, '/settings')}
            collapsed={sidebarCollapsed}
            isHovered={hoveredKey === 'settings'}
            onHoverChange={setHoveredKey}
          />
        </div>
      </LayoutGroup>

      {/* Right-click context menu for tools & groups (always available) */}
      <FloatingPopover
        open={Boolean(ctxMenu)}
        onOpenChange={(open) => {
          if (!open) setCtxMenu(null)
        }}
        point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
        align="start"
        modal={false}
        className="w-56 p-1"
      >
        {ctxMenu?.kind === 'tool' && ctxTool && (
          <div className="flex flex-col gap-0.5">
            <div className="truncate px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
              {ctxTool.title}
            </div>
            <button
              type="button"
              onClick={() => {
                const { toolId, groupId } = ctxMenu
                setCtxMenu(null)
                handleTogglePinWithToast(toolId, groupId)
              }}
              className={CTX_ITEM_CLS}
            >
              {pinnedSet.has(ctxMenu.toolId) ? (
                <>
                  <PinOff size={13} className="shrink-0 text-brass" />
                  <span>Bỏ ghim</span>
                </>
              ) : (
                <>
                  <Pin size={13} className="shrink-0 text-brass" />
                  <span>Ghim lên đầu</span>
                </>
              )}
            </button>

            {ctxToolTargetGroups.length > 0 && (
              <>
                <div className="my-1 h-px bg-line" />
                <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                  Chuyển sang nhóm
                </div>
                {ctxToolTargetGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      const { toolId } = ctxMenu
                      setCtxMenu(null)
                      moveToolToGroup(toolId, g.id)
                      toast.success(`Đã chuyển ${ctxTool.desktopLabel} → ${g.name}`)
                    }}
                    className={CTX_ITEM_CLS}
                  >
                    <ChevronRight size={12} className="shrink-0 text-ink-faint" />
                    <span className="truncate">{g.name}</span>
                  </button>
                ))}
              </>
            )}

            <button
              type="button"
              onClick={() => {
                const { toolId } = ctxMenu
                setCtxMenu(null)
                toggleToolHidden(toolId)
                toast(`Đã ẩn ${ctxTool.desktopLabel}`)
              }}
              className={CTX_ITEM_CLS}
            >
              <EyeOff size={13} className="shrink-0 text-ink-muted" />
              <span>Ẩn khỏi menu</span>
            </button>

            <div className="my-1 h-px bg-line" />
            <button type="button" onClick={enterEditMode} className={CTX_ITEM_CLS}>
              <Pencil size={13} className="shrink-0 text-ink-muted" />
              <span>Chỉnh sửa &amp; Kéo thả menu</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                openConfigModal()
              }}
              className={CTX_ITEM_CLS}
            >
              <SlidersHorizontal size={13} className="shrink-0 text-ink-muted" />
              <span>Cài đặt menu &amp; nhóm...</span>
            </button>
          </div>
        )}

        {ctxMenu?.kind === 'group' && (
          <div className="flex flex-col gap-0.5">
            <div className="truncate px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
              Nhóm: {ctxMenu.groupName}
            </div>
            <button
              type="button"
              onClick={() => {
                const { groupId } = ctxMenu
                setCtxMenu(null)
                toggleGroupCollapsed(groupId)
              }}
              className={CTX_ITEM_CLS}
            >
              {ctxMenu.collapsed ? (
                <>
                  <ChevronDown size={13} className="shrink-0 text-ink-muted" />
                  <span>Mở rộng nhóm</span>
                </>
              ) : (
                <>
                  <ChevronRight size={13} className="shrink-0 text-ink-muted" />
                  <span>Thu gọn nhóm</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={async () => {
                const { groupId, groupName } = ctxMenu
                setCtxMenu(null)
                const nextName = await promptDialog('Đổi tên nhóm', groupName, 'Tên nhóm')
                if (nextName && nextName.trim()) {
                  renameGroup(groupId, nextName.trim())
                }
              }}
              className={CTX_ITEM_CLS}
            >
              <Pencil size={13} className="shrink-0 text-ink-muted" />
              <span>Đổi tên nhóm</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const { groupId, groupName } = ctxMenu
                setCtxMenu(null)
                toggleGroupHidden(groupId)
                toast(`Đã ẩn nhóm ${groupName}`)
              }}
              className={CTX_ITEM_CLS}
            >
              <EyeOff size={13} className="shrink-0 text-ink-muted" />
              <span>Ẩn nhóm</span>
            </button>

            <div className="my-1 h-px bg-line" />
            <button type="button" onClick={enterEditMode} className={CTX_ITEM_CLS}>
              <Pencil size={13} className="shrink-0 text-ink-muted" />
              <span>Chỉnh sửa &amp; Kéo thả menu</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                openConfigModal()
              }}
              className={CTX_ITEM_CLS}
            >
              <SlidersHorizontal size={13} className="shrink-0 text-ink-muted" />
              <span>Cài đặt menu &amp; nhóm...</span>
            </button>
          </div>
        )}
      </FloatingPopover>
    </aside>
  )
}
