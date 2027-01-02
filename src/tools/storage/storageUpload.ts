import {
  ApiError,
  apiRequest,
  apiUpload,
  getApiBaseUrl,
  getAuthToken
} from '@/shared/lib/apiClient'
import { rustCompressImage } from '@/shared/wasm/rustCore'
import type {
  ImageCompressApiResult,
  StorageCompressionConfig,
  StorageFile, StorageQuota
} from './types'

export const DEFAULT_TELEGRAM_CHUNK_BYTES = 15 * 1024 * 1024 // 15 MB (< 20 MB Bot API limit)

export const DEFAULT_STORAGE_CONFIG: StorageCompressionConfig = {
  autoCompress: true,
  quality: 80,
  maxDimension: 1920,
  format: 'auto',
  telegramThresholdMb: 5,
}

function isCompressibleRasterImage(file: File): boolean {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase()
  if (mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/png' || mime === 'image/webp') {
    return true
  }
  return /\.(jpe?g|png|webp)$/i.test(file.name)
}

export function normalizeCompressionConfig(
  raw?: Partial<StorageCompressionConfig> | null,
): StorageCompressionConfig {
  const quality =
    typeof raw?.quality === 'number' && Number.isFinite(raw.quality)
      ? Math.min(100, Math.max(1, Math.round(raw.quality)))
      : DEFAULT_STORAGE_CONFIG.quality
  const maxDimension =
    typeof raw?.maxDimension === 'number' && Number.isFinite(raw.maxDimension)
      ? Math.max(0, Math.round(raw.maxDimension))
      : DEFAULT_STORAGE_CONFIG.maxDimension
  const format =
    raw?.format === 'jpeg' || raw?.format === 'png' || raw?.format === 'webp' || raw?.format === 'auto'
      ? raw.format
      : DEFAULT_STORAGE_CONFIG.format
  const telegramThresholdMb =
    typeof raw?.telegramThresholdMb === 'number' && Number.isFinite(raw.telegramThresholdMb)
      ? Math.min(25, Math.max(1, Math.round(raw.telegramThresholdMb)))
      : 5

  return {
    autoCompress: typeof raw?.autoCompress === 'boolean' ? raw.autoCompress : DEFAULT_STORAGE_CONFIG.autoCompress,
    quality,
    maxDimension,
    format,
    telegramThresholdMb,
  }
}

function uploadWithHeaders<T>(
  path: string,
  formData: FormData,
  extraHeaders: Record<string, string>,
  onProgress?: (percent: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const base = getApiBaseUrl()
    const normalized = path.startsWith('/') ? path : `/${path}`
    const token = getAuthToken()

    xhr.open('POST', `${base}${normalized}`)
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }
    for (const [k, v] of Object.entries(extraHeaders)) {
      xhr.setRequestHeader(k, v)
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as T) : (undefined as T)
          resolve(parsed)
        } catch (err) {
          reject(err)
        }
        return
      }
      let message = `Upload failed (${xhr.status})`
      try {
        const parsed = JSON.parse(xhr.responseText) as { error?: string; message?: string }
        message = parsed.error || parsed.message || message
      } catch {
        if (xhr.responseText) message = xhr.responseText
      }
      reject(new ApiError(message, xhr.status))
    }

    xhr.onerror = () => reject(new TypeError('Network error during upload'))
    xhr.onabort = () => reject(new Error('Upload aborted'))
    xhr.send(formData)
  })
}


async function uploadViaTelegramChunks(
  file: File,
  folderId: string | null,
  compressedFromBytes: number | null,
  onProgress?: (percent: number) => void,
  options?: {
    syncClient?: 'windows'
    uploadScope?: 'manual' | 'sync' | 'note' | 'chat'
    machineId?: string
    machineName?: string
  },
): Promise<{ file: StorageFile; quota: StorageQuota }> {
  const chunkSize = DEFAULT_TELEGRAM_CHUNK_BYTES
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize))
  const extraHeaders: Record<string, string> =
    options?.syncClient === 'windows' ? { 'X-Sync-Client': 'windows' } : {}

  const initRes = await apiRequest<{
    uploadId: string
    fileKey: string
    chunkSizeBytes?: number
  }>('/api/storage/telegram/init', {
    method: 'POST',
    headers: extraHeaders,
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalSize: file.size,
      totalChunks,
      folderId,
      sourceType: options?.syncClient === 'windows' ? 'windows-sync' : 'storage',
      machineId: options?.machineId,
      machineName: options?.machineName,
      uploadScope: options?.uploadScope ?? (options?.syncClient === 'windows' ? 'sync' : 'manual'),
    }),
  })

  const activeChunkSize = initRes.chunkSizeBytes || chunkSize
  const actualTotal = Math.max(1, Math.ceil(file.size / activeChunkSize))

  try {
    for (let i = 0; i < actualTotal; i += 1) {
      const start = i * activeChunkSize
      const end = Math.min(file.size, start + activeChunkSize)
      const sliceBlob = file.slice(start, end)
      const form = new FormData()
      form.append('uploadId', initRes.uploadId)
      form.append('chunkIndex', String(i))
      form.append('chunk', sliceBlob, `${file.name}.part${i + 1}`)

      let attempt = 0
      while (true) {
        try {
          await uploadWithHeaders('/api/storage/telegram/chunk', form, extraHeaders, (pct) => {
            if (onProgress) {
              const overall = Math.round(((i + pct / 100) / actualTotal) * 95)
              onProgress(Math.min(95, overall))
            }
          })
          break
        } catch (err) {
          attempt += 1
          const msg = (err as Error).message || ''
          if (attempt <= 2 && msg.includes('429')) {
            await new Promise((r) => setTimeout(r, 3500 * attempt))
            continue
          }
          throw err
        }
      }
    }

    const doneRes = await apiRequest<{ file: StorageFile; quota: StorageQuota }>(
      '/api/storage/telegram/complete',
      {
        method: 'POST',
        headers: extraHeaders,
        body: JSON.stringify({
          uploadId: initRes.uploadId,
          compressedFromBytes,
        }),
      },
    )
    onProgress?.(100)
    return doneRes
  } catch (err) {
    await apiRequest('/api/storage/telegram/abort', {
      method: 'POST',
      headers: extraHeaders,
      body: JSON.stringify({ uploadId: initRes.uploadId }),
    }).catch(() => undefined)
    throw err
  }
}

