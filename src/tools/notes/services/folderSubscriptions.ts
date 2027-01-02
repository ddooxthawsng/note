import { apiRequest, getAuthToken, invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import {
  getFreshSnapshot,
  getSnapshot,
  isOfflineLikeError,onDataChanged,
  setSnapshot
} from '@/shared/lib/localCache'
import { sortFoldersList } from '@/tools/notes/utils/noteCore'
import { waitForActiveBootstrap } from '@/shared/services/bootstrapState'
import { isRealtimeEventsConnected } from '@/shared/lib/realtimeEvents'
import type { Folder } from '@/tools/notes/types/folder'


const POLL_INTERVAL_MS = 120_000
const VISIBILITY_COOLDOWN_WS_CONNECTED_MS = 180_000
const VISIBILITY_COOLDOWN_FALLBACK_MS = 15_000
export let activeUserId: string | null = null

export function setActiveUser(userId: string) {
  activeUserId = userId
}

export function foldersCacheKey(userId: string): string {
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
