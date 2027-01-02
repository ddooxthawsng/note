import { X, History, RotateCcw } from 'lucide-react'
import { sanitizeRichHtml } from '@/shared/utils/sanitizeHtml'
import type { NoteHistoryEntry } from '@/tools/notes/types/note'
import { cn } from '@/shared/utils/cn'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui'

interface Props {
  historyOpen: boolean
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>
  history: NoteHistoryEntry[]
  selectedHistoryIdx: number
  setSelectedHistoryIdx: React.Dispatch<React.SetStateAction<number>>
  canEdit: boolean
  handleRestoreHistory: (entry: NoteHistoryEntry) => Promise<void>
}

export function NoteHistoryDialog({
  historyOpen,
  setHistoryOpen,
  history,
  selectedHistoryIdx,
  setSelectedHistoryIdx,
  canEdit,
  handleRestoreHistory,
}: Props) {
  return (
    <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
      <DialogContent size="4xl" hideCloseButton className="h-[85dvh] max-h-[85dvh]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <History size={18} className="text-accent-text" />
            <DialogTitle className="text-lg font-medium text-ink">
              Lịch sử phiên bản ({history.length}/30)
            </DialogTitle>
          </div>
          <button
            type="button"
            onClick={() => setHistoryOpen(false)}
            className="rounded-md p-1.5 text-ink-muted hover:bg-panel"
          >
            <X size={18} />
          </button>
        </div>

          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Version list */}
            <div className="max-h-56 w-full overflow-y-auto border-b border-line bg-rail p-2.5 md:max-h-none md:w-72 md:border-b-0 md:border-r">
              <div className="space-y-1.5">
                {history.map((item, index) => {
                  const active = selectedHistoryIdx === index
                  return (
                    <button
                      key={`${item.savedAt}-${index}`}
                      type="button"
                      onClick={() => setSelectedHistoryIdx(index)}
                      className={cn(
                        'w-full rounded-lg border p-2.5 text-left transition',
                        active
                          ? 'border-accent bg-accent/10'
                          : 'border-line bg-ground hover:border-accent/40',
                      )}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-bold text-accent-text">
                          v{history.length - index}
                        </span>
                        <span className="text-[11px] text-ink-muted">
                          {new Date(item.savedAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="truncate text-xs font-semibold text-ink">
                        {item.title || 'Untitled Note'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        {item.wordCount} từ
                      </p>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Selected version preview */}
            <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-6">
              {history[selectedHistoryIdx] ? (
                <>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                    <div className="min-w-0">
                      <h4 className="truncate text-xl font-medium text-ink">
                        {history[selectedHistoryIdx].title || 'Untitled Note'}
                      </h4>
                      <p className="text-xs text-ink-muted">
                        Lưu lúc {new Date(history[selectedHistoryIdx].savedAt).toLocaleString()} · {history[selectedHistoryIdx].wordCount} từ
                      </p>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleRestoreHistory(history[selectedHistoryIdx])}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-accent-hover active:scale-95"
                      >
                        <RotateCcw size={14} /> Khôi phục phiên bản này
                      </button>
                    )}
                  </div>
                  <div
                    className="prose dark:prose-invert max-w-none flex-1 overflow-y-auto rounded-xl border border-line bg-rail p-4 text-sm"
                    dangerouslySetInnerHTML={{
                      __html: sanitizeRichHtml(history[selectedHistoryIdx].content || '<p class="italic text-ink-muted">Trống</p>'),
                    }}
                  />
                </>
              ) : null}
            </div>
          </div>
      </DialogContent>
    </Dialog>
  )
}
