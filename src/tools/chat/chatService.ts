import { apiRequest, resolveWsUrl } from '@/shared/lib/apiClient'
import type { ChatAttachment, ChatMember, ChatMessage, ChatRoom, ChatRoomType } from './types'

function normalizeMember(raw: unknown): ChatMember {
  if (typeof raw === 'string') {
    return { uid: raw }
  }
  const obj = (raw ?? {}) as Record<string, unknown>
  return {
    uid: String(obj.uid ?? obj.userId ?? obj.user_id ?? ''),
    email: typeof obj.email === 'string' ? obj.email : undefined,
    displayName:
      typeof obj.displayName === 'string'
        ? obj.displayName
        : typeof obj.display_name === 'string'
          ? obj.display_name
          : undefined,
    role: typeof obj.role === 'string' ? obj.role : undefined,
  }
}

export function normalizeRoom(raw: Record<string, unknown>): ChatRoom {
  const membersRaw = Array.isArray(raw.members) ? raw.members : []
  const lastMsgRaw = raw.lastMessage ?? raw.last_message
  const lastMessage =
    lastMsgRaw && typeof lastMsgRaw === 'object'
      ? {
          id: typeof (lastMsgRaw as Record<string, unknown>).id === 'string'
            ? String((lastMsgRaw as Record<string, unknown>).id)
            : undefined,
          text: String((lastMsgRaw as Record<string, unknown>).text ?? ''),
          senderName:
            typeof (lastMsgRaw as Record<string, unknown>).senderName === 'string'
              ? String((lastMsgRaw as Record<string, unknown>).senderName)
              : typeof (lastMsgRaw as Record<string, unknown>).sender_name === 'string'
                ? String((lastMsgRaw as Record<string, unknown>).sender_name)
                : undefined,
          createdAt: Number(
            (lastMsgRaw as Record<string, unknown>).createdAt ??
              (lastMsgRaw as Record<string, unknown>).created_at ??
              Date.now(),
          ),
        }
      : null

  return {
    id: String(raw.id ?? ''),
    type: (raw.type as ChatRoomType) || 'quick_drop',
    name: String(raw.name ?? 'Quick Drop'),
    ownerId: String(raw.ownerId ?? raw.owner_id ?? ''),
    members: membersRaw.map(normalizeMember).filter((m) => Boolean(m.uid)),
    lastMessage,
    updatedAt: Number(raw.updatedAt ?? raw.updated_at ?? raw.createdAt ?? raw.created_at ?? Date.now()),
    retentionDays:
      typeof raw.retentionDays === 'number'
        ? raw.retentionDays
        : typeof raw.retention_days === 'number'
          ? raw.retention_days
          : raw.type === 'dm'
            ? 7
            : null,
  }
}

function normalizeAttachment(raw: Record<string, unknown>): ChatAttachment {
  const rawType = String(raw.storageType ?? raw.storage_type ?? 'cloudflare')
  const storageType: ChatAttachment['storageType'] =
    rawType === 'r2' || rawType === 'd1' ? rawType : 'cloudflare'
  const fileKey =
    typeof raw.fileKey === 'string'
      ? raw.fileKey
      : typeof raw.file_key === 'string'
        ? raw.file_key
        : typeof raw.r2Key === 'string'
          ? raw.r2Key
          : typeof raw.r2_key === 'string'
            ? raw.r2_key
            : undefined

  return {
    id: String(raw.id ?? crypto.randomUUID()),
    storageType,
    fileKey,
    r2Key: fileKey,
    fileName: String(raw.fileName ?? raw.file_name ?? 'attachment'),
    mimeType: String(raw.mimeType ?? raw.mime_type ?? 'application/octet-stream'),
    sizeBytes: Number(raw.sizeBytes ?? raw.size_bytes ?? 0),
    url: typeof raw.url === 'string' ? raw.url : undefined,
  }
}

export function normalizeMessage(raw: Record<string, unknown>): ChatMessage {
  const attachmentsRaw = Array.isArray(raw.attachments) ? raw.attachments : []
  return {
    id: String(raw.id ?? crypto.randomUUID()),
    roomId: String(raw.roomId ?? raw.room_id ?? ''),
    senderId: String(raw.senderId ?? raw.sender_id ?? ''),
    senderName: String(raw.senderName ?? raw.sender_name ?? 'User'),
    text: String(raw.text ?? ''),
    replyToId:
      typeof raw.replyToId === 'string'
        ? raw.replyToId
        : typeof raw.reply_to_id === 'string'
          ? raw.reply_to_id
          : null,
    attachments: attachmentsRaw.map((a) => normalizeAttachment(a as Record<string, unknown>)),
    createdAt: Number(raw.createdAt ?? raw.created_at ?? Date.now()),
  }
}

