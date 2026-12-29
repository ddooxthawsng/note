import toast from 'react-hot-toast'
import { ApiError, apiRequest, getAuthToken, invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import {
  CLIENT_TAB_ID,
  broadcastToOtherTabs,
  deleteSnapshot,
  enqueueOp,
  getFreshSnapshot,
  getSnapshot,
  isOfflineLikeError,
  notifyDataChanged,
  onDataChanged,
  setSnapshot,
} from '@/shared/lib/localCache'
import { waitForActiveBootstrap } from '@/shared/services/authService'
import { isRealtimeEventsConnected } from '@/shared/lib/realtimeEvents'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { countWords, normalizeSharePayload } from '@/tools/notes/utils/noteCore'
import { appendCoalescedNoteHistory } from '@/tools/notes/utils/noteHistory'
import type { Note, NoteDoc, NewNoteInput, NoteHistoryEntry, NoteUpdateOptions } from '@/tools/notes/types/note'

const MAX_HISTORY = 30
const HISTORY_FIELDS = ['title', 'content', 'type'] as const
const POLL_INTERVAL_MS = 120_000
const VISIBILITY_COOLDOWN_WS_CONNECTED_MS = 180_000
const VISIBILITY_COOLDOWN_FALLBACK_MS = 15_000
const RECENT_CREATE_TTL_MS = 10_000
const PREFETCH_COOLDOWN_MS = 120_000

let activeUserId: string | null = null
const pendingNoteCreates = new Map<string, Promise<Note | null>>()
const recentlyCreatedNoteIds = new Map<string, number>()
const deletedBeforeCreateIds = new Set<string>()
const prefetchedAt = new Map<string, number>()

export function prefetchNote(noteId: string): void {
  if (!noteId || !getAuthToken()) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return
  const last = prefetchedAt.get(noteId) ?? 0
  if (Date.now() - last < PREFETCH_COOLDOWN_MS) return
  prefetchedAt.set(noteId, Date.now())
  void getFreshSnapshot<Note>(noteCacheKey(noteId), 60_000)
    .then((snap) => {
      if (snap && !snap.contentTruncated) return
      return getNote(noteId)
    })
    .catch(() => undefined)
}

export function isRecentlyCreatedNote(noteId: string): boolean {
  if (pendingNoteCreates.has(noteId)) return true
  const createdAt = recentlyCreatedNoteIds.get(noteId)
  if (createdAt == null) return false
  if (Date.now() - createdAt <= RECENT_CREATE_TTL_MS) return true
  recentlyCreatedNoteIds.delete(noteId)
  return false
}

export async function waitForPendingNoteCreate(noteId: string): Promise<Note | null> {
  const pending = pendingNoteCreates.get(noteId)
  if (pending) {
    return await pending
  }
  const fromStore = useNoteStore.getState().notes.find((n) => n.id === noteId) ?? null
  if (fromStore) return fromStore
  return await getSnapshot<Note>(noteCacheKey(noteId))
}

function notesCacheKey(userId: string): string {
  return `notes:${userId}`
}

function trashCacheKey(userId: string): string {
  return `trash:${userId}`
}

function toSlimNote(note: Note): Note {
  const MAX_PREVIEW = 800
  const content = note.content ?? ''
  const truncated = content.length > MAX_PREVIEW
  return {
    ...note,
    content: truncated ? content.slice(0, MAX_PREVIEW) : content,
    contentTruncated: note.contentTruncated || truncated,
    history: [],
  }
}

let listFlushTimer: ReturnType<typeof setTimeout> | null = null
let pendingListKey: string | null = null
let pendingListNotes: Note[] | null = null

function scheduleListSnapshotWrite(listKey: string, notes: Note[], immediate = false): void {
  pendingListKey = listKey
  pendingListNotes = notes
  if (listFlushTimer !== null) {
    clearTimeout(listFlushTimer)
    listFlushTimer = null
  }
  if (immediate) {
    const k = pendingListKey
    const data = pendingListNotes
    pendingListKey = null
    pendingListNotes = null
    if (k && data) void setSnapshot(k, data)
    return
  }
  listFlushTimer = setTimeout(() => {
    listFlushTimer = null
    const k = pendingListKey
    const data = pendingListNotes
    pendingListKey = null
    pendingListNotes = null
    if (k && data) void setSnapshot(k, data)
  }, 1500)
}

function noteCacheKey(noteId: string): string {
  return `note:${noteId}`
}

function sameValue(a: unknown, b: unknown): boolean {
  return Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a ?? []) === JSON.stringify(b ?? []) : a === b
}

