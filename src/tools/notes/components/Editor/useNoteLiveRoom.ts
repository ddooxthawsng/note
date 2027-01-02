import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { getNote, countWords } from '@/tools/notes/services/noteService'
import {
  connectNoteLiveRoom,
  type NoteLiveEditingPeer,
  type NoteLivePeer, type NoteLiveSavedEvent
} from '@/tools/notes/services/noteLiveRoom'
import type { Note } from '@/tools/notes/types/note'
import type { useNoteDocument } from './useNoteDocument'

interface Options {
  noteId: string
  documentState: ReturnType<typeof useNoteDocument>
}

export function useNoteLiveRoom({ noteId, documentState }: Options) {
  const {
    isCollaborativeNote, loadingNote, user, liveRoomRef, rolledBackRef,
    setEditingNoteId, handleRemoteNoteUpdateRef, note, initialNote
  } = documentState
  const [livePeers, setLivePeers] = useState<NoteLivePeer[]>([])
  const [editingPeers, setEditingPeers] = useState<NoteLiveEditingPeer[]>([])

  // Connect on-demand Live Room WS strictly for collaborative/shared notes
  useEffect(() => {
    if (!isCollaborativeNote || loadingNote || !user?.uid) {
      liveRoomRef.current = null
      setLivePeers([])
      setEditingPeers([])
      return
    }
    let active = true
    const currentEmail = (user.email ?? '').trim().toLowerCase()

    const handleRemoteSaved = async (evt: NoteLiveSavedEvent) => {
      if (!active) return
      if (evt.isDeleted) {
        rolledBackRef.current = true
        toast('Ghi chú đã bị xóa')
        setEditingNoteId(null)
        return
      }
      if (evt.refetch || typeof evt.content !== 'string') {
        try {
          const fresh = await getNote(noteId, { bypassCache: true })
          if (!active || !fresh) return
          handleRemoteNoteUpdateRef.current(fresh)
        } catch {
          // Ignore transient refetch errors
        }
        return
      }

      const baseNote = note ?? initialNote
      const remoteCandidate: Note = {
        id: noteId,
        userId: baseNote?.userId ?? '',
        title: evt.title ?? baseNote?.title ?? '',
        content: evt.content,
        contentTruncated: false,
        folderId: evt.folderId !== undefined ? evt.folderId : (baseNote?.folderId ?? null),
        tags: baseNote?.tags ?? [],
        isPinned: baseNote?.isPinned ?? false,
        isFavorite: baseNote?.isFavorite ?? false,
        type: baseNote?.type ?? 'note',
        wordCount: evt.wordCount ?? countWords(evt.content),
        color: evt.color !== undefined ? evt.color : (baseNote?.color ?? null),
        isDeleted: Boolean(evt.isDeleted),
        isShared: evt.isShared !== undefined ? evt.isShared : (baseNote?.isShared ?? false),
        sharedWith: baseNote?.sharedWith ?? [],
        sharedPermissions: baseNote?.sharedPermissions ?? {},
        lastEditedBy: evt.actorEmail ?? baseNote?.lastEditedBy ?? null,
        createdAt: baseNote?.createdAt ?? null,
        updatedAt: evt.updatedAt,
        deletedAt: baseNote?.deletedAt ?? null,
        order: baseNote?.order ?? null,
        history: baseNote?.history,
        attachments: baseNote?.attachments,
      }
      handleRemoteNoteUpdateRef.current(remoteCandidate)
    }

    const room = connectNoteLiveRoom(noteId, user.uid, {
      onPeersChange: (peers) => {
        if (active) setLivePeers(peers)
      },
      onEditingPeersChange: (peers) => {
        if (active) setEditingPeers(peers)
      },
      onRemoteSaved: (evt) => {
        void handleRemoteSaved(evt)
      },
      onAclChanged: (removedEmails) => {
        if (!active || !currentEmail) return
        if (removedEmails.some((e) => e.trim().toLowerCase() === currentEmail)) {
          rolledBackRef.current = true
          toast('Quyền truy cập ghi chú đã bị thu hồi')
          setEditingNoteId(null)
        }
      },
      onNoteDeleted: () => {
        if (!active) return
        rolledBackRef.current = true
        toast('Ghi chú đã bị xóa')
        setEditingNoteId(null)
      },
    })
    liveRoomRef.current = room

    return () => {
      active = false
      if (liveRoomRef.current === room) {
        liveRoomRef.current = null
      }
      room.disconnect()
      setLivePeers([])
      setEditingPeers([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, isCollaborativeNote, loadingNote, user?.uid, user?.email])

  return { livePeers, editingPeers }
}
