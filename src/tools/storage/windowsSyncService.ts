import { escapePsSingleQuoted } from '@/shared/utils/format'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  createStorageFolder,
  fetchStorageBlob,
  saveStorageBlob,
  uploadStorageFile,
} from './storageService'
import {
  compileSyncIgnoreMatcher,
  DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  formatIgnorePatterns,
  parseIgnorePatterns,
} from './syncIgnore'
import type {
  StorageFile,
  StorageFolder,
  WinSyncDirection,
  WinSyncHistoryEntry,
  WinSyncScopeMode,
  WinSyncSummary,
  WinSyncTargetConfig,
} from './types'

export {
  compileSyncIgnoreMatcher,
  DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  formatIgnorePatterns,
  parseIgnorePatterns,
}

const IDB_NAME = 'tool-win-sync-db'
const IDB_STORE = 'directory_handles'
const HISTORY_LIMIT = 20
const DEFAULT_MAX_FILE_BYTES = 26_214_400 // 25 MB
const MACHINE_IDENTITY_KEY = 'tool_win_machine_identity_v1'
const IGNORED_WIN_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store'])
const IGNORED_WIN_DIRS = new Set(['$recycle.bin', 'system volume information', 'node_modules', '.git', 'dist', 'target'])

export interface MachineIdentity {
  machineId: string
  machineName: string
}

export function getOrCreateMachineIdentity(): MachineIdentity {
  const fallbackName =
    typeof navigator !== 'undefined'
      ? `Win-${(navigator.platform || 'PC').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}`
      : 'Windows-PC'
  try {
    const raw = localStorage.getItem(MACHINE_IDENTITY_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MachineIdentity>
      if (parsed.machineId && parsed.machineName) {
        return { machineId: parsed.machineId, machineName: parsed.machineName }
      }
    }
    const created: MachineIdentity = {
      machineId: `win_${crypto.randomUUID().slice(0, 12)}`,
      machineName: fallbackName,
    }
    localStorage.setItem(MACHINE_IDENTITY_KEY, JSON.stringify(created))
    return created
  } catch {
    return { machineId: 'win_default', machineName: fallbackName }
  }
}

export function setMachineName(nextName: string): MachineIdentity {
  const cur = getOrCreateMachineIdentity()
  const updated: MachineIdentity = {
    machineId: cur.machineId,
    machineName: nextName.trim().slice(0, 48) || cur.machineName,
  }
  try {
    localStorage.setItem(MACHINE_IDENTITY_KEY, JSON.stringify(updated))
  } catch {
    // Ignore storage quota issues
  }
  return updated
}

export interface LocalTextFileEntry {
  relPath: string
  name: string
  sizeBytes: number
  handle: WinFileHandle
}

const CODE_READABLE_EXTS = /\.(ts|tsx|js|jsx|mjs|cjs|rs|py|go|java|kt|css|scss|html|json|md|txt|ya?ml|toml|sql|sh|ps1|bat|env|xml|csv)$/i

export async function listLocalCodeFiles(
  rootHandle: WinDirectoryHandle,
  maxFiles = 400,
): Promise<LocalTextFileEntry[]> {
  const permitted = await ensureDirPermission(rootHandle, 'read')
  if (!permitted) {
    throw new Error('Cần cấp quyền đọc thư mục Windows để duyệt mã nguồn.')
  }
  const results: LocalTextFileEntry[] = []
  async function walk(dir: WinDirectoryHandle, prefix: string[]) {
    for await (const [name, entry] of dir.entries()) {
      if (results.length >= maxFiles) return
      const lower = name.toLowerCase()
      if (entry.kind === 'directory') {
        if (IGNORED_WIN_DIRS.has(lower) || name.startsWith('.')) continue
        await walk(entry, [...prefix, name])
      } else {
        if (IGNORED_WIN_FILES.has(lower) || !CODE_READABLE_EXTS.test(name)) continue
        try {
          const f = await entry.getFile()
          results.push({
            relPath: [...prefix, name].join('/'),
            name,
            sizeBytes: f.size,
            handle: entry,
          })
        } catch {
          // Skip unreadable handles
        }
      }
    }
  }
  await walk(rootHandle, [])
  results.sort((a, b) => a.relPath.localeCompare(b.relPath))
  return results
}

export async function writeLocalTextFile(
  fileHandle: WinFileHandle,
  rootHandle: WinDirectoryHandle,
  content: string,
): Promise<void> {
  const permitted = await ensureDirPermission(rootHandle, 'readwrite')
  if (!permitted) {
    throw new Error('Cần cấp quyền Ghi (readwrite) thư mục Windows để lưu thay đổi từ AI.')
  }
  const writable = await fileHandle.createWritable()
  try {
    await writable.write(content)
  } finally {
    await writable.close()
  }
}

export interface WinWritableFileStream {
  write: (data: BufferSource | Blob | string) => Promise<void>
  close: () => Promise<void>
}

export interface WinFileHandle {
  readonly kind: 'file'
  readonly name: string
  getFile: () => Promise<File>
  createWritable: () => Promise<WinWritableFileStream>
}

export interface WinDirectoryHandle {
  readonly kind: 'directory'
  readonly name: string
  entries: () => AsyncIterable<[string, WinFileHandle | WinDirectoryHandle]>
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<WinDirectoryHandle>
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<WinFileHandle>
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>
}

interface WindowWithPicker extends Window {
  showDirectoryPicker?: (options?: {
    id?: string
    mode?: 'read' | 'readwrite'
    startIn?: 'desktop' | 'documents' | 'downloads'
  }) => Promise<WinDirectoryHandle>
}

export interface WinSyncProgress {
  phase: 'pull' | 'push' | 'scan'
  current: number
  total: number
  itemName: string
}

export interface SyncWithWindowsOptions {
  handle: WinDirectoryHandle
  direction: WinSyncDirection
  folders: StorageFolder[]
  files: StorageFile[]
  canWindowsSync: boolean
  canUpload: boolean
  syncMode?: WinSyncScopeMode
  cloudFolderId?: string | null
  machineId?: string
  machineName?: string
  telegramThresholdBytes?: number
  maxFileBytes?: number
  ignorePatterns?: string[]
  onProgress?: (progress: WinSyncProgress) => void
}

export function normalizeSyncProfileId(userId: string | null | undefined): string {
  const trimmed = (userId ?? '').trim()
  if (!trimmed || trimmed === 'anonymous' || trimmed === 'default') {
    throw new Error('Cần đăng nhập tài khoản hợp lệ để sử dụng Đồng bộ Windows theo từng profile.')
  }
  return trimmed
}