export async function uploadStorageFile(
  file: File,
  folderId: string | null = null,
  onProgress?: (percent: number) => void,
  options?: {
    compression?: Partial<StorageCompressionConfig>
    syncClient?: 'windows'
    uploadScope?: 'manual' | 'sync' | 'note' | 'chat'
    machineId?: string
    machineName?: string
    telegramThresholdBytes?: number
    replaceFileId?: string
  },
): Promise<{ file: StorageFile; quota: StorageQuota }> {
  if (file.size <= 0) {
    throw new Error(`Tệp "${file.name}" rỗng (0 bytes).`)
  }

  const compression = normalizeCompressionConfig(options?.compression)
  let fileToUpload = file
  let originalBytesForServer: number | null = null
  let clientCompressed = false

  if (compression.autoCompress && isCompressibleRasterImage(file)) {
    const wasmRes = await rustCompressImage(file, {
      quality: compression.quality,
      maxDimension: compression.maxDimension,
      format: compression.format,
    })
    if (wasmRes.compressed && wasmRes.compressedBytes < wasmRes.originalBytes) {
      fileToUpload = wasmRes.file
      originalBytesForServer = wasmRes.originalBytes
      clientCompressed = true
    }
  }

  const thresholdBytes =
    options?.telegramThresholdBytes && options.telegramThresholdBytes > 0
      ? options.telegramThresholdBytes
      : (compression.telegramThresholdMb ?? 5) * 1024 * 1024

  if (fileToUpload.size > thresholdBytes) {
    return uploadViaTelegramChunks(
      fileToUpload,
      folderId,
      originalBytesForServer,
      onProgress,
      {
        syncClient: options?.syncClient,
        uploadScope: options?.uploadScope,
        machineId: options?.machineId,
        machineName: options?.machineName,
      },
    )
  }

  const formData = new FormData()
  formData.append('file', fileToUpload, fileToUpload.name)
  if (folderId) {
    formData.append('folderId', folderId)
  }
  if (options?.syncClient === 'windows') {
    formData.append('sourceType', 'windows-sync')
  }
  formData.append(
    'uploadScope',
    options?.uploadScope ?? (options?.syncClient === 'windows' ? 'sync' : 'manual'),
  )
  if (options?.machineId) {
    formData.append('machineId', options.machineId)
  }
  if (options?.machineName) {
    formData.append('machineName', options.machineName)
  }
  if (options?.replaceFileId) {
    formData.append('replaceFileId', options.replaceFileId)
  }

  if (clientCompressed && originalBytesForServer) {
    formData.append('originalBytes', String(originalBytesForServer))
    formData.append('compress', 'false')
  } else if (!compression.autoCompress) {
    formData.append('compress', 'false')
  } else if (isCompressibleRasterImage(fileToUpload)) {
    formData.append('compress', 'true')
    formData.append('quality', String(compression.quality))
    formData.append('maxDimension', String(compression.maxDimension))
    formData.append('format', compression.format)
  }

  const res =
    options?.syncClient === 'windows'
      ? await uploadWithHeaders<{ file: StorageFile; quota: StorageQuota }>(
          '/api/storage/upload',
          formData,
          { 'X-Sync-Client': 'windows' },
          onProgress,
        )
      : await apiUpload<{ file: StorageFile; quota: StorageQuota }>(
          '/api/storage/upload',
          formData,
          onProgress,
        )

  onProgress?.(100)
  return res
}


export async function compressImageViaApi(
  file: File,
  opts: Partial<StorageCompressionConfig> = {},
): Promise<ImageCompressApiResult> {
  const cfg = normalizeCompressionConfig(opts)
  const formData = new FormData()
  formData.append('file', file, file.name)
  formData.append('quality', String(cfg.quality))
  formData.append('maxDimension', String(cfg.maxDimension))
  formData.append('format', cfg.format)
  formData.append('mode', 'json')

  const raw = await apiUpload<Omit<ImageCompressApiResult, 'savedBytes'> & { savedBytes?: number }>(
    '/api/images/compress',
    formData,
  )
  const savedBytes =
    typeof raw.savedBytes === 'number'
      ? raw.savedBytes
      : Math.max(0, raw.originalBytes - raw.compressedBytes)

  return {
    ...raw,
    savedBytes,
  }
}
