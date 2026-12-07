import { create } from 'zustand'
import toast from 'react-hot-toast'
import { flushPendingOps, subscribePendingOpsCount } from '@/shared/lib/localCache'

export type SyncStatus = 'online' | 'offline' | 'syncing' | 'synced'

interface NetworkState {
  isOnline: boolean
  pendingWrites: number
  pendingSources: Record<string, boolean>
  hasPendingWrites: boolean
  syncStatus: SyncStatus
  lastSyncedAt: number | null
  incrementPendingWrites: () => void
  decrementPendingWrites: () => void
  setSourcePendingWrites: (source: string, pending: boolean) => void
  syncNow: (notifyOnComplete?: boolean) => Promise<void>
  init: () => () => void
}

const initialOnline = typeof navigator !== 'undefined' ? navigator.onLine : true
let syncInFlight: Promise<void> | null = null
let syncedResetTimer: ReturnType<typeof setTimeout> | null = null

function clearSyncedTimer() {
  if (syncedResetTimer) {
    clearTimeout(syncedResetTimer)
    syncedResetTimer = null
  }
}

function computeHasPending(pendingWrites: number, pendingSources: Record<string, boolean>): boolean {
  return pendingWrites > 0 || Object.values(pendingSources).some(Boolean)
}

/** Tracks browser online/offline state and IndexedDB pending write synchronization. */
export const useNetworkStore = create<NetworkState>((set, get) => ({
  isOnline: initialOnline,
  pendingWrites: 0,
  pendingSources: {},
  hasPendingWrites: false,
  syncStatus: initialOnline ? 'online' : 'offline',
  lastSyncedAt: null,

  incrementPendingWrites: () =>
    set((state) => {
      const pendingWrites = state.pendingWrites + 1
      return {
        pendingWrites,
        hasPendingWrites: computeHasPending(pendingWrites, state.pendingSources),
      }
    }),

  decrementPendingWrites: () =>
    set((state) => {
      const pendingWrites = Math.max(0, state.pendingWrites - 1)
      return {
        pendingWrites,
        hasPendingWrites: computeHasPending(pendingWrites, state.pendingSources),
      }
    }),

  setSourcePendingWrites: (source, pending) => {
    const prev = get().pendingSources
    const wasPending = Boolean(prev[source])
    if (wasPending === pending) return
    const nextSources = { ...prev }
    if (pending) nextSources[source] = true
    else delete nextSources[source]
    const hasPendingWrites = computeHasPending(get().pendingWrites, nextSources)
    set({ pendingSources: nextSources, hasPendingWrites })
    if (pending && get().isOnline && get().syncStatus === 'online') {
      void get().syncNow(false)
    }
  },

  syncNow: (notifyOnComplete = true) => {
    if (!get().isOnline) return Promise.resolve()
    if (syncInFlight) return syncInFlight

    clearSyncedTimer()
    set({ syncStatus: 'syncing' })

    syncInFlight = (async () => {
      try {
        const result = await flushPendingOps()
        get().setSourcePendingWrites('localCache:pendingOps', result.remaining > 0)
        if (!get().isOnline) {
          set({ syncStatus: 'offline' })
          return
        }
        if (result.remaining > 0) {
          set({ syncStatus: 'online' })
          if (notifyOnComplete) {
            toast.error(`Còn ${result.remaining} thao tác chưa thể đồng bộ lên server.`)
          }
          return
        }
        set({ syncStatus: 'synced', lastSyncedAt: Date.now() })
        if (notifyOnComplete) {
          toast.success('Đã có mạng — đồng bộ dữ liệu lên cloud thành công!', { id: 'offline-status' })
        }
        clearSyncedTimer()
        syncedResetTimer = setTimeout(() => {
          syncedResetTimer = null
          if (get().syncStatus === 'synced') {
            set({ syncStatus: get().isOnline ? 'online' : 'offline' })
          }
        }, 3000)
      } catch (err) {
        if (!get().isOnline) {
          set({ syncStatus: 'offline' })
        } else {
          set({ syncStatus: 'online' })
          if (notifyOnComplete) {
            toast.error('Đồng bộ chưa hoàn tất: ' + (err as Error).message)
          }
        }
      } finally {
        syncInFlight = null
      }
    })()

    return syncInFlight
  },

  init: () => {
    if (typeof window === 'undefined') return () => {}

    const unsubPending = subscribePendingOpsCount((count) => {
      get().setSourcePendingWrites('localCache:pendingOps', count > 0)
    })

    const handleOffline = () => {
      clearSyncedTimer()
      set({ isOnline: false, syncStatus: 'offline' })
      toast('Mất kết nối mạng — đang chạy chế độ Offline (lưu trên trình duyệt)', { id: 'offline-status' })
    }

    const handleOnline = () => {
      set({ isOnline: true })
      void get().syncNow(true)
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    if (navigator.onLine !== get().isOnline) {
      set({ isOnline: navigator.onLine, syncStatus: navigator.onLine ? 'online' : 'offline' })
    }

    if (navigator.onLine) {
      void flushPendingOps().catch(() => undefined)
    }

    return () => {
      unsubPending()
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      clearSyncedTimer()
    }
  },
}))
