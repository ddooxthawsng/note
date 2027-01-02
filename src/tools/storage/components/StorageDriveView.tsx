import { driveFileActions } from './driveFileActions'
import { useDriveLayout } from './useDriveLayout'
import { useDriveFolders } from './useDriveFolders'
import { useDriveFiles } from './useDriveFiles'
import { useDriveDrag } from './useDriveDrag'
import { DriveToolbar } from './DriveToolbar'
import { SelectionActions } from './SelectionActions'
import { DriveFolders } from './DriveFolders'
import { DriveTable } from './DriveTable'
import { DriveCompact } from './DriveCompact'
import { DriveGrid } from './DriveGrid'
import { useDriveSelection } from './useDriveSelection'
import {
  useEffect, useRef,
  useState
} from 'react'
import { Portal } from '@/shared/ui'
import { formatBytes } from '@/shared/utils/format'
import DriveColumnsView from './DriveColumnsView'
import DriveDetailsDrawer from './DriveDetailsDrawer'
import DriveModals from './DriveModals'
import DrivePhotosView from './DrivePhotosView'
import {
  Cloud, Loader2, UploadCloud
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  isPreviewableStorageFile,
  type BatchZipProgress,
} from '../storageService'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import {
  type NormalizedRect
} from '../selectionUtils'
import type {
  BatchStorageAction,
  StorageDriveViewMode,
  StorageFile,
  StorageFolder,
  StorageQuota, StorageUploadItem
} from '../types'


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

export interface FlatFolderRow {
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
  const layout = useDriveLayout({ paneMode })
  const {
    viewLayout, sortField, sortDir, iconZoom, expandedListFolderIds,
    setExpandedListFolderIds,
  } = layout
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [marqueeRect, setMarqueeRect] = useState<NormalizedRect | null>(null)
  const [detailsFile, setDetailsFile] = useState<StorageFile | null>(null)
  const [openMenu, setOpenMenu] = useState<{ fileId: string; anchorEl: HTMLElement } | null>(null)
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

  const folderList = useDriveFolders({ folders, selectedFolderId, activeView, searchQuery, files })
  const {
    childFoldersHere, folderById, activeBreadcrumb, folderStats, getFolderPathLabel,
    allFlatFolders,
  } = folderList

  const fileList = useDriveFiles({
    searchQuery, files, activeView, viewLayout, selectedFolderId, sortField, sortDir,
    onVisibleFilesChange, childFoldersHere, selectedKeys,
  })
  const {
    orderedSelectKeys, allVisibleSelected, totalSelectedCount, selectedFileIds, visibleFiles,
    selectedFolderIds,
  } = fileList

  const anyModalOpen = createFolderModal.open || Boolean(renameFolderModal.folder) ||
    Boolean(renameFileModal.file) || moveModal.ids.length > 0
  const { clearSelection, toggleSelectAll, handleSelectionMouseDown, selectByKey } = useDriveSelection({
    setSelectedKeys,
    lastAnchorKeyRef,
    orderedSelectKeys,
    allVisibleSelected,
    anyModalOpen,
    selectedKeys,
    selectionAreaRef,
    setMarqueeRect,
    suppressNextClickRef,
  })

  const drag = useDriveDrag({
    canUpload, activeView, selectedFolderId, files, onMoveFiles, onUploadFiles, selectedKeys,
    selectedFileIds,
  })
  const {
    draggingInternalOverPane, handleWorkspaceDragEnter, handleWorkspaceDragOver,
    handleWorkspaceDragLeave, handleWorkspaceDrop, draggingExternal,
    handleFileDragStart,
  } = drag

