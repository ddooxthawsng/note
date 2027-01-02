import { Download, FolderInput, Inbox, Tag, TextCursorInput, Trash2, X } from 'lucide-react'
import { formatBytes } from '@/shared/utils/format'
import type { StorageFile } from '../types'

interface DriveShelfBarProps {
  files: StorageFile[]
  targetFolderName: string
  canUpload: boolean
  onRemoveFile: (fileId: string) => void
  onClearShelf: () => void
  onMoveAllHere: () => void
  onDownloadZip: () => void
  onBatchRename: () => void
  onBatchTag: () => void
}

export default function DriveShelfBar({
  files,
  targetFolderName,
  canUpload,
  onRemoveFile,
  onClearShelf,
  onMoveAllHere,
  onDownloadZip,
  onBatchRename,
  onBatchTag,
}: DriveShelfBarProps) {
  if (files.length === 0) return null

  const totalBytes = files.reduce((sum, f) => sum + Math.max(0, f.sizeBytes || 0), 0)

  return (
    <div className="sticky top-2 z-20 flex flex-col gap-2 rounded-2xl border border-brass/50 bg-ground px-3.5 py-2.5 shadow-md">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink">
          <Inbox size={15} className="text-brass" />
          <span>Khay gom tệp ({files.length})</span>
          <span className="font-mono text-[11px] font-normal tabular-nums text-ink-muted">
            {formatBytes(totalBytes)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canUpload && (
            <button
              type="button"
              onClick={onMoveAllHere}
              title={`Chuyển tất cả vào "${targetFolderName}"`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-xs font-medium text-white transition hover:bg-accent-hover"
            >
              <FolderInput size={13} />
              <span>Chuyển tất cả vào đây</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDownloadZip}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink-body transition hover:bg-panel"
          >
            <Download size={13} />
            <span>Tải ZIP gộp</span>
          </button>
          {canUpload && (
            <>
              <button
                type="button"
                onClick={onBatchRename}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink-body transition hover:bg-panel"
              >
                <TextCursorInput size={13} />
                <span>Đổi tên hàng loạt</span>
              </button>
              <button
                type="button"
                onClick={onBatchTag}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink-body transition hover:bg-panel"
              >
                <Tag size={13} />
                <span>Gắn tag</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClearShelf}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-rail px-2 text-xs text-ink-muted transition hover:border-status-err/40 hover:text-status-err"
          >
            <Trash2 size={13} />
            <span>Xóa khay</span>
          </button>
        </div>
      </div>

      {/* Removable File Chips */}
      <div className="flex flex-wrap gap-1.5">
        {files.slice(0, 12).map((file) => (
          <span
            key={file.id}
            className="inline-flex max-w-[200px] items-center gap-1 rounded-full border border-line bg-rail px-2 py-0.5 text-[11px] text-ink"
          >
            <span className="truncate">{file.fileName}</span>
            <button
              type="button"
              aria-label={`Bỏ ${file.fileName} khỏi khay`}
              onClick={() => onRemoveFile(file.id)}
              className="rounded-full p-0.5 text-ink-muted hover:bg-panel hover:text-ink"
            >
              <X size={10} />
            </button>
          </span>
        ))}
        {files.length > 12 && (
          <span className="inline-flex items-center rounded-full bg-panel px-2 py-0.5 text-[11px] text-ink-muted">
            +{files.length - 12} tệp khác
          </span>
        )}
      </div>
    </div>
  )
}