function getStorageKey(userId: string): string {
  return `win-sync-dir:${normalizeSyncProfileId(userId)}`
}

function getHistoryStorageKey(userId: string): string {
  return `win-sync-history:${normalizeSyncProfileId(userId)}`
}

function getIgnoreStorageKey(userId: string): string {
  return `win-sync-ignore:${normalizeSyncProfileId(userId)}`
}

function getTargetStorageKey(userId: string): string {
  return `win-sync-target:${normalizeSyncProfileId(userId)}`
}

export function getWindowsSyncTargetConfig(userId: string): WinSyncTargetConfig {
  try {
    const raw = localStorage.getItem(getTargetStorageKey(userId))
    if (!raw) return { mode: 'machine', cloudFolderId: null }
    const parsed = JSON.parse(raw) as Partial<WinSyncTargetConfig>
    const mode: WinSyncScopeMode = parsed.mode === 'unified' ? 'unified' : 'machine'
    const cloudFolderId =
      typeof parsed.cloudFolderId === 'string' && parsed.cloudFolderId.trim().length > 0
        ? parsed.cloudFolderId.trim()
        : null
    return { mode, cloudFolderId }
  } catch {
    return { mode: 'machine', cloudFolderId: null }
  }
}

export function saveWindowsSyncTargetConfig(
  userId: string,
  config: WinSyncTargetConfig,
): WinSyncTargetConfig {
  const clean: WinSyncTargetConfig = {
    mode: config.mode === 'unified' ? 'unified' : 'machine',
    cloudFolderId:
      typeof config.cloudFolderId === 'string' && config.cloudFolderId.trim().length > 0
        ? config.cloudFolderId.trim()
        : null,
  }
  try {
    localStorage.setItem(getTargetStorageKey(userId), JSON.stringify(clean))
  } catch {
    // Ignore storage quota errors
  }
  return clean
}

export function getWindowsSyncIgnorePatterns(userId: string): string[] {
  const remote = useUserPrefsStore.getState().prefs.storage?.winSyncIgnorePatterns
  if (Array.isArray(remote) && remote.length > 0) {
    return parseIgnorePatterns(remote.join('\n'))
  }
  try {
    const key = getIgnoreStorageKey(userId)
    const raw = localStorage.getItem(key)
    if (raw === null) return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
    const cleanLines = parsed.filter((item): item is string => typeof item === 'string')
    return parseIgnorePatterns(cleanLines.join('\n'))
  } catch {
    return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
  }
}

export function saveWindowsSyncIgnorePatterns(userId: string, patterns: string[]): string[] {
  const normalized = parseIgnorePatterns(patterns.join('\n'))
  try {
    const key = getIgnoreStorageKey(userId)
    localStorage.setItem(key, JSON.stringify(normalized))
  } catch {
    // Ignore storage quota / private mode errors
  }
  useUserPrefsStore.getState().patchPrefs('storage', { winSyncIgnorePatterns: normalized })
  return normalized
}

export function resetWindowsSyncIgnorePatterns(userId: string): string[] {
  try {
    const key = getIgnoreStorageKey(userId)
    localStorage.removeItem(key)
  } catch {
    // Ignore missing/invalid userId or storage errors
  }
  useUserPrefsStore.getState().patchPrefs('storage', { winSyncIgnorePatterns: null as unknown as undefined })
  return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
}

export function buildProfileFolderSlug(email?: string | null, uid?: string): string {
  const raw = (email && email.trim()) || (uid && uid.trim()) || 'profile'
  const replaced = raw
    .toLowerCase()
    .replace(/[@.\\/:*?"<>|\s]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
  const candidate = replaced.slice(0, 64) || 'profile'
  return safeSegmentOrFallback(candidate, 'profile')
}

export function getWindowsSyncHistory(userId: string): WinSyncHistoryEntry[] {
  try {
    const key = getHistoryStorageKey(userId)
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.slice(0, HISTORY_LIMIT) as WinSyncHistoryEntry[]
  } catch {
    return []
  }
}

export function appendWindowsSyncHistory(
  userId: string,
  entry: WinSyncHistoryEntry,
): WinSyncHistoryEntry[] {
  const key = getHistoryStorageKey(userId)
  const existing = getWindowsSyncHistory(userId)
  const next = [entry, ...existing.filter((item) => item.id !== entry.id)].slice(0, HISTORY_LIMIT)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    // Ignore storage quota / private mode errors
  }
  return next
}

export function clearWindowsSyncHistory(userId: string): void {
  try {
    const key = getHistoryStorageKey(userId)
    localStorage.removeItem(key)
  } catch {
    // Ignore errors
  }
}

export function isWindowsSyncSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

/** Sanitize a single Windows file/folder segment and reject path traversal. */
export function sanitizeWindowsSegment(rawName: string): string {
  const trimmed = rawName.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    throw new Error(`Tên thư mục hoặc tệp không hợp lệ: "${rawName}"`)
  }
  const cleaned = trimmed
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error(`Tên thư mục hoặc tệp không hợp lệ: "${rawName}"`)
  }
  return cleaned.slice(0, 200)
}

function safeSegmentOrFallback(rawName: string, fallback: string): string {
  try {
    return sanitizeWindowsSegment(rawName)
  } catch {
    return fallback
  }
}

function openSyncDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB.'))
      return
    }
    const request = indexedDB.open(IDB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Không thể mở IndexedDB.'))
  })
}

async function idbGetHandle(key: string): Promise<WinDirectoryHandle | null> {
  const db = await openSyncDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly')
      const req = tx.objectStore(IDB_STORE).get(key)
      req.onsuccess = () => resolve((req.result as WinDirectoryHandle | undefined) ?? null)
      req.onerror = () => reject(req.error ?? new Error('Không thể đọc handle đồng bộ.'))
    })
  } finally {
    db.close()
  }
}

async function idbSetHandle(key: string, handle: WinDirectoryHandle): Promise<void> {
  const db = await openSyncDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const req = tx.objectStore(IDB_STORE).put(handle, key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error ?? new Error('Không thể lưu handle đồng bộ.'))
    })
  } finally {
    db.close()
  }
}

async function idbDeleteHandle(key: string): Promise<void> {
  const db = await openSyncDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite')
      const req = tx.objectStore(IDB_STORE).delete(key)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error ?? new Error('Không thể xóa handle đồng bộ.'))
    })
  } finally {
    db.close()
  }
}

