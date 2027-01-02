import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { Popover, PopoverContent, PopoverTrigger, Portal } from '@/shared/ui'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import DriveColumnsView from './DriveColumnsView'
import DriveDetailsDrawer from './DriveDetailsDrawer'
import DriveModals from './DriveModals'
import DrivePhotosView from './DrivePhotosView'
import FileActionDropdown from './FileActionDropdown'
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Cloud,
  Columns3,
  Download,
  Edit3,
  Eye,
  Folder,
  FolderInput,
  FolderPlus,
  HelpCircle,
  Images,
  Inbox,
  Info,
  LayoutGrid,
  List as ListIcon,
  Loader2,
  Lock,
  MoreVertical,
  RotateCcw,
  Rows3,
  Search,
  Sparkles,
  Square,
  Star,
  Tag,
  TextCursorInput,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import AuthStorageImage from './AuthStorageImage'
import {
  isPreviewableStorageFile,
  type BatchZipProgress,
} from '../storageService'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import {
  computeRangeSelection,
  normalizeSelectionRect,
  rectsIntersect,
  type NormalizedRect,
} from '../selectionUtils'
import {
  computeFolderTreeStats,
  isArkeQueryEmpty,
  matchesArkeQuery,
  parseArkeSearchQuery,
} from '../utils/arkeQuery'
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
const ARKE_LAYOUTS: readonly StorageViewLayout[] = ['grid', 'compact', 'list', 'columns', 'photos']

function isStorageViewLayout(v: unknown): v is StorageViewLayout {
  return typeof v === 'string' && (ARKE_LAYOUTS as readonly string[]).includes(v)
}

function readInitialViewLayout(): StorageViewLayout {
  try {
    const raw = localStorage.getItem(VIEW_LAYOUT_STORAGE_KEY)
    if (isStorageViewLayout(raw)) return raw
  } catch {
    // Ignore storage access errors
  }
  return 'compact'
}

