import type { ReactNode } from 'react'
import { Download, Eye, FolderInput, Sparkles, Star, X } from 'lucide-react'
import { useMediaQuery } from '@/shared/hooks/useMediaQuery'
import { getFileDownloadUrl } from '@/shared/lib/apiClient'
import { Sheet, SheetContent, SheetTitle } from '@/shared/ui'
import { formatDateTime } from '@/shared/utils/format'
import { formatStorageBytes, isPreviewableStorageFile } from '../storageService'
import type { StorageFile } from '../types'

interface DriveDetailsDrawerProps {
  file: StorageFile | null
  canUpload: boolean
  failedThumbs: Set<string>
  folderPathLabel: string
  renderMimeIcon: (file: StorageFile, size?: number) => ReactNode
  onThumbError: (fileId: string) => void
  onClose: () => void
  onPreview: (file: StorageFile) => void
  onDownload: (file: StorageFile) => void
  onToggleStar: (file: StorageFile) => void
  onMove: (file: StorageFile) => void
}

export default function DriveDetailsDrawer({
  file,
  canUpload,
  failedThumbs,
  folderPathLabel,
  renderMimeIcon,
  onThumbError,
  onClose,
  onPreview,
  onDownload,
  onToggleStar,
  onMove,
}: DriveDetailsDrawerProps) {
  const isXl = useMediaQuery('(min-width: 1280px)')
  if (!file) return null

  const drawerBody = (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-hairline pb-3 dark:border-gray-800">
        <span className="font-serif text-base text-ink dark:text-gray-100">
          Chi tiết tệp
        </span>
        <button
          type="button"
          aria-label="Đóng chi tiết"
          onClick={onClose}
          className="rounded-lg p-1 text-ink-muted hover:bg-canvas-card dark:hover:bg-dark"
        >
          <X size={16} />
        </button>
      </div>

      <div className="mt-4 space-y-4">
        <div className="flex h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-hairline bg-canvas-soft dark:border-gray-800 dark:bg-dark">
          {isPreviewableStorageFile(file) === 'image' &&
          !failedThumbs.has(file.id) &&
          file.fileKey ? (
            <img
              src={getFileDownloadUrl(file.fileKey)}
              alt={file.fileName}
              onError={() => onThumbError(file.id)}
              className="h-full w-full object-contain"
            />
          ) : (
            renderMimeIcon(file, 44)
          )}
        </div>

        <div>
          <div className="break-words text-sm font-semibold text-ink dark:text-gray-100">
            {file.fileName}
          </div>
          <div className="mt-1 text-xs text-ink-muted">
            {folderPathLabel}
          </div>
        </div>

        {file.compressedFromBytes && file.compressedFromBytes > file.sizeBytes && (
          <div className="rounded-xl border border-success/30 bg-success/10 p-3 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-success">
              <Sparkles size={13} />
              <span>Đã tối ưu bởi Rust Squoosh</span>
            </div>
            <div className="mt-1 text-ink-body dark:text-gray-200">
              {formatStorageBytes(file.compressedFromBytes)} →{' '}
              <strong>{formatStorageBytes(file.sizeBytes)}</strong> (Tiết kiệm{' '}
              {formatStorageBytes(file.compressedFromBytes - file.sizeBytes)} ·{' '}
              {Math.round(
                ((file.compressedFromBytes - file.sizeBytes) / file.compressedFromBytes) * 100,
              )}
              %)
            </div>
          </div>
        )}

        <dl className="space-y-2 rounded-xl border border-hairline bg-canvas-soft/70 p-3 text-xs dark:border-gray-800 dark:bg-dark/60">
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Dung lượng</dt>
            <dd className="font-mono font-medium text-ink dark:text-gray-100">
              {formatStorageBytes(file.sizeBytes)}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Định dạng MIME</dt>
            <dd className="truncate font-mono text-ink dark:text-gray-200">
              {file.mimeType}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Lưu trữ / Nguồn</dt>
            <dd className="text-ink dark:text-gray-200">
              {(file.storageProvider || 'd1').toUpperCase()} ·{' '}
              {file.uploadScope === 'sync' ? `Sync (${file.machineName || 'PC'})` : file.sourceType}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Tạo lúc</dt>
            <dd className="text-ink dark:text-gray-200">
              {formatDateTime(file.createdAt)}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Cập nhật</dt>
            <dd className="text-ink dark:text-gray-200">
              {formatDateTime(file.updatedAt)}
            </dd>
          </div>
        </dl>

        <div className="grid grid-cols-2 gap-2">
          {isPreviewableStorageFile(file) && (
            <button
              type="button"
              onClick={() => onPreview(file)}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <Eye size={14} />
              <span>Xem trước</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onDownload(file)}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover"
          >
            <Download size={14} />
            <span>Tải xuống</span>
          </button>
          {canUpload && !file.isDeleted && (
            <>
              <button
                type="button"
                onClick={() => onToggleStar(file)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <Star
                  size={14}
                  className={file.isStarred ? 'text-warning' : ''}
                  fill={file.isStarred ? 'currentColor' : 'none'}
                />
                <span>{file.isStarred ? 'Bỏ sao' : 'Gắn sao'}</span>
              </button>
              <button
                type="button"
                onClick={() => onMove(file)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <FolderInput size={14} />
                <span>Di chuyển</span>
              </button>
            </>
          )}
        </div>
      </div>
    </>
  )

  if (isXl) {
    return (
      <aside className="w-80 shrink-0 overflow-y-auto rounded-2xl border border-hairline bg-canvas p-4 shadow-sm dark:border-gray-800 dark:bg-dark-elevated">
        {drawerBody}
      </aside>
    )
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent side="right" hideCloseButton className="w-80 max-w-[90vw] overflow-y-auto p-4">
        <SheetTitle className="sr-only">Chi tiết tệp</SheetTitle>
        {drawerBody}
      </SheetContent>
    </Sheet>
  )
}
