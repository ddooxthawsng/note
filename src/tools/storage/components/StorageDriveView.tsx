import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { Portal } from '@/shared/ui'
import { formatDateTime } from '@/shared/utils/format'
import DriveDetailsDrawer from './DriveDetailsDrawer'
import DriveModals from './DriveModals'
import FileActionDropdown from './FileActionDropdown'
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  ChevronRight,
  Cloud,
  Download,
  Edit3,
  Eye,
  File as FileIcon,
  FileArchive,
  FileCode2,
  FileImage,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Info,
  LayoutGrid,
  List as ListIcon,
  Loader2,
  Lock,
  MoreVertical,
  Music,
  RotateCcw,
  Rows3,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { getFileDownloadUrl } from '@/shared/lib/apiClient'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import {
  formatStorageBytes,
  isPreviewableStorageFile,
  type BatchZipProgress,
} from '../storageService'
import {
  computeRangeSelection,
  normalizeSelectionRect,
  rectsIntersect,
  type NormalizedRect,
} from '../selectionUtils'
import type {
  BatchStorageAction,
  StorageDriveViewMode,
  StorageFile,
  StorageFolder,
  StorageQuota,
  StorageSortDir,
  StorageSortField,
  StorageUploadItem,
  StorageViewLayout,
} from '../types'

const VIEW_LAYOUT_STORAGE_KEY = 'tool_storage_view_layout'

function readInitialViewLayout(): StorageViewLayout {
  try {
    const raw = localStorage.getItem(VIEW_LAYOUT_STORAGE_KEY)
    if (raw === 'grid' || raw === 'compact' || raw === 'list') {
      return raw
    }
  } catch {
    // Ignore storage access errors
  }
  return 'compact'
}

interface StorageDriveViewProps {
  activeView: StorageDriveViewMode
  selectedFolderId: string | null
  folders: StorageFolder[]
  files: StorageFile[]
  loading: boolean
  quota: StorageQuota
  canUpload: boolean
  searchQuery: string
  onSearchChange: (q: string) => void
  uploadQueue: StorageUploadItem[]
  onClearFinishedUploads: () => void
  downloadingIds: Set<string>
  zipProgress?: BatchZipProgress | null
  onSelectFolder: (folderId: string | null) => void
  onUploadFiles: (files: FileList | File[]) => void
  onTriggerUploadPicker: () => void
  onCreateFolder: (name: string, parentId: string | null) => Promise<void>
  onRenameFolder: (folder: StorageFolder, nextName: string) => Promise<void>
  onDeleteFolder: (folder: StorageFolder) => Promise<void>
  onDownloadFolderZip?: (folder: StorageFolder) => void
  onPreviewFile: (file: StorageFile) => void
  onDownloadFile: (file: StorageFile) => void
  onDownloadFilesZip?: (files: StorageFile[]) => void
  onToggleStarFile: (file: StorageFile) => void
  onRenameFile: (file: StorageFile, nextName: string) => Promise<void>
  onMoveFiles: (ids: string[], targetFolderId: string | null) => Promise<void>
  onTrashOrDeleteFile: (file: StorageFile, permanent: boolean) => Promise<void>
  onRestoreFile: (file: StorageFile) => Promise<void>
  onBatchAction: (ids: string[], action: BatchStorageAction, folderId?: string | null) => Promise<void>
  onBatchDeleteItems: (folderIds: string[], fileIds: string[]) => Promise<void>
  onEmptyTrash: () => Promise<void>
  externalCreateFolderModalSignal?: { parentId: string | null; nonce: number } | null
  externalRenameFolderModal?: { folder: StorageFolder; nonce: number } | null
}

function getFileMimeIcon(file: StorageFile, size = 18) {
  const mime = (file.mimeType || '').toLowerCase()
  const name = file.fileName.toLowerCase()

  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/.test(name)) {
    return <FileImage size={size} className="text-accent-teal shrink-0" />
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return <FileText size={size} className="text-error shrink-0" />
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mkv|mov|avi)$/.test(name)) {
    return <Film size={size} className="text-primary shrink-0" />
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|flac|m4a)$/.test(name)) {
    return <Music size={size} className="text-accent-amber shrink-0" />
  }
  if (/\.(zip|rar|7z|tar|gz|bz2)$/.test(name) || mime.includes('zip') || mime.includes('archive')) {
    return <FileArchive size={size} className="text-warning shrink-0" />
  }
  if (
    mime.startsWith('text/') ||
    /\.(ts|tsx|js|jsx|json|md|py|rs|ps1|sh|css|html|yml|yaml|sql)$/.test(name)
  ) {
    return <FileCode2 size={size} className="text-primary shrink-0" />
  }
  return <FileIcon size={size} className="text-ink-muted shrink-0" />
}

function getSquooshBadge(file: StorageFile): { savedPercent: number; savedBytes: number } | null {
  if (!file.compressedFromBytes || file.compressedFromBytes <= file.sizeBytes) return null
  const savedBytes = file.compressedFromBytes - file.sizeBytes
  const savedPercent = Math.max(1, Math.round((savedBytes / file.compressedFromBytes) * 100))
  return { savedPercent, savedBytes }
}

interface FlatFolderRow {
  folder: StorageFolder
  depth: number
}

