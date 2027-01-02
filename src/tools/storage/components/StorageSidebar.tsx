import { useState, type DragEvent } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  Edit3,
  Folder,
  FolderOpen,
  FolderPlus,
  GitMerge,
  HardDrive,
  Laptop,
  Layers,
  Lock,
  MoreHorizontal,
  Plus,
  Settings,
  Star,
  Tag,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { formatBytes } from '@/shared/utils/format'
import type {
  StorageDriveViewMode,
  StorageFolder,
  StorageMachineSummary,
  StorageQuota,
} from '../types'

interface StorageSidebarProps {
  activeView: StorageDriveViewMode
  selectedFolderId: string | null
  storageScope: 'all' | 'manual' | 'sync'
  selectedMachineId: string | null
  currentMachineId: string
  currentMachineName: string
  machines: StorageMachineSummary[]
  folders: StorageFolder[]
  expandedFolderIds: Set<string>
  quota: StorageQuota
  canUpload: boolean
  counts: {
    all: number
    recent: number
    starred: number
    trash: number
  }
  fileCountByFolder: Map<string, number>
  tagCounts?: Array<{ tag: string; count: number }>
  activeTag?: string | null
  onSelectTag?: (tag: string) => void
  onOpenFolderInNewTab?: (folder: StorageFolder) => void
  mobileOpen: boolean
  onCloseMobile: () => void
  onSelectScope: (scope: 'all' | 'manual' | 'sync', machineId?: string | null) => void
  onMergeMachine?: (machineId: string, machineName: string) => void
  onSelectView: (view: StorageDriveViewMode, folderId?: string | null) => void
  onToggleExpandFolder: (folderId: string) => void
  onTriggerUpload: () => void
  onRequestCreateFolder: (parentId: string | null) => void
  onRequestRenameFolder: (folder: StorageFolder) => void
  onDeleteFolder: (folder: StorageFolder) => void
  onDropFilesToFolder: (fileIds: string[], targetFolderId: string | null) => void
  onOpenSettings: () => void
}

interface FolderNodeRow {
  folder: StorageFolder
  depth: number
  hasChildren: boolean
}

