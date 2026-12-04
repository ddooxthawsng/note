import {
  collection,
  doc,
  setDoc,
  updateDoc,
  getDoc,
  getDocFromCache,
  query,
  where,
  onSnapshot,
  runTransaction,
  writeBatch,
  serverTimestamp,
  Timestamp,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { db } from '@/shared/lib/firebase'
import { commitFirestoreWrite, isOfflineLikeError } from '@/shared/lib/offlineWrite'
import { useNetworkStore } from '@/shared/store/networkStore'
import { rustCountWords } from '@/shared/wasm/rustCore'
import { normalizeSharePayload } from '@/tools/notes/utils/noteCore'
import type { Note, NoteDoc, NewNoteInput, NoteHistoryEntry } from '@/tools/notes/types/note'

const COLLECTION = 'notes'
// ponytail: inline history; move to subcollection if Firestore 1MiB doc limit bites.
const MAX_HISTORY = 30
const HISTORY_FIELDS = ['title', 'content', 'type'] as const

function requireDb() {
  if (!db) throw new Error('Firebase not configured. Fill .env.local first.')
  return db
}

function toMillis(t: unknown): number | null {
  return t instanceof Timestamp ? t.toMillis() : null
}

function fromSnapshot(snap: QueryDocumentSnapshot<DocumentData>): Note {
  const d = snap.data({ serverTimestamps: 'estimate' }) as NoteDoc
  return {
    id: snap.id,
    userId: d.userId,
    title: d.title ?? '',
    content: d.content ?? '',
    folderId: d.folderId ?? null,
    tags: d.tags ?? [],
    isPinned: d.isPinned ?? false,
    isFavorite: d.isFavorite ?? false,
    type: d.type ?? 'note',
    wordCount: d.wordCount ?? 0,
    color: d.color ?? null,
    isDeleted: d.isDeleted ?? false,
    isShared: d.isShared ?? false,
    sharedWith: d.sharedWith ?? [],
    sharedPermissions: d.sharedPermissions ?? {},
    lastEditedBy: d.lastEditedBy ?? null,
    createdAt: toMillis(d.createdAt),
    updatedAt: toMillis(d.updatedAt),
    deletedAt: toMillis(d.deletedAt),
    order: d.order ?? null,
    history: d.history ?? [],
    attachments: d.attachments ?? [],
  }
}

function sameValue(a: unknown, b: unknown) {
  return Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a ?? []) === JSON.stringify(b ?? []) : a === b
}

function shouldSaveHistory(current: NoteDoc, patch: Partial<NoteDoc>) {
  return HISTORY_FIELDS.some((key) => key in patch && !sameValue(patch[key], current[key]))
}

function historyEntry(d: NoteDoc): NoteHistoryEntry {
  return {
    title: d.title ?? '',
    content: d.content ?? '',
    folderId: d.folderId ?? null,
    tags: d.tags ?? [],
    type: d.type ?? 'note',
    wordCount: d.wordCount ?? countWords(d.content ?? ''),
    color: d.color ?? null,
    isShared: d.isShared ?? false,
    updatedAt: toMillis(d.updatedAt),
    savedAt: Date.now(),
  }
}

export function countWords(html: string): number {
  const wasmCount = rustCountWords(html)
  if (wasmCount !== null) return wasmCount
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim()
  if (!text) return 0
  return text.split(/\s+/).length
}

