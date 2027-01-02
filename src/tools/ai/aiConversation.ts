import {
  type AiChatImage,type AiModality,type AiSearchSource
} from '@/shared/utils/ai'


export const MAX_IMAGES_PER_MSG = 3
export const FIRST_PASS_TARGET_BYTES = 450 * 1024
export const MAX_COMPRESSED_BYTES = 700 * 1024

export type WorkspaceTab = 'chat' | 'ranking' | 'code' | 'trash'

export const MODALITY_LABELS: Record<AiModality, string> = {
  chat: 'Chat',
  image: 'Ảnh',
  video: 'Video',
  audio: 'Audio',
}

export interface StoredChatImage extends AiChatImage {
  compressedBytes?: number
}

export interface PendingAiImage extends AiChatImage {
  id: string
  originalBytes: number
  compressedBytes: number
  savedPercent: number
}

export interface StoredMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  images?: StoredChatImage[]
  hasImages?: boolean
  model?: string
  sources?: AiSearchSource[]
  createdAt: number
}

export interface AiConversation {
  id: string
  title: string
  model?: string
  updatedAt: number
  isTrashed?: boolean
  trashedAt?: number | null
  telegramArchived?: boolean
  messagesLoaded?: boolean
  messages: StoredMessage[]
}

export const STARTER_PROMPTS = [
  'Tóm tắt những ghi chú gần đây của tôi',
  'Tìm note có chứa token hoặc API key',
  'Gợi ý cấu trúc code sạch cho React + Rust',
  'Viết checklist deploy Cloudflare Workers an toàn',
]

export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

export function formatKb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`
}