function shouldSaveHistory(current: Note, patch: Partial<NoteDoc>): boolean {
  return HISTORY_FIELDS.some((key) => key in patch && !sameValue(patch[key], current[key]))
}

function historyEntry(d: Note): NoteHistoryEntry {
  return {
    title: d.title ?? '',
    content: d.content ?? '',
    folderId: d.folderId ?? null,
    tags: d.tags ?? [],
    type: d.type ?? 'note',
    wordCount: d.wordCount ?? countWords(d.content ?? ''),
    color: d.color ?? null,
    isShared: d.isShared ?? false,
    editedBy: d.lastEditedBy ?? null,
    updatedAt: d.updatedAt ?? null,
    savedAt: Date.now(),
  }
}

export { countWords }

/** Live subscription to a user's own non-deleted notes + notes shared with them. */
export function subscribeToNotes(
  userId: string,
  _userEmail: string | null | undefined,
  cb: (notes: Note[]) => void,
  onError?: (err: Error) => void,
): () => void {
  activeUserId = userId
  let stopped = false
  let lastFetchedAt = 0
  const cacheKey = notesCacheKey(userId)

  const refresh = async (force = false) => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    if (!force && lastFetchedAt > 0 && Date.now() - lastFetchedAt < 5_000) return
    try {
      const res = await apiRequest<{ notes: Note[] }>(
        '/api/notes',
        force ? { cache: 'no-store' } : undefined,
      )
      if (stopped) return
      lastFetchedAt = Date.now()
      const notes = res.notes ?? []
      void setSnapshot(cacheKey, notes)
      cb(notes)
    } catch (err) {
      if (stopped || isOfflineLikeError(err)) return
      onError?.(err as Error)
    }
  }

  void getFreshSnapshot<Note[]>(cacheKey, 20_000).then(async (fresh) => {
    if (stopped) return
    if (fresh) {
      lastFetchedAt = Date.now()
      cb(fresh)
      return
    }
    const cached = await getSnapshot<Note[]>(cacheKey)
    if (!stopped && cached) cb(cached)
    const boot = await waitForActiveBootstrap()
    if (stopped) return
    if (boot && Array.isArray(boot.notes)) {
      lastFetchedAt = Date.now()
      cb(boot.notes)
      return
    }
    void refresh(true)
  })

  const unsubEvent = onDataChanged('notes', () => {
    void getFreshSnapshot<Note[]>(cacheKey, 5_000).then((fresh) => {
      if (stopped) return
      if (fresh) {
        lastFetchedAt = Date.now()
        cb(fresh)
        return
      }
      invalidateApiCachePrefix('/api/notes')
      void refresh(true)
    })
  })
  const unsubRemote = onDataChanged('notes:remote', () => {
    invalidateApiCachePrefix('/api/notes')
    void refresh(true)
  })
  const handleVisibility = () => {
    const cooldown = isRealtimeEventsConnected()
      ? VISIBILITY_COOLDOWN_WS_CONNECTED_MS
      : VISIBILITY_COOLDOWN_FALLBACK_MS
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Date.now() - lastFetchedAt >= cooldown
    ) {
      void refresh()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }
  const timer = setInterval(() => {
    if (
      !isRealtimeEventsConnected() &&
      (typeof document === 'undefined' || document.visibilityState === 'visible')
    ) {
      void refresh()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    unsubEvent()
    unsubRemote()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    clearInterval(timer)
  }
}

/** Live subscription to a single note for real-time collaborative editing. */
export function subscribeToNote(
  noteId: string,
  cb: (note: Note | null) => void,
  onError?: (err: Error) => void,
): () => void {
  let stopped = false
  let lastFetchedAt = 0
  let latestUpdatedAt = 0
  const singleKey = noteCacheKey(noteId)

  const emitIfNewer = (candidate: Note | null, isAuthoritative: boolean) => {
    if (stopped) return
    if (!candidate) {
      if (isAuthoritative) cb(null)
      return
    }
    const ts = candidate.updatedAt ?? 0
    if (!isAuthoritative && latestUpdatedAt > 0 && ts < latestUpdatedAt) {
      return
    }
    if (ts > latestUpdatedAt) latestUpdatedAt = ts
    cb(candidate)
  }

  void getSnapshot<Note>(singleKey).then(async (cached) => {
    if (stopped) return
    if (cached) {
      emitIfNewer(cached, false)
      return
    }
    if (activeUserId) {
      const list = await getSnapshot<Note[]>(notesCacheKey(activeUserId))
      const found = list?.find((n) => n.id === noteId)
      if (!stopped && found) emitIfNewer(found, false)
    }
  })

  const refresh = async () => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    try {
      const res = await apiRequest<{ note: Note | null }>(
        `/api/notes/${encodeURIComponent(noteId)}`,
        { cache: 'no-store' },
      )
      if (stopped) return
      lastFetchedAt = Date.now()
      if (res.note) void setSnapshot(singleKey, res.note)
      emitIfNewer(res.note ?? null, true)
    } catch (err) {
      if (stopped) return
      if (err instanceof ApiError && err.status === 404) {
        cb(null)
        return
      }
      if (isOfflineLikeError(err)) return
      onError?.(err as Error)
    }
  }

  void refresh()
  const unsubSingle = onDataChanged(singleKey, () => void refresh())
  const unsubList = onDataChanged('notes', () => void refresh())
  const unsubRemoteSingle = onDataChanged(`note-remote:${noteId}`, () => void refresh())
  const unsubRemoteList = onDataChanged('notes:remote', () => void refresh())
  const handleVisibility = () => {
    const cooldown = isRealtimeEventsConnected()
      ? VISIBILITY_COOLDOWN_WS_CONNECTED_MS
      : VISIBILITY_COOLDOWN_FALLBACK_MS
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Date.now() - lastFetchedAt >= cooldown
    ) {
      void refresh()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }
  const timer = setInterval(() => {
    if (
      !isRealtimeEventsConnected() &&
      (typeof document === 'undefined' || document.visibilityState === 'visible')
    ) {
      void refresh()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    unsubSingle()
    unsubList()
    unsubRemoteSingle()
    unsubRemoteList()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    clearInterval(timer)
  }
}

export async function createNote(userId: string, input: NewNoteInput = {}): Promise<string> {
  activeUserId = userId
  const id = crypto.randomUUID()
  const now = Date.now()
  const content = input.content ?? ''
  const sharePayload = normalizeSharePayload(input.sharedWith ?? [], input.sharedPermissions ?? {})
  const body = {
    id,
    title: input.title ?? 'Untitled Note',
    content,
    folderId: input.folderId ?? null,
    tags: input.tags ?? [],
    isPinned: false,
    isFavorite: false,
    type: input.type ?? 'note',
    wordCount: countWords(content),
    color: input.color ?? null,
    isDeleted: false,
    isShared: false,
    sharedWith: sharePayload.sharedWith,
    sharedPermissions: sharePayload.sharedPermissions,
    order: now,
    history: [] as NoteHistoryEntry[],
    attachments: input.attachments ?? [],
  }

  const optimistic: Note = {
    ...body,
    userId,
    lastEditedBy: null,
    createdAt: now,
    updatedAt: null,
    deletedAt: null,
  }

  recentlyCreatedNoteIds.set(id, now)
  useNoteStore.getState().upsertNote(optimistic)

  const listKey = notesCacheKey(userId)
  const syncInitialSnapshots = (async () => {
    const cached = (await getSnapshot<Note[]>(listKey)) ?? []
    if (deletedBeforeCreateIds.has(id)) return
    const next = cached.some((n) => n.id === id) ? cached : [optimistic, ...cached]
    await setSnapshot(listKey, next)
    await setSnapshot(noteCacheKey(id), optimistic)
    notifyDataChanged('notes')
  })()

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await syncInitialSnapshots
    await enqueueOp({ channel: 'notes', method: 'POST', path: '/api/notes', body, tempId: id })
    return id
  }

  const createPromise = (async (): Promise<Note | null> => {
    try {
      const res = await apiRequest<{ note?: Note | null }>('/api/notes', {
        method: 'POST',
        body: JSON.stringify(body),
      })
      await syncInitialSnapshots
      if (res.note) {
        if (deletedBeforeCreateIds.has(id)) {
          return res.note
        }
        recentlyCreatedNoteIds.set(res.note.id, Date.now())
        useNoteStore.getState().upsertNote(res.note)
        const current = (await getSnapshot<Note[]>(listKey)) ?? []
        const replaced = current.some((n) => n.id === id)
          ? current.map((n) => (n.id === id ? res.note! : n))
          : [res.note, ...current]
        await setSnapshot(listKey, replaced)
        await setSnapshot(noteCacheKey(res.note.id), res.note)
        notifyDataChanged('notes')
        return res.note
      }
      return null
    } catch (err) {
      await syncInitialSnapshots
      if (isOfflineLikeError(err)) {
        await enqueueOp({ channel: 'notes', method: 'POST', path: '/api/notes', body, tempId: id })
        return null
      }
      recentlyCreatedNoteIds.delete(id)
      useNoteStore.getState().removeNote(id)
      const current = (await getSnapshot<Note[]>(listKey)) ?? []
      await setSnapshot(
        listKey,
        current.filter((n) => n.id !== id),
      )
      await deleteSnapshot(noteCacheKey(id))
      notifyDataChanged('notes')
      toast.error((err as Error).message || 'Failed to create note')
      return null
    } finally {
      pendingNoteCreates.delete(id)
    }
  })()

  pendingNoteCreates.set(id, createPromise)
  return id
}

export async function getNote(
  noteId: string,
  options?: { bypassCache?: boolean; includeHistory?: boolean },
): Promise<Note | null> {
  if (pendingNoteCreates.has(noteId)) {
    const created = await waitForPendingNoteCreate(noteId)
    if (created) return created
  }

  const singleKey = noteCacheKey(noteId)
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const cached = await getSnapshot<Note>(singleKey)
    if (cached) return cached
    if (activeUserId) {
      const list = await getSnapshot<Note[]>(notesCacheKey(activeUserId))
      return list?.find((n) => n.id === noteId) ?? null
    }
    return null
  }

  try {
    const query = options?.includeHistory ? '?includeHistory=1' : ''
    const res = await apiRequest<{ note?: Note | null }>(
      `/api/notes/${encodeURIComponent(noteId)}${query}`,
      options?.bypassCache ? { cache: 'no-store' } : undefined,
    )
    if (res.note) {
      await setSnapshot(singleKey, res.note)
      if (useNoteStore.getState().notes.some((n) => n.id === res.note!.id)) {
        useNoteStore.getState().upsertNote(res.note)
      }
    }
    return res.note ?? null
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null
    if (isOfflineLikeError(err)) {
      return (await getSnapshot<Note>(singleKey)) ?? null
    }
    throw err
  }
}