export async function ensureDirPermission(
  handle: WinDirectoryHandle,
  mode: 'read' | 'readwrite' = 'readwrite',
): Promise<boolean> {
  try {
    if (handle.queryPermission) {
      const current = await handle.queryPermission({ mode })
      if (current === 'granted') return true
    }
    if (handle.requestPermission) {
      const requested = await handle.requestPermission({ mode })
      return requested === 'granted'
    }
    return true
  } catch {
    return false
  }
}

export async function pickOrCreateWindowsSyncFolder(
  newSubfolderName: string | undefined,
  userId: string,
): Promise<{ handle: WinDirectoryHandle; name: string }> {
  const normalizedUserId = normalizeSyncProfileId(userId)

  if (!isWindowsSyncSupported()) {
    throw new Error(
      'Trình duyệt hiện tại không hỗ trợ File System Access API. Hãy dùng Chrome/Edge trên Windows hoặc tải script .ps1.',
    )
  }

  const picker = (window as WindowWithPicker).showDirectoryPicker
  if (!picker) {
    throw new Error('Không tìm thấy showDirectoryPicker trên trình duyệt.')
  }

  const pickerIdSlug = buildProfileFolderSlug(undefined, normalizedUserId).slice(0, 24)
  const picked = await picker({
    id: `sync-${pickerIdSlug}`,
    mode: 'readwrite',
    startIn: 'documents',
  })

  let targetHandle = picked
  const trimmedSub = newSubfolderName?.trim()
  if (trimmedSub) {
    const cleanName = sanitizeWindowsSegment(trimmedSub)
    targetHandle = await picked.getDirectoryHandle(cleanName, { create: true })
  }

  const granted = await ensureDirPermission(targetHandle, 'readwrite')
  if (!granted) {
    throw new Error('Chưa được cấp quyền đọc/ghi cho thư mục Windows đã chọn.')
  }

  await idbSetHandle(getStorageKey(normalizedUserId), targetHandle)
  return { handle: targetHandle, name: targetHandle.name }
}

export async function saveWindowsSyncFolder(
  userId: string,
  handle: WinDirectoryHandle,
): Promise<void> {
  await idbSetHandle(getStorageKey(userId), handle)
}

export async function getSavedWindowsSyncFolder(
  userId: string,
): Promise<{ handle: WinDirectoryHandle; name: string } | null> {
  try {
    const handle = await idbGetHandle(getStorageKey(userId))
    if (!handle) return null
    return { handle, name: handle.name }
  } catch {
    return null
  }
}

export async function clearSavedWindowsSyncFolder(userId: string): Promise<void> {
  try {
    await idbDeleteHandle(getStorageKey(userId))
  } catch {
    // Ignore missing/invalid userId or IDB delete failures
  }
}

function buildCloudFolderSegmentsMap(
  folders: StorageFolder[],
  rootFolderId: string | null = null,
): { segmentsMap: Map<string, string[]>; scopedFolders: StorageFolder[]; scopedFolderIds: Set<string> } {
  const byId = new Map<string, StorageFolder>()
  for (const folder of folders) {
    byId.set(folder.id, folder)
  }

  const segmentsMap = new Map<string, string[]>()
  const scopedFolderIds = new Set<string>()

  const resolveFromRoot = (folderId: string, stack: Set<string>): string[] | null => {
    if (rootFolderId && folderId === rootFolderId) {
      return []
    }
    if (segmentsMap.has(folderId)) {
      return segmentsMap.get(folderId) ?? null
    }

    const folder = byId.get(folderId)
    if (!folder || stack.has(folderId)) return null

    stack.add(folderId)
    let parentSegs: string[] | null = []
    if (folder.parentId) {
      if (rootFolderId && folder.parentId === rootFolderId) {
        parentSegs = []
      } else {
        parentSegs = resolveFromRoot(folder.parentId, stack)
      }
    } else if (rootFolderId) {
      // Reached global root without hitting rootFolderId -> outside selected subtree
      parentSegs = null
    }
    stack.delete(folderId)

    if (parentSegs === null) return null

    const seg = safeSegmentOrFallback(folder.name, `folder_${folder.id.slice(0, 6)}`)
    const full = [...parentSegs, seg]
    segmentsMap.set(folderId, full)
    scopedFolderIds.add(folderId)
    return full
  }

  const scopedFolders: StorageFolder[] = []
  for (const folder of folders) {
    if (rootFolderId && folder.id === rootFolderId) continue
    const segs = resolveFromRoot(folder.id, new Set())
    if (segs !== null) {
      scopedFolders.push(folder)
    }
  }

  return { segmentsMap, scopedFolders, scopedFolderIds }
}

async function ensureLocalDirPath(
  root: WinDirectoryHandle,
  segments: string[],
  dirCache: Map<string, WinDirectoryHandle>,
): Promise<{ handle: WinDirectoryHandle; createdCount: number }> {
  let current = root
  let createdCount = 0
  const built: string[] = []

  for (const seg of segments) {
    built.push(seg)
    const key = built.map((s) => s.toLowerCase()).join('/')
    const cached = dirCache.get(key)
    if (cached) {
      current = cached
      continue
    }

    try {
      current = await current.getDirectoryHandle(seg, { create: false })
    } catch {
      current = await current.getDirectoryHandle(seg, { create: true })
      createdCount += 1
    }
    dirCache.set(key, current)
  }

  return { handle: current, createdCount }
}

interface LocalWalkResult {
  dirs: string[][]
  files: Array<{
    dirSegments: string[]
    fileName: string
    handle: WinFileHandle
  }>
}

async function walkLocalDirectory(
  dirHandle: WinDirectoryHandle,
  prefix: string[] = [],
  acc: LocalWalkResult = { dirs: [], files: [] },
  isIgnored: (relPath: string, isDir: boolean) => boolean = () => false,
): Promise<LocalWalkResult> {
  for await (const [entryName, entryHandle] of dirHandle.entries()) {
    const entryRelPath = [...prefix, entryName].join('/')
    const isDir = entryHandle.kind === 'directory'
    if (isIgnored(entryRelPath, isDir)) {
      continue
    }
    if (isDir) {
      const nextPrefix = [...prefix, entryName]
      acc.dirs.push(nextPrefix)
      await walkLocalDirectory(entryHandle, nextPrefix, acc, isIgnored)
    } else {
      acc.files.push({
        dirSegments: prefix,
        fileName: entryName,
        handle: entryHandle,
      })
    }
  }
  return acc
}

