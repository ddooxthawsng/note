import { HEARTBEAT_MS, PONG_TIMEOUT_MS, WAKE_PROBE_TIMEOUT_MS, INITIAL_RECONNECT_MS, MAX_RECONNECT_MS, DISCONNECT_GRACE_MS } from './buildSocketTiming.ts'
import { AUTH_EXPIRED_EVENT, getAuthToken, resolveWsUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { ActiveBuildPresence, BuildTemplateLiveHandlers } from './buildHubContracts.ts'

// ============================================================================
// Template Live Socket (`build-template:{noteId}`)
// ============================================================================
let tplNoteId: string | null = null
let tplSocket: WebSocket | null = null
let tplPingTimer: ReturnType<typeof setInterval> | null = null
let tplPongTimer: ReturnType<typeof setTimeout> | null = null
let tplReconnectTimer: ReturnType<typeof setTimeout> | null = null
let tplGraceTimer: ReturnType<typeof setTimeout> | null = null
let tplReconnectDelayMs = INITIAL_RECONNECT_MS
let tplListenersAttached = false
let lastActiveBuilds: ActiveBuildPresence[] | null = null
const tplSubs = new Map<symbol, { noteId: string; handlers: BuildTemplateLiveHandlers }>()

function clearTplPongTimer(): void {
  if (tplPongTimer !== null) {
    clearTimeout(tplPongTimer)
    tplPongTimer = null
  }
}

function scheduleTplReconnect(): void {
  if (!tplNoteId || tplReconnectTimer !== null) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (!getAuthToken()) return
  const delay = tplReconnectDelayMs
  tplReconnectDelayMs = Math.min(tplReconnectDelayMs * 2, MAX_RECONNECT_MS)
  tplReconnectTimer = setTimeout(() => {
    tplReconnectTimer = null
    openTplSocket()
  }, delay)
}

function sendTplPing(timeoutMs = PONG_TIMEOUT_MS): void {
  const ws = tplSocket
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  try {
    ws.send(JSON.stringify({ type: 'ping' }))
  } catch {
    return
  }
  clearTplPongTimer()
  tplPongTimer = setTimeout(() => {
    tplPongTimer = null
    if (tplSocket !== ws) return
    try {
      ws.close(4000, 'pong_timeout')
    } catch {
      // ignore
    }
    if (tplSocket === ws) {
      tplSocket = null
      if (tplPingTimer !== null) {
        clearInterval(tplPingTimer)
        tplPingTimer = null
      }
      scheduleTplReconnect()
      for (const sub of tplSubs.values()) sub.handlers.onConnectionChange?.(false)
    }
  }, timeoutMs)
}

function forceTplReconnectOrProbe(): void {
  if (!tplNoteId) return
  if (!tplSocket || tplSocket.readyState === WebSocket.CLOSED || tplSocket.readyState === WebSocket.CLOSING) {
    if (tplReconnectTimer !== null) {
      clearTimeout(tplReconnectTimer)
      tplReconnectTimer = null
    }
    tplReconnectDelayMs = INITIAL_RECONNECT_MS
    openTplSocket()
  } else if (tplSocket.readyState === WebSocket.OPEN) {
    sendTplPing(WAKE_PROBE_TIMEOUT_MS)
  }
}

function onTplVisibility(): void {
  if (!tplNoteId || typeof document === 'undefined') return
  if (document.hidden) {
    clearTplPongTimer()
    return
  }
  forceTplReconnectOrProbe()
}

function onTplOnline(): void {
  forceTplReconnectOrProbe()
}

function onTplAuthExpired(): void {
  lastActiveBuilds = null
  closeTplSocket()
}

function attachTplWindowListeners(): void {
  if (tplListenersAttached || typeof window === 'undefined') return
  window.addEventListener('online', onTplOnline)
  window.addEventListener(AUTH_EXPIRED_EVENT, onTplAuthExpired)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onTplVisibility)
  }
  tplListenersAttached = true
}