async function applyOptimisticNotePatch(
  noteId: string,
  patch: Partial<NoteDoc>,
  notifyNow: boolean,
  forceHistorySnapshot = false,
): Promise<void> {
  const now = Date.now()
  const singleKey = noteCacheKey(noteId)
  const existingSingle = await getSnapshot<Note>(singleKey)
  const listKey = activeUserId ? notesCacheKey(activeUserId) : null
  const list = listKey ? ((await getSnapshot<Note[]>(listKey)) ?? []) : []
  const existingInList = list.find((n) => n.id === noteId)
  const current =
    existingSingle && !existingSingle.contentTruncated
      ? existingSingle
      : existingSingle ?? existingInList

  const wordCount =
    typeof patch.content === 'string'
      ? countWords(patch.content)
      : (patch.wordCount ?? current?.wordCount ?? 0)

  if (current) {
    const nextHistory = shouldSaveHistory(current, patch)
      ? appendCoalescedNoteHistory(current.history, historyEntry(current), {
          previousEditor: current.lastEditedBy,
          currentEditor: patch.lastEditedBy ?? current.lastEditedBy,
          nowMs: now,
          maxEntries: MAX_HISTORY,
          forceSnapshot: forceHistorySnapshot,
        })
      : current.history
    const updated: Note = {
      ...current,
      ...patch,
      content:
        patch.content !== undefined
          ? patch.content
          : existingSingle && !existingSingle.contentTruncated
            ? existingSingle.content
            : current.content,
      contentTruncated:
        patch.content !== undefined
          ? false
          : existingSingle && !existingSingle.contentTruncated
            ? false
            : current.contentTruncated,
      wordCount,
      history: nextHistory,
      updatedAt: now,
    }
    useNoteStore.getState().upsertNote(updated)
    await setSnapshot(singleKey, updated)
    if (listKey) {
      const slimUpdated = toSlimNote(updated)
      scheduleListSnapshotWrite(
        listKey,
        list.map((n) => (n.id === noteId ? slimUpdated : n)),
      )
    }
  }

  if (notifyNow) {
    notifyDataChanged(singleKey)
    notifyDataChanged('notes')
  }
}

