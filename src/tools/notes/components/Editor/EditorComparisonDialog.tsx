import { sanitizeRichHtml } from '@/shared/utils/sanitizeHtml'
import {
  Dialog,
  DialogContent,
  DialogTitle
} from '@/shared/ui'
import {
  X,Sparkles
} from 'lucide-react'

interface Props {
  comparisonData: { oldText: string; newText: string; isSelectionOnly: boolean; from?: number; to?: number; } | null
  setComparisonData: React.Dispatch<React.SetStateAction<{ oldText: string; newText: string; isSelectionOnly: boolean; from?: number; to?: number; } | null>>
  handleApplyAiEditor: (newText: string, isSelectionOnly: boolean, from?: number, to?: number) => void
}

export function EditorComparisonDialog({
  comparisonData,
  setComparisonData,
  handleApplyAiEditor,
}: Props) {
  return (
    <Dialog
      open={Boolean(comparisonData)}
      onOpenChange={(open) => {
        if (!open) setComparisonData(null)
      }}
    >
      <DialogContent size="4xl" hideCloseButton className="h-[80dvh] max-h-[85dvh] p-4 sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
          <DialogTitle className="flex items-center gap-1.5 text-lg font-medium text-ink">
            <Sparkles size={20} className="text-accent-text" /> Compare AI Changes
          </DialogTitle>
          <button
            type="button"
            onClick={() => setComparisonData(null)}
            className="rounded-full p-1 text-ink-muted hover:bg-panel"
          >
            <X size={20} />
          </button>
        </div>

        {comparisonData && (
          <>
            <div className="mb-5 flex min-h-0 flex-1 flex-col gap-4 overflow-hidden sm:flex-row">
              {/* Before Column */}
              <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-line bg-rail p-4">
                <span className="mb-2 select-none text-[10px] font-bold uppercase tracking-wider text-ink-muted">Before (Original)</span>
                <div className="flex-1 overflow-y-auto pr-1">
                  {comparisonData.isSelectionOnly ? (
                    <div className="whitespace-pre-wrap break-all font-mono text-sm text-ink-body">
                      {comparisonData.oldText}
                    </div>
                  ) : (
                    <div
                      className="prose max-w-none break-words pr-1 text-xs text-ink-body dark:prose-invert"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeRichHtml(comparisonData.oldText || '<p class="italic text-ink-muted/50">Empty document</p>'),
                      }}
                    />
                  )}
                </div>
              </div>

              {/* After Column */}
              <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-accent/20 bg-accent/5 p-4">
                <span className="mb-2 select-none text-[10px] font-bold uppercase tracking-wider text-accent-text">After (AI Proposal)</span>
                <div className="flex-1 overflow-y-auto pr-1">
                  {comparisonData.isSelectionOnly ? (
                    <div className="whitespace-pre-wrap break-all font-mono text-sm font-semibold text-ink-body">
                      {comparisonData.newText}
                    </div>
                  ) : (
                    <div
                      className="prose max-w-none break-words pr-1 text-xs font-semibold text-ink-body dark:prose-invert"
                      dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(comparisonData.newText) }}
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 border-t border-line pt-4">
              <button
                type="button"
                onClick={() => setComparisonData(null)}
                className="rounded-lg bg-panel px-4 py-2 text-sm font-semibold text-ink-body transition hover:bg-active"
              >
                Discard Suggestion
              </button>
              <button
                type="button"
                onClick={() => handleApplyAiEditor(comparisonData.newText, comparisonData.isSelectionOnly, comparisonData.from, comparisonData.to)}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white shadow-md transition hover:bg-accent-hover active:scale-95"
              >
                Apply Changes
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
