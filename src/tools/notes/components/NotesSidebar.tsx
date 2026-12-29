import { useEffect, useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { ArrowDownUp, ChevronDown, ChevronRight, FileText, Folder, ListTodo, PanelLeftClose, PanelLeftOpen, Plus, Share2, Star, Trash2, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { Sheet, SheetContent, SheetTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'
import { createFolder, deleteFolder, updateFolderPosition, updateFolderShare } from '@/tools/notes/services/folderService'
import { createNote, updateNote } from '@/tools/notes/services/noteService'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { isHiddenBuildOnlyNote } from '@/tools/build/buildNoteParser'
import CollaboratorPicker from '@/tools/notes/components/CollaboratorPicker'
import ShareModal from '@/tools/notes/components/ShareModal'
import { computeFolderInsertOrder, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { collectDescendantFolderIds } from '@/tools/storage/selectionUtils'
import type { Folder as FolderType } from '@/tools/notes/types/folder'

const links = [
  { to: '/tools/notes', label: 'All Notes', icon: FileText, end: true },
  { to: '/tools/notes/favorites', label: 'Favorites', icon: Star, end: false },
  { to: '/tools/notes/tasks', label: 'Tasks', icon: ListTodo, end: false },
  { to: '/tools/notes/trash', label: 'Trash', icon: Trash2, end: false },
]

const EMPTY_FOLDERS: FolderType[] = []

export default function NotesSidebar({
  collapsed,
  onToggleCollapsed,
  mobileOpen = false,
  onCloseMobile,
}: {
  collapsed: boolean
  onToggleCollapsed: () => void
  mobileOpen?: boolean
  onCloseMobile?: () => void
}) {
  const { user } = useAuth()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const setContextMenu = useUiStore((s) => s.setContextMenu)
  const folders = useFolderStore((s) => s.folders)
  const addFolder = useFolderStore((s) => s.addFolder)
  const allNotes = useNoteStore((s) => s.notes)
  const notes = useMemo(() => allNotes.filter((n) => !isHiddenBuildOnlyNote(n)), [allNotes])
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null)
  const [folderReorderEnabled, setFolderReorderEnabled] = useState(false)
  const [folderDropTargetId, setFolderDropTargetId] = useState<string | null>(null)
  const savedCollapsedIds = useUserPrefsStore((s) => s.prefs.notes?.collapsedFolderIds)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(() =>
    new Set(Array.isArray(savedCollapsedIds) ? savedCollapsedIds : []),
  )
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid || !Array.isArray(savedCollapsedIds)) return
    setCollapsedFolderIds(new Set(savedCollapsedIds))
  }, [prefsHydratedUid, savedCollapsedIds, user?.uid])
  const [sharingFolderId, setSharingFolderId] = useState<string | null>(null)
  const sharingFolder: FolderType | undefined = folders.find((f) => f.id === sharingFolderId)

  async function handleNewNote() {
    if (!user) return
    try {
      const id = await createNote(user.uid)
      setEditingNoteId(id)
      toast.success('New note created!')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function handleNewFolder(parentId: string | null = null) {
    if (!user) return
    const name = await promptDialog('New Folder', 'Enter new folder name:')
    if (!name || !name.trim()) return
    try {
      const folder = await createFolder(user.uid, name.trim(), parentId, user.email)
      addFolder(folder)
      if (parentId) {
        setCollapsedFolderIds((ids) => {
          const next = new Set(ids)
          if (next.delete(parentId)) {
            useUserPrefsStore.getState().patchPrefs('notes', { collapsedFolderIds: Array.from(next) })
          }
          return next
        })
      }
      toast.success('Folder created!')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function handleDeleteFolder(e: React.MouseEvent, folderId: string, name: string) {
    e.preventDefault()
    e.stopPropagation()
    const descendantIds = collectDescendantFolderIds([folderId], folders)
    const subfolderCount = Math.max(0, descendantIds.size - 1)
    const nestedNoteCount = notes.filter(
      (n) => !n.isDeleted && n.folderId && descendantIds.has(n.folderId) && n.userId === user?.uid,
    ).length
    const parts: string[] = []
    if (subfolderCount > 0) parts.push(`${subfolderCount} thư mục con`)
    if (nestedNoteCount > 0) parts.push(`${nestedNoteCount} ghi chú bên trong (sẽ chuyển vào Thùng rác)`)
    const message =
      parts.length > 0
        ? `Thư mục "${name}" cùng ${parts.join(' và ')} sẽ bị xóa sạch.`
        : `Bạn có chắc muốn xóa thư mục trống "${name}"?`

    const confirmed = await confirmDialog(
      'Xóa thư mục',
      message,
      'Xóa thư mục',
    )
    if (!confirmed) return
    try {
      await deleteFolder(folderId)
      toast.success('Đã xóa thư mục và dọn sạch mục con!')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function handleNoteDrop(e: React.DragEvent, folderId: string, folderName: string) {
    e.preventDefault()
    setDragOverFolderId(null)
    const noteId = e.dataTransfer.getData('text/plain')
    if (!noteId) return
    const draggedNote = notes.find((n) => n.id === noteId)
    const targetFolder = folders.find((f) => f.id === folderId)
    if (!user || draggedNote?.userId !== user.uid || targetFolder?.userId !== user.uid) {
      toast.error('Chỉ chủ sở hữu mới có thể di chuyển ghi chú vào thư mục này.')
      return
    }
    try {
      await updateNote(noteId, { folderId })
      toast.success(`Note moved to "${folderName}"`)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  function folderOrder(folder: (typeof folders)[number]) {
    return folder.order ?? folder.createdAt ?? 0
  }

  function isDescendant(folderId: string, ancestorId: string) {
    let current = folders.find((folder) => folder.id === folderId)
    while (current?.parentId) {
      if (current.parentId === ancestorId) return true
      current = folders.find((folder) => folder.id === current?.parentId)
    }
    return false
  }

  async function handleFolderDrop(e: React.DragEvent, targetId: string) {
    e.preventDefault()
    e.stopPropagation()
    setFolderDropTargetId(null)
    if (!folderReorderEnabled) return

    const draggedId = e.dataTransfer.getData('application/x-folder-id')
    const dragged = folders.find((folder) => folder.id === draggedId)
    const target = folders.find((folder) => folder.id === targetId)
    if (
      !dragged ||
      !target ||
      dragged.userId !== user?.uid ||
      dragged.id === target.id ||
      isDescendant(target.id, dragged.id)
    ) {
      return
    }

    const rect = e.currentTarget.getBoundingClientRect()
    const after = e.clientY >= rect.top + rect.height / 2
    const siblings = folders
      .filter((folder) => folder.parentId === target.parentId && folder.id !== dragged.id)
      .sort((a, b) => folderOrder(a) - folderOrder(b))
    const targetIndex = siblings.findIndex((folder) => folder.id === target.id)
    if (targetIndex < 0) return

    const order = computeFolderInsertOrder(siblings.map(folderOrder), targetIndex, after, Date.now())

    try {
      await updateFolderPosition(dragged.id, target.parentId ?? null, order)
      toast.success('Folders reordered!')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const folderNoteCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (let i = 0; i < notes.length; i += 1) {
      const note = notes[i]
      if (!note.isDeleted && note.folderId) {
        counts.set(note.folderId, (counts.get(note.folderId) ?? 0) + 1)
      }
    }
    return counts
  }, [notes])

  const { rootFolders, childrenByParent } = useMemo(() => {
    const existingIds = new Set<string>()
    for (let i = 0; i < folders.length; i += 1) {
      existingIds.add(folders[i].id)
    }
    const roots: FolderType[] = []
    const byParent = new Map<string, FolderType[]>()
    for (let i = 0; i < folders.length; i += 1) {
      const folder = folders[i]
      if (!folder.parentId || !existingIds.has(folder.parentId)) {
        roots.push(folder)
      } else {
        const list = byParent.get(folder.parentId)
        if (list) list.push(folder)
        else byParent.set(folder.parentId, [folder])
      }
    }
    return { rootFolders: roots, childrenByParent: byParent }
  }, [folders])

  function renderFolder(folder: (typeof folders)[number], depth = 0): React.ReactNode {
    const children = childrenByParent.get(folder.id) ?? EMPTY_FOLDERS
    const collapsed = collapsedFolderIds.has(folder.id)
    const role = resolveAccessRole(folder.userId, folder.sharedWith, folder.sharedPermissions, user?.uid, user?.email)
    const isFolderOwner = role === 'owner'
    const isSharedFolder = (folder.sharedWith?.length ?? 0) > 0 || !isFolderOwner
    return (
      <div key={folder.id}>
        <div
          className={cn(
            'group flex items-center rounded-md text-sm text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
            dragOverFolderId === folder.id && 'border border-dashed border-primary bg-primary/5 animate-pulse',
            folderDropTargetId === folder.id && 'border-2 border-dashed border-primary bg-primary/5',
            folderReorderEnabled && isFolderOwner && 'cursor-grab',
          )}
          style={{ paddingLeft: `${depth * 14}px` }}
          draggable={folderReorderEnabled && isFolderOwner}
          onDragStart={(e) => {
            if (!folderReorderEnabled || !isFolderOwner) return
            e.dataTransfer.setData('application/x-folder-id', folder.id)
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragEnd={() => setFolderDropTargetId(null)}
          onDragOver={(e) => {
            const types = Array.from(e.dataTransfer.types)
            if (folderReorderEnabled && types.includes('application/x-folder-id')) {
              e.preventDefault()
              e.stopPropagation()
              setFolderDropTargetId(folder.id)
            } else if (!types.includes('application/x-folder-id')) {
              e.preventDefault()
              setDragOverFolderId(folder.id)
            }
          }}
          onDragLeave={() => {
            setDragOverFolderId(null)
            setFolderDropTargetId(null)
          }}
          onDrop={(e) => {
            if (e.dataTransfer.types.includes('application/x-folder-id')) {
              void handleFolderDrop(e, folder.id)
            } else {
              void handleNoteDrop(e, folder.id, folder.name)
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            setContextMenu({ x: e.clientX, y: e.clientY, type: 'folder', targetId: folder.id, data: folder })
          }}
        >
          <button
            type="button"
            onClick={() => setCollapsedFolderIds((ids) => {
              const next = new Set(ids)
              next.has(folder.id) ? next.delete(folder.id) : next.add(folder.id)
              useUserPrefsStore.getState().patchPrefs('notes', { collapsedFolderIds: Array.from(next) })
              return next
            })}
            aria-label={collapsed ? 'Expand folder' : 'Collapse folder'}
            className={cn('shrink-0 rounded p-1 text-ink-muted', children.length === 0 && 'invisible')}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
          <NavLink
            to={`/tools/notes/folder/${folder.id}`}
            onClick={() => onCloseMobile?.()}
            className={({ isActive }) => cn(
              'flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1.5',
              isActive && 'bg-primary/10 font-semibold text-primary dark:bg-primary/20 dark:text-primary',
            )}
          >
            <Folder size={16} className={cn('shrink-0 text-ink-muted', dragOverFolderId === folder.id && 'text-primary')} />
            <span className="truncate">{folder.name}</span>
            {isSharedFolder && (
              <span
                title={
                  isFolderOwner
                    ? `Đang chia sẻ với ${folder.sharedWith?.length ?? 0} người`
                    : role === 'edit'
                      ? 'Thư mục được chia sẻ (Chỉnh sửa)'
                      : 'Thư mục được chia sẻ (Chỉ xem)'
                }
                className="shrink-0"
              >
                <Users size={12} className="text-primary" aria-label="Shared folder" />
              </span>
            )}
          </NavLink>
          <span className="rounded-full bg-canvas-soft px-1.5 py-0.5 text-xs font-medium text-ink-muted dark:bg-dark-elevated">
            {folderNoteCounts.get(folder.id) ?? 0}
          </span>
          <button
            type="button"
            onClick={() => setSharingFolderId(folder.id)}
            aria-label={`Share folder ${folder.name}`}
            title={isFolderOwner ? 'Chia sẻ thư mục' : 'Xem thông tin chia sẻ'}
            className={cn(
              'rounded p-1 transition hover:text-primary',
              (folder.sharedWith?.length ?? 0) > 0
                ? 'text-primary opacity-100'
                : 'text-ink-muted opacity-100 md:opacity-0 md:group-hover:opacity-100',
            )}
          >
            <Share2 size={12} />
          </button>
          {isFolderOwner && (
            <>
              <button
                type="button"
                onClick={() => handleNewFolder(folder.id)}
                aria-label={`Add subfolder to ${folder.name}`}
                title="Add subfolder"
                className="rounded p-1 text-ink-muted opacity-70 transition hover:text-primary hover:opacity-100"
              >
                <Plus size={12} />
              </button>
              <button
                type="button"
                onClick={(e) => handleDeleteFolder(e, folder.id, folder.name)}
                aria-label="Delete folder"
                className="rounded p-1 text-ink-muted opacity-100 transition hover:text-error md:opacity-0 md:group-hover:opacity-100"
              >
                <Trash2 size={12} />
              </button>
            </>
          )}
        </div>
        {!collapsed && children.map((child) => renderFolder(child, depth + 1))}
      </div>
    )
  }

  const renderSidebarContent = (isMobile: boolean) => {
    const showExpanded = isMobile || !collapsed
    return (
      <>
        <div className="mb-3 flex items-center justify-between gap-2">
          {showExpanded && <span className="px-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">Menu</span>}
          {isMobile ? (
            <button
              type="button"
              onClick={() => onCloseMobile?.()}
              aria-label="Close menu"
              className="ml-auto rounded-md p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100"
            >
              <X size={18} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
              className="ml-auto rounded-md p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100"
            >
              {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          )}
        </div>

        <button
          onClick={() => {
            onCloseMobile?.()
            void handleNewNote()
          }}
          className="mb-4 flex items-center justify-center gap-2 rounded-md bg-primary py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95"
          title="New Note"
        >
          <Plus size={16} /> {showExpanded && 'New Note'}
        </button>

        {showExpanded && (
          <div className="mb-2 px-3 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Notes
          </div>
        )}
        <nav className="flex flex-col gap-1">
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => onCloseMobile?.()}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-sm text-ink-body transition hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                  !showExpanded && 'lg:justify-center lg:px-2',
                  isActive && 'bg-primary/10 font-semibold text-primary dark:bg-primary/20 dark:text-primary',
                )
              }
              title={label}
            >
              <Icon size={18} className="shrink-0" />
              {showExpanded && <span className="truncate">{label}</span>}
            </NavLink>
          ))}
        </nav>

        {showExpanded && (
          <div className="mt-6 flex flex-1 flex-col overflow-hidden">
            <div className="mb-2 flex items-center justify-between px-3 text-xs font-semibold uppercase tracking-wider text-ink-muted">
              <span>Folders</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setFolderReorderEnabled((enabled) => !enabled)}
                  aria-label={folderReorderEnabled ? 'Finish reordering folders' : 'Reorder folders'}
                  aria-pressed={folderReorderEnabled}
                  title={folderReorderEnabled ? 'Finish reordering folders' : 'Reorder folders'}
                  className={cn(
                    'rounded p-0.5 transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100',
                    folderReorderEnabled && 'bg-primary/15 text-primary',
                  )}
                >
                  <ArrowDownUp size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => handleNewFolder()}
                  aria-label="Add folder"
                  className="rounded p-0.5 hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-0.5 overflow-y-auto pr-1">
              {rootFolders.map((folder) => renderFolder(folder))}
              {folders.length === 0 && (
                <span className="px-3 py-2 text-xs italic text-ink-muted">No folders created</span>
              )}
            </div>
          </div>
        )}
      </>
    )
  }

  return (
    <>
      <aside
        className={cn(
          'hidden lg:flex shrink-0 flex-col border-r border-hairline bg-canvas/95 p-3 backdrop-blur-xl transition-all duration-200 dark:border-gray-800 dark:bg-dark-soft/95',
          collapsed ? 'w-16' : 'w-72',
        )}
      >
        {renderSidebarContent(false)}
      </aside>

      <Sheet
        open={Boolean(mobileOpen)}
        onOpenChange={(open) => {
          if (!open) onCloseMobile?.()
        }}
      >
        <SheetContent
          side="left"
          hideCloseButton
          className="flex w-72 flex-col bg-canvas/95 p-3 backdrop-blur-xl lg:hidden dark:bg-dark-soft/95"
        >
          <SheetTitle className="sr-only">Notes menu</SheetTitle>
          {renderSidebarContent(true)}
        </SheetContent>
      </Sheet>

      <ShareModal
        open={Boolean(sharingFolder)}
        title={sharingFolder ? `Chia sẻ thư mục: ${sharingFolder.name}` : 'Chia sẻ thư mục'}
        subtitle="Tất cả ghi chú trong thư mục này sẽ được đồng bộ quyền chia sẻ cho người được chọn."
        onClose={() => setSharingFolderId(null)}
      >
        {sharingFolder && (
          <CollaboratorPicker
            sharedWith={sharingFolder.sharedWith ?? []}
            sharedPermissions={sharingFolder.sharedPermissions ?? {}}
            canEdit={sharingFolder.userId === user?.uid}
            onChange={async (next) => {
              try {
                await updateFolderShare(
                  sharingFolder.id,
                  sharingFolder.userId,
                  next.sharedWith,
                  next.sharedPermissions,
                  user?.email,
                )
                toast.success('Đã cập nhật chia sẻ thư mục!')
              } catch (err) {
                toast.error((err as Error).message)
              }
            }}
            emptyText="Thư mục chưa chia sẻ với ai. Chọn từ danh sách tài khoản đã duyệt ở trên."
          />
        )}
      </ShareModal>
    </>
  )
}
