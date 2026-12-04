import toast from 'react-hot-toast'
import { useNetworkStore } from '@/shared/store/networkStore'

export const ONLINE_WRITE_GRACE_MS = 2500

export function isOfflineLikeError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  if (!err || typeof err !== 'object') return false
  const candidate = err as { code?: unknown; message?: unknown }
  const code = typeof candidate.code === 'string' ? candidate.code : ''
  if (code === 'unavailable' || code === 'failed-precondition') return true
  const msg = typeof candidate.message === 'string' ? candidate.message.toLowerCase() : ''
  return msg.includes('offline') || msg.includes('network')
}

/**
 * Resolves immediately when offline or after a short grace period on flaky networks so
 * Firestore IndexedDB-queued writes never block the UI.
 */
export async function commitFirestoreWrite(writePromise: Promise<unknown>): Promise<'synced' | 'queued'> {
  useNetworkStore.getState().incrementPendingWrites()
  let callerHandled = false

  const tracked = writePromise.then(
    () => {
      useNetworkStore.getState().decrementPendingWrites()
      return 'synced' as const
    },
    (err: unknown) => {
      useNetworkStore.getState().decrementPendingWrites()
      if (!callerHandled) {
        const msg = err instanceof Error ? err.message : String(err)
        toast.error('Lỗi đồng bộ dữ liệu: ' + msg)
      }
      throw err
    },
  )

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    void tracked.catch(() => undefined)
    return 'queued'
  }

  callerHandled = true
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const result = await Promise.race<'synced' | 'queued'>([
      tracked,
      new Promise<'queued'>((resolve) => {
        timer = setTimeout(() => resolve('queued'), ONLINE_WRITE_GRACE_MS)
      }),
    ])
    if (result === 'queued') {
      callerHandled = false
      void tracked.catch(() => undefined)
    }
    return result
  } finally {
    if (timer) clearTimeout(timer)
  }
}
