import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError, apiRequest } from '@/shared/lib/apiClient'
import type { Note } from '@/tools/notes/types/note'
import { Loader2, FileWarning } from 'lucide-react'
import toast from 'react-hot-toast'
import { FaroMark } from '@/shared/components/FaroLogo'
import { cn } from '@/shared/utils/cn'
import { sanitizeRichHtml } from '@/shared/utils/sanitizeHtml'
import { autoLinkifyHtml, isSafeLinkHref } from '@/tools/notes/utils/noteLinks'

const cardColors: Record<string, string> = {
  red: 'bg-[#fdf2f0] border-[#fad2cf] text-[#c5221f] dark:bg-[#291615] dark:border-[#5f2e2a] dark:text-[#f28b82]',
  amber: 'bg-[#fefaf0] border-[#feebb7] text-[#b06000] dark:bg-[#2a2015] dark:border-[#624a2f] dark:text-[#fdd663]',
  teal: 'bg-[#f0faf2] border-[#ceead6] text-[#137333] dark:bg-[#15291a] dark:border-[#2c4e38] dark:text-[#81c995]',
  blue: 'bg-[#f0f4fa] border-[#d2e3fc] text-[#1a73e8] dark:bg-[#202d3d] dark:border-[#293d56] dark:text-[#8ab4f8]',
  purple: 'bg-[#faf0ff] border-[#ebd4fc] text-[#a800d7] dark:bg-[#211529] dark:border-[#422d56] dark:text-[#d7aefb]',
}

export default function ShareNotePage() {
  const { noteId } = useParams<{ noteId: string }>()
  const contentRef = useRef<HTMLDivElement | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!noteId) {
      setError('Invalid share link.')
      setLoading(false)
      return
    }

    let cancelled = false

    async function fetchSharedNote() {
      try {
        const res = await apiRequest<{ note: Note | null }>(`/api/notes/shared/${encodeURIComponent(noteId!)}`)
        if (cancelled) return
        const data = res.note
        if (!data || !data.isShared || data.isDeleted) {
          setError('This note is not shared or has been deleted.')
          return
        }
        setNote(data)
      } catch (err) {
        if (cancelled) return
        if (err instanceof ApiError && err.status === 404) {
          setError('Note not found or no longer shared.')
        } else {
          console.error('Error fetching shared note:', err)
          setError('Failed to fetch the shared note.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void fetchSharedNote()
    return () => {
      cancelled = true
    }
  }, [noteId])

  useEffect(() => {
    if (!note || !contentRef.current) return
    const saved = new Set(JSON.parse(localStorage.getItem(`shared-note-checks:${note.id}`) || '[]') as number[])
    contentRef.current.querySelectorAll('[data-type="check-item"]').forEach((item, index) => {
      const checked = saved.has(index) || item.getAttribute('data-checked') === 'true'
      item.setAttribute('data-checked', checked ? 'true' : 'false')
      item.classList.toggle('is-checked', checked)
      const input = item.querySelector('input[type="checkbox"]') as HTMLInputElement | null
      if (input) input.checked = checked
    })
  }, [note])

  function handleSharedContentClick(e: React.MouseEvent<HTMLDivElement>) {
    const targetEl = e.target as HTMLElement
    const anchor = targetEl.closest('a[href]') as HTMLAnchorElement | null
    if (anchor && !anchor.closest('[data-type="copy-block"]')) {
      const rawHref = (anchor.getAttribute('href') || '').trim()
      if (!isSafeLinkHref(rawHref)) {
        e.preventDefault()
        return
      }
      if (/^https?:\/\//i.test(rawHref)) {
        e.preventDefault()
        window.open(rawHref, '_blank', 'noopener,noreferrer')
      }
      return
    }
    const copyBlock = targetEl.closest('[data-type="copy-block"]') as HTMLElement | null
    if (copyBlock) {
      const target = (copyBlock.querySelector('.copy-block-content') as HTMLElement | null) ?? copyBlock
      const text = target.innerText.replace(/^\n+|\n+$/g, '')
      if (text.trim()) {
        void navigator.clipboard.writeText(text).then(() => toast.success('Đã copy nhanh!'))
      }
      return
    }
    const input = (e.target as HTMLElement).closest('input[type="checkbox"]') as HTMLInputElement | null
    if (!input || !note || !contentRef.current) return
    const item = input.closest('[data-type="check-item"]')
    if (!item) return
    item.setAttribute('data-checked', input.checked ? 'true' : 'false')
    item.classList.toggle('is-checked', input.checked)
    const checkedIndexes = Array.from(contentRef.current.querySelectorAll('[data-type="check-item"]'))
      .map((taskItem, index) => (taskItem.getAttribute('data-checked') === 'true' ? index : -1))
      .filter((index) => index >= 0)
    localStorage.setItem(`shared-note-checks:${note.id}`, JSON.stringify(checkedIndexes))
  }

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-ground">
        <Loader2 className="animate-spin text-accent-text" size={36} />
      </div>
    )
  }

  if (error || !note) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-ground p-6 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-status-err/10 text-status-err">
          <FileWarning size={24} />
        </div>
        <h2 className="mb-2 text-2xl font-normal text-ink">Quick View Unavailable</h2>
        <p className="max-w-md text-sm text-ink-muted">{error || 'This link may have expired or public access was revoked.'}</p>
      </div>
    )
  }

  return (
    <div className="min-h-[100dvh] flex flex-col bg-ground">
      <header className="flex h-14 items-center justify-between border-b border-line bg-ground px-4 pt-[env(safe-area-inset-top)] sm:px-6">
        <div className="flex items-center gap-2 text-lg font-normal text-ink">
          <FaroMark size={20} />
          <span className="font-display font-semibold tracking-[0.06em]">FARO Share</span>
        </div>
        <div className="text-xs font-semibold text-ink-muted">Public Quick View</div>
      </header>

      <main className="flex-1 flex justify-center overflow-y-auto p-3 sm:p-6 md:p-12 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div
          className={cn(
            'w-full max-w-[72ch] rounded-xl border p-5 sm:p-8 md:p-10 select-text',
            note.color
              ? cardColors[note.color]
              : 'border-line bg-panel text-ink-body',
          )}
        >
          <h1 className="mb-3 text-3xl md:text-4xl font-normal text-ink tracking-tight leading-tight">
            {note.title || 'Untitled Note'}
          </h1>

          <div className="mb-6 flex flex-wrap items-center gap-3 border-b border-line pb-4 text-xs text-ink-muted font-medium">
            <span>
              {note.updatedAt
                ? `Updated ${new Date(note.updatedAt).toLocaleDateString(undefined, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })}`
                : 'Shared Note'}
            </span>
            <span>•</span>
            <span>{note.wordCount} words</span>
            {note.tags.length > 0 && (
              <>
                <span>•</span>
                <div className="flex flex-wrap gap-1">
                  {note.tags.map((t) => (
                    <span key={t} className="rounded-full bg-ground px-2 py-0.5 text-[10px] font-semibold">
                      #{t}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>

          <div
            ref={contentRef}
            onClick={handleSharedContentClick}
            className="shared-note-content prose dark:prose-invert max-w-none text-base leading-relaxed break-words outline-none"
            dangerouslySetInnerHTML={{
              __html: sanitizeRichHtml(autoLinkifyHtml(note.content || '<p class="italic text-ink-muted">No content yet…</p>')),
            }}
          />
        </div>
      </main>

      <footer className="py-4 text-center text-xs text-ink-muted border-t border-line bg-ground">
        Powered by FARO &copy; {new Date().getFullYear()}
      </footer>
    </div>
  )
}