export default function StorageDriveView({
  activeView,
  selectedFolderId,
  folders,
  files,
  loading,
  quota,
  canUpload,
  searchQuery,
  onSearchChange,
  uploadQueue,
  onClearFinishedUploads,
  downloadingIds,
  zipProgress,
  onSelectFolder,
  onUploadFiles,
  onTriggerUploadPicker,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDownloadFolderZip,
  onPreviewFile,
  onDownloadFile,
  onDownloadFilesZip,
  onToggleStarFile,
  onRenameFile,
  onMoveFiles,
  onTrashOrDeleteFile,
  onRestoreFile,
  onBatchAction,
  onBatchDeleteItems,
  onEmptyTrash,
  externalCreateFolderModalSignal,
  externalRenameFolderModal,
}: StorageDriveViewProps) {
  const [viewLayout, setViewLayout] = useState<StorageViewLayout>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.viewLayout
    if (remote === 'grid' || remote === 'compact' || remote === 'list') return remote
    return readInitialViewLayout()
  })
  const [sortField, setSortField] = useState<StorageSortField>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.sortField
    return (remote === 'name' || remote === 'sizeBytes' || remote === 'updatedAt' ? remote : 'updatedAt')
  })
  const [sortDir, setSortDir] = useState<StorageSortDir>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.sortDir
    return remote === 'asc' || remote === 'desc' ? remote : 'desc'
  })
  const remoteStoragePrefs = useUserPrefsStore((s) => s.prefs.storage)

  useEffect(() => {
    if (!remoteStoragePrefs) return
    if (
      remoteStoragePrefs.viewLayout === 'grid' ||
      remoteStoragePrefs.viewLayout === 'compact' ||
      remoteStoragePrefs.viewLayout === 'list'
    ) {
      setViewLayout(remoteStoragePrefs.viewLayout)
      try { localStorage.setItem(VIEW_LAYOUT_STORAGE_KEY, remoteStoragePrefs.viewLayout) } catch {}
    }
    if (
      remoteStoragePrefs.sortField === 'name' ||
      remoteStoragePrefs.sortField === 'sizeBytes' ||
      remoteStoragePrefs.sortField === 'updatedAt'
    ) {
      setSortField(remoteStoragePrefs.sortField)
    }
    if (remoteStoragePrefs.sortDir === 'asc' || remoteStoragePrefs.sortDir === 'desc') {
      setSortDir(remoteStoragePrefs.sortDir)
    }
  }, [remoteStoragePrefs])

  function updateViewLayout(next: StorageViewLayout) {
    setViewLayout(next)
    try { localStorage.setItem(VIEW_LAYOUT_STORAGE_KEY, next) } catch {}
    useUserPrefsStore.getState().patchPrefs('storage', { viewLayout: next })
  }

  function updateSortField(next: StorageSortField) {
    setSortField(next)
    useUserPrefsStore.getState().patchPrefs('storage', { sortField: next })
  }

  function toggleSortDir() {
    setSortDir((d) => {
      const next: StorageSortDir = d === 'asc' ? 'desc' : 'asc'
      useUserPrefsStore.getState().patchPrefs('storage', { sortDir: next })
      return next
    })
  }
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [marqueeRect, setMarqueeRect] = useState<NormalizedRect | null>(null)
  const [detailsFile, setDetailsFile] = useState<StorageFile | null>(null)
  const [openMenu, setOpenMenu] = useState<{ fileId: string; anchorEl: HTMLElement } | null>(null)
  const [draggingExternal, setDraggingExternal] = useState(false)
  const [dragTargetFolderId, setDragTargetFolderId] = useState<string | null>(null)
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set())

  const lastAnchorKeyRef = useRef<string | null>(null)
  const selectionAreaRef = useRef<HTMLDivElement | null>(null)
  const suppressNextClickRef = useRef(false)

  // Inline modals (Create Folder, Rename Folder, Rename File, Move Files)
  const [createFolderModal, setCreateFolderModal] = useState<{
    open: boolean
    parentId: string | null
    name: string
    submitting: boolean
  }>({ open: false, parentId: null, name: '', submitting: false })

  const [renameFolderModal, setRenameFolderModal] = useState<{
    folder: StorageFolder | null
    name: string
    submitting: boolean
  }>({ folder: null, name: '', submitting: false })

  const [renameFileModal, setRenameFileModal] = useState<{
    file: StorageFile | null
    name: string
    submitting: boolean
  }>({ file: null, name: '', submitting: false })

  const [moveModal, setMoveModal] = useState<{
    ids: string[]
    title: string
    targetFolderId: string | null
    submitting: boolean
  }>({ ids: [], title: '', targetFolderId: null, submitting: false })

  const dragCounterRef = useRef(0)

  useEffect(() => {
    setSelectedKeys(new Set())
    lastAnchorKeyRef.current = null
    setOpenMenu(null)
  }, [activeView, selectedFolderId])

  useEffect(() => {
    if (!detailsFile) return
    const latest = files.find((f) => f.id === detailsFile.id)
    if (latest) setDetailsFile(latest)
    else setDetailsFile(null)
  }, [files, detailsFile])

  useEffect(() => {
    if (externalCreateFolderModalSignal) {
      setCreateFolderModal({
        open: true,
        parentId: externalCreateFolderModalSignal.parentId,
        name: '',
        submitting: false,
      })
    }
  }, [externalCreateFolderModalSignal])

  useEffect(() => {
    if (externalRenameFolderModal) {
      setRenameFolderModal({
        folder: externalRenameFolderModal.folder,
        name: externalRenameFolderModal.folder.name,
        submitting: false,
      })
    }
  }, [externalRenameFolderModal])

  const folderById = useMemo(() => {
    const map = new Map<string, StorageFolder>()
    for (const f of folders) map.set(f.id, f)
    return map
  }, [folders])

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, StorageFolder[]>()
    for (const f of folders) {
      const key = f.parentId && folderById.has(f.parentId) ? f.parentId : null
      const list = map.get(key) ?? []
      list.push(f)
      map.set(key, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    }
    return map
  }, [folders, folderById])

  const allFlatFolders = useMemo<FlatFolderRow[]>(() => {
    const rows: FlatFolderRow[] = []
    const visited = new Set<string>()
    const walk = (parentId: string | null, depth: number) => {
      const children = childrenByParent.get(parentId) ?? []
      for (const child of children) {
        if (visited.has(child.id)) continue
        visited.add(child.id)
        rows.push({ folder: child, depth })
        walk(child.id, depth + 1)
      }
    }
    walk(null, 0)
    return rows
  }, [childrenByParent])

  const activeBreadcrumb = useMemo(() => {
    const chain: StorageFolder[] = []
    const visited = new Set<string>()
    let cursorId = selectedFolderId
    while (cursorId && !visited.has(cursorId)) {
      visited.add(cursorId)
      const folder = folderById.get(cursorId)
      if (!folder) break
      chain.unshift(folder)
      cursorId = folder.parentId
    }
    return chain
  }, [selectedFolderId, folderById])

  const childFoldersHere = useMemo(() => {
    if (activeView !== 'all' || searchQuery.trim().length > 0) return []
    return childrenByParent.get(selectedFolderId) ?? []
  }, [activeView, searchQuery, childrenByParent, selectedFolderId])

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = files.filter((file) => {
      if (activeView === 'trash') {
        if (!file.isDeleted) return false
      } else {
        if (file.isDeleted) return false
        if (activeView === 'starred' && !file.isStarred) return false
        if (activeView === 'all' && !q) {
          if (selectedFolderId !== null) {
            if (file.folderId !== selectedFolderId) return false
          } else {
            if (file.folderId !== null) return false
          }
        }
      }
      if (!q) return true
      return (
        file.fileName.toLowerCase().includes(q) ||
        file.mimeType.toLowerCase().includes(q) ||
        file.sourceType.toLowerCase().includes(q)
      )
    })

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0
      if (sortField === 'name') {
        cmp = a.fileName.localeCompare(b.fileName, 'vi')
      } else if (sortField === 'sizeBytes') {
        cmp = a.sizeBytes - b.sizeBytes
      } else {
        cmp = a.updatedAt - b.updatedAt
      }
      return sortDir === 'asc' ? cmp : -cmp
    })

    if (activeView === 'recent' && !q) {
      return sorted.slice(0, 50)
    }
    return sorted
  }, [files, activeView, selectedFolderId, searchQuery, sortField, sortDir])

  const orderedSelectKeys = useMemo(
    () => [
      ...childFoldersHere.map((f) => `folder:${f.id}`),
      ...visibleFiles.map((f) => `file:${f.id}`),
    ],
    [childFoldersHere, visibleFiles],
  )

  const selectedFolderIds = useMemo(
    () => childFoldersHere.filter((f) => selectedKeys.has(`folder:${f.id}`)).map((f) => f.id),
    [childFoldersHere, selectedKeys],
  )

  const selectedFileIds = useMemo(
    () => visibleFiles.filter((f) => selectedKeys.has(`file:${f.id}`)).map((f) => f.id),
    [visibleFiles, selectedKeys],
  )

  const totalSelectedCount = selectedFolderIds.length + selectedFileIds.length
  const allVisibleSelected =
    orderedSelectKeys.length > 0 && orderedSelectKeys.every((k) => selectedKeys.has(k))

  function clearSelection() {
    setSelectedKeys(new Set())
    lastAnchorKeyRef.current = null
  }

  function selectByKey(
    key: string,
    e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  ) {
    if (e?.shiftKey) {
      if (typeof window !== 'undefined') {
        window.getSelection()?.removeAllRanges()
      }
      setSelectedKeys((prev) =>
        computeRangeSelection(orderedSelectKeys, lastAnchorKeyRef.current, key, prev, true),
      )
      return
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    lastAnchorKeyRef.current = key
  }

  function toggleSelectAll() {
    if (allVisibleSelected) {
      clearSelection()
    } else {
      setSelectedKeys(new Set(orderedSelectKeys))
    }
  }

  useEffect(() => {
    const anyModalOpen =
      createFolderModal.open ||
      Boolean(renameFolderModal.folder) ||
      Boolean(renameFileModal.file) ||
      moveModal.ids.length > 0
    if (anyModalOpen) return

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }

      if (e.key === 'Escape' && totalSelectedCount > 0) {
        clearSelection()
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && orderedSelectKeys.length > 0) {
        e.preventDefault()
        setSelectedKeys(new Set(orderedSelectKeys))
        return
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && canUpload && totalSelectedCount > 0) {
        e.preventDefault()
        if (activeView === 'trash') {
          if (selectedFileIds.length > 0) {
            void onBatchAction(selectedFileIds, 'delete')
            clearSelection()
          }
          return
        }
        if (selectedFolderIds.length > 0) {
          void onBatchDeleteItems(selectedFolderIds, selectedFileIds)
          clearSelection()
        } else if (selectedFileIds.length > 0) {
          void onBatchAction(selectedFileIds, 'trash')
          clearSelection()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    activeView,
    canUpload,
    createFolderModal.open,
    moveModal.ids.length,
    onBatchAction,
    onBatchDeleteItems,
    orderedSelectKeys,
    renameFileModal.file,
    renameFolderModal.folder,
    selectedFileIds,
    selectedFolderIds,
    totalSelectedCount,
  ])

  function handleSelectionMouseDown(e: ReactMouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    const anyModalOpen =
      createFolderModal.open ||
      Boolean(renameFolderModal.folder) ||
      Boolean(renameFileModal.file) ||
      moveModal.ids.length > 0
    if (anyModalOpen) return

    const target = e.target as HTMLElement | null
    if (
      target?.closest(
        'button, a, input, select, textarea, [role="menu"], [draggable="true"]',
      )
    ) {
      return
    }

    const startX = e.clientX
    const startY = e.clientY
    const additive = e.ctrlKey || e.metaKey || e.shiftKey
    const baseSelection = new Set(selectedKeys)
    let didDrag = false
    let rafId: number | null = null

    let cachedRects: Array<{ key: string; rect: DOMRect }> | null = null
    const ensureCachedRects = () => {
      if (cachedRects) return cachedRects
      const container = selectionAreaRef.current
      if (!container) return []
      const nodes = container.querySelectorAll<HTMLElement>('[data-select-key]')
      const list: Array<{ key: string; rect: DOMRect }> = []
      nodes.forEach((node) => {
        const key = node.dataset.selectKey
        if (key) list.push({ key, rect: node.getBoundingClientRect() })
      })
      cachedRects = list
      return list
    }

    const updateHitKeys = (rect: NormalizedRect) => {
      const hit = new Set<string>(additive ? baseSelection : [])
      const items = ensureCachedRects()
      for (let i = 0; i < items.length; i += 1) {
        if (rectsIntersect(rect, items[i].rect)) {
          hit.add(items[i].key)
        }
      }
      setSelectedKeys(hit)
    }

    const handleMouseMove = (moveEvent: globalThis.MouseEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      if (!didDrag && Math.hypot(dx, dy) < 6) return
      if (!didDrag) {
        didDrag = true
        window.getSelection()?.removeAllRanges()
      }
      const rect = normalizeSelectionRect(startX, startY, moveEvent.clientX, moveEvent.clientY)
      setMarqueeRect(rect)
      if (rafId !== null) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        updateHitKeys(rect)
        rafId = null
      })
    }

    const handleMouseUp = (upEvent: globalThis.MouseEvent) => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      if (rafId !== null) cancelAnimationFrame(rafId)
      setMarqueeRect(null)
      if (didDrag) {
        const finalRect = normalizeSelectionRect(startX, startY, upEvent.clientX, upEvent.clientY)
        updateHitKeys(finalRect)
        suppressNextClickRef.current = true
        requestAnimationFrame(() => {
          suppressNextClickRef.current = false
        })
      }
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  function getFolderPathLabel(folderId: string | null): string {
    if (!folderId) return 'Kho của tôi'
    const parts: string[] = []
    const visited = new Set<string>()
    let cursor: string | null = folderId
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor)
      const folder = folderById.get(cursor)
      if (!folder) break
      parts.unshift(folder.name)
      cursor = folder.parentId
    }
    return parts.length > 0 ? `Kho của tôi / ${parts.join(' / ')}` : 'Kho của tôi'
  }

  function handleWorkspaceDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!canUpload || activeView === 'trash') return
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragCounterRef.current += 1
    setDraggingExternal(true)
  }

  function handleWorkspaceDragOver(e: DragEvent<HTMLDivElement>) {
    if (!canUpload || activeView === 'trash') return
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  function handleWorkspaceDragLeave(e: DragEvent<HTMLDivElement>) {
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setDraggingExternal(false)
    }
  }

  function handleWorkspaceDrop(e: DragEvent<HTMLDivElement>) {
    dragCounterRef.current = 0
    setDraggingExternal(false)
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    if (!canUpload || activeView === 'trash') return
    if (e.dataTransfer.files?.length) {
      e.preventDefault()
      onUploadFiles(e.dataTransfer.files)
    }
  }

  function handleFileDragStart(e: DragEvent<HTMLElement>, file: StorageFile) {
    if (!canUpload || activeView === 'trash') return
    const idsToMove = selectedKeys.has(`file:${file.id}`) ? selectedFileIds : [file.id]
    e.dataTransfer.setData('application/x-storage-file-ids', JSON.stringify(idsToMove))
    e.dataTransfer.effectAllowed = 'move'
  }

  function handleFolderCardDragOver(e: DragEvent<HTMLElement>, folderId: string) {
    if (!canUpload) return
    if (!e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragTargetFolderId(folderId)
  }

  function handleFolderCardDrop(e: DragEvent<HTMLElement>, folderId: string) {
    setDragTargetFolderId(null)
    if (!canUpload) return
    const rawIds = e.dataTransfer.getData('application/x-storage-file-ids')
    if (!rawIds) return
    e.preventDefault()
    e.stopPropagation()
    try {
      const ids = JSON.parse(rawIds) as string[]
      if (Array.isArray(ids) && ids.length > 0) {
        void onMoveFiles(ids, folderId)
      }
    } catch {
      // Ignore invalid payload
    }
  }

  async function submitCreateFolder() {
    const trimmed = createFolderModal.name.trim()
    if (!trimmed) return
    setCreateFolderModal((s) => ({ ...s, submitting: true }))
    try {
      await onCreateFolder(trimmed, createFolderModal.parentId)
      setCreateFolderModal({ open: false, parentId: null, name: '', submitting: false })
    } finally {
      setCreateFolderModal((s) => ({ ...s, submitting: false }))
    }
  }

  async function submitRenameFolder() {
    if (!renameFolderModal.folder) return
    const trimmed = renameFolderModal.name.trim()
    if (!trimmed || trimmed === renameFolderModal.folder.name) {
      setRenameFolderModal({ folder: null, name: '', submitting: false })
      return
    }
    setRenameFolderModal((s) => ({ ...s, submitting: true }))
    try {
      await onRenameFolder(renameFolderModal.folder, trimmed)
      setRenameFolderModal({ folder: null, name: '', submitting: false })
    } finally {
      setRenameFolderModal((s) => ({ ...s, submitting: false }))
    }
  }

  async function submitRenameFile() {
    if (!renameFileModal.file) return
    const trimmed = renameFileModal.name.trim()
    if (!trimmed || trimmed === renameFileModal.file.fileName) {
      setRenameFileModal({ file: null, name: '', submitting: false })
      return
    }
    setRenameFileModal((s) => ({ ...s, submitting: true }))
    try {
      await onRenameFile(renameFileModal.file, trimmed)
      setRenameFileModal({ file: null, name: '', submitting: false })
    } finally {
      setRenameFileModal((s) => ({ ...s, submitting: false }))
    }
  }

  async function submitMoveFiles() {
    if (moveModal.ids.length === 0) return
    setMoveModal((s) => ({ ...s, submitting: true }))
    try {
      await onMoveFiles(moveModal.ids, moveModal.targetFolderId)
      clearSelection()
      setMoveModal({ ids: [], title: '', targetFolderId: null, submitting: false })
    } finally {
      setMoveModal((s) => ({ ...s, submitting: false }))
    }
  }

  function handleBatchDownload() {
    const picked = visibleFiles.filter((f) => selectedKeys.has(`file:${f.id}`))
    if (picked.length === 0) return
    if (picked.length === 1) {
      onDownloadFile(picked[0])
      return
    }
    if (onDownloadFilesZip) {
      onDownloadFilesZip(picked)
    } else {
      onDownloadFile(picked[0])
    }
  }

  const viewTitleMap: Record<StorageDriveViewMode, string> = {
    all: 'Kho của tôi',
    recent: 'Gần đây',
    starred: 'Gắn sao',
    trash: 'Thùng rác',
  }

  return (
    <div
      className="relative flex min-w-0 flex-1 flex-col gap-4"
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
    >
      {/* Full-View External Drop Overlay */}
      {draggingExternal && canUpload && activeView !== 'trash' && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-primary/15 backdrop-blur-xs">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-primary bg-canvas/95 px-10 py-8 text-center shadow-2xl dark:bg-dark-elevated/95">
            <UploadCloud size={44} className="text-primary animate-bounce" />
            <div className="text-lg font-semibold text-ink dark:text-gray-100">
              Thả tệp vào đây để tải lên
            </div>
            <div className="text-xs text-ink-muted">
              Lưu vào:{' '}
              <strong>
                {activeView === 'all' && selectedFolderId
                  ? folderById.get(selectedFolderId)?.name ?? 'Thư mục'
                  : 'Kho của tôi'}
              </strong>{' '}
              · Tối đa {formatStorageBytes(quota.maxFileBytes)}/tệp
            </div>
          </div>
        </div>
      )}

      {/* Top Drive Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-hairline bg-canvas-soft/85 p-3.5 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/85">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {/* Breadcrumbs or Section Title */}
          <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Breadcrumb">
            {activeView === 'all' ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectFolder(null)}
                  className={cn(
                    'rounded-lg px-2 py-1 transition hover:bg-canvas-card dark:hover:bg-dark',
                    selectedFolderId === null
                      ? 'font-semibold text-primary'
                      : 'text-ink-muted',
                  )}
                >
                  Kho của tôi
                </button>
                {activeBreadcrumb.map((folder, index) => {
                  const isLast = index === activeBreadcrumb.length - 1
                  return (
                    <div key={folder.id} className="flex items-center gap-1">
                      <ChevronRight size={14} className="text-ink-muted" />
                      <button
                        type="button"
                        onClick={() => onSelectFolder(folder.id)}
                        className={cn(
                          'rounded-lg px-2 py-1 transition hover:bg-canvas-card dark:hover:bg-dark',
                          isLast ? 'font-semibold text-primary' : 'text-ink-muted',
                        )}
                      >
                        {folder.name}
                      </button>
                    </div>
                  )
                })}
              </>
            ) : (
              <div className="px-2 py-1 font-serif text-lg text-ink dark:text-gray-100">
                {viewTitleMap[activeView]}
              </div>
            )}
          </nav>

          {/* Search + Sort + View Toggle + Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-none">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Tìm trong Drive..."
                className="min-h-[40px] w-full rounded-xl border border-hairline bg-canvas pl-9 pr-8 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Xóa tìm kiếm"
                  onClick={() => onSearchChange('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-muted hover:text-ink dark:hover:text-gray-100"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Sort Selector */}
            <div className="flex items-center gap-1 rounded-xl border border-hairline bg-canvas p-1 dark:border-gray-700 dark:bg-dark">
              <CustomSelect
                ariaLabel="Sắp xếp theo"
                size="sm"
                value={sortField}
                onChange={(val) => updateSortField(val as StorageSortField)}
                options={[
                  { value: 'updatedAt', label: 'Mới nhất' },
                  { value: 'name', label: 'Tên A-Z' },
                  { value: 'sizeBytes', label: 'Dung lượng' },
                ]}
                className="border-0 bg-transparent dark:bg-transparent"
              />
              <button
                type="button"
                title={sortDir === 'asc' ? 'Tăng dần' : 'Giảm dần'}
                onClick={toggleSortDir}
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100"
              >
                {sortDir === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
              </button>
            </div>

            {/* Grid / Compact / List Toggle */}
            <div className="flex items-center rounded-xl border border-hairline bg-canvas p-1 dark:border-gray-700 dark:bg-dark">
              <button
                type="button"
                title="Dạng lưới"
                aria-label="Dạng lưới"
                onClick={() => updateViewLayout('grid')}
                className={cn(
                  'rounded-lg p-1.5 transition',
                  viewLayout === 'grid'
                    ? 'bg-primary/15 text-primary'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-100',
                )}
              >
                <LayoutGrid size={15} />
              </button>
              <button
                type="button"
                title="Thu gọn"
                aria-label="Thu gọn"
                onClick={() => updateViewLayout('compact')}
                className={cn(
                  'rounded-lg p-1.5 transition',
                  viewLayout === 'compact'
                    ? 'bg-primary/15 text-primary'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-100',
                )}
              >
                <Rows3 size={15} />
              </button>
              <button
                type="button"
                title="Danh sách chi tiết"
                aria-label="Danh sách chi tiết"
                onClick={() => updateViewLayout('list')}
                className={cn(
                  'rounded-lg p-1.5 transition',
                  viewLayout === 'list'
                    ? 'bg-primary/15 text-primary'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-100',
                )}
              >
                <ListIcon size={15} />
              </button>
            </div>

            {activeView === 'trash' ? (
              canUpload &&
              visibleFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onEmptyTrash()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-error/40 bg-error/10 px-3.5 py-2 text-xs font-semibold text-error transition hover:bg-error/20"
                >
                  <Trash2 size={14} />
                  <span>Dọn sạch thùng rác</span>
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  disabled={!canUpload}
                  onClick={() =>
                    setCreateFolderModal({
                      open: true,
                      parentId: activeView === 'all' ? selectedFolderId : null,
                      name: '',
                      submitting: false,
                    })
                  }
                  title={canUpload ? 'Tạo thư mục mới' : 'Chưa cấp quyền Upload'}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-ink-body transition hover:bg-canvas-card disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                >
                  <FolderPlus size={14} className="text-accent-teal" />
                  <span className="hidden sm:inline">Tạo thư mục</span>
                </button>

                <button
                  type="button"
                  disabled={!canUpload}
                  onClick={onTriggerUploadPicker}
                  title={canUpload ? 'Tải tệp lên' : 'Chưa cấp quyền Upload'}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <UploadCloud size={15} />
                  <span>Tải lên</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Read-only notice */}
        {!canUpload && (
          <div className="flex items-center gap-2.5 rounded-xl border border-hairline bg-canvas-card/70 px-3.5 py-2 text-xs text-ink-body dark:border-gray-800 dark:bg-dark/70 dark:text-gray-300">
            <Lock size={14} className="shrink-0 text-ink-muted" />
            <span>
              Tài khoản đang ở chế độ <strong>Chỉ xem &amp; tải</strong> (chưa được cấp quyền
              Upload/chỉnh sửa Kho).
            </span>
          </div>
        )}
      </div>

      {/* Multi-file Upload Queue */}
      {uploadQueue.length > 0 && (
        <div className="rounded-2xl border border-hairline bg-canvas-soft/85 p-3.5 dark:border-gray-800 dark:bg-dark-elevated/85">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Tiến trình tải lên ({uploadQueue.length})
            </span>
            <button
              type="button"
              onClick={onClearFinishedUploads}
              className="text-xs text-ink-muted hover:text-ink dark:hover:text-gray-100"
            >
              Ẩn mục đã xong
            </button>
          </div>
          <div className="space-y-2">
            {uploadQueue.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-hairline/70 bg-canvas px-3 py-2 text-xs dark:border-gray-800 dark:bg-dark"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-ink dark:text-gray-100">
                    {item.fileName}
                  </span>
                  <span className="shrink-0 font-mono text-ink-muted">
                    {item.status === 'compressing'
                      ? 'Đang nén Rust...'
                      : item.status === 'done'
                        ? 'Hoàn tất'
                        : item.status === 'error'
                          ? 'Lỗi'
                          : `${item.progress}%`}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-canvas-strong dark:bg-dark-elevated">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      item.status === 'error'
                        ? 'bg-error'
                        : item.status === 'done'
                          ? 'bg-success'
                          : 'bg-primary',
                    )}
                    style={{ width: `${item.status === 'error' ? 100 : item.progress}%` }}
                  />
                </div>
                {item.error && <div className="mt-1 text-[11px] text-error">{item.error}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Floating Multi-select Batch Toolbar */}
      {totalSelectedCount > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/40 bg-canvas px-4 py-2.5 shadow-lg dark:bg-dark-elevated animate-slide-down">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink dark:text-gray-100">
            <button
              type="button"
              onClick={clearSelection}
              className="rounded-lg p-1 text-ink-muted hover:bg-canvas-card dark:hover:bg-dark"
              title="Bỏ chọn tất cả (Esc)"
            >
              <X size={16} />
            </button>
            <span>
              Đã chọn{' '}
              {[
                selectedFolderIds.length > 0 ? `${selectedFolderIds.length} thư mục` : null,
                selectedFileIds.length > 0 ? `${selectedFileIds.length} tệp` : null,
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
            {!allVisibleSelected && orderedSelectKeys.length > totalSelectedCount && (
              <button
                type="button"
                onClick={toggleSelectAll}
                className="rounded-lg bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/20"
              >
                Chọn tất cả ({orderedSelectKeys.length})
              </button>
            )}
            <span className="hidden text-[11px] font-normal text-ink-muted lg:inline">
              · Shift+Click chọn dải · Kéo vùng trống bôi nhiều vùng · Del xóa
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeView !== 'trash' ? (
              <>
                {selectedFileIds.length > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(zipProgress)}
                    onClick={() => handleBatchDownload()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    {zipProgress ? (
                      <Loader2 size={14} className="animate-spin text-primary" />
                    ) : (
                      <Download size={14} />
                    )}
                    <span>
                      {zipProgress
                        ? `Đang nén ZIP (${zipProgress.completed}/${zipProgress.total})...`
                        : selectedFileIds.length > 1
                          ? `Tải ${selectedFileIds.length} tệp (.zip)`
                          : 'Tải xuống'}
                    </span>
                  </button>
                )}
                {canUpload && (
                  <>
                    {selectedFileIds.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setMoveModal({
                              ids: selectedFileIds,
                              title: `Di chuyển ${selectedFileIds.length} tệp`,
                              targetFolderId: selectedFolderId,
                              submitting: false,
                            })
                          }
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                        >
                          <FolderInput size={14} />
                          <span>Di chuyển</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onBatchAction(selectedFileIds, 'star')
                            clearSelection()
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                        >
                          <Star size={14} className="text-warning" />
                          <span>Gắn sao</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedFolderIds.length > 0) {
                          void onBatchDeleteItems(selectedFolderIds, selectedFileIds)
                        } else {
                          void onBatchAction(selectedFileIds, 'trash')
                        }
                        clearSelection()
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-error/30 bg-error/10 px-3 py-1.5 text-xs font-medium text-error hover:bg-error/20"
                    >
                      <Trash2 size={14} />
                      <span>
                        {selectedFolderIds.length > 0 ? 'Xóa đã chọn' : 'Chuyển vào thùng rác'}
                      </span>
                    </button>
                  </>
                )}
              </>
            ) : (
              canUpload && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void onBatchAction(selectedFileIds, 'restore')
                      clearSelection()
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-accent-teal/40 bg-accent-teal/10 px-3 py-1.5 text-xs font-medium text-accent-teal hover:bg-accent-teal/20"
                  >
                    <RotateCcw size={14} />
                    <span>Khôi phục</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void onBatchAction(selectedFileIds, 'delete')
                      clearSelection()
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-error/40 bg-error/10 px-3 py-1.5 text-xs font-medium text-error hover:bg-error/20"
                  >
                    <Trash2 size={14} />
                    <span>Xóa vĩnh viễn</span>
                  </button>
                </>
              )
            )}
          </div>
        </div>
      )}

      {/* Main Content Area + Details Drawer */}
      <div className="flex min-w-0 items-start gap-4">
        <div
          ref={selectionAreaRef}
          onMouseDown={handleSelectionMouseDown}
          className={cn(
            'min-w-0 flex-1 space-y-4',
            marqueeRect && 'select-none',
          )}
        >
          {/* Subfolders Grid (in Kho của tôi when not searching) */}
          {childFoldersHere.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Thư mục ({childFoldersHere.length})
                </span>
                {visibleFiles.length === 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-ink-muted hover:bg-canvas-card dark:hover:bg-dark"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={13} className="text-primary" />
                    ) : (
                      <Square size={13} />
                    )}
                    <span>Chọn tất cả ({orderedSelectKeys.length})</span>
                  </button>
                )}
              </div>
              <div
                className={cn(
                  'grid',
                  viewLayout === 'compact'
                    ? 'grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5'
                    : 'grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4',
                )}
              >
                {childFoldersHere.map((folder) => {
                  const folderKey = `folder:${folder.id}`
                  const isSelected = selectedKeys.has(folderKey)
                  const isDropTarget = dragTargetFolderId === folder.id
                  return (
                    <div
                      key={folder.id}
                      data-select-key={folderKey}
                      onDragOver={(e) => handleFolderCardDragOver(e, folder.id)}
                      onDragLeave={() => setDragTargetFolderId(null)}
                      onDrop={(e) => handleFolderCardDrop(e, folder.id)}
                      onClick={(e) => {
                        if (suppressNextClickRef.current) return
                        if (e.shiftKey || e.ctrlKey || e.metaKey) {
                          e.preventDefault()
                          selectByKey(folderKey, e)
                        }
                      }}
                      className={cn(
                        'group flex items-center justify-between gap-1.5 border bg-canvas-soft/85 shadow-xs transition hover:border-primary/40 hover:bg-canvas dark:bg-dark-elevated/85 dark:hover:bg-dark',
                        viewLayout === 'compact'
                          ? 'rounded-xl px-2.5 py-2'
                          : 'rounded-2xl px-3 py-3',
                        isSelected
                          ? 'border-primary bg-primary/5 ring-2 ring-primary/25 dark:bg-primary/10'
                          : 'border-hairline dark:border-gray-800',
                        isDropTarget && 'ring-2 ring-primary bg-primary/10',
                      )}
                    >
                      <button
                        type="button"
                        aria-label={`Chọn thư mục ${folder.name}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          selectByKey(folderKey, e)
                        }}
                        className={cn(
                          'shrink-0 rounded p-0.5 text-ink-muted transition hover:text-primary',
                          isSelected || totalSelectedCount > 0
                            ? 'opacity-100'
                            : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100',
                        )}
                      >
                        {isSelected ? (
                          <CheckSquare size={14} className="text-primary" />
                        ) : (
                          <Square size={14} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          if (suppressNextClickRef.current) return
                          if (e.shiftKey || e.ctrlKey || e.metaKey) {
                            e.preventDefault()
                            e.stopPropagation()
                            selectByKey(folderKey, e)
                            return
                          }
                          onSelectFolder(folder.id)
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <Folder
                          size={viewLayout === 'compact' ? 15 : 18}
                          className="shrink-0 text-primary"
                        />
                        <span
                          className={cn(
                            'truncate font-medium text-ink dark:text-gray-100',
                            viewLayout === 'compact' ? 'text-xs' : 'text-sm',
                          )}
                        >
                          {folder.name}
                        </span>
                      </button>
                      <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                        {onDownloadFolderZip && (
                          <button
                            type="button"
                            title="Tải thư mục (.zip)"
                            disabled={Boolean(zipProgress)}
                            onClick={(e) => {
                              e.stopPropagation()
                              onDownloadFolderZip(folder)
                            }}
                            className="rounded-lg p-1 text-ink-muted hover:bg-canvas-card hover:text-accent-teal disabled:opacity-40 dark:hover:bg-dark-soft"
                          >
                            <Download size={13} />
                          </button>
                        )}
                        {canUpload && (
                          <>
                            <button
                              type="button"
                              title="Đổi tên thư mục"
                              onClick={(e) => {
                                e.stopPropagation()
                                setRenameFolderModal({
                                  folder,
                                  name: folder.name,
                                  submitting: false,
                                })
                              }}
                              className="rounded-lg p-1 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-soft dark:hover:text-gray-100"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              title="Xóa thư mục"
                              onClick={(e) => {
                                e.stopPropagation()
                                void onDeleteFolder(folder)
                              }}
                              className="rounded-lg p-1 text-ink-muted hover:bg-error/10 hover:text-error"
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {/* Files Section */}
          <section className="rounded-2xl border border-hairline bg-canvas-soft/85 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/85">
            {loading ? (
              <div className="flex items-center justify-center gap-2.5 py-16 text-sm text-ink-muted">
                <Loader2 size={18} className="animate-spin text-primary" />
                <span>Đang tải dữ liệu Drive...</span>
              </div>
            ) : visibleFiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-16 text-center">
                <Cloud size={40} className="text-ink-muted/40" />
                <div className="text-sm font-medium text-ink dark:text-gray-200">
                  {searchQuery
                    ? 'Không tìm thấy tệp nào khớp với từ khóa.'
                    : activeView === 'trash'
                      ? 'Thùng rác đang trống.'
                      : activeView === 'starred'
                        ? 'Chưa có tệp nào được gắn sao.'
                        : 'Chưa có tệp tin nào ở đây.'}
                </div>
                {canUpload && activeView !== 'trash' && (
                  <button
                    type="button"
                    onClick={onTriggerUploadPicker}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-xs font-medium text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    <UploadCloud size={14} />
                    <span>Kéo thả tệp vào đây hoặc nhấn để tải lên</span>
                  </button>
                )}
              </div>
            ) : viewLayout === 'grid' ? (
              <div className="p-3.5">
                <div className="mb-3 flex items-center justify-between text-xs text-ink-muted">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-canvas-card dark:hover:bg-dark"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={14} className="text-primary" />
                    ) : (
                      <Square size={14} />
                    )}
                    <span>Chọn tất cả ({orderedSelectKeys.length})</span>
                  </button>
                  <span className="hidden sm:inline">
                    {canUpload && activeView !== 'trash'
                      ? 'Mẹo: Kéo vùng trống để bôi chọn nhiều mục · Shift+Click chọn dải'
                      : 'Shift+Click hoặc kéo vùng trống để chọn nhiều mục'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {visibleFiles.map((file) => {
                    const fileKey = `file:${file.id}`
                    const isSelected = selectedKeys.has(fileKey)
                    const previewKind = isPreviewableStorageFile(file)
                    const squoosh = getSquooshBadge(file)
                    const isDownloading = downloadingIds.has(file.id)
                    const showImageThumb =
                      previewKind === 'image' && !failedThumbs.has(file.id) && Boolean(file.fileKey)
                    const folderName = file.folderId ? folderById.get(file.folderId)?.name : null

                    return (
                      <div
                        key={file.id}
                        data-select-key={fileKey}
                        onClick={(e) => {
                          if (suppressNextClickRef.current) return
                          if (e.shiftKey || e.ctrlKey || e.metaKey) {
                            e.preventDefault()
                            selectByKey(fileKey, e)
                          }
                        }}
                        className={cn(
                          'group relative flex flex-col overflow-visible rounded-2xl border bg-canvas p-3 transition dark:bg-dark',
                          isSelected
                            ? 'border-primary bg-primary/5 ring-2 ring-primary/25 dark:bg-primary/10'
                            : 'border-hairline hover:border-primary/40 dark:border-gray-800',
                        )}
                      >
                        {/* Top Card Row: Checkbox + Star + Menu */}
                        <div className="mb-2 flex items-center justify-between gap-1">
                          <button
                            type="button"
                            aria-label="Chọn tệp"
                            onClick={(e) => {
                              e.stopPropagation()
                              selectByKey(fileKey, e)
                            }}
                            className="rounded p-1 text-ink-muted hover:text-primary"
                          >
                            {isSelected ? (
                              <CheckSquare size={16} className="text-primary" />
                            ) : (
                              <Square size={16} />
                            )}
                          </button>

                          <div className="flex items-center gap-1">
                            {file.storageProvider === 'telegram' && (
                              <span
                                title="Lưu trữ phân mảnh trên Telegram Private Channel"
                                className="inline-flex items-center gap-0.5 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-500"
                              >
                                Telegram
                              </span>
                            )}
                            {file.uploadScope === 'sync' && file.machineName && (
                              <span
                                title={`Đồng bộ từ máy: ${file.machineName}`}
                                className="inline-flex max-w-[90px] truncate rounded-full bg-accent-teal/15 px-2 py-0.5 text-[10px] font-semibold text-accent-teal"
                              >
                                {file.machineName}
                              </span>
                            )}
                            {squoosh && (
                              <span
                                title={`Squoosh tiết kiệm ${formatStorageBytes(squoosh.savedBytes)}`}
                                className="inline-flex items-center gap-0.5 rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success"
                              >
                                <Sparkles size={10} />-{squoosh.savedPercent}%
                              </span>
                            )}
                            {activeView !== 'trash' && (
                              <button
                                type="button"
                                title={file.isStarred ? 'Bỏ gắn sao' : 'Gắn sao'}
                                disabled={!canUpload}
                                onClick={() => onToggleStarFile(file)}
                                className={cn(
                                  'rounded p-1 transition',
                                  file.isStarred
                                    ? 'text-warning'
                                    : 'text-ink-muted/60 hover:text-warning disabled:opacity-40',
                                )}
                              >
                                <Star
                                  size={15}
                                  fill={file.isStarred ? 'currentColor' : 'none'}
                                />
                              </button>
                            )}
                            <div className="relative">
                              <button
                                type="button"
                                aria-label="Menu thao tác tệp"
                                onClick={(e) => {
                                  const anchorEl = e.currentTarget
                                  setOpenMenu((cur) =>
                                    cur?.fileId === file.id ? null : { fileId: file.id, anchorEl },
                                  )
                                }}
                                className="rounded p-1 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100"
                              >
                                <MoreVertical size={15} />
                              </button>
                              {openMenu?.fileId === file.id && (
                                <FileActionDropdown
                                  file={file}
                                  anchorEl={openMenu.anchorEl}
                                  inTrash={activeView === 'trash'}
                                  canUpload={canUpload}
                                  previewable={Boolean(previewKind)}
                                  onClose={() => setOpenMenu(null)}
                                  onPreview={() => onPreviewFile(file)}
                                  onDownload={() => onDownloadFile(file)}
                                  onDetails={() => setDetailsFile(file)}
                                  onToggleStar={() => onToggleStarFile(file)}
                                  onRename={() =>
                                    setRenameFileModal({
                                      file,
                                      name: file.fileName,
                                      submitting: false,
                                    })
                                  }
                                  onMove={() =>
                                    setMoveModal({
                                      ids: [file.id],
                                      title: `Di chuyển "${file.fileName}"`,
                                      targetFolderId: file.folderId,
                                      submitting: false,
                                    })
                                  }
                                  onTrashOrDelete={(permanent) =>
                                    void onTrashOrDeleteFile(file, permanent)
                                  }
                                  onRestore={() => void onRestoreFile(file)}
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Thumbnail / Preview Area */}
                        <button
                          type="button"
                          draggable={canUpload && activeView !== 'trash'}
                          onDragStart={(e) => handleFileDragStart(e, file)}
                          onClick={(e) => {
                            if (suppressNextClickRef.current) return
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              e.preventDefault()
                              e.stopPropagation()
                              selectByKey(fileKey, e)
                              return
                            }
                            previewKind ? onPreviewFile(file) : setDetailsFile(file)
                          }}
                          className="mb-2.5 flex h-28 w-full items-center justify-center overflow-hidden rounded-xl border border-hairline/70 bg-canvas-soft dark:border-gray-800 dark:bg-dark-elevated"
                        >
                          {showImageThumb ? (
                            <img
                              src={getFileDownloadUrl(file.fileKey)}
                              alt={file.fileName}
                              loading="lazy"
                              onError={() =>
                                setFailedThumbs((prev) => new Set(prev).add(file.id))
                              }
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                            />
                          ) : (
                            getFileMimeIcon(file, 34)
                          )}
                        </button>

                        {/* Filename & Meta */}
                        <button
                          type="button"
                          draggable={canUpload && activeView !== 'trash'}
                          onDragStart={(e) => handleFileDragStart(e, file)}
                          onClick={(e) => {
                            if (suppressNextClickRef.current) return
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              e.preventDefault()
                              e.stopPropagation()
                              selectByKey(fileKey, e)
                              return
                            }
                            setDetailsFile(file)
                          }}
                          className="truncate text-left text-sm font-medium text-ink transition hover:text-primary dark:text-gray-100"
                          title={file.fileName}
                        >
                          {file.fileName}
                        </button>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <span className="font-mono">{formatStorageBytes(file.sizeBytes)}</span>
                          <span className="truncate">
                            {folderName && activeView !== 'all'
                              ? folderName
                              : formatDateTime(file.updatedAt)}
                          </span>
                        </div>

                        {/* Quick Hover Footer */}
                        <div className="mt-2.5 flex items-center justify-between gap-1 border-t border-hairline/60 pt-2 dark:border-gray-800">
                          <div className="flex items-center gap-1">
                            {previewKind && (
                              <button
                                type="button"
                                title="Xem trước"
                                onClick={() => onPreviewFile(file)}
                                className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
                              >
                                <Eye size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Tải xuống"
                              disabled={isDownloading}
                              onClick={() => onDownloadFile(file)}
                              className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-accent-teal disabled:opacity-50 dark:hover:bg-dark-elevated"
                            >
                              {isDownloading ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <Download size={14} />
                              )}
                            </button>
                          </div>
                          <button
                            type="button"
                            title="Chi tiết tệp"
                            onClick={() => setDetailsFile(file)}
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100"
                          >
                            <Info size={14} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : viewLayout === 'compact' ? (
              /* Compact Dense Single-line File View */
              <div>
                <div className="flex items-center justify-between border-b border-hairline bg-canvas/70 px-3 py-2 text-xs text-ink-muted dark:border-gray-800 dark:bg-dark/60">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 hover:bg-canvas-card dark:hover:bg-dark"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={14} className="text-primary" />
                    ) : (
                      <Square size={14} />
                    )}
                    <span>Chọn tất cả ({orderedSelectKeys.length})</span>
                  </button>
                  <span className="hidden sm:inline">
                    {canUpload && activeView !== 'trash'
                      ? 'Thu gọn · Kéo vùng trống để bôi chọn · Shift+Click chọn dải'
                      : 'Chế độ thu gọn'}
                  </span>
                </div>

                <div className="divide-y divide-hairline/60 dark:divide-gray-800/70">
                  {visibleFiles.map((file) => {
                    const fileKey = `file:${file.id}`
                    const isSelected = selectedKeys.has(fileKey)
                    const previewKind = isPreviewableStorageFile(file)
                    const squoosh = getSquooshBadge(file)
                    const isDownloading = downloadingIds.has(file.id)
                    const folderName = file.folderId ? folderById.get(file.folderId)?.name : null

                    return (
                      <div
                        key={file.id}
                        data-select-key={fileKey}
                        onClick={(e) => {
                          if (suppressNextClickRef.current) return
                          if (e.shiftKey || e.ctrlKey || e.metaKey) {
                            e.preventDefault()
                            selectByKey(fileKey, e)
                          }
                        }}
                        className={cn(
                          'group flex min-h-[36px] items-center gap-2 px-3 py-1.5 text-xs transition hover:bg-canvas/80 dark:hover:bg-dark/60',
                          isSelected && 'bg-primary/10',
                        )}
                      >
                        <button
                          type="button"
                          aria-label="Chọn tệp"
                          onClick={(e) => {
                            e.stopPropagation()
                            selectByKey(fileKey, e)
                          }}
                          className="shrink-0 rounded p-0.5 text-ink-muted hover:text-primary"
                        >
                          {isSelected ? (
                            <CheckSquare size={14} className="text-primary" />
                          ) : (
                            <Square size={14} />
                          )}
                        </button>

                        {getFileMimeIcon(file, 15)}

                        <button
                          type="button"
                          title={file.fileName}
                          draggable={canUpload && activeView !== 'trash'}
                          onDragStart={(e) => handleFileDragStart(e, file)}
                          onClick={(e) => {
                            if (suppressNextClickRef.current) return
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              e.preventDefault()
                              e.stopPropagation()
                              selectByKey(fileKey, e)
                              return
                            }
                            previewKind ? onPreviewFile(file) : setDetailsFile(file)
                          }}
                          className="min-w-0 flex-1 truncate text-left font-medium text-ink transition hover:text-primary dark:text-gray-100"
                        >
                          {file.fileName}
                        </button>

                        {file.storageProvider === 'telegram' && (
                          <span className="hidden shrink-0 items-center rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-500 sm:inline-flex">
                            TG
                          </span>
                        )}
                        {file.uploadScope === 'sync' && file.machineName && (
                          <span className="hidden max-w-[100px] shrink-0 truncate rounded-full bg-accent-teal/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-teal md:inline-flex">
                            {file.machineName}
                          </span>
                        )}
                        {squoosh && (
                          <span className="hidden shrink-0 items-center rounded-full bg-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-success sm:inline-flex">
                            -{squoosh.savedPercent}%
                          </span>
                        )}

                        {folderName && activeView !== 'all' && (
                          <span className="hidden max-w-[120px] shrink-0 items-center gap-1 truncate rounded bg-canvas-card px-1.5 py-0.5 text-[10px] text-ink-muted md:inline-flex dark:bg-dark">
                            <Folder size={10} className="shrink-0" />
                            <span className="truncate">{folderName}</span>
                          </span>
                        )}

                        <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-body dark:text-gray-300">
                          {formatStorageBytes(file.sizeBytes)}
                        </span>

                        <span className="hidden w-28 shrink-0 text-right text-[11px] tabular-nums text-ink-muted md:inline">
                          {formatDateTime(file.updatedAt)}
                        </span>

                        <div className="flex shrink-0 items-center gap-0.5">
                          {activeView !== 'trash' && (
                            <button
                              type="button"
                              title={file.isStarred ? 'Bỏ gắn sao' : 'Gắn sao'}
                              disabled={!canUpload}
                              onClick={() => onToggleStarFile(file)}
                              className={cn(
                                'hidden rounded p-1 transition sm:inline-flex',
                                file.isStarred
                                  ? 'text-warning'
                                  : 'text-ink-muted/70 hover:text-warning disabled:opacity-40',
                              )}
                            >
                              <Star
                                size={13}
                                fill={file.isStarred ? 'currentColor' : 'none'}
                              />
                            </button>
                          )}
                          {previewKind && (
                            <button
                              type="button"
                              title="Xem trước"
                              onClick={() => onPreviewFile(file)}
                              className="hidden rounded p-1 text-ink-muted hover:bg-canvas-card hover:text-primary sm:inline-flex dark:hover:bg-dark"
                            >
                              <Eye size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Tải xuống"
                            disabled={isDownloading}
                            onClick={() => onDownloadFile(file)}
                            className="hidden rounded p-1 text-ink-muted hover:bg-canvas-card hover:text-accent-teal disabled:opacity-50 sm:inline-flex dark:hover:bg-dark"
                          >
                            {isDownloading ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Download size={13} />
                            )}
                          </button>
                          <button
                            type="button"
                            title="Chi tiết"
                            onClick={() => setDetailsFile(file)}
                            className="hidden rounded p-1 text-ink-muted hover:bg-canvas-card hover:text-ink sm:inline-flex dark:hover:bg-dark dark:hover:text-gray-100"
                          >
                            <Info size={13} />
                          </button>
                          <div className="relative">
                            <button
                              type="button"
                              aria-label="Thao tác khác"
                              onClick={(e) => {
                                const anchorEl = e.currentTarget
                                setOpenMenu((cur) =>
                                  cur?.fileId === file.id ? null : { fileId: file.id, anchorEl },
                                )
                              }}
                              className="rounded p-1 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
                            >
                              <MoreVertical size={13} />
                            </button>
                            {openMenu?.fileId === file.id && (
                              <FileActionDropdown
                                file={file}
                                anchorEl={openMenu.anchorEl}
                                inTrash={activeView === 'trash'}
                                canUpload={canUpload}
                                previewable={Boolean(previewKind)}
                                onClose={() => setOpenMenu(null)}
                                onPreview={() => onPreviewFile(file)}
                                onDownload={() => onDownloadFile(file)}
                                onDetails={() => setDetailsFile(file)}
                                onToggleStar={() => onToggleStarFile(file)}
                                onRename={() =>
                                  setRenameFileModal({
                                    file,
                                    name: file.fileName,
                                    submitting: false,
                                  })
                                }
                                onMove={() =>
                                  setMoveModal({
                                    ids: [file.id],
                                    title: `Di chuyển "${file.fileName}"`,
                                    targetFolderId: file.folderId,
                                    submitting: false,
                                  })
                                }
                                onTrashOrDelete={(permanent) =>
                                  void onTrashOrDeleteFile(file, permanent)
                                }
                                onRestore={() => void onRestoreFile(file)}
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              /* List / Table View */
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-hairline bg-canvas/70 text-xs uppercase tracking-wider text-ink-muted dark:border-gray-800 dark:bg-dark/60">
                      <th className="w-10 px-3 py-3">
                        <button
                          type="button"
                          aria-label="Chọn tất cả"
                          onClick={toggleSelectAll}
                          className="text-ink-muted hover:text-primary"
                        >
                          {allVisibleSelected ? (
                            <CheckSquare size={15} className="text-primary" />
                          ) : (
                            <Square size={15} />
                          )}
                        </button>
                      </th>
                      <th className="px-3 py-3 font-medium">Tên tệp</th>
                      <th className="px-3 py-3 font-medium">Kích thước</th>
                      <th className="hidden px-3 py-3 font-medium sm:table-cell">Cập nhật</th>
                      <th className="px-3 py-3 text-right font-medium">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline/70 dark:divide-gray-800/80">
                    {visibleFiles.map((file) => {
                      const fileKey = `file:${file.id}`
                      const isSelected = selectedKeys.has(fileKey)
                      const previewKind = isPreviewableStorageFile(file)
                      const squoosh = getSquooshBadge(file)
                      const isDownloading = downloadingIds.has(file.id)
                      const folderName = file.folderId ? folderById.get(file.folderId)?.name : null

                      return (
                        <tr
                          key={file.id}
                          data-select-key={fileKey}
                          onClick={(e) => {
                            if (suppressNextClickRef.current) return
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              e.preventDefault()
                              selectByKey(fileKey, e)
                            }
                          }}
                          className={cn(
                            'transition hover:bg-canvas/70 dark:hover:bg-dark/50',
                            isSelected && 'bg-primary/10',
                          )}
                        >
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              aria-label="Chọn tệp"
                              onClick={(e) => {
                                e.stopPropagation()
                                selectByKey(fileKey, e)
                              }}
                              className="text-ink-muted hover:text-primary"
                            >
                              {isSelected ? (
                                <CheckSquare size={15} className="text-primary" />
                              ) : (
                                <Square size={15} />
                              )}
                            </button>
                          </td>
                          <td className="max-w-[150px] sm:max-w-xs md:max-w-md px-3 py-2.5">
                            <div className="flex items-center gap-2.5">
                              {getFileMimeIcon(file)}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    draggable={canUpload && activeView !== 'trash'}
                                    onDragStart={(e) => handleFileDragStart(e, file)}
                                    onClick={(e) => {
                                      if (suppressNextClickRef.current) return
                                      if (e.shiftKey || e.ctrlKey || e.metaKey) {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        selectByKey(fileKey, e)
                                        return
                                      }
                                      previewKind ? onPreviewFile(file) : setDetailsFile(file)
                                    }}
                                    className="truncate text-left font-medium text-ink transition hover:text-primary dark:text-gray-100"
                                  >
                                    {file.fileName}
                                  </button>
                                  {squoosh && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-success/15 px-1.5 py-0.5 text-[10px] font-semibold text-success">
                                      -{squoosh.savedPercent}%
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                                  <span>{file.mimeType || 'application/octet-stream'}</span>
                                  {folderName && activeView !== 'all' && (
                                    <span className="inline-flex items-center gap-1 rounded bg-canvas-card px-1.5 py-0.5 dark:bg-dark">
                                      <Folder size={10} />
                                      {folderName}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-ink-body dark:text-gray-300">
                            {formatStorageBytes(file.sizeBytes)}
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-ink-muted sm:table-cell">
                            {formatDateTime(file.updatedAt)}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center justify-end gap-0.5">
                              {activeView !== 'trash' && (
                                <button
                                  type="button"
                                  title={file.isStarred ? 'Bỏ gắn sao' : 'Gắn sao'}
                                  disabled={!canUpload}
                                  onClick={() => onToggleStarFile(file)}
                                  className={cn(
                                    'hidden rounded-lg p-1.5 transition sm:inline-flex',
                                    file.isStarred
                                      ? 'text-warning'
                                      : 'text-ink-muted hover:text-warning disabled:opacity-40',
                                  )}
                                >
                                  <Star
                                    size={15}
                                    fill={file.isStarred ? 'currentColor' : 'none'}
                                  />
                                </button>
                              )}
                              {previewKind && (
                                <button
                                  type="button"
                                  title="Xem trước"
                                  onClick={() => onPreviewFile(file)}
                                  className="hidden rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-primary sm:inline-flex dark:hover:bg-dark"
                                >
                                  <Eye size={15} />
                                </button>
                              )}
                              <button
                                type="button"
                                title="Tải xuống"
                                disabled={isDownloading}
                                onClick={() => onDownloadFile(file)}
                                className="hidden rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-accent-teal disabled:opacity-50 sm:inline-flex dark:hover:bg-dark"
                              >
                                {isDownloading ? (
                                  <Loader2 size={15} className="animate-spin" />
                                ) : (
                                  <Download size={15} />
                                )}
                              </button>
                              <button
                                type="button"
                                title="Chi tiết"
                                onClick={() => setDetailsFile(file)}
                                className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
                              >
                                <Info size={15} />
                              </button>
                              <div className="relative">
                                <button
                                  type="button"
                                  aria-label="Thao tác khác"
                                  onClick={(e) => {
                                    const anchorEl = e.currentTarget
                                    setOpenMenu((cur) =>
                                      cur?.fileId === file.id ? null : { fileId: file.id, anchorEl },
                                    )
                                  }}
                                  className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
                                >
                                  <MoreVertical size={15} />
                                </button>
                                {openMenu?.fileId === file.id && (
                                  <FileActionDropdown
                                    file={file}
                                    anchorEl={openMenu.anchorEl}
                                    inTrash={activeView === 'trash'}
                                    canUpload={canUpload}
                                    previewable={Boolean(previewKind)}
                                    onClose={() => setOpenMenu(null)}
                                    onPreview={() => onPreviewFile(file)}
                                    onDownload={() => onDownloadFile(file)}
                                    onDetails={() => setDetailsFile(file)}
                                    onToggleStar={() => onToggleStarFile(file)}
                                    onRename={() =>
                                      setRenameFileModal({
                                        file,
                                        name: file.fileName,
                                        submitting: false,
                                      })
                                    }
                                    onMove={() =>
                                      setMoveModal({
                                        ids: [file.id],
                                        title: `Di chuyển "${file.fileName}"`,
                                        targetFolderId: file.folderId,
                                        submitting: false,
                                      })
                                    }
                                    onTrashOrDelete={(permanent) =>
                                      void onTrashOrDeleteFile(file, permanent)
                                    }
                                    onRestore={() => void onRestoreFile(file)}
                                  />
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right-hand File Details Drawer */}
        <DriveDetailsDrawer
          file={detailsFile}
          canUpload={canUpload}
          failedThumbs={failedThumbs}
          folderPathLabel={detailsFile ? getFolderPathLabel(detailsFile.folderId) : ''}
          renderMimeIcon={getFileMimeIcon}
          onThumbError={(fileId) => setFailedThumbs((prev) => new Set(prev).add(fileId))}
          onClose={() => setDetailsFile(null)}
          onPreview={onPreviewFile}
          onDownload={onDownloadFile}
          onToggleStar={onToggleStarFile}
          onMove={(file) =>
            setMoveModal({
              ids: [file.id],
              title: `Di chuyển "${file.fileName}"`,
              targetFolderId: file.folderId,
              submitting: false,
            })
          }
        />
      </div>

      <DriveModals
        createFolderModal={createFolderModal}
        renameFolderModal={renameFolderModal}
        renameFileModal={renameFileModal}
        moveModal={moveModal}
        allFlatFolders={allFlatFolders}
        getFolderPathLabel={getFolderPathLabel}
        onChangeCreateFolder={setCreateFolderModal}
        onSubmitCreateFolder={() => void submitCreateFolder()}
        onChangeRenameFolder={setRenameFolderModal}
        onSubmitRenameFolder={() => void submitRenameFolder()}
        onChangeRenameFile={setRenameFileModal}
        onSubmitRenameFile={() => void submitRenameFile()}
        onChangeMoveModal={setMoveModal}
        onSubmitMoveFiles={() => void submitMoveFiles()}
      />

      {marqueeRect && typeof document !== 'undefined' && (
        <Portal>
          <div
            aria-hidden="true"
            style={{
              left: marqueeRect.left,
              top: marqueeRect.top,
              width: marqueeRect.width,
              height: marqueeRect.height,
            }}
            className="pointer-events-none fixed z-20 rounded-lg border-2 border-primary bg-primary/15 shadow-sm"
          />
        </Portal>
      )}
    </div>
  )
}
