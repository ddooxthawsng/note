import { getAuthToken, resolveWsUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'

const HEARTBEAT_MS = 50_000
const INITIAL_RECONNECT_MS = 1_000
const MAX_RECONNECT_MS = 15_000
const EDITING_THROTTLE_MS = 1_500
const EDITING_AUTO_IDLE_MS = 3_500
const REMOTE_EDITING_TTL_MS = 4_500

export interface NoteLivePeer {
  userId: string
  displayName: string
  email?: string
  role?: string
}

export interface NoteLiveEditingPeer {
  userId: string
  displayName: string
  field?: string
}

export interface NoteLiveSavedEvent {
  noteId: string
  actorUid?: string
  actorClientId?: string
  actorEmail?: string
  updatedAt: number
  title?: string
  content?: string
  refetch?: boolean
  color?: string | null
  wordCount?: number
  folderId?: string | null
  isShared?: boolean
  isDeleted?: boolean
}

export interface NoteLiveRoomCallbacks {
  onPeersChange?: (peers: NoteLivePeer[]) => void
  onEditingPeersChange?: (editingPeers: NoteLiveEditingPeer[]) => void
  onRemoteSaved?: (evt: NoteLiveSavedEvent) => void
  onAclChanged?: (removedEmails: string[]) => void
  onNoteDeleted?: () => void
  onStatusChange?: (status: 'connecting' | 'connected' | 'offline') => void
}

export interface NoteLiveRoomHandle {
  notifyEditing: (field?: 'title' | 'content') => void
  notifyIdle: () => void
  disconnect: () => void
}

interface RemoteEditingEntry {
  peer: NoteLiveEditingPeer
  timer: ReturnType<typeof setTimeout>
}

export function connectNoteLiveRoom(
  noteId: string,
  selfUserId: string,
  callbacks: NoteLiveRoomCallbacks,
): NoteLiveRoomHandle {
  let destroyed = false
  let socket: WebSocket | null = null
  let pingTimer: ReturnType<typeof setInterval> | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let reconnectDelayMs = INITIAL_RECONNECT_MS
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let lastEditingSentAt = 0
  let editingActive = false

  const editingMap = new Map<string, RemoteEditingEntry>()

  const emitEditingPeers = () => {
    const list: NoteLiveEditingPeer[] = []
    for (const entry of editingMap.values()) {
      list.push(entry.peer)
    }
    callbacks.onEditingPeersChange?.(list)
  }

  const clearRemoteEditing = (userId?: string) => {
    if (userId) {
      const existing = editingMap.get(userId)
      if (!existing) return
      clearTimeout(existing.timer)
      editingMap.delete(userId)
      emitEditingPeers()
      return
    }
    if (editingMap.size === 0) return
    for (const entry of editingMap.values()) {
      clearTimeout(entry.timer)
    }
    editingMap.clear()
    emitEditingPeers()
  }

  const sendJson = (payload: Record<string, unknown>) => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    try {
      socket.send(JSON.stringify(payload))
    } catch {
      // Ignore send failure; onclose triggers reconnect
    }
  }

  const clearSocketTimers = () => {
    if (pingTimer !== null) {
      clearInterval(pingTimer)
      pingTimer = null
    }
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  const handleMessage = (raw: string) => {
    let data: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      data = parsed as Record<string, unknown>
    } catch {
      return
    }

    const type = typeof data.type === 'string' ? data.type : ''
    if (type === 'presence') {
      const rawPeers = Array.isArray(data.peers) ? data.peers : []
      const deduped = new Map<string, NoteLivePeer>()
      for (const item of rawPeers) {
        if (!item || typeof item !== 'object') continue
        const p = item as Record<string, unknown>
        const uid = typeof p.userId === 'string' ? p.userId : ''
        if (!uid || uid === selfUserId) continue
        deduped.set(uid, {
          userId: uid,
          displayName: typeof p.displayName === 'string' && p.displayName ? p.displayName : 'User',
          email: typeof p.email === 'string' && p.email ? p.email : undefined,
          role: typeof p.role === 'string' && p.role ? p.role : undefined,
        })
      }
      const peers = Array.from(deduped.values())
      callbacks.onPeersChange?.(peers)
      // Drop editing indicator for peers who left
      const activeIds = new Set(peers.map((p) => p.userId))
      for (const uid of Array.from(editingMap.keys())) {
        if (!activeIds.has(uid)) {
          clearRemoteEditing(uid)
        }
      }
      return
    }

    if (type === 'editing') {
      const uid = typeof data.userId === 'string' ? data.userId : ''
      if (!uid || uid === selfUserId) return
      const active = Boolean(data.active)
      if (!active) {
        clearRemoteEditing(uid)
        return
      }
      const existing = editingMap.get(uid)
      if (existing) clearTimeout(existing.timer)
      const peer: NoteLiveEditingPeer = {
        userId: uid,
        displayName:
          typeof data.displayName === 'string' && data.displayName ? data.displayName : 'User',
        field: data.field === 'title' || data.field === 'content' ? data.field : undefined,
      }
      const timer = setTimeout(() => {
        clearRemoteEditing(uid)
      }, REMOTE_EDITING_TTL_MS)
      editingMap.set(uid, { peer, timer })
      emitEditingPeers()
      return
    }

    if (type === 'note_saved') {
      const actorUid = typeof data.actorUid === 'string' ? data.actorUid : undefined
      const actorClientId =
        typeof data.actorClientId === 'string' && data.actorClientId
          ? data.actorClientId
          : undefined
      const isSelf = actorClientId
        ? actorClientId === CLIENT_TAB_ID
        : Boolean(actorUid && actorUid === selfUserId)
      if (isSelf) return
      if (actorUid && actorUid !== selfUserId) clearRemoteEditing(actorUid)
      const updatedAt = typeof data.updatedAt === 'number' ? data.updatedAt : 0
      const evt: NoteLiveSavedEvent = {
        noteId: typeof data.noteId === 'string' ? data.noteId : noteId,
        actorUid,
        actorClientId,
        actorEmail: typeof data.actorEmail === 'string' ? data.actorEmail : undefined,
        updatedAt,
        title: typeof data.title === 'string' ? data.title : undefined,
        content: typeof data.content === 'string' ? data.content : undefined,
        refetch: Boolean(data.refetch),
        color:
          data.color === null ? null : typeof data.color === 'string' ? data.color : undefined,
        wordCount: typeof data.wordCount === 'number' ? data.wordCount : undefined,
        folderId:
          data.folderId === null
            ? null
            : typeof data.folderId === 'string'
              ? data.folderId
              : undefined,
        isShared: typeof data.isShared === 'boolean' ? data.isShared : undefined,
        isDeleted: typeof data.isDeleted === 'boolean' ? data.isDeleted : undefined,
      }
      callbacks.onRemoteSaved?.(evt)
      return
    }

    if (type === 'acl_changed') {
      const removedEmails = Array.isArray(data.removedEmails)
        ? data.removedEmails.filter((e): e is string => typeof e === 'string' && e.length > 0)
        : []
      callbacks.onAclChanged?.(removedEmails)
      return
    }

    if (type === 'note_deleted') {
      callbacks.onNoteDeleted?.()
    }
  }

  const scheduleReconnect = () => {
    if (destroyed || reconnectTimer !== null) return
    if (typeof document !== 'undefined' && document.hidden) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      callbacks.onStatusChange?.('offline')
      return
    }
    if (!getAuthToken()) return
    const delay = reconnectDelayMs
    reconnectDelayMs = Math.min(reconnectDelayMs * 2, MAX_RECONNECT_MS)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      openSocket()
    }, delay)
  }

  const openSocket = () => {
    if (destroyed || typeof WebSocket === 'undefined') return
    if (typeof document !== 'undefined' && document.hidden) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      callbacks.onStatusChange?.('offline')
      return
    }
    if (!getAuthToken()) return
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      return
    }

    callbacks.onStatusChange?.('connecting')
    void resolveWsUrl(`/api/notes/${encodeURIComponent(noteId)}/ws`)
      .then((wsUrl) => {
        if (destroyed || socket) return
        if (typeof document !== 'undefined' && document.hidden) return
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          callbacks.onStatusChange?.('offline')
          return
        }
        if (!getAuthToken()) return
        let ws: WebSocket
        try {
          ws = new WebSocket(wsUrl)
        } catch {
          scheduleReconnect()
          return
        }
        socket = ws

        ws.onopen = () => {
          if (socket !== ws || destroyed) return
          reconnectDelayMs = INITIAL_RECONNECT_MS
          callbacks.onStatusChange?.('connected')
          if (pingTimer !== null) clearInterval(pingTimer)
          pingTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return
            if (socket === ws && ws.readyState === WebSocket.OPEN) {
              sendJson({ type: 'ping' })
            }
          }, HEARTBEAT_MS)
        }

        ws.onmessage = (msg) => {
          if (socket !== ws || destroyed) return
          if (typeof msg.data === 'string') {
            handleMessage(msg.data)
          }
        }

        ws.onerror = () => {
          // onclose triggers reconnect
        }

        ws.onclose = () => {
          if (socket !== ws) return
          socket = null
          if (pingTimer !== null) {
            clearInterval(pingTimer)
            pingTimer = null
          }
          clearRemoteEditing()
          if (!destroyed) {
            callbacks.onStatusChange?.('offline')
            scheduleReconnect()
          }
        }
      })
      .catch(() => {
        if (!destroyed) scheduleReconnect()
      })
  }

  const handleOnline = () => {
    if (destroyed) return
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      reconnectDelayMs = INITIAL_RECONNECT_MS
      openSocket()
    }
  }

  const handleOffline = () => {
    if (destroyed) return
    callbacks.onStatusChange?.('offline')
  }

  const handleVisibility = () => {
    if (destroyed || typeof document === 'undefined' || document.hidden) return
    if (!socket || socket.readyState === WebSocket.CLOSED || socket.readyState === WebSocket.CLOSING) {
      reconnectDelayMs = INITIAL_RECONNECT_MS
      openSocket()
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }

  openSocket()

  const notifyIdle = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer)
      idleTimer = null
    }
    if (editingActive) {
      editingActive = false
      sendJson({ type: 'editing', active: false })
    }
  }

  const notifyEditing = (field?: 'title' | 'content') => {
    if (destroyed) return
    const now = Date.now()
    if (!editingActive || now - lastEditingSentAt >= EDITING_THROTTLE_MS) {
      editingActive = true
      lastEditingSentAt = now
      sendJson({ type: 'editing', active: true, field })
    }
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      idleTimer = null
      if (editingActive) {
        editingActive = false
        sendJson({ type: 'editing', active: false })
      }
    }, EDITING_AUTO_IDLE_MS)
  }

  const disconnect = () => {
    if (destroyed) return
    destroyed = true
    notifyIdle()
    clearSocketTimers()
    clearRemoteEditing()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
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

  return { notifyEditing, notifyIdle, disconnect }
}
