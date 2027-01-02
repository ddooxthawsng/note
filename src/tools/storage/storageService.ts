import {
  ApiError,
  apiRequest,
  apiUpload,
  getApiBaseUrl,
  getAuthToken,
  getFileDownloadUrl,
} from '@/shared/lib/apiClient'
import {
  getCachedFileBlob,
  putCachedFileBlob,
} from '@/shared/lib/localCache'
import { formatBytes } from '@/shared/utils/format'
import { fetchAuthenticatedBlob, saveBlob } from '@/shared/utils/download'
import { buildZipBlob, type ZipEntryInput } from '@/shared/utils/zipArchive'
import { rustCompressImage } from '@/shared/wasm/rustCore'
import { chunkUniqueIds } from './selectionUtils'
import type {
  BatchStorageAction,
  ImageCompressApiResult,
  StorageCompressionConfig,
  StorageFile,
  StorageFolder,
  StorageMachineSummary,
  StorageQuota,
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

function normalizeCompressionConfig(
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

export type StoragePreviewKind =
  | 'image'
  | 'pdf'
  | 'video'
  | 'audio'
  | 'text'
  | 'csv'
  | 'xlsx'
  | 'docx'
  | 'zip'

export function isPreviewableStorageFile(file: StorageFile): StoragePreviewKind | null {
  const mime = (file.mimeType || '').toLowerCase()
  const name = file.fileName.toLowerCase()
  if (mime === 'application/zip' || mime === 'application/x-zip-compressed' || name.endsWith('.zip')) {
    return 'zip'
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/.test(name)) {
    return 'image'
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return 'pdf'
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/.test(name)) {
    return 'video'
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/.test(name)) {
    return 'audio'
  }
  if (
    mime.includes('spreadsheetml') ||
    name.endsWith('.xlsx')
  ) {
    return 'xlsx'
  }
  if (
    mime.includes('wordprocessingml') ||
    name.endsWith('.docx')
  ) {
    return 'docx'
  }
  if (mime === 'text/csv' || mime === 'text/tab-separated-values' || /\.(csv|tsv)$/.test(name)) {
    return 'csv'
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    mime === 'application/typescript' ||
    /\.(md|txt|json|ya?ml|xml|log|ini|conf|env|toml|rs|ts|tsx|js|jsx|py|go|java|kt|css|html|sql|sh|ps1|bat)$/.test(
      name,
    )
  ) {
    return 'text'
  }
  return null
}

/**
 * Compute SHA-256 hex digest using native WebCrypto (no external deps).
 */
export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Trình duyệt không hỗ trợ WebCrypto SHA-256.')
  }
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const view = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0')
  }
  return hex
}

export interface StorageOverviewResponse {
  files: StorageFile[]
  trashFiles: StorageFile[]
  folders: StorageFolder[]
  machines: StorageMachineSummary[]
  config: StorageCompressionConfig
  quota: StorageQuota
}

export async function getStorageOverview(): Promise<StorageOverviewResponse> {
  const res = await apiRequest<{
    files?: StorageFile[]
    trashFiles?: StorageFile[]
    folders?: StorageFolder[]
    machines?: StorageMachineSummary[]
    config?: Partial<StorageCompressionConfig> | null
    quota: StorageQuota
  }>('/api/storage/overview')
  return {
    files: Array.isArray(res.files) ? res.files : [],
    trashFiles: Array.isArray(res.trashFiles) ? res.trashFiles : [],
    folders: Array.isArray(res.folders) ? res.folders : [],
    machines: Array.isArray(res.machines) ? res.machines : [],
    config: normalizeCompressionConfig(res.config),
    quota: res.quota,
  }
}

export async function mergeStorageMachine(
  machineId: string,
  targetFolderId: string | null = null,
): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/storage/machines/merge', {
    method: 'POST',
    body: JSON.stringify({
      machineId,
      ...(targetFolderId ? { targetFolderId } : {}),
    }),
  })
}

