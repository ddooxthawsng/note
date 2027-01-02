import toast from 'react-hot-toast'
import {
  AUTH_EXPIRED_EVENT,
  getAuthToken,
  resolveWsUrl,
  invalidateApiCachePrefix,
} from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID, notifyDataChanged } from '@/shared/lib/localCache'
import {
  parseRealtimeEvent,
  shouldNotifyShareToast,
  type ChatRoomsChangedEvent,
} from '@/shared/lib/realtimeEventParser'
import { useUserPrefsStore, type UserAccountPreferences } from '@/shared/store/userPrefsStore'

const HEARTBEAT_MS = 55_000
const INITIAL_RECONNECT_MS = 1_500
const MAX_RECONNECT_MS = 60_000
const DISCONNECT_GRACE_MS = 250

type ChatRemoteListener = (event: ChatRoomsChangedEvent) => void

const chatRemoteListeners = new Set<ChatRemoteListener>()
const activeSubscriptions = new Map<symbol, string>()

let activeUserId: string | null = null
let socket: WebSocket | null = null
let pingTimer: ReturnType<typeof setInterval> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null
let reconnectDelayMs = INITIAL_RECONNECT_MS
let consecutiveFailures = 0
let listenersAttached = false

export function onChatRemoteEvent(cb: ChatRemoteListener): () => void {
  chatRemoteListeners.add(cb)
  return () => {
    chatRemoteListeners.delete(cb)
  }
}

function clearTimers(): void {
  if (pingTimer !== null) {
    clearInterval(pingTimer)
    pingTimer = null
  }
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer)
    disconnectGraceTimer = null
  }
}

function closeCurrentSocket(): void {
  clearTimers()
  const current = socket
  socket = null
  if (current) {
    current.onmessage = null
    current.onerror = null
    current.onclose = null
    if (current.readyState === WebSocket.OPEN) {
      current.onopen = null
      try {
        current.close(1000, 'client_disconnect')
      } catch {
        // Ignore close errors
      }
    } else if (current.readyState === WebSocket.CONNECTING) {
      // Avoid browser error: "WebSocket is closed before the connection is established."
      current.onopen = () => {
        try {
          current.close(1000, 'client_disconnect')
        } catch {
          // Ignore close errors
        }
      }
    } else {
      current.onopen = null
    }
  }
}

function handleIncomingMessage(raw: string): void {
  const event = parseRealtimeEvent(raw)
  if (!event) return

  if (event.type === 'workspace_changed') {
    notifyDataChanged('workspace:remote')
    return
  }

  if (event.type === 'notes_changed') {
    if (event.actorClientId && event.actorClientId === CLIENT_TAB_ID) {
      return
    }
    invalidateApiCachePrefix('/api/notes')
    invalidateApiCachePrefix('/api/bootstrap')
    notifyDataChanged('notes:remote')
    if (event.noteId) {
      notifyDataChanged(`note-remote:${event.noteId}`)
    }
    const notice = shouldNotifyShareToast(event)
    if (notice) {
      if (notice.kind === 'success') toast.success(notice.message)
      else toast(notice.message)
    }
    return
  }

  if (event.type === 'folders_changed') {
    invalidateApiCachePrefix('/api/folders')
    invalidateApiCachePrefix('/api/bootstrap')
    notifyDataChanged('folders:remote')
    if (event.includesNotes) {
      invalidateApiCachePrefix('/api/notes')
      notifyDataChanged('notes:remote')
    }
    const notice = shouldNotifyShareToast(event)
    if (notice) {
      if (notice.kind === 'success') toast.success(notice.message)
      else toast(notice.message)
    }
    return
  }

  if (event.type === 'user_preferences_changed') {
    if (event.actorClientId && event.actorClientId === CLIENT_TAB_ID) {
      return
    }
    invalidateApiCachePrefix('/api/bootstrap')
    useUserPrefsStore
      .getState()
      .applyRemotePreferences(event.preferences as UserAccountPreferences, event.updatedAt)
    return
  }

  if (event.type === 'chat_rooms_changed') {
    invalidateApiCachePrefix('/api/chat')
    notifyDataChanged('chat:remote')
    for (const listener of chatRemoteListeners) {
      try {
        listener(event)
      } catch {
        // Ignore subscriber errors
      }
    }
  }
}

