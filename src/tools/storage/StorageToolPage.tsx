import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  AlertTriangle,
  Copy,
  Download,
  FolderPlus,
  HardDrive,
  Loader2,
  Menu,
  MoreHorizontal,
  RefreshCw,
  Settings,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { ensureSafePdfBlob, ensureSafeRasterImageBlob } from '@/shared/utils/download'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { rustPreviewOffice, type OfficePreviewData } from '@/shared/wasm/rustCore'
import StorageDriveView from './components/StorageDriveView'
import StorageSettingsTab from './components/StorageSettingsTab'
import StorageSidebar from './components/StorageSidebar'
import { collectDescendantFolderIds } from './selectionUtils'
import {
  batchDeleteStorageFolders,
  batchStorageFiles,
  createStorageFolder,
  DEFAULT_STORAGE_CONFIG,
  deleteStorageFile,
  deleteStorageFolder,
  downloadStorageFile,
  downloadStorageFilesAsZip,
  emptyStorageTrash,
  fetchStorageBlob,
  formatStorageBytes,
  getStorageOverview,
  isPreviewableStorageFile,
  mergeStorageMachine,
  moveStorageFile,
  renameStorageFile,
  renameStorageFolder,
  restoreStorageFile,
  toggleStarStorageFile,
  uploadStorageFile,
  type BatchZipProgress,
} from './storageService'
import type { StoragePreviewKind } from './storageService'
import type {
  BatchStorageAction,
  StorageCompressionConfig,
  StorageDriveViewMode,
  StorageFile,
  StorageFolder,
  StorageMachineSummary,
  StorageQuota,
  StorageUploadItem,
  WinSyncDirection,
  WinSyncTargetConfig,
} from './types'

function parseCsvRows(raw: string, delimiter = ',', maxRows = 200, maxCols = 30): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') {
        inQuotes = false
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      if (row.length < maxCols) row.push(cell)
      cell = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1
      if (row.length < maxCols) row.push(cell)
      if (row.some((c) => c.length > 0)) rows.push(row)
      row = []
      cell = ''
      if (rows.length >= maxRows) return rows
    } else {
      cell += ch
    }
  }
  if (cell.length > 0 || row.length > 0) {
    if (row.length < maxCols) row.push(cell)
    if (row.some((c) => c.length > 0)) rows.push(row)
  }
  return rows
}
import {
  appendWindowsSyncHistory,
  getOrCreateMachineIdentity,
  getWindowsSyncIgnorePatterns,
  getWindowsSyncTargetConfig,
  syncWithWindowsDirectory,
  type WinDirectoryHandle,
  type WinSyncProgress,
} from './windowsSyncService'

const DEFAULT_QUOTA: StorageQuota = {
  backend: 'r2',
  usedBytes: 0,
  limitBytes: 0,
  remainingBytes: 0,
  usedPercent: 0,
  fileCount: 0,
  maxFileBytes: 26_214_400,
  canUpload: false,
}