export async function createStorageFolder(
  name: string,
  parentId: string | null = null,
  options?: {
    scope?: 'manual' | 'sync'
    machineId?: string
    machineName?: string
  },
): Promise<StorageFolder> {
  const res = await apiRequest<{ folder?: StorageFolder } | StorageFolder>(
    '/api/storage/folders',
    {
      method: 'POST',
      body: JSON.stringify({
        name: name.trim(),
        parentId,
        ...(options?.scope ? { scope: options.scope } : {}),
        ...(options?.machineId ? { machineId: options.machineId } : {}),
        ...(options?.machineName ? { machineName: options.machineName } : {}),
      }),
    },
  )
  return 'folder' in res && res.folder ? res.folder : (res as StorageFolder)
}

export async function renameStorageFolder(id: string, name: string): Promise<StorageFolder> {
  const res = await apiRequest<{ folder?: StorageFolder } | StorageFolder>(
    `/api/storage/folders/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ name: name.trim() }),
    },
  )
  return 'folder' in res && res.folder ? res.folder : (res as StorageFolder)
}

export interface DeleteStorageFolderResponse {
  ok: boolean
  id?: string
  deletedFolderIds?: string[]
  deletedFolderCount?: number
  affectedFiles?: number
  quota?: StorageQuota
}

export async function deleteStorageFolder(
  id: string,
  permanent = false,
): Promise<DeleteStorageFolderResponse> {
  const qs = permanent ? '?permanent=1' : ''
  return apiRequest<DeleteStorageFolderResponse>(
    `/api/storage/folders/${encodeURIComponent(id)}${qs}`,
    { method: 'DELETE' },
  )
}

export async function batchDeleteStorageFolders(
  ids: string[],
  permanent = false,
): Promise<DeleteStorageFolderResponse> {
  const chunks = chunkUniqueIds(ids)
  if (chunks.length <= 1) {
    return apiRequest<DeleteStorageFolderResponse>(
      '/api/storage/folders/batch-delete',
      {
        method: 'POST',
        body: JSON.stringify({ ids: chunks[0] ?? ids, permanent }),
      },
    )
  }

  const deletedIdSet = new Set<string>()
  let deletedFolderCount = 0
  let affectedFiles = 0
  let latestQuota: StorageQuota | undefined

  for (const chunk of chunks) {
    const res = await apiRequest<DeleteStorageFolderResponse>(
      '/api/storage/folders/batch-delete',
      {
        method: 'POST',
        body: JSON.stringify({ ids: chunk, permanent }),
      },
    )
    for (const id of res.deletedFolderIds ?? []) {
      deletedIdSet.add(id)
    }
    deletedFolderCount += res.deletedFolderCount ?? res.deletedFolderIds?.length ?? 0
    affectedFiles += res.affectedFiles ?? 0
    if (res.quota) latestQuota = res.quota
  }

  return {
    ok: true,
    deletedFolderIds: Array.from(deletedIdSet),
    deletedFolderCount,
    affectedFiles,
    quota: latestQuota,
  }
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

export async function moveStorageFile(
  id: string,
  folderId: string | null,
): Promise<{ ok?: boolean; file?: StorageFile; quota?: StorageQuota }> {
  return apiRequest<{ ok?: boolean; file?: StorageFile; quota?: StorageQuota }>(
    `/api/storage/files/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ folderId }),
    },
  )
}

export async function renameStorageFile(
  id: string,
  fileName: string,
): Promise<{ ok?: boolean; file?: StorageFile; quota?: StorageQuota }> {
  return apiRequest<{ ok?: boolean; file?: StorageFile; quota?: StorageQuota }>(
    `/api/storage/files/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ fileName: fileName.trim() }),
    },
  )
}

export async function updateStorageFileTags(
  id: string,
  tags: string[],
): Promise<{ ok?: boolean; file?: StorageFile; quota?: StorageQuota }> {
  return apiRequest<{ ok?: boolean; file?: StorageFile; quota?: StorageQuota }>(
    `/api/storage/files/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ tags }),
    },
  )
}

export async function batchRenameStorageFiles(
  renames: Array<{ id: string; fileName: string }>,
): Promise<{
  ok: boolean
  affected: number
  updated: Array<{ id: string; fileName: string }>
  quota: StorageQuota
}> {
  if (renames.length === 0) {
    throw new Error('Không có tệp nào cần đổi tên.')
  }
  const updated: Array<{ id: string; fileName: string }> = []
  let totalAffected = 0
  let latestQuota: StorageQuota | undefined
  for (let i = 0; i < renames.length; i += 200) {
    const chunk = renames.slice(i, i + 200)
    const res = await apiRequest<{
      ok: boolean
      affected: number
      updated?: Array<{ id: string; fileName: string }>
      quota: StorageQuota
    }>('/api/storage/files/batch', {
      method: 'POST',
      body: JSON.stringify({
        action: 'batch_rename',
        renames: chunk,
      }),
    })
    totalAffected += res.affected
    if (Array.isArray(res.updated)) updated.push(...res.updated)
    latestQuota = res.quota
  }
  return {
    ok: true,
    affected: totalAffected,
    updated,
    quota: latestQuota!,
  }
}

