import toast from 'react-hot-toast'
import { toChecklistHtml } from '@/tools/notes/components/Editor/TiptapEditor'
import { updateNote, countWords } from '@/tools/notes/services/noteService'
import { createTask } from '@/tools/notes/tasks/services/taskService'
import type { Note, NoteDoc, NoteHistoryEntry } from '@/tools/notes/types/note'
import type { useNoteDocument } from './useNoteDocument'

interface Options {
  noteId: string
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>
  documentState: ReturnType<typeof useNoteDocument>
}

export function noteRevisionActions({ noteId, setHistoryOpen, documentState }: Options) {
  const {
    user, canEditNow, readCurrentContent, title, timerRef, wordTimerRef,
    setSaveState, color, isOwner, folderId, isShared, coordinatorRef, mountedRef,
    baseTitleRef, baseContentRef, latestContentRef, setExternalContent,
    setContentVersion, setWordCount, setNote, syncSavedNote, setConflictNote,
    setConflictKeepBothHtml, setConflictMergedTitle, setShowConflictPreview,
    setIsDirty, runCoordinatorSave, metaRef, conflictNote, conflictKeepBothHtml,
    conflictMergedTitle, setTitle, performSave, setFolderId, setIsShared, setColor
  } = documentState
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
    if (!user || !canEditNow) return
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
          forceHistorySnapshot: true,
          skipSingleNotify: true,
        })
        const nextUpdatedAt = res?.updatedAt ?? Date.now()
        coordinatorRef.current!.resolveLoadServer(nextUpdatedAt)
        return { result: res, updatedAt: nextUpdatedAt }
      })
      if (!mountedRef.current) return
      baseTitleRef.current = savedTitle
      baseContentRef.current = nextContent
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
      setConflictKeepBothHtml(null)
      setConflictMergedTitle(null)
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
      baseTitleRef.current = metaRef.current.title
      baseContentRef.current = readCurrentContent()
      setConflictNote(coordinator.conflictNote)
      setConflictKeepBothHtml(null)
      setConflictMergedTitle(null)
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

  async function handleResolveKeepBoth() {
    if (!conflictNote || conflictKeepBothHtml === null) return
    const coordinator = coordinatorRef.current!
    const nextTitle = conflictMergedTitle ?? metaRef.current.title
    const nextContent = conflictKeepBothHtml
    baseTitleRef.current = conflictNote.title
    baseContentRef.current = conflictNote.content
    coordinator.baseUpdatedAt = conflictNote.updatedAt ?? coordinator.baseUpdatedAt
    coordinator.conflictNote = null
    coordinator.markDirty()

    metaRef.current.title = nextTitle
    setTitle(nextTitle)
    latestContentRef.current = nextContent
    setExternalContent(nextContent)
    setContentVersion((v) => v + 1)
    setWordCount(countWords(nextContent))
    setConflictNote(null)
    setConflictKeepBothHtml(null)
    setConflictMergedTitle(null)
    setShowConflictPreview(false)
    setIsDirty(true)
    await performSave(null, true, false)
  }

  async function handleRestoreHistory(entry: NoteHistoryEntry) {
    if (!canEditNow) return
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
          forceHistorySnapshot: true,
          skipSingleNotify: true,
        })
        const nextUpdatedAt = res?.updatedAt ?? Date.now()
        coordinatorRef.current!.resolveLoadServer(nextUpdatedAt)
        return { result: res, updatedAt: nextUpdatedAt }
      })
      if (!mountedRef.current) return
      baseTitleRef.current = restoredTitle
      baseContentRef.current = entry.content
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
      setConflictKeepBothHtml(null)
      setConflictMergedTitle(null)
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

  return {
    handleConvertToTasks, handleRestoreHistory, handleResolveKeepBoth, handleResolveKeepMine,
  }
}
