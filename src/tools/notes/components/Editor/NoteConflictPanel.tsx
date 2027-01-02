import type { SaveState } from './EditorModal'
import { AlertTriangle } from 'lucide-react'
import toast from 'react-hot-toast'
import { NoteSaveCoordinator } from '@/tools/notes/utils/noteSaveCoordinator'
import { sanitizeRichHtml } from '@/shared/utils/sanitizeHtml'
import type { Note } from '@/tools/notes/types/note'


interface Props {
  conflictNote: Note
  setShowConflictPreview: React.Dispatch<React.SetStateAction<boolean>>
  showConflictPreview: boolean
  coordinatorRef: React.MutableRefObject<NoteSaveCoordinator<Note> | null>
  applyServerNote: (target: Note) => void
  setIsDirty: React.Dispatch<React.SetStateAction<boolean>>
  setSaveState: React.Dispatch<React.SetStateAction<SaveState>>
  setConflictNote: React.Dispatch<React.SetStateAction<Note | null>>
  setConflictKeepBothHtml: React.Dispatch<React.SetStateAction<string | null>>
  setConflictMergedTitle: React.Dispatch<React.SetStateAction<string | null>>
  conflictKeepBothHtml: string | null
  handleResolveKeepBoth: () => Promise<void>
  handleResolveKeepMine: () => Promise<void>
}

export function NoteConflictPanel({
  conflictNote,
  setShowConflictPreview,
  showConflictPreview,
  coordinatorRef,
  applyServerNote,
  setIsDirty,
  setSaveState,
  setConflictNote,
  setConflictKeepBothHtml,
  setConflictMergedTitle,
  conflictKeepBothHtml,
  handleResolveKeepBoth,
  handleResolveKeepMine,
}: Props) {
  return (
    <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm dark:bg-amber-500/15">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-medium">
          <AlertTriangle size={16} className="shrink-0" />
          <span>
            Ghi chú vừa được cập nhật bởi {conflictNote.lastEditedBy || 'phiên khác'}
            {conflictNote.updatedAt
              ? ` lúc ${new Date(conflictNote.updatedAt).toLocaleTimeString()}`
              : ''}
            . Tự động lưu tạm dừng để tránh đè dữ liệu.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowConflictPreview((v) => !v)}
            className="rounded-lg border border-amber-500/40 px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
          >
            {showConflictPreview ? 'Ẩn so sánh' : 'Xem bản mới'}
          </button>
          <button
            type="button"
            onClick={() => {
              coordinatorRef.current!.resolveLoadServer(conflictNote.updatedAt ?? null)
              applyServerNote(conflictNote)
              setIsDirty(false)
              setSaveState('saved')
              setConflictNote(null)
              setConflictKeepBothHtml(null)
              setConflictMergedTitle(null)
              setShowConflictPreview(false)
              toast.success('Đã tải bản mới nhất')
            }}
            className="rounded-lg border border-amber-500/50 bg-ground px-3 py-1 text-xs font-semibold text-ink hover:bg-panel"
          >
            Tải bản mới nhất
          </button>
          {conflictKeepBothHtml !== null && (
            <button
              type="button"
              onClick={() => void handleResolveKeepBoth()}
              className="rounded-lg border border-accent/50 bg-accent/10 px-3 py-1 text-xs font-semibold text-accent-text hover:bg-accent/20"
            >
              Gộp giữ cả 2
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleResolveKeepMine()}
            className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700"
          >
            Giữ bản của tôi
          </button>
        </div>
      </div>
      {showConflictPreview && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-ground p-3">
          <div className="mb-1 text-xs font-semibold text-ink-muted">
            Bản mới trên server: {conflictNote.title || 'Untitled Note'}
          </div>
          <div
            className="prose prose-sm dark:prose-invert max-h-48 overflow-y-auto max-w-none"
            dangerouslySetInnerHTML={{
              __html: sanitizeRichHtml(conflictNote.content || '<p class="italic text-ink-muted">Trống</p>'),
            }}
          />
        </div>
      )}
    </div>
  )
}