export async function batchTagStorageFiles(
  ids: string[],
  action: 'set_tags' | 'add_tag' | 'remove_tag',
  tagsOrTag: string[] | string,
): Promise<{ ok: boolean; affected: number; quota: StorageQuota }> {
  const chunks = chunkUniqueIds(ids)
  let totalAffected = 0
  let latestQuota: StorageQuota | undefined
  for (const chunk of chunks) {
    const payload =
      action === 'set_tags'
        ? { ids: chunk, action, tags: Array.isArray(tagsOrTag) ? tagsOrTag : [tagsOrTag] }
        : { ids: chunk, action, tag: Array.isArray(tagsOrTag) ? tagsOrTag[0] : tagsOrTag }
    const res = await apiRequest<{ ok: boolean; affected: number; quota: StorageQuota }>(
      '/api/storage/files/batch',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
    totalAffected += res.affected
    latestQuota = res.quota
  }
  return {
    ok: true,
    affected: totalAffected,
    quota: latestQuota!,
  }
}

export async function toggleStarStorageFile(
  id: string,
  isStarred: boolean,
): Promise<{ file?: StorageFile; quota?: StorageQuota }> {
  return apiRequest<{ file?: StorageFile; quota?: StorageQuota }>(
    `/api/storage/files/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isStarred }),
    },
  )
}

export async function restoreStorageFile(
  id: string,
): Promise<{ file?: StorageFile; quota?: StorageQuota }> {
  return apiRequest<{ file?: StorageFile; quota?: StorageQuota }>(
    `/api/storage/files/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isDeleted: false }),
    },
  )
}

export async function deleteStorageFile(
  id: string,
  permanent = false,
): Promise<{ ok: boolean; permanent?: boolean; quota: StorageQuota }> {
  const qs = permanent ? '?permanent=1' : ''
  return apiRequest<{ ok: boolean; permanent?: boolean; quota: StorageQuota }>(
    `/api/storage/files/${encodeURIComponent(id)}${qs}`,
    { method: 'DELETE' },
  )
}

export async function emptyStorageTrash(): Promise<{
  ok: boolean
  deletedCount: number
  quota: StorageQuota
}> {
  return apiRequest<{ ok: boolean; deletedCount: number; quota: StorageQuota }>(
    '/api/storage/trash/empty',
    { method: 'POST' },
  )
}

