import { ApiError, apiRequest, apiUpload, getAuthToken, getFileDownloadUrl } from '@/shared/lib/apiClient'
import { getSnapshot, notifyDataChanged, setSnapshot } from '@/shared/lib/localCache'
import { rustFormatBytes } from '@/shared/wasm/rustCore'
import type { ChatAttachment } from './types'

export const MAX_CLOUDFLARE_BYTES = 26_214_400 // 25 MB default upper bound

export interface StorageQuota {
  usedBytes: number
  limitBytes: number
  remainingBytes: number
  fileCount: number
  maxFileBytes: number
  backend: 'r2' | 'd1' | string
}

function saveBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

export function routeFileTarget(_sizeBytes: number, backend?: string): 'r2' | 'd1' {
  return backend?.toLowerCase() === 'r2' ? 'r2' : 'd1'
}

export function formatChatBytes(bytes: number): string {
  const wasmResult = rustFormatBytes(bytes)
  if (wasmResult !== null) return wasmResult
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function normalizeStorageQuota(raw: unknown): StorageQuota | null {
  if (!raw || typeof raw !== 'object') return null
  const outer = raw as Record<string, unknown>
  const obj =
    outer.quota && typeof outer.quota === 'object'
      ? (outer.quota as Record<string, unknown>)
      : outer

  if (
    typeof obj.usedBytes !== 'number' &&
    typeof obj.limitBytes !== 'number' &&
    typeof obj.backend !== 'string'
  ) {
    return null
  }

  const usedBytes = Number(obj.usedBytes ?? 0)
  const limitBytes = Number(obj.limitBytes ?? 0)
  const remainingBytes =
    typeof obj.remainingBytes === 'number'
      ? obj.remainingBytes
      : Math.max(0, limitBytes - usedBytes)

  return {
    usedBytes: Number.isFinite(usedBytes) ? usedBytes : 0,
    limitBytes: Number.isFinite(limitBytes) ? limitBytes : 0,
    remainingBytes: Number.isFinite(remainingBytes) ? remainingBytes : 0,
    fileCount: Number(obj.fileCount ?? 0) || 0,
    maxFileBytes: Number(obj.maxFileBytes ?? MAX_CLOUDFLARE_BYTES) || MAX_CLOUDFLARE_BYTES,
    backend: typeof obj.backend === 'string' && obj.backend.trim() ? obj.backend : 'd1',
  }
}

export async function getCachedStorageQuota(): Promise<StorageQuota | null> {
  const cached = await getSnapshot<unknown>('storageQuota')
  return normalizeStorageQuota(cached)
}

export async function fetchStorageQuota(): Promise<StorageQuota> {
  try {
    const raw = await apiRequest<unknown>('/api/storage/quota')
    const quota = normalizeStorageQuota(raw)
    if (!quota) {
      throw new Error('Invalid quota payload')
    }
    await setSnapshot('storageQuota', quota)
    return quota
  } catch (err) {
    const cached = await getCachedStorageQuota()
    if (cached) return cached
    throw err
  }
}

export function isPreviewableAttachment(attachment: ChatAttachment): 'image' | 'pdf' | null {
  const mime = (attachment.mimeType || '').toLowerCase()
  const name = attachment.fileName.toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/.test(name)) {
    return 'image'
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return 'pdf'
  }
  return null
}

export async function uploadChatAttachment(
  file: File,
  roomId: string,
  onProgress?: (percent: number) => void,
): Promise<ChatAttachment> {
  if (file.size <= 0) {
    throw new Error(`File "${file.name}" rỗng (0 bytes).`)
  }

  const quota = await fetchStorageQuota().catch(() => null)
  const maxFileBytes = quota?.maxFileBytes || MAX_CLOUDFLARE_BYTES
  if (file.size > maxFileBytes) {
    throw new Error(
      `File "${file.name}" (${formatChatBytes(file.size)}) vượt quá giới hạn ${formatChatBytes(maxFileBytes)} mỗi file.`,
    )
  }
  if (quota && typeof quota.remainingBytes === 'number' && file.size > quota.remainingBytes) {
    throw new Error(
      `Không đủ dung lượng Cloudflare (còn ${formatChatBytes(quota.remainingBytes)}).`,
    )
  }

  const formData = new FormData()
  formData.append('file', file, file.name)
  formData.append('roomId', roomId)
  formData.append('sourceType', 'chat')

  try {
    const res = await apiUpload<{
      key?: string
      r2Key?: string
      fileKey?: string
      fileName?: string
      mimeType?: string
      sizeBytes?: number
      url?: string
      backend?: string
    }>('/api/files/upload', formData, onProgress)

    const fileKey = res.r2Key ?? res.key ?? res.fileKey
    if (!fileKey) {
      throw new Error('Cloudflare upload did not return a file key.')
    }

    const storageType = routeFileTarget(file.size, res.backend ?? quota?.backend)
    onProgress?.(100)
    notifyDataChanged('storage')

    return {
      id: crypto.randomUUID(),
      storageType,
      r2Key: fileKey,
      fileKey,
      fileName: res.fileName || file.name,
      mimeType: res.mimeType || file.type || 'application/octet-stream',
      sizeBytes: res.sizeBytes ?? file.size,
      url: res.url,
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      throw new Error('Bạn chưa được Admin cấp quyền upload tài liệu.')
    }
    if (err instanceof ApiError && err.status === 413) {
      throw new Error(
        `File "${file.name}" vượt quá giới hạn kích thước cho phép (${formatChatBytes(maxFileBytes)}).`,
      )
    }
    throw err
  }
}

export async function fetchAttachmentBlob(
  attachment: ChatAttachment,
  onProgress?: (percent: number) => void,
): Promise<Blob> {
  const key = attachment.r2Key ?? attachment.fileKey
  const url = key ? getFileDownloadUrl(key) : attachment.url
  if (!url) {
    throw new Error('Tệp đính kèm cũ không còn khả dụng trên Cloudflare.')
  }

  const token = getAuthToken()
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {}
  const response = await fetch(url, { headers })
  if (!response.ok) {
    throw new Error(`Không thể tải file từ Cloudflare (${response.status}).`)
  }
  onProgress?.(100)
  return await response.blob()
}

export async function downloadChatAttachment(
  attachment: ChatAttachment,
  onProgress?: (percent: number) => void,
): Promise<void> {
  const blob = await fetchAttachmentBlob(attachment, onProgress)
  saveBlob(blob, attachment.fileName)
}
