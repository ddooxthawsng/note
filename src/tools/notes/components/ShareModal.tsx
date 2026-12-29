import type { ReactNode } from 'react'
import { Share2, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/shared/ui'

interface ShareModalProps {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

/**
 * Radix Dialog sharing modal portaled to document.body so ancestor
 * `backdrop-filter` / `transform` never traps it in a corner.
 */
export default function ShareModal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: ShareModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent size="lg" hideCloseButton className="max-h-[85vh]">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 text-lg font-medium text-ink">
              <Share2 size={18} className="shrink-0 text-accent-text" />
              <span className="truncate">{title}</span>
            </DialogTitle>
            {subtitle && (
              <DialogDescription className="mt-0.5 text-xs text-ink-muted">
                {subtitle}
              </DialogDescription>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ chia sẻ"
            className="shrink-0 rounded-md p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-rail px-5 py-3">
          <div className="min-w-0 flex-1">{footer}</div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line bg-ground px-4 py-1.5 text-xs font-semibold text-ink-body transition hover:bg-panel"
          >
            Đóng
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
