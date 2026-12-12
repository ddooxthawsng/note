import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Editor } from '@tiptap/react'
import * as Y from 'yjs'
import { X, Trash2, Check, Loader2, Save, FolderOpen, Share2, ListChecks, History, RotateCcw, Link2, Eye, Edit3, Paperclip, WifiOff } from 'lucide-react'
import toast from 'react-hot-toast'
import TiptapEditor, { toChecklistHtml } from '@/tools/notes/components/Editor/TiptapEditor'
import NoteAttachments, { primeNoteAttachmentPreview } from '@/tools/notes/components/Editor/NoteAttachments'
import CollaboratorPicker, { type ShareSelectionChange } from '@/tools/notes/components/CollaboratorPicker'
import ShareModal from '@/tools/notes/components/ShareModal'
import { getNote, updateNote, softDeleteNote, countWords } from '@/tools/notes/services/noteService'
import {
  YjsNoteProvider,
  applyStringDiffToYText,
  computeAdjustedCursor,
  pickCollaboratorColor,
  type CollabConnectionStatus,
  type CollabPeer,
} from '@/tools/notes/services/yjsNoteProvider'
import { createTask } from '@/tools/notes/tasks/services/taskService'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { canDeleteRole, canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import type { Note, NoteAttachment, NoteDoc, NoteHistoryEntry, SharePermission } from '@/tools/notes/types/note'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import CustomSelect from '@/shared/components/CustomSelect'
import { ApiError, apiRequest, apiUpload } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'

type SaveState = 'idle' | 'saving' | 'saved'
const AUTOSAVE_MS = 2000
const WORD_COUNT_DEBOUNCE_MS = 300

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

  const [collab, setCollab] = useState<YjsNoteProvider | null>(null)
  const [editorInstance, setEditorInstance] = useState<Editor | null>(null)
  const [collabStatus, setCollabStatus] = useState<CollabConnectionStatus>('connecting')
  const [collabSynced, setCollabSynced] = useState(false)
  const [collabPeers, setCollabPeers] = useState<CollabPeer[]>([])
  const [needsSeed, setNeedsSeed] = useState(false)
  const [roomIsEmpty, setRoomIsEmpty] = useState(false)
  const [hasYjsUpdates, setHasYjsUpdates] = useState(false)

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
  const titleInputRef = useRef<HTMLInputElement>(null)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const dirtyRef = useRef(false)
  const editSeqRef = useRef(0)
  const saveInFlightRef = useRef(false)
  const saveQueuedRef = useRef(false)
  const seededRef = useRef(false)
  const getHtmlRef = useRef<(() => string) | null>(null)
  const latestContentRef = useRef(initialNote?.content ?? '')
  const collabRef = useRef<YjsNoteProvider | null>(null)
  const titleRef = useRef(title)
  titleRef.current = title
  const mountedRef = useRef(true)
  const closingRef = useRef(false)
  const deletedRef = useRef(false)

  const editorSignature = user?.email ?? user?.displayName ?? null
  const collabUser = useMemo(
    () => ({
      name: user?.displayName || user?.email?.split('@')[0] || 'User',
      color: pickCollaboratorColor(user?.uid || user?.email || 'anon'),
    }),
    [user?.displayName, user?.email, user?.uid],
  )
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
      collabSeq: collabRef.current?.getLatestServerSeq() ?? 0,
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

  async function performSave(expectedSeq: number | null, showToast: boolean) {
    if (!metaRef.current.canEdit || !dirtyRef.current || deletedRef.current) return
    if (expectedSeq !== null && editSeqRef.current !== expectedSeq) return
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true
      return
    }

    saveInFlightRef.current = true
    setSaveState('saving')
    const seqAtSave = editSeqRef.current
    const patch = buildPatch()
    try {
      const saved = await updateNote(noteId, patch, { skipSingleNotify: true })
      if (!mountedRef.current) return
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote(patch as Partial<Note>)
      }
      if (editSeqRef.current === seqAtSave && !saveQueuedRef.current) {
        dirtyRef.current = false
        setIsDirty(false)
        setSaveState('saved')
      }
      if (showToast) toast.success('Saved!')
    } catch (e) {
      if (!mountedRef.current) return
      setSaveState('idle')
      toast.error((e as Error).message)
    } finally {
      saveInFlightRef.current = false
      if (saveQueuedRef.current && mountedRef.current && !deletedRef.current) {
        saveQueuedRef.current = false
        void performSaveRef.current(null, false)
      }
    }
  }

  const performSaveRef = useRef(performSave)
  performSaveRef.current = performSave

  const markDirty = useCallback(() => {
    if (!metaRef.current.canEdit || deletedRef.current) return
    dirtyRef.current = true
    editSeqRef.current += 1
    const seqAtSchedule = editSeqRef.current
    setIsDirty((prev) => (prev ? prev : true))
    setSaveState((prev) => (prev === 'idle' ? prev : 'idle'))
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void performSaveRef.current(seqAtSchedule, false)
    }, AUTOSAVE_MS)
  }, [])

  const scheduleWordCount = useCallback(() => {
    if (wordTimerRef.current) clearTimeout(wordTimerRef.current)
    wordTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return
      setWordCount(countWords(readCurrentContent()))
    }, WORD_COUNT_DEBOUNCE_MS)
  }, [readCurrentContent])

  // Load fresh metadata + connect YjsNoteProvider WebSocket room
  useEffect(() => {
    let active = true
    mountedRef.current = true
    seededRef.current = false
    setCollabSynced(false)
    setNeedsSeed(false)
    setRoomIsEmpty(false)
    setHasYjsUpdates(false)

    const provider = new YjsNoteProvider({
      noteId,
      user: {
        uid: user?.uid ?? 'anon',
        name: collabUser.name,
        color: collabUser.color,
        role: role === 'none' ? 'view' : role,
      },
      onStatusChange: (status) => {
        if (active) setCollabStatus(status)
      },
      onSynced: (info) => {
        if (!active) return
        setCollabSynced(true)
        setRoomIsEmpty(info.isEmpty)
        setNeedsSeed(info.needsSeed)
        if (!info.isEmpty) {
          setHasYjsUpdates(true)
          const syncedTitle = yTitle.toString()
          if (yTitle.length > 0 && syncedTitle !== titleRef.current) {
            metaRef.current.title = syncedTitle
            setTitle(syncedTitle)
          }
          if (yMeta.has('color')) {
            const syncedColor = yMeta.get('color') ?? null
            metaRef.current.color = syncedColor
            setColor(syncedColor)
          }
        }
      },
      onRemoteUpdate: () => {
        if (!active) return
        setHasYjsUpdates(true)
        setRoomIsEmpty(false)
        scheduleWordCount()
      },
      onLocalEdit: () => {
        if (!active) return
        markDirty()
        scheduleWordCount()
      },
      onPresence: (peers) => {
        if (active) setCollabPeers(peers)
      },
      onMetaUpdated: (patch) => {
        if (!active) return
        if ('folderId' in patch) {
          const nextFolder = (patch.folderId as string | null | undefined) ?? null
          metaRef.current.folderId = nextFolder
          setFolderId(nextFolder)
        }
        if ('isShared' in patch) {
          const nextShared = Boolean(patch.isShared)
          metaRef.current.isShared = nextShared
          setIsShared(nextShared)
        }
        if (Array.isArray(patch.attachments)) {
          setAttachments(patch.attachments as NoteAttachment[])
        }
      },
      onAclChanged: (info) => {
        if (!active) return
        if (info.revoked) {
          toast.error('Quyền truy cập ghi chú đã bị thu hồi.')
          setEditingNoteId(null)
          return
        }
        void getNote(noteId, { bypassCache: true }).then((fresh) => {
          if (!active || !fresh) return
          setNote(fresh)
          setSharedWith(fresh.sharedWith ?? [])
          setSharedPermissions(fresh.sharedPermissions ?? {})
        })
      },
      onNoteDeleted: () => {
        if (!active) return
        deletedRef.current = true
        toast.error('Ghi chú này đã bị xóa.')
        setEditingNoteId(null)
      },
      onError: (msg) => {
        if (active) toast.error(msg)
      },
    })
    collabRef.current = provider
    setCollab(provider)

    const yTitle = provider.doc.getText('title')
    const yMeta = provider.doc.getMap<string | null>('meta')

    const handleTitleYjs = (_events: Y.YTextEvent, tr: Y.Transaction) => {
      if (!active || tr.origin === 'local-title') return
      const next = yTitle.toString()
      const prev = titleRef.current
      if (next === prev) return
      const input = titleInputRef.current
      const isFocused = typeof document !== 'undefined' && input && document.activeElement === input
      const selStart = input?.selectionStart ?? next.length
      const selEnd = input?.selectionEnd ?? next.length
      metaRef.current.title = next
      setTitle(next)
      if (isFocused && input) {
        const adjusted = computeAdjustedCursor(prev, next, selStart, selEnd)
        requestAnimationFrame(() => {
          if (titleInputRef.current === input && document.activeElement === input) {
            input.setSelectionRange(adjusted.start, adjusted.end)
          }
        })
      }
    }

    const handleMetaYjs = (_events: Y.YMapEvent<string | null>, tr: Y.Transaction) => {
      if (!active || tr.origin === 'local-meta') return
      if (yMeta.has('color')) {
        const nextColor = yMeta.get('color') ?? null
        metaRef.current.color = nextColor
        setColor(nextColor)
      }
    }

    yTitle.observe(handleTitleYjs)
    yMeta.observe(handleMetaYjs)

    async function loadFreshNote() {
      try {
        if (!initialNote) setLoadingNote(true)
        const target = await getNote(noteId, { bypassCache: true })
        if (!active) return
        if (!target) {
          toast.error('Note not found')
          setEditingNoteId(null)
          return
        }
        setNote(target)
        setSharedWith(target.sharedWith ?? [])
        setSharedPermissions(target.sharedPermissions ?? {})
        setAttachments(target.attachments ?? [])
        setFolderId(target.folderId ?? null)
        metaRef.current.folderId = target.folderId ?? null
        setIsShared(target.isShared ?? false)
        metaRef.current.isShared = target.isShared ?? false
        if (!initialNote) {
          if (yTitle.length === 0) {
            setTitle(target.title)
            metaRef.current.title = target.title
          }
          if (!yMeta.has('color')) {
            setColor(target.color ?? null)
            metaRef.current.color = target.color ?? null
          }
          latestContentRef.current = target.content
          setWordCount(countWords(target.content))
        }
      } catch (err) {
        if (active && !initialNote) {
          toast.error((err as Error).message)
          setEditingNoteId(null)
        }
      } finally {
        if (active) setLoadingNote(false)
      }
    }
    void loadFreshNote()

    return () => {
      active = false
      mountedRef.current = false
      yTitle.unobserve(handleTitleYjs)
      yMeta.unobserve(handleMetaYjs)
      provider.flushPendingUpdates()
      if (dirtyRef.current && metaRef.current.canEdit && !deletedRef.current && !closingRef.current) {
        void updateNote(noteId, buildPatch(), { skipSingleNotify: true }).catch(() => undefined)
      }
      provider.destroy()
      if (collabRef.current === provider) collabRef.current = null
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (wordTimerRef.current) {
        clearTimeout(wordTimerRef.current)
        wordTimerRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId])

  useEffect(() => {
    if (!collab) return
    collab.updateLocalUser({
      uid: user?.uid ?? 'anon',
      name: collabUser.name,
      color: collabUser.color,
      role: role === 'none' ? 'view' : role,
    })
  }, [collab, collabUser, role, user?.uid])

  // Single-seeder initialization: runs once when server grants seed lease
  useEffect(() => {
    if (!collab || !needsSeed || !note || !editorInstance || seededRef.current) return
    seededRef.current = true
    const yTitle = collab.doc.getText('title')
    const yMeta = collab.doc.getMap<string | null>('meta')
    collab.runSeed(() => {
      collab.doc.transact(() => {
        if (yTitle.length === 0 && note.title) {
          yTitle.insert(0, note.title)
        }
        if (!yMeta.has('color')) {
          yMeta.set('color', note.color ?? null)
        }
      }, 'seed')

      if (note.content && note.content.trim() && editorInstance.isEmpty) {
        editorInstance.commands.setContent(note.content, false)
      }
    })
    setNeedsSeed(false)
    setRoomIsEmpty(false)
    setHasYjsUpdates(true)
    setWordCount(countWords(readCurrentContent()))
  }, [collab, editorInstance, needsSeed, note, readCurrentContent])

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
        collabSeq: collabRef.current?.getLatestServerSeq() ?? 0,
      }
      if (isOwner) {
        patch.folderId = folderId
        patch.isShared = isShared
      }
      if (editorInstance && !editorInstance.isDestroyed) {
        editorInstance.commands.setContent(nextContent, true)
      }
      collabRef.current?.flushPendingUpdates()
      const saved = await updateNote(noteId, patch, { skipSingleNotify: true })
      if (!mountedRef.current) return
      latestContentRef.current = nextContent
      setWordCount(countWords(nextContent))
      if (saved) setNote(saved)
      else syncSavedNote(patch as Partial<Note>)
      dirtyRef.current = false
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
    if (attachmentBusy) {
      toast('Wait for the Telegram upload to finish.')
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
    if (dirtyRef.current && metaRef.current.canEdit && !deletedRef.current) {
      // Flush Yjs WS updates and persist D1 snapshot on close
      collabRef.current?.flushPendingUpdates()
      const patch = buildPatch()
      dirtyRef.current = false
      setIsDirty(false)
      setSaveState('saving')
      try {
        await updateNote(noteId, patch, { skipSingleNotify: true })
        syncSavedNote(patch as Partial<Note>)
        toast.success('Autosaved before closing!')
      } catch (e) {
        closingRef.current = false
        dirtyRef.current = true
        setIsDirty(true)
        setSaveState('idle')
        toast.error('Failed to autosave: ' + (e as Error).message)
        return
      }
    } else {
      collabRef.current?.flushPendingUpdates()
    }
    setEditingNoteId(null)
  }

  async function handleUpdateCollaborators(next: ShareSelectionChange) {
    if (!isOwner) return
    try {
      await updateNote(noteId, {
        sharedWith: next.sharedWith,
        sharedPermissions: next.sharedPermissions,
      })
      if (!mountedRef.current) return
      setSharedWith(next.sharedWith)
      setSharedPermissions(next.sharedPermissions)
      syncSavedNote({ sharedWith: next.sharedWith, sharedPermissions: next.sharedPermissions })
      toast.success('Đã cập nhật danh sách chia sẻ')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleToggleShare() {
    if (!isOwner) return
    const nextShared = !isShared
    try {
      await updateNote(noteId, { isShared: nextShared })
      if (!mountedRef.current) return
      metaRef.current.isShared = nextShared
      setIsShared(nextShared)
      syncSavedNote({ isShared: nextShared })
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
        await updateNote(noteId, { attachments: next })
        if (!mountedRef.current) return uploaded
        setAttachments(next)
        syncSavedNote({ attachments: next })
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
      await updateNote(noteId, { attachments: next })
      if (!mountedRef.current) return
      setAttachments(next)
      syncSavedNote({ attachments: next })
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
        collabSeq: collabRef.current?.getLatestServerSeq() ?? 0,
      }
      if (isOwner) {
        patch.folderId = entry.folderId
        patch.isShared = entry.isShared ?? false
      }
      if (collabRef.current) {
        const yTitle = collabRef.current.doc.getText('title')
        const yMeta = collabRef.current.doc.getMap<string | null>('meta')
        collabRef.current.doc.transact(() => {
          applyStringDiffToYText(yTitle, restoredTitle, 'local-title')
          yMeta.set('color', entry.color ?? null)
        }, 'local-meta')
      }
      if (editorInstance && !editorInstance.isDestroyed) {
        editorInstance.commands.setContent(entry.content, true)
      }
      collabRef.current?.flushPendingUpdates()
      const saved = await updateNote(noteId, patch, { skipSingleNotify: true })
      if (!mountedRef.current) return
      metaRef.current.title = restoredTitle
      metaRef.current.color = entry.color
      if (isOwner) {
        metaRef.current.folderId = entry.folderId
        metaRef.current.isShared = entry.isShared ?? false
      }
      setTitle(restoredTitle)
      latestContentRef.current = entry.content
      setWordCount(countWords(entry.content))
      if (isOwner) {
        setFolderId(entry.folderId)
        setIsShared(entry.isShared ?? false)
      }
      setColor(entry.color)
      if (saved) setNote(saved)
      else syncSavedNote(patch as Partial<Note>)
      dirtyRef.current = false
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
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium',
                collabStatus === 'connected' && collabSynced
                  ? 'bg-success/15 text-success'
                  : collabStatus === 'offline'
                    ? 'bg-canvas-card text-ink-muted dark:bg-dark-elevated'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
              )}
              title={`Trạng thái đồng bộ CRDT: ${collabStatus}`}
            >
              {collabStatus === 'offline' ? (
                <WifiOff size={11} />
              ) : (
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    collabStatus === 'connected' && collabSynced
                      ? 'bg-success'
                      : 'bg-amber-500 animate-pulse',
                  )}
                />
              )}
              {collabStatus === 'connected' && collabSynced
                ? 'Live'
                : collabStatus === 'offline'
                  ? 'Offline'
                  : 'Syncing…'}
            </span>
            {collabPeers.length > 0 && (
              <div className="hidden sm:flex items-center -space-x-1.5 pl-1" title="Đang cùng xem / sửa">
                {collabPeers.slice(0, 5).map((peer) => (
                  <span
                    key={peer.userId}
                    title={`${peer.displayName} (${peer.role === 'owner' ? 'Owner' : peer.canEdit ? 'Edit' : 'View'})`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-canvas text-[10px] font-bold text-white shadow-sm dark:border-dark"
                    style={{ backgroundColor: peer.color }}
                  >
                    {(peer.displayName || 'U').slice(0, 1).toUpperCase()}
                  </span>
                ))}
                {collabPeers.length > 5 && (
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border-2 border-canvas bg-canvas-card text-[10px] font-semibold text-ink-muted dark:border-dark dark:bg-dark-elevated">
                    +{collabPeers.length - 5}
                  </span>
                )}
              </div>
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
              <input
                ref={titleInputRef}
                value={title}
                readOnly={!canEdit || !collabSynced}
                onChange={(e) => {
                  const nextTitle = e.target.value
                  metaRef.current.title = nextTitle
                  setTitle(nextTitle)
                  if (collabRef.current) {
                    applyStringDiffToYText(
                      collabRef.current.doc.getText('title'),
                      nextTitle,
                      'local-title',
                    )
                  }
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
                        if (collabRef.current) {
                          collabRef.current.doc.transact(() => {
                            collabRef.current?.doc.getMap<string | null>('meta').set('color', null)
                          }, 'local-meta')
                        }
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
                            if (collabRef.current) {
                              collabRef.current.doc.transact(() => {
                                collabRef.current?.doc.getMap<string | null>('meta').set('color', colorKey)
                              }, 'local-meta')
                            }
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
                {!collab ? (
                  <div className="flex min-h-[240px] items-center justify-center">
                    <Loader2 className="animate-spin text-primary" />
                  </div>
                ) : roomIsEmpty && !canEdit && !hasYjsUpdates ? (
                  <div
                    className="prose max-w-none dark:prose-invert"
                    dangerouslySetInnerHTML={{
                      __html: note?.content || '<p class="italic text-ink-muted">No content yet…</p>',
                    }}
                  />
                ) : (
                  <TiptapEditor
                    key={collab.instanceId}
                    ydoc={collab.doc}
                    provider={collab}
                    collabUser={collabUser}
                    onContentStatsChange={scheduleWordCount}
                    onEditorReady={setEditorInstance}
                    getHtmlRef={getHtmlRef}
                    editable={canEdit && collabSynced}
                    uploading={attachmentBusy}
                    onUploadFiles={canEdit ? (files) => handleUploadFiles(files) : undefined}
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
