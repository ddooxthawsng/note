import { apiRequest, getAuthToken, invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import {
  enqueueOp,
  getFreshSnapshot,
  getSnapshot,
  isOfflineLikeError,
  notifyDataChanged,
  onDataChanged,
  setSnapshot,
} from '@/shared/lib/localCache'
import { normalizeEmail, normalizeSharePayload, sortFoldersList } from '@/tools/notes/utils/noteCore'
import { waitForActiveBootstrap } from '@/shared/services/authService'
import { isRealtimeEventsConnected } from '@/shared/lib/realtimeEvents'
import { collectDescendantFolderIds } from '@/tools/storage/selectionUtils'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import type { Folder } from '@/tools/notes/types/folder'
import type { Note, SharePermission } from '@/tools/notes/types/note'

const POLL_INTERVAL_MS = 120_000
const VISIBILITY_COOLDOWN_WS_CONNECTED_MS = 180_000
const VISIBILITY_COOLDOWN_FALLBACK_MS = 15_000
let activeUserId: string | null = null

function foldersCacheKey(userId: string): string {
  return `folders:${userId}`
}

/** Live subscription to a user's own folders + folders shared with them. */
export function subscribeToFolders(
  userId: string,
  _userEmail: string | null | undefined,
  cb: (folders: Folder[]) => void,
  onError?: (err: Error) => void,
): () => void {
  activeUserId = userId
  let stopped = false
  let lastFetchedAt = 0
  const cacheKey = foldersCacheKey(userId)

  const refresh = async (force = false) => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    if (!force && lastFetchedAt > 0 && Date.now() - lastFetchedAt < 5_000) return
    try {
      const res = await apiRequest<{ folders: Folder[] }>(
        '/api/folders',
        force ? { cache: 'no-store' } : undefined,
      )
      if (stopped) return
      lastFetchedAt = Date.now()
      const sorted = sortFoldersList(res.folders ?? [])
      void setSnapshot(cacheKey, sorted)
      cb(sorted)
    } catch (err) {
      if (stopped || isOfflineLikeError(err)) return
      onError?.(err as Error)
    }
  }

  void getFreshSnapshot<Folder[]>(cacheKey, 20_000).then(async (fresh) => {
    if (stopped) return
    if (fresh) {
      lastFetchedAt = Date.now()
      cb(sortFoldersList(fresh))
      return
    }
    const cached = await getSnapshot<Folder[]>(cacheKey)
    if (!stopped && cached) cb(sortFoldersList(cached))
    const boot = await waitForActiveBootstrap()
    if (stopped) return
    if (boot && Array.isArray(boot.folders)) {
      lastFetchedAt = Date.now()
      cb(sortFoldersList(boot.folders))
      return
    }
    void refresh(true)
  })

  const unsubEvent = onDataChanged('folders', () => {
    void getFreshSnapshot<Folder[]>(cacheKey, 5_000).then((fresh) => {
      if (stopped) return
      if (fresh) {
        lastFetchedAt = Date.now()
        cb(sortFoldersList(fresh))
        return
      }
      void refresh(true)
    })
  })
  const unsubRemote = onDataChanged('folders:remote', () => {
    invalidateApiCachePrefix('/api/folders')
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

export async function createFolder(
  userId: string,
  name: string,
  parentId: string | null = null,
  ownerEmail: string | null = null,
): Promise<Folder> {
  activeUserId = userId
  const id = crypto.randomUUID()
  const now = Date.now()
  const cleanEmail = ownerEmail ? normalizeEmail(ownerEmail) || null : null
  const body = {
    id,
    name,
    parentId,
    order: now,
    ownerEmail: cleanEmail,
    sharedWith: [] as string[],
    sharedPermissions: {} as Record<string, SharePermission>,
  }
  const optimistic: Folder = {
    id,
    userId,
    ownerEmail: cleanEmail,
    name,
    parentId,
    order: now,
    sharedWith: [],
    sharedPermissions: {},
    createdAt: now,
  }

  const cacheKey = foldersCacheKey(userId)
  const cached = (await getSnapshot<Folder[]>(cacheKey)) ?? []
  await setSnapshot(cacheKey, sortFoldersList([...cached, optimistic]))
  notifyDataChanged('folders')

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'folders', method: 'POST', path: '/api/folders', body, tempId: id })
    return optimistic
  }

  try {
    const res = await apiRequest<{ folder?: Folder | null }>('/api/folders', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    const created = res.folder ?? optimistic
    const current = (await getSnapshot<Folder[]>(cacheKey)) ?? []
    await setSnapshot(
      cacheKey,
      sortFoldersList(current.map((f) => (f.id === id ? created : f))),
    )
    notifyDataChanged('folders')
    return created
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'folders', method: 'POST', path: '/api/folders', body, tempId: id })
      return optimistic
    }
    throw err
  }
}

