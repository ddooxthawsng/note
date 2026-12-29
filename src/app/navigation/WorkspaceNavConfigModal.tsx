import { useMemo, useState, type DragEvent, type FormEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FolderPlus,
  GripVertical,
  LayoutDashboard,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { getPermittedToolIds, TOOLS_BY_ID } from './toolsRegistry'
import { FaroMark } from '@/shared/components/FaroLogo'
import {
  MAX_BAR_PINNED,
  MAX_GROUP_NAME_LENGTH,
  MAX_GROUPS,
  resolveVisibleWorkspace,
  type ToolId,
} from './workspaceNavModel'

type DragPayload =
  | { kind: 'group'; groupId: string }
  | { kind: 'tool'; toolId: ToolId; sourceGroupId: string }
  | { kind: 'pinned'; toolId: ToolId }
  | null

type DropTarget =
  | { kind: 'group'; groupId: string; position: 'before' | 'after' }
  | { kind: 'group-body'; groupId: string }
  | { kind: 'tool'; groupId: string; toolId: ToolId; position: 'before' | 'after' }
  | { kind: 'pinned-bar' }
  | { kind: 'pinned'; toolId: ToolId; position: 'before' | 'after' }
  | null

export default function WorkspaceNavConfigModal() {
  const { user } = useAuth()
  const config = useWorkspaceNavStore((s) => s.config)
  const configModalOpen = useWorkspaceNavStore((s) => s.configModalOpen)
  const closeConfigModal = useWorkspaceNavStore((s) => s.closeConfigModal)
  const toggleToolHidden = useWorkspaceNavStore((s) => s.toggleToolHidden)
  const toggleToolPinned = useWorkspaceNavStore((s) => s.toggleToolPinned)
  const toggleGroupHidden = useWorkspaceNavStore((s) => s.toggleGroupHidden)
  const createGroup = useWorkspaceNavStore((s) => s.createGroup)
  const renameGroup = useWorkspaceNavStore((s) => s.renameGroup)
  const deleteGroup = useWorkspaceNavStore((s) => s.deleteGroup)
  const moveToolToGroup = useWorkspaceNavStore((s) => s.moveToolToGroup)
  const moveGroup = useWorkspaceNavStore((s) => s.moveGroup)
  const reorderGroup = useWorkspaceNavStore((s) => s.reorderGroup)
  const moveToolInGroup = useWorkspaceNavStore((s) => s.moveToolInGroup)
  const reorderTool = useWorkspaceNavStore((s) => s.reorderTool)
  const pinToolAt = useWorkspaceNavStore((s) => s.pinToolAt)
  const reorderPinnedTool = useWorkspaceNavStore((s) => s.reorderPinnedTool)
  const setCompactCards = useWorkspaceNavStore((s) => s.setCompactCards)
  const setShowDashboardLink = useWorkspaceNavStore((s) => s.setShowDashboardLink)
  const resetConfig = useWorkspaceNavStore((s) => s.resetConfig)

  const [newGroupName, setNewGroupName] = useState('')
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [editingGroupName, setEditingGroupName] = useState('')
  const [dragPayload, setDragPayload] = useState<DragPayload>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget>(null)

  const permittedToolIds = useMemo(() => getPermittedToolIds(user), [user])
  const resolved = useMemo(
    () => resolveVisibleWorkspace(config, permittedToolIds),
    [config, permittedToolIds],
  )
  const hiddenSet = useMemo(() => new Set(config.hiddenToolIds), [config.hiddenToolIds])
  const pinnedSet = useMemo(() => new Set(config.pinnedToolIds), [config.pinnedToolIds])
  const showDashboardLink = config.showDashboardLink !== false

  const unpinnedVisibleTools = useMemo(
    () => resolved.allVisibleTools.filter((id) => !pinnedSet.has(id)),
    [resolved.allVisibleTools, pinnedSet],
  )

  const hiddenGroupIds = useMemo(
    () => new Set(config.groups.filter((g) => g.hidden).map((g) => g.id)),
    [config.groups],
  )

  const canCreateMoreGroups = config.groups.length < MAX_GROUPS
  const canDeleteGroups = config.groups.length > 1

  function clearDrag() {
    setDragPayload(null)
    setDropTarget(null)
  }

  function ensureToolPinAllowed(toolId: ToolId, sourceGroupId?: string): boolean {
    const parentGroupId =
      sourceGroupId ?? config.groups.find((g) => g.toolIds.includes(toolId))?.id
    if (parentGroupId && hiddenGroupIds.has(parentGroupId)) {
      toast.error('Hãy hiện nhóm trước khi ghim công cụ lên góc trên trái')
      return false
    }
    if (hiddenSet.has(toolId)) {
      toggleToolHidden(toolId)
    }
    return true
  }

  function handleCreateGroup(e: FormEvent) {
    e.preventDefault()
    const trimmed = newGroupName.trim()
    if (!trimmed) return
    if (!canCreateMoreGroups) {
      toast.error(`Tối đa ${MAX_GROUPS} nhóm`)
      return
    }
    createGroup(trimmed)
    setNewGroupName('')
    toast.success(`Đã tạo nhóm "${trimmed.slice(0, MAX_GROUP_NAME_LENGTH)}"`)
  }

  function startEditingGroup(groupId: string, currentName: string) {
    setEditingGroupId(groupId)
    setEditingGroupName(currentName)
  }

  function commitRenameGroup(groupId: string) {
    const trimmed = editingGroupName.trim()
    if (trimmed) {
      renameGroup(groupId, trimmed)
    }
    setEditingGroupId(null)
  }

  function handleReset() {
    resetConfig()
    setEditingGroupId(null)
    clearDrag()
    toast.success('Đã khôi phục bố cục mặc định')
  }

  function handlePinnedBarDragOver(e: DragEvent<HTMLDivElement>) {
    if (!dragPayload || (dragPayload.kind !== 'pinned' && dragPayload.kind !== 'tool')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropTarget({ kind: 'pinned-bar' })
  }

  function handlePinnedBarDrop(e: DragEvent<HTMLDivElement>) {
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

  function handlePinnedChipDragOver(e: DragEvent<HTMLDivElement>, targetToolId: ToolId) {
    if (!dragPayload || (dragPayload.kind !== 'pinned' && dragPayload.kind !== 'tool')) return
    if (dragPayload.toolId === targetToolId) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    setDropTarget({ kind: 'pinned', toolId: targetToolId, position })
  }

  function handlePinnedChipDrop(e: DragEvent<HTMLDivElement>, targetToolId: ToolId) {
    if (!dragPayload) return
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'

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
    } else if (dragPayload.kind === 'tool') {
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
    }
    clearDrag()
  }

  function handleToolDragOver(e: DragEvent<HTMLDivElement>, groupId: string, toolId: ToolId) {
    if (!dragPayload || dragPayload.kind !== 'tool' || dragPayload.toolId === toolId) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setDropTarget({ kind: 'tool', groupId, toolId, position })
  }

  function handleToolDrop(e: DragEvent<HTMLDivElement>, groupId: string, toolId: ToolId) {
    if (!dragPayload || dragPayload.kind !== 'tool') return
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload.toolId !== toolId) {
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      reorderTool(dragPayload.toolId, groupId, toolId, position)
    }
    clearDrag()
  }

  return (
    <Dialog
      open={configModalOpen}
      onOpenChange={(open) => {
        if (!open) {
          clearDrag()
          closeConfigModal()
        }
      }}
    >
      <DialogContent
        size="3xl"
        hideCloseButton
        className="max-h-[88dvh]"
        onEscapeKeyDown={(e) => {
          if (editingGroupId) {
            e.preventDefault()
            setEditingGroupId(null)
          }
        }}
      >
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold tracking-tight text-ink">
              Tùy chỉnh Dashboard &amp; Thanh menu trái
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs text-ink-muted">
              Kéo thả nhóm, công cụ hoặc ghim lối tắt lên thanh menu trái. Mọi thay đổi áp dụng tức thì.
            </DialogDescription>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-ink-body transition hover:bg-active"
            >
              <RotateCcw size={13} />
              Khôi phục mặc định
            </button>
            <button
              type="button"
              onClick={closeConfigModal}
              aria-label="Đóng"
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Top controls bar */}
        <div className="flex flex-col gap-3 border-b border-line bg-rail px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <form onSubmit={handleCreateGroup} className="flex min-w-0 flex-1 items-center gap-2">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                maxLength={MAX_GROUP_NAME_LENGTH}
                placeholder="Tên nhóm mới (VD: Dự án A)..."
                disabled={!canCreateMoreGroups}
                className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-3 py-1.5 text-xs sm:text-sm text-ink outline-none transition focus:border-accent disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={!newGroupName.trim() || !canCreateMoreGroups}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs sm:text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50"
              >
                <FolderPlus size={14} />
                Tạo nhóm
              </button>
            </form>

            <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs font-medium text-ink-body transition hover:border-accent/40">
              <Switch
                checked={config.compactCards}
                onCheckedChange={setCompactCards}
                aria-label="Thẻ gọn trên Dashboard"
              />
              <span>Thẻ gọn trên Dashboard</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-ink-muted">
            <span className="rounded-full bg-ground px-2 py-0.5">
              Đang hiện <strong className="text-ink">{resolved.allVisibleTools.length}</strong>/
              {permittedToolIds.size} công cụ
            </span>
            <span className="rounded-full bg-ground px-2 py-0.5">
              Đã ghim <strong className="text-accent-text">{resolved.pinnedTools.length}</strong>/{MAX_BAR_PINNED} góc trên trái
            </span>
            <span className="rounded-full bg-ground px-2 py-0.5">
              {config.groups.length}/{MAX_GROUPS} nhóm
            </span>
          </div>
        </div>

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {/* Top-Left Navbar Configurator Card */}
          <div
            onDragOver={handlePinnedBarDragOver}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDropTarget((prev) => (prev?.kind === 'pinned-bar' ? null : prev))
              }
            }}
            onDrop={handlePinnedBarDrop}
            className={cn(
              'rounded-xl border p-3 transition',
              dropTarget?.kind === 'pinned-bar' || dropTarget?.kind === 'pinned'
                ? 'border-accent bg-accent/5 ring-2 ring-accent/25'
                : 'border-accent/30 bg-accent/[0.04] /[0.06]',
            )}
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <Pin size={13} className="text-accent-text" />
                  <span>Thanh menu trái · Lối tắt ghim</span>
                </div>
                <p className="text-[11px] text-ink-muted">
                  Kéo thả chip để đổi thứ tự, hoặc kéo công cụ từ dưới lên đây để ghim (hiển thị tối đa {MAX_BAR_PINNED} lối tắt).
                </p>
              </div>

              <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-line bg-ground px-2.5 py-1 text-[11px] font-medium text-ink-body">
                <Switch
                  checked={showDashboardLink}
                  onCheckedChange={setShowDashboardLink}
                  aria-label="Hiện nút Dashboard trên thanh menu"
                />
                <span>Hiện Dashboard</span>
              </label>
            </div>

            <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-line bg-ground p-2">
              {/* Brand anchor preview */}
              <span className="inline-flex select-none items-center gap-1.5 rounded-md px-1.5 py-1 font-display text-sm font-semibold tracking-[0.08em] text-ink-muted opacity-85">
                <FaroMark size={20} />
                FARO
              </span>

              <span className="mx-0.5 h-4 w-px bg-line dark:bg-gray-700" aria-hidden="true" />

              {/* Dashboard link toggleable chip */}
              <button
                type="button"
                onClick={() => setShowDashboardLink(!showDashboardLink)}
                title={showDashboardLink ? 'Bấm để ẩn nút Dashboard khỏi góc trên trái' : 'Bấm để hiện nút Dashboard ở góc trên trái'}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition',
                  showDashboardLink
                    ? 'border-line bg-panel text-ink hover:border-accent/50'
                    : 'border-dashed border-line bg-transparent text-ink-muted line-through opacity-60 hover:opacity-100',
                )}
              >
                <LayoutDashboard size={13} className={showDashboardLink ? 'text-accent-text' : ''} />
                <span>Dashboard</span>
              </button>

              {/* Draggable pinned shortcuts */}
              {resolved.pinnedTools.map((toolId, idx) => {
                const tool = TOOLS_BY_ID[toolId]
                if (!tool) return null
                const Icon = tool.icon
                const isDragging = dragPayload?.kind === 'pinned' && dragPayload.toolId === toolId
                const isOverflow = idx >= MAX_BAR_PINNED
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
                    key={toolId}
                    draggable
                    onDragStart={(e) => {
                      e.stopPropagation()
                      e.dataTransfer.effectAllowed = 'move'
                      e.dataTransfer.setData('text/plain', toolId)
                      setDragPayload({ kind: 'pinned', toolId })
                    }}
                    onDragEnd={clearDrag}
                    onDragOver={(e) => handlePinnedChipDragOver(e, toolId)}
                    onDrop={(e) => handlePinnedChipDrop(e, toolId)}
                    className={cn(
                      'relative inline-flex cursor-grab items-center gap-1 rounded-lg border border-accent/35 bg-accent/10 px-2 py-1 text-xs font-medium text-accent-text transition active:cursor-grabbing',
                      isDragging && 'opacity-40',
                      isOverflow && 'opacity-60',
                    )}
                  >
                    {dropBefore && (
                      <span className="pointer-events-none absolute -left-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-accent" />
                    )}
                    {dropAfter && (
                      <span className="pointer-events-none absolute -right-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-accent" />
                    )}
                    <GripVertical size={12} className="shrink-0 opacity-60" />
                    <Icon size={13} className="shrink-0" />
                    <span className="whitespace-nowrap">{tool.desktopLabel}</span>
                    {isOverflow && (
                      <span className="rounded bg-ground px-1 text-[9px] text-ink-muted">
                        &gt;{MAX_BAR_PINNED}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleToolPinned(toolId)}
                      aria-label={`Bỏ ghim ${tool.title}`}
                      title={`Bỏ ghim ${tool.title}`}
                      className="ml-0.5 rounded p-0.5 hover:bg-accent/20"
                    >
                      <X size={11} />
                    </button>
                  </div>
                )
              })}

              {resolved.pinnedTools.length === 0 && (
                <span className="px-1.5 text-[11px] italic text-ink-muted">
                  Chưa ghim lối tắt — kéo công cụ từ dưới lên đây
                </span>
              )}

              {/* Quick Add pinned shortcut via Radix DropdownMenu */}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    disabled={unpinnedVisibleTools.length === 0}
                    className="inline-flex items-center gap-1 rounded-lg border border-dashed border-accent/40 bg-ground px-2 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Plus size={12} />
                    <span>Ghim thêm</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-[200px]">
                  <DropdownMenuLabel>Thêm lối tắt góc trên trái</DropdownMenuLabel>
                  {unpinnedVisibleTools.map((toolId) => {
                    const tool = TOOLS_BY_ID[toolId]
                    if (!tool) return null
                    const Icon = tool.icon
                    return (
                      <DropdownMenuItem
                        key={toolId}
                        onSelect={() => pinToolAt(toolId)}
                        className="gap-2 py-1.5 text-xs"
                      >
                        <Icon size={14} className="shrink-0 text-accent-text" />
                        <span className="truncate">{tool.title}</span>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Groups list (draggable groups & tools) */}
          {config.groups.map((group, groupIdx) => {
            const permittedToolsInGroup = group.toolIds.filter((id) => permittedToolIds.has(id))
            const isEditing = editingGroupId === group.id
            const isGroupHidden = Boolean(group.hidden)
            const isDraggingGroup = dragPayload?.kind === 'group' && dragPayload.groupId === group.id
            const isGroupDropBefore =
              dropTarget?.kind === 'group' &&
              dropTarget.groupId === group.id &&
              dropTarget.position === 'before'
            const isGroupDropAfter =
              dropTarget?.kind === 'group' &&
              dropTarget.groupId === group.id &&
              dropTarget.position === 'after'
            const isGroupBodyDrop =
              dropTarget?.kind === 'group-body' && dropTarget.groupId === group.id

            return (
              <div
                key={group.id}
                onDragOver={(e) => handleGroupDragOver(e, group.id)}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDropTarget((prev) =>
                      prev &&
                      ((prev.kind === 'group' && prev.groupId === group.id) ||
                        (prev.kind === 'group-body' && prev.groupId === group.id))
                        ? null
                        : prev,
                    )
                  }
                }}
                onDrop={(e) => handleGroupDrop(e, group.id)}
                className={cn(
                  'relative rounded-xl border transition',
                  isGroupHidden
                    ? 'border-line bg-rail opacity-75'
                    : 'border-line bg-panel',
                  isDraggingGroup && 'opacity-45',
                  isGroupBodyDrop && 'border-accent ring-2 ring-accent/30',
                )}
              >
                {isGroupDropBefore && (
                  <span className="pointer-events-none absolute -top-1.5 left-2 right-2 h-0.5 rounded-full bg-accent" />
                )}
                {isGroupDropAfter && (
                  <span className="pointer-events-none absolute -bottom-1.5 left-2 right-2 h-0.5 rounded-full bg-accent" />
                )}

                {/* Group Header */}
                <div
                  draggable={!isEditing}
                  onDragStart={(e) => {
                    if (isEditing) return
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', group.id)
                    setDragPayload({ kind: 'group', groupId: group.id })
                  }}
                  onDragEnd={clearDrag}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2',
                    !isEditing && 'cursor-grab active:cursor-grabbing',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <GripVertical
                      size={15}
                      className="shrink-0 text-ink-muted/70"
                      aria-hidden="true"
                    />
                    <div className="flex items-center">
                      <button
                        type="button"
                        onClick={() => moveGroup(group.id, 'up')}
                        disabled={groupIdx === 0}
                        title="Đưa nhóm lên"
                        aria-label="Đưa nhóm lên"
                        className="rounded p-1 text-ink-muted transition hover:bg-ground hover:text-ink disabled:opacity-30"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveGroup(group.id, 'down')}
                        disabled={groupIdx === config.groups.length - 1}
                        title="Đưa nhóm xuống"
                        aria-label="Đưa nhóm xuống"
                        className="rounded p-1 text-ink-muted transition hover:bg-ground hover:text-ink disabled:opacity-30"
                      >
                        <ArrowDown size={13} />
                      </button>
                    </div>

                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          commitRenameGroup(group.id)
                        }}
                        className="flex min-w-0 flex-1 items-center gap-1.5"
                      >
                        <input
                          autoFocus
                          type="text"
                          value={editingGroupName}
                          onChange={(e) => setEditingGroupName(e.target.value)}
                          maxLength={MAX_GROUP_NAME_LENGTH}
                          className="min-w-0 flex-1 rounded-md border border-accent bg-ground px-2 py-1 text-xs font-semibold text-ink outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Lưu tên nhóm"
                          className="rounded-md bg-accent p-1 text-white hover:bg-accent-hover"
                        >
                          <Check size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingGroupId(null)}
                          aria-label="Hủy đổi tên"
                          className="rounded-md p-1 text-ink-muted hover:bg-ground"
                        >
                          <X size={13} />
                        </button>
                      </form>
                    ) : (
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'truncate text-sm font-semibold text-ink',
                            isGroupHidden && 'line-through opacity-70',
                          )}
                        >
                          {group.name}
                        </span>
                        <span className="shrink-0 rounded-full bg-ground px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                          {permittedToolsInGroup.length}
                        </span>
                        {isGroupHidden && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                            Đang ẩn
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => startEditingGroup(group.id, group.name)}
                        title="Đổi tên nhóm"
                        aria-label={`Đổi tên nhóm ${group.name}`}
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-ground hover:text-ink"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleGroupHidden(group.id)}
                        title={isGroupHidden ? 'Hiện cả nhóm' : 'Ẩn cả nhóm'}
                        aria-label={isGroupHidden ? `Hiện nhóm ${group.name}` : `Ẩn nhóm ${group.name}`}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition',
                          isGroupHidden
                            ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                            : 'text-ink-muted hover:bg-ground hover:text-ink',
                        )}
                      >
                        {isGroupHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                        <span className="hidden sm:inline">{isGroupHidden ? 'Hiện' : 'Ẩn nhóm'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteGroup(group.id)}
                        disabled={!canDeleteGroups}
                        title={
                          canDeleteGroups
                            ? 'Xóa nhóm (công cụ bên trong sẽ chuyển sang nhóm đầu tiên)'
                            : 'Cần giữ ít nhất 1 nhóm'
                        }
                        aria-label={`Xóa nhóm ${group.name}`}
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-status-err/10 hover:text-status-err disabled:opacity-30"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Group tools list */}
                <div className="divide-y divide-line ">
                  {permittedToolsInGroup.length === 0 ? (
                    <div
                      className={cn(
                        'px-4 py-4 text-center text-xs italic text-ink-muted transition',
                        isGroupBodyDrop && 'bg-accent/5 text-accent-text',
                      )}
                    >
                      Nhóm trống — kéo thả công cụ vào đây
                    </div>
                  ) : (
                    permittedToolsInGroup.map((toolId, toolIdx) => {
                      const tool = TOOLS_BY_ID[toolId]
                      if (!tool) return null
                      const Icon = tool.icon
                      const isToolHidden = hiddenSet.has(toolId)
                      const effectivelyHidden = isGroupHidden || isToolHidden
                      const isPinned = pinnedSet.has(toolId)
                      const isDraggingTool =
                        dragPayload?.kind === 'tool' && dragPayload.toolId === toolId
                      const isToolDropBefore =
                        dropTarget?.kind === 'tool' &&
                        dropTarget.groupId === group.id &&
                        dropTarget.toolId === toolId &&
                        dropTarget.position === 'before'
                      const isToolDropAfter =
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
                          className={cn(
                            'relative flex flex-wrap items-center justify-between gap-2 px-3 py-2 transition cursor-grab active:cursor-grabbing',
                            effectivelyHidden && 'opacity-55',
                            isDraggingTool && 'opacity-35 bg-accent/5',
                          )}
                        >
                          {isToolDropBefore && (
                            <span className="pointer-events-none absolute top-0 left-2 right-2 h-0.5 rounded-full bg-accent" />
                          )}
                          {isToolDropAfter && (
                            <span className="pointer-events-none absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-accent" />
                          )}

                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <GripVertical
                              size={14}
                              className="shrink-0 text-ink-muted/60"
                              aria-hidden="true"
                            />
                            <div className="flex shrink-0 items-center gap-0.5 sm:flex-col sm:gap-0">
                              <button
                                type="button"
                                onClick={() => moveToolInGroup(group.id, toolId, 'up')}
                                disabled={toolIdx === 0}
                                title="Lên"
                                aria-label={`Đưa ${tool.title} lên`}
                                className="flex h-8 w-8 items-center justify-center rounded text-ink-muted hover:text-ink disabled:opacity-25 sm:h-4 sm:w-5"
                              >
                                <ChevronUp size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveToolInGroup(group.id, toolId, 'down')}
                                disabled={toolIdx === permittedToolsInGroup.length - 1}
                                title="Xuống"
                                aria-label={`Đưa ${tool.title} xuống`}
                                className="flex h-8 w-8 items-center justify-center rounded text-ink-muted hover:text-ink disabled:opacity-25 sm:h-4 sm:w-5"
                              >
                                <ChevronDown size={13} />
                              </button>
                            </div>

                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
                              <Icon size={15} />
                            </span>

                            <div className="min-w-0">
                              <div
                                className={cn(
                                  'truncate text-xs sm:text-sm font-medium text-ink',
                                  effectivelyHidden && 'line-through',
                                )}
                              >
                                {tool.title}
                              </div>
                              <div className="truncate text-[11px] text-ink-muted">
                                {tool.desktopLabel}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <Select
                              value={group.id}
                              onValueChange={(targetGroupId) => moveToolToGroup(toolId, targetGroupId)}
                            >
                              <SelectTrigger
                                size="xs"
                                aria-label={`Chuyển nhóm cho ${tool.title}`}
                                title="Chuyển sang nhóm khác"
                                className="max-w-[140px]"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {config.groups.map((targetGroup) => (
                                  <SelectItem key={targetGroup.id} value={targetGroup.id}>
                                    {targetGroup.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>

                            <button
                              type="button"
                              onClick={() => toggleToolPinned(toolId)}
                              disabled={effectivelyHidden}
                              title={
                                effectivelyHidden
                                  ? 'Hiện công cụ trước khi ghim lên menu'
                                  : isPinned
                                    ? 'Bỏ ghim khỏi thanh menu'
                                    : 'Ghim lối tắt lên thanh menu'
                              }
                              aria-label={isPinned ? `Bỏ ghim ${tool.title}` : `Ghim ${tool.title}`}
                              className={cn(
                                'rounded-lg p-1.5 transition disabled:opacity-30',
                                isPinned && !effectivelyHidden
                                  ? 'bg-accent/15 text-accent-text hover:bg-accent/25'
                                  : 'text-ink-muted hover:bg-ground hover:text-ink',
                              )}
                            >
                              <Pin size={13} className={cn(isPinned && !effectivelyHidden && 'fill-current')} />
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleToolHidden(toolId)}
                              title={isToolHidden ? 'Hiện công cụ' : 'Ẩn công cụ'}
                              aria-label={isToolHidden ? `Hiện ${tool.title}` : `Ẩn ${tool.title}`}
                              className={cn(
                                'rounded-lg p-1.5 transition',
                                isToolHidden
                                  ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                                  : 'text-ink-muted hover:bg-ground hover:text-ink',
                              )}
                            >
                              {isToolHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-rail px-5 py-3">
          <span className="text-[11px] text-ink-muted">
            Áp dụng tức thì cho cả Dashboard &amp; thanh menu (lưu riêng theo tài khoản trên trình duyệt).
          </span>
          <button
            type="button"
            onClick={closeConfigModal}
            className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-white shadow-sm transition hover:bg-accent-hover active:scale-95"
          >
            Xong
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