export default function StorageToolPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab: 'drive' | 'settings' =
    searchParams.get('tab') === 'settings' ? 'settings' : 'drive'

  const [quota, setQuota] = useState<StorageQuota>(DEFAULT_QUOTA)
  const [folders, setFolders] = useState<StorageFolder[]>([])
  const [activeFiles, setActiveFiles] = useState<StorageFile[]>([])
  const [trashFiles, setTrashFiles] = useState<StorageFile[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [activeView, setActiveView] = useState<StorageDriveViewMode>('all')
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null)
  const savedScope = useUserPrefsStore((s) => s.prefs.storage?.storageScope)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)
  const storagePrefsHydratedRef = useRef<string | null>(null)
  const userMutatedScopeRef = useRef(false)
  const [storageScope, setStorageScope] = useState<'all' | 'manual' | 'sync'>(() =>
    savedScope === 'manual' || savedScope === 'sync' ? savedScope : 'all',
  )
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (storagePrefsHydratedRef.current === user.uid) return
    storagePrefsHydratedRef.current = user.uid
    if (userMutatedScopeRef.current) return
    if (savedScope === 'all' || savedScope === 'manual' || savedScope === 'sync') {
      setStorageScope(savedScope)
    }
  }, [prefsHydratedUid, savedScope, user?.uid])
  const [selectedMachineId, setSelectedMachineId] = useState<string | null>(null)
  const [machines, setMachines] = useState<StorageMachineSummary[]>([])
  const [machineIdentity, setMachineIdentity] = useState(() => getOrCreateMachineIdentity())
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const [uploadQueue, setUploadQueue] = useState<StorageUploadItem[]>([])
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set())
  const [zipProgress, setZipProgress] = useState<BatchZipProgress | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Signals from Sidebar into DriveView modals
  const [createFolderSignal, setCreateFolderSignal] = useState<{
    parentId: string | null
    nonce: number
  } | null>(null)
  const [renameFolderSignal, setRenameFolderSignal] = useState<{
    folder: StorageFolder
    nonce: number
  } | null>(null)

  // Preview Modal state
  const [previewState, setPreviewState] = useState<{
    file: StorageFile | null
    url: string | null
    kind: StoragePreviewKind | null
    loading: boolean
    textContent?: string | null
    csvRows?: string[][] | null
    officeData?: OfficePreviewData | null
    activeSheetIdx?: number
    truncated?: boolean
  }>({ file: null, url: null, kind: null, loading: false })

  function closePreviewModal() {
    setPreviewState((prev) => {
      if (prev.url) URL.revokeObjectURL(prev.url)
      return { file: null, url: null, kind: null, loading: false }
    })
  }

  // Rust Squoosh Compression Config
  const [compressionConfig, setCompressionConfig] =
    useState<StorageCompressionConfig>(DEFAULT_STORAGE_CONFIG)
  const [sessionAutoCompress, setSessionAutoCompress] = useState<boolean>(
    DEFAULT_STORAGE_CONFIG.autoCompress,
  )

  // Windows Sync runner state
  const [syncingWin, setSyncingWin] = useState(false)
  const [winProgress, setWinProgress] = useState<WinSyncProgress | null>(null)
  const [syncHistoryRefreshNonce, setSyncHistoryRefreshNonce] = useState(0)

  const loadStorageData = useCallback(async (silent = false) => {
    if (silent) {
      invalidateApiCachePrefix('/api/storage')
      setRefreshing(true)
    } else {
      setLoading(true)
    }

    try {
      const overview = await getStorageOverview()
      setActiveFiles(overview.files.map((f) => ({ ...f, isDeleted: false })))
      setTrashFiles(overview.trashFiles.map((f) => ({ ...f, isDeleted: true })))
      setQuota(overview.quota)
      setFolders(overview.folders)
      setMachines(overview.machines)
      setCompressionConfig(overview.config)
      setSessionAutoCompress((prev) => (silent ? prev : overview.config.autoCompress))
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải dữ liệu kho lưu trữ.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadStorageData(false)
  }, [loadStorageData])

  // Cleanup preview object URL on unmount or replacement
  useEffect(() => {
    const currentUrl = previewState.url
    return () => {
      if (currentUrl) URL.revokeObjectURL(currentUrl)
    }
  }, [previewState.url])

  const canUpload =
    quota.canUpload && hasFeaturePermission(user, 'storageUpload')
  const canWindowsSync =
    quota.canWindowsSync !== false && hasFeaturePermission(user, 'windowsSync')

  const scopedFolders = useMemo(() => {
    if (storageScope === 'manual') {
      return folders.filter((f) => (f.scope ?? 'manual') !== 'sync')
    }
    if (storageScope === 'sync') {
      return folders.filter(
        (f) =>
          (f.scope ?? 'manual') === 'sync' &&
          (!selectedMachineId || f.machineId === selectedMachineId),
      )
    }
    return folders
  }, [folders, storageScope, selectedMachineId])

  const scopedActiveFiles = useMemo(() => {
    if (storageScope === 'manual') {
      return activeFiles.filter((f) => (f.uploadScope ?? 'manual') !== 'sync')
    }
    if (storageScope === 'sync') {
      return activeFiles.filter(
        (f) =>
          (f.uploadScope ?? 'manual') === 'sync' &&
          (!selectedMachineId || f.machineId === selectedMachineId),
      )
    }
    return activeFiles
  }, [activeFiles, storageScope, selectedMachineId])

  const scopedTrashFiles = useMemo(() => {
    if (storageScope === 'manual') {
      return trashFiles.filter((f) => (f.uploadScope ?? 'manual') !== 'sync')
    }
    if (storageScope === 'sync') {
      return trashFiles.filter(
        (f) =>
          (f.uploadScope ?? 'manual') === 'sync' &&
          (!selectedMachineId || f.machineId === selectedMachineId),
      )
    }
    return trashFiles
  }, [trashFiles, storageScope, selectedMachineId])

  const allCombinedFiles = useMemo(
    () => [...scopedActiveFiles, ...scopedTrashFiles],
    [scopedActiveFiles, scopedTrashFiles],
  )

  const fileCountByFolder = useMemo(() => {
    const map = new Map<string, number>()
    for (const file of scopedActiveFiles) {
      if (file.folderId) {
        map.set(file.folderId, (map.get(file.folderId) ?? 0) + 1)
      }
    }
    return map
  }, [scopedActiveFiles])

  const viewCounts = useMemo(
    () => ({
      all: scopedActiveFiles.length,
      recent: Math.min(50, scopedActiveFiles.length),
      starred: scopedActiveFiles.filter((f) => Boolean(f.isStarred)).length,
      trash: scopedTrashFiles.length,
    }),
    [scopedActiveFiles, scopedTrashFiles],
  )

  function switchTab(tab: 'drive' | 'settings') {
    const next = new URLSearchParams(searchParams)
    if (tab === 'settings') next.set('tab', 'settings')
    else next.delete('tab')
    setSearchParams(next, { replace: true })
  }

  function handleSelectView(view: StorageDriveViewMode, folderId: string | null = null) {
    setActiveView(view)
    setSelectedFolderId(view === 'all' ? folderId : null)
  }

  function handleToggleExpandFolder(folderId: string) {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  async function handleCreateFolder(name: string, parentId: string | null) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    try {
      const isSyncScope = storageScope === 'sync'
      const created = await createStorageFolder(
        name,
        parentId,
        isSyncScope
          ? {
              scope: 'sync',
              machineId: selectedMachineId || machineIdentity.machineId,
              machineName: machineIdentity.machineName,
            }
          : { scope: 'manual' },
      )
      setFolders((prev) => [...prev, created])
      if (parentId) {
        setExpandedFolderIds((prev) => new Set(prev).add(parentId))
      }
      setActiveView('all')
      setSelectedFolderId(created.id)
      toast.success(`Đã tạo thư mục "${created.name}"`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tạo thư mục.')
      throw err
    }
  }

  async function handleRenameFolder(folder: StorageFolder, nextName: string) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    try {
      const updated = await renameStorageFolder(folder.id, nextName)
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)))
      toast.success('Đã đổi tên thư mục.')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đổi tên thư mục.')
      throw err
    }
  }

  function applyDeletedFoldersLocally(deletedIds: string[], nextQuota?: StorageQuota) {
    const deletedSet = new Set(deletedIds)
    if (deletedSet.size === 0) {
      if (nextQuota) setQuota(nextQuota)
      return
    }
    const now = Date.now()
    const folderById = new Map(folders.map((f) => [f.id, f]))

    const movedToTrash = activeFiles
      .filter((f) => f.folderId && deletedSet.has(f.folderId))
      .map((f) => ({ ...f, folderId: null, isDeleted: true, deletedAt: now, updatedAt: now }))
    const movedIds = new Set(movedToTrash.map((f) => f.id))

    setFolders((prev) => prev.filter((f) => !deletedSet.has(f.id)))
    setActiveFiles((prev) => prev.filter((f) => !f.folderId || !deletedSet.has(f.folderId)))
    setTrashFiles((prev) => {
      const cleaned = prev
        .filter((f) => !movedIds.has(f.id))
        .map((f) => (f.folderId && deletedSet.has(f.folderId) ? { ...f, folderId: null, updatedAt: now } : f))
      return [...movedToTrash, ...cleaned]
    })

    if (selectedFolderId && deletedSet.has(selectedFolderId)) {
      let cursor: string | null = folderById.get(selectedFolderId)?.parentId ?? null
      const visited = new Set<string>()
      while (cursor && deletedSet.has(cursor) && !visited.has(cursor)) {
        visited.add(cursor)
        cursor = folderById.get(cursor)?.parentId ?? null
      }
      setSelectedFolderId(cursor && !deletedSet.has(cursor) ? cursor : null)
    }

    if (nextQuota) setQuota(nextQuota)
    invalidateApiCachePrefix('/api/storage')
  }

  async function handleDeleteFolder(folder: StorageFolder) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    const descendantIds = collectDescendantFolderIds([folder.id], folders)
    const subfolderCount = Math.max(0, descendantIds.size - 1)
    const nestedFileCount = activeFiles.filter(
      (f) => f.folderId && descendantIds.has(f.folderId),
    ).length

    const detailParts: string[] = []
    if (subfolderCount > 0) detailParts.push(`${subfolderCount} thư mục con`)
    if (nestedFileCount > 0) detailParts.push(`${nestedFileCount} tệp bên trong`)
    const message =
      detailParts.length > 0
        ? `Thư mục "${folder.name}" cùng ${detailParts.join(' và ')} sẽ bị dọn sạch (tệp được chuyển vào Thùng rác, không bị sổ ra ngoài).`
        : `Xóa thư mục trống "${folder.name}"?`

    const confirmed = await confirmDialog(
      `Xóa thư mục "${folder.name}"?`,
      message,
      'Xóa thư mục',
    )
    if (!confirmed) return
    try {
      const res = await deleteStorageFolder(folder.id)
      const deletedIds =
        res.deletedFolderIds && res.deletedFolderIds.length > 0
          ? res.deletedFolderIds
          : Array.from(descendantIds)
      applyDeletedFoldersLocally(deletedIds, res.quota)
      const totalDeletedFolders = res.deletedFolderCount ?? deletedIds.length
      const movedCount = res.affectedFiles ?? nestedFileCount
      toast.success(
        movedCount > 0
          ? `Đã xóa ${totalDeletedFolders} thư mục và chuyển ${movedCount} tệp vào Thùng rác.`
          : `Đã xóa ${totalDeletedFolders} thư mục.`,
      )
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa thư mục.')
    }
  }

  async function handleBatchDeleteItems(folderIds: string[], fileIds: string[]) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    if (folderIds.length === 0 && fileIds.length === 0) return

    const deletedFolderSet = collectDescendantFolderIds(folderIds, folders)
    const nestedFileCount = activeFiles.filter(
      (f) => f.folderId && deletedFolderSet.has(f.folderId),
    ).length
    const standaloneFileIds = fileIds.filter((id) => {
      const f = activeFiles.find((item) => item.id === id)
      return Boolean(f && (!f.folderId || !deletedFolderSet.has(f.folderId)))
    })

    const totalFolders = deletedFolderSet.size || folderIds.length
    const totalFiles = nestedFileCount + standaloneFileIds.length
    const summaryParts: string[] = []
    if (totalFolders > 0) summaryParts.push(`${totalFolders} thư mục (gồm cả thư mục con)`)
    if (totalFiles > 0) summaryParts.push(`${totalFiles} tệp`)

    const confirmed = await confirmDialog(
      `Xóa ${summaryParts.join(' và ')}?`,
      totalFiles > 0
        ? 'Các thư mục đã chọn (và thư mục con) sẽ bị xóa; toàn bộ tệp bên trong và tệp đã chọn sẽ được chuyển vào Thùng rác.'
        : 'Các thư mục đã chọn (và thư mục con) sẽ bị xóa.',
      'Xóa đã chọn',
    )
    if (!confirmed) return

    try {
      let latestQuota: StorageQuota | undefined
      let actualDeletedFolders = 0
      let actualMovedFiles = 0

      if (folderIds.length > 0) {
        const folderRes = await batchDeleteStorageFolders(folderIds)
        const deletedIds =
          folderRes.deletedFolderIds && folderRes.deletedFolderIds.length > 0
            ? folderRes.deletedFolderIds
            : Array.from(deletedFolderSet)
        actualDeletedFolders = folderRes.deletedFolderCount ?? deletedIds.length
        actualMovedFiles += folderRes.affectedFiles ?? nestedFileCount
        latestQuota = folderRes.quota
        applyDeletedFoldersLocally(deletedIds, latestQuota)
      }

      if (standaloneFileIds.length > 0) {
        const fileRes = await batchStorageFiles(standaloneFileIds, 'trash')
        latestQuota = fileRes.quota
        actualMovedFiles += fileRes.affected
        const idSet = new Set(standaloneFileIds)
        const now = Date.now()
        const moved = activeFiles
          .filter((f) => idSet.has(f.id))
          .map((f) => ({ ...f, isDeleted: true, deletedAt: now, updatedAt: now }))
        setActiveFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setTrashFiles((prev) => [...moved, ...prev.filter((f) => !idSet.has(f.id))])
        if (latestQuota) setQuota(latestQuota)
        invalidateApiCachePrefix('/api/storage')
      }

      const doneParts: string[] = []
      if (actualDeletedFolders > 0) doneParts.push(`xóa ${actualDeletedFolders} thư mục`)
      if (actualMovedFiles > 0) doneParts.push(`chuyển ${actualMovedFiles} tệp vào Thùng rác`)
      toast.success(`Đã ${doneParts.join(' và ')}.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa các mục đã chọn.')
    }
  }

  async function handleUploadFiles(selected: FileList | File[]) {
    const fileArray = Array.from(selected)
    if (fileArray.length === 0) return

    if (!canUpload) {
      toast.error('Tài khoản hiện ở chế độ chỉ xem & tải (Chưa cấp quyền Upload).')
      return
    }

    if (quota.quotaStatus === 'blocked' || quota.usedPercent >= 95) {
      toast.error('Kho đã đạt >= 95% giới hạn Free Tier Cloudflare. Thao tác upload bị chặn.')
      return
    }

    const canTelegram =
      hasFeaturePermission(user, 'telegramStorage') && quota.telegramConfigured !== false
    const telegramThreshold =
      quota.telegramThresholdBytes ?? (compressionConfig.telegramThresholdMb ?? 5) * 1024 * 1024

    const targetFolderId = activeView === 'all' ? selectedFolderId : null
    const effectiveCompression: StorageCompressionConfig = {
      ...compressionConfig,
      autoCompress: sessionAutoCompress,
    }

    for (const file of fileArray) {
      const itemId = crypto.randomUUID()
      if (file.size <= 0) {
        setUploadQueue((prev) => [
          {
            id: itemId,
            fileName: file.name,
            sizeBytes: file.size,
            progress: 0,
            status: 'error',
            error: 'Tệp rỗng (0 bytes).',
          },
          ...prev,
        ])
        continue
      }
      if (file.size > telegramThreshold && !canTelegram) {
        const msg =
          quota.telegramConfigured === false
            ? `Tệp > ${formatStorageBytes(telegramThreshold)} cần cấu hình TELEGRAM_BOT_TOKEN trên Worker.`
            : 'Bạn chưa được cấp quyền Telegram Fallback cho tệp lớn.'
        setUploadQueue((prev) => [
          {
            id: itemId,
            fileName: file.name,
            sizeBytes: file.size,
            progress: 0,
            status: 'error',
            error: msg,
          },
          ...prev,
        ])
        continue
      }
      if (file.size <= telegramThreshold && quota.maxFileBytes > 0 && file.size > quota.maxFileBytes) {
        setUploadQueue((prev) => [
          {
            id: itemId,
            fileName: file.name,
            sizeBytes: file.size,
            progress: 0,
            status: 'error',
            error: `Vượt giới hạn ${formatStorageBytes(quota.maxFileBytes)}/file.`,
          },
          ...prev,
        ])
        continue
      }

      setUploadQueue((prev) => [
        {
          id: itemId,
          fileName: file.name,
          sizeBytes: file.size,
          progress: 0,
          status: sessionAutoCompress && /\.(jpe?g|png|webp)$/i.test(file.name)
            ? 'compressing'
            : 'uploading',
        },
        ...prev,
      ])

      try {
        const isSyncScope = storageScope === 'sync'
        const res = await uploadStorageFile(
          file,
          targetFolderId,
          (percent) => {
            setUploadQueue((prev) =>
              prev.map((q) =>
                q.id === itemId ? { ...q, status: 'uploading', progress: percent } : q,
              ),
            )
          },
          {
            compression: effectiveCompression,
            telegramThresholdBytes: telegramThreshold,
            uploadScope: isSyncScope ? 'sync' : 'manual',
            machineId: isSyncScope ? (selectedMachineId || machineIdentity.machineId) : undefined,
            machineName: isSyncScope ? machineIdentity.machineName : undefined,
          },
        )
        setActiveFiles((prev) => [
          { ...res.file, isDeleted: false },
          ...prev.filter((f) => f.id !== res.file.id),
        ])
        setQuota(res.quota)
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === itemId
              ? {
                  ...q,
                  progress: 100,
                  status: 'done',
                  compressedFromBytes: res.file.compressedFromBytes ?? undefined,
                }
              : q,
          ),
        )
      } catch (err) {
        const msg = (err as Error).message || 'Upload thất bại.'
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === itemId ? { ...q, status: 'error', error: msg } : q,
          ),
        )
        toast.error(`${file.name}: ${msg}`)
      }
    }
  }

  async function handlePreviewFile(file: StorageFile) {
    const kind = isPreviewableStorageFile(file)
    if (!kind) return

    setPreviewState((prev) => {
      if (prev.url) URL.revokeObjectURL(prev.url)
      return { file, url: null, kind, loading: true, activeSheetIdx: 0 }
    })

    try {
      const blob = await fetchStorageBlob(file)
      if (kind === 'image' || kind === 'pdf' || kind === 'video' || kind === 'audio') {
        const safeBlob =
          kind === 'pdf'
            ? await ensureSafePdfBlob(blob)
            : kind === 'image'
              ? await ensureSafeRasterImageBlob(blob, file.mimeType)
              : blob
        const objectUrl = URL.createObjectURL(safeBlob)
        setPreviewState({ file, url: objectUrl, kind, loading: false })
        return
      }
      if (kind === 'text') {
        const maxBytes = 256 * 1024
        const truncated = blob.size > maxBytes
        const textContent = await (truncated ? blob.slice(0, maxBytes) : blob).text()
        setPreviewState({ file, url: null, kind, loading: false, textContent, truncated })
        return
      }
      if (kind === 'csv') {
        const maxBytes = 512 * 1024
        const text = await (blob.size > maxBytes ? blob.slice(0, maxBytes) : blob).text()
        const delimiter = file.fileName.toLowerCase().endsWith('.tsv') ? '\t' : ','
        const csvRows = parseCsvRows(text, delimiter)
        setPreviewState({
          file,
          url: null,
          kind,
          loading: false,
          csvRows,
          truncated: blob.size > maxBytes || csvRows.length >= 200,
        })
        return
      }
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const officeData = await rustPreviewOffice(bytes, kind)
      setPreviewState({
        file,
        url: null,
        kind,
        loading: false,
        officeData,
        activeSheetIdx: 0,
        truncated: officeData.truncated,
      })
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xem trước tệp.')
      closePreviewModal()
    }
  }

  async function handleDownloadFile(file: StorageFile) {
    setDownloadingIds((prev) => new Set(prev).add(file.id))
    try {
      await downloadStorageFile(file)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải xuống tệp.')
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev)
        next.delete(file.id)
        return next
      })
    }
  }

  function buildFolderPathSegments(folderId: string | null, stopAtId: string | null = null): string[] {
    if (!folderId || folderId === stopAtId) return []
    const byId = new Map<string, StorageFolder>()
    for (const f of folders) byId.set(f.id, f)
    const parts: string[] = []
    const visited = new Set<string>()
    let cur: string | null = folderId
    while (cur && cur !== stopAtId && !visited.has(cur)) {
      visited.add(cur)
      const folder = byId.get(cur)
      if (!folder) break
      parts.unshift(folder.name)
      cur = folder.parentId
    }
    return parts
  }

  async function handleDownloadFilesZip(picked: StorageFile[], zipName?: string) {
    if (picked.length === 0) return
    if (picked.length === 1) {
      await handleDownloadFile(picked[0])
      return
    }
    if (zipProgress) {
      toast('Đang đóng gói ZIP, vui lòng đợi hoàn tất...')
      return
    }

    const folderIds = new Set(picked.map((f) => f.folderId ?? ''))
    const includeFolderPrefix = folderIds.size > 1
    setZipProgress({ completed: 0, total: picked.length, currentFileName: picked[0].fileName })
    try {
      const result = await downloadStorageFilesAsZip(picked, {
        zipFileName: zipName,
        relativePathForFile: (file) => {
          if (!includeFolderPrefix || !file.folderId) return file.fileName
          const segs = buildFolderPathSegments(file.folderId)
          return segs.length > 0 ? `${segs.join('/')}/${file.fileName}` : file.fileName
        },
        onProgress: (p) => setZipProgress(p),
      })
      if (result.failed.length > 0) {
        toast.error(
          `Đã tải ${result.zipFileName} (${result.downloaded} tệp), lỗi ${result.failed.length} tệp.`,
        )
      } else {
        toast.success(`Đã đóng gói và tải xuống ${result.zipFileName} (${result.downloaded} tệp).`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đóng gói tệp ZIP.')
    } finally {
      setZipProgress(null)
    }
  }

  async function handleDownloadFolderZip(folder: StorageFolder) {
    if (zipProgress) {
      toast('Đang đóng gói ZIP, vui lòng đợi hoàn tất...')
      return
    }
    const childrenMap = new Map<string, string[]>()
    for (const f of scopedFolders) {
      if (f.parentId) {
        const list = childrenMap.get(f.parentId) ?? []
        list.push(f.id)
        childrenMap.set(f.parentId, list)
      }
    }
    const subtreeIds = new Set<string>([folder.id])
    const queue = [folder.id]
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const childId of childrenMap.get(cur) ?? []) {
        if (!subtreeIds.has(childId)) {
          subtreeIds.add(childId)
          queue.push(childId)
        }
      }
    }

    const folderFiles = scopedActiveFiles.filter(
      (f) => f.folderId !== null && subtreeIds.has(f.folderId),
    )
    if (folderFiles.length === 0) {
      toast.error(`Thư mục "${folder.name}" hiện không có tệp nào.`)
      return
    }

    setZipProgress({
      completed: 0,
      total: folderFiles.length,
      currentFileName: folderFiles[0].fileName,
    })
    try {
      const result = await downloadStorageFilesAsZip(folderFiles, {
        zipFileName: `${folder.name}.zip`,
        relativePathForFile: (file) => {
          const segs = buildFolderPathSegments(file.folderId, folder.id)
          return segs.length > 0 ? `${segs.join('/')}/${file.fileName}` : file.fileName
        },
        onProgress: (p) => setZipProgress(p),
      })
      if (result.failed.length > 0) {
        toast.error(
          `Đã tải ${result.zipFileName} (${result.downloaded} tệp), lỗi ${result.failed.length} tệp.`,
        )
      } else {
        toast.success(`Đã tải thư mục "${folder.name}" (${result.downloaded} tệp).`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đóng gói thư mục ZIP.')
    } finally {
      setZipProgress(null)
    }
  }

  async function handleMergeMachine(machineId: string, machineName: string) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    const confirmed = await confirmDialog(
      `Gộp dữ liệu từ "${machineName}" vào Kho chung?`,
      'Tất cả thư mục và tệp đồng bộ của máy này sẽ chuyển sang Kho chung (không xóa tệp nào).',
      'Gộp vào Kho chung',
    )
    if (!confirmed) return
    try {
      await mergeStorageMachine(machineId, null)
      userMutatedScopeRef.current = true
      setStorageScope('all')
      useUserPrefsStore.getState().patchPrefs('storage', { storageScope: 'all' })
      setSelectedMachineId(null)
      await loadStorageData(true)
      toast.success(`Đã gộp dữ liệu "${machineName}" vào Kho chung.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể gộp dữ liệu máy tính.')
    }
  }

  async function handleToggleStarFile(file: StorageFile) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    const nextStar = !file.isStarred
    setActiveFiles((prev) =>
      prev.map((f) => (f.id === file.id ? { ...f, isStarred: nextStar } : f)),
    )
    try {
      const res = await toggleStarStorageFile(file.id, nextStar)
      if (res.file) {
        setActiveFiles((prev) =>
          prev.map((f) => (f.id === file.id ? { ...res.file!, isDeleted: false } : f)),
        )
      }
    } catch (err) {
      setActiveFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, isStarred: file.isStarred } : f)),
      )
      toast.error((err as Error).message || 'Không thể cập nhật gắn sao.')
    }
  }

  async function handleRenameFile(file: StorageFile, nextName: string) {
    if (!canUpload) return
    try {
      const res = await renameStorageFile(file.id, nextName)
      if (res.quota) setQuota(res.quota)
      setActiveFiles((prev) =>
        prev.map((f) =>
          f.id === file.id ? (res.file ? { ...res.file, isDeleted: false } : { ...f, fileName: nextName }) : f,
        ),
      )
      toast.success('Đã đổi tên tệp.')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đổi tên tệp.')
      throw err
    }
  }

  async function handleMoveFiles(ids: string[], targetFolderId: string | null) {
    if (!canUpload || ids.length === 0) return
    try {
      if (ids.length === 1) {
        const res = await moveStorageFile(ids[0], targetFolderId)
        if (res.quota) setQuota(res.quota)
        setActiveFiles((prev) =>
          prev.map((f) =>
            f.id === ids[0]
              ? res.file
                ? { ...res.file, isDeleted: false }
                : { ...f, folderId: targetFolderId }
              : f,
          ),
        )
      } else {
        const res = await batchStorageFiles(ids, 'move', targetFolderId)
        if (res.quota) setQuota(res.quota)
        const idSet = new Set(ids)
        setActiveFiles((prev) =>
          prev.map((f) => (idSet.has(f.id) ? { ...f, folderId: targetFolderId } : f)),
        )
      }
      toast.success(`Đã di chuyển ${ids.length} tệp.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể di chuyển tệp.')
    }
  }

  async function handleTrashOrDeleteFile(file: StorageFile, permanent: boolean) {
    if (!canUpload) return
    if (permanent) {
      const confirmed = await confirmDialog(
        `Xóa vĩnh viễn "${file.fileName}"?`,
        'Hành động này không thể hoàn tác và sẽ xóa dữ liệu khỏi Cloudflare.',
        'Xóa vĩnh viễn',
      )
      if (!confirmed) return
    }

    try {
      const res = await deleteStorageFile(file.id, permanent)
      if (res.quota) setQuota(res.quota)
      if (permanent) {
        setActiveFiles((prev) => prev.filter((f) => f.id !== file.id))
        setTrashFiles((prev) => prev.filter((f) => f.id !== file.id))
        toast.success(`Đã xóa vĩnh viễn "${file.fileName}"`)
      } else {
        setActiveFiles((prev) => prev.filter((f) => f.id !== file.id))
        setTrashFiles((prev) => [{ ...file, isDeleted: true, deletedAt: Date.now() }, ...prev])
        toast.success(`Đã chuyển "${file.fileName}" vào Thùng rác`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa tệp.')
    }
  }

  async function handleRestoreFile(file: StorageFile) {
    if (!canUpload) return
    try {
      const res = await restoreStorageFile(file.id)
      setTrashFiles((prev) => prev.filter((f) => f.id !== file.id))
      const restored = res.file
        ? { ...res.file, isDeleted: false, deletedAt: null }
        : { ...file, isDeleted: false, deletedAt: null }
      setActiveFiles((prev) => [restored, ...prev])
      toast.success(`Đã khôi phục "${file.fileName}"`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể khôi phục tệp.')
    }
  }

  async function handleBatchAction(
    ids: string[],
    action: BatchStorageAction,
    folderId?: string | null,
  ) {
    if (!canUpload || ids.length === 0) return
    if (action === 'delete') {
      const confirmed = await confirmDialog(
        `Xóa vĩnh viễn ${ids.length} tệp đã chọn?`,
        'Dữ liệu sẽ bị xóa hoàn toàn khỏi Cloudflare và không thể khôi phục.',
        'Xóa vĩnh viễn',
      )
      if (!confirmed) return
    }

    try {
      const res = await batchStorageFiles(ids, action, folderId)
      if (res.quota) setQuota(res.quota)
      const idSet = new Set(ids)
      const now = Date.now()
      if (action === 'move') {
        setActiveFiles((prev) =>
          prev.map((f) => (idSet.has(f.id) ? { ...f, folderId: folderId ?? null, updatedAt: now } : f)),
        )
      } else if (action === 'star' || action === 'unstar') {
        const nextStar = action === 'star'
        setActiveFiles((prev) =>
          prev.map((f) => (idSet.has(f.id) ? { ...f, isStarred: nextStar, updatedAt: now } : f)),
        )
      } else if (action === 'trash') {
        const moved = activeFiles
          .filter((f) => idSet.has(f.id))
          .map((f) => ({ ...f, isDeleted: true, deletedAt: now, updatedAt: now }))
        setActiveFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setTrashFiles((prev) => [...moved, ...prev.filter((f) => !idSet.has(f.id))])
      } else if (action === 'restore') {
        const restored = trashFiles
          .filter((f) => idSet.has(f.id))
          .map((f) => ({ ...f, isDeleted: false, deletedAt: null, updatedAt: now }))
        setTrashFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setActiveFiles((prev) => [...restored, ...prev.filter((f) => !idSet.has(f.id))])
      } else if (action === 'delete') {
        setActiveFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setTrashFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
      }
      const labelMap: Record<BatchStorageAction, string> = {
        move: 'di chuyển',
        star: 'gắn sao',
        unstar: 'bỏ sao',
        trash: 'chuyển vào thùng rác',
        restore: 'khôi phục',
        delete: 'xóa vĩnh viễn',
      }
      toast.success(`Đã ${labelMap[action]} ${res.affected} tệp.`)
    } catch (err) {
      toast.error((err as Error).message || 'Thao tác hàng loạt thất bại.')
    }
  }

  async function handleEmptyTrash() {
    if (!canUpload || trashFiles.length === 0) return
    const confirmed = await confirmDialog(
      `Dọn sạch Thùng rác (${trashFiles.length} tệp)?`,
      'Tất cả tệp trong Thùng rác sẽ bị xóa vĩnh viễn khỏi Cloudflare.',
      'Dọn sạch',
    )
    if (!confirmed) return
    try {
      const res = await emptyStorageTrash()
      setTrashFiles([])
      if (res.quota) setQuota(res.quota)
      toast.success(`Đã xóa vĩnh viễn ${res.deletedCount} tệp trong Thùng rác.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể dọn sạch thùng rác.')
    }
  }

  const runWindowsSync = useCallback(
    async (
      handle: WinDirectoryHandle,
      direction: WinSyncDirection,
      quiet = false,
      targetOverride?: WinSyncTargetConfig,
    ) => {
      if (syncingWin) return
      if (!user?.uid) {
        toast.error('Vui lòng đăng nhập để đồng bộ Windows.')
        return
      }
      setSyncingWin(true)
      setWinProgress(null)
      try {
        const curMachine = getOrCreateMachineIdentity()
        setMachineIdentity(curMachine)
        const target = targetOverride ?? getWindowsSyncTargetConfig(user.uid)
        const isUnified = target.mode === 'unified'

        invalidateApiCachePrefix('/api/storage/overview')
        const overview = await getStorageOverview()
        setActiveFiles(overview.files.map((f) => ({ ...f, isDeleted: false })))
        setTrashFiles(overview.trashFiles.map((f) => ({ ...f, isDeleted: true })))
        setFolders(overview.folders)
        setMachines(overview.machines)
        setQuota(overview.quota)

        if (overview.quota.quotaStatus === 'blocked' || overview.quota.usedPercent >= 95) {
          throw new Error('Kho đạt >= 95% giới hạn Free Tier Cloudflare. Đồng bộ đẩy lên bị chặn.')
        }

        const effectiveCanUpload =
          overview.quota.canUpload && hasFeaturePermission(user, 'storageUpload')
        const effectiveCanWinSync =
          overview.quota.canWindowsSync !== false &&
          hasFeaturePermission(user, 'windowsSync')

        const syncFolders = isUnified
          ? overview.folders
          : overview.folders.filter(
              (f) => (f.scope ?? 'manual') === 'sync' && f.machineId === curMachine.machineId,
            )
        const syncFiles = isUnified
          ? overview.files
          : overview.files.filter(
              (f) => (f.uploadScope ?? 'manual') === 'sync' && f.machineId === curMachine.machineId,
            )

        const ignorePatterns = getWindowsSyncIgnorePatterns(user.uid)
        const summary = await syncWithWindowsDirectory({
          handle,
          direction,
          folders: syncFolders,
          files: syncFiles,
          canWindowsSync: effectiveCanWinSync,
          canUpload: effectiveCanUpload,
          syncMode: target.mode,
          cloudFolderId: target.cloudFolderId,
          machineId: curMachine.machineId,
          machineName: curMachine.machineName,
          telegramThresholdBytes: overview.quota.telegramThresholdBytes,
          maxFileBytes: overview.quota.maxFileBytes,
          ignorePatterns,
          onProgress: (p) => setWinProgress(p),
        })

        appendWindowsSyncHistory(user.uid, {
          id: crypto.randomUUID(),
          userId: user.uid,
          userEmail: user.email ?? user.uid,
          direction,
          folderName: handle.name,
          downloaded: summary.downloaded,
          uploaded: summary.uploaded,
          foldersCreated: summary.foldersCreated,
          skipped: summary.skipped,
          errors: summary.errors,
          syncedAt: summary.syncedAt,
        })
        setSyncHistoryRefreshNonce((n) => n + 1)

        if (summary.uploaded > 0 || summary.foldersCreated > 0) {
          await loadStorageData(true)
        }

        if (!quiet) {
          if (summary.errors.length > 0) {
            toast.error(
              `Đồng bộ xong với ${summary.errors.length} lưu ý. Tải về: ${summary.downloaded} · Đẩy lên: ${summary.uploaded}`,
            )
          } else {
            toast.success(
              `Đồng bộ thành công! Kéo về: ${summary.downloaded} · Đẩy lên: ${summary.uploaded} · Thư mục mới: ${summary.foldersCreated}`,
            )
          }
        }
      } catch (err) {
        if (!quiet) {
          toast.error((err as Error).message || 'Đồng bộ Windows thất bại.')
        }
      } finally {
        setSyncingWin(false)
        setWinProgress(null)
      }
    },
    [syncingWin, user, loadStorageData],
  )

  return (
    <div className="w-full min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-5 animate-fade-in">
      <div className="flex w-full flex-col gap-5 pb-8">
        {/* Hidden multi-file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleUploadFiles(e.target.files)
          }
          e.target.value = ''
        }}
      />

      {/* Calm Drive Header */}
      <header className="glass-card-pro flex min-h-[54px] flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-hairline bg-canvas-soft/85 px-3.5 py-2.5 shadow-xs dark:border-gray-800 dark:bg-dark-elevated/85 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {activeTab === 'drive' && (
            <button
              type="button"
              aria-label="Mở menu thư mục"
              onClick={() => setMobileSidebarOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-body hover:bg-canvas-card lg:hidden dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <Menu size={17} />
            </button>
          )}

          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <HardDrive size={18} />
          </div>

          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate font-serif text-lg font-normal tracking-tight text-ink sm:text-xl dark:text-gray-100">
              Kho lưu trữ Cloudflare
            </h1>
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark"
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  quota.usedPercent >= 95
                    ? 'bg-error'
                    : quota.usedPercent >= 80
                      ? 'bg-amber-500'
                      : quota.backend === 'r2'
                        ? 'bg-accent-teal'
                        : 'bg-warning',
                )}
              />
              <span>{quota.backend === 'r2' ? 'R2' : 'D1'}</span>
            </span>
          </div>
        </div>

        {/* Calm Tab Switcher + Secondary Actions Menu */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="flex items-center rounded-xl border border-hairline bg-canvas/80 p-0.5 dark:border-gray-700 dark:bg-dark">
            <button
              type="button"
              onClick={() => switchTab('drive')}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition',
                activeTab === 'drive'
                  ? 'bg-primary/10 font-semibold text-primary'
                  : 'text-ink-muted hover:text-ink dark:text-gray-300 dark:hover:text-gray-100',
              )}
            >
              <HardDrive size={13} />
              <span>Drive</span>
            </button>
            <button
              type="button"
              onClick={() => switchTab('settings')}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition',
                activeTab === 'settings'
                  ? 'bg-primary/10 font-semibold text-primary'
                  : 'text-ink-muted hover:text-ink dark:text-gray-300 dark:hover:text-gray-100',
              )}
            >
              <Settings size={13} />
              <span className="hidden sm:inline">Cấu hình &amp; Đồng bộ</span>
              <span className="sm:hidden">Cấu hình</span>
            </button>
          </div>

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="Tùy chọn kho lưu trữ"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                {refreshing ? (
                  <Loader2 size={15} className="animate-spin text-primary" />
                ) : (
                  <MoreHorizontal size={16} />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[210px]">
              <DropdownMenuItem
                disabled={refreshing || loading}
                onSelect={() => void loadStorageData(true)}
              >
                <RefreshCw size={14} className={cn('text-ink-muted', refreshing && 'animate-spin')} />
                <span>Làm mới dữ liệu</span>
              </DropdownMenuItem>
              {activeTab === 'drive' && canUpload && quota.usedPercent < 95 && (
                <>
                  <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                    <UploadCloud size={14} className="text-ink-muted" />
                    <span>Tải tệp lên</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() =>
                      setCreateFolderSignal({ parentId: selectedFolderId, nonce: Date.now() })
                    }
                  >
                    <FolderPlus size={14} className="text-ink-muted" />
                    <span>Tạo thư mục mới</span>
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => switchTab(activeTab === 'drive' ? 'settings' : 'drive')}
              >
                {activeTab === 'drive' ? (
                  <>
                    <Settings size={14} className="text-ink-muted" />
                    <span>Cấu hình &amp; Đồng bộ</span>
                  </>
                ) : (
                  <>
                    <HardDrive size={14} className="text-ink-muted" />
                    <span>Quay về Drive</span>
                  </>
                )}
              </DropdownMenuItem>
              {activeTab === 'drive' && canUpload && viewCounts.trash > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-error data-[highlighted]:bg-error/10 data-[highlighted]:text-error"
                    onSelect={() => void handleEmptyTrash()}
                  >
                    <Trash2 size={14} />
                    <span>Dọn sạch thùng rác ({viewCounts.trash})...</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {/* Free Tier Quota Guardrail Banner (80% warning / 95% blocked) */}
      {(quota.quotaStatus === 'warn' || quota.quotaStatus === 'blocked' || quota.usedPercent >= 80) && (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-medium',
            quota.usedPercent >= 95 || quota.quotaStatus === 'blocked'
              ? 'border-error/50 bg-error/15 text-error'
              : 'border-amber-400/50 bg-amber-500/15 text-amber-700 dark:text-amber-300',
          )}
        >
          <span className="flex items-center gap-2">
            <AlertTriangle size={16} className="shrink-0" />
            {quota.usedPercent >= 95 || quota.quotaStatus === 'blocked'
              ? `Kho lưu trữ đã đạt ${quota.usedPercent}% (>=95%) giới hạn Free Tier (${quota.backend.toUpperCase()}). Thao tác tải lên đã bị chặn để tránh phát sinh phí.`
              : `Cảnh báo dung lượng: Kho lưu trữ đã dùng ${quota.usedPercent}% (${formatStorageBytes(quota.usedBytes)}/${formatStorageBytes(quota.limitBytes)}).`}
          </span>
        </div>
      )}

      {/* Body */}
      {activeTab === 'drive' ? (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
          <StorageSidebar
            activeView={activeView}
            selectedFolderId={selectedFolderId}
            storageScope={storageScope}
            selectedMachineId={selectedMachineId}
            currentMachineId={machineIdentity.machineId}
            currentMachineName={machineIdentity.machineName}
            machines={machines}
            folders={scopedFolders}
            expandedFolderIds={expandedFolderIds}
            quota={quota}
            canUpload={canUpload && quota.usedPercent < 95}
            counts={viewCounts}
            fileCountByFolder={fileCountByFolder}
            mobileOpen={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            onSelectScope={(nextScope, nextMid) => {
              userMutatedScopeRef.current = true
              setStorageScope(nextScope)
              useUserPrefsStore.getState().patchPrefs('storage', { storageScope: nextScope })
              setSelectedMachineId(nextMid ?? null)
              setSelectedFolderId(null)
              setActiveView('all')
            }}
            onMergeMachine={(mid, mname) => void handleMergeMachine(mid, mname)}
            onSelectView={handleSelectView}
            onToggleExpandFolder={handleToggleExpandFolder}
            onTriggerUpload={() => fileInputRef.current?.click()}
            onRequestCreateFolder={(parentId) =>
              setCreateFolderSignal({ parentId, nonce: Date.now() })
            }
            onRequestRenameFolder={(folder) =>
              setRenameFolderSignal({ folder, nonce: Date.now() })
            }
            onDeleteFolder={(folder) => void handleDeleteFolder(folder)}
            onDropFilesToFolder={(ids, targetId) => void handleMoveFiles(ids, targetId)}
            onOpenSettings={() => switchTab('settings')}
          />

          <StorageDriveView
            activeView={activeView}
            selectedFolderId={selectedFolderId}
            folders={scopedFolders}
            files={allCombinedFiles}
            loading={loading}
            quota={quota}
            canUpload={canUpload}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            uploadQueue={uploadQueue}
            onClearFinishedUploads={() =>
              setUploadQueue((prev) =>
                prev.filter((item) => item.status === 'uploading' || item.status === 'compressing'),
              )
            }
            downloadingIds={downloadingIds}
            zipProgress={zipProgress}
            onSelectFolder={(folderId) => {
              setActiveView('all')
              setSelectedFolderId(folderId)
            }}
            onUploadFiles={(picked) => void handleUploadFiles(picked)}
            onTriggerUploadPicker={() => fileInputRef.current?.click()}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onDownloadFolderZip={(folder) => void handleDownloadFolderZip(folder)}
            onPreviewFile={(file) => void handlePreviewFile(file)}
            onDownloadFile={(file) => void handleDownloadFile(file)}
            onDownloadFilesZip={(picked) => void handleDownloadFilesZip(picked)}
            onToggleStarFile={(file) => void handleToggleStarFile(file)}
            onRenameFile={handleRenameFile}
            onMoveFiles={handleMoveFiles}
            onTrashOrDeleteFile={handleTrashOrDeleteFile}
            onRestoreFile={handleRestoreFile}
            onBatchAction={handleBatchAction}
            onBatchDeleteItems={handleBatchDeleteItems}
            onEmptyTrash={handleEmptyTrash}
            externalCreateFolderModalSignal={createFolderSignal}
            externalRenameFolderModal={renameFolderSignal}
          />
        </div>
      ) : (
        <StorageSettingsTab
          user={user}
          quota={quota}
          folders={folders}
          machines={machines}
          canUpload={canUpload}
          canWindowsSync={canWindowsSync}
          compressionConfig={compressionConfig}
          sessionAutoCompress={sessionAutoCompress}
          onSessionAutoCompressChange={setSessionAutoCompress}
          onCompressionConfigSaved={(saved) => {
            setCompressionConfig(saved)
            setSessionAutoCompress(saved.autoCompress)
          }}
          onRunWindowsSync={runWindowsSync}
          onMergeMachine={(mid, mname) => void handleMergeMachine(mid, mname)}
          syncingWin={syncingWin}
          winProgress={winProgress}
          syncHistoryRefreshNonce={syncHistoryRefreshNonce}
          onDriveUpdated={() => loadStorageData(true)}
        />
      )}

      {/* Preview Modal (Rich Multi-Format Preview) */}
      <Dialog
        open={Boolean(previewState.file && previewState.kind)}
        onOpenChange={(open) => {
          if (!open) closePreviewModal()
        }}
      >
        <DialogContent
          size="5xl"
          hideCloseButton
          overlayClassName="bg-black/70 backdrop-blur-xs"
          className="max-h-[92vh]"
        >
          {previewState.file && previewState.kind && (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3 dark:border-gray-800">
                <div className="min-w-0">
                  <DialogTitle className="truncate font-sans text-sm font-semibold text-ink dark:text-gray-100">
                    {previewState.file.fileName}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-ink-muted">
                    {formatStorageBytes(previewState.file.sizeBytes)} ·{' '}
                    {quota.backend === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'}
                    {previewState.truncated ? ' · Đã rút gọn để xem nhanh' : ''}
                  </DialogDescription>
                </div>
              <div className="flex items-center gap-2">
                {previewState.kind === 'text' && previewState.textContent != null && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(previewState.textContent ?? '')
                        .then(() => toast.success('Đã chép nội dung'))
                        .catch(() => toast.error('Không thể sao chép'))
                    }}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-hairline px-3 py-1.5 text-xs font-medium text-ink transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:text-gray-200"
                  >
                    <Copy size={14} />
                    <span>Copy</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => previewState.file && void handleDownloadFile(previewState.file)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition hover:bg-primary-hover"
                >
                  <Download size={14} />
                  <span>Tải xuống</span>
                </button>
                <button
                  type="button"
                  aria-label="Đóng xem trước"
                  onClick={closePreviewModal}
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="flex min-h-[300px] flex-1 flex-col items-center justify-center overflow-auto bg-black/10 p-3 dark:bg-black/40">
              {previewState.loading ? (
                <div className="flex items-center gap-2 text-sm text-white/80">
                  <Loader2 size={18} className="animate-spin" />
                  <span>Đang tải xem trước...</span>
                </div>
              ) : previewState.kind === 'image' && previewState.url ? (
                <img
                  src={previewState.url}
                  alt={previewState.file.fileName}
                  className="max-h-[75vh] max-w-full rounded-lg object-contain shadow-md"
                />
              ) : previewState.kind === 'pdf' && previewState.url ? (
                <iframe
                  src={previewState.url}
                  title={previewState.file.fileName}
                  referrerPolicy="no-referrer"
                  className="h-[75dvh] w-full rounded-lg border border-hairline bg-white dark:border-gray-800"
                />
              ) : previewState.kind === 'video' && previewState.url ? (
                <video
                  controls
                  playsInline
                  src={previewState.url}
                  className="max-h-[75vh] max-w-full rounded-lg bg-black shadow-md"
                />
              ) : previewState.kind === 'audio' && previewState.url ? (
                <div className="w-full max-w-md rounded-2xl border border-hairline bg-canvas p-6 text-center shadow-md dark:border-gray-800 dark:bg-dark-elevated">
                  <p className="mb-3 truncate text-sm font-semibold text-ink dark:text-gray-100">
                    {previewState.file.fileName}
                  </p>
                  <audio controls src={previewState.url} className="w-full" />
                </div>
              ) : previewState.kind === 'text' ? (
                <pre className="h-[72vh] w-full overflow-auto whitespace-pre-wrap break-words rounded-xl border border-hairline bg-canvas p-4 font-mono text-xs leading-relaxed text-ink dark:border-gray-800 dark:bg-dark dark:text-gray-100">
                  {previewState.textContent || '(Tệp trống)'}
                </pre>
              ) : previewState.kind === 'csv' && previewState.csvRows ? (
                <div className="h-[72vh] w-full overflow-auto rounded-xl border border-hairline bg-canvas dark:border-gray-800 dark:bg-dark">
                  <table className="w-full border-collapse text-left text-xs">
                    <tbody>
                      {previewState.csvRows.map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={cn(
                            'border-b border-hairline/60 dark:border-gray-800',
                            rIdx === 0 && 'bg-canvas-soft font-semibold dark:bg-dark-elevated',
                          )}
                        >
                          <td className="select-none border-r border-hairline/60 px-2 py-1.5 font-mono text-[10px] text-ink-muted dark:border-gray-800">
                            {rIdx + 1}
                          </td>
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="max-w-[260px] truncate border-r border-hairline/50 px-2.5 py-1.5 text-ink dark:border-gray-800 dark:text-gray-200"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : previewState.kind === 'xlsx' && previewState.officeData ? (
                <div className="flex h-[74vh] w-full flex-col gap-2">
                  {previewState.officeData.sheets.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      {previewState.officeData.sheets.map((sheet, idx) => (
                        <button
                          key={`${sheet.name}-${idx}`}
                          type="button"
                          onClick={() =>
                            setPreviewState((prev) => ({ ...prev, activeSheetIdx: idx }))
                          }
                          className={cn(
                            'rounded-lg px-3 py-1.5 text-xs font-medium transition',
                            (previewState.activeSheetIdx ?? 0) === idx
                              ? 'bg-primary text-white shadow-xs'
                              : 'border border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-800 dark:bg-dark dark:text-gray-300',
                          )}
                        >
                          {sheet.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const sheet =
                      previewState.officeData.sheets[previewState.activeSheetIdx ?? 0] ??
                      previewState.officeData.sheets[0]
                    if (!sheet || sheet.rows.length === 0) {
                      return (
                        <div className="flex flex-1 items-center justify-center rounded-xl border border-hairline bg-canvas text-xs text-ink-muted dark:border-gray-800 dark:bg-dark">
                          Sheet trống.
                        </div>
                      )
                    }
                    return (
                      <div className="flex-1 overflow-auto rounded-xl border border-hairline bg-canvas dark:border-gray-800 dark:bg-dark">
                        <table className="w-full border-collapse text-left text-xs">
                          <tbody>
                            {sheet.rows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={cn(
                                  'border-b border-hairline/60 dark:border-gray-800',
                                  rIdx === 0 && 'bg-canvas-soft font-semibold dark:bg-dark-elevated',
                                )}
                              >
                                <td className="select-none border-r border-hairline/60 px-2 py-1.5 font-mono text-[10px] text-ink-muted dark:border-gray-800">
                                  {rIdx + 1}
                                </td>
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="max-w-[260px] truncate border-r border-hairline/50 px-2.5 py-1.5 text-ink dark:border-gray-800 dark:text-gray-200"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  })()}
                </div>
              ) : previewState.kind === 'docx' && previewState.officeData ? (
                <div className="h-[72vh] w-full max-w-3xl overflow-auto rounded-xl border border-hairline bg-canvas p-6 shadow-sm dark:border-gray-800 dark:bg-dark">
                  {previewState.officeData.paragraphs.length === 0 ? (
                    <p className="text-xs text-ink-muted">Tài liệu không có đoạn văn bản.</p>
                  ) : (
                    <div className="space-y-3 text-sm leading-relaxed text-ink dark:text-gray-100">
                      {previewState.officeData.paragraphs.map((p, idx) => (
                        <p key={idx} className="whitespace-pre-wrap break-words">
                          {p}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-ink-muted">Không có dữ liệu xem trước.</p>
              )}
            </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      </div>
    </div>
  )
}