/** Live subscription to a user's own non-deleted notes + notes shared with them. */
export function subscribeToNotes(
  userId: string,
  userEmail: string | null | undefined,
  cb: (notes: Note[]) => void,
  onError?: (err: Error) => void,
) {
  const database = requireDb()
  let ownNotes: Note[] = []
  let sharedNotes: Note[] = []

  const emit = () => {
    const merged = new Map<string, Note>()
    for (const n of ownNotes) merged.set(n.id, n)
    for (const n of sharedNotes) merged.set(n.id, n)
    cb(Array.from(merged.values()))
  }

  const ownQuery = query(
    collection(database, COLLECTION),
    where('userId', '==', userId),
    where('isDeleted', '==', false),
  )
  const unsubOwn = onSnapshot(
    ownQuery,
    { includeMetadataChanges: true },
    (snap) => {
      useNetworkStore.getState().setSourcePendingWrites('notes:own', snap.metadata.hasPendingWrites)
      ownNotes = snap.docs.map(fromSnapshot)
      emit()
    },
    (err) => onError?.(err),
  )

  const normalizedEmail = userEmail?.trim().toLowerCase()
  if (!normalizedEmail) {
    return () => {
      unsubOwn()
      useNetworkStore.getState().setSourcePendingWrites('notes:own', false)
    }
  }

  const sharedQuery = query(
    collection(database, COLLECTION),
    where('sharedWith', 'array-contains', normalizedEmail),
    where('isDeleted', '==', false),
  )
  const unsubShared = onSnapshot(
    sharedQuery,
    { includeMetadataChanges: true },
    (snap) => {
      useNetworkStore.getState().setSourcePendingWrites('notes:shared', snap.metadata.hasPendingWrites)
      sharedNotes = snap.docs.map(fromSnapshot)
      emit()
    },
    (err) => onError?.(err),
  )

  return () => {
    unsubOwn()
    unsubShared()
    useNetworkStore.getState().setSourcePendingWrites('notes:own', false)
    useNetworkStore.getState().setSourcePendingWrites('notes:shared', false)
  }
}

/** Live subscription to a single note for real-time collaborative editing. */
export function subscribeToNote(
  noteId: string,
  cb: (note: Note | null) => void,
  onError?: (err: Error) => void,
) {
  const database = requireDb()
  return onSnapshot(
    doc(database, COLLECTION, noteId),
    (snap) => {
      if (!snap.exists()) {
        cb(null)
        return
      }
      cb(fromSnapshot(snap as QueryDocumentSnapshot<DocumentData>))
    },
    (err) => onError?.(err),
  )
}

export async function createNote(userId: string, input: NewNoteInput = {}) {
  const database = requireDb()
  const content = input.content ?? ''
  const sharePayload = normalizeSharePayload(input.sharedWith ?? [], input.sharedPermissions ?? {})
  const payload = {
    userId,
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
    lastEditedBy: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    deletedAt: null,
    order: Date.now(),
    history: [],
    attachments: input.attachments ?? [],
  }
  const ref = doc(collection(database, COLLECTION))
  await commitFirestoreWrite(setDoc(ref, payload))
  return ref.id
}

async function getDocOfflineAware(ref: ReturnType<typeof doc>) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    try {
      return await getDocFromCache(ref)
    } catch {
      return await getDoc(ref)
    }
  }
  try {
    return await getDoc(ref)
  } catch (err) {
    if (isOfflineLikeError(err)) {
      return await getDocFromCache(ref)
    }
    throw err
  }
}

export async function getNote(noteId: string): Promise<Note | null> {
  const database = requireDb()
  const snap = await getDocOfflineAware(doc(database, COLLECTION, noteId))
  if (!snap.exists()) return null
  return fromSnapshot(snap as QueryDocumentSnapshot<DocumentData>)
}

async function updateNoteWithoutTransaction(
  ref: ReturnType<typeof doc>,
  patch: Partial<NoteDoc>,
  data: Record<string, unknown>,
) {
  const nextData: Record<string, unknown> = { ...data }
  try {
    const cachedSnap = await getDocFromCache(ref)
    if (cachedSnap.exists()) {
      const current = cachedSnap.data() as NoteDoc
      if (shouldSaveHistory(current, patch)) {
        nextData.history = [historyEntry(current), ...(current.history ?? [])].slice(0, MAX_HISTORY)
      }
    }
  } catch {
    // Cache miss when offline: still persist the patch to IndexedDB queue
  }
  await commitFirestoreWrite(updateDoc(ref, nextData))
}

