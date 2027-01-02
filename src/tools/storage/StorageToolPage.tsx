import { useStorageTabs } from './useStorageTabs'
import { useStorageScope } from './useStorageScope'
import { useStorageUpload } from './useStorageUpload'
import { useStorageDownloads } from './useStorageDownloads'
import { useWindowsSync } from './useWindowsSync'
import { storageFolders } from './storageFolders'
import { storageFileActions } from './storageFileActions'
import { StorageHeader } from './StorageHeader'
import { useStoragePreview } from './useStoragePreview'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  AlertTriangle
} from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { formatBytes } from '@/shared/utils/format'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import DriveBatchRenameModal from './components/DriveBatchRenameModal'
import DriveDuplicatesModal from './components/DriveDuplicatesModal'
import DrivePreviewPane from './components/DrivePreviewPane'
import DriveQuickLookModal,{ type QuickLookState } from './components/DriveQuickLookModal'
import DriveShelfBar from './components/DriveShelfBar'
import DriveTabBar from './components/DriveTabBar'
import StorageDriveView from './components/StorageDriveView'
import StorageSettingsTab from './components/StorageSettingsTab'
import StorageSidebar from './components/StorageSidebar'
import {
  DEFAULT_STORAGE_CONFIG, getStorageOverview,
  isPreviewableStorageFile,
  mergeStorageMachine
} from './storageService'
import type {
  StorageCompressionConfig,
  StorageDriveViewMode,
  StorageFile,
  StorageFolder, StorageQuota
} from './types'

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
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const {
    prefsHydratedUid, setMachines, allCombinedFiles, storageScope, selectedMachineId,
    machineIdentity, scopedFolders, scopedActiveFiles, userMutatedScopeRef, setStorageScope,
    setSelectedMachineId, setMachineIdentity, viewCounts, machines, fileCountByFolder,
    tagCounts, activeTag,
  } = useStorageScope({ user, folders, activeFiles, trashFiles, searchQuery })

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [focusedFileId, setFocusedFileId] = useState<string | null>(null)
  const [visibleFilesList, setVisibleFilesList] = useState<StorageFile[]>([])
  const [batchRenameTargetFiles, setBatchRenameTargetFiles] = useState<StorageFile[] | null>(null)
  const [duplicatesModalOpen, setDuplicatesModalOpen] = useState(false)

  const {
    handleAddTab, tabs, activeTabId, pinnedKeys, dualPaneOpen, splitPreviewOpen,
    handleSelectTab, handleCloseTab, handleTogglePinTab, setDualPaneOpen,
    handleToggleSplitPreview, shelfFiles, setShelfFileIds, setActivePaneId, activePaneId,
    handleAddFilesToShelf, secondaryPane, setSecondaryPane,
  } = useStorageTabs({
    user, prefsHydratedUid, setActiveView, setSelectedFolderId, activeView, selectedFolderId,
    folders, searchQuery, activeFiles, setSearchQuery,
  })

  // Signals from Sidebar into DriveView modals
  const [createFolderSignal, setCreateFolderSignal] = useState<{
    parentId: string | null
    nonce: number
  } | null>(null)
  const [renameFolderSignal, setRenameFolderSignal] = useState<{
    folder: StorageFolder
    nonce: number
  } | null>(null)

  // Preview Modal (Quick Look) state + async race guard
  const previewReqIdRef = useRef(0)
  const [previewState, setPreviewState] = useState<QuickLookState>({
    file: null,
    url: null,
    kind: null,
    loading: false,
  })

  function closePreviewModal() {
    previewReqIdRef.current += 1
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

  const focusedFile = useMemo(
    () => (focusedFileId ? allCombinedFiles.find((f) => f.id === focusedFileId) ?? null : null),
    [focusedFileId, allCombinedFiles],
  )

  const previewableVisibleFiles = useMemo(
    () => visibleFilesList.filter((f) => Boolean(isPreviewableStorageFile(f))),
    [visibleFilesList],
  )

  const currentQuickLookIndex = useMemo(() => {
    if (!previewState.file) return -1
    return previewableVisibleFiles.findIndex((f) => f.id === previewState.file!.id)
  }, [previewState.file, previewableVisibleFiles])

  const handleFocusFile = useCallback((file: StorageFile | null) => {
    setFocusedFileId(file ? file.id : null)
  }, [])

  const handleVisibleFilesChange = useCallback((next: StorageFile[]) => {
    setVisibleFilesList(next)
  }, [])

  function getFolderNameOrRoot(folderId: string | null): string {
    if (!folderId) return 'Kho của tôi'
    return folders.find((f) => f.id === folderId)?.name ?? 'Thư mục'
  }

  const {
    handleEmptyTrash, handleMoveFiles, handleRequestBatchTag, handleToggleStarFile,
    handleRenameFile, handleTrashOrDeleteFile, handleRestoreFile, handleBatchAction,
    handleUpdateFileTags, handleApplyBatchRename,
  } = storageFileActions({
    canUpload, setActiveFiles, setQuota, setTrashFiles, activeFiles, trashFiles,
    loadStorageData,
  })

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

  const {
    handleDeleteFolder, handleCreateFolder, handleRenameFolder, handleBatchDeleteItems,
  } = storageFolders({
    canUpload, storageScope, selectedMachineId, machineIdentity, setFolders,
    setExpandedFolderIds, setActiveView, setSelectedFolderId, setQuota, folders, activeFiles,
    setActiveFiles, setTrashFiles, selectedFolderId,
  })

  const { fileInputRef, handleUploadFiles, uploadQueue, setUploadQueue } = useStorageUpload({
    canUpload, quota, user, compressionConfig, activeView, selectedFolderId,
    sessionAutoCompress, storageScope, selectedMachineId, machineIdentity, setActiveFiles,
    setQuota,
  })

  const handlePreviewFile = useStoragePreview({
    previewReqIdRef,
    setPreviewState,
    closePreviewModal,
  })

  const {
    handleDownloadFilesZip, downloadingIds, zipProgress, handleDownloadFolderZip,
    handleDownloadFile,
  } = useStorageDownloads({ folders, scopedFolders, scopedActiveFiles })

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

  const { runWindowsSync, syncingWin, winProgress, syncHistoryRefreshNonce } = useWindowsSync({
    user, setMachineIdentity, setActiveFiles, setTrashFiles, setFolders, setMachines,
    setQuota, loadStorageData,
  })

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
      <StorageHeader
        activeTab={activeTab}
        setMobileSidebarOpen={setMobileSidebarOpen}
        quota={quota}
        switchTab={switchTab}
        refreshing={refreshing}
        loading={loading}
        loadStorageData={loadStorageData}
        canUpload={canUpload}
        fileInputRef={fileInputRef}
        setCreateFolderSignal={setCreateFolderSignal}
        selectedFolderId={selectedFolderId}
        viewCounts={viewCounts}
        handleEmptyTrash={handleEmptyTrash}
      />

      {/* Free Tier Quota Guardrail Banner (80% warning / 95% blocked) */}
      {(quota.quotaStatus === 'warn' || quota.quotaStatus === 'blocked' || quota.usedPercent >= 80) && (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-medium',
            quota.usedPercent >= 95 || quota.quotaStatus === 'blocked'
              ? 'border-status-err/50 bg-status-err/15 text-status-err'
              : 'border-amber-400/50 bg-amber-500/15 text-amber-700 dark:text-amber-300',
          )}
        >
          <span className="flex items-center gap-2">
            <AlertTriangle size={16} className="shrink-0" />
            {quota.usedPercent >= 95 || quota.quotaStatus === 'blocked'
              ? `Kho lưu trữ đã đạt ${quota.usedPercent}% (>=95%) giới hạn Free Tier (${quota.backend.toUpperCase()}). Thao tác tải lên đã bị chặn để tránh phát sinh phí.`
              : `Cảnh báo dung lượng: Kho lưu trữ đã dùng ${quota.usedPercent}% (${formatBytes(quota.usedBytes)}/${formatBytes(quota.limitBytes)}).`}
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
            tagCounts={tagCounts}
            activeTag={activeTag}
            onSelectTag={(tag) => {
              setActiveView('all')
              setSearchQuery((prev) =>
                activeTag?.toLowerCase() === tag.toLowerCase()
                  ? prev.replace(/(?:^|\s)tag:[^\s]+/gi, '').trim()
                  : `tag:${tag}`,
              )
            }}
            onOpenFolderInNewTab={(folder) => handleAddTab(folder)}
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

          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <DriveTabBar
              tabs={tabs}
              activeTabId={activeTabId}
              pinnedKeys={pinnedKeys}
              dualPaneOpen={dualPaneOpen}
              splitPreviewOpen={splitPreviewOpen}
              onSelectTab={handleSelectTab}
              onCloseTab={handleCloseTab}
              onAddTab={() => handleAddTab()}
              onTogglePinTab={handleTogglePinTab}
              onToggleDualPane={() => setDualPaneOpen((v) => !v)}
              onToggleSplitPreview={handleToggleSplitPreview}
              onOpenInsights={() => setDuplicatesModalOpen(true)}
            />

            <DriveShelfBar
              files={shelfFiles}
              targetFolderName={getFolderNameOrRoot(selectedFolderId)}
              canUpload={canUpload}
              onRemoveFile={(id) => setShelfFileIds((prev) => prev.filter((x) => x !== id))}
              onClearShelf={() => setShelfFileIds([])}
              onMoveAllHere={() => {
                const ids = shelfFiles.map((f) => f.id)
                void handleMoveFiles(ids, activeView === 'all' ? selectedFolderId : null)
                setShelfFileIds([])
              }}
              onDownloadZip={() => void handleDownloadFilesZip(shelfFiles, 'khay-gom-tep.zip')}
              onBatchRename={() => setBatchRenameTargetFiles(shelfFiles)}
              onBatchTag={() => void handleRequestBatchTag(shelfFiles.map((f) => f.id))}
            />

            <div className="flex min-w-0 items-start gap-4">
              <div
                className={cn(
                  'grid min-w-0 flex-1 gap-4',
                  dualPaneOpen ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1',
                )}
              >
                <div
                  onMouseDown={() => setActivePaneId('primary')}
                  className={cn(
                    'min-w-0 rounded-2xl',
                    dualPaneOpen && activePaneId === 'primary' && 'ring-1 ring-accent/40',
                  )}
                >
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
                  paneMode={dualPaneOpen}
                  focusedFileId={focusedFileId}
                  disableHotkeys={
                    Boolean(previewState.file) ||
                    Boolean(batchRenameTargetFiles && batchRenameTargetFiles.length > 0) ||
                    duplicatesModalOpen ||
                    (dualPaneOpen && activePaneId !== 'primary')
                  }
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
                  onFocusFile={handleFocusFile}
                  onVisibleFilesChange={handleVisibleFilesChange}
                  onUpdateFileTags={handleUpdateFileTags}
                  onAddFilesToShelf={handleAddFilesToShelf}
                  onRequestBatchRename={(targets) => setBatchRenameTargetFiles(targets)}
                  onRequestBatchTag={(ids) => void handleRequestBatchTag(ids)}
                  externalCreateFolderModalSignal={createFolderSignal}
                  externalRenameFolderModal={renameFolderSignal}
                />
                </div>

                {dualPaneOpen && (
                  <div
                    onMouseDown={() => setActivePaneId('secondary')}
                    className={cn(
                      'min-w-0 rounded-2xl',
                      activePaneId === 'secondary' && 'ring-1 ring-accent/40',
                    )}
                  >
                  <StorageDriveView
                    activeView={secondaryPane.view}
                    selectedFolderId={secondaryPane.folderId}
                    folders={scopedFolders}
                    files={allCombinedFiles}
                    loading={loading}
                    quota={quota}
                    canUpload={canUpload}
                    searchQuery={secondaryPane.searchQuery}
                    onSearchChange={(q) =>
                      setSecondaryPane((prev) => ({ ...prev, searchQuery: q }))
                    }
                    uploadQueue={[]}
                    onClearFinishedUploads={() => undefined}
                    downloadingIds={downloadingIds}
                    zipProgress={zipProgress}
                    paneMode
                    focusedFileId={focusedFileId}
                    disableHotkeys={
                      Boolean(previewState.file) ||
                      Boolean(batchRenameTargetFiles && batchRenameTargetFiles.length > 0) ||
                      duplicatesModalOpen ||
                      activePaneId !== 'secondary'
                    }
                    onSelectFolder={(folderId) =>
                      setSecondaryPane((prev) => ({ ...prev, view: 'all', folderId }))
                    }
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
                    onFocusFile={handleFocusFile}
                    onUpdateFileTags={handleUpdateFileTags}
                    onAddFilesToShelf={handleAddFilesToShelf}
                    onRequestBatchRename={(targets) => setBatchRenameTargetFiles(targets)}
                    onRequestBatchTag={(ids) => void handleRequestBatchTag(ids)}
                  />
                  </div>
                )}
              </div>

              {splitPreviewOpen && !dualPaneOpen && (
                <DrivePreviewPane
                  file={focusedFile}
                  folderPathLabel={focusedFile ? getFolderNameOrRoot(focusedFile.folderId) : ''}
                  canUpload={canUpload}
                  onClose={handleToggleSplitPreview}
                  onQuickLook={(file) => void handlePreviewFile(file)}
                  onDownload={(file) => void handleDownloadFile(file)}
                  onUpdateTags={handleUpdateFileTags}
                  onAddToShelf={(file) => handleAddFilesToShelf([file.id])}
                />
              )}
            </div>
          </div>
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

      {/* Quick Look Modal (Rich Multi-Format + ZIP Inspector + Arrow Stepping) */}
      <DriveQuickLookModal
        state={previewState}
        backend={quota.backend}
        currentIndex={currentQuickLookIndex}
        totalCount={previewableVisibleFiles.length}
        onClose={closePreviewModal}
        onStep={(delta) => {
          const nextIdx = currentQuickLookIndex + delta
          const nextFile = previewableVisibleFiles[nextIdx]
          if (nextFile) void handlePreviewFile(nextFile)
        }}
        onDownload={(file) => void handleDownloadFile(file)}
        onSelectSheet={(idx) =>
          setPreviewState((prev) => ({ ...prev, activeSheetIdx: idx }))
        }
      />

      {/* Batch Rename Modal */}
      <DriveBatchRenameModal
        files={batchRenameTargetFiles ?? []}
        open={Boolean(batchRenameTargetFiles && batchRenameTargetFiles.length > 0)}
        onClose={() => setBatchRenameTargetFiles(null)}
        onApply={handleApplyBatchRename}
      />

      {/* Storage Insights & Duplicates Modal */}
      <DriveDuplicatesModal
        files={scopedActiveFiles}
        open={duplicatesModalOpen}
        canUpload={canUpload}
        getFolderName={getFolderNameOrRoot}
        onClose={() => setDuplicatesModalOpen(false)}
        onLocateFile={(file) => {
          setActiveView('all')
          setSelectedFolderId(file.folderId ?? null)
          setFocusedFileId(file.id)
        }}
        onTrashFile={(file) => handleTrashOrDeleteFile(file, false)}
      />
      </div>
    </div>
  )
}
