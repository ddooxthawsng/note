import type { RemoteTemplateVarChange } from './buildSyncEngine'
import { useCallback } from 'react'
import { apiRequest } from '@/shared/lib/apiClient'
import { getNote } from '@/tools/notes/services/noteService'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import type { Note } from '@/tools/notes/types/note'
import {
  loadTemplateSchemaFromContent, resolveTemplateVariablesMap
} from './buildTemplateSchema'
import {
  shouldAcceptLoadedNote
} from './buildSyncEngine'

interface Dependencies {
  versionsEtagRef: React.MutableRefObject<string | null>
  setNote: React.Dispatch<React.SetStateAction<Note | null>>
  setIsReadOnlyPublic: React.Dispatch<React.SetStateAction<boolean>>
  setLoadingNote: React.Dispatch<React.SetStateAction<boolean>>
  setNoteError: React.Dispatch<React.SetStateAction<string | null>>
  noteRef: React.MutableRefObject<Note | null>
  activeNoteIdRef: React.MutableRefObject<string>
  reconcileIncomingTemplateVars: (nextVars: Record<string, string>) => RemoteTemplateVarChange[]
}

export function useBuildNoteLoader({
  versionsEtagRef,
  setNote,
  setIsReadOnlyPublic,
  setLoadingNote,
  setNoteError,
  noteRef,
  activeNoteIdRef,
  reconcileIncomingTemplateVars,
}: Dependencies) {
  const loadNote = useCallback(async (targetId: string, silent = false, bypassCache = false) => {
    if (!targetId) return
    if (bypassCache) {
      versionsEtagRef.current = null
    }
    // Instant stale-while-revalidate render from in-memory store
    if (!silent) {
      const cached = useNoteStore.getState().notes.find((n) => n.id === targetId && !n.isDeleted)
      if (cached) {
        setNote(cached)
        setIsReadOnlyPublic(false)
        setLoadingNote(false)
        silent = true
      } else {
        setLoadingNote(true)
      }
    }
    setNoteError(null)
    const acceptIncomingNote = (incoming: Note, readOnly: boolean) => {
      if (
        !shouldAcceptLoadedNote({
          currentNoteId: noteRef.current?.id ?? null,
          currentUpdatedAt: noteRef.current?.updatedAt ?? null,
          incomingNoteId: incoming.id,
          incomingUpdatedAt: incoming.updatedAt ?? null,
          expectedActiveNoteId: activeNoteIdRef.current,
        })
      ) {
        return
      }
      const isSameNoteRefresh =
        noteRef.current?.id === incoming.id &&
        noteRef.current?.updatedAt !== incoming.updatedAt
      if (isSameNoteRefresh) {
        const nextVars = resolveTemplateVariablesMap(
          loadTemplateSchemaFromContent(incoming.content || '', incoming.id).schema,
        )
        reconcileIncomingTemplateVars(nextVars)
      }
      setNote(incoming)
      setIsReadOnlyPublic(readOnly)
    }
    try {
      const privateNote = await getNote(targetId, { bypassCache })
      if (privateNote) {
        acceptIncomingNote(privateNote, false)
        return
      }
      const shared = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(targetId)}`, {
        cache: 'no-store',
      })
      if (shared.note) {
        acceptIncomingNote(shared.note, true)
        return
      }
      if (activeNoteIdRef.current === targetId) {
        setNote(null)
        setNoteError('Không tìm thấy template hoặc bạn không có quyền truy cập.')
      }
    } catch {
      try {
        const shared = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(targetId)}`, {
          cache: 'no-store',
        })
        if (shared.note) {
          acceptIncomingNote(shared.note, true)
          return
        }
      } catch {
        // ignore fallback failure
      }
      if (activeNoteIdRef.current === targetId) {
        setNoteError('Không thể tải Build Template.')
      }
    } finally {
      if (!silent) setLoadingNote(false)
    }
  }, [reconcileIncomingTemplateVars])

  return loadNote
}
