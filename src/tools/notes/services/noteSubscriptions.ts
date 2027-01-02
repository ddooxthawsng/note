import { apiRequest, getAuthToken, invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import {
  getFreshSnapshot,
  getSnapshot,
  isOfflineLikeError,onDataChanged,
  setSnapshot
} from '@/shared/lib/localCache'
import { waitForActiveBootstrap } from '@/shared/services/bootstrapState'
import { isRealtimeEventsConnected } from '@/shared/lib/realtimeEvents'
import type { Note } from '@/tools/notes/types/note'

const POLL_INTERVAL_MS = 120_000
const VISIBILITY_COOLDOWN_WS_CONNECTED_MS = 180_000
const VISIBILITY_COOLDOWN_FALLBACK_MS = 15_000

export let activeUserId: string | null = null

export function setActiveUser(userId: string) {
  activeUserId = userId
}

export function notesCacheKey(userId: string): string {
  return `notes:${userId}`
}

export function trashCacheKey(userId: string): string {
  return `trash:${userId}`
}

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
