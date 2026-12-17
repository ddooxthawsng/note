import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X, Trash2, Check, Loader2, Save, FolderOpen, Share2, ListChecks, History, RotateCcw, Link2, Eye, Edit3, Paperclip, AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import TiptapEditor, { toChecklistHtml } from '@/tools/notes/components/Editor/TiptapEditor'
import NoteAttachments, { primeNoteAttachmentPreview } from '@/tools/notes/components/Editor/NoteAttachments'
import CollaboratorPicker, { type ShareSelectionChange } from '@/tools/notes/components/CollaboratorPicker'
import ShareModal from '@/tools/notes/components/ShareModal'
import { getNote, updateNote, softDeleteNote, countWords, isRecentlyCreatedNote, waitForPendingNoteCreate } from '@/tools/notes/services/noteService'
import { createTask } from '@/tools/notes/tasks/services/taskService'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { canDeleteRole, canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { NoteSaveCoordinator, type SaveCallResult } from '@/tools/notes/utils/noteSaveCoordinator'
import type { Note, NoteAttachment, NoteDoc, NoteHistoryEntry, SharePermission } from '@/tools/notes/types/note'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import CustomSelect from '@/shared/components/CustomSelect'
import { ApiError, apiRequest, apiUpload } from '@/shared/lib/apiClient'
import { notifyDataChanged, onDataChanged } from '@/shared/lib/localCache'

type SaveState = 'idle' | 'saving' | 'saved'
const AUTOSAVE_MS = 1500
const WORD_COUNT_DEBOUNCE_MS = 300
const VISIBILITY_REFRESH_COOLDOWN_MS = 5000

export default function EditorModal() {
  const editingNoteId = useUiStore((s) => s.editingNoteId)
  if (!editingNoteId) return null
  return <EditorModalSession key={editingNoteId} noteId={editingNoteId} />
}

function EditorModalSession({ noteId }: { noteId: string }) {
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
  const [loadingNote, setLoadingNote] = useState(!initialNote)
  const [isDirty, setIsDirty] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [selectedHistoryIdx, setSelectedHistoryIdx] = useState(0)
  const [attachments, setAttachments] = useState<NoteAttachment[]>(initialNote?.attachments ?? [])
  const [attachmentBusy, setAttachmentBusy] = useState(false)
  const [attachmentProgress, setAttachmentProgress] = useState('')
  const [conflictNote, setConflictNote] = useState<Note | null>(null)
  const [showConflictPreview, setShowConflictPreview] = useState(false)

  const role = useMemo(
    () =>
      note
        ? resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email)
        : 'none',
    [note, user?.uid, user?.email],
  )
  const isOwner = role === 'owner'
  const canEdit = canEditRole(role)
  const canDelete = canDeleteRole(role)
  const canUploadFiles = user?.role === 'admin' || Boolean(user?.canUpload)
  const attachmentInputRef = useRef<HTMLInputElement>(null)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const coordinatorRef = useRef<NoteSaveCoordinator<Note> | null>(null)
  if (!coordinatorRef.current) {
    coordinatorRef.current = new NoteSaveCoordinator<Note>(initialNote?.updatedAt ?? null)
  }
  const getHtmlRef = useRef<(() => string) | null>(null)
  const latestContentRef = useRef(initialNote?.content ?? '')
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
    canEdit,
    isOwner,
    editorSignature,
  })
  metaRef.current = { title, folderId, color, isShared, canEdit, isOwner, editorSignature }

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
      return {
        ...prev,
        ...patch,
        wordCount: typeof patch.content === 'string' ? countWords(patch.content) : prev.wordCount,
        updatedAt: Date.now(),
        history: changed ? [noteHistoryEntry(prev), ...(prev.history ?? [])].slice(0, 30) : prev.history,
      }
    })
  }

  const applyServerNote = useCallback(
    (target: Note) => {
      coordinatorRef.current?.syncServerMeta(target.updatedAt ?? null)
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
      if (mountedRef.current) {
        if (saved) {
          setNote(saved)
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
      setShowConflictPreview(false)
      setIsDirty(coordinator.dirty)
      setSaveState(coordinator.saving ? 'saving' : coordinator.dirty ? 'idle' : 'saved')
      if (outcome.showToast) toast.success('Saved!')
      return
    }

    if (outcome.status === 'conflict') {
      if (outcome.serverNote) {
        setNote(outcome.serverNote)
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

  const markDirty = useCallback(() => {
    if (!metaRef.current.canEdit || deletedRef.current) return
    const coordinator = coordinatorRef.current!
    const seqAtSchedule = coordinator.markDirty()
    setIsDirty((prev) => (prev ? prev : true))
    setSaveState((prev) => (prev === 'idle' ? prev : 'idle'))
    if (coordinator.conflictNote) return
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void performSaveRef.current(seqAtSchedule, false)
    }, AUTOSAVE_MS)
  }, [])

  const handleEditorDocChange = useCallback(() => {
    markDirty()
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
        if (isInitial && !initialNote) setLoadingNote(true)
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
        if (accepted && !coordinator.dirty && !coordinator.conflictNote) {
          applyServerNote(target)
        } else {
          setNote(target)
          setAttachments(target.attachments ?? [])
          setSharedWith(target.sharedWith ?? [])
          setSharedPermissions(target.sharedPermissions ?? {})
        }
      } catch (err) {
        if (!active) return
        if (isInitial && !initialNote) {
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
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        !coordinator.dirty &&
        !coordinator.conflictNote &&
        !coordinator.saving &&
        Date.now() - lastCheckedAt >= VISIBILITY_REFRESH_COOLDOWN_MS
      ) {
        void loadFreshNote(false)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }
    const unsubRemote = onDataChanged(`note-remote:${noteId}`, () => {
      const coordinator = coordinatorRef.current!
      if (!coordinator.dirty && !coordinator.saving && !coordinator.conflictNote) {
        void loadFreshNote(false)
      }
    })

    return () => {
      active = false
      mountedRef.current = false
      latestContentRef.current = readCurrentContent()
      unsubRemote()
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

  function extractTaskLines(html: string) {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const itemText = Array.from(doc.querySelectorAll('li, [data-type="check-item"]'))
      .map((item) => item.textContent?.trim() ?? '')
      .filter(Boolean)
    const blockText = Array.from(doc.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, blockquote'))
      .map((item) => item.textContent?.trim() ?? '')
      .filter(Boolean)
    const lines = itemText.length ? itemText : blockText.length ? blockText : (doc.body.textContent ?? html).split(/\n+/)
    return lines
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
  }

  async function handleConvertToTasks() {
    if (!user || !canEdit) return
    const currentHtml = readCurrentContent()
    const lines = extractTaskLines(currentHtml || title)
    if (lines.length === 0) {
      toast.error('No task lines found')
      return
    }
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (wordTimerRef.current) {
      clearTimeout(wordTimerRef.current)
      wordTimerRef.current = null
    }
    setSaveState('saving')
    try {
      await Promise.all(lines.map((line) => createTask(user.uid, { title: line, dueDate: null })))
      const nextContent = toChecklistHtml(lines)
      const savedTitle = title || 'Untitled Note'
      const patch: Partial<NoteDoc> = {
        title: savedTitle,
        content: nextContent,
        color,
        type: 'list',
        lastEditedBy: user.email ?? user.displayName ?? null,
      }
      if (isOwner) {
        patch.folderId = folderId
        patch.isShared = isShared
      }
      const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
        const res = await updateNote(noteId, patch, {
          forceOverwrite: true,
          skipSingleNotify: true,
        })
        const nextUpdatedAt = res?.updatedAt ?? Date.now()
        coordinatorRef.current!.resolveLoadServer(nextUpdatedAt)
        return { result: res, updatedAt: nextUpdatedAt }
      })
      if (!mountedRef.current) return
      latestContentRef.current = nextContent
      setExternalContent(nextContent)
      setContentVersion((v) => v + 1)
      setWordCount(countWords(nextContent))
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote(patch as Partial<Note>)
      }
      setConflictNote(null)
      setShowConflictPreview(false)
      setIsDirty(false)
      setSaveState('saved')
      toast.success(`Created ${lines.length} tasks and converted note to checklist`)
    } catch (e) {
      if (!mountedRef.current) return
      setSaveState('idle')
      toast.error((e as Error).message)
    }
  }

  async function handleSaveImmediate() {
    await performSave(null, true)
  }

  async function handleClose() {
    if (closingRef.current) return
    const coordinator = coordinatorRef.current!
    if (attachmentBusy) {
      toast('Wait for the Telegram upload to finish.')
      return
    }
    if (coordinator.conflictNote) {
      toast.error('Hãy chọn giữ bản của bạn hoặc tải bản mới nhất trước khi đóng.')
      return
    }
    closingRef.current = true
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (wordTimerRef.current) {
      clearTimeout(wordTimerRef.current)
      wordTimerRef.current = null
    }
    const hadWork = coordinator.dirty || coordinator.saving
    if ((coordinator.dirty || coordinator.saving) && metaRef.current.canEdit && !deletedRef.current) {
      if (coordinator.dirty) setSaveState('saving')
      const flush = await coordinator.flushBeforeClose(runCoordinatorSave)
      if (!mountedRef.current) return
      if (!flush.canClose) {
        closingRef.current = false
        setIsDirty(coordinator.dirty)
        setSaveState('idle')
        if (flush.conflictNote) {
          setConflictNote(flush.conflictNote)
          setNote(flush.conflictNote)
          toast.error('Ghi chú vừa có thay đổi mới ở nơi khác — hãy chọn giữ bản nào trước khi đóng.')
        } else {
          toast.error('Failed to autosave: ' + ((flush.error as Error)?.message ?? 'Unknown error'))
        }
        return
      }
      setIsDirty(false)
      if (hadWork) toast.success('Autosaved before closing!')
    }
    setEditingNoteId(null)
  }

  async function handleResolveKeepMine() {
    const coordinator = coordinatorRef.current!
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setSaveState('saving')
    const outcome = await coordinator.resolveKeepMine(runCoordinatorSave)
    if (!mountedRef.current) return
    if (outcome.status === 'saved') {
      setConflictNote(coordinator.conflictNote)
      setShowConflictPreview(false)
      setIsDirty(coordinator.dirty)
      setSaveState(coordinator.dirty ? 'idle' : 'saved')
      if (outcome.showToast) toast.success('Saved!')
      return
    }
    if (outcome.status === 'conflict') {
      if (outcome.serverNote) setNote(outcome.serverNote)
      setConflictNote(coordinator.conflictNote)
      setIsDirty(coordinator.dirty)
      setSaveState('idle')
      toast.error('Ghi chú vừa được sửa ở nơi khác. Chọn "Giữ bản của tôi" hoặc "Tải bản mới nhất".')
      return
    }
    if (outcome.status === 'error') {
      setIsDirty(coordinator.dirty)
      setSaveState('idle')
      toast.error((outcome.error as Error)?.message ?? 'Failed to save note')
      return
    }
    setIsDirty(coordinator.dirty)
    setSaveState(coordinator.dirty ? 'idle' : 'saved')
  }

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

  async function handleDelete() {
    if (attachmentBusy || !canDelete) return
    deletedRef.current = true
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (wordTimerRef.current) {
      clearTimeout(wordTimerRef.current)
      wordTimerRef.current = null
    }
    try {
      await softDeleteNote(noteId)
      toast.success('Moved to trash')
      setEditingNoteId(null)
    } catch (e) {
      deletedRef.current = false
      toast.error((e as Error).message)
    }
  }

  async function handleUploadFiles(files: File[]): Promise<NoteAttachment[]> {
    if (!user || attachmentBusy || !canEdit) return []
    if (!canUploadFiles) {
      toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
      return []
    }

    setAttachmentBusy(true)
    let next = [...attachments]
    const uploaded: NoteAttachment[] = []
    try {
      for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
        const file = files[fileIndex]
        const formData = new FormData()
        formData.append('file', file, file.name)
        formData.append('sourceType', 'note')
        formData.append('noteId', noteId)

        const res = await apiUpload<{
          key?: string
          r2Key?: string
          fileName?: string
          mimeType?: string
          sizeBytes?: number
          url?: string
        }>('/api/files/upload', formData, (pct) =>
          setAttachmentProgress(`Uploading ${fileIndex + 1}/${files.length}: ${pct}%`),
        )

        const fileKey = res.key ?? res.r2Key
        if (!fileKey) {
          throw new Error('Upload failed: missing file key.')
        }

        const attachment: NoteAttachment = {
          id: crypto.randomUUID(),
          fileKey,
          fileName: res.fileName || file.name,
          mimeType: res.mimeType || file.type || 'application/octet-stream',
          size: res.sizeBytes ?? file.size,
          url: res.url,
        }
        primeNoteAttachmentPreview(attachment, file)
        uploaded.push(attachment)
        next = [...next, attachment]
        const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
          const res = await updateNote(noteId, { attachments: next })
          return { result: res, updatedAt: res?.updatedAt ?? null }
        })
        if (!mountedRef.current) return uploaded
        setAttachments(next)
        if (saved) {
          setNote(saved)
        } else {
          syncSavedNote({ attachments: next })
        }
        notifyDataChanged('storage')
      }
      toast.success(`${files.length} attachment(s) uploaded to Cloudflare`)
      return uploaded
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
      } else {
        toast.error((error as Error).message)
      }
      return uploaded
    } finally {
      if (mountedRef.current) {
        setAttachmentBusy(false)
        setAttachmentProgress('')
      }
    }
  }

  async function handleDeleteAttachment(attachment: NoteAttachment) {
    if (attachmentBusy || !canEdit) return
    const confirmed = await confirmDialog(
      'Remove attachment',
      'Remove this attachment from the note?',
      'Remove',
    )
    if (!confirmed) return
    setAttachmentBusy(true)
    try {
      const next = attachments.filter((item) => item.id !== attachment.id)
      const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
        const res = await updateNote(noteId, { attachments: next })
        return { result: res, updatedAt: res?.updatedAt ?? null }
      })
      if (!mountedRef.current) return
      setAttachments(next)
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote({ attachments: next })
      }
      if (attachment.fileKey) {
        await apiRequest(`/api/files/${encodeURIComponent(attachment.fileKey)}`, {
          method: 'DELETE',
        }).catch(() => undefined)
        notifyDataChanged('storage')
      }
      toast.success('Attachment removed')
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      if (mountedRef.current) setAttachmentBusy(false)
    }
  }

  async function handleRestoreHistory(entry: NoteHistoryEntry) {
    if (!canEdit) return
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (wordTimerRef.current) {
      clearTimeout(wordTimerRef.current)
      wordTimerRef.current = null
    }
    setSaveState('saving')
    try {
      const restoredTitle = entry.title || 'Untitled Note'
      const patch: Partial<NoteDoc> = {
        title: restoredTitle,
        content: entry.content,
        tags: entry.tags,
        type: entry.type,
        color: entry.color,
        lastEditedBy: user?.email ?? user?.displayName ?? null,
      }
      if (isOwner) {
        patch.folderId = entry.folderId
        patch.isShared = entry.isShared ?? false
      }
      const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
        const res = await updateNote(noteId, patch, {
          forceOverwrite: true,
          skipSingleNotify: true,
        })
        const nextUpdatedAt = res?.updatedAt ?? Date.now()
        coordinatorRef.current!.resolveLoadServer(nextUpdatedAt)
        return { result: res, updatedAt: nextUpdatedAt }
      })
      if (!mountedRef.current) return
      metaRef.current.title = restoredTitle
      metaRef.current.color = entry.color
      if (isOwner) {
        metaRef.current.folderId = entry.folderId
        metaRef.current.isShared = entry.isShared ?? false
      }
      setTitle(restoredTitle)
      latestContentRef.current = entry.content
      setExternalContent(entry.content)
      setContentVersion((v) => v + 1)
      setWordCount(countWords(entry.content))
      if (isOwner) {
        setFolderId(entry.folderId)
        setIsShared(entry.isShared ?? false)
      }
      setColor(entry.color)
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote(patch as Partial<Note>)
      }
      setConflictNote(null)
      setShowConflictPreview(false)
      setIsDirty(false)
      setSaveState('saved')
      setHistoryOpen(false)
      toast.success('History restored')
    } catch (e) {
      if (!mountedRef.current) return
      setSaveState('idle')
      toast.error((e as Error).message)
    }
  }

  const history = note?.history ?? []

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4">
      {/* Backdrop */}
      <div
        onClick={handleClose}
        className="absolute inset-0 bg-black/45 backdrop-blur-[3px] transition-opacity animate-fade-in"
      />

      {/* Modal Card */}
      <div
        className={cn(
          "relative z-10 flex h-[100dvh] sm:h-[88vh] w-full max-w-5xl flex-col rounded-none sm:rounded-2xl border transition-all animate-scale-in shadow-2xl",
          color === 'red' ? 'bg-[#fdf2f0] border-[#fad2cf] dark:bg-[#291615] dark:border-[#5f2e2a]' :
          color === 'amber' ? 'bg-[#fefaf0] border-[#feebb7] dark:bg-[#2a2015] dark:border-[#624a2f]' :
          color === 'teal' ? 'bg-[#f0faf2] border-[#ceead6] dark:bg-[#15291a] dark:border-[#2c4e38]' :
          color === 'blue' ? 'bg-[#f0f4fa] border-[#d2e3fc] dark:bg-[#151f29] dark:border-[#293d56]' :
          color === 'purple' ? 'bg-[#faf0ff] border-[#ebd4fc] dark:bg-[#211529] dark:border-[#422d56]' :
          'bg-canvas border-hairline dark:bg-dark dark:border-gray-800'
        )}
      >
        
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-3 sm:px-6 sm:py-4 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <button
              onClick={handleClose}
              className="rounded-md p-1.5 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100 transition-colors"
              aria-label="Close modal"
            >
              <X size={18} />
            </button>
            {note && !isOwner && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                  canEdit
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : 'bg-primary/10 text-primary',
                )}
              >
                {canEdit ? <Edit3 size={11} /> : <Eye size={11} />}
                {canEdit ? 'Có thể sửa' : 'Chỉ xem'}
              </span>
            )}
            {note?.lastEditedBy && (
              <span className="hidden md:inline-flex items-center rounded-full bg-canvas-soft px-2.5 py-0.5 text-[11px] text-ink-muted dark:bg-dark-elevated">
                Edited by {note.lastEditedBy}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
            {/* Folder selection dropdown (owner only) */}
            <div className="flex items-center gap-1.5 text-sm text-ink-muted">
              <FolderOpen size={16} />
              {isOwner ? (
                <CustomSelect
                  size="sm"
                  ariaLabel="Folder"
                  value={folderId || ''}
                  onChange={(val) => {
                    const nextFolder = val || null
                    metaRef.current.folderId = nextFolder
                    setFolderId(nextFolder)
                    markDirty()
                  }}
                  options={[
                    { value: '', label: 'No Folder' },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  className="min-w-[120px]"
                />
              ) : (
                <span className="rounded-md border border-hairline bg-canvas-soft px-2.5 py-1 text-xs font-medium text-ink-muted dark:border-gray-800 dark:bg-dark-elevated">
                  {folders.find((f) => f.id === folderId)?.name || 'Shared'}
                </span>
              )}
            </div>

            {/* Save Button */}
            {canEdit && (
              <button
                onClick={handleSaveImmediate}
                disabled={!isDirty || saveState === 'saving'}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 select-none",
                  isDirty
                    ? "bg-primary text-white hover:bg-primary-hover shadow-sm"
                    : "bg-canvas-card text-ink-muted/50 dark:bg-dark-elevated dark:text-gray-500 cursor-not-allowed"
                )}
              >
                {saveState === 'saving' ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : saveState === 'saved' && !isDirty ? (
                  <Check size={15} className="text-success" />
                ) : (
                  <Save size={15} className={cn(isDirty && "animate-pulse")} />
                )}
                {saveState === 'saved' && !isDirty ? 'Saved' : 'Save'}
              </button>
            )}

            <button
              onClick={() => setHistoryOpen((open) => !open)}
              disabled={history.length === 0}
              title="Note history"
              className={cn(
                "rounded-md p-2 transition-colors",
                history.length === 0
                  ? "cursor-not-allowed text-ink-muted/35"
                  : historyOpen
                    ? "bg-primary/10 text-primary"
                    : "text-ink-muted hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated",
              )}
            >
              <History size={18} />
            </button>

            {/* Convert to tasks Button */}
            {canEdit && (
              <button
                onClick={handleConvertToTasks}
                title="Convert note to tasks"
                className="rounded-md p-2 text-ink-muted transition-colors hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
              >
                <ListChecks size={18} />
              </button>
            )}

            {/* Share & Collaborate Button */}
            <button
              onClick={() => {
                setShareOpen((open) => !open)
                setHistoryOpen(false)
              }}
              title="Share & collaborate"
              className={cn(
                "inline-flex items-center gap-1 rounded-md p-2 text-xs font-medium transition-colors animate-fade-in",
                isShared || sharedWith.length > 0
                  ? "text-success bg-success/15 hover:bg-success/20"
                  : "text-ink-muted hover:bg-canvas-card dark:hover:bg-dark-elevated"
              )}
            >
              <Share2 size={18} />
              {sharedWith.length > 0 && <span className="hidden sm:inline">{sharedWith.length}</span>}
            </button>

            {/* Delete Button (Owner only) */}
            {canDelete && (
              <button
                onClick={handleDelete}
                aria-label="Delete note"
                className="rounded-md p-2 text-ink-muted hover:bg-canvas-card hover:text-error dark:hover:bg-dark-elevated transition-colors"
              >
                <Trash2 size={18} />
              </button>
            )}
          </div>
        </div>

        <ShareModal
          open={shareOpen}
          title="Chia sẻ & Cộng tác"
          subtitle={
            isOwner
              ? 'Chọn tài khoản và phân quyền Chỉ xem hoặc Chỉnh sửa (không ai có thể xoá bản ghi của bạn).'
              : 'Danh sách tài khoản được chia sẻ trên ghi chú này.'
          }
          onClose={() => setShareOpen(false)}
          footer={
            isOwner ? (
              <button
                type="button"
                onClick={handleToggleShare}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                  isShared
                    ? "bg-success/15 text-success hover:bg-success/20"
                    : "border border-hairline bg-canvas text-ink-body hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-300"
                )}
              >
                <Link2 size={14} />
                {isShared ? 'Đang bật Link công khai (Tắt)' : 'Tạo Link xem công khai'}
              </button>
            ) : null
          }
        >
          <CollaboratorPicker
            sharedWith={sharedWith}
            sharedPermissions={sharedPermissions}
            canEdit={isOwner}
            onChange={handleUpdateCollaborators}
            emptyText="Chưa chia sẻ với tài khoản nào. Chọn tài khoản đã duyệt hoặc nhập email để phân quyền."
          />
        </ShareModal>

        {historyOpen && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-3 sm:p-6 backdrop-blur-sm animate-fade-in">
            <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
              <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
                <div className="flex items-center gap-2">
                  <History size={18} className="text-primary" />
                  <h3 className="font-serif text-lg font-medium text-ink dark:text-gray-100">
                    Lịch sử phiên bản ({history.length}/30)
                  </h3>
                </div>
                <button
                  onClick={() => setHistoryOpen(false)}
                  className="rounded-md p-1.5 text-ink-muted hover:bg-canvas-card dark:hover:bg-dark"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex min-h-0 flex-1 flex-col md:flex-row">
                {/* Version list */}
                <div className="max-h-56 w-full overflow-y-auto border-b border-hairline bg-canvas-soft/60 p-2.5 dark:border-gray-800 dark:bg-dark/40 md:max-h-none md:w-72 md:border-b-0 md:border-r">
                  <div className="space-y-1.5">
                    {history.map((item, index) => {
                      const active = selectedHistoryIdx === index
                      return (
                        <button
                          key={`${item.savedAt}-${index}`}
                          type="button"
                          onClick={() => setSelectedHistoryIdx(index)}
                          className={cn(
                            'w-full rounded-lg border p-2.5 text-left transition',
                            active
                              ? 'border-primary bg-primary/10 dark:bg-primary/15'
                              : 'border-hairline bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark-elevated',
                          )}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2">
                            <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                              v{history.length - index}
                            </span>
                            <span className="text-[11px] text-ink-muted">
                              {new Date(item.savedAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                            {item.title || 'Untitled Note'}
                          </p>
                          <p className="mt-0.5 text-[11px] text-ink-muted">
                            {item.wordCount} từ
                          </p>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Selected version preview */}
                <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-6">
                  {history[selectedHistoryIdx] ? (
                    <>
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3 dark:border-gray-800">
                        <div className="min-w-0">
                          <h4 className="truncate font-serif text-xl font-medium text-ink dark:text-gray-100">
                            {history[selectedHistoryIdx].title || 'Untitled Note'}
                          </h4>
                          <p className="text-xs text-ink-muted">
                            Lưu lúc {new Date(history[selectedHistoryIdx].savedAt).toLocaleString()} · {history[selectedHistoryIdx].wordCount} từ
                          </p>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleRestoreHistory(history[selectedHistoryIdx])}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
                          >
                            <RotateCcw size={14} /> Khôi phục phiên bản này
                          </button>
                        )}
                      </div>
                      <div
                        className="prose dark:prose-invert max-w-none flex-1 overflow-y-auto rounded-xl border border-hairline bg-canvas-soft/40 p-4 text-sm dark:border-gray-800 dark:bg-dark/30"
                        dangerouslySetInnerHTML={{
                          __html: history[selectedHistoryIdx].content || '<p class="italic text-ink-muted">Trống</p>',
                        }}
                      />
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-8 py-6">
          {loadingNote ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="animate-spin text-primary" />
            </div>
          ) : (
            <div className="flex flex-col h-full">
              {conflictNote && (
                <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm dark:bg-amber-500/15">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-medium">
                      <AlertTriangle size={16} className="shrink-0" />
                      <span>
                        Ghi chú vừa được cập nhật bởi {conflictNote.lastEditedBy || 'phiên khác'}
                        {conflictNote.updatedAt
                          ? ` lúc ${new Date(conflictNote.updatedAt).toLocaleTimeString()}`
                          : ''}
                        . Tự động lưu tạm dừng để tránh đè dữ liệu.
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowConflictPreview((v) => !v)}
                        className="rounded-lg border border-amber-500/40 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
                      >
                        {showConflictPreview ? 'Ẩn so sánh' : 'Xem bản mới'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          coordinatorRef.current!.resolveLoadServer(conflictNote.updatedAt ?? null)
                          applyServerNote(conflictNote)
                          setIsDirty(false)
                          setSaveState('saved')
                          setConflictNote(null)
                          setShowConflictPreview(false)
                          toast.success('Đã tải bản mới nhất')
                        }}
                        className="rounded-lg border border-amber-500/50 bg-canvas px-3 py-1 text-xs font-semibold text-ink hover:bg-canvas-card dark:bg-dark dark:text-gray-100"
                      >
                        Tải bản mới nhất
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveKeepMine()}
                        className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                      >
                        Giữ bản của tôi
                      </button>
                    </div>
                  </div>
                  {showConflictPreview && (
                    <div className="mt-3 rounded-lg border border-amber-500/30 bg-canvas/80 p-3 dark:bg-dark/60">
                      <div className="mb-1 text-xs font-semibold text-ink-muted">
                        Bản mới trên server: {conflictNote.title || 'Untitled Note'}
                      </div>
                      <div
                        className="prose prose-sm dark:prose-invert max-h-48 overflow-y-auto max-w-none"
                        dangerouslySetInnerHTML={{
                          __html: conflictNote.content || '<p class="italic text-ink-muted">Trống</p>',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              <input
                value={title}
                readOnly={!canEdit}
                onChange={(e) => {
                  const nextTitle = e.target.value
                  metaRef.current.title = nextTitle
                  setTitle(nextTitle)
                  markDirty()
                }}
                placeholder="Untitled Note"
                className="mb-1 w-full bg-transparent font-serif text-3xl font-normal text-ink dark:text-gray-100 outline-none placeholder:text-gray-300 dark:placeholder:text-gray-700"
              />

              <div className="mb-4 flex items-center justify-between border-b border-hairline/45 pb-2 dark:border-gray-800">
                <div className="text-xs text-ink-muted font-medium">
                  {attachmentProgress || `${wordCount} words`}
                </div>
                
                {/* Color Selector circles */}
                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-ink-muted font-medium">Màu:</span>
                    <button
                      onClick={() => {
                        metaRef.current.color = null
                        setColor(null)
                        markDirty()
                      }}
                      className={cn(
                        "h-4 w-4 rounded-full border border-hairline transition hover:scale-110",
                        color === null ? "ring-2 ring-primary ring-offset-2 dark:ring-offset-dark" : ""
                      )}
                      style={{ backgroundColor: '#efe9de' }}
                      title="Mặc định"
                    />
                    {(['red', 'amber', 'teal', 'blue', 'purple'] as const).map((colorKey) => {
                      const bgColors = {
                        red: '#fad2cf',
                        amber: '#feebb7',
                        teal: '#ceead6',
                        blue: '#d2e3fc',
                        purple: '#ebd4fc',
                      }
                      return (
                        <button
                          key={colorKey}
                          onClick={() => {
                            metaRef.current.color = colorKey
                            setColor(colorKey)
                            markDirty()
                          }}
                          className={cn(
                            "h-4 w-4 rounded-full border border-hairline transition hover:scale-110",
                            color === colorKey ? "ring-2 ring-primary ring-offset-2 dark:ring-offset-dark" : ""
                          )}
                          style={{ backgroundColor: bgColors[colorKey] }}
                          title={colorKey}
                        />
                      )
                    })}
                  </div>
                )}
              </div>

              <div className="flex-1">
                {canEdit && (
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <input
                      ref={attachmentInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? [])
                        if (files.length) void handleUploadFiles(files)
                        e.target.value = ''
                      }}
                    />
                    <button
                      type="button"
                      disabled={!canUploadFiles || attachmentBusy}
                      onClick={() => attachmentInputRef.current?.click()}
                      title={
                        canUploadFiles
                          ? 'Đính kèm tài liệu lên Cloudflare'
                          : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas-soft px-2.5 py-1 text-xs font-medium text-ink-body transition hover:border-primary/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-300"
                    >
                      {attachmentBusy ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
                      <span>Đính kèm tài liệu</span>
                    </button>
                    {!canUploadFiles && (
                      <span className="text-xs text-amber-600 dark:text-amber-400">
                        Bạn chưa được Admin cấp quyền upload tài liệu.
                      </span>
                    )}
                  </div>
                )}
                <NoteAttachments
                  attachments={attachments}
                  busy={attachmentBusy}
                  canDelete={canEdit}
                  onDelete={(attachment) => void handleDeleteAttachment(attachment)}
                />
                <TiptapEditor
                  content={externalContent}
                  contentVersion={contentVersion}
                  onDocChange={handleEditorDocChange}
                  getHtmlRef={getHtmlRef}
                  editable={canEdit}
                  uploading={attachmentBusy}
                  onUploadFiles={canEdit ? (files) => handleUploadFiles(files) : undefined}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