export async function updateNote(noteId: string, patch: Partial<NoteDoc>) {
  const database = requireDb()
  const ref = doc(database, COLLECTION, noteId)
  const data: Record<string, unknown> = { ...patch, updatedAt: serverTimestamp() }
  if (typeof patch.content === 'string') data.wordCount = countWords(patch.content)
  if (!HISTORY_FIELDS.some((key) => key in patch)) {
    await commitFirestoreWrite(updateDoc(ref, data))
    return
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await updateNoteWithoutTransaction(ref, patch, data)
    return
  }
  try {
    await runTransaction(database, async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists()) throw new Error('Note not found')
      const current = snap.data() as NoteDoc
      const txData: Record<string, unknown> = { ...data }
      if (shouldSaveHistory(current, patch)) {
        txData.history = [historyEntry(current), ...(current.history ?? [])].slice(0, MAX_HISTORY)
      }
      tx.update(ref, txData)
    })
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await updateNoteWithoutTransaction(ref, patch, data)
      return
    }
    throw err
  }
}

export async function saveNotesOrder(
  positions: Array<{ id: string; order: number; isPinned: boolean }>,
) {
  const database = requireDb()
  // ponytail: one batch is enough for the current UI; split if a view can exceed 500 notes.
  const batch = writeBatch(database)
  positions.forEach(({ id, order, isPinned }) => {
    batch.update(doc(database, COLLECTION, id), { order, isPinned })
  })
  await commitFirestoreWrite(batch.commit())
}

/** Soft delete: move to trash (recoverable). */
export async function softDeleteNote(noteId: string) {
  const database = requireDb()
  await commitFirestoreWrite(
    updateDoc(doc(database, COLLECTION, noteId), {
      isDeleted: true,
      deletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  )
}

export async function togglePin(noteId: string, isPinned: boolean) {
  await updateNote(noteId, { isPinned })
}

export async function toggleFavorite(noteId: string, isFavorite: boolean) {
  await updateNote(noteId, { isFavorite })
}

/** Live subscription to a user's trashed notes, most recently deleted first. */
export function subscribeToTrash(
  userId: string,
  cb: (notes: Note[]) => void,
  onError?: (err: Error) => void,
) {
  const database = requireDb()
  const q = query(
    collection(database, COLLECTION),
    where('userId', '==', userId),
    where('isDeleted', '==', true),
  )
  const unsub = onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      useNetworkStore.getState().setSourcePendingWrites('notes:trash', snap.metadata.hasPendingWrites)
      cb(snap.docs.map(fromSnapshot))
    },
    (err) => onError?.(err),
  )
  return () => {
    unsub()
    useNetworkStore.getState().setSourcePendingWrites('notes:trash', false)
  }
}

/** Restore a soft-deleted note back to the active list. */
export async function restoreNote(noteId: string) {
  const database = requireDb()
  await commitFirestoreWrite(
    updateDoc(doc(database, COLLECTION, noteId), {
      isDeleted: false,
      deletedAt: null,
      updatedAt: serverTimestamp(),
    }),
  )
}

/** Permanently remove a note document. Irreversible. */
export async function permanentDeleteNote(noteId: string) {
  const database = requireDb()
  const noteRef = doc(database, COLLECTION, noteId)
  let snap = null
  try {
    snap = await getDocOfflineAware(noteRef)
  } catch (err) {
    if (!isOfflineLikeError(err)) throw err
  }
  const batch = writeBatch(database)
  batch.delete(noteRef)
  if (snap?.exists()) {
    const attachments = (snap.data() as NoteDoc).attachments ?? []
    attachments.forEach((attachment) => batch.delete(doc(database, 'telegramFiles', attachment.id)))
  }
  await commitFirestoreWrite(batch.commit())
}
