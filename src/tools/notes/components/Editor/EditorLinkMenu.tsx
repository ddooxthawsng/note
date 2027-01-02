import {
  FloatingPopover
} from '@/shared/ui'
import {
  X, Copy, ExternalLink,
  Edit3,
  Unlink,
  Check
} from 'lucide-react'
import {
  truncateLinkLabel
} from '@/tools/notes/utils/noteLinks'


interface Props {
  activeLink: { href: string; from: number; to: number; anchorEl: HTMLElement; } | null
  editable: boolean
  setActiveLink: React.Dispatch<React.SetStateAction<{ href: string; from: number; to: number; anchorEl: HTMLElement; } | null>>
  setActiveLinkEditing: React.Dispatch<React.SetStateAction<boolean>>
  activeLinkEditing: boolean
  saveActiveLinkUrl: (e?: React.FormEvent) => void
  activeLinkUrlInput: string
  setActiveLinkUrlInput: React.Dispatch<React.SetStateAction<string>>
  handleCopyActiveLink: () => Promise<void>
  removeActiveLink: () => void
}

export function EditorLinkMenu({
  activeLink,
  editable,
  setActiveLink,
  setActiveLinkEditing,
  activeLinkEditing,
  saveActiveLinkUrl,
  activeLinkUrlInput,
  setActiveLinkUrlInput,
  handleCopyActiveLink,
  removeActiveLink,
}: Props) {
  return (
    <FloatingPopover
      modal={false}
      open={Boolean(activeLink && editable)}
      anchorEl={activeLink?.anchorEl ?? null}
      onOpenChange={(open) => {
        if (!open) {
          setActiveLink(null)
          setActiveLinkEditing(false)
        }
      }}
      sideOffset={6}
      className="max-w-[340px] p-2 text-ink"
    >
      {activeLink && (
        activeLinkEditing ? (
          <form onSubmit={saveActiveLinkUrl} className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={activeLinkUrlInput}
              onChange={(e) => setActiveLinkUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setActiveLinkEditing(false)
                }
              }}
              placeholder="https://example.com"
              className="min-w-[180px] flex-1 rounded-md border border-line bg-ground px-2 py-1 text-xs text-ink outline-none focus:border-accent"
            />
            <button
              type="submit"
              aria-label="Lưu liên kết"
              className="rounded-md bg-accent p-1.5 text-white transition hover:bg-accent-hover"
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              aria-label="Hủy"
              onClick={() => setActiveLinkEditing(false)}
              className="rounded-md p-1.5 text-ink-muted transition hover:bg-rail hover:text-ink"
            >
              <X size={13} />
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-1">
            <span
              title={activeLink.href}
              className="max-w-[180px] truncate px-1.5 font-mono text-[11px] text-ink-muted"
            >
              {truncateLinkLabel(activeLink.href, 40)}
            </span>
            <span className="mx-0.5 h-4 w-px bg-line" />
            <button
              type="button"
              onClick={() => {
                window.open(activeLink.href, '_blank', 'noopener,noreferrer')
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/10"
            >
              <ExternalLink size={12} /> Mở
            </button>
            <button
              type="button"
              onClick={() => void handleCopyActiveLink()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-body transition hover:bg-rail"
            >
              <Copy size={12} /> Copy
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveLinkUrlInput(activeLink.href)
                setActiveLinkEditing(true)
              }}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-body transition hover:bg-rail"
            >
              <Edit3 size={12} /> Sửa
            </button>
            <button
              type="button"
              onClick={removeActiveLink}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-status-err transition hover:bg-status-err/10"
            >
              <Unlink size={12} /> Bỏ link
            </button>
          </div>
        )
      )}
    </FloatingPopover>
  )
}