export async function updateNote(
  noteId: string,
  patch: Partial<NoteDoc>,
  options?: NoteUpdateOptions,
): Promise<Note | null> {
  if (pendingNoteCreates.has(noteId)) {
    await waitForPendingNoteCreate(noteId)
  }

  const payload: Partial<NoteDoc> = { ...patch }
  if (typeof patch.content === 'string') {
    payload.wordCount = countWords(patch.content)
  }

  const requestBody: Record<string, unknown> = { ...payload, clientId: CLIENT_TAB_ID }
  if (typeof options?.expectedUpdatedAt === 'number') {
    requestBody.expectedUpdatedAt = options.expectedUpdatedAt
  }
  if (options?.forceOverwrite) {
    requestBody.forceOverwrite = true
  }
  if (options?.forceHistorySnapshot) {
    requestBody.forceHistorySnapshot = true
  }
  if (options?.notifyBuildTemplate) {
    requestBody.notifyBuildTemplate = true
  }
  if (options?.reason) {
    requestBody.reason = options.reason
  }

  const isOffline = typeof navigator !== 'undefined' && !navigator.onLine
  const path = `/api/notes/${encodeURIComponent(noteId)}`
  if (isOffline) {
    await applyOptimisticNotePatch(noteId, payload, true, Boolean(options?.forceHistorySnapshot))
    await enqueueOp({ channel: 'notes', method: 'PATCH', path, body: requestBody })
    return null
  }

  try {
    const res = await apiRequest<{ note?: Note | null }>(path, {
      method: 'PATCH',
      body: JSON.stringify(requestBody),
    })
    if (res.note) {
      useNoteStore.getState().upsertNote(res.note)
      await setSnapshot(noteCacheKey(noteId), res.note)
      if (activeUserId) {
        const listKey = notesCacheKey(activeUserId)
        const list = (await getSnapshot<Note[]>(listKey)) ?? []
        await setSnapshot(
          listKey,
          list.map((n) => (n.id === noteId ? res.note! : n)),
        )
      }
      broadcastToOtherTabs(`note-live:${noteId}`, { kind: 'saved', note: res.note })
    } else {
      await applyOptimisticNotePatch(noteId, payload, false, Boolean(options?.forceHistorySnapshot))
    }
    if (!options?.skipSingleNotify) {
      notifyDataChanged(noteCacheKey(noteId))
    }
    notifyDataChanged('notes')
    return res.note ?? null
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await applyOptimisticNotePatch(noteId, payload, true, Boolean(options?.forceHistorySnapshot))
      await enqueueOp({ channel: 'notes', method: 'PATCH', path, body: requestBody })
      return null
    }
    throw err
  }
}

