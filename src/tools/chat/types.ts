export type ChatRoomType = 'quick_drop' | 'dm' | 'group'

export interface ChatMember {
  uid: string
  email?: string
  displayName?: string
  role?: string
}

export interface ChatLastMessage {
  id?: string
  text: string
  senderName?: string
  createdAt: number
}

export interface ChatRoom {
  id: string
  type: ChatRoomType
  name: string
  ownerId: string
  members: ChatMember[]
  lastMessage?: ChatLastMessage | null
  updatedAt: number
  retentionDays?: number | null
}

export interface ChatAttachment {
  id: string
  storageType: 'r2' | 'd1' | 'cloudflare'
  r2Key?: string
  fileKey?: string
  fileName: string
  mimeType: string
  sizeBytes: number
  url?: string
}

export interface ChatMessage {
  id: string
  roomId: string
  senderId: string
  senderName: string
  text: string
  replyToId?: string | null
  attachments: ChatAttachment[]
  createdAt: number
  pending?: boolean
}

export interface UploadProgressItem {
  id: string
  file: File
  target: 'r2' | 'd1' | 'cloudflare'
  progress: number
  status: 'staged' | 'uploading' | 'done' | 'error'
  error?: string
  attachment?: ChatAttachment
}
