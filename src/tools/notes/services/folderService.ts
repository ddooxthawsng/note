import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  getDocs,
  getDocsFromCache,
  updateDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  Timestamp,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { db } from '@/shared/lib/firebase'
import { commitFirestoreWrite, isOfflineLikeError } from '@/shared/lib/offlineWrite'
import { useNetworkStore } from '@/shared/store/networkStore'
import { normalizeEmail, normalizeSharePayload, sortFoldersList } from '@/tools/notes/utils/noteCore'
import type { Folder, FolderDoc } from '@/tools/notes/types/folder'
import type { SharePermission } from '@/tools/notes/types/note'

const COLLECTION = 'folders'

function requireDb() {
  if (!db) throw new Error('Firebase not configured. Fill .env.local first.')
  return db
}

function toMillis(t: unknown): number | null {
  return t instanceof Timestamp ? t.toMillis() : null
}

function fromSnapshot(snap: QueryDocumentSnapshot<DocumentData>): Folder {
  const d = snap.data({ serverTimestamps: 'estimate' }) as FolderDoc
  return {
    id: snap.id,
    userId: d.userId,
    ownerEmail: d.ownerEmail ?? null,
    name: d.name ?? '',
    parentId: d.parentId ?? null,
    order: d.order ?? null,
    sharedWith: d.sharedWith ?? [],
    sharedPermissions: d.sharedPermissions ?? {},
    createdAt: toMillis(d.createdAt),
  }
}

function sortFolders(list: Folder[]) {
  return sortFoldersList(list)
}

/** Live subscription to a user's own folders + folders shared with them. */
export function subscribeToFolders(
  userId: string,
  userEmail: string | null | undefined,
  cb: (folders: Folder[]) => void,
  onError?: (err: Error) => void,
) {
  const database = requireDb()
  let ownFolders: Folder[] = []
  let sharedFolders: Folder[] = []

  const emit = () => {
    const merged = new Map<string, Folder>()
    for (const f of ownFolders) merged.set(f.id, f)
    for (const f of sharedFolders) merged.set(f.id, f)
    cb(sortFolders(Array.from(merged.values())))
  }

  const ownQuery = query(collection(database, COLLECTION), where('userId', '==', userId))
  const unsubOwn = onSnapshot(
    ownQuery,
    { includeMetadataChanges: true },
    (snap) => {
      useNetworkStore.getState().setSourcePendingWrites('folders:own', snap.metadata.hasPendingWrites)
      ownFolders = snap.docs.map(fromSnapshot)
      emit()
    },
    (err) => onError?.(err),
  )

  const normalizedEmail = userEmail?.trim().toLowerCase()
  if (!normalizedEmail) {
    return () => {
      unsubOwn()
      useNetworkStore.getState().setSourcePendingWrites('folders:own', false)
    }
  }

  const sharedQuery = query(
    collection(database, COLLECTION),
    where('sharedWith', 'array-contains', normalizedEmail),
  )
  const unsubShared = onSnapshot(
    sharedQuery,
    { includeMetadataChanges: true },
    (snap) => {
      useNetworkStore.getState().setSourcePendingWrites('folders:shared', snap.metadata.hasPendingWrites)
      sharedFolders = snap.docs.map(fromSnapshot)
      emit()
    },
    (err) => onError?.(err),
  )

  return () => {
    unsubOwn()
    unsubShared()
    useNetworkStore.getState().setSourcePendingWrites('folders:own', false)
    useNetworkStore.getState().setSourcePendingWrites('folders:shared', false)
  }
}

export async function createFolder(
  userId: string,
  name: string,
  parentId: string | null = null,
  ownerEmail: string | null = null,
) {
  const database = requireDb()
  const payload = {
    userId,
    ownerEmail: ownerEmail ? normalizeEmail(ownerEmail) || null : null,
    name,
    parentId,
    order: Date.now(),
    sharedWith: [] as string[],
    sharedPermissions: {} as Record<string, SharePermission>,
    createdAt: serverTimestamp(),
  }
  const ref = doc(collection(database, COLLECTION))
  await commitFirestoreWrite(setDoc(ref, payload))
  return {
    id: ref.id,
    userId,
    ownerEmail: payload.ownerEmail,
    name,
    parentId,
    order: payload.order,
    sharedWith: [],
    sharedPermissions: {},
    createdAt: Date.now(),
  }
}

export async function updateFolderPosition(folderId: string, parentId: string | null, order: number) {
  const database = requireDb()
  await commitFirestoreWrite(updateDoc(doc(database, COLLECTION, folderId), { parentId, order }))
}

export async function updateFolder(folderId: string, name: string) {
  const database = requireDb()
  await commitFirestoreWrite(updateDoc(doc(database, COLLECTION, folderId), { name }))
}

/** Update folder collaborators + permissions and sync onto owner's notes inside that folder. */
export async function updateFolderShare(
  folderId: string,
  ownerUid: string,
  sharedWith: string[],
  sharedPermissions: Record<string, SharePermission>,
  ownerEmail?: string | null,
) {
  const database = requireDb()
  const normalized = normalizeSharePayload(sharedWith, sharedPermissions, ownerEmail)
  const folderPatch: Record<string, unknown> = {
    sharedWith: normalized.sharedWith,
    sharedPermissions: normalized.sharedPermissions,
  }
  if (ownerEmail !== undefined) {
    folderPatch.ownerEmail = ownerEmail ? normalizeEmail(ownerEmail) || null : null
  }
  await commitFirestoreWrite(updateDoc(doc(database, COLLECTION, folderId), folderPatch))

  // Sync sharedWith & sharedPermissions on notes inside this folder owned by folder owner
  const notesQuery = query(
    collection(database, 'notes'),
    where('folderId', '==', folderId),
    where('userId', '==', ownerUid),
  )
  let notesSnap = null
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    notesSnap = await getDocsFromCache(notesQuery).catch(() => null)
  } else {
    try {
      notesSnap = await getDocs(notesQuery)
    } catch (err) {
      if (isOfflineLikeError(err)) {
        notesSnap = await getDocsFromCache(notesQuery).catch(() => null)
      } else {
        throw err
      }
    }
  }
  if (notesSnap && !notesSnap.empty) {
    const batch = writeBatch(database)
    notesSnap.docs.forEach((d) => {
      batch.update(d.ref, {
        sharedWith: normalized.sharedWith,
        sharedPermissions: normalized.sharedPermissions,
      })
    })
    await commitFirestoreWrite(batch.commit())
  }
}

export async function deleteFolder(folderId: string) {
  const database = requireDb()
  await commitFirestoreWrite(deleteDoc(doc(database, COLLECTION, folderId)))
}