  useEffect(() => {
    if (disableHotkeys || anyModalOpen) return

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

  const { renderFileActions, renderFileMenu } = driveFileActions({
    activeView, canUpload, onToggleStarFile, onPreviewFile, onDownloadFile, setDetailsFile,
    setOpenMenu, openMenu, setRenameFileModal, setMoveModal, onAddFilesToShelf,
    onRequestBatchTag, onTrashOrDeleteFile, onRestoreFile,
  })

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
      <DriveToolbar
        activeView={activeView}
        onSelectFolder={onSelectFolder}
        selectedFolderId={selectedFolderId}
        activeBreadcrumb={activeBreadcrumb}
        searchQuery={searchQuery}
        onSearchChange={onSearchChange}
        paneMode={paneMode}
        canUpload={canUpload}
        visibleFiles={visibleFiles}
        onEmptyTrash={onEmptyTrash}
        setCreateFolderModal={setCreateFolderModal}
        onTriggerUploadPicker={onTriggerUploadPicker}
        layout={layout}
      />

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
        <SelectionActions
          selectedKeys={selectedKeys}
          onDownloadFile={onDownloadFile}
          onDownloadFilesZip={onDownloadFilesZip}
          clearSelection={clearSelection}
          toggleSelectAll={toggleSelectAll}
          activeView={activeView}
          zipProgress={zipProgress}
          canUpload={canUpload}
          setMoveModal={setMoveModal}
          selectedFolderId={selectedFolderId}
          onAddFilesToShelf={onAddFilesToShelf}
          onRequestBatchRename={onRequestBatchRename}
          onRequestBatchTag={onRequestBatchTag}
          onBatchAction={onBatchAction}
          onBatchDeleteItems={onBatchDeleteItems}
          fileList={fileList}
        />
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
            <DriveFolders
              childFoldersHere={childFoldersHere}
              toggleSelectAll={toggleSelectAll}
              viewLayout={viewLayout}
              selectedKeys={selectedKeys}
              suppressNextClickRef={suppressNextClickRef}
              selectByKey={selectByKey}
              onSelectFolder={onSelectFolder}
              folderStats={folderStats}
              onDownloadFolderZip={onDownloadFolderZip}
              zipProgress={zipProgress}
              canUpload={canUpload}
              setRenameFolderModal={setRenameFolderModal}
              onDeleteFolder={onDeleteFolder}
              fileList={fileList}
              drag={drag}
            />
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
              <DriveGrid
                toggleSelectAll={toggleSelectAll}
                canUpload={canUpload}
                activeView={activeView}
                paneMode={paneMode}
                iconZoom={iconZoom}
                selectedKeys={selectedKeys}
                downloadingIds={downloadingIds}
                failedThumbs={failedThumbs}
                folderById={folderById}
                suppressNextClickRef={suppressNextClickRef}
                selectByKey={selectByKey}
                onToggleStarFile={onToggleStarFile}
                setOpenMenu={setOpenMenu}
                renderFileMenu={renderFileMenu}
                onPreviewFile={onPreviewFile}
                onDownloadFile={onDownloadFile}
                setDetailsFile={setDetailsFile}
                handleFileDragStart={handleFileDragStart}
                setFailedThumbs={setFailedThumbs}
                onFocusFile={onFocusFile}
                fileList={fileList}
              />
            ) : viewLayout === 'compact' ? (
              /* Compact Dense Single-line File View */
              <DriveCompact
                toggleSelectAll={toggleSelectAll}
                canUpload={canUpload}
                activeView={activeView}
                selectedKeys={selectedKeys}
                downloadingIds={downloadingIds}
                folderById={folderById}
                suppressNextClickRef={suppressNextClickRef}
                selectByKey={selectByKey}
                handleFileDragStart={handleFileDragStart}
                onFocusFile={onFocusFile}
                onPreviewFile={onPreviewFile}
                setDetailsFile={setDetailsFile}
                renderFileActions={renderFileActions}
                fileList={fileList}
              />
            ) : (
              /* List / Table View */
              <DriveTable
                toggleSelectAll={toggleSelectAll}
                allVisibleSelected={allVisibleSelected}
                expandedListFolderIds={expandedListFolderIds}
                files={files}
                setExpandedListFolderIds={setExpandedListFolderIds}
                onSelectFolder={onSelectFolder}
                onPreviewFile={onPreviewFile}
                visibleFiles={visibleFiles}
                selectedKeys={selectedKeys}
                downloadingIds={downloadingIds}
                suppressNextClickRef={suppressNextClickRef}
                selectByKey={selectByKey}
                canUpload={canUpload}
                activeView={activeView}
                handleFileDragStart={handleFileDragStart}
                onFocusFile={onFocusFile}
                setDetailsFile={setDetailsFile}
                renderFileActions={renderFileActions}
                folderList={folderList}
              />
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
