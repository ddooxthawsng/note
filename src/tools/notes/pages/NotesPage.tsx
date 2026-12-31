import { useOutletContext, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useNoteStore, selectVisibleNotes } from '@/tools/notes/store/noteStore'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { createNote } from '@/tools/notes/services/noteService'
import { buildInheritedFolderShare, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import NotesList from '@/tools/notes/components/NotesList'
import { useEffect, useMemo } from 'react'
import type { NoteViewMode } from '@/tools/notes/components/NoteCard'

export default function DashboardPage({ favoritesOnly = false }: { favoritesOnly?: boolean }) {
  const { folderId } = useParams<{ folderId?: string }>()
  const { user } = useAuth()
  const { viewMode, columns } = useOutletContext<{ viewMode: NoteViewMode; columns: number }>()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)

  const allVisibleNotes = useNoteStore(selectVisibleNotes)
  const folders = useFolderStore((s) => s.folders)
  const notes = useMemo(
    () =>
      favoritesOnly
        ? allVisibleNotes.filter((n) => n.isFavorite)
        : folderId
          ? allVisibleNotes.filter((n) => n.folderId === folderId)
          : allVisibleNotes,
    [allVisibleNotes, favoritesOnly, folderId],
  )

  const loading = useNoteStore((s) => s.loading)

  // Ctrl + V global listener for quick note creation
  useEffect(() => {
    if (favoritesOnly || !user) return

    async function handlePaste(e: ClipboardEvent) {
      if (useUiStore.getState().editingNoteId) return
      const activeEl = document.activeElement
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.hasAttribute('contenteditable') ||
          activeEl.closest('.ProseMirror'))
      ) {
        return
      }

      const text = e.clipboardData?.getData('text')
      if (!text || !text.trim()) return

      try {
        const lines = text.trim().split('\n')
        const firstLine = lines[0]?.trim()
        const title = firstLine && firstLine.length < 50 ? firstLine : 'Pasted Note'
        const contentHtml = `<p>${text.replace(/\n/g, '<br>')}</p>`

        const currentFolder = folderId ? folders.find((f) => f.id === folderId) : undefined
        const folderRole = currentFolder
          ? resolveAccessRole(
              currentFolder.userId,
              currentFolder.sharedWith,
              currentFolder.sharedPermissions,
              user!.uid,
              user!.email,
            )
          : 'none'
        const canAttachToFolder = !currentFolder || folderRole !== 'view'
        const inherited =
          currentFolder && canAttachToFolder
            ? buildInheritedFolderShare(
                currentFolder.ownerEmail,
                currentFolder.sharedWith,
                currentFolder.sharedPermissions,
                user!.email,
              )
            : { sharedWith: [], sharedPermissions: {} }

        const id = await createNote(user!.uid, {
          title,
          content: contentHtml,
          folderId: canAttachToFolder ? folderId || null : null,
          sharedWith: inherited.sharedWith,
          sharedPermissions: inherited.sharedPermissions,
        })
        setEditingNoteId(id)
        toast.success('Note pasted and created!')
      } catch (err) {
        toast.error((err as Error).message)
      }
    }

    window.addEventListener('paste', handlePaste)
    return () => {
      window.removeEventListener('paste', handlePaste)
    }
  }, [favoritesOnly, user, folderId, folders, setEditingNoteId])

  if (favoritesOnly) {
    return (
      <div className="mx-auto max-w-7xl p-5 animate-fade-in-up">
        <NotesList
          notes={notes}
          loading={loading}
          emptyHint="Star a note to see it here."
          viewMode={viewMode}
          columns={columns}
        />
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1600px] p-5 flex flex-col h-auto lg:h-full overflow-visible lg:overflow-hidden animate-fade-in-up">
      <div className="flex-1 overflow-visible lg:overflow-y-auto pb-6">
        <NotesList notes={notes} loading={loading} viewMode={viewMode} columns={columns} />
      </div>
    </div>
  )
}
