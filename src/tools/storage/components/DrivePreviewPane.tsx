import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import {
  Check,
  Copy,
  Download,
  Eye,
  FileArchive,
  Hash,
  Inbox,
  Loader2,
  X,
} from 'lucide-react'
import { ensureSafePdfBlob } from '@/shared/utils/download'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import { parseZipArchiveEntries, type ZipArchiveEntry } from '@/shared/utils/zipArchive'
import {
  computeBytesSha256Hex,
  fetchStorageBlob,
  isPreviewableStorageFile,
} from '../storageService'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import AuthStorageImage from './AuthStorageImage'
import FileTagsEditor from './FileTagsEditor'
import type { StorageFile } from '../types'

interface DrivePreviewPaneProps {
  file: StorageFile | null
  folderPathLabel: string
  canUpload: boolean
  onClose: () => void
  onQuickLook: (file: StorageFile) => void
  onDownload: (file: StorageFile) => void
  onUpdateTags: (file: StorageFile, tags: string[]) => Promise<void>
  onAddToShelf: (file: StorageFile) => void
}

export default function DrivePreviewPane({
  file,
  folderPathLabel,
  canUpload,
  onClose,
  onQuickLook,
  onDownload,
  onUpdateTags,
  onAddToShelf,
}: DrivePreviewPaneProps) {
  const [loading, setLoading] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [textSnippet, setTextSnippet] = useState<string | null>(null)
  const [zipEntries, setZipEntries] = useState<ZipArchiveEntry[] | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [sha256, setSha256] = useState<string | null>(null)
  const [hashing, setHashing] = useState(false)
  const [copiedHash, setCopiedHash] = useState(false)

  useEffect(() => {
    setSha256(null)
    setCopiedHash(false)
    setTextSnippet(null)
    setZipEntries(null)
    setErrorMsg(null)

    let activeUrl: string | null = null
    let cancelled = false

    if (!file) {
      setPreviewUrl(null)
      setLoading(false)
      return
    }

    const kind = isPreviewableStorageFile(file)
    if (
      !kind ||
      kind === 'image' ||
      kind === 'video' ||
      kind === 'audio' ||
      kind === 'xlsx' ||
      kind === 'docx'
    ) {
      setPreviewUrl(null)
      setLoading(false)
      return
    }

    setLoading(true)
    void (async () => {
      try {
        const blob = await fetchStorageBlob(file)
        if (cancelled) return
        if (kind === 'pdf') {
          const safe = await ensureSafePdfBlob(blob)
          if (cancelled) return
          activeUrl = URL.createObjectURL(safe)
          setPreviewUrl(activeUrl)
        } else if (kind === 'text' || kind === 'csv') {
          const slice = blob.size > 32 * 1024 ? blob.slice(0, 32 * 1024) : blob
          const text = await slice.text()
          if (!cancelled) setTextSnippet(text)
        } else if (kind === 'zip') {
          const bytes = new Uint8Array(await blob.arrayBuffer())
          if (!cancelled) setZipEntries(parseZipArchiveEntries(bytes))
        }
      } catch (err) {
        if (!cancelled) setErrorMsg((err as Error).message || 'Không thể tải xem trước.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      if (activeUrl) URL.revokeObjectURL(activeUrl)
    }
  }, [file?.id, file?.fileKey, file?.updatedAt])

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

  const kind = file ? isPreviewableStorageFile(file) : null

  return (
    <aside className="hidden w-80 shrink-0 flex-col gap-3 rounded-2xl border border-line bg-ground p-3.5 shadow-sm lg:flex">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
        <span className="text-sm font-semibold text-ink">Xem trước nhanh</span>
        <button
          type="button"
          aria-label="Đóng khung xem trước"
          onClick={onClose}
          className="rounded-lg p-1 text-ink-muted hover:bg-panel hover:text-ink"
        >
          <X size={15} />
        </button>
      </div>

      {!file ? (
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-ink-muted">
          <Eye size={28} className="opacity-40" />
          <p>Chọn một tệp để xem trước, tính SHA-256 hoặc gắn nhãn.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 overflow-y-auto">
          {/* Preview Surface */}
          <div className="flex h-48 items-center justify-center overflow-hidden rounded-xl border border-line bg-rail">
            {loading ? (
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <Loader2 size={15} className="animate-spin text-accent-text" />
                <span>Đang tải...</span>
              </div>
            ) : errorMsg ? (
              <p className="px-3 text-center text-xs text-status-err">{errorMsg}</p>
            ) : kind === 'image' ? (
              <AuthStorageImage
                file={file}
                alt={file.fileName}
                className="h-full w-full object-contain"
                fallback={getStorageFileMimeIcon(file, 38)}
              />
            ) : kind === 'pdf' && previewUrl ? (
              <iframe
                src={previewUrl}
                title={file.fileName}
                referrerPolicy="no-referrer"
                className="h-full w-full bg-white"
              />
            ) : textSnippet !== null ? (
              <pre className="h-full w-full overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-[10px] leading-relaxed text-ink">
                {textSnippet || '(Tệp trống)'}
              </pre>
            ) : zipEntries !== null ? (
              <div className="flex h-full w-full flex-col p-2">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                  <FileArchive size={13} className="text-status-warn" />
                  <span>{zipEntries.length} mục bên trong</span>
                </div>
                <div className="flex-1 space-y-1 overflow-y-auto text-[10px]">
                  {zipEntries.slice(0, 30).map((entry) => (
                    <div
                      key={entry.path}
                      className="flex items-center justify-between gap-2 rounded bg-ground px-1.5 py-0.5"
                    >
                      <span className="truncate text-ink-body">{entry.path}</span>
                      {!entry.isDir && (
                        <span className="shrink-0 font-mono tabular-nums text-ink-muted">
                          {formatBytes(entry.uncompressedSize)}
                        </span>
                      )}
                    </div>
                  ))}
                  {zipEntries.length > 30 && (
                    <div className="text-center text-ink-muted">
                      +{zipEntries.length - 30} mục khác (mở Quick Look để giải nén)
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                {getStorageFileMimeIcon(file, 38)}
                <span className="text-[11px] text-ink-muted">Mở Quick Look để xem chi tiết</span>
              </div>
            )}
          </div>

          {/* Name & Meta */}
          <div>
            <div className="break-words text-sm font-semibold text-ink">{file.fileName}</div>
            <div className="mt-0.5 text-[11px] text-ink-muted">{folderPathLabel}</div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {kind && (
              <button
                type="button"
                onClick={() => onQuickLook(file)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink hover:bg-panel"
              >
                <Eye size={13} />
                <span>Quick Look</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownload(file)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent-hover"
            >
              <Download size={13} />
              <span>Tải</span>
            </button>
            <button
              type="button"
              onClick={() => onAddToShelf(file)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink-body hover:bg-panel"
            >
              <Inbox size={13} className="text-brass" />
              <span>Khay</span>
            </button>
          </div>

          {/* Metadata */}
          <dl className="space-y-1.5 rounded-xl border border-line bg-rail p-3 text-[11px]">
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">Kích thước</dt>
              <dd className="font-mono tabular-nums text-ink">{formatBytes(file.sizeBytes)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">MIME</dt>
              <dd className="truncate font-mono text-ink">{file.mimeType}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-ink-muted">Cập nhật</dt>
              <dd className="text-ink">{formatDateTime(file.updatedAt)}</dd>
            </div>
          </dl>

          {/* On-demand SHA-256 */}
          <div className="space-y-1.5 rounded-xl border border-line bg-rail p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-ink">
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
                  <span>Tính mã</span>
                </button>
              )}
            </div>
            {sha256 && (
              <div className="break-all rounded-lg bg-ground p-1.5 font-mono text-[10px] text-ink-body">
                {sha256}
              </div>
            )}
          </div>

          {/* Tag Editor */}
          <FileTagsEditor
            tags={file.tags ?? []}
            canEdit={canUpload && !file.isDeleted}
            onSaveTags={(next) => onUpdateTags(file, next)}
          />
        </div>
      )}
    </aside>
  )
}
