import toast from 'react-hot-toast'
import {
  AUTH_EXPIRED_EVENT,
  getAuthToken,
  getWsUrl,
  invalidateApiCachePrefix,
} from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID, notifyDataChanged } from '@/shared/lib/localCache'
import {
  parseRealtimeEvent,
  shouldNotifyShareToast,
  type ChatRoomsChangedEvent,
} from '@/shared/lib/realtimeEventParser'

const HEARTBEAT_MS = 55_000
const INITIAL_RECONNECT_MS = 1_000
const MAX_RECONNECT_MS = 15_000

type ChatRemoteListener = (event: ChatRoomsChangedEvent) => void

const chatRemoteListeners = new Set<ChatRemoteListener>()
const activeSubscriptions = new Map<symbol, string>()

let activeUserId: string | null = null
let socket: WebSocket | null = null
let pingTimer: ReturnType<typeof setInterval> | null = null
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectDelayMs = INITIAL_RECONNECT_MS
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
}

function closeCurrentSocket(): void {
  clearTimers()
  const current = socket
  socket = null
  if (current) {
    current.onopen = null
    current.onmessage = null
    current.onerror = null
    current.onclose = null
    try {
      if (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING) {
        current.close(1000, 'client_disconnect')
      }
    } catch {
      // Ignore close errors
    }
  }
}

function handleIncomingMessage(raw: string): void {
  const event = parseRealtimeEvent(raw)
  if (!event) return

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
  if (!getAuthToken()) return

  const delay = reconnectDelayMs
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, MAX_RECONNECT_MS)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    openSocket()
  }, delay)
}

function openSocket(): void {
  if (!activeUserId) return
  if (typeof WebSocket === 'undefined') return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (!getAuthToken()) return
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
    return
  }

  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  let ws: WebSocket
  try {
    ws = new WebSocket(getWsUrl('/api/events/ws'))
  } catch {
    scheduleReconnect()
    return
  }

  socket = ws

  ws.onopen = () => {
    if (socket !== ws) return
    reconnectDelayMs = INITIAL_RECONNECT_MS
    if (pingTimer !== null) clearInterval(pingTimer)
    pingTimer = setInterval(() => {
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
    scheduleReconnect()
  }
}

function handleWindowOnline(): void {
  if (!activeUserId) return
  if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
    reconnectDelayMs = INITIAL_RECONNECT_MS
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
  listenersAttached = true
}

function removeWindowListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') return
  window.removeEventListener('online', handleWindowOnline)
  window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired)
  listenersAttached = false
}

function syncConnection(): void {
  let desiredUserId: string | null = null
  for (const uid of activeSubscriptions.values()) {
    if (uid) desiredUserId = uid
  }

  if (!desiredUserId) {
    activeUserId = null
    closeCurrentSocket()
    removeWindowListeners()
    return
  }

  ensureWindowListeners()
  if (desiredUserId !== activeUserId) {
    activeUserId = desiredUserId
    reconnectDelayMs = INITIAL_RECONNECT_MS
    closeCurrentSocket()
    openSocket()
    return
  }

  if (!socket && reconnectTimer === null) {
    openSocket()
  }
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
