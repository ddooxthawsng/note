import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { getNote, updateNote, countWords, isRecentlyCreatedNote, waitForPendingNoteCreate } from '@/tools/notes/services/noteService'
import {
  type NoteLiveRoomHandle
} from '@/tools/notes/services/noteLiveRoom'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { canDeleteRole, canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { mergeHtmlThreeWay, mergeTitleThreeWay } from '@/tools/notes/utils/noteBlockMerge'
import { appendCoalescedNoteHistory } from '@/tools/notes/utils/noteHistory'
import { NoteSaveCoordinator, type SaveCallResult } from '@/tools/notes/utils/noteSaveCoordinator'
import type { Note, NoteAttachment, NoteDoc, NoteHistoryEntry, SharePermission } from '@/tools/notes/types/note'
import { isStaffAdmin } from '@/shared/utils/permissions'
import { ApiError } from '@/shared/lib/apiClient'
import { getSnapshot, onDataChanged, onOtherTabMessage } from '@/shared/lib/localCache'
import { isRealtimeEventsConnected } from '@/shared/lib/realtimeEvents'
import type { SaveState } from './EditorModal'

const MERGE_SAVE_DELAY_MS = 450

const COLLAB_AUTOSAVE_MS = 900

const AUTOSAVE_MS = 1500

const WORD_COUNT_DEBOUNCE_MS = 300

const VISIBILITY_REFRESH_COOLDOWN_WS_CONNECTED_MS = 120_000

const VISIBILITY_REFRESH_COOLDOWN_FALLBACK_MS = 10_000

interface Options {
  noteId: string
}

export function useNoteDocument({ noteId }: Options) {
  const { user } = useAuth()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const folders = useFolderStore((s) => s.folders)
  const [initialNote] = useState<Note | null>(
    () => useNoteStore.getState().notes.find((n) => n.id === noteId) ?? null,
  )

  const [note, setNote] = useState<Note | null>(initialNote)
  const [title, setTitle] = useState(initialNote?.title ?? '')
  const [externalContent, setExternalContent] = useState(initialNote?.content ?? '')
  const [contentVersion, setContentVersion] = useState(0)
  const [wordCount, setWordCount] = useState(() => countWords(initialNote?.content ?? ''))
  const [folderId, setFolderId] = useState<string | null>(initialNote?.folderId ?? null)
  const [color, setColor] = useState<string | null>(initialNote?.color ?? null)
  const [isShared, setIsShared] = useState(initialNote?.isShared ?? false)
  const [sharedWith, setSharedWith] = useState<string[]>(initialNote?.sharedWith ?? [])
  const [sharedPermissions, setSharedPermissions] = useState<Record<string, SharePermission>>(
    initialNote?.sharedPermissions ?? {},
  )
  const [shareOpen, setShareOpen] = useState(false)
  const [isTruncated, setIsTruncated] = useState(Boolean(initialNote?.contentTruncated))
  const [loadingNote, setLoadingNote] = useState(!initialNote || Boolean(initialNote.contentTruncated))
  const [isDirty, setIsDirty] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [attachments, setAttachments] = useState<NoteAttachment[]>(initialNote?.attachments ?? [])
  const [conflictNote, setConflictNote] = useState<Note | null>(null)
  const [conflictKeepBothHtml, setConflictKeepBothHtml] = useState<string | null>(null)
  const [conflictMergedTitle, setConflictMergedTitle] = useState<string | null>(null)
  const [showConflictPreview, setShowConflictPreview] = useState(false)
  const [remoteSyncLabel, setRemoteSyncLabel] = useState<string | null>(null)

  const role = useMemo(
    () =>
      note
        ? resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email)
        : 'none',
    [note, user?.uid, user?.email],
  )
  const isOwner = role === 'owner'
  const canEdit = canEditRole(role)
  const canEditNow = canEdit && !isTruncated && !loadingNote
  const canDelete = canDeleteRole(role)
  const canUploadFiles = isStaffAdmin(user) || Boolean(user?.canUpload)
  const isCollaborativeNote = Boolean(
    note && (note.isShared || (note.sharedWith?.length ?? 0) > 0 || !isOwner),
  )

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncLabelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const liveRoomRef = useRef<NoteLiveRoomHandle | null>(null)
  const coordinatorRef = useRef<NoteSaveCoordinator<Note> | null>(null)
  if (!coordinatorRef.current) {
    coordinatorRef.current = new NoteSaveCoordinator<Note>(initialNote?.updatedAt ?? null)
  }
  const getHtmlRef = useRef<(() => string) | null>(null)
  const latestContentRef = useRef(initialNote?.content ?? '')
  const baseTitleRef = useRef(initialNote?.title ?? '')
  const baseContentRef = useRef(initialNote?.content ?? '')
  const mountedRef = useRef(true)
  const closingRef = useRef(false)
  const deletedRef = useRef(false)
  const rolledBackRef = useRef(false)

  const editorSignature = user?.email ?? user?.displayName ?? null
  const metaRef = useRef({
    title,
    folderId,
    color,
    isShared,
    canEdit: canEditNow,
    isOwner,
    isCollaborative: isCollaborativeNote,
    editorSignature,
  })
  metaRef.current = {
    title,
    folderId,
    color,
    isShared,
    canEdit: canEditNow,
    isOwner,
    isCollaborative: isCollaborativeNote,
    editorSignature,
  }

  const readCurrentContent = useCallback(() => {
    const liveHtml = getHtmlRef.current?.()
    if (typeof liveHtml === 'string') {
      latestContentRef.current = liveHtml
      return liveHtml
    }
    return latestContentRef.current
  }, [])

  function buildPatch(): Partial<NoteDoc> {
    const meta = metaRef.current
    const patch: Partial<NoteDoc> = {
      title: meta.title || 'Untitled Note',
      content: readCurrentContent(),
      color: meta.color,
      lastEditedBy: meta.editorSignature,
    }
    if (meta.isOwner) {
      patch.folderId = meta.folderId
      patch.isShared = meta.isShared
    }
    return patch
  }

  function noteHistoryEntry(n: Note): NoteHistoryEntry {
    return {
      title: n.title,
      content: n.content,
      folderId: n.folderId,
      tags: n.tags,
      type: n.type,
      wordCount: n.wordCount,
      color: n.color,
      isShared: n.isShared,
      editedBy: n.lastEditedBy ?? null,
      updatedAt: n.updatedAt,
      savedAt: Date.now(),
    }
  }

  function syncSavedNote(patch: Partial<Note>) {
    setNote((prev) => {
      if (!prev) return prev
      const changed =
        ('title' in patch && patch.title !== prev.title) ||
        ('content' in patch && patch.content !== prev.content) ||
        ('type' in patch && patch.type !== prev.type)
      const now = Date.now()
      return {
        ...prev,
        ...patch,
        wordCount: typeof patch.content === 'string' ? countWords(patch.content) : prev.wordCount,
        updatedAt: now,
        history: changed
          ? appendCoalescedNoteHistory(prev.history, noteHistoryEntry(prev), {
              previousEditor: prev.lastEditedBy,
              currentEditor: patch.lastEditedBy ?? prev.lastEditedBy,
              nowMs: now,
              maxEntries: 30,
            })
          : prev.history,
      }
    })
  }

  const showRemoteSyncNotice = useCallback((actor?: string | null) => {
    const label = actor ? `Đã cập nhật từ ${actor}` : 'Đã đồng bộ bản mới'
    setRemoteSyncLabel(label)
    if (syncLabelTimerRef.current) clearTimeout(syncLabelTimerRef.current)
    syncLabelTimerRef.current = setTimeout(() => {
      syncLabelTimerRef.current = null
      if (mountedRef.current) setRemoteSyncLabel(null)
    }, 3500)
  }, [])

  const applyServerNote = useCallback(
    (target: Note) => {
      coordinatorRef.current?.syncServerMeta(target.updatedAt ?? null)
      baseTitleRef.current = target.title
      baseContentRef.current = target.content
      if (!target.contentTruncated) {
        setIsTruncated(false)
      }
      setNote(target)
      setSharedWith(target.sharedWith ?? [])
      setSharedPermissions(target.sharedPermissions ?? {})
      setAttachments(target.attachments ?? [])
      const nextFolderId = target.folderId ?? null
      metaRef.current.folderId = nextFolderId
      setFolderId(nextFolderId)
      const nextShared = target.isShared ?? false
      metaRef.current.isShared = nextShared
      setIsShared(nextShared)
      const nextColor = target.color ?? null
      metaRef.current.color = nextColor
      setColor(nextColor)
      metaRef.current.title = target.title
      setTitle(target.title)
      if (target.content !== readCurrentContent()) {
        latestContentRef.current = target.content
        setExternalContent(target.content)
        setContentVersion((v) => v + 1)
        setWordCount(countWords(target.content))
      }
    },
    [readCurrentContent],
  )

  const handleRemoteNoteUpdate = useCallback(
    (remote: Note, options?: { fromConflict?: boolean }): 'ignored' | 'applied' | 'merged' | 'conflict' => {
      const coordinator = coordinatorRef.current!
      const remoteTs = remote.updatedAt ?? null
      if (
        !options?.fromConflict &&
        remoteTs !== null &&
        coordinator.baseUpdatedAt !== null &&
        remoteTs <= coordinator.baseUpdatedAt
      ) {
        return 'ignored'
      }

      if (
        !options?.fromConflict &&
        !coordinator.dirty &&
        !coordinator.saving &&
        !coordinator.conflictNote
      ) {
        applyServerNote(remote)
        if (useNoteStore.getState().notes.some((n) => n.id === remote.id)) {
          useNoteStore.getState().upsertNote(remote)
        }
        showRemoteSyncNotice(remote.lastEditedBy)
        return 'applied'
      }

      const localTitle = metaRef.current.title
      const localContent = readCurrentContent()
      const titleMerge = mergeTitleThreeWay(baseTitleRef.current, localTitle, remote.title)
      const contentMerge = mergeHtmlThreeWay(baseContentRef.current, localContent, remote.content)

      if (!titleMerge.hadConflict && !contentMerge.hadConflict) {
        baseTitleRef.current = remote.title
        baseContentRef.current = remote.content
        coordinator.baseUpdatedAt = remoteTs ?? coordinator.baseUpdatedAt
        coordinator.conflictNote = null
        setConflictNote(null)
        setConflictKeepBothHtml(null)
        setConflictMergedTitle(null)
        setShowConflictPreview(false)

        setNote(remote)
        setSharedWith(remote.sharedWith ?? [])
        setSharedPermissions(remote.sharedPermissions ?? {})
        setAttachments(remote.attachments ?? [])
        if (titleMerge.changed) {
          metaRef.current.title = titleMerge.mergedTitle
          setTitle(titleMerge.mergedTitle)
        }
        if (contentMerge.changed) {
          latestContentRef.current = contentMerge.mergedHtml
          setExternalContent(contentMerge.mergedHtml)
          setContentVersion((v) => v + 1)
          setWordCount(countWords(contentMerge.mergedHtml))
        }
        const nextFolderId = remote.folderId ?? null
        if (!metaRef.current.isOwner && nextFolderId !== metaRef.current.folderId) {
          metaRef.current.folderId = nextFolderId
          setFolderId(nextFolderId)
        }
        const nextShared = remote.isShared ?? false
        if (!metaRef.current.isOwner && nextShared !== metaRef.current.isShared) {
          metaRef.current.isShared = nextShared
          setIsShared(nextShared)
        }
        const nextColor = remote.color ?? null
        if (nextColor !== metaRef.current.color && !coordinator.dirty) {
          metaRef.current.color = nextColor
          setColor(nextColor)
        }

        const seqAtMerge = coordinator.editSeq
        if (timerRef.current) clearTimeout(timerRef.current)
        if (metaRef.current.canEdit && !deletedRef.current) {
          coordinator.dirty = true
          setIsDirty(true)
          timerRef.current = setTimeout(() => {
            void performSaveRef.current(seqAtMerge, false)
          }, MERGE_SAVE_DELAY_MS)
        }
        showRemoteSyncNotice(remote.lastEditedBy)
        toast.success(`Đã tự động gộp thay đổi từ ${remote.lastEditedBy || 'người khác'}`)
        return 'merged'
      }

      coordinator.conflictNote = remote
      setNote(remote)
      setConflictNote(remote)
      setConflictKeepBothHtml(contentMerge.keepBothHtml)
      setConflictMergedTitle(titleMerge.hadConflict ? localTitle : titleMerge.mergedTitle)
      setIsDirty(coordinator.dirty)
      setSaveState('idle')
      return 'conflict'
    },
    [applyServerNote, readCurrentContent, showRemoteSyncNotice],
  )

  const handleRemoteNoteUpdateRef = useRef(handleRemoteNoteUpdate)
  handleRemoteNoteUpdateRef.current = handleRemoteNoteUpdate

  async function runCoordinatorSave(req: {
    expectedUpdatedAt: number | null
    forceOverwrite: boolean
  }): Promise<SaveCallResult<Note>> {
    const patch = buildPatch()
    try {
      const saved = await updateNote(noteId, patch, {
        expectedUpdatedAt: req.expectedUpdatedAt,
        forceOverwrite: req.forceOverwrite,
        skipSingleNotify: true,
      })
      baseTitleRef.current = patch.title ?? baseTitleRef.current
      baseContentRef.current = patch.content ?? baseContentRef.current
      liveRoomRef.current?.notifyIdle()
      if (mountedRef.current) {
        if (saved) {
          setNote(saved)
          baseTitleRef.current = saved.title
          baseContentRef.current = saved.content
        } else {
          syncSavedNote(patch as Partial<Note>)
        }
      }
      return {
        kind: 'saved',
        note: saved,
        fallbackUpdatedAt: Date.now(),
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const data = (e.data ?? {}) as { serverNote?: Note | null }
        return {
          kind: 'conflict',
          serverNote: data.serverNote ?? null,
        }
      }
      return {
        kind: 'error',
        error: e,
      }
    }
  }

  async function performSave(
    expectedSeq: number | null,
    showToast: boolean,
    forceOverwrite = false,
  ) {
    const coordinator = coordinatorRef.current!
    if (!metaRef.current.canEdit || deletedRef.current) return
    if (!coordinator.dirty && !forceOverwrite) return
    if (!forceOverwrite && coordinator.conflictNote) return
    if (expectedSeq !== null && coordinator.editSeq !== expectedSeq) return
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }

    setSaveState('saving')
    const outcome = await coordinator.save(runCoordinatorSave, {
      expectedSeq,
      forceOverwrite,
      showToast,
    })
    if (!mountedRef.current) return

    if (outcome.status === 'skipped') {
      setIsDirty(coordinator.dirty)
      setSaveState(coordinator.saving ? 'saving' : coordinator.dirty ? 'idle' : 'saved')
      return
    }

    if (outcome.status === 'saved') {
      setConflictNote(coordinator.conflictNote)
      setConflictKeepBothHtml(null)
      setConflictMergedTitle(null)
      setShowConflictPreview(false)
      setIsDirty(coordinator.dirty)
      setSaveState(coordinator.saving ? 'saving' : coordinator.dirty ? 'idle' : 'saved')
      if (outcome.showToast) toast.success('Saved!')
      return
    }

    if (outcome.status === 'conflict') {
      if (outcome.serverNote) {
        const res = handleRemoteNoteUpdateRef.current(outcome.serverNote, { fromConflict: true })
        if (res === 'merged') {
          return
        }
        toast.error('Xung đột trên cùng đoạn văn. Chọn "Gộp giữ cả 2", "Giữ bản của tôi" hoặc "Tải bản mới nhất".')
        return
      }
      setConflictNote(coordinator.conflictNote)
      setIsDirty(coordinator.dirty)
      setSaveState('idle')
      toast.error('Ghi chú vừa được sửa ở nơi khác. Chọn "Giữ bản của tôi" hoặc "Tải bản mới nhất".')
      return
    }

    setIsDirty(coordinator.dirty)
    setSaveState('idle')
    toast.error((outcome.error as Error)?.message ?? 'Failed to save note')
  }

  const performSaveRef = useRef(performSave)
  performSaveRef.current = performSave

  const markDirty = useCallback((field?: 'title' | 'content') => {
    if (!metaRef.current.canEdit || deletedRef.current) return
    const coordinator = coordinatorRef.current!
    const seqAtSchedule = coordinator.markDirty()
    setIsDirty((prev) => (prev ? prev : true))
    setSaveState((prev) => (prev === 'idle' ? prev : 'idle'))
    liveRoomRef.current?.notifyEditing(field)
    if (coordinator.conflictNote) return
    if (timerRef.current) clearTimeout(timerRef.current)
    const delay = metaRef.current.isCollaborative ? COLLAB_AUTOSAVE_MS : AUTOSAVE_MS
    timerRef.current = setTimeout(() => {
      void performSaveRef.current(seqAtSchedule, false)
    }, delay)
  }, [])

  const handleEditorDocChange = useCallback(() => {
    markDirty('content')
    if (wordTimerRef.current) clearTimeout(wordTimerRef.current)
    wordTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return
      setWordCount(countWords(readCurrentContent()))
    }, WORD_COUNT_DEBOUNCE_MS)
  }, [markDirty, readCurrentContent])

  // Load fresh note once on open & refresh cleanly on tab refocus when idle
  useEffect(() => {
    let active = true
    mountedRef.current = true
    let lastCheckedAt = Date.now()

    async function loadFreshNote(isInitial: boolean) {
      const coordinator = coordinatorRef.current!
      try {
        if (isInitial && (!initialNote || initialNote.contentTruncated)) {
          setLoadingNote(true)
        }
        if (isInitial && initialNote?.contentTruncated) {
          const cachedFull = await getSnapshot<Note>(`note:${noteId}`)
          if (!active) return
          if (
            cachedFull &&
            !cachedFull.contentTruncated &&
            (cachedFull.updatedAt ?? 0) >= (initialNote.updatedAt ?? 0)
          ) {
            applyServerNote(cachedFull)
            setIsTruncated(false)
            setLoadingNote(false)
          }
        }
        if (isInitial && isRecentlyCreatedNote(noteId)) {
          const created = await waitForPendingNoteCreate(noteId)
          lastCheckedAt = Date.now()
          if (!active) return
          if (!created) {
            if (!useNoteStore.getState().notes.some((n) => n.id === noteId)) {
              rolledBackRef.current = true
              setEditingNoteId(null)
            }
            return
          }
          coordinator.syncServerMeta(created.updatedAt ?? null, { isBrandNewUntouched: true })
          if (!coordinator.dirty && !coordinator.conflictNote) {
            applyServerNote(created)
          } else {
            setNote(created)
            setAttachments(created.attachments ?? [])
            setSharedWith(created.sharedWith ?? [])
            setSharedPermissions(created.sharedPermissions ?? {})
          }
          setIsTruncated(false)
          return
        }

        const seqBefore = coordinator.editSeq
        const baseBefore = coordinator.baseUpdatedAt
        const target = await getNote(noteId, { bypassCache: true })
        lastCheckedAt = Date.now()
        if (!active) return
        if (!target) {
          if (isInitial) {
            rolledBackRef.current = true
            toast.error('Note not found')
            setEditingNoteId(null)
          } else if (!coordinator.dirty) {
            rolledBackRef.current = true
            toast('Ghi chú đã bị xóa')
            setEditingNoteId(null)
          }
          return
        }
        const isStaleGet =
          coordinator.editSeq !== seqBefore ||
          coordinator.saving ||
          (baseBefore !== null && target.updatedAt != null && target.updatedAt < baseBefore)
        if (isStaleGet) {
          return
        }
        const accepted = coordinator.syncServerMeta(target.updatedAt ?? null, {
          isBrandNewUntouched:
            target.lastEditedBy == null &&
            target.createdAt != null &&
            target.createdAt === target.updatedAt,
        })
        if (!isInitial && coordinator.dirty && !coordinator.conflictNote) {
          handleRemoteNoteUpdateRef.current(target)
        } else if (accepted && !coordinator.dirty && !coordinator.conflictNote) {
          applyServerNote(target)
        } else {
          setNote(target)
          if (!target.contentTruncated) setIsTruncated(false)
          setAttachments(target.attachments ?? [])
          setSharedWith(target.sharedWith ?? [])
          setSharedPermissions(target.sharedPermissions ?? {})
        }
      } catch (err) {
        if (!active) return
        if (isInitial && (!initialNote || initialNote.contentTruncated)) {
          toast.error((err as Error).message)
          setEditingNoteId(null)
        } else if (!isInitial && !coordinator.dirty && err instanceof ApiError && err.status === 403) {
          rolledBackRef.current = true
          setEditingNoteId(null)
        }
      } finally {
        if (active && isInitial) setLoadingNote(false)
      }
    }
    void loadFreshNote(true)

    const handleVisibility = () => {
      const coordinator = coordinatorRef.current!
      const cooldown = isRealtimeEventsConnected()
        ? VISIBILITY_REFRESH_COOLDOWN_WS_CONNECTED_MS
        : VISIBILITY_REFRESH_COOLDOWN_FALLBACK_MS
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        !coordinator.dirty &&
        !coordinator.conflictNote &&
        !coordinator.saving &&
        Date.now() - lastCheckedAt >= cooldown
      ) {
        void loadFreshNote(false)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }
    const unsubRemote = onDataChanged(`note-remote:${noteId}`, () => {
      const coordinator = coordinatorRef.current!
      if (!coordinator.saving && !coordinator.conflictNote) {
        void loadFreshNote(false)
      }
    })
    const unsubTabLive = onOtherTabMessage<
      { kind: 'saved'; note: Note } | { kind: 'deleted' }
    >(`note-live:${noteId}`, (msg) => {
      if (!active || !msg) return
      if (msg.kind === 'deleted') {
        rolledBackRef.current = true
        toast('Ghi chú đã bị xóa')
        setEditingNoteId(null)
        return
      }
      if (msg.kind === 'saved' && msg.note) {
        handleRemoteNoteUpdateRef.current(msg.note)
      }
    })

    return () => {
      active = false
      mountedRef.current = false
      latestContentRef.current = readCurrentContent()
      unsubRemote()
      unsubTabLive()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (wordTimerRef.current) {
        clearTimeout(wordTimerRef.current)
        wordTimerRef.current = null
      }
      if (syncLabelTimerRef.current) {
        clearTimeout(syncLabelTimerRef.current)
        syncLabelTimerRef.current = null
      }
      const coordinator = coordinatorRef.current!
      if (
        coordinator.dirty &&
        !coordinator.conflictNote &&
        metaRef.current.canEdit &&
        !deletedRef.current &&
        !closingRef.current &&
        !rolledBackRef.current
      ) {
        void coordinator.flushBeforeClose(runCoordinatorSave).catch(() => undefined)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  return {
    isCollaborativeNote, loadingNote, user, liveRoomRef, rolledBackRef, setEditingNoteId,
    handleRemoteNoteUpdateRef, note, initialNote, canEditNow, readCurrentContent, title,
    timerRef, wordTimerRef, setSaveState, color, isOwner, folderId, isShared, coordinatorRef,
    mountedRef, baseTitleRef, baseContentRef, latestContentRef, setExternalContent,
    setContentVersion, setWordCount, setNote, syncSavedNote, setConflictNote,
    setConflictKeepBothHtml, setConflictMergedTitle, setShowConflictPreview, setIsDirty,
    performSave, closingRef, metaRef, deletedRef, runCoordinatorSave, conflictNote,
    conflictKeepBothHtml, conflictMergedTitle, setTitle, setSharedWith, setSharedPermissions,
    setIsShared, canDelete, canEdit, canUploadFiles, attachments, setAttachments, setFolderId,
    setColor, remoteSyncLabel, markDirty, folders, isDirty, saveState, setShareOpen,
    sharedWith, shareOpen, sharedPermissions, showConflictPreview, applyServerNote, wordCount,
    externalContent, contentVersion, handleEditorDocChange, getHtmlRef,
  }
}
