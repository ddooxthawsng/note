import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileArchive,
  Folder,
  Loader2,
  X,
} from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  extractZipEntryBytes,
  type ZipArchiveEntry,
} from '@/shared/utils/zipArchive'
import { saveBlob } from '@/shared/utils/download'
import { formatBytes } from '@/shared/utils/format'
import type { OfficePreviewData } from '@/shared/wasm/rustCore'
import { type StoragePreviewKind } from '../storageService'
import type { StorageFile } from '../types'

export interface QuickLookState {
  file: StorageFile | null
  url: string | null
  kind: StoragePreviewKind | null
  loading: boolean
  textContent?: string | null
  csvRows?: string[][] | null
  officeData?: OfficePreviewData | null
  activeSheetIdx?: number
  truncated?: boolean
  zipBytes?: Uint8Array | null
  zipEntries?: ZipArchiveEntry[] | null
}

interface DriveQuickLookModalProps {
  state: QuickLookState
  backend: 'r2' | 'd1'
  currentIndex: number
  totalCount: number
  onClose: () => void
  onStep: (delta: -1 | 1) => void
  onDownload: (file: StorageFile) => void
  onSelectSheet: (sheetIdx: number) => void
}

export default function DriveQuickLookModal({
  state,
  backend,
  currentIndex,
  totalCount,
  onClose,
  onStep,
  onDownload,
  onSelectSheet,
}: DriveQuickLookModalProps) {
  const [extractingPath, setExtractingPath] = useState<string | null>(null)
  const open = Boolean(state.file && state.kind)

  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault()
        onStep(-1)
      } else if (e.key === 'ArrowRight' && currentIndex >= 0 && currentIndex < totalCount - 1) {
        e.preventDefault()
        onStep(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, currentIndex, totalCount, onStep])

  async function handleExtractZipEntry(entry: ZipArchiveEntry) {
    if (!state.zipBytes || entry.isDir || extractingPath) return
    setExtractingPath(entry.path)
    try {
      const extracted = await extractZipEntryBytes(state.zipBytes, entry)
      const baseName = entry.path.split('/').pop() || 'extracted'
      saveBlob(new Blob([extracted.buffer as ArrayBuffer]), baseName)
      toast.success(`Đã giải nén "${baseName}"`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể giải nén tệp.')
    } finally {
      setExtractingPath(null)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent
        size="5xl"
        hideCloseButton
        overlayClassName="bg-black/70"
        className="max-h-[92vh]"
      >
        {!(state.file && state.kind) ? (
          <DialogTitle className="sr-only">Xem trước tệp</DialogTitle>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate font-sans text-sm font-semibold text-ink">
                  {state.file.fileName}
                </DialogTitle>
                <DialogDescription className="text-xs text-ink-muted">
                  {formatBytes(state.file.sizeBytes)} ·{' '}
                  {backend === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'}
                  {totalCount > 1 && currentIndex >= 0 && (
                    <span className="ml-2 font-mono tabular-nums text-ink">
                      {currentIndex + 1} / {totalCount}
                    </span>
                  )}
                  {state.truncated ? ' · Đã rút gọn để xem nhanh' : ''}
                </DialogDescription>
              </div>

              <div className="flex items-center gap-1.5">
                {totalCount > 1 && currentIndex >= 0 && (
                  <div className="flex items-center rounded-xl border border-line bg-ground p-0.5">
                    <button
                      type="button"
                      disabled={currentIndex <= 0}
                      aria-label="Tệp trước"
                      onClick={() => onStep(-1)}
                      className="rounded-lg p-1.5 text-ink-body hover:bg-panel disabled:opacity-35"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <button
                      type="button"
                      disabled={currentIndex >= totalCount - 1}
                      aria-label="Tệp tiếp theo"
                      onClick={() => onStep(1)}
                      className="rounded-lg p-1.5 text-ink-body hover:bg-panel disabled:opacity-35"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                )}

                {state.kind === 'text' && state.textContent != null && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(state.textContent ?? '')
                        .then(() => toast.success('Đã chép nội dung'))
                        .catch(() => toast.error('Không thể sao chép'))
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-xs font-medium text-ink hover:border-accent/40 hover:text-accent-text"
                  >
                    <Copy size={14} />
                    <span>Copy</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => state.file && onDownload(state.file)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                >
                  <Download size={14} />
                  <span>Tải xuống</span>
                </button>

                <button
                  type="button"
                  aria-label="Đóng xem trước"
                  onClick={onClose}
                  className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-ink-muted hover:bg-panel hover:text-ink"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="flex min-h-[320px] flex-1 flex-col items-center justify-center overflow-auto bg-panel/60 p-3">
              {state.loading ? (
                <div className="flex items-center gap-2 text-sm text-ink-muted">
                  <Loader2 size={18} className="animate-spin text-accent-text" />
                  <span>Đang tải xem trước...</span>
                </div>
              ) : state.kind === 'image' && state.url ? (
                <img
                  src={state.url}
                  alt={state.file.fileName}
                  className="max-h-[75vh] max-w-full rounded-lg object-contain shadow-md"
                />
              ) : state.kind === 'pdf' && state.url ? (
                <iframe
                  src={state.url}
                  title={state.file.fileName}
                  referrerPolicy="no-referrer"
                  className="h-[75dvh] w-full rounded-lg border border-line bg-white"
                />
              ) : state.kind === 'video' && state.url ? (
                <video
                  controls
                  playsInline
                  src={state.url}
                  className="max-h-[75vh] max-w-full rounded-lg bg-black shadow-md"
                />
              ) : state.kind === 'audio' && state.url ? (
                <div className="w-full max-w-md rounded-2xl border border-line bg-ground p-6 text-center shadow-md">
                  <p className="mb-3 truncate text-sm font-semibold text-ink">
                    {state.file.fileName}
                  </p>
                  <audio controls src={state.url} className="w-full" />
                </div>
              ) : state.kind === 'text' ? (
                <pre className="h-[72vh] w-full overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-ground p-4 font-mono text-xs leading-relaxed text-ink">
                  {state.textContent || '(Tệp trống)'}
                </pre>
              ) : state.kind === 'zip' && state.zipEntries ? (
                <div className="flex h-[70vh] w-full flex-col overflow-hidden rounded-xl border border-line bg-ground">
                  <div className="flex items-center justify-between border-b border-line bg-rail px-4 py-2.5 text-xs">
                    <span className="inline-flex items-center gap-2 font-semibold text-ink">
                      <FileArchive size={15} className="text-status-warn" />
                      Nội dung tệp ZIP ({state.zipEntries.length} mục)
                    </span>
                    <span className="text-ink-muted">Giới hạn giải nén an toàn: 50 MB / tệp</span>
                  </div>
                  <div className="flex-1 overflow-auto">
                    {state.zipEntries.length === 0 ? (
                      <div className="py-12 text-center text-xs text-ink-muted">
                        Tệp nén trống.
                      </div>
                    ) : (
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-line bg-rail/60 text-ink-muted">
                            <th className="px-3 py-2 font-medium">Đường dẫn</th>
                            <th className="px-3 py-2 text-right font-medium">Kích thước</th>
                            <th className="px-3 py-2 text-right font-medium">Nén</th>
                            <th className="px-3 py-2 text-right font-medium">Trích xuất</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {state.zipEntries.map((entry) => (
                            <tr key={entry.path} className="hover:bg-panel/40">
                              <td className="px-3 py-2 font-mono text-ink">
                                <span className="inline-flex items-center gap-1.5">
                                  {entry.isDir && <Folder size={13} className="text-accent-text" />}
                                  <span className="break-all">{entry.path}</span>
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-ink-body">
                                {entry.isDir ? '—' : formatBytes(entry.uncompressedSize)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums text-ink-muted">
                                {entry.isDir ? '—' : formatBytes(entry.compressedSize)}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right">
                                {!entry.isDir && (
                                  <button
                                    type="button"
                                    disabled={extractingPath === entry.path}
                                    onClick={() => void handleExtractZipEntry(entry)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-rail px-2 py-1 text-[11px] font-medium text-ink hover:border-accent/40 hover:text-accent-text disabled:opacity-50"
                                  >
                                    {extractingPath === entry.path ? (
                                      <Loader2 size={11} className="animate-spin" />
                                    ) : (
                                      <Download size={11} />
                                    )}
                                    <span>Tải tệp này</span>
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              ) : state.kind === 'csv' && state.csvRows ? (
                <div className="h-[72vh] w-full overflow-auto rounded-xl border border-line bg-ground">
                  <table className="w-full border-collapse text-left text-xs">
                    <tbody>
                      {state.csvRows.map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={cn('border-b border-line', rIdx === 0 && 'bg-rail font-semibold')}
                        >
                          <td className="select-none border-r border-line px-2 py-1.5 font-mono text-[10px] text-ink-muted">
                            {rIdx + 1}
                          </td>
                          {row.map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="max-w-[260px] truncate border-r border-line px-2.5 py-1.5 text-ink"
                            >
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : state.kind === 'xlsx' && state.officeData ? (
                <div className="flex h-[74vh] w-full flex-col gap-2">
                  {state.officeData.sheets.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      {state.officeData.sheets.map((sheet, idx) => (
                        <button
                          key={`${sheet.name}-${idx}`}
                          type="button"
                          onClick={() => onSelectSheet(idx)}
                          className={cn(
                            'rounded-lg px-3 py-1.5 text-xs font-medium transition',
                            (state.activeSheetIdx ?? 0) === idx
                              ? 'bg-accent text-white shadow-xs'
                              : 'border border-line bg-ground text-ink-body hover:border-accent/40',
                          )}
                        >
                          {sheet.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const sheet =
                      state.officeData.sheets[state.activeSheetIdx ?? 0] ??
                      state.officeData.sheets[0]
                    if (!sheet || sheet.rows.length === 0) {
                      return (
                        <div className="flex flex-1 items-center justify-center rounded-xl border border-line bg-ground text-xs text-ink-muted">
                          Sheet trống.
                        </div>
                      )
                    }
                    return (
                      <div className="flex-1 overflow-auto rounded-xl border border-line bg-ground">
                        <table className="w-full border-collapse text-left text-xs">
                          <tbody>
                            {sheet.rows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={cn(
                                  'border-b border-line',
                                  rIdx === 0 && 'bg-rail font-semibold',
                                )}
                              >
                                <td className="select-none border-r border-line px-2 py-1.5 font-mono text-[10px] text-ink-muted">
                                  {rIdx + 1}
                                </td>
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="max-w-[260px] truncate border-r border-line px-2.5 py-1.5 text-ink"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  })()}
                </div>
              ) : state.kind === 'docx' && state.officeData ? (
                <div className="h-[72vh] w-full max-w-3xl overflow-auto rounded-xl border border-line bg-ground p-6 shadow-sm">
                  {state.officeData.paragraphs.length === 0 ? (
                    <p className="text-xs text-ink-muted">Tài liệu không có đoạn văn bản.</p>
                  ) : (
                    <div className="space-y-3 text-sm leading-relaxed text-ink">
                      {state.officeData.paragraphs.map((p, idx) => (
                        <p key={idx} className="whitespace-pre-wrap break-words">
                          {p}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-ink-muted">Không có dữ liệu xem trước.</p>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
