import {
  normalizeCompressionConfig
} from './storageUpload.ts'
import {
  apiRequest, getFileDownloadUrl
} from '@/shared/lib/apiClient'
import {
  getCachedFileBlob,
  putCachedFileBlob,
} from '@/shared/lib/localCache'
import { formatBytes } from '@/shared/utils/format'
import { fetchAuthenticatedBlob, saveBlob } from '@/shared/utils/download'
import { buildZipBlob, type ZipEntryInput } from '@/shared/utils/zipArchive'
import { chunkUniqueIds } from './selectionUtils'
import type {
  BatchStorageAction, StorageCompressionConfig,
  StorageFile,
  StorageFolder,
  StorageMachineSummary,
  StorageQuota
} from './types'
export {
  DEFAULT_TELEGRAM_CHUNK_BYTES,
  DEFAULT_STORAGE_CONFIG,
  uploadStorageFile,
  compressImageViaApi,
} from './storageUpload.ts'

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