const ARKE_QUICK_CHIPS = [
  { label: 'Ảnh', token: 'type:image' },
  { label: 'Tài liệu', token: 'type:doc' },
  { label: 'Video', token: 'type:video' },
  { label: 'Code', token: 'type:code' },
  { label: 'ZIP', token: 'ext:zip' },
  { label: '>5MB', token: 'size:>5mb' },
] as const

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
  paneMode?: boolean
  disableHotkeys?: boolean
  focusedFileId?: string | null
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
  onFocusFile?: (file: StorageFile | null) => void
  onVisibleFilesChange?: (files: StorageFile[]) => void
  onUpdateFileTags?: (file: StorageFile, tags: string[]) => Promise<void>
  onAddFilesToShelf?: (fileIds: string[]) => void
  onRequestBatchRename?: (targetFiles: StorageFile[]) => void
  onRequestBatchTag?: (fileIds: string[]) => void
  externalCreateFolderModalSignal?: { parentId: string | null; nonce: number } | null
  externalRenameFolderModal?: { folder: StorageFolder; nonce: number } | null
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
  paneMode = false,
  disableHotkeys = false,
  focusedFileId = null,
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
  onFocusFile,
  onVisibleFilesChange,
  onUpdateFileTags,
  onAddFilesToShelf,
  onRequestBatchRename,
  onRequestBatchTag,
  externalCreateFolderModalSignal,
  externalRenameFolderModal,
}: StorageDriveViewProps) {
  const [viewLayout, setViewLayout] = useState<StorageViewLayout>(() => {
    if (paneMode) return 'compact'
    const remote = useUserPrefsStore.getState().prefs.storage?.viewLayout
    if (isStorageViewLayout(remote)) return remote
    return readInitialViewLayout()
  })
  const [iconZoom, setIconZoom] = useState<number>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.iconZoom
    return typeof remote === 'number' && remote >= 96 && remote <= 240 ? remote : 160
  })
  const [expandedListFolderIds, setExpandedListFolderIds] = useState<Set<string>>(new Set())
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
    if (!paneMode && isStorageViewLayout(remoteStoragePrefs.viewLayout)) {
      setViewLayout(remoteStoragePrefs.viewLayout)
      try { localStorage.setItem(VIEW_LAYOUT_STORAGE_KEY, remoteStoragePrefs.viewLayout) } catch { /* ignore storage quota */ }
    }
    if (
      typeof remoteStoragePrefs.iconZoom === 'number' &&
      remoteStoragePrefs.iconZoom >= 96 &&
      remoteStoragePrefs.iconZoom <= 240
    ) {
      setIconZoom(remoteStoragePrefs.iconZoom)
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
  }, [remoteStoragePrefs, paneMode])

  function updateViewLayout(next: StorageViewLayout) {
    setViewLayout(next)
    if (!paneMode) {
      try { localStorage.setItem(VIEW_LAYOUT_STORAGE_KEY, next) } catch { /* ignore storage quota */ }
      useUserPrefsStore.getState().patchPrefs('storage', { viewLayout: next })
    }
  }

  function updateIconZoom(next: number) {
    const clamped = Math.max(96, Math.min(240, Math.round(next)))
    setIconZoom(clamped)
    if (!paneMode) {
      useUserPrefsStore.getState().patchPrefs('storage', { iconZoom: clamped })
    }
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
  const [draggingInternalOverPane, setDraggingInternalOverPane] = useState(false)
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

  const folderStats = useMemo(
    () => computeFolderTreeStats(folders, files),
    [folders, files],
  )

  const parsedQuery = useMemo(() => parseArkeSearchQuery(searchQuery), [searchQuery])
  const hasSearchQuery = !isArkeQueryEmpty(parsedQuery)

  const visibleFiles = useMemo(() => {
    const nowMs = Date.now()
    const filtered = files.filter((file) => {
      if (activeView === 'trash') {
        if (!file.isDeleted) return false
      } else {
        if (file.isDeleted) return false
        if (activeView === 'starred' && !file.isStarred) return false
        if (activeView === 'all' && !hasSearchQuery && viewLayout !== 'photos') {
          if (selectedFolderId !== null) {
            if (file.folderId !== selectedFolderId) return false
          } else {
            if (file.folderId !== null) return false
          }
        }
      }
      if (!hasSearchQuery) return true
      return matchesArkeQuery(file, parsedQuery, nowMs)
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

    if (activeView === 'recent' && !hasSearchQuery) {
      return sorted.slice(0, 50)
    }
    return sorted
  }, [files, activeView, selectedFolderId, hasSearchQuery, parsedQuery, sortField, sortDir, viewLayout])

  useEffect(() => {
    onVisibleFilesChange?.(visibleFiles)
  }, [visibleFiles, onVisibleFilesChange])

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
      disableHotkeys ||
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

      if (e.code === 'Space' && (selectedFileIds.length === 1 || (selectedFileIds.length === 0 && focusedFileId))) {
        const targetId = selectedFileIds.length === 1 ? selectedFileIds[0] : focusedFileId
        const picked = visibleFiles.find((f) => f.id === targetId)
        if (picked && isPreviewableStorageFile(picked)) {
          e.preventDefault()
          onPreviewFile(picked)
          return
        }
      }

      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'r' &&
        canUpload &&
        selectedFileIds.length > 0 &&
        onRequestBatchRename
      ) {
        e.preventDefault()
        const picked = visibleFiles.filter((f) => selectedKeys.has(`file:${f.id}`))
        if (picked.length > 0) onRequestBatchRename(picked)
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
    disableHotkeys,
    focusedFileId,
    moveModal.ids.length,
    onBatchAction,
    onBatchDeleteItems,
    onPreviewFile,
    onRequestBatchRename,
    orderedSelectKeys,
    renameFileModal.file,
    renameFolderModal.folder,
    selectedFileIds,
    selectedFolderIds,
    selectedKeys,
    totalSelectedCount,
    visibleFiles,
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
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (!draggingInternalOverPane) setDraggingInternalOverPane(true)
      return
    }
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  function handleWorkspaceDragLeave(e: DragEvent<HTMLDivElement>) {
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDraggingInternalOverPane(false)
      }
      return
    }
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setDraggingExternal(false)
    }
  }

  function handleWorkspaceDrop(e: DragEvent<HTMLDivElement>) {
    dragCounterRef.current = 0
    setDraggingExternal(false)
    setDraggingInternalOverPane(false)
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) {
      if (!canUpload || activeView === 'trash') return
      const rawIds = e.dataTransfer.getData('application/x-storage-file-ids')
      if (!rawIds) return
      e.preventDefault()
      try {
        const ids = JSON.parse(rawIds) as string[]
        if (Array.isArray(ids) && ids.length > 0) {
          const targetFolder = activeView === 'all' ? selectedFolderId : null
          const needsMove = ids.filter((id) => {
            const match = files.find((f) => f.id === id)
            return match && (match.folderId ?? null) !== (targetFolder ?? null)
          })
          if (needsMove.length > 0) {
            void onMoveFiles(needsMove, targetFolder)
          }
        }
      } catch {
        // Ignore invalid payload
      }
      return
    }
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
      className={cn(
        'relative flex min-w-0 flex-1 flex-col gap-4 rounded-2xl transition',
        draggingInternalOverPane && 'ring-2 ring-accent/60 ring-offset-2 ring-offset-ground',
      )}
      onDragEnter={handleWorkspaceDragEnter}
      onDragOver={handleWorkspaceDragOver}
      onDragLeave={handleWorkspaceDragLeave}
      onDrop={handleWorkspaceDrop}
    >
      {/* Full-View External Drop Overlay */}
      {draggingExternal && canUpload && activeView !== 'trash' && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-accent/15">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent bg-ground px-10 py-8 text-center shadow-2xl">
            <UploadCloud size={44} className="text-accent-text animate-bounce" />
            <div className="text-lg font-semibold text-ink">
              Thả tệp vào đây để tải lên
            </div>
            <div className="text-xs text-ink-muted">
              Lưu vào:{' '}
              <strong>
                {activeView === 'all' && selectedFolderId
                  ? folderById.get(selectedFolderId)?.name ?? 'Thư mục'
                  : 'Kho của tôi'}
              </strong>{' '}
              · Tối đa {formatBytes(quota.maxFileBytes)}/tệp
            </div>
          </div>
        </div>
      )}

      {/* Top Drive Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-rail p-3.5 shadow-sm">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          {/* Breadcrumbs or Section Title */}
          <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Breadcrumb">
            {activeView === 'all' ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectFolder(null)}
                  className={cn(
                    'rounded-lg px-2 py-1 transition hover:bg-panel',
                    selectedFolderId === null
                      ? 'font-semibold text-accent-text'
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
                          'rounded-lg px-2 py-1 transition hover:bg-panel',
                          isLast ? 'font-semibold text-accent-text' : 'text-ink-muted',
                        )}
                      >
                        {folder.name}
                      </button>
                    </div>
                  )
                })}
              </>
            ) : (
              <div className="px-2 py-1 text-lg text-ink">
                {viewTitleMap[activeView]}
              </div>
            )}
          </nav>

          {/* Search + Sort + View Toggle + Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:w-72 sm:flex-none">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Tìm hoặc ext:pdf size:>5mb..."
                className="min-h-[40px] w-full rounded-xl border border-line bg-ground pl-9 pr-14 text-sm text-ink outline-none transition focus:border-accent"
              />
              <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Xóa tìm kiếm"
                    onClick={() => onSearchChange('')}
                    className="rounded p-1 text-ink-muted hover:text-ink"
                  >
                    <X size={13} />
                  </button>
                )}
                <Popover modal={false}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      aria-label="Hướng dẫn cú pháp tìm kiếm"
                      title="Cú pháp tìm kiếm nâng cao (Arke)"
                      className="rounded p-1 text-ink-muted hover:bg-panel hover:text-accent-text"
                    >
                      <HelpCircle size={13} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-72 p-3 text-xs">
                    <div className="mb-1.5 font-semibold text-ink">Cú pháp tìm kiếm Arke</div>
                    <ul className="space-y-1 font-mono text-[11px] text-ink-body">
                      <li><span className="text-accent-text">ext:pdf,png</span> — đuôi tệp</li>
                      <li><span className="text-accent-text">type:image|video|audio|doc|code|archive</span></li>
                      <li><span className="text-accent-text">size:&gt;5mb</span> / <span className="text-accent-text">&lt;500kb</span></li>
                      <li><span className="text-accent-text">dm:today|7d|30d|90d</span> — ngày sửa</li>
                      <li><span className="text-accent-text">tag:work</span> — lọc theo nhãn</li>
                      <li><span className="text-accent-text">is:starred</span> — tệp gắn sao</li>
                    </ul>
                  </PopoverContent>
                </Popover>
              </div>
            </div>

            {/* Sort Selector */}
            <div className="flex items-center gap-1 rounded-xl border border-line bg-ground p-1">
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
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
              >
                {sortDir === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
              </button>
            </div>

            {/* Grid / Compact / List / Columns / Photos Toggle */}
            <div className="flex items-center rounded-xl border border-line bg-ground p-1">
              <button
                type="button"
                title="Dạng lưới"
                aria-label="Dạng lưới"
                onClick={() => updateViewLayout('grid')}
                className={cn(
                  'rounded-lg p-1.5 transition',
                  viewLayout === 'grid'
                    ? 'bg-accent/15 text-accent-text'
                    : 'text-ink-muted hover:text-ink',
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
                    ? 'bg-accent/15 text-accent-text'
                    : 'text-ink-muted hover:text-ink',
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
                    ? 'bg-accent/15 text-accent-text'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <ListIcon size={15} />
              </button>
              {!paneMode && (
                <>
                  <button
                    type="button"
                    title="Miller Columns"
                    aria-label="Miller Columns"
                    onClick={() => updateViewLayout('columns')}
                    className={cn(
                      'hidden rounded-lg p-1.5 transition sm:inline-flex',
                      viewLayout === 'columns'
                        ? 'bg-accent/15 text-accent-text'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <Columns3 size={15} />
                  </button>
                  <button
                    type="button"
                    title="Dòng thời gian Ảnh (Photos)"
                    aria-label="Dòng thời gian Ảnh"
                    onClick={() => updateViewLayout('photos')}
                    className={cn(
                      'rounded-lg p-1.5 transition',
                      viewLayout === 'photos'
                        ? 'bg-accent/15 text-accent-text'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <Images size={15} />
                  </button>
                </>
              )}
            </div>

            {(viewLayout === 'grid' || viewLayout === 'photos') && !paneMode && (
              <div className="hidden items-center gap-1.5 rounded-xl border border-line bg-ground px-2.5 py-1.5 xl:flex">
                <span className="text-[10px] text-ink-muted">Zoom</span>
                <input
                  type="range"
                  min={96}
                  max={240}
                  step={8}
                  value={iconZoom}
                  onChange={(e) => updateIconZoom(Number(e.target.value))}
                  aria-label="Thu phóng thumbnail"
                  className="h-1 w-20 cursor-pointer accent-[var(--color-accent)]"
                />
              </div>
            )}

            {activeView === 'trash' ? (
              canUpload &&
              visibleFiles.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onEmptyTrash()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-status-err/40 bg-status-err/10 px-3.5 py-2 text-xs font-semibold text-status-err transition hover:bg-status-err/20"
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
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-2 text-xs font-medium text-ink-body transition hover:bg-panel disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FolderPlus size={14} className="text-status-ok" />
                  <span className="hidden sm:inline">Tạo thư mục</span>
                </button>

                <button
                  type="button"
                  disabled={!canUpload}
                  onClick={onTriggerUploadPicker}
                  title={canUpload ? 'Tải tệp lên' : 'Chưa cấp quyền Upload'}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <UploadCloud size={15} />
                  <span>Tải lên</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Quick Filter Chips (Arke Search) */}
        {!paneMode && activeView !== 'trash' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {ARKE_QUICK_CHIPS.map((chip) => {
              const active = searchQuery.toLowerCase().includes(chip.token.toLowerCase())
              return (
                <button
                  key={chip.token}
                  type="button"
                  onClick={() => {
                    if (active) {
                      onSearchChange(
                        searchQuery
                          .replace(new RegExp(`\\b${chip.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'), '')
                          .replace(/\s+/g, ' ')
                          .trim(),
                      )
                    } else {
                      onSearchChange(`${searchQuery.trim()} ${chip.token}`.trim())
                    }
                  }}
                  className={cn(
                    'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                    active
                      ? 'border-accent/40 bg-accent/15 text-accent-text'
                      : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-accent-text',
                  )}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>
        )}

        {/* Read-only notice */}
        {!canUpload && (
          <div className="flex items-center gap-2.5 rounded-xl border border-line bg-panel px-3.5 py-2 text-xs text-ink-body">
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
        <div className="rounded-2xl border border-line bg-rail p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Tiến trình tải lên ({uploadQueue.length})
            </span>
            <button
              type="button"
              onClick={onClearFinishedUploads}
              className="text-xs text-ink-muted hover:text-ink"
            >
              Ẩn mục đã xong
            </button>
          </div>
          <div className="space-y-2">
            {uploadQueue.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-line bg-ground px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-ink">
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
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-active">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all',
                      item.status === 'error'
                        ? 'bg-status-err'
                        : item.status === 'done'
                          ? 'bg-status-ok'
                          : 'bg-accent',
                    )}
                    style={{ width: `${item.status === 'error' ? 100 : item.progress}%` }}
                  />
                </div>
                {item.error && <div className="mt-1 text-[11px] text-status-err">{item.error}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Floating Multi-select Batch Toolbar */}
      {totalSelectedCount > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-ground px-4 py-2.5 shadow-lg animate-slide-down">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
            <button
              type="button"
              onClick={clearSelection}
              className="rounded-lg p-1 text-ink-muted hover:bg-panel"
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
                className="rounded-lg bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent-text hover:bg-accent/20"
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
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel disabled:opacity-60"
                  >
                    {zipProgress ? (
                      <Loader2 size={14} className="animate-spin text-accent-text" />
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
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
                        >
                          <FolderInput size={14} />
                          <span>Di chuyển</span>
                        </button>
                        {onAddFilesToShelf && (
                          <button
                            type="button"
                            onClick={() => {
                              onAddFilesToShelf(selectedFileIds)
                              clearSelection()
                            }}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
                          >
                            <Inbox size={14} className="text-brass" />
                            <span>Thêm vào Khay</span>
                          </button>
                        )}
                        {onRequestBatchRename && (
                          <button
                            type="button"
                            onClick={() => {
                              const picked = visibleFiles.filter((f) => selectedKeys.has(`file:${f.id}`))
                              if (picked.length > 0) onRequestBatchRename(picked)
                            }}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
                          >
                            <TextCursorInput size={14} />
                            <span>Đổi tên hàng loạt</span>
                          </button>
                        )}
                        {onRequestBatchTag && (
                          <button
                            type="button"
                            onClick={() => onRequestBatchTag(selectedFileIds)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
                          >
                            <Tag size={14} className="text-accent-text" />
                            <span>Gắn tag</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void onBatchAction(selectedFileIds, 'star')
                            clearSelection()
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
                        >
                          <Star size={14} className="text-status-warn" />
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
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-status-err/30 bg-status-err/10 px-3 py-1.5 text-xs font-medium text-status-err hover:bg-status-err/20"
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
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-status-ok/40 bg-status-ok/10 px-3 py-1.5 text-xs font-medium text-status-ok hover:bg-status-ok/20"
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
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-status-err/40 bg-status-err/10 px-3 py-1.5 text-xs font-medium text-status-err hover:bg-status-err/20"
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
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-xs text-ink-muted hover:bg-panel"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={13} className="text-accent-text" />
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
                        'group flex items-center justify-between gap-1.5 border bg-rail shadow-xs transition hover:border-accent/40 hover:bg-ground',
                        viewLayout === 'compact'
                          ? 'rounded-xl px-2.5 py-2'
                          : 'rounded-2xl px-3 py-3',
                        isSelected
                          ? 'border-accent bg-accent/5 ring-2 ring-accent/25'
                          : 'border-line',
                        isDropTarget && 'ring-2 ring-accent bg-accent/10',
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
                          'shrink-0 rounded p-0.5 text-ink-muted transition hover:text-accent-text',
                          isSelected || totalSelectedCount > 0
                            ? 'opacity-100'
                            : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100',
                        )}
                      >
                        {isSelected ? (
                          <CheckSquare size={14} className="text-accent-text" />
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
                          className="shrink-0 text-accent-text"
                        />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span
                            className={cn(
                              'truncate font-medium text-ink',
                              viewLayout === 'compact' ? 'text-xs' : 'text-sm',
                            )}
                          >
                            {folder.name}
                          </span>
                          {(() => {
                            const st = folderStats.get(folder.id)
                            if (!st || (st.fileCount === 0 && st.subfolderCount === 0)) return null
                            return (
                              <span className="truncate font-mono text-[10px] tabular-nums text-ink-muted">
                                {st.fileCount} tệp · {formatBytes(st.totalBytes)}
                              </span>
                            )
                          })()}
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
                            className="rounded-lg p-1 text-ink-muted hover:bg-panel hover:text-status-ok disabled:opacity-40"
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
                              className="rounded-lg p-1 text-ink-muted hover:bg-panel hover:text-ink"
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
                              className="rounded-lg p-1 text-ink-muted hover:bg-status-err/10 hover:text-status-err"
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
          <section className="rounded-2xl border border-line bg-rail shadow-sm">
            {loading ? (
              <div className="flex items-center justify-center gap-2.5 py-16 text-sm text-ink-muted">
                <Loader2 size={18} className="animate-spin text-accent-text" />
                <span>Đang tải dữ liệu Drive...</span>
              </div>
            ) : viewLayout === 'columns' && !paneMode ? (
              <DriveColumnsView
                folders={folders}
                files={files}
                selectedFolderId={selectedFolderId}
                folderStats={folderStats}
                failedThumbs={failedThumbs}
                canUpload={canUpload}
                onSelectFolder={onSelectFolder}
                onFocusFile={(file) => onFocusFile?.(file)}
                onQuickLook={onPreviewFile}
                onDownload={onDownloadFile}
                onToggleStar={onToggleStarFile}
                onThumbError={(fileId) => setFailedThumbs((prev) => new Set(prev).add(fileId))}
              />
            ) : viewLayout === 'photos' && !paneMode ? (
              <DrivePhotosView
                files={visibleFiles}
                selectedKeys={selectedKeys}
                failedThumbs={failedThumbs}
                iconZoom={iconZoom}
                canUpload={canUpload}
                onSelectByKey={selectByKey}
                onFocusFile={(file) => onFocusFile?.(file)}
                onQuickLook={onPreviewFile}
                onDownload={onDownloadFile}
                onToggleStar={onToggleStarFile}
                onThumbError={(fileId) => setFailedThumbs((prev) => new Set(prev).add(fileId))}
              />
            ) : visibleFiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-16 text-center">
                <Cloud size={40} className="text-ink-muted/40" />
                <div className="text-sm font-medium text-ink">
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
                    className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-line bg-ground px-3.5 py-2 text-xs font-medium text-ink-body transition hover:border-accent/50 hover:text-accent-text"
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
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-panel"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={14} className="text-accent-text" />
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

                <div
                  className="grid gap-3"
                  style={
                    paneMode
                      ? { gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }
                      : { gridTemplateColumns: `repeat(auto-fill, minmax(${Math.max(140, iconZoom)}px, 1fr))` }
                  }
                >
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
                          'group relative flex flex-col overflow-visible rounded-2xl border bg-ground p-3 transition',
                          isSelected
                            ? 'border-accent bg-accent/5 ring-2 ring-accent/25'
                            : 'border-line hover:border-accent/40',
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
                            className="rounded p-1 text-ink-muted hover:text-accent-text"
                          >
                            {isSelected ? (
                              <CheckSquare size={16} className="text-accent-text" />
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
                                className="inline-flex max-w-[90px] truncate rounded-full bg-status-ok/15 px-2 py-0.5 text-[10px] font-semibold text-status-ok"
                              >
                                {file.machineName}
                              </span>
                            )}
                            {squoosh && (
                              <span
                                title={`Squoosh tiết kiệm ${formatBytes(squoosh.savedBytes)}`}
                                className="inline-flex items-center gap-0.5 rounded-full bg-status-ok/15 px-2 py-0.5 text-[10px] font-semibold text-status-ok"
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
                                    ? 'text-status-warn'
                                    : 'text-ink-muted/60 hover:text-status-warn disabled:opacity-40',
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
                                className="rounded p-1 text-ink-muted hover:bg-panel hover:text-ink"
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
                                  onAddToShelf={
                                    onAddFilesToShelf ? () => onAddFilesToShelf([file.id]) : undefined
                                  }
                                  onTag={
                                    onRequestBatchTag ? () => onRequestBatchTag([file.id]) : undefined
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
                          className="mb-2.5 flex h-28 w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-rail"
                        >
                          {showImageThumb ? (
                            <AuthStorageImage
                              file={file}
                              alt={file.fileName}
                              onError={() =>
                                setFailedThumbs((prev) => new Set(prev).add(file.id))
                              }
                              className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                              fallback={getStorageFileMimeIcon(file, 34)}
                            />
                          ) : (
                            getStorageFileMimeIcon(file, 34)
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
                            onFocusFile?.(file)
                            setDetailsFile(file)
                          }}
                          className="truncate text-left text-sm font-medium text-ink transition hover:text-accent-text"
                          title={file.fileName}
                        >
                          {file.fileName}
                        </button>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                          <span className="font-mono">{formatBytes(file.sizeBytes)}</span>
                          <span className="truncate">
                            {folderName && activeView !== 'all'
                              ? folderName
                              : formatDateTime(file.updatedAt)}
                          </span>
                        </div>

                        {/* Quick Hover Footer */}
                        <div className="mt-2.5 flex items-center justify-between gap-1 border-t border-line pt-2">
                          <div className="flex items-center gap-1">
                            {previewKind && (
                              <button
                                type="button"
                                title="Xem trước"
                                onClick={() => onPreviewFile(file)}
                                className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-accent-text"
                              >
                                <Eye size={14} />
                              </button>
                            )}
                            <button
                              type="button"
                              title="Tải xuống"
                              disabled={isDownloading}
                              onClick={() => onDownloadFile(file)}
                              className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-status-ok disabled:opacity-50"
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
                            className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-ink"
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
                <div className="flex items-center justify-between border-b border-line bg-ground px-3 py-2 text-xs text-ink-muted">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 hover:bg-panel"
                  >
                    {allVisibleSelected ? (
                      <CheckSquare size={14} className="text-accent-text" />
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

                <div className="divide-y divide-line ">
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
                          'group flex min-h-[36px] items-center gap-2 px-3 py-1.5 text-xs transition hover:bg-ground',
                          isSelected && 'bg-accent/10',
                        )}
                      >
                        <button
                          type="button"
                          aria-label="Chọn tệp"
                          onClick={(e) => {
                            e.stopPropagation()
                            selectByKey(fileKey, e)
                          }}
                          className="shrink-0 rounded p-0.5 text-ink-muted hover:text-accent-text"
                        >
                          {isSelected ? (
                            <CheckSquare size={14} className="text-accent-text" />
                          ) : (
                            <Square size={14} />
                          )}
                        </button>

                        {getStorageFileMimeIcon(file, 15)}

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
                            onFocusFile?.(file)
                            previewKind ? onPreviewFile(file) : setDetailsFile(file)
                          }}
                          className="min-w-0 flex-1 truncate text-left font-medium text-ink transition hover:text-accent-text"
                        >
                          {file.fileName}
                        </button>

                        {file.storageProvider === 'telegram' && (
                          <span className="hidden shrink-0 items-center rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-500 sm:inline-flex">
                            TG
                          </span>
                        )}
                        {file.uploadScope === 'sync' && file.machineName && (
                          <span className="hidden max-w-[100px] shrink-0 truncate rounded-full bg-status-ok/15 px-1.5 py-0.5 text-[10px] font-semibold text-status-ok md:inline-flex">
                            {file.machineName}
                          </span>
                        )}
                        {squoosh && (
                          <span className="hidden shrink-0 items-center rounded-full bg-status-ok/15 px-1.5 py-0.5 text-[10px] font-semibold text-status-ok sm:inline-flex">
                            -{squoosh.savedPercent}%
                          </span>
                        )}

                        {folderName && activeView !== 'all' && (
                          <span className="hidden max-w-[120px] shrink-0 items-center gap-1 truncate rounded bg-panel px-1.5 py-0.5 text-[10px] text-ink-muted md:inline-flex">
                            <Folder size={10} className="shrink-0" />
                            <span className="truncate">{folderName}</span>
                          </span>
                        )}

                        <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-body">
                          {formatBytes(file.sizeBytes)}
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
                                  ? 'text-status-warn'
                                  : 'text-ink-muted/70 hover:text-status-warn disabled:opacity-40',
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
                              className="hidden rounded p-1 text-ink-muted hover:bg-panel hover:text-accent-text sm:inline-flex"
                            >
                              <Eye size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Tải xuống"
                            disabled={isDownloading}
                            onClick={() => onDownloadFile(file)}
                            className="hidden rounded p-1 text-ink-muted hover:bg-panel hover:text-status-ok disabled:opacity-50 sm:inline-flex"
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
                            className="hidden rounded p-1 text-ink-muted hover:bg-panel hover:text-ink sm:inline-flex"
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
                              className="rounded p-1 text-ink-muted hover:bg-panel hover:text-ink"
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
                                onAddToShelf={
                                  onAddFilesToShelf ? () => onAddFilesToShelf([file.id]) : undefined
                                }
                                onTag={
                                  onRequestBatchTag ? () => onRequestBatchTag([file.id]) : undefined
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
                    <tr className="border-b border-line bg-ground text-xs uppercase tracking-wider text-ink-muted">
                      <th className="w-10 px-3 py-3">
                        <button
                          type="button"
                          aria-label="Chọn tất cả"
                          onClick={toggleSelectAll}
                          className="text-ink-muted hover:text-accent-text"
                        >
                          {allVisibleSelected ? (
                            <CheckSquare size={15} className="text-accent-text" />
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
                  <tbody className="divide-y divide-line ">
                    {childFoldersHere.map((folder) => {
                      const st = folderStats.get(folder.id)
                      const isExpanded = expandedListFolderIds.has(folder.id)
                      const allDirectFiles = isExpanded
                        ? files.filter((f) => !f.isDeleted && f.folderId === folder.id)
                        : []
                      const nestedFiles = allDirectFiles.slice(0, 12)
                      const remainingDirect = allDirectFiles.length - nestedFiles.length
                      return (
                        <tr key={`list-folder-${folder.id}`} className="bg-ground/40 hover:bg-ground">
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              aria-label={isExpanded ? 'Thu gọn' : 'Mở rộng'}
                              onClick={() =>
                                setExpandedListFolderIds((prev) => {
                                  const next = new Set(prev)
                                  if (next.has(folder.id)) next.delete(folder.id)
                                  else next.add(folder.id)
                                  return next
                                })
                              }
                              className="rounded p-0.5 text-ink-muted hover:bg-panel hover:text-ink"
                            >
                              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </button>
                          </td>
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              onClick={() => onSelectFolder(folder.id)}
                              className="flex items-center gap-2 text-left font-medium text-ink hover:text-accent-text"
                            >
                              <Folder size={15} className="shrink-0 text-accent-text" />
                              <span className="truncate">{folder.name}</span>
                            </button>
                            {isExpanded && nestedFiles.length > 0 && (
                              <div className="mt-1.5 space-y-1 pl-6 text-[11px] text-ink-muted">
                                {nestedFiles.map((nf) => (
                                  <button
                                    key={nf.id}
                                    type="button"
                                    onClick={() => onPreviewFile(nf)}
                                    className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left hover:bg-panel hover:text-ink"
                                  >
                                    <span className="truncate">{nf.fileName}</span>
                                    <span className="shrink-0 font-mono tabular-nums">
                                      {formatBytes(nf.sizeBytes)}
                                    </span>
                                  </button>
                                ))}
                                {remainingDirect > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => onSelectFolder(folder.id)}
                                    className="px-1.5 py-0.5 text-left text-[11px] font-medium text-accent-text hover:underline"
                                  >
                                    +{remainingDirect} tệp khác — mở thư mục để xem hết
                                  </button>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-xs tabular-nums text-ink-muted">
                            {st ? `${st.fileCount} tệp · ${formatBytes(st.totalBytes)}` : '—'}
                          </td>
                          <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-ink-muted sm:table-cell">
                            {formatDateTime(folder.updatedAt)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => onSelectFolder(folder.id)}
                              className="rounded-lg px-2 py-1 text-xs text-accent-text hover:bg-accent/10"
                            >
                              Mở
                            </button>
                          </td>
                        </tr>
                      )
                    })}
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
                            'transition hover:bg-ground',
                            isSelected && 'bg-accent/10',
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
                              className="text-ink-muted hover:text-accent-text"
                            >
                              {isSelected ? (
                                <CheckSquare size={15} className="text-accent-text" />
                              ) : (
                                <Square size={15} />
                              )}
                            </button>
                          </td>
                          <td className="max-w-[150px] sm:max-w-xs md:max-w-md px-3 py-2.5">
                            <div className="flex items-center gap-2.5">
                              {getStorageFileMimeIcon(file)}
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
                                      onFocusFile?.(file)
                                      previewKind ? onPreviewFile(file) : setDetailsFile(file)
                                    }}
                                    className="truncate text-left font-medium text-ink transition hover:text-accent-text"
                                  >
                                    {file.fileName}
                                  </button>
                                  {squoosh && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-status-ok/15 px-1.5 py-0.5 text-[10px] font-semibold text-status-ok">
                                      -{squoosh.savedPercent}%
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                                  <span>{file.mimeType || 'application/octet-stream'}</span>
                                  {folderName && activeView !== 'all' && (
                                    <span className="inline-flex items-center gap-1 rounded bg-panel px-1.5 py-0.5">
                                      <Folder size={10} />
                                      {folderName}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-ink-body">
                            {formatBytes(file.sizeBytes)}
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
                                      ? 'text-status-warn'
                                      : 'text-ink-muted hover:text-status-warn disabled:opacity-40',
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
                                  className="hidden rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-accent-text sm:inline-flex"
                                >
                                  <Eye size={15} />
                                </button>
                              )}
                              <button
                                type="button"
                                title="Tải xuống"
                                disabled={isDownloading}
                                onClick={() => onDownloadFile(file)}
                                className="hidden rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-status-ok disabled:opacity-50 sm:inline-flex"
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
                                className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-ink"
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
                                  className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-ink"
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
                                    onAddToShelf={
                                      onAddFilesToShelf
                                        ? () => onAddFilesToShelf([file.id])
                                        : undefined
                                    }
                                    onTag={
                                      onRequestBatchTag
                                        ? () => onRequestBatchTag([file.id])
                                        : undefined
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
        {!paneMode && (
          <DriveDetailsDrawer
            file={detailsFile}
            canUpload={canUpload}
            failedThumbs={failedThumbs}
            folderPathLabel={detailsFile ? getFolderPathLabel(detailsFile.folderId) : ''}
            renderMimeIcon={getStorageFileMimeIcon}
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
            onUpdateTags={onUpdateFileTags}
            onAddToShelf={onAddFilesToShelf ? (f) => onAddFilesToShelf([f.id]) : undefined}
          />
        )}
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
            className="pointer-events-none fixed z-20 rounded-lg border-2 border-accent bg-accent/15 shadow-sm"
          />
        </Portal>
      )}
    </div>
  )
}