function normalizeRelKey(dirSegments: string[], fileName?: string): string {
  const parts = [...dirSegments]
  if (fileName) parts.push(fileName)
  return parts.map((p) => p.toLowerCase()).join('/')
}

export async function syncWithWindowsDirectory(
  options: SyncWithWindowsOptions,
): Promise<WinSyncSummary> {
  const {
    handle,
    direction,
    folders,
    files,
    canWindowsSync,
    canUpload,
    syncMode = 'machine',
    cloudFolderId = null,
    machineId: rawMachineId,
    machineName: rawMachineName,
    telegramThresholdBytes,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES,
    ignorePatterns,
    onProgress,
  } = options
  const isIgnored = compileSyncIgnoreMatcher(
    ignorePatterns ?? DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  )
  const machineIdentity = getOrCreateMachineIdentity()
  const isUnified = syncMode === 'unified'
  const machineId = isUnified ? undefined : (rawMachineId || machineIdentity.machineId)
  const machineName = isUnified ? undefined : (rawMachineName || machineIdentity.machineName)
  const effectiveCloudFolderId =
    cloudFolderId && folders.some((f) => f.id === cloudFolderId) ? cloudFolderId : null

  if (!canWindowsSync) {
    throw new Error(
      'Tài khoản chưa được cấp quyền Đồng bộ Windows. Vui lòng liên hệ Admin để bật quyền trong Cài đặt -> Phân quyền.',
    )
  }

  if (direction === 'push' && !canUpload) {
    throw new Error(
      'Tài khoản chưa được cấp quyền Upload lên Cloud — không thể đẩy tệp từ Windows.',
    )
  }

  const requiredMode: 'read' | 'readwrite' = direction === 'push' ? 'read' : 'readwrite'
  const permitted = await ensureDirPermission(handle, requiredMode)
  if (!permitted) {
    throw new Error('Không có quyền truy cập thư mục Windows. Vui lòng cấp quyền lại.')
  }

  const {
    segmentsMap: folderSegmentsMap,
    scopedFolders,
    scopedFolderIds,
  } = buildCloudFolderSegmentsMap(folders, effectiveCloudFolderId)

  const activeFiles = files.filter((f) => {
    if (f.isDeleted) return false
    if (!effectiveCloudFolderId) return true
    return f.folderId === effectiveCloudFolderId || Boolean(f.folderId && scopedFolderIds.has(f.folderId))
  })

  const summary: WinSyncSummary = {
    direction,
    downloaded: 0,
    uploaded: 0,
    foldersCreated: 0,
    skipped: 0,
    errors: [],
    syncedAt: Date.now(),
  }

  const localDirCache = new Map<string, WinDirectoryHandle>()
  localDirCache.set('', handle)

  // Map normalized lowercase path -> cloud folder id
  const cloudFolderByRelKey = new Map<string, StorageFolder>()
  const cloudFolderByParentAndName = new Map<string, StorageFolder>()
  for (const folder of scopedFolders) {
    const segs = folderSegmentsMap.get(folder.id) ?? [folder.name]
    cloudFolderByRelKey.set(normalizeRelKey(segs), folder)
    cloudFolderByParentAndName.set(
      `${folder.parentId ?? 'root'}::${folder.name.trim().toLowerCase()}`,
      folder,
    )
  }

  // Track known cloud files by normalized relative path
  const cloudFileByRelKey = new Map<string, StorageFile>()
  for (const file of activeFiles) {
    const dirSegs =
      file.folderId && file.folderId !== effectiveCloudFolderId
        ? (folderSegmentsMap.get(file.folderId) ?? [])
        : []
    const safeName = safeSegmentOrFallback(file.fileName, file.id)
    cloudFileByRelKey.set(normalizeRelKey(dirSegs, safeName), file)
  }

  const shouldPull = direction === 'pull' || direction === 'two-way'
  const shouldPush = direction === 'push' || direction === 'two-way'

  if (shouldPull) {
    // 1. Create missing local folders mirroring cloud folder tree
    const sortedFolders = [...scopedFolders].sort((a, b) => {
      const lenA = folderSegmentsMap.get(a.id)?.length ?? 0
      const lenB = folderSegmentsMap.get(b.id)?.length ?? 0
      return lenA - lenB
    })

    for (const folder of sortedFolders) {
      const segs = folderSegmentsMap.get(folder.id)
      if (!segs || segs.length === 0) continue
      if (isIgnored(segs.join('/'), true)) continue
      try {
        const res = await ensureLocalDirPath(handle, segs, localDirCache)
        summary.foldersCreated += res.createdCount
      } catch (err) {
        summary.errors.push(
          `Không thể tạo thư mục "${segs.join('/')}": ${(err as Error).message}`,
        )
      }
    }

    // 2. Pull missing or size-mismatched files from cloud to local directory
    const totalPull = activeFiles.length
    for (let i = 0; i < totalPull; i += 1) {
      const file = activeFiles[i]
      const dirSegs =
        file.folderId && file.folderId !== effectiveCloudFolderId
          ? (folderSegmentsMap.get(file.folderId) ?? [])
          : []
      const safeName = safeSegmentOrFallback(file.fileName, `${file.id}.bin`)
      const fileRelPath = [...dirSegs, safeName].join('/')
      onProgress?.({
        phase: 'pull',
        current: i + 1,
        total: totalPull,
        itemName: file.fileName,
      })

      if (isIgnored(fileRelPath, false)) {
        summary.skipped += 1
        continue
      }

      try {
        const dirResult = await ensureLocalDirPath(handle, dirSegs, localDirCache)
        summary.foldersCreated += dirResult.createdCount

        let needsWrite = true
        try {
          const existingHandle = await dirResult.handle.getFileHandle(safeName, {
            create: false,
          })
          const existingFile = await existingHandle.getFile()
          if (existingFile.size === file.sizeBytes) {
            needsWrite = false
          } else if (
            direction === 'two-way' &&
            canUpload &&
            existingFile.lastModified > (file.updatedAt || 0) + 2000
          ) {
            // Local file is newer than cloud: skip pull so push updates cloud
            needsWrite = false
          }
        } catch {
          needsWrite = true
        }

        if (!needsWrite) {
          summary.skipped += 1
          continue
        }

        const blob = await fetchStorageBlob(file)
        const targetFileHandle = await dirResult.handle.getFileHandle(safeName, {
          create: true,
        })
        const writable = await targetFileHandle.createWritable()
        try {
          await writable.write(blob)
        } finally {
          await writable.close()
        }
        summary.downloaded += 1
      } catch (err) {
        summary.errors.push(`Lỗi kéo "${file.fileName}": ${(err as Error).message}`)
      }
    }
  }

  if (shouldPush) {
    onProgress?.({
      phase: 'scan',
      current: 0,
      total: 1,
      itemName: handle.name,
    })

    const localWalk = await walkLocalDirectory(handle, [], { dirs: [], files: [] }, isIgnored)

    if (!canUpload) {
      let localOnlyCount = 0
      for (const localFile of localWalk.files) {
        const relKey = normalizeRelKey(localFile.dirSegments, localFile.fileName)
        if (!cloudFileByRelKey.has(relKey)) {
          localOnlyCount += 1
        }
      }
      if (
        localOnlyCount > 0 ||
        localWalk.dirs.some((d) => !cloudFolderByRelKey.has(normalizeRelKey(d)))
      ) {
        summary.errors.push(
          'Tài khoản chưa được cấp quyền Upload lên Cloud — đã bỏ qua bước đẩy dữ liệu mới.',
        )
      }
      summary.skipped += localOnlyCount
      summary.syncedAt = Date.now()
      return summary
    }

    // 1. Create missing cloud folders (parents before children)
    const sortedLocalDirs = [...localWalk.dirs].sort((a, b) => a.length - b.length)
    for (const dirSegs of sortedLocalDirs) {
      let parentId: string | null = effectiveCloudFolderId
      const walkedSegs: string[] = []

      for (const seg of dirSegs) {
        walkedSegs.push(seg)
        const relKey = normalizeRelKey(walkedSegs)
        const existingByRel = cloudFolderByRelKey.get(relKey)
        if (existingByRel) {
          parentId = existingByRel.id
          continue
        }
        const existingByParent = cloudFolderByParentAndName.get(
          `${parentId ?? 'root'}::${seg.trim().toLowerCase()}`,
        )
        if (existingByParent) {
          parentId = existingByParent.id
          cloudFolderByRelKey.set(relKey, existingByParent)
          continue
        }

        try {
          const created = await createStorageFolder(
            seg,
            parentId,
            isUnified
              ? { scope: 'manual' }
              : {
                  scope: 'sync',
                  machineId,
                  machineName,
                },
          )
          cloudFolderByRelKey.set(relKey, created)
          cloudFolderByParentAndName.set(
            `${parentId ?? 'root'}::${created.name.trim().toLowerCase()}`,
            created,
          )
          parentId = created.id
          summary.foldersCreated += 1
        } catch (err) {
          summary.errors.push(
            `Không thể tạo thư mục Cloud "${walkedSegs.join('/')}": ${(err as Error).message}`,
          )
          break
        }
      }
    }

    // 2. Upload local files missing or modified on cloud
    const totalPush = localWalk.files.length
    for (let i = 0; i < totalPush; i += 1) {
      const localEntry = localWalk.files[i]
      const relKey = normalizeRelKey(localEntry.dirSegments, localEntry.fileName)

      onProgress?.({
        phase: 'push',
        current: i + 1,
        total: totalPush,
        itemName: localEntry.fileName,
      })

      try {
        const localFile = await localEntry.handle.getFile()
        const existingCloud = cloudFileByRelKey.get(relKey)
        if (existingCloud) {
          const sameSize = localFile.size === existingCloud.sizeBytes
          const cloudIsNewerOrSame =
            direction === 'two-way' &&
            localFile.lastModified <= (existingCloud.updatedAt || 0) + 2000
          if (sameSize || cloudIsNewerOrSame) {
            summary.skipped += 1
            continue
          }
        }

        if (localFile.size <= 0) {
          summary.skipped += 1
          summary.errors.push(`Bỏ qua "${localEntry.fileName}" vì tệp rỗng (0 bytes).`)
          continue
        }
        const maxAllowedSize =
          telegramThresholdBytes && telegramThresholdBytes > 0 ? 150 * 1024 * 1024 : maxFileBytes
        if (localFile.size > maxAllowedSize) {
          summary.skipped += 1
          summary.errors.push(
            `Bỏ qua "${localEntry.fileName}" vì vượt giới hạn ${Math.round(maxAllowedSize / (1024 * 1024))} MB.`,
          )
          continue
        }

        const dirKey = normalizeRelKey(localEntry.dirSegments)
        const targetFolderId =
          localEntry.dirSegments.length > 0
            ? (cloudFolderByRelKey.get(dirKey)?.id ?? effectiveCloudFolderId)
            : effectiveCloudFolderId

        const uploaded = await uploadStorageFile(localFile, targetFolderId, undefined, {
          compression: { autoCompress: false },
          syncClient: 'windows',
          uploadScope: isUnified ? 'manual' : 'sync',
          machineId,
          machineName,
          telegramThresholdBytes,
          replaceFileId: existingCloud?.id,
        })
        cloudFileByRelKey.set(relKey, uploaded.file)
        summary.uploaded += 1
      } catch (err) {
        summary.errors.push(`Lỗi đẩy "${localEntry.fileName}": ${(err as Error).message}`)
      }
    }
  }

  summary.syncedAt = Date.now()
  return summary
}