function detachTplWindowListeners(): void {
  if (!tplListenersAttached || typeof window === 'undefined') return
  window.removeEventListener('online', onTplOnline)
  window.removeEventListener(AUTH_EXPIRED_EVENT, onTplAuthExpired)
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onTplVisibility)
  }
  tplListenersAttached = false
}

function closeTplSocket(): void {
  if (tplPingTimer !== null) {
    clearInterval(tplPingTimer)
    tplPingTimer = null
  }
  clearTplPongTimer()
  if (tplReconnectTimer !== null) {
    clearTimeout(tplReconnectTimer)
    tplReconnectTimer = null
  }
  const current = tplSocket
  tplSocket = null
  if (current) {
    current.onmessage = null
    current.onclose = null
    current.onerror = null
    if (current.readyState === WebSocket.OPEN) {
      current.onopen = null
      try {
        current.close(1000, 'client_disconnect')
      } catch {
        // ignore
      }
    } else if (current.readyState === WebSocket.CONNECTING) {
      current.onopen = () => {
        try {
          current.close(1000, 'client_disconnect')
        } catch {
          // ignore
        }
      }
    } else {
      current.onopen = null
    }
  }
  for (const sub of tplSubs.values()) {
    sub.handlers.onConnectionChange?.(false)
  }
}

function openTplSocket(): void {
  if (!tplNoteId || typeof WebSocket === 'undefined' || !getAuthToken()) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (tplSocket && (tplSocket.readyState === WebSocket.OPEN || tplSocket.readyState === WebSocket.CONNECTING)) {
    return
  }
  const targetNoteId = tplNoteId
  void resolveWsUrl(`/api/build/template/${encodeURIComponent(targetNoteId)}/ws`)
    .then((wsUrl) => {
      if (!targetNoteId || tplNoteId !== targetNoteId || tplSocket) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (typeof document !== 'undefined' && document.hidden) return
      if (!getAuthToken()) return
      let ws: WebSocket
      try {
        ws = new WebSocket(wsUrl)
      } catch {
        scheduleTplReconnect()
        return
      }
      tplSocket = ws
      attachTplSocketHandlers(ws)
    })
    .catch(() => {
      if (tplNoteId === targetNoteId) scheduleTplReconnect()
    })
}

