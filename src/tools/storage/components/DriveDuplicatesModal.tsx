import { useMemo } from 'react'
import { BarChart3, Copy, FolderOpen, HardDrive, Trash2, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import { formatBytes } from '@/shared/utils/format'
import { analyzeStorageInsights, type StorageFileCategory } from '../utils/arkeQuery'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import type { StorageFile } from '../types'

interface DriveDuplicatesModalProps {
  files: StorageFile[]
  open: boolean
  canUpload: boolean
  getFolderName: (folderId: string | null) => string
  onClose: () => void
  onLocateFile: (file: StorageFile) => void
  onTrashFile: (file: StorageFile) => Promise<void>
}

const CATEGORY_META: Record<StorageFileCategory, { label: string; colorClass: string }> = {
  image: { label: 'Ảnh', colorClass: 'bg-status-ok' },
  video: { label: 'Video', colorClass: 'bg-accent' },
  audio: { label: 'Âm thanh', colorClass: 'bg-status-warn' },
  doc: { label: 'Tài liệu', colorClass: 'bg-brass' },
  archive: { label: 'Nén (ZIP)', colorClass: 'bg-status-err' },
  code: { label: 'Code', colorClass: 'bg-sky-500' },
  other: { label: 'Khác', colorClass: 'bg-ink-muted' },
}

export default function DriveDuplicatesModal({
  files,
  open,
  canUpload,
  getFolderName,
  onClose,
  onLocateFile,
  onTrashFile,
}: DriveDuplicatesModalProps) {
  const insights = useMemo(() => analyzeStorageInsights(files), [files])

  async function handleConfirmTrash(file: StorageFile) {
    const ok = await confirmDialog(
      `Chuyển "${file.fileName}" vào thùng rác?`,
      `Dung lượng giải phóng ước tính: ${formatBytes(file.sizeBytes)}.`,
      'Chuyển vào thùng rác',
    )
    if (!ok) return
    await onTrashFile(file)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent size="4xl" hideCloseButton className="max-h-[90vh] p-5">
        <div className="flex items-start justify-between gap-2 border-b border-line pb-3">
          <div>
            <DialogTitle className="flex items-center gap-2 text-lg text-ink">
              <BarChart3 size={18} className="text-accent-text" />
              <span>Phân tích dung lượng &amp; Tệp trùng lặp</span>
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs text-ink-muted">
              {insights.totalFiles} tệp đang hoạt động · {formatBytes(insights.totalBytes)}
              {insights.potentialDuplicateBytes > 0 && (
                <span className="ml-2 font-medium text-status-warn">
                  · Có thể giải phóng ~{formatBytes(insights.potentialDuplicateBytes)}
                </span>
              )}
            </DialogDescription>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto pt-3 pr-1">
          {/* Category Usage Breakdown */}
          <section className="space-y-2.5 rounded-xl border border-line bg-rail p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
              <HardDrive size={13} />
              <span>Phân bổ theo loại tệp</span>
            </h3>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-panel">
              {insights.categories.map((cat) => {
                const pct = insights.totalBytes > 0 ? (cat.bytes / insights.totalBytes) * 100 : 0
                if (pct <= 0) return null
                return (
                  <div
                    key={cat.category}
                    title={`${CATEGORY_META[cat.category].label}: ${formatBytes(cat.bytes)}`}
                    className={CATEGORY_META[cat.category].colorClass}
                    style={{ width: `${Math.max(1.5, pct)}%` }}
                  />
                )
              })}
            </div>
            <div className="flex flex-wrap gap-3 text-xs">
              {insights.categories.map((cat) => (
                <div key={cat.category} className="inline-flex items-center gap-1.5">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${CATEGORY_META[cat.category].colorClass}`}
                  />
                  <span className="font-medium text-ink">
                    {CATEGORY_META[cat.category].label}
                  </span>
                  <span className="font-mono tabular-nums text-ink-muted">
                    {formatBytes(cat.bytes)} ({cat.count})
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Duplicate Groups */}
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
              <Copy size={13} />
              <span>Nhóm tệp nghi trùng lặp ({insights.duplicateGroups.length})</span>
            </h3>
            {insights.duplicateGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-rail px-4 py-6 text-center text-xs text-ink-muted">
                Tuyệt vời! Không phát hiện tệp trùng lặp theo tên/dung lượng.
              </div>
            ) : (
              <div className="space-y-2">
                {insights.duplicateGroups.slice(0, 20).map((group) => (
                  <div
                    key={group.key}
                    className="rounded-xl border border-line bg-rail p-3 text-xs"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        {group.matchType === 'exact_name_size'
                          ? 'Trùng tên & dung lượng'
                          : 'Cùng dung lượng & định dạng'}{' '}
                        ({group.files.length} bản)
                      </span>
                      <span className="font-mono tabular-nums text-status-warn">
                        Thừa: {formatBytes(group.wastedBytes)}
                      </span>
                    </div>
                    <div className="space-y-1">
                      {group.files.map((file) => (
                        <div
                          key={file.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-ground px-2.5 py-1.5"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {getStorageFileMimeIcon(file, 14)}
                            <span className="truncate font-medium text-ink">{file.fileName}</span>
                            <span className="hidden truncate text-[11px] text-ink-muted sm:inline">
                              · {getFolderName(file.folderId)}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onLocateFile(file)
                                onClose()
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-line bg-rail px-2 py-0.5 text-[11px] text-ink-body hover:border-accent/40 hover:text-accent-text"
                            >
                              <FolderOpen size={11} />
                              <span>Mở</span>
                            </button>
                            {canUpload && (
                              <button
                                type="button"
                                onClick={() => void handleConfirmTrash(file)}
                                className="inline-flex items-center gap-1 rounded-md border border-status-err/30 bg-status-err/10 px-2 py-0.5 text-[11px] text-status-err hover:bg-status-err/20"
                              >
                                <Trash2 size={11} />
                                <span>Xóa</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Top 15 Largest Files */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Top 15 tệp nặng nhất
            </h3>
            <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-ground">
              {insights.largestFiles.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-rail/60"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {getStorageFileMimeIcon(file, 14)}
                    <span className="truncate font-medium text-ink">{file.fileName}</span>
                    <span className="hidden truncate text-[11px] text-ink-muted sm:inline">
                      · {getFolderName(file.folderId)}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono tabular-nums text-ink-body">
                      {formatBytes(file.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onLocateFile(file)
                        onClose()
                      }}
                      className="rounded-md border border-line bg-rail px-2 py-0.5 text-[11px] text-ink-body hover:border-accent/40 hover:text-accent-text"
                    >
                      Định vị
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
