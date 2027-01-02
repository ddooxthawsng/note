import toast from 'react-hot-toast'
import { type ShareSelectionChange } from '@/tools/notes/components/CollaboratorPicker'
import { updateNote } from '@/tools/notes/services/noteService'
import { NoteSaveCoordinator } from '@/tools/notes/utils/noteSaveCoordinator'
import type { Note, SharePermission } from '@/tools/notes/types/note'

interface Options {
  isOwner: boolean
  coordinatorRef: React.MutableRefObject<NoteSaveCoordinator<Note> | null>
  noteId: string
  mountedRef: React.MutableRefObject<boolean>
  setSharedWith: React.Dispatch<React.SetStateAction<string[]>>
  setSharedPermissions: React.Dispatch<React.SetStateAction<Record<string, SharePermission>>>
  setNote: React.Dispatch<React.SetStateAction<Note | null>>
  syncSavedNote: (patch: Partial<Note>) => void
  isShared: boolean
  metaRef: React.MutableRefObject<{ title: string; folderId: string | null; color: string | null; isShared: boolean; canEdit: boolean; isOwner: boolean; isCollaborative: boolean; editorSignature: string | null; }>
  setIsShared: React.Dispatch<React.SetStateAction<boolean>>
}

export function useNoteSharing({
  isOwner,
  coordinatorRef,
  noteId,
  mountedRef,
  setSharedWith,
  setSharedPermissions,
  setNote,
  syncSavedNote,
  isShared,
  metaRef,
  setIsShared,
}: Options) {
  async function handleUpdateCollaborators(next: ShareSelectionChange) {
    if (!isOwner) return
    try {
      const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
        const res = await updateNote(noteId, {
          sharedWith: next.sharedWith,
          sharedPermissions: next.sharedPermissions,
        })
        return { result: res, updatedAt: res?.updatedAt ?? null }
      })
      if (!mountedRef.current) return
      setSharedWith(next.sharedWith)
      setSharedPermissions(next.sharedPermissions)
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote({ sharedWith: next.sharedWith, sharedPermissions: next.sharedPermissions })
      }
      toast.success('Đã cập nhật danh sách chia sẻ')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }
  async function handleToggleShare() {
    if (!isOwner) return
    const nextShared = !isShared
    try {
      const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
        const res = await updateNote(noteId, { isShared: nextShared })
        return { result: res, updatedAt: res?.updatedAt ?? null }
      })
      if (!mountedRef.current) return
      metaRef.current.isShared = nextShared
      setIsShared(nextShared)
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote({ isShared: nextShared })
      }
      if (nextShared) {
        const shareUrl = `${window.location.origin}/share/${noteId}`
        await navigator.clipboard.writeText(shareUrl)
        toast.success('Note shared! Link copied to clipboard.')
      } else {
        toast.success('Public access revoked.')
      }
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  return {
    handleToggleShare,
    handleUpdateCollaborators,
  }
}