function scheduleReconnect(): void {
  if (!activeUserId || reconnectTimer !== null) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (!getAuthToken()) return

  const delay = reconnectDelayMs
  reconnectDelayMs = Math.min(
    consecutiveFailures >= 3 ? reconnectDelayMs * 2.5 : reconnectDelayMs * 2,
    MAX_RECONNECT_MS,
  )
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    openSocket()
  }, delay)
}

function openSocket(): void {
  if (!activeUserId) return
  if (typeof WebSocket === 'undefined') return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (!getAuthToken()) return
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return
  }

  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  void resolveWsUrl('/api/events/ws')
    .then((wsUrl) => {
      if (!activeUserId || socket) return
      if (typeof document !== 'undefined' && document.hidden) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (!getAuthToken()) return
      let ws: WebSocket
      try {
        ws = new WebSocket(wsUrl)
      } catch {
        consecutiveFailures += 1
        scheduleReconnect()
        return
      }
      socket = ws

      ws.onopen = () => {
        if (socket !== ws) return
        reconnectDelayMs = INITIAL_RECONNECT_MS
        consecutiveFailures = 0
        if (pingTimer !== null) clearInterval(pingTimer)
        pingTimer = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          if (socket === ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }))
            } catch {
              // Ignore send failures; onclose handles reconnect
            }
          }
        }, HEARTBEAT_MS)
      }

      ws.onmessage = (msg) => {
        if (socket !== ws) return
        if (typeof msg.data === 'string') {
          handleIncomingMessage(msg.data)
        }
      }

      ws.onerror = () => {
        // onclose will trigger reconnect
      }

      ws.onclose = () => {
        if (socket !== ws) return
        socket = null
        if (pingTimer !== null) {
          clearInterval(pingTimer)
          pingTimer = null
        }
        consecutiveFailures += 1
        scheduleReconnect()
      }
    })
    .catch(() => {
      consecutiveFailures += 1
      scheduleReconnect()
    })
}

function handleVisibilityChange(): void {
  if (!activeUserId || typeof document === 'undefined' || document.hidden) return
  if (!socket || socket.readyState === WebSocket.CLOSED) {
    reconnectDelayMs = INITIAL_RECONNECT_MS
    openSocket()
  }
}

function handleWindowOnline(): void {
  if (!activeUserId) return
  if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
    reconnectDelayMs = INITIAL_RECONNECT_MS
    consecutiveFailures = 0
    openSocket()
  }
}

function handleAuthExpired(): void {
  closeCurrentSocket()
}

function ensureWindowListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return
  window.addEventListener('online', handleWindowOnline)
  window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  listenersAttached = true
}

function removeWindowListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') return
  window.removeEventListener('online', handleWindowOnline)
  window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired)
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
  }
  listenersAttached = false
}

function syncConnection(): void {
  let desiredUserId: string | null = null
  for (const uid of activeSubscriptions.values()) {
    if (uid) desiredUserId = uid
  }

  if (!desiredUserId) {
    // Grace delay avoids tearing down a CONNECTING socket on StrictMode/quick remounts
    if (disconnectGraceTimer === null) {
      disconnectGraceTimer = setTimeout(() => {
        disconnectGraceTimer = null
        if (activeSubscriptions.size > 0) return
        activeUserId = null
        closeCurrentSocket()
        removeWindowListeners()
      }, DISCONNECT_GRACE_MS)
    }
    return
  }

  if (disconnectGraceTimer !== null) {
    clearTimeout(disconnectGraceTimer)
    disconnectGraceTimer = null
  }

  ensureWindowListeners()
  if (desiredUserId !== activeUserId) {
    activeUserId = desiredUserId
    reconnectDelayMs = INITIAL_RECONNECT_MS
    consecutiveFailures = 0
    closeCurrentSocket()
    openSocket()
    return
  }

  if (!socket && reconnectTimer === null) {
    openSocket()
  }
}

export function isRealtimeEventsConnected(): boolean {
  return Boolean(socket && socket.readyState === WebSocket.OPEN)
}

export function connectRealtimeEvents(userId: string): () => void {
  const token = Symbol('realtime-events')
  activeSubscriptions.set(token, userId)
  syncConnection()

  return () => {
    activeSubscriptions.delete(token)
    syncConnection()
  }
}
