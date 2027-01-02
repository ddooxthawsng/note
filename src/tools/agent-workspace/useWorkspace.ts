import { useCallback, useEffect, useRef, useState } from 'react'
import { onDataChanged } from '@/shared/lib/localCache'
import { ApiError } from '@/shared/lib/apiClient'
import { active, workspaceApi, type Snapshot } from './workspaceApi'

export function useWorkspace() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [updatedAt, setUpdatedAt] = useState(0)
  const pending = useRef<{ controller: AbortController; again: boolean } | null>(null)
  const reload = useCallback(async () => {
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
        setSnapshot(data)
        setUpdatedAt(Date.now())
        setError('')
      } catch (e) {
        if (pending.current !== request) return
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          setSnapshot(undefined)
          setUpdatedAt(0)
          request.again = false
        }
        if (controller.signal.aborted) setError('Tải Workspace quá 12 giây. Hãy kiểm tra kết nối và thử lại.')
        else if (!(e instanceof Error && e.name === 'AbortError')) {
          setError(e instanceof Error ? e.message : 'Không tải được Workspace.')
        }
      } finally {
        window.clearTimeout(timeout)
        if (pending.current === request) pending.current = null
      }
    } while (request.again)
  }, [])

  const running = snapshot?.runs.some(active)
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void reload()
    }
    const offline = () => setError('Mất kết nối. Dữ liệu bên dưới có thể đã cũ.')
    const unsubscribe = onDataChanged('workspace:remote', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', refresh)
    // Invalidation is primary. Poll only while visible to recover missed messages.
    const timer = window.setInterval(() => {
      if (!pending.current) refresh()
    }, running ? 6000 : 30_000)
    return () => {
      window.clearInterval(timer)
      unsubscribe()
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [reload, running])
  useEffect(() => {
    void reload()
    return () => {
      pending.current?.controller.abort()
      pending.current = null
    }
  }, [reload])
  return { snapshot, updatedAt, error, reload }
}