export async function listRooms(): Promise<ChatRoom[]> {
  const data = await apiRequest<Record<string, unknown>[] | { rooms: Record<string, unknown>[] }>('/api/chat/rooms')
  const list = Array.isArray(data) ? data : Array.isArray(data?.rooms) ? data.rooms : []
  return list.map((item) => normalizeRoom(item))
}

export async function createRoom(input: {
  type: ChatRoomType
  name?: string
  memberUids: string[]
}): Promise<ChatRoom> {
  const data = await apiRequest<{ room?: Record<string, unknown> } & Record<string, unknown>>(
    '/api/chat/rooms',
    {
      method: 'POST',
      body: JSON.stringify({
        type: input.type,
        name: input.name,
        targetUserId: input.type === 'dm' ? input.memberUids[0] : undefined,
        memberIds: input.memberUids,
      }),
    },
  )
  const raw = data.room ?? data
  return normalizeRoom(raw)
}

export async function updateRoom(roomId: string, name: string): Promise<ChatRoom> {
  const data = await apiRequest<{ room?: Record<string, unknown> } & Record<string, unknown>>(
    `/api/chat/rooms/${encodeURIComponent(roomId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    },
  )
  return normalizeRoom(data.room ?? data)
}

export async function deleteRoom(roomId: string): Promise<void> {
  await apiRequest(`/api/chat/rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
  })
}

export async function addRoomMembers(roomId: string, userIds: string[]): Promise<ChatRoom> {
  const data = await apiRequest<{ room?: Record<string, unknown> } & Record<string, unknown>>(
    `/api/chat/rooms/${encodeURIComponent(roomId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify({ userIds }),
    },
  )
  return normalizeRoom(data.room ?? data)
}

export async function removeRoomMember(roomId: string, userId: string): Promise<ChatRoom> {
  const data = await apiRequest<{ room?: Record<string, unknown> } & Record<string, unknown>>(
    `/api/chat/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
    },
  )
  return normalizeRoom(data.room ?? data)
}

export async function listMessages(roomId: string, before?: number): Promise<ChatMessage[]> {
  const query = before ? `?before=${encodeURIComponent(String(before))}` : ''
  const data = await apiRequest<Record<string, unknown>[] | { messages: Record<string, unknown>[] }>(
    `/api/chat/rooms/${encodeURIComponent(roomId)}/messages${query}`,
  )
  const list = Array.isArray(data) ? data : Array.isArray(data?.messages) ? data.messages : []
  return list.map((item) => normalizeMessage(item)).sort((a, b) => a.createdAt - b.createdAt)
}

export async function sendMessage(
  roomId: string,
  payload: {
    text: string
    replyToId?: string | null
    attachments?: ChatAttachment[]
  },
): Promise<ChatMessage> {
  const data = await apiRequest<{ message?: Record<string, unknown> } & Record<string, unknown>>(
    `/api/chat/rooms/${encodeURIComponent(roomId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  )
  const raw = data.message ?? data
  return normalizeMessage(raw)
}

export async function updateMessage(
  roomId: string,
  messageId: string,
  text: string,
): Promise<ChatMessage> {
  const data = await apiRequest<{ message?: Record<string, unknown> } & Record<string, unknown>>(
    `/api/chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ text }),
    },
  )
  return normalizeMessage(data.message ?? data)
}

