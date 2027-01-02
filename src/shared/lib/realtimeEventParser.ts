export type NotesChangedEvent = {
  type: 'notes_changed'
  reason: string
  noteId?: string
  noteTitle?: string
  actorEmail?: string
  actorClientId?: string
  updatedAt?: number
}

export type FoldersChangedEvent = {
  type: 'folders_changed'
  reason: string
  folderId?: string
  folderName?: string
  actorEmail?: string
  includesNotes: boolean
}

export type ChatRoomsChangedEvent = {
  type: 'chat_rooms_changed'
  reason: string
  roomId?: string
  actorId?: string
  senderId?: string
  senderName?: string
  preview?: string
}

export type UserPreferencesChangedEvent = {
  type: 'user_preferences_changed'
  preferences: Record<string, unknown>
  updatedAt: number
  actorClientId?: string
}

export type PongEvent = {
  type: 'pong'
  ts?: number
}

export type UnknownRealtimeEvent = {
  type: 'unknown'
  rawType: string
}

export type RealtimeEvent =
  | { type: 'workspace_changed' }
  | NotesChangedEvent
  | FoldersChangedEvent
  | ChatRoomsChangedEvent
  | UserPreferencesChangedEvent
  | PongEvent
  | UnknownRealtimeEvent

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function parseRealtimeEvent(raw: string): RealtimeEvent | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }

  const obj = parsed as Record<string, unknown>
  const type = typeof obj.type === 'string' ? obj.type.trim() : ''
  if (!type || type === 'presence') {
    return null
  }

  switch (type) {
    case 'workspace_changed':
      return { type }
    case 'notes_changed': {
      const evt: NotesChangedEvent = {
        type: 'notes_changed',
        reason: optionalString(obj.reason) ?? 'updated',
        noteId: optionalString(obj.noteId),
        noteTitle: optionalString(obj.noteTitle),
        actorEmail: optionalString(obj.actorEmail),
      }
      const actorClientId = optionalString(obj.actorClientId)
      if (actorClientId) evt.actorClientId = actorClientId
      if (typeof obj.updatedAt === 'number') evt.updatedAt = obj.updatedAt
      return evt
    }
    case 'folders_changed':
      return {
        type: 'folders_changed',
        reason: optionalString(obj.reason) ?? 'updated',
        folderId: optionalString(obj.folderId),
        folderName: optionalString(obj.folderName),
        actorEmail: optionalString(obj.actorEmail),
        includesNotes: Boolean(obj.includesNotes),
      }
    case 'chat_rooms_changed': {
      const evt: ChatRoomsChangedEvent = {
        type: 'chat_rooms_changed',
        reason: optionalString(obj.reason) ?? 'updated',
        roomId: optionalString(obj.roomId),
        actorId: optionalString(obj.actorId),
      }
      const senderId = optionalString(obj.senderId)
      const senderName = optionalString(obj.senderName)
      const preview = optionalString(obj.preview)
      if (senderId) evt.senderId = senderId
      if (senderName) evt.senderName = senderName
      if (preview) evt.preview = preview
      return evt
    }
    case 'user_preferences_changed': {
      const prefs =
        obj.preferences && typeof obj.preferences === 'object' && !Array.isArray(obj.preferences)
          ? (obj.preferences as Record<string, unknown>)
          : {}
      const evt: UserPreferencesChangedEvent = {
        type: 'user_preferences_changed',
        preferences: prefs,
        updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
      }
      const actorClientId = optionalString(obj.actorClientId)
      if (actorClientId) evt.actorClientId = actorClientId
      return evt
    }
    case 'pong':
      return typeof obj.ts === 'number' ? { type: 'pong', ts: obj.ts } : { type: 'pong' }
    default:
      return { type: 'unknown', rawType: type }
  }
}

export function shouldNotifyShareToast(
  event: RealtimeEvent,
): { kind: 'info' | 'success'; message: string } | null {
  if (event.type === 'notes_changed') {
    const title = event.noteTitle ? `"${event.noteTitle}"` : 'một ghi chú'
    if (event.reason === 'shared') {
      const actor = event.actorEmail
        ? `${event.actorEmail} đã chia sẻ`
        : 'Bạn vừa được chia sẻ'
      return { kind: 'success', message: `${actor} ghi chú ${title}` }
    }
    if (event.reason === 'unshared') {
      return {
        kind: 'info',
        message: `Quyền truy cập ghi chú ${title} đã bị thu hồi`,
      }
    }
    return null
  }

  if (event.type === 'folders_changed') {
    const name = event.folderName ? `"${event.folderName}"` : 'một thư mục'
    if (event.reason === 'shared') {
      const actor = event.actorEmail
        ? `${event.actorEmail} đã chia sẻ`
        : 'Bạn vừa được chia sẻ'
      return { kind: 'success', message: `${actor} thư mục ${name}` }
    }
    if (event.reason === 'unshared') {
      return {
        kind: 'info',
        message: `Quyền truy cập thư mục ${name} đã bị thu hồi`,
      }
    }
    return null
  }

  return null
}
