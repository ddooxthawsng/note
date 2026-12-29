import { Download, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui'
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
  return (
    <Dialog
      open={Boolean(attachment && previewUrl && kind)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        size="4xl"
        hideCloseButton
        overlayClassName="bg-black/70 backdrop-blur-sm"
        className="max-h-[92dvh]"
      >
        {attachment && previewUrl && kind && (
          <>
            <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3 dark:border-gray-800">
              <div className="min-w-0">
                <DialogTitle className="truncate font-sans text-sm font-semibold text-ink dark:text-gray-100">
                  {attachment.fileName}
                </DialogTitle>
                <DialogDescription className="text-xs text-ink-muted">
                  {formatChatBytes(attachment.sizeBytes)} ·{' '}
                  {attachment.storageType === 'r2'
                    ? 'Cloudflare R2'
                    : attachment.storageType === 'd1'
                      ? 'Cloudflare D1'
                      : 'Cloudflare'}
                </DialogDescription>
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
                  className="max-h-[75dvh] max-w-full rounded-lg object-contain shadow-md"
                />
              ) : (
                <iframe
                  src={previewUrl}
                  title={attachment.fileName}
                  sandbox=""
                  className="h-[75dvh] w-full rounded-lg border border-hairline bg-white dark:border-gray-800"
                />
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
