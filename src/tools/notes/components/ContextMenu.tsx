import { useState } from 'react'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { FloatingPopover } from '@/shared/ui'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { collectDescendantFolderIds } from '@/tools/storage/selectionUtils'
import { togglePin, toggleFavorite, softDeleteNote, updateNote, restoreNote, permanentDeleteNote } from '@/tools/notes/services/noteService'
import { deleteFolder, updateFolder } from '@/tools/notes/services/folderService'
import { canDeleteRole, canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { Edit3, Eye, Pin, Star, Trash2, Folder, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import toast from 'react-hot-toast'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'

export default function ContextMenu() {
  const { user } = useAuth()
  const contextMenu = useUiStore((s) => s.contextMenu)
  const setContextMenu = useUiStore((s) => s.setContextMenu)
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const folders = useFolderStore((s) => s.folders)
  const notes = useNoteStore((s) => s.notes)
  const [showSubmenu, setShowSubmenu] = useState(false)

  if (!contextMenu) return null

  const { type, targetId, data } = contextMenu
  const role = data?.userId
    ? resolveAccessRole(data.userId, data.sharedWith, data.sharedPermissions, user?.uid, user?.email)
    : 'none'
  const isOwner = role === 'owner'
  const canEdit = canEditRole(role)
  const canDelete = canDeleteRole(role)
  const ownedFolders = folders.filter((f) => f.userId === user?.uid)

  async function handleAction(fn: () => Promise<unknown>, successMsg: string) {
    try {
      await fn()
      toast.success(successMsg)
    } catch (e) {
      toast.error((e as Error).message)
    }
    setShowSubmenu(false)
    setContextMenu(null)
  }

  function handleEdit() {
    if (type === 'note') {
      setEditingNoteId(targetId)
    }
    setShowSubmenu(false)
    setContextMenu(null)
  }

  async function handleRenameFolder() {
    if (type !== 'folder' || !data?.name || !canEdit) return
    const newName = await promptDialog('Rename Folder', 'Rename folder to:', data.name)
    if (!newName || !newName.trim() || newName.trim() === data.name) {
      setContextMenu(null)
      return
    }
    await handleAction(() => updateFolder(targetId, newName.trim()), 'Folder renamed')
  }

  async function handleDeleteFolder() {
    if (type !== 'folder' || !canDelete) return
    const descendantIds = collectDescendantFolderIds([targetId], folders)
    const subfolderCount = Math.max(0, descendantIds.size - 1)
    const nestedNoteCount = notes.filter(
      (n) => !n.isDeleted && n.folderId && descendantIds.has(n.folderId) && n.userId === user?.uid,
    ).length
    const parts: string[] = []
    if (subfolderCount > 0) parts.push(`${subfolderCount} thư mục con`)
    if (nestedNoteCount > 0) parts.push(`${nestedNoteCount} ghi chú bên trong (sẽ chuyển vào Thùng rác)`)
    const message =
      parts.length > 0
        ? `Thư mục "${data?.name}" cùng ${parts.join(' và ')} sẽ bị xóa sạch.`
        : `Bạn có chắc muốn xóa thư mục trống "${data?.name}"?`

    const confirmed = await confirmDialog('Xóa thư mục', message, 'Xóa thư mục')
    if (!confirmed) {
      setContextMenu(null)
      return
    }
    await handleAction(() => deleteFolder(targetId), 'Đã xóa thư mục và dọn sạch mục con!')
  }

  return (
    <FloatingPopover
      open
      point={{ x: contextMenu.x, y: contextMenu.y }}
      onOpenChange={(open) => {
        if (!open) {
          setShowSubmenu(false)
          setContextMenu(null)
        }
      }}
      className="w-56 select-none overflow-visible"
    >
      {type === 'note' && (
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={handleEdit}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark"
          >
            {canEdit ? <Edit3 size={15} /> : <Eye size={15} />}
            {canEdit ? 'Edit Note' : 'View Note'}
          </button>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => handleAction(() => togglePin(targetId, !data?.isPinned), data?.isPinned ? 'Unpinned' : 'Pinned')}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark"
              >
                <Pin size={15} className={data?.isPinned ? 'fill-primary text-primary' : ''} />
                {data?.isPinned ? 'Unpin Note' : 'Pin Note'}
              </button>

              <button
                type="button"
                onClick={() => handleAction(() => toggleFavorite(targetId, !data?.isFavorite), data?.isFavorite ? 'Removed from favorites' : 'Added to favorites')}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark"
              >
                <Star size={15} className={data?.isFavorite ? 'fill-warning text-warning' : ''} />
                {data?.isFavorite ? 'Unfavorite' : 'Favorite'}
              </button>
            </>
          )}

          {/* Move to folder collapsible list (Owner only — never clips off viewport edge) */}
          {isOwner && (
            <div>
              <button
                type="button"
                onClick={() => setShowSubmenu((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark"
              >
                <div className="flex items-center gap-2">
                  <Folder size={15} /> Move to folder
                </div>
                {showSubmenu ? (
                  <ChevronDown size={14} className="text-ink-muted" />
                ) : (
                  <ChevronRight size={14} className="text-ink-muted" />
                )}
              </button>
              {showSubmenu && (
                <div className="mt-1 max-h-44 space-y-0.5 overflow-y-auto rounded-lg border border-hairline bg-canvas-soft/60 p-1 dark:border-gray-800 dark:bg-dark/60">
                  <button
                    type="button"
                    onClick={() => handleAction(() => updateNote(targetId, { folderId: null }), 'Moved to root')}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated"
                  >
                    No folder (Unassign)
                  </button>
                  {ownedFolders.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => handleAction(() => updateNote(targetId, { folderId: f.id }), `Moved to ${f.name}`)}
                      className="flex w-full items-center gap-2 truncate rounded-md px-2 py-1.5 text-left text-xs text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated"
                    >
                      <Folder size={12} className="shrink-0 text-ink-muted" />
                      <span className="truncate">{f.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {canDelete && (
            <>
              <div className="my-1 border-t border-hairline dark:border-gray-800" />
              <button
                type="button"
                onClick={() => handleAction(() => softDeleteNote(targetId), 'Moved to Trash')}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-error hover:bg-error/10"
              >
                <Trash2 size={15} /> Move to Trash
              </button>
            </>
          )}
        </div>
      )}

      {type === 'folder' && (
        <div className="flex flex-col gap-0.5">
          {canEdit && (
            <button
              type="button"
              onClick={handleRenameFolder}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark"
            >
              <Edit3 size={15} /> Rename Folder
            </button>
          )}

          {canDelete && (
            <button
              type="button"
              onClick={handleDeleteFolder}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-error hover:bg-error/10"
            >
              <Trash2 size={15} /> Delete Folder
            </button>
          )}

          {!canEdit && !canDelete && (
            <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-ink-muted">
              <Eye size={14} /> Thư mục chỉ xem
            </div>
          )}
        </div>
      )}

      {type === 'trash-note' && (
        <div className="flex flex-col gap-0.5">
          <button
            type="button"
            onClick={() => handleAction(() => restoreNote(targetId), 'Restored note')}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-primary hover:bg-primary/10"
          >
            <RotateCcw size={15} /> Restore Note
          </button>

          <button
            type="button"
            onClick={async () => {
              const confirmed = await confirmDialog('Delete Note', 'Permanently delete this note? This cannot be undone.', 'Delete')
              if (confirmed) {
                await handleAction(() => permanentDeleteNote(targetId), 'Deleted permanently')
              } else {
                setContextMenu(null)
              }
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-error hover:bg-error/10"
          >
            <Trash2 size={15} /> Delete Permanently
          </button>
        </div>
      )}
    </FloatingPopover>
  )
}
