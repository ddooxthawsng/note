import {
  Download, FolderInput, Inbox, Loader2, RotateCcw, Star,
  Tag,
  TextCursorInput,
  Trash2, X
} from 'lucide-react'
import {
  type BatchZipProgress
} from '../storageService'
import type {
  BatchStorageAction,
  StorageDriveViewMode,
  StorageFile
} from '../types'
import type { useDriveFiles } from './useDriveFiles'

interface Props {
  selectedKeys: Set<string>
  onDownloadFile: (file: StorageFile) => void
  onDownloadFilesZip: ((files: StorageFile[]) => void) | undefined
  clearSelection: () => void
  toggleSelectAll: () => void
  activeView: StorageDriveViewMode
  zipProgress: BatchZipProgress | null | undefined
  canUpload: boolean
  setMoveModal: React.Dispatch<React.SetStateAction<{ ids: string[]; title: string; targetFolderId: string | null; submitting: boolean; }>>
  selectedFolderId: string | null
  onAddFilesToShelf: ((fileIds: string[]) => void) | undefined
  onRequestBatchRename: ((targetFiles: StorageFile[]) => void) | undefined
  onRequestBatchTag: ((fileIds: string[]) => void) | undefined
  onBatchAction: (ids: string[], action: BatchStorageAction, folderId?: string | null) => Promise<void>
  onBatchDeleteItems: (folderIds: string[], fileIds: string[]) => Promise<void>
  fileList: ReturnType<typeof useDriveFiles>
}

export function SelectionActions({
  selectedKeys, onDownloadFile, onDownloadFilesZip, clearSelection, toggleSelectAll,
  activeView, zipProgress, canUpload, setMoveModal, selectedFolderId, onAddFilesToShelf,
  onRequestBatchRename, onRequestBatchTag, onBatchAction, onBatchDeleteItems, fileList,
}: Props) {
  const {
    visibleFiles, selectedFolderIds, selectedFileIds, allVisibleSelected,
    orderedSelectKeys, totalSelectedCount
  } = fileList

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
  return (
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
  )
}