export async function saveNotesOrder(
  positions: Array<{ id: string; order: number; isPinned: boolean }>,
): Promise<void> {
  const previousNotes = useNoteStore.getState().applyOptimisticOrder(positions)

  if (activeUserId && positions.length > 0) {
    const listKey = notesCacheKey(activeUserId)
    const list = (await getSnapshot<Note[]>(listKey)) ?? []
    const posMap = new Map(positions.map((p) => [p.id, p]))
    await setSnapshot(
      listKey,
      list.map((n) => {
        const pos = posMap.get(n.id)
        return pos ? { ...n, order: pos.order, isPinned: pos.isPinned } : n
      }),
    )
    notifyDataChanged('notes')
  }

  const body = { positions }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'notes', method: 'POST', path: '/api/notes/reorder', body })
    return
  }

  try {
    await apiRequest('/api/notes/reorder', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    notifyDataChanged('notes')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'notes', method: 'POST', path: '/api/notes/reorder', body })
      return
    }
    useNoteStore.getState().restoreNotesSnapshot(previousNotes)
    throw err
  }
}

/** Soft delete: move to trash (recoverable). */
export async function softDeleteNote(noteId: string): Promise<void> {
  const now = Date.now()
  deletedBeforeCreateIds.add(noteId)
  recentlyCreatedNoteIds.delete(noteId)
  const storeTarget = useNoteStore.getState().notes.find((n) => n.id === noteId)
  useNoteStore.getState().removeNote(noteId)
  try {
    if (activeUserId) {
      const listKey = notesCacheKey(activeUserId)
      const tKey = trashCacheKey(activeUserId)
      const list = (await getSnapshot<Note[]>(listKey)) ?? []
      const target = list.find((n) => n.id === noteId) ?? storeTarget
      await setSnapshot(
        listKey,
        list.filter((n) => n.id !== noteId),
      )
      if (target) {
        const trashed = (await getSnapshot<Note[]>(tKey)) ?? []
        await setSnapshot(tKey, [{ ...target, isDeleted: true, deletedAt: now, updatedAt: now }, ...trashed])
      }
      notifyDataChanged('notes')
      notifyDataChanged('trash')
    }

    if (pendingNoteCreates.has(noteId)) {
      await waitForPendingNoteCreate(noteId)
    }

    const path = `/api/notes/${encodeURIComponent(noteId)}`
    const body = { isDeleted: true, deletedAt: now }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await enqueueOp({ channel: 'notes', method: 'PATCH', path, body })
      return
    }

    try {
      await apiRequest(path, {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
      broadcastToOtherTabs(`note-live:${noteId}`, { kind: 'deleted' })
      notifyDataChanged('notes')
      notifyDataChanged('trash')
    } catch (err) {
      if (isOfflineLikeError(err)) {
        await enqueueOp({ channel: 'notes', method: 'PATCH', path, body })
        return
      }
      throw err
    }
  } finally {
    deletedBeforeCreateIds.delete(noteId)
  }
}

export async function togglePin(noteId: string, isPinned: boolean): Promise<void> {
  await updateNote(noteId, { isPinned })
}

export async function toggleFavorite(noteId: string, isFavorite: boolean): Promise<void> {
  await updateNote(noteId, { isFavorite })
}

/** Live subscription to a user's trashed notes, most recently deleted first. */
export function subscribeToTrash(
  userId: string,
  cb: (notes: Note[]) => void,
  onError?: (err: Error) => void,
): () => void {
  activeUserId = userId
  let stopped = false
  let lastFetchedAt = 0
  const cacheKey = trashCacheKey(userId)

  void getSnapshot<Note[]>(cacheKey).then((cached) => {
    if (!stopped && cached) cb(cached)
  })

  const refresh = async () => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    try {
      const res = await apiRequest<{ notes: Note[] }>('/api/notes?deleted=true')
      if (stopped) return
      lastFetchedAt = Date.now()
      const notes = res.notes ?? []
      void setSnapshot(cacheKey, notes)
      cb(notes)
    } catch (err) {
      if (stopped || isOfflineLikeError(err)) return
      onError?.(err as Error)
    }
  }

  void refresh()
  const unsubTrash = onDataChanged('trash', () => void refresh())
  const unsubNotes = onDataChanged('notes', () => void refresh())
  const handleVisibility = () => {
    const cooldown = isRealtimeEventsConnected()
      ? VISIBILITY_COOLDOWN_WS_CONNECTED_MS
      : VISIBILITY_COOLDOWN_FALLBACK_MS
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Date.now() - lastFetchedAt >= cooldown
    ) {
      void refresh()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }
  const timer = setInterval(() => {
    if (
      !isRealtimeEventsConnected() &&
      (typeof document === 'undefined' || document.visibilityState === 'visible')
    ) {
      void refresh()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    unsubTrash()
    unsubNotes()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    clearInterval(timer)
  }
}

/** Restore a soft-deleted note back to the active list. */
export async function restoreNote(noteId: string): Promise<void> {
  const now = Date.now()
  if (activeUserId) {
    const listKey = notesCacheKey(activeUserId)
    const tKey = trashCacheKey(activeUserId)
    const trashed = (await getSnapshot<Note[]>(tKey)) ?? []
    const target = trashed.find((n) => n.id === noteId)
    await setSnapshot(
      tKey,
      trashed.filter((n) => n.id !== noteId),
    )
    if (target) {
      const restored: Note = { ...target, isDeleted: false, deletedAt: null, updatedAt: now }
      useNoteStore.getState().upsertNote(restored)
      const list = (await getSnapshot<Note[]>(listKey)) ?? []
      await setSnapshot(listKey, [restored, ...list])
    }
    notifyDataChanged('notes')
    notifyDataChanged('trash')
  }

  const path = `/api/notes/${encodeURIComponent(noteId)}`
  const body = { isDeleted: false, deletedAt: null }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'notes', method: 'PATCH', path, body })
    return
  }

  try {
    await apiRequest(path, {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
    notifyDataChanged('notes')
    notifyDataChanged('trash')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'notes', method: 'PATCH', path, body })
      return
    }
    throw err
  }
}