function attachTplSocketHandlers(ws: WebSocket): void {

  ws.onopen = () => {
    if (tplSocket !== ws) return
    tplReconnectDelayMs = INITIAL_RECONNECT_MS
    for (const sub of tplSubs.values()) sub.handlers.onConnectionChange?.(true)
    if (tplPingTimer !== null) clearInterval(tplPingTimer)
    tplPingTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (tplSocket === ws && ws.readyState === WebSocket.OPEN) {
        sendTplPing(PONG_TIMEOUT_MS)
      }
    }, HEARTBEAT_MS)
  }

  ws.onmessage = (evt) => {
    if (tplSocket !== ws || typeof evt.data !== 'string') return
    clearTplPongTimer()
    let data: Record<string, unknown>
    try {
      data = JSON.parse(evt.data) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof data.type === 'string' ? data.type : ''
    if (type === 'pong') return
    if (type === 'active_builds_snapshot' && Array.isArray(data.builds)) {
      lastActiveBuilds = data.builds as ActiveBuildPresence[]
    } else if (type === 'build_started') {
      const started = data as unknown as ActiveBuildPresence
      lastActiveBuilds = [
        ...(lastActiveBuilds ?? []).filter(
          (b) => !(b.projectId === started.projectId && b.envId === started.envId),
        ),
        started,
      ]
    } else if (type === 'build_finished') {
      const pId = String(data.projectId || '')
      const eId = String(data.envId || '')
      if (lastActiveBuilds) {
        lastActiveBuilds = lastActiveBuilds.filter((b) => !(b.projectId === pId && b.envId === eId))
      }
    }
    for (const sub of tplSubs.values()) {
      if (type === 'active_builds_snapshot' && Array.isArray(data.builds)) {
        sub.handlers.onActiveBuildsSnapshot?.(lastActiveBuilds ?? [])
      } else if (type === 'build_started') {
        sub.handlers.onBuildStarted?.(data as unknown as ActiveBuildPresence)
      } else if (type === 'build_finished') {
        sub.handlers.onBuildFinished?.({
          projectId: String(data.projectId || ''),
          envId: String(data.envId || ''),
          status: typeof data.status === 'string' ? data.status : undefined,
        })
      } else if (type === 'template_version_updated') {
        let variables: Record<string, string> | undefined
        if (data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)) {
          const clean: Record<string, string> = {}
          for (const [k, v] of Object.entries(data.variables as Record<string, unknown>)) {
            if (typeof v === 'string') clean[k] = v
          }
          if (Object.keys(clean).length > 0) variables = clean
        }
        sub.handlers.onVersionUpdated?.({
          noteId: String(data.noteId || tplNoteId || ''),
          updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
          reason: typeof data.reason === 'string' ? data.reason : undefined,
          envId: typeof data.envId === 'string' ? data.envId : undefined,
          actorClientId: typeof data.actorClientId === 'string' ? data.actorClientId : undefined,
          lastEditedBy: typeof data.lastEditedBy === 'string' ? data.lastEditedBy : undefined,
          ...(variables ? { variables } : {}),
        })
      } else if (type === 'k8s_synced') {
        sub.handlers.onK8sSynced?.({
          projectId: String(data.projectId || ''),
          envId: String(data.envId || ''),
          versionTag: typeof data.versionTag === 'string' ? data.versionTag : undefined,
          syncState: typeof data.syncState === 'string' ? data.syncState : undefined,
          machineName: typeof data.machineName === 'string' ? data.machineName : undefined,
          actorClientId: typeof data.actorClientId === 'string' ? data.actorClientId : undefined,
        })
      }
    }
  }

  ws.onclose = () => {
    if (tplSocket !== ws) return
    tplSocket = null
    if (tplPingTimer !== null) {
      clearInterval(tplPingTimer)
      tplPingTimer = null
    }
    clearTplPongTimer()
    scheduleTplReconnect()
    for (const sub of tplSubs.values()) sub.handlers.onConnectionChange?.(false)
  }
}

export function connectBuildTemplateLive(
  noteId: string,
  handlers: BuildTemplateLiveHandlers,
): () => void {
  const token = Symbol('build-template')
  tplSubs.set(token, { noteId, handlers })
  if (tplGraceTimer !== null) {
    clearTimeout(tplGraceTimer)
    tplGraceTimer = null
  }
  attachTplWindowListeners()
  if (tplNoteId !== noteId) {
    tplNoteId = noteId
    lastActiveBuilds = null
    tplReconnectDelayMs = INITIAL_RECONNECT_MS
    closeTplSocket()
    openTplSocket()
  } else if (!tplSocket) {
    openTplSocket()
  } else if (tplSocket.readyState === WebSocket.OPEN) {
    handlers.onConnectionChange?.(true)
    if (lastActiveBuilds !== null) {
      handlers.onActiveBuildsSnapshot?.(lastActiveBuilds)
    }
  }

  return () => {
    tplSubs.delete(token)
    if (tplSubs.size === 0 && tplGraceTimer === null) {
      tplGraceTimer = setTimeout(() => {
        tplGraceTimer = null
        if (tplSubs.size > 0) return
        tplNoteId = null
        lastActiveBuilds = null
        closeTplSocket()
        detachTplWindowListeners()
      }, DISCONNECT_GRACE_MS)
    }
  }
}

export function sendTemplateLiveMessage(payload: Record<string, unknown>): void {
  if (!tplSocket || tplSocket.readyState !== WebSocket.OPEN) return
  try {
    tplSocket.send(
      JSON.stringify({
        actorClientId: CLIENT_TAB_ID,
        ...payload,
      }),
    )
  } catch {
    // ignore
  }
}
