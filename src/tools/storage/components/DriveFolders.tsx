import { formatBytes } from '@/shared/utils/format'
import {
  CheckSquare, Download,
  Edit3, Folder, Square, Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type BatchZipProgress
} from '../storageService'
import type {
  StorageFolder, StorageViewLayout
} from '../types'
import type { FolderTreeStat } from '@/tools/storage/utils/arkeQuery'
import type { useDriveFiles } from './useDriveFiles'
import type { useDriveDrag } from './useDriveDrag'

interface Props {
  childFoldersHere: StorageFolder[]
  toggleSelectAll: () => void
  viewLayout: StorageViewLayout
  selectedKeys: Set<string>
  suppressNextClickRef: React.MutableRefObject<boolean>
  selectByKey: (key: string, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; }) => void
  onSelectFolder: (folderId: string | null) => void
  folderStats: Map<string, FolderTreeStat>
  onDownloadFolderZip: ((folder: StorageFolder) => void) | undefined
  zipProgress: BatchZipProgress | null | undefined
  canUpload: boolean
  setRenameFolderModal: React.Dispatch<React.SetStateAction<{ folder: StorageFolder | null; name: string; submitting: boolean; }>>
  onDeleteFolder: (folder: StorageFolder) => Promise<void>
  fileList: ReturnType<typeof useDriveFiles>
  drag: ReturnType<typeof useDriveDrag>
}

export function DriveFolders({
  childFoldersHere, toggleSelectAll, viewLayout, selectedKeys, suppressNextClickRef,
  selectByKey, onSelectFolder, folderStats, onDownloadFolderZip, zipProgress, canUpload,
  setRenameFolderModal, onDeleteFolder, fileList, drag,
}: Props) {
  const {
    visibleFiles, allVisibleSelected, orderedSelectKeys, totalSelectedCount
  } = fileList
  const {
    dragTargetFolderId, handleFolderCardDragOver, setDragTargetFolderId,
    handleFolderCardDrop
  } = drag

  return (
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
  )
}
