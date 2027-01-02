import { useMemo } from 'react'
import { CheckSquare, Download, Eye, Image as ImageIcon, Square, Star } from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { formatBytes } from '@/shared/utils/format'
import { groupPhotosByMonth } from '../utils/arkeQuery'
import AuthStorageImage from './AuthStorageImage'
import type { StorageFile } from '../types'

interface DrivePhotosViewProps {
  files: StorageFile[]
  selectedKeys: Set<string>
  failedThumbs: Set<string>
  iconZoom: number
  canUpload: boolean
  onSelectByKey: (key: string, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => void
  onFocusFile: (file: StorageFile) => void
  onQuickLook: (file: StorageFile) => void
  onDownload: (file: StorageFile) => void
  onToggleStar: (file: StorageFile) => void
  onThumbError: (fileId: string) => void
}

export default function DrivePhotosView({
  files,
  selectedKeys,
  failedThumbs,
  iconZoom,
  canUpload,
  onSelectByKey,
  onFocusFile,
  onQuickLook,
  onDownload,
  onToggleStar,
  onThumbError,
}: DrivePhotosViewProps) {
  const groups = useMemo(() => groupPhotosByMonth(files), [files])
  const tileSize = Math.max(96, Math.min(240, iconZoom || 160))

  if (groups.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 px-4 py-16 text-center">
        <ImageIcon size={40} className="text-ink-muted/40" />
        <p className="text-sm font-medium text-ink">Chưa có hình ảnh nào trong phạm vi này.</p>
        <p className="text-xs text-ink-muted">
          Tải ảnh lên hoặc chuyển bộ lọc tìm kiếm để xem theo dòng thời gian.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6 p-3.5">
      {groups.map((group) => (
        <section key={group.monthKey} className="space-y-2.5">
          <div className="sticky top-0 z-10 flex items-center justify-between rounded-lg bg-rail/95 px-2 py-1.5 border border-line/60">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink">
              {group.label}
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-ink-muted">
              {group.files.length} ảnh
            </span>
          </div>

          <div
            className="grid gap-2.5"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(${tileSize}px, 1fr))`,
            }}
          >
            {group.files.map((file) => {
              const selectKey = `file:${file.id}`
              const isSelected = selectedKeys.has(selectKey)
              const hasThumb = !failedThumbs.has(file.id) && Boolean(file.fileKey)

              return (
                <div
                  key={file.id}
                  data-select-key={selectKey}
                  onClick={(e) => {
                    if (e.shiftKey || e.ctrlKey || e.metaKey) {
                      e.preventDefault()
                      onSelectByKey(selectKey, e)
                      return
                    }
                    onFocusFile(file)
                  }}
                  onDoubleClick={() => onQuickLook(file)}
                  className={cn(
                    'group relative flex flex-col overflow-hidden rounded-xl border bg-ground transition',
                    isSelected
                      ? 'border-accent ring-2 ring-accent/30'
                      : 'border-line hover:border-accent/40',
                  )}
                >
                  <div
                    className="relative flex w-full items-center justify-center overflow-hidden bg-panel/60 p-1"
                    style={{ height: `${Math.round(tileSize * 0.85)}px` }}
                  >
                    {hasThumb ? (
                      <AuthStorageImage
                        file={file}
                        alt={file.fileName}
                        onError={() => onThumbError(file.id)}
                        className="h-full w-full object-contain"
                        fallback={<ImageIcon size={28} className="text-ink-muted/50" />}
                      />
                    ) : (
                      <ImageIcon size={28} className="text-ink-muted/50" />
                    )}

                    {/* Top-left selection toggle */}
                    <button
                      type="button"
                      aria-label="Chọn ảnh"
                      onClick={(e) => {
                        e.stopPropagation()
                        onSelectByKey(selectKey, e)
                      }}
                      className={cn(
                        'absolute left-1.5 top-1.5 rounded-md bg-ground/90 p-0.5 text-ink-muted shadow-xs transition hover:text-accent-text',
                        isSelected
                          ? 'opacity-100 text-accent-text'
                          : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100',
                      )}
                    >
                      {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                    </button>

                    {/* Hover quick actions */}
                    <div className="absolute right-1.5 top-1.5 flex items-center gap-0.5 rounded-lg bg-ground/90 p-0.5 shadow-xs opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition">
                      {canUpload && (
                        <button
                          type="button"
                          title={file.isStarred ? 'Bỏ sao' : 'Gắn sao'}
                          onClick={(e) => {
                            e.stopPropagation()
                            onToggleStar(file)
                          }}
                          className={cn(
                            'rounded p-1 hover:bg-panel',
                            file.isStarred ? 'text-status-warn' : 'text-ink-muted',
                          )}
                        >
                          <Star size={12} fill={file.isStarred ? 'currentColor' : 'none'} />
                        </button>
                      )}
                      <button
                        type="button"
                        title="Quick Look (Space)"
                        onClick={(e) => {
                          e.stopPropagation()
                          onQuickLook(file)
                        }}
                        className="rounded p-1 text-ink-muted hover:bg-panel hover:text-accent-text"
                      >
                        <Eye size={12} />
                      </button>
                      <button
                        type="button"
                        title="Tải xuống"
                        onClick={(e) => {
                          e.stopPropagation()
                          onDownload(file)
                        }}
                        className="rounded p-1 text-ink-muted hover:bg-panel hover:text-status-ok"
                      >
                        <Download size={12} />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 border-t border-line px-2 py-1.5 text-[11px]">
                    <span className="truncate font-medium text-ink" title={file.fileName}>
                      {file.fileName}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[10px] text-ink-muted">
                      {formatBytes(file.sizeBytes)}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