export async function batchStorageFiles(
  ids: string[],
  action: BatchStorageAction,
  folderId?: string | null,
): Promise<{ ok: boolean; affected: number; quota: StorageQuota }> {
  const chunks = chunkUniqueIds(ids)
  if (chunks.length <= 1) {
    return apiRequest<{ ok: boolean; affected: number; quota: StorageQuota }>(
      '/api/storage/files/batch',
      {
        method: 'POST',
        body: JSON.stringify({
          ids: chunks[0] ?? ids,
          action,
          ...(action === 'move' ? { folderId: folderId ?? null } : {}),
        }),
      },
    )
  }

  let totalAffected = 0
  let latestQuota: StorageQuota | undefined

  for (const chunk of chunks) {
    const res = await apiRequest<{ ok: boolean; affected: number; quota: StorageQuota }>(
      '/api/storage/files/batch',
      {
        method: 'POST',
        body: JSON.stringify({
          ids: chunk,
          action,
          ...(action === 'move' ? { folderId: folderId ?? null } : {}),
        }),
      },
    )
    totalAffected += res.affected
    latestQuota = res.quota
  }

  return {
    ok: true,
    affected: totalAffected,
    quota: latestQuota!,
  }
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

export async function saveStorageConfig(
  config: StorageCompressionConfig,
): Promise<StorageCompressionConfig> {
  const normalized = normalizeCompressionConfig(config)
  const res = await apiRequest<{ data?: Partial<StorageCompressionConfig> | null }>(
    '/api/config/storage',
    {
      method: 'PUT',
      body: JSON.stringify({ data: normalized }),
    },
  )
  return normalizeCompressionConfig(res?.data ?? normalized)
}

export async function fetchStorageBlob(file: StorageFile): Promise<Blob> {
  const cacheKey = `${file.fileKey || file.id}:${file.updatedAt || file.sizeBytes}`
  const cached = await getCachedFileBlob(cacheKey)
  if (cached) {
    return cached
  }

  const downloadUrl = file.fileKey ? getFileDownloadUrl(file.fileKey, { includeTokenQuery: false }) : file.url
  if (!downloadUrl) {
    throw new Error(`Thiếu fileKey cho "${file.fileName}".`)
  }
  const blob = await fetchAuthenticatedBlob(downloadUrl, `Không thể tải "${file.fileName}"`)
  if (blob.size <= 25 * 1024 * 1024) {
    void putCachedFileBlob(cacheKey, blob)
  }
  return blob
}

export async function downloadStorageFile(file: StorageFile): Promise<void> {
  const blob = await fetchStorageBlob(file)
  saveBlob(blob, file.fileName)
}

export interface BatchZipProgress {
  completed: number
  total: number
  currentFileName: string
}

export interface BatchZipResult {
  zipFileName: string
  downloaded: number
  failed: Array<{ fileName: string; error: string }>
}

const MAX_ZIP_TOTAL_BYTES = 250 * 1024 * 1024 // 250 MB safe in-memory ZIP cap

export async function downloadStorageFilesAsZip(
  files: StorageFile[],
  options?: {
    zipFileName?: string
    relativePathForFile?: (file: StorageFile) => string
    onProgress?: (progress: BatchZipProgress) => void
    concurrency?: number
  },
): Promise<BatchZipResult> {
  if (files.length === 0) {
    throw new Error('Không có tệp nào để tải xuống.')
  }

  if (files.length === 1) {
    await downloadStorageFile(files[0])
    return {
      zipFileName: files[0].fileName,
      downloaded: 1,
      failed: [],
    }
  }

  const estimatedTotal = files.reduce((sum, f) => sum + (f.sizeBytes > 0 ? f.sizeBytes : 0), 0)
  if (estimatedTotal > MAX_ZIP_TOTAL_BYTES) {
    throw new Error(
      `Tổng dung lượng (${formatBytes(estimatedTotal)}) vượt giới hạn đóng gói ZIP ${formatBytes(MAX_ZIP_TOTAL_BYTES)}. Vui lòng chọn ít tệp hơn hoặc tải từng tệp lớn.`,
    )
  }

  const concurrency = Math.max(1, Math.min(4, options?.concurrency ?? 3))
  const entries: ZipEntryInput[] = []
  const failed: Array<{ fileName: string; error: string }> = []
  let completed = 0
  let cursor = 0

  async function worker() {
    while (cursor < files.length) {
      const idx = cursor
      cursor += 1
      const file = files[idx]
      try {
        const blob = await fetchStorageBlob(file)
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const relPath = options?.relativePathForFile
          ? options.relativePathForFile(file)
          : file.fileName
        entries.push({
          path: relPath || file.fileName,
          bytes,
          modifiedAt: file.updatedAt || file.createdAt,
        })
      } catch (err) {
        failed.push({
          fileName: file.fileName,
          error: (err as Error).message || 'Không thể tải tệp',
        })
      } finally {
        completed += 1
        options?.onProgress?.({
          completed,
          total: files.length,
          currentFileName: file.fileName,
        })
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, files.length) }, () => worker()),
  )

  if (entries.length === 0) {
    throw new Error(failed[0]?.error || 'Không thể tải bất kỳ tệp nào để đóng gói ZIP.')
  }

  const stamp = new Date().toISOString().slice(0, 10)
  const rawName = (options?.zipFileName || `kho-luu-tru-${stamp}.zip`).trim()
  const zipFileName = rawName.toLowerCase().endsWith('.zip') ? rawName : `${rawName}.zip`
  const zipBlob = buildZipBlob(entries)
  saveBlob(zipBlob, zipFileName)

  return {
    zipFileName,
    downloaded: entries.length,
    failed,
  }
}
