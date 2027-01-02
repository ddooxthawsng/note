import { getSquooshBadge } from './getSquooshBadge'
import {
  type DragEvent
} from 'react'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import {
  CheckSquare, Folder, Square
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  isPreviewableStorageFile
} from '../storageService'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import type {
  StorageDriveViewMode,
  StorageFile,
  StorageFolder
} from '../types'
import type { useDriveFiles } from './useDriveFiles'

interface Props {
  toggleSelectAll: () => void
  canUpload: boolean
  activeView: StorageDriveViewMode
  selectedKeys: Set<string>
  downloadingIds: Set<string>
  folderById: Map<string, StorageFolder>
  suppressNextClickRef: React.MutableRefObject<boolean>
  selectByKey: (key: string, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; }) => void
  handleFileDragStart: (e: DragEvent<HTMLElement>, file: StorageFile) => void
  onFocusFile: ((file: StorageFile | null) => void) | undefined
  onPreviewFile: (file: StorageFile) => void
  setDetailsFile: React.Dispatch<React.SetStateAction<StorageFile | null>>
  renderFileActions: (file: StorageFile, previewKind: boolean, isDownloading: boolean, compact: boolean) => React.JSX.Element
  fileList: ReturnType<typeof useDriveFiles>
}

export function DriveCompact({
  toggleSelectAll, canUpload, activeView, selectedKeys, downloadingIds, folderById,
  suppressNextClickRef, selectByKey, handleFileDragStart, onFocusFile, onPreviewFile,
  setDetailsFile, renderFileActions, fileList,
}: Props) {
  const {
    allVisibleSelected, orderedSelectKeys, visibleFiles
  } = fileList

  return (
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

              {renderFileActions(file, !!previewKind, isDownloading, true)}
            </div>
          )
        })}
      </div>
    </div>
  )
}
