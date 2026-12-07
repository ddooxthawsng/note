import { Download, X } from 'lucide-react'
import { formatChatBytes } from './fileTransferService'
import type { ChatAttachment } from './types'

interface AttachmentPreviewModalProps {
  attachment: ChatAttachment | null
  previewUrl: string | null
  kind: 'image' | 'pdf' | null
  onClose: () => void
  onDownload: (attachment: ChatAttachment) => void
}

export default function AttachmentPreviewModal({
  attachment,
  previewUrl,
  kind,
  onClose,
  onDownload,
}: AttachmentPreviewModalProps) {
  if (!attachment || !previewUrl || !kind) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3 dark:border-gray-800">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-ink dark:text-gray-100">
              {attachment.fileName}
            </div>
            <div className="text-xs text-ink-muted">
              {formatChatBytes(attachment.sizeBytes)} ·{' '}
              {attachment.storageType === 'r2'
                ? 'Cloudflare R2'
                : attachment.storageType === 'd1'
                  ? 'Cloudflare D1'
                  : 'Cloudflare'}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onDownload(attachment)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-white transition hover:bg-primary-hover"
            >
              <Download size={14} />
              <span>Download</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex min-h-[300px] flex-1 items-center justify-center overflow-auto bg-black/10 p-3 dark:bg-black/40">
          {kind === 'image' ? (
            <img
              src={previewUrl}
              alt={attachment.fileName}
              className="max-h-[75vh] max-w-full rounded-lg object-contain shadow-md"
            />
          ) : (
            <iframe
              src={previewUrl}
              title={attachment.fileName}
              className="h-[75vh] w-full rounded-lg border border-hairline bg-white dark:border-gray-800"
            />
          )}
        </div>
      </div>
    </div>
  )
}
