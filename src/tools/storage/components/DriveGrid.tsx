import { getSquooshBadge } from './getSquooshBadge'
import {
  type DragEvent
} from 'react'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import {
  CheckSquare, Download, Eye, Info, Loader2, MoreVertical, Sparkles,
  Square,
  Star
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import AuthStorageImage from './AuthStorageImage'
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
  paneMode: boolean
  iconZoom: number
  selectedKeys: Set<string>
  downloadingIds: Set<string>
  failedThumbs: Set<string>
  folderById: Map<string, StorageFolder>
  suppressNextClickRef: React.MutableRefObject<boolean>
  selectByKey: (key: string, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; }) => void
  onToggleStarFile: (file: StorageFile) => void
  setOpenMenu: React.Dispatch<React.SetStateAction<{ fileId: string; anchorEl: HTMLElement; } | null>>
  renderFileMenu: (file: StorageFile, previewKind: boolean) => React.ReactNode
  onPreviewFile: (file: StorageFile) => void
  onDownloadFile: (file: StorageFile) => void
  setDetailsFile: React.Dispatch<React.SetStateAction<StorageFile | null>>
  handleFileDragStart: (e: DragEvent<HTMLElement>, file: StorageFile) => void
  setFailedThumbs: React.Dispatch<React.SetStateAction<Set<string>>>
  onFocusFile: ((file: StorageFile | null) => void) | undefined
  fileList: ReturnType<typeof useDriveFiles>
}

export function DriveGrid({
  toggleSelectAll, canUpload, activeView, paneMode, iconZoom, selectedKeys, downloadingIds,
  failedThumbs, folderById, suppressNextClickRef, selectByKey, onToggleStarFile,
  setOpenMenu, renderFileMenu, onPreviewFile, onDownloadFile, setDetailsFile,
  handleFileDragStart, setFailedThumbs, onFocusFile, fileList,
}: Props) {
  const {
    allVisibleSelected, orderedSelectKeys, visibleFiles
  } = fileList

  return (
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
                    {renderFileMenu(file, Boolean(previewKind))}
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
  )
}