export default function StorageSidebar({
  activeView,
  selectedFolderId,
  storageScope,
  selectedMachineId,
  currentMachineId,
  currentMachineName,
  machines,
  folders,
  expandedFolderIds,
  quota,
  canUpload,
  counts,
  fileCountByFolder,
  tagCounts = [],
  activeTag = null,
  onSelectTag,
  onOpenFolderInNewTab,
  mobileOpen,
  onCloseMobile,
  onSelectScope,
  onMergeMachine,
  onSelectView,
  onToggleExpandFolder,
  onTriggerUpload,
  onRequestCreateFolder,
  onRequestRenameFolder,
  onDeleteFolder,
  onDropFilesToFolder,
  onOpenSettings,
}: StorageSidebarProps) {
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [dragTargetFolderId, setDragTargetFolderId] = useState<string | null | 'none'>('none')
  const [folderCtxMenu, setFolderCtxMenu] = useState<{
    folder: StorageFolder
    x: number
    y: number
  } | null>(null)

  const folderById = new Map<string, StorageFolder>()
  for (const folder of folders) {
    folderById.set(folder.id, folder)
  }

  const childrenByParent = new Map<string | null, StorageFolder[]>()
  for (const folder of folders) {
    const key = folder.parentId && folderById.has(folder.parentId) ? folder.parentId : null
    const list = childrenByParent.get(key) ?? []
    list.push(folder)
    childrenByParent.set(key, list)
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  }

  const visibleFolderRows: FolderNodeRow[] = []
  const visited = new Set<string>()
  const walk = (parentId: string | null, depth: number) => {
    const children = childrenByParent.get(parentId) ?? []
    for (const child of children) {
      if (visited.has(child.id)) continue
      visited.add(child.id)
      const grandChildren = childrenByParent.get(child.id) ?? []
      visibleFolderRows.push({
        folder: child,
        depth,
        hasChildren: grandChildren.length > 0,
      })
      if (expandedFolderIds.has(child.id)) {
        walk(child.id, depth + 1)
      }
    }
  }
  walk(null, 0)

  const clampedPercent = Math.min(100, Math.max(0, Math.round(quota.usedPercent)))
  const progressBarClass =
    clampedPercent >= 95
      ? 'bg-status-err'
      : clampedPercent >= 80
        ? 'bg-status-warn'
        : 'bg-accent'

  function handleFolderDragOver(e: DragEvent<HTMLElement>, targetId: string | null) {
    if (!canUpload) return
    if (!e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragTargetFolderId(targetId)
  }

  function handleFolderDrop(e: DragEvent<HTMLElement>, targetId: string | null) {
    setDragTargetFolderId('none')
    if (!canUpload) return
    const rawIds = e.dataTransfer.getData('application/x-storage-file-ids')
    if (!rawIds) return
    e.preventDefault()
    try {
      const ids = JSON.parse(rawIds) as string[]
      if (Array.isArray(ids) && ids.length > 0) {
        onDropFilesToFolder(ids, targetId)
      }
    } catch {
      // Ignore malformed drag payload
    }
  }

  const navItems: Array<{
    key: StorageDriveViewMode
    label: string
    icon: typeof HardDrive
    count: number
  }> = [
    { key: 'all', label: 'Kho của tôi', icon: HardDrive, count: counts.all },
    { key: 'recent', label: 'Gần đây', icon: Clock, count: counts.recent },
    { key: 'starred', label: 'Gắn sao', icon: Star, count: counts.starred },
    { key: 'trash', label: 'Thùng rác', icon: Trash2, count: counts.trash },
  ]

  const sidebarContent = (
    <div className="flex flex-col gap-4">
      <div className="space-y-4">
        {/* + Mới Action Button & Dropdown */}
        <DropdownMenu modal={false} open={newMenuOpen && canUpload} onOpenChange={(next) => canUpload && setNewMenuOpen(next)}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={!canUpload}
              title={canUpload ? 'Tạo mới hoặc tải tệp lên' : 'Tài khoản chỉ có quyền xem & tải'}
              className={cn(
                'flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-semibold shadow-sm transition',
                canUpload
                  ? 'bg-accent text-white hover:bg-accent-hover'
                  : 'cursor-not-allowed border border-line bg-panel text-ink-muted',
              )}
            >
              {canUpload ? <Plus size={18} /> : <Lock size={16} />}
              <span>+ Mới</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[216px]">
            <DropdownMenuItem
              onSelect={() => {
                onTriggerUpload()
                onCloseMobile()
              }}
              className="min-h-[40px] gap-2.5 px-3 py-2 text-sm text-ink"
            >
              <UploadCloud size={16} className="text-accent-text" />
              <span>Tải tệp lên</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                onRequestCreateFolder(activeView === 'all' ? selectedFolderId : null)
                onCloseMobile()
              }}
              className="min-h-[40px] gap-2.5 px-3 py-2 text-sm text-ink"
            >
              <FolderPlus size={16} className="text-status-ok" />
              <span>Tạo thư mục mới</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Drive Views */}
        <nav className="space-y-1" aria-label="Điều hướng Drive">
          {navItems.map((item) => {
            const Icon = item.icon
            const isActive =
              activeView === item.key && (item.key !== 'all' || selectedFolderId === null)
            const isRootDropTarget = item.key === 'all' && dragTargetFolderId === null

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  onSelectView(item.key, null)
                  onCloseMobile()
                }}
                onDragOver={
                  item.key === 'all' ? (e) => handleFolderDragOver(e, null) : undefined
                }
                onDragLeave={
                  item.key === 'all' ? () => setDragTargetFolderId('none') : undefined
                }
                onDrop={item.key === 'all' ? (e) => handleFolderDrop(e, null) : undefined}
                className={cn(
                  'flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition',
                  isActive
                    ? 'bg-accent/15 font-semibold text-accent-text'
                    : 'text-ink-body hover:bg-panel',
                  isRootDropTarget && 'ring-2 ring-accent bg-accent/10',
                )}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    size={16}
                    className={cn(
                      'shrink-0',
                      item.key === 'starred' && isActive ? 'text-status-warn' : '',
                      item.key === 'trash' && isActive ? 'text-status-err' : '',
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                <span className="shrink-0 rounded-full bg-ground px-2 py-0.5 text-xs text-ink-muted">
                  {item.count}
                </span>
              </button>
            )
          })}
        </nav>

        {/* Scope Separation: Manual Uploads vs Per-Machine Sync */}
        <div className="border-t border-line pt-3">
          <div className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Phân tách Upload &amp; Máy tính
          </div>
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                onSelectScope('all', null)
                onCloseMobile()
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition',
                storageScope === 'all'
                  ? 'bg-accent/15 font-semibold text-accent-text'
                  : 'text-ink-body hover:bg-panel',
              )}
            >
              <Layers size={14} className="shrink-0" />
              <span>Tất cả tệp</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onSelectScope('manual', null)
                onCloseMobile()
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition',
                storageScope === 'manual'
                  ? 'bg-accent/15 font-semibold text-accent-text'
                  : 'text-ink-body hover:bg-panel',
              )}
            >
              <UploadCloud size={14} className="shrink-0" />
              <span>Upload riêng (Thủ công)</span>
            </button>
            {[
              ...(machines.some((m) => m.machineId === currentMachineId)
                ? machines
                : [
                    {
                      machineId: currentMachineId,
                      machineName: currentMachineName,
                      fileCount: 0,
                      totalBytes: 0,
                      lastUpdatedAt: 0,
                    },
                    ...machines,
                  ]),
            ].map((m) => {
              const isSelectedMachine =
                storageScope === 'sync' && selectedMachineId === m.machineId
              const isThisPc = m.machineId === currentMachineId
              return (
                <div
                  key={m.machineId}
                  className={cn(
                    'group flex w-full items-center gap-1 rounded-xl pr-1 transition',
                    isSelectedMachine
                      ? 'bg-status-ok/15 font-semibold text-status-ok'
                      : 'text-ink-body hover:bg-panel',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectScope('sync', m.machineId)
                      onCloseMobile()
                    }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-1.5 px-2.5 py-1.5 text-left text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      <Laptop size={14} className="shrink-0" />
                      <span className="truncate">{m.machineName}</span>
                    </span>
                    <span className="shrink-0 text-[10px] opacity-80">
                      {isThisPc ? 'Máy này' : m.fileCount}
                    </span>
                  </button>
                  {canUpload && onMergeMachine && m.fileCount > 0 && (
                    <button
                      type="button"
                      title={`Gộp "${m.machineName}" vào Kho chung`}
                      onClick={() => onMergeMachine(m.machineId, m.machineName)}
                      className="rounded-lg p-1 text-ink-muted opacity-100 transition hover:bg-ground hover:text-accent-text sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      <GitMerge size={12} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Nested Folder Tree */}
        <div className="border-t border-line pt-3">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Thư mục
            </span>
            {canUpload && (
              <button
                type="button"
                title="Tạo thư mục mới"
                onClick={() => onRequestCreateFolder(activeView === 'all' ? selectedFolderId : null)}
                className="rounded-lg p-1 text-ink-muted transition hover:bg-panel hover:text-accent-text"
              >
                <FolderPlus size={14} />
              </button>
            )}
          </div>

          {visibleFolderRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-3 py-3 text-center text-xs text-ink-muted">
              Chưa có thư mục nào
            </div>
          ) : (
            <div className="max-h-72 space-y-0.5 overflow-y-auto pr-0.5">
              {visibleFolderRows.map(({ folder, depth, hasChildren }) => {
                const isSelected = activeView === 'all' && selectedFolderId === folder.id
                const isExpanded = expandedFolderIds.has(folder.id)
                const count = fileCountByFolder.get(folder.id) ?? 0
                const isDropTarget = dragTargetFolderId === folder.id

                return (
                  <div
                    key={folder.id}
                    onDragOver={(e) => handleFolderDragOver(e, folder.id)}
                    onDragLeave={() => setDragTargetFolderId('none')}
                    onDrop={(e) => handleFolderDrop(e, folder.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setFolderCtxMenu({ folder, x: e.clientX, y: e.clientY })
                    }}
                    className={cn(
                      'group flex min-h-[38px] items-center gap-1 rounded-xl pr-1 transition',
                      isSelected
                        ? 'bg-accent/15 text-accent-text'
                        : 'text-ink-body hover:bg-panel',
                      isDropTarget && 'ring-2 ring-accent bg-accent/10',
                    )}
                    style={{ paddingLeft: `${Math.min(depth, 4) * 12 + 4}px` }}
                  >
                    <button
                      type="button"
                      aria-label={isExpanded ? 'Thu gọn thư mục' : 'Mở rộng thư mục'}
                      onClick={() => onToggleExpandFolder(folder.id)}
                      className={cn(
                        'flex h-7 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:text-ink',
                        !hasChildren && 'invisible',
                      )}
                    >
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSelectView('all', folder.id)
                        onCloseMobile()
                      }}
                      className="flex min-h-[34px] flex-1 items-center justify-between gap-1.5 overflow-hidden py-1 text-left text-xs sm:text-sm"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {isSelected ? (
                          <FolderOpen size={15} className="shrink-0 text-accent-text" />
                        ) : (
                          <Folder size={15} className="shrink-0 text-ink-muted" />
                        )}
                        <span className={cn('truncate', isSelected && 'font-semibold')}>
                          {folder.name}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-ink-muted">{count}</span>
                    </button>

                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          aria-label={`Tùy chọn thư mục ${folder.name}`}
                          onClick={(e) => e.stopPropagation()}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted opacity-100 transition hover:bg-ground hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                        >
                          <MoreHorizontal size={13} />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-[180px]">
                        <DropdownMenuItem
                          onSelect={() => {
                            onSelectView('all', folder.id)
                            onCloseMobile()
                          }}
                        >
                          <FolderOpen size={13} className="text-ink-muted" />
                          <span>Mở thư mục</span>
                        </DropdownMenuItem>
                        {onOpenFolderInNewTab && (
                          <DropdownMenuItem
                            onSelect={() => {
                              onOpenFolderInNewTab(folder)
                              onCloseMobile()
                            }}
                          >
                            <Plus size={13} className="text-ink-muted" />
                            <span>Mở trong tab mới</span>
                          </DropdownMenuItem>
                        )}
                        {canUpload && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => onRequestCreateFolder(folder.id)}>
                              <FolderPlus size={13} className="text-ink-muted" />
                              <span>Tạo thư mục con</span>
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => onRequestRenameFolder(folder)}>
                              <Edit3 size={13} className="text-ink-muted" />
                              <span>Đổi tên...</span>
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-status-err data-[highlighted]:bg-status-err/10 data-[highlighted]:text-status-err"
                              onSelect={() => onDeleteFolder(folder)}
                            >
                              <Trash2 size={13} />
                              <span>Xóa thư mục...</span>
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Tags Filter Section */}
        {tagCounts.length > 0 && onSelectTag && (
          <div className="border-t border-line pt-3">
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">
              <Tag size={12} />
              <span>Nhãn (Tags)</span>
            </div>
            <div className="flex flex-wrap gap-1.5 px-0.5">
              {tagCounts.map(({ tag, count }) => {
                const isActive = activeTag?.toLowerCase() === tag.toLowerCase()
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      onSelectTag(tag)
                      onCloseMobile()
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition',
                      isActive
                        ? 'border-accent/40 bg-accent/15 font-semibold text-accent-text'
                        : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-accent-text',
                    )}
                  >
                    <span className="truncate max-w-[110px]">#{tag}</span>
                    <span className="font-mono text-[10px] opacity-75">{count}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {/* Compact Storage Quota Meter */}
      <div className="rounded-xl border border-line bg-ground p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink">Bộ nhớ</span>
          <span
            className={cn(
              'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase',
              quota.backend === 'r2'
                ? 'bg-status-ok/15 text-status-ok'
                : 'bg-status-warn/15 text-status-warn',
            )}
          >
            <Cloud size={10} />
            {quota.backend === 'r2' ? 'R2' : 'D1'}
          </span>
        </div>

        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-active">
          <div
            className={cn('h-full rounded-full transition-all duration-500', progressBarClass)}
            style={{ width: `${clampedPercent}%` }}
          />
        </div>

        <div className="mt-2 space-y-0.5 text-[11px] text-ink-muted">
          <div className="flex items-center justify-between gap-2">
            <span>Của bạn:</span>
            <span className="font-mono font-medium text-ink">
              {formatBytes(quota.userUsedBytes ?? quota.usedBytes)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Hệ thống:</span>
            <span className="font-mono">
              {formatBytes(quota.usedBytes)} / {formatBytes(quota.limitBytes)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Còn lại:</span>
            <span className="font-mono text-status-ok">
              {formatBytes(quota.remainingBytes)}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            onOpenSettings()
            onCloseMobile()
          }}
          className="mt-3 flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body transition hover:bg-panel"
        >
          <Settings size={13} className="text-accent-text" />
          <span>Cấu hình &amp; Đồng bộ</span>
        </button>
      </div>
    </div>
  )

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 rounded-2xl border border-line bg-rail p-3.5 shadow-sm lg:sticky lg:top-0 lg:flex lg:max-h-[calc(100dvh-9.5rem)] lg:flex-col lg:overflow-y-auto">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      <Sheet
        open={mobileOpen}
        onOpenChange={(open) => {
          if (!open) onCloseMobile()
        }}
      >
        <SheetContent side="left" hideCloseButton className="w-72 max-w-[85vw] p-4 lg:hidden">
          <div className="mb-3 flex items-center justify-between">
            <SheetTitle className="text-lg font-normal text-ink">
              Kho lưu trữ
            </SheetTitle>
            <button
              type="button"
              aria-label="Đóng thanh bên"
              onClick={onCloseMobile}
              className="rounded-lg p-1.5 text-ink-muted hover:bg-panel"
            >
              <X size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{sidebarContent}</div>
        </SheetContent>
      </Sheet>

      {/* Right-click context menu for sidebar custom folders */}
      <FloatingPopover
        open={Boolean(folderCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setFolderCtxMenu(null)
        }}
        point={folderCtxMenu ? { x: folderCtxMenu.x, y: folderCtxMenu.y } : null}
        modal={false}
        className="min-w-[184px] p-1"
      >
        {folderCtxMenu && (
          <div className="flex flex-col text-xs">
            <button
              type="button"
              onClick={() => {
                const target = folderCtxMenu.folder
                setFolderCtxMenu(null)
                onSelectView('all', target.id)
                onCloseMobile()
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <FolderOpen size={13} className="text-ink-muted" />
              <span>Mở thư mục</span>
            </button>
            {onOpenFolderInNewTab && (
              <button
                type="button"
                onClick={() => {
                  const target = folderCtxMenu.folder
                  setFolderCtxMenu(null)
                  onOpenFolderInNewTab(target)
                  onCloseMobile()
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Plus size={13} className="text-ink-muted" />
                <span>Mở trong tab mới</span>
              </button>
            )}
            {canUpload && (
              <>
                <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    const target = folderCtxMenu.folder
                    setFolderCtxMenu(null)
                    onCloseMobile()
                    onRequestCreateFolder(target.id)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <FolderPlus size={13} className="text-ink-muted" />
                  <span>Tạo thư mục con</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = folderCtxMenu.folder
                    setFolderCtxMenu(null)
                    onCloseMobile()
                    onRequestRenameFolder(target)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <Edit3 size={13} className="text-ink-muted" />
                  <span>Đổi tên...</span>
                </button>
                <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    const target = folderCtxMenu.folder
                    setFolderCtxMenu(null)
                    onDeleteFolder(target)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-status-err transition hover:bg-status-err/10"
                >
                  <Trash2 size={13} />
                  <span>Xóa thư mục...</span>
                </button>
              </>
            )}
          </div>
        )}
      </FloatingPopover>
    </>
  )
}