export function sanitizePsComment(value: string): string {
  return value
    .replace(/<#/g, '< #')
    .replace(/#>/g, '# >')
    .replace(/[\r\n]+/g, ' ')
    .trim()
}

export function downloadWindowsSyncScript(
  apiBaseUrl: string,
  token: string | null,
  profile: { uid: string; email?: string | null; displayName?: string | null },
  ignorePatterns: readonly string[] = DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  syncTarget?: WinSyncTargetConfig,
): void {
  normalizeSyncProfileId(profile.uid)
  const slug = buildProfileFolderSlug(profile.email, profile.uid)
  const normalizedIgnore = parseIgnorePatterns(ignorePatterns.join('\n'))
  const psIgnoreLiteral =
    normalizedIgnore.length > 0
      ? `@(${normalizedIgnore.map((p) => `'${escapePsSingleQuoted(p)}'`).join(', ')})`
      : '@()'

  const resolvedBase = (
    apiBaseUrl || (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/, '')

  const safeBase = escapePsSingleQuoted(resolvedBase)
  const safeToken = escapePsSingleQuoted(token ?? '')
  const safeEmail = escapePsSingleQuoted(profile.email ?? profile.uid)
  const safeEmailComment = sanitizePsComment(profile.email ?? profile.uid)
  const safeNameComment = sanitizePsComment(profile.displayName ?? profile.email ?? profile.uid)
  const safeSyncMode = syncTarget?.mode === 'unified' ? 'unified' : 'machine'
  const safeCloudFolderId = escapePsSingleQuoted(syncTarget?.cloudFolderId ?? '')

  const script = `#Requires -Version 5.1
<#
.SYNOPSIS
  Dong bo Kho luu tru Cloudflare voi thu muc Windows cho tai khoan ${safeNameComment} (${safeEmailComment}).
.DESCRIPTION
  Thu muc co lap theo tung profile dang nhap:
  C:\\Users\\$env:USERNAME\\Documents\\KhoLuuTru\\${slug}
  CANH BAO: Khong chia se file .ps1 nay vi co the chua token xac thuc ca nhan.
#>
param(
  [string]$SyncDir = "C:\\Users\\$env:USERNAME\\Documents\\KhoLuuTru\\${slug}",
  [string]$ApiBase = '${safeBase}',
  [string]$Token = $(if ($env:TOOL_NOTE_TOKEN) { $env:TOOL_NOTE_TOKEN } else { '${safeToken}' }),
  [string]$SyncMode = '${safeSyncMode}',
  [string]$CloudFolderId = '${safeCloudFolderId}',
  [string]$MachineId = "ps_$($env:COMPUTERNAME.ToLowerInvariant() -replace '[^a-z0-9_-]','_')",
  [string]$MachineName = $env:COMPUTERNAME
)

$ErrorActionPreference = 'Stop'

if (-not $ApiBase) {
  Write-Error "Thieu ApiBase URL. Truyen -ApiBase https://your-domain.workers.dev"
  exit 1
}
if (-not $Token) {
  Write-Error "Thieu Token xac thuc. Dang nhap tren web va tai lai script hoac truyen -Token."
  exit 1
}

function Sanitize-Segment([string]$Name) {
  if ([string]::IsNullOrWhiteSpace($Name) -or $Name -eq '.' -or $Name -eq '..') { return '_' }
  $clean = ($Name.Trim() -replace '[\\\\/:*?"<>|]', '_') -replace '[. ]+$', ''
  if ([string]::IsNullOrWhiteSpace($clean) -or $clean -eq '.' -or $clean -eq '..') { return '_' }
  return $clean
}

$IgnorePatterns = ${psIgnoreLiteral}

function Convert-GlobToRegex([string]$Glob) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('^')
  for ($i = 0; $i -lt $Glob.Length; $i++) {
    $ch = $Glob[$i]
    if ($ch -eq '*') {
      if ($i + 1 -lt $Glob.Length -and $Glob[$i + 1] -eq '*') {
        [void]$sb.Append('.*')
        $i++
      } else {
        [void]$sb.Append('[^/]*')
      }
    } elseif ($ch -eq '?') {
      [void]$sb.Append('[^/]')
    } else {
      [void]$sb.Append([regex]::Escape([string]$ch))
    }
  }
  [void]$sb.Append('$')
  return $sb.ToString()
}

$CompiledIgnoreRules = @()
foreach ($rawPat in $IgnorePatterns) {
  $trimmed = ([string]$rawPat).Trim()
  if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed.StartsWith('#')) { continue }
  $norm = ((($trimmed -replace '\\\\', '/') -replace '^(\\./)+', '') -replace '^/+', '') -replace '/{2,}', '/'
  if ([string]::IsNullOrWhiteSpace($norm) -or $norm -eq '/') { continue }
  $dirOnly = $norm.EndsWith('/')
  $body = $norm.TrimEnd('/').ToLowerInvariant()
  if (-not $body) { continue }
  $CompiledIgnoreRules += [pscustomobject]@{
    DirOnly  = $dirOnly
    HasSlash = $body.Contains('/')
    Regex    = [regex]::new((Convert-GlobToRegex $body))
  }
}

function Test-SyncIgnored([string]$RelPath, [bool]$IsDir) {
  if ($CompiledIgnoreRules.Count -eq 0 -or [string]::IsNullOrWhiteSpace($RelPath)) { return $false }
  $norm = (($RelPath -replace '\\\\', '/').Trim('/') -replace '/{2,}', '/').ToLowerInvariant()
  if (-not $norm) { return $false }
  $segments = $norm.Split('/')
  $lastIdx = $segments.Length - 1
  $ancestorNames = if ($lastIdx -gt 0) { $segments[0..($lastIdx - 1)] } else { @() }
  $ancestorPrefixes = @()
  for ($i = 1; $i -le $lastIdx; $i++) {
    $ancestorPrefixes += ($segments[0..($i - 1)] -join '/')
  }
  foreach ($rule in $CompiledIgnoreRules) {
    if ($rule.HasSlash) {
      if ($rule.DirOnly) {
        if (($IsDir -and $rule.Regex.IsMatch($norm)) -or ($ancestorPrefixes | Where-Object { $rule.Regex.IsMatch($_) })) { return $true }
      } else {
        if ($rule.Regex.IsMatch($norm) -or ($ancestorPrefixes | Where-Object { $rule.Regex.IsMatch($_) })) { return $true }
      }
    } elseif ($rule.DirOnly) {
      if (($IsDir -and $rule.Regex.IsMatch($segments[$lastIdx])) -or ($ancestorNames | Where-Object { $rule.Regex.IsMatch($_) })) { return $true }
    } else {
      if ($segments | Where-Object { $rule.Regex.IsMatch($_) }) { return $true }
    }
  }
  return $false
}

if (-not (Test-Path -LiteralPath $SyncDir)) {
  New-Item -ItemType Directory -Force -Path $SyncDir | Out-Null
}
Write-Host ('Profile: ' + '${safeEmail}' + " | May: $MachineName ($MachineId)") -ForegroundColor Cyan
Write-Host "Thu muc dong bo Windows: $SyncDir" -ForegroundColor Cyan

$Headers = @{
  Authorization   = "Bearer $Token"
  'X-Sync-Client' = 'windows'
}

$quotaRes = Invoke-RestMethod -Method GET -Uri "$ApiBase/api/storage/quota" -Headers $Headers
$quota = if ($quotaRes.quota) { $quotaRes.quota } else { $quotaRes }

if ($quota.canWindowsSync -eq $false) {
  Write-Error "Tai khoan chua duoc cap quyen Dong bo Windows (canWindowsSync = false)."
  exit 1
}

$encodedMid = [uri]::EscapeDataString($MachineId)
$isUnified = ($SyncMode -eq 'unified')
$foldersUri = if ($isUnified) { "$ApiBase/api/storage/folders" } else { "$ApiBase/api/storage/folders?scope=sync&machineId=$encodedMid" }
$filesUri = if ($isUnified) { "$ApiBase/api/storage/files?view=all" } else { "$ApiBase/api/storage/files?view=all&scope=sync&machineId=$encodedMid" }
$foldersRes = Invoke-RestMethod -Method GET -Uri $foldersUri -Headers $Headers
$filesRes = Invoke-RestMethod -Method GET -Uri $filesUri -Headers $Headers

$allFolders = if ($foldersRes -is [System.Array]) { $foldersRes } elseif ($foldersRes.folders) { $foldersRes.folders } else { @() }
$allFiles = if ($filesRes.files) { $filesRes.files } else { @() }

$folderById = @{}
foreach ($f in $allFolders) { $folderById[$f.id] = $f }

$effectiveRootId = if (-not [string]::IsNullOrWhiteSpace($CloudFolderId) -and $folderById.ContainsKey($CloudFolderId)) { $CloudFolderId } else { $null }
$folderRelPathById = @{}
function Resolve-FolderRelPath([string]$Id, [System.Collections.Generic.HashSet[string]]$Visited) {
  if ($effectiveRootId -and $Id -eq $effectiveRootId) { return "" }
  if ($folderRelPathById.ContainsKey($Id)) { return $folderRelPathById[$Id] }
  if (-not $folderById.ContainsKey($Id) -or $Visited.Contains($Id)) { return $null }
  [void]$Visited.Add($Id)
  $f = $folderById[$Id]
  $parentRel = ""
  if ($f.parentId) {
    if ($effectiveRootId -and $f.parentId -eq $effectiveRootId) {
      $parentRel = ""
    } else {
      $parentRel = Resolve-FolderRelPath $f.parentId $Visited
      if ($null -eq $parentRel) { return $null }
    }
  } elseif ($effectiveRootId) {
    return $null
  }
  $seg = Sanitize-Segment $f.name
  $rel = if ($parentRel) { Join-Path $parentRel $seg } else { $seg }
  $folderRelPathById[$Id] = $rel
  return $rel
}

$folders = @()
foreach ($f in $allFolders) {
  if ($effectiveRootId -and $f.id -eq $effectiveRootId) { continue }
  $visited = New-Object 'System.Collections.Generic.HashSet[string]'
  $rel = Resolve-FolderRelPath $f.id $visited
  if ($null -ne $rel) {
    $folders += $f
    if ($rel -and -not (Test-SyncIgnored $rel $true)) {
      $fullDir = Join-Path $SyncDir $rel
      if (-not (Test-Path -LiteralPath $fullDir)) {
        New-Item -ItemType Directory -Force -Path $fullDir | Out-Null
      }
    }
  }
}

$files = @()
foreach ($file in $allFiles) {
  if ($file.isDeleted -eq $true) { continue }
  if ($effectiveRootId) {
    if ($file.folderId -ne $effectiveRootId -and (-not $file.folderId -or -not $folderRelPathById.ContainsKey($file.folderId))) { continue }
  }
  $files += $file
}

$downloaded = 0
$skipped = 0
$uploaded = 0
$cloudRelSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

foreach ($file in $files) {
  if ($file.isDeleted -eq $true) { continue }
  $relDir = if ($file.folderId -and $folderRelPathById.ContainsKey($file.folderId)) { $folderRelPathById[$file.folderId] } else { "" }
  $safeName = Sanitize-Segment $file.fileName
  $relPath = if ($relDir) { Join-Path $relDir $safeName } else { $safeName }
  [void]$cloudRelSet.Add($relPath)
  if (Test-SyncIgnored $relPath $false) {
    $skipped++
    continue
  }

  $localDir = if ($relDir) { Join-Path $SyncDir $relDir } else { $SyncDir }
  if (-not (Test-Path -LiteralPath $localDir)) {
    New-Item -ItemType Directory -Force -Path $localDir | Out-Null
  }
  $localPath = Join-Path $localDir $safeName

  $needDownload = $true
  if (Test-Path -LiteralPath $localPath) {
    $item = Get-Item -LiteralPath $localPath
    if ($item.Length -eq [long]$file.sizeBytes) {
      $needDownload = $false
    }
  }

  if (-not $needDownload) {
    $skipped++
    continue
  }

  $downloadUrl = if ($file.url -and $file.url.StartsWith('http')) {
    $file.url
  } elseif ($file.url -and $file.url.StartsWith('/')) {
    "$ApiBase$($file.url)"
  } else {
    $encodedKey = (($file.fileKey -split '/') | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/'
    "$ApiBase/api/files/$encodedKey"
  }

  Write-Host "Dang tai: $relPath" -ForegroundColor Gray
  Invoke-WebRequest -Method GET -Uri $downloadUrl -Headers $Headers -OutFile $localPath | Out-Null
  $downloaded++
}

if ($quota.canWindowsSync -ne $false -and $quota.canUpload -eq $true) {
  Add-Type -AssemblyName System.Net.Http
  $httpClient = New-Object System.Net.Http.HttpClient
  $httpClient.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token)
  $httpClient.DefaultRequestHeaders.Add('X-Sync-Client', 'windows')

  $cloudFolderByRel = @{}
  foreach ($kv in $folderRelPathById.GetEnumerator()) {
    $cloudFolderByRel[$kv.Value.ToLowerInvariant()] = $kv.Key
  }

  $localDirs = Get-ChildItem -LiteralPath $SyncDir -Directory -Recurse | Sort-Object { $_.FullName.Length }
  foreach ($d in $localDirs) {
    $relDir = $d.FullName.Substring($SyncDir.Length).TrimStart('\\')
    if (-not $relDir) { continue }
    if (Test-SyncIgnored $relDir $true) { continue }
    $key = $relDir.ToLowerInvariant()
    if (-not $cloudFolderByRel.ContainsKey($key)) {
      $parentRel = Split-Path -Path $relDir -Parent
      $parentId = if ($parentRel -and $cloudFolderByRel.ContainsKey($parentRel.ToLowerInvariant())) { $cloudFolderByRel[$parentRel.ToLowerInvariant()] } else { $effectiveRootId }
      $bodyObj = if ($isUnified) { @{ name = $d.Name; parentId = $parentId; scope = 'manual' } } else { @{ name = $d.Name; parentId = $parentId; scope = 'sync'; machineId = $MachineId; machineName = $MachineName } }
      $body = $bodyObj | ConvertTo-Json -Compress
      $created = Invoke-RestMethod -Method POST -Uri "$ApiBase/api/storage/folders" -Headers $Headers -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
      $createdObj = if ($created.folder) { $created.folder } else { $created }
      $cloudFolderByRel[$key] = $createdObj.id
    }
  }

  $localFiles = Get-ChildItem -LiteralPath $SyncDir -File -Recurse
  foreach ($lf in $localFiles) {
    $relPath = $lf.FullName.Substring($SyncDir.Length).TrimStart('\\')
    if (Test-SyncIgnored $relPath $false) { continue }
    if ($cloudRelSet.Contains($relPath)) { continue }
    if ($lf.Length -le 0 -or $lf.Length -gt [long]$quota.maxFileBytes) {
      Write-Warning "Bo qua $relPath (kich thuoc khong hop le: $($lf.Length) bytes)"
      $skipped++
      continue
    }

    $relDir = Split-Path -Path $relPath -Parent
    $targetFolderId = if ($relDir -and $cloudFolderByRel.ContainsKey($relDir.ToLowerInvariant())) { $cloudFolderByRel[$relDir.ToLowerInvariant()] } else { $effectiveRootId }

    $multipart = New-Object System.Net.Http.MultipartFormDataContent
    $fs = [System.IO.File]::OpenRead($lf.FullName)
    try {
      $streamContent = New-Object System.Net.Http.StreamContent($fs)
      $multipart.Add($streamContent, 'file', $lf.Name)
      $multipart.Add((New-Object System.Net.Http.StringContent('windows-sync')), 'sourceType')
      if ($isUnified) {
        $multipart.Add((New-Object System.Net.Http.StringContent('manual')), 'uploadScope')
      } else {
        $multipart.Add((New-Object System.Net.Http.StringContent('sync')), 'uploadScope')
        $multipart.Add((New-Object System.Net.Http.StringContent($MachineId)), 'machineId')
        $multipart.Add((New-Object System.Net.Http.StringContent($MachineName)), 'machineName')
      }
      $multipart.Add((New-Object System.Net.Http.StringContent('false')), 'compress')
      if ($targetFolderId) {
        $multipart.Add((New-Object System.Net.Http.StringContent($targetFolderId)), 'folderId')
      }
      Write-Host "Dang day len Cloud: $relPath" -ForegroundColor Green
      $resp = $httpClient.PostAsync("$ApiBase/api/storage/upload", $multipart).GetAwaiter().GetResult()
      if (-not $resp.IsSuccessStatusCode) {
        $errBody = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        Write-Warning "Loi upload $relPath ($($resp.StatusCode)): $errBody"
      } else {
        $uploaded++
      }
    } finally {
      $fs.Dispose()
      $multipart.Dispose()
    }
  }
  $httpClient.Dispose()
} else {
  Write-Host "Tai khoan chua co quyen day len Cloud (canUpload = false). Bo qua buoc day len Cloud." -ForegroundColor Yellow
}

Write-Host "Hoan tat! Da tai: $downloaded | Da day: $uploaded | Bo qua: $skipped" -ForegroundColor Cyan
`

  const bom = new Uint8Array([0xef, 0xbb, 0xbf])
  const encoded = new TextEncoder().encode(script)
  const blob = new Blob([bom, encoded], { type: 'text/plain;charset=utf-8' })
  saveStorageBlob(blob, `sync-kho-luu-tru-${slug}.ps1`)
}

export interface LocalDocumentEntry {
  relPath: string
  folderPath: string
  name: string
  sizeBytes: number
  lastModified: number
  mimeType: string
  handle: WinFileHandle
}

const DOC_SYNC_EXTS = /\.(md|txt|pdf|docx|pptx|xlsx|xls|csv|html?|xml|json)$/i

export async function listLocalDocumentFiles(
  rootHandle: WinDirectoryHandle,
  maxFiles = 500,
): Promise<LocalDocumentEntry[]> {
  const permitted = await ensureDirPermission(rootHandle, 'read')
  if (!permitted) {
    throw new Error('Cần cấp quyền đọc thư mục Windows để đọc tài liệu.')
  }
  const results: LocalDocumentEntry[] = []

  async function walk(dir: WinDirectoryHandle, prefix: string[]) {
    for await (const [name, entry] of dir.entries()) {
      if (results.length >= maxFiles) return
      const lower = name.toLowerCase()
      if (entry.kind === 'directory') {
        if (IGNORED_WIN_DIRS.has(lower) || name.startsWith('.')) continue
        await walk(entry, [...prefix, name])
      } else {
        if (IGNORED_WIN_FILES.has(lower) || name.startsWith('~$') || !DOC_SYNC_EXTS.test(name)) {
          continue
        }
        try {
          const f = await entry.getFile()
          if (f.size <= 0) continue
          const folderPath = prefix.join('/')
          results.push({
            relPath: folderPath ? `${folderPath}/${name}` : name,
            folderPath,
            name,
            sizeBytes: f.size,
            lastModified: f.lastModified,
            mimeType: f.type || 'application/octet-stream',
            handle: entry,
          })
        } catch {
          // Skip unreadable handles
        }
      }
    }
  }

  await walk(rootHandle, [])
  results.sort((a, b) => a.relPath.localeCompare(b.relPath))
  return results
}

export async function writeLocalFileAtRelativePath(
  rootHandle: WinDirectoryHandle,
  relDir: string,
  fileName: string,
  content: string | Blob,
): Promise<string> {
  const permitted = await ensureDirPermission(rootHandle, 'readwrite')
  if (!permitted) {
    throw new Error('Cần cấp quyền Ghi (readwrite) thư mục Windows để lưu tệp vào ổ đĩa.')
  }
  const segments = relDir
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => sanitizeWindowsSegment(s))

  let currentDir = rootHandle
  for (const seg of segments) {
    currentDir = await currentDir.getDirectoryHandle(seg, { create: true })
  }

  const safeName = sanitizeWindowsSegment(fileName)
  const fileHandle = await currentDir.getFileHandle(safeName, { create: true })
  const writable = await fileHandle.createWritable()
  try {
    await writable.write(content)
  } finally {
    await writable.close()
  }

  return segments.length > 0 ? `${segments.join('/')}/${safeName}` : safeName
}
