import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '@/shared/hooks/useAuth'
import {
  cancelPendingOp,
  isOfflineLikeError,
  listPendingOps,
  onDataChanged,
  subscribePendingOpsCount,
  type PendingOp,
} from '@/shared/lib/localCache'
import { ApiError } from '@/shared/lib/apiClient'
import { useNetworkStore } from '@/shared/store/networkStore'
import { wakeLocalAgentSync } from './localWorkspaceClient'
import { active, workspaceApi, type Snapshot } from './workspaceApi'
import {
  applyPendingWorkspaceOps,
  loadCachedWorkspaceSnapshot,
  saveCachedWorkspaceSnapshot,
  WORKSPACE_CHANNEL,
} from './workspaceOffline'

export function useWorkspace() {
  const { user } = useAuth()
  const uid = user?.uid
  const isOnline = useNetworkStore((s) => s.isOnline)
  const syncStatus = useNetworkStore((s) => s.syncStatus)
  const syncNow = useNetworkStore((s) => s.syncNow)

  const [rawSnapshot, setRawSnapshot] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState(0)
  const [cachedAt, setCachedAt] = useState(0)
  const [offlineStale, setOfflineStale] = useState(false)
  const [pendingOps, setPendingOps] = useState<PendingOp[]>([])
  const pending = useRef<{ controller: AbortController; again: boolean } | null>(null)
  const hasSnapshotRef = useRef(false)
  hasSnapshotRef.current = Boolean(rawSnapshot)

  const refreshPendingOps = useCallback(async () => {
    const ops = await listPendingOps(WORKSPACE_CHANNEL)
    setPendingOps(ops)
  }, [])

  useEffect(() => {
    let activeFlag = true
    void loadCachedWorkspaceSnapshot(uid).then((rec) => {
      if (!activeFlag || !rec) return
      setRawSnapshot((prev) => prev ?? rec.snapshot)
      setCachedAt(rec.cachedAt)
      setUpdatedAt((prev) => prev || rec.cachedAt)
    })
    void refreshPendingOps()
    return () => {
      activeFlag = false
    }
  }, [uid, refreshPendingOps])

  const reload = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setOfflineStale(true)
      if (hasSnapshotRef.current) setError('')
      return
    }
    // WS notifications can arrive while a mutation is refreshing the same snapshot.
    if (pending.current) {
      pending.current.again = true
      return
    }
    let request
    do {
      const controller = new AbortController()
      request = { controller, again: false }
      pending.current = request
      const timeout = window.setTimeout(() => controller.abort(), 12_000)
      try {
        const data = await workspaceApi.overview(controller.signal)
        if (pending.current !== request) return
        const now = Date.now()
        setRawSnapshot(data)
        setUpdatedAt(now)
        setCachedAt(now)
        setOfflineStale(false)
        setError('')
        void saveCachedWorkspaceSnapshot(uid, data)
      } catch (e) {
        if (pending.current !== request) return
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          setRawSnapshot(undefined)
          setUpdatedAt(0)
          setCachedAt(0)
          setOfflineStale(false)
          request.again = false
        }
        if (isOfflineLikeError(e)) {
          setOfflineStale(true)
          if (hasSnapshotRef.current) {
            setError('')
            return
          }
        }
        if (controller.signal.aborted) {
          if (!hasSnapshotRef.current) {
            setError('Tải Workspace quá 12 giây. Hãy kiểm tra kết nối và thử lại.')
          } else {
            setOfflineStale(true)
          }
        } else if (!(e instanceof Error && e.name === 'AbortError')) {
          setError(e instanceof Error ? e.message : 'Không tải được Workspace.')
        }
      } finally {
        window.clearTimeout(timeout)
        if (pending.current === request) pending.current = null
      }
    } while (request.again)
  }, [uid])

  const syncOfflineNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    await syncNow(false)
    await refreshPendingOps()
    void wakeLocalAgentSync(uid)
    await reload()
  }, [syncNow, refreshPendingOps, uid, reload])

  const cancelQueuedOp = useCallback(
    async (id: number) => {
      await cancelPendingOp(id, WORKSPACE_CHANNEL)
      await refreshPendingOps()
    },
    [refreshPendingOps],
  )

  const snapshot = useMemo(
    () => (rawSnapshot ? applyPendingWorkspaceOps(rawSnapshot, pendingOps) : undefined),
    [rawSnapshot, pendingOps],
  )

  const running = snapshot?.runs.some(active)
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void reload()
    }
    const handleOnline = () => {
      setOfflineStale(false)
      void syncOfflineNow()
    }
    const handleOffline = () => {
      setOfflineStale(true)
      if (hasSnapshotRef.current) setError('')
    }
    const unsubscribe = onDataChanged(WORKSPACE_CHANNEL, () => {
      void refreshPendingOps()
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        refresh()
      }
    })
    const unsubPending = subscribePendingOpsCount(() => {
      void refreshPendingOps()
    })
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    document.addEventListener('visibilitychange', refresh)
    // Invalidation is primary. Poll only while visible to recover missed messages.
    const timer = window.setInterval(() => {
      if (!pending.current && (typeof navigator === 'undefined' || navigator.onLine)) refresh()
    }, running ? 6000 : 30_000)
    return () => {
      window.clearInterval(timer)
      unsubscribe()
      unsubPending()
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [reload, running, syncOfflineNow, refreshPendingOps])

  useEffect(() => {
    void reload()
    return () => {
      pending.current?.controller.abort()
      pending.current = null
    }
  }, [reload])

  return {
    snapshot,
    rawSnapshot,
    updatedAt,
    cachedAt,
    isOffline: !isOnline || offlineStale,
    pendingOps,
    syncing: syncStatus === 'syncing',
    error,
    reload,
    syncOfflineNow,
    cancelQueuedOp,
  }
}