async function patchFolder(folderId: string, patch: Record<string, unknown>, alsoNotifyNotes = false): Promise<void> {
  const previousFolders = useFolderStore.getState().patchFolderLocal(folderId, patch as Partial<Folder>)

  if (activeUserId) {
    const cacheKey = foldersCacheKey(activeUserId)
    const list = (await getSnapshot<Folder[]>(cacheKey)) ?? []
    await setSnapshot(
      cacheKey,
      sortFoldersList(list.map((f) => (f.id === folderId ? { ...f, ...patch } : f))),
    )
    notifyDataChanged('folders')
  }

  const path = `/api/folders/${encodeURIComponent(folderId)}`
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'folders', method: 'PATCH', path, body: patch })
    return
  }

  try {
    await apiRequest(path, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    notifyDataChanged('folders')
    if (alsoNotifyNotes) notifyDataChanged('notes')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'folders', method: 'PATCH', path, body: patch })
      return
    }
    useFolderStore.getState().restoreFoldersSnapshot(previousFolders)
    throw err
  }
}

export async function updateFolderPosition(folderId: string, parentId: string | null, order: number): Promise<void> {
  await patchFolder(folderId, { parentId, order })
}

export async function updateFolder(folderId: string, name: string): Promise<void> {
  await patchFolder(folderId, { name })
}

/** Update folder collaborators + permissions and sync onto owner's notes inside that folder. */
export async function updateFolderShare(
  folderId: string,
  ownerUid: string,
  sharedWith: string[],
  sharedPermissions: Record<string, SharePermission>,
  ownerEmail?: string | null,
): Promise<void> {
  activeUserId = ownerUid
  const normalized = normalizeSharePayload(sharedWith, sharedPermissions, ownerEmail)
  const folderPatch: Record<string, unknown> = {
    sharedWith: normalized.sharedWith,
    sharedPermissions: normalized.sharedPermissions,
  }
  if (ownerEmail !== undefined) {
    folderPatch.ownerEmail = ownerEmail ? normalizeEmail(ownerEmail) || null : null
  }
  await patchFolder(folderId, folderPatch, true)
}

export async function deleteFolder(folderId: string): Promise<void> {
  if (activeUserId) {
    const cacheKey = foldersCacheKey(activeUserId)
    const list = (await getSnapshot<Folder[]>(cacheKey)) ?? []
    const deletedIds = collectDescendantFolderIds([folderId], list)
    if (deletedIds.size === 0) deletedIds.add(folderId)

    await setSnapshot(
      cacheKey,
      list.filter((f) => !deletedIds.has(f.id)),
    )

    const notesKey = `notes:${activeUserId}`
    const trashKey = `trash:${activeUserId}`
    const [notesList, trashList] = await Promise.all([
      getSnapshot<Note[]>(notesKey),
      getSnapshot<Note[]>(trashKey),
    ])
    const now = Date.now()
    if (notesList) {
      const movedToTrash = notesList
        .filter((n) => n.userId === activeUserId && n.folderId && deletedIds.has(n.folderId))
        .map((n) => ({ ...n, folderId: null, isDeleted: true, deletedAt: now, updatedAt: now }))
      const movedIds = new Set(movedToTrash.map((n) => n.id))
      await setSnapshot(
        notesKey,
        notesList.filter((n) => !movedIds.has(n.id)),
      )
      if (trashList || movedToTrash.length > 0) {
        const existingTrash = (trashList ?? []).filter((n) => !movedIds.has(n.id))
        await setSnapshot(trashKey, [...movedToTrash, ...existingTrash])
      }
    }

    notifyDataChanged('folders')
    notifyDataChanged('notes')
    notifyDataChanged('trash')
  }

  const path = `/api/folders/${encodeURIComponent(folderId)}`
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'folders', method: 'DELETE', path })
    return
  }

  try {
    await apiRequest(path, { method: 'DELETE' })
    notifyDataChanged('folders')
    notifyDataChanged('notes')
    notifyDataChanged('trash')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'folders', method: 'DELETE', path })
      return
    }
    throw err
  }
}
