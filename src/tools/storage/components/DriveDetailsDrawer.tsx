import { useEffect, useState, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import { Check, Copy, Download, Eye, FolderInput, Hash, Inbox, Loader2, Sparkles, Star, X } from 'lucide-react'
import { useMediaQuery } from '@/shared/hooks/useMediaQuery'
import { Sheet, SheetContent, SheetTitle } from '@/shared/ui'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import { computeBytesSha256Hex, fetchStorageBlob, isPreviewableStorageFile } from '../storageService'
import AuthStorageImage from './AuthStorageImage'
import FileTagsEditor from './FileTagsEditor'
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
  onUpdateTags?: (file: StorageFile, tags: string[]) => Promise<void>
  onAddToShelf?: (file: StorageFile) => void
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
  onUpdateTags,
  onAddToShelf,
}: DriveDetailsDrawerProps) {
  const isXl = useMediaQuery('(min-width: 1280px)')
  const [sha256, setSha256] = useState<string | null>(null)
  const [hashing, setHashing] = useState(false)
  const [copiedHash, setCopiedHash] = useState(false)

  useEffect(() => {
    setSha256(null)
    setCopiedHash(false)
  }, [file?.id])

  if (!file) return null

  async function handleComputeHash() {
    if (!file || hashing) return
    setHashing(true)
    try {
      const blob = await fetchStorageBlob(file)
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const hex = await computeBytesSha256Hex(bytes)
      setSha256(hex)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tính SHA-256.')
    } finally {
      setHashing(false)
    }
  }

  function handleCopyHash() {
    if (!sha256) return
    void navigator.clipboard
      .writeText(sha256)
      .then(() => {
        setCopiedHash(true)
        toast.success('Đã sao chép SHA-256')
        window.setTimeout(() => setCopiedHash(false), 1800)
      })
      .catch(() => toast.error('Không thể sao chép'))
  }

  const drawerBody = (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
        <span className="text-base text-ink">
          Chi tiết tệp
        </span>
        <button
          type="button"
          aria-label="Đóng chi tiết"
          onClick={onClose}
          className="rounded-lg p-1 text-ink-muted hover:bg-panel"
        >
          <X size={16} />
        </button>
      </div>

      <div className="mt-4 space-y-4">
        <div className="flex h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-rail">
          {isPreviewableStorageFile(file) === 'image' &&
          !failedThumbs.has(file.id) &&
          file.fileKey ? (
            <AuthStorageImage
              file={file}
              alt={file.fileName}
              onError={() => onThumbError(file.id)}
              className="h-full w-full object-contain"
              fallback={renderMimeIcon(file, 44)}
            />
          ) : (
            renderMimeIcon(file, 44)
          )}
        </div>

        <div>
          <div className="break-words text-sm font-semibold text-ink">
            {file.fileName}
          </div>
          <div className="mt-1 text-xs text-ink-muted">
            {folderPathLabel}
          </div>
        </div>

        {file.compressedFromBytes && file.compressedFromBytes > file.sizeBytes && (
          <div className="rounded-xl border border-status-ok/30 bg-status-ok/10 p-3 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-status-ok">
              <Sparkles size={13} />
              <span>Đã tối ưu bởi Rust Squoosh</span>
            </div>
            <div className="mt-1 text-ink-body">
              {formatBytes(file.compressedFromBytes)} →{' '}
              <strong>{formatBytes(file.sizeBytes)}</strong> (Tiết kiệm{' '}
              {formatBytes(file.compressedFromBytes - file.sizeBytes)} ·{' '}
              {Math.round(
                ((file.compressedFromBytes - file.sizeBytes) / file.compressedFromBytes) * 100,
              )}
              %)
            </div>
          </div>
        )}

        <dl className="space-y-2 rounded-xl border border-line bg-rail p-3 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Dung lượng</dt>
            <dd className="font-mono font-medium text-ink">
              {formatBytes(file.sizeBytes)}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Định dạng MIME</dt>
            <dd className="truncate font-mono text-ink">
              {file.mimeType}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Lưu trữ / Nguồn</dt>
            <dd className="text-ink">
              {(file.storageProvider || 'd1').toUpperCase()} ·{' '}
              {file.uploadScope === 'sync' ? `Sync (${file.machineName || 'PC'})` : file.sourceType}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Tạo lúc</dt>
            <dd className="text-ink">
              {formatDateTime(file.createdAt)}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-ink-muted">Cập nhật</dt>
            <dd className="text-ink">
              {formatDateTime(file.updatedAt)}
            </dd>
          </div>
        </dl>

        {/* On-demand SHA-256 */}
        <div className="space-y-1.5 rounded-xl border border-line bg-rail p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-ink">
              <Hash size={12} className="text-accent-text" />
              <span>SHA-256</span>
            </span>
            {sha256 ? (
              <button
                type="button"
                onClick={handleCopyHash}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-accent-text hover:bg-accent/10"
              >
                {copiedHash ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedHash ? 'Đã chép' : 'Copy'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={hashing}
                onClick={() => void handleComputeHash()}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-body hover:border-accent/40 hover:text-accent-text disabled:opacity-50"
              >
                {hashing && <Loader2 size={11} className="animate-spin" />}
                <span>Tính SHA-256</span>
              </button>
            )}
          </div>
          {sha256 && (
            <div className="break-all rounded-lg bg-ground p-1.5 font-mono text-[10px] text-ink-body">
              {sha256}
            </div>
          )}
        </div>

        {/* File Tags Editor */}
        {onUpdateTags && (
          <FileTagsEditor
            tags={file.tags ?? []}
            canEdit={canUpload && !file.isDeleted}
            onSaveTags={(next) => onUpdateTags(file, next)}
          />
        )}

        <div className="grid grid-cols-2 gap-2">
          {isPreviewableStorageFile(file) && (
            <button
              type="button"
              onClick={() => onPreview(file)}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
            >
              <Eye size={14} />
              <span>Xem trước</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onDownload(file)}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
          >
            <Download size={14} />
            <span>Tải xuống</span>
          </button>
          {onAddToShelf && !file.isDeleted && (
            <button
              type="button"
              onClick={() => onAddToShelf(file)}
              className="col-span-2 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
            >
              <Inbox size={14} className="text-brass" />
              <span>Thêm vào Khay (Shelf)</span>
            </button>
          )}
          {canUpload && !file.isDeleted && (
            <>
              <button
                type="button"
                onClick={() => onToggleStar(file)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
              >
                <Star
                  size={14}
                  className={file.isStarred ? 'text-status-warn' : ''}
                  fill={file.isStarred ? 'currentColor' : 'none'}
                />
                <span>{file.isStarred ? 'Bỏ sao' : 'Gắn sao'}</span>
              </button>
              <button
                type="button"
                onClick={() => onMove(file)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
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
      <aside className="w-80 shrink-0 overflow-y-auto rounded-2xl border border-line bg-ground p-4 shadow-sm">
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
