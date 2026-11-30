import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Share2, X } from 'lucide-react'

interface ShareModalProps {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

/**
 * Portal-rendered sharing modal so ancestor `backdrop-filter` / `transform`
 * (e.g. sidebar or editor modal containers) never traps `fixed inset-0` in a corner.
 */
export default function ShareModal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: ShareModalProps) {
  useEffect(() => {
    if (!open) return
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-fade-in"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in"
      >
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4 dark:border-gray-800">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <Share2 size={18} className="shrink-0 text-primary" />
              <span className="truncate">{title}</span>
            </h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>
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

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {children}
        </div>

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
      </div>
    </div>,
    document.body,
  )
}