/** Permanently remove a note document. Irreversible. */
export async function permanentDeleteNote(noteId: string): Promise<void> {
  deletedBeforeCreateIds.add(noteId)
  recentlyCreatedNoteIds.delete(noteId)
  useNoteStore.getState().removeNote(noteId)
  try {
    if (activeUserId) {
      const listKey = notesCacheKey(activeUserId)
      const tKey = trashCacheKey(activeUserId)
      const [list, trashed] = await Promise.all([
        getSnapshot<Note[]>(listKey),
        getSnapshot<Note[]>(tKey),
      ])
      if (list) await setSnapshot(listKey, list.filter((n) => n.id !== noteId))
      if (trashed) await setSnapshot(tKey, trashed.filter((n) => n.id !== noteId))
      notifyDataChanged('notes')
      notifyDataChanged('trash')
      notifyDataChanged('storage')
    }

    if (pendingNoteCreates.has(noteId)) {
      await waitForPendingNoteCreate(noteId)
    }

    const path = `/api/notes/${encodeURIComponent(noteId)}`
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await enqueueOp({ channel: 'notes', method: 'DELETE', path })
      return
    }

    try {
      await apiRequest(path, { method: 'DELETE' })
      broadcastToOtherTabs(`note-live:${noteId}`, { kind: 'deleted' })
      notifyDataChanged('notes')
      notifyDataChanged('trash')
      notifyDataChanged('storage')
    } catch (err) {
      if (isOfflineLikeError(err)) {
        await enqueueOp({ channel: 'notes', method: 'DELETE', path })
        return
      }
      throw err
    }
  } finally {
    deletedBeforeCreateIds.delete(noteId)
  }
}