export async function deleteMessage(roomId: string, messageId: string): Promise<void> {
  await apiRequest(
    `/api/chat/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'DELETE',
    },
  )
}

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'closed'

export interface RoomWsCallbacks {
  onMessage?: (message: ChatMessage) => void
  onMessageUpdated?: (message: ChatMessage) => void
  onMessageDeleted?: (messageId: string) => void
  onRoomDeleted?: (roomId: string) => void
  onPresence?: (onlineCount: number, onlineUserIds: string[]) => void
  onTyping?: (info: { userId: string; displayName: string }) => void
  onStatusChange?: (status: WsConnectionStatus) => void
  onError?: (message: string) => void
}

export function connectRoomWebSocket(
  roomId: string,
  callbacks: RoomWsCallbacks,
): { close: () => void; sendTyping: () => void } {
  let closed = false
  let ws: WebSocket | null = null
  let pingTimer: number | null = null
  let reconnectTimer: number | null = null
  let attempt = 0

  function clearTimers() {
    if (pingTimer !== null) {
      window.clearInterval(pingTimer)
      pingTimer = null
    }
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function scheduleReconnect() {
    if (closed || reconnectTimer !== null) return
    if (typeof document !== 'undefined' && document.hidden) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    callbacks.onStatusChange?.('reconnecting')
    const delayMs = Math.min(15_000, 1000 * Math.pow(2, attempt))
    attempt += 1
    reconnectTimer = window.setTimeout(connect, delayMs)
  }

  function connect() {
    if (closed) return
    if (typeof document !== 'undefined' && document.hidden) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return
    callbacks.onStatusChange?.(attempt === 0 ? 'connecting' : 'reconnecting')

    const roomPath = `/api/chat/rooms/${encodeURIComponent(roomId)}/ws`
    void resolveWsUrl(roomPath)
      .then((url) => {
        if (closed || ws) return
        if (typeof document !== 'undefined' && document.hidden) return
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return
        const sock = new WebSocket(url)
        ws = sock
        attachChatSocketHandlers(sock)
      })
      .catch(() => {
        if (!closed) scheduleReconnect()
      })
  }

  function attachChatSocketHandlers(sock: WebSocket) {
    sock.onopen = () => {
      if (closed) {
        sock.close()
        return
      }
      attempt = 0
      callbacks.onStatusChange?.('connected')
      pingTimer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return
        if (ws === sock && sock.readyState === WebSocket.OPEN) {
          sock.send(JSON.stringify({ type: 'ping' }))
        }
      }, 55_000)
    }

    sock.onmessage = (event) => {
      try {
        const frame = JSON.parse(String(event.data)) as Record<string, unknown>
        const type = String(frame.type ?? '')
        if (type === 'message' && frame.message && typeof frame.message === 'object') {
          callbacks.onMessage?.(normalizeMessage(frame.message as Record<string, unknown>))
        } else if (
          type === 'message_updated' &&
          frame.message &&
          typeof frame.message === 'object'
        ) {
          callbacks.onMessageUpdated?.(
            normalizeMessage(frame.message as Record<string, unknown>),
          )
        } else if (type === 'message_deleted' && typeof frame.messageId === 'string') {
          callbacks.onMessageDeleted?.(frame.messageId)
        } else if (type === 'room_deleted' && typeof frame.roomId === 'string') {
          callbacks.onRoomDeleted?.(frame.roomId)
        } else if (type === 'presence') {
          const count = Number(frame.onlineCount ?? frame.count ?? 1)
          const onlineUserIds = Array.isArray(frame.onlineUserIds)
            ? frame.onlineUserIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
            : []
          callbacks.onPresence?.(Number.isFinite(count) ? count : 1, onlineUserIds)
        } else if (type === 'typing') {
          const userId = typeof frame.userId === 'string' ? frame.userId : ''
          const displayName = typeof frame.displayName === 'string' ? frame.displayName : 'Ai đó'
          if (userId) {
            callbacks.onTyping?.({ userId, displayName })
          }
        } else if (type === 'pong') {
          // Heartbeat acknowledged
        } else if (type === 'error' && typeof frame.message === 'string') {
          callbacks.onError?.(frame.message)
        }
      } catch {
        // Ignore malformed frame
      }
    }

    sock.onerror = () => {
      // onclose handles reconnect
    }

    sock.onclose = () => {
      if (ws === sock) ws = null
      clearTimers()
      if (closed) {
        callbacks.onStatusChange?.('closed')
        return
      }
      scheduleReconnect()
    }
  }

  const handleVisibility = () => {
    if (closed || typeof document === 'undefined' || document.hidden) return
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      attempt = 0
      connect()
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }

  connect()

  return {
    close: () => {
      closed = true
      clearTimers()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close()
      }
      callbacks.onStatusChange?.('closed')
    },
    sendTyping: () => {
      if (!closed && ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'typing' }))
        } catch {
          // Ignore transient send errors
        }
      }
    },
  }
}
