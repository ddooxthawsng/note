import type { StorageFolder } from './types'
import { safeSegmentOrFallback } from './windowsSyncPreferences.ts'
import { normalizeSyncProfileId, getStorageKey, buildProfileFolderSlug, sanitizeWindowsSegment } from './windowsSyncPreferences.ts'

const IDB_NAME = 'tool-win-sync-db'
const IDB_STORE = 'directory_handles'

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


export function isWindowsSyncSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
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


export async function ensureLocalDirPath(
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

export async function walkLocalDirectory(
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

export function normalizeRelKey(dirSegments: string[], fileName?: string): string {
  const parts = [...dirSegments]
  if (fileName) parts.push(fileName)
  return parts.map((p) => p.toLowerCase()).join('/')
}

export function buildCloudFolderSegmentsMap(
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
