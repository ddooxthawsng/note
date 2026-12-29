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
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4 dark:border-gray-800">
          <div className="min-w-0">
            <DialogTitle className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <Share2 size={18} className="shrink-0 text-primary" />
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
            className="shrink-0 rounded-md p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-canvas-soft/50 px-5 py-3 dark:border-gray-800 dark:bg-dark/40">
          <div className="min-w-0 flex-1">{footer}</div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-hairline bg-canvas px-4 py-1.5 text-xs font-semibold text-ink-body transition hover:bg-canvas-card dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200 dark:hover:bg-dark"
          >
            Đóng
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
