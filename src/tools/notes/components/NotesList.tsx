import type { Note } from '@/tools/notes/types/note'
import NoteCard, { type NoteViewMode } from './NoteCard'
import { ChevronDown, FileText, Pin } from 'lucide-react'
import { saveNotesOrder } from '@/tools/notes/services/noteService'
import toast from 'react-hot-toast'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { cn } from '@/shared/utils/cn'

const BATCH_SIZE = 24

export default function NotesList({
  notes,
  loading,
  emptyHint,
  viewMode = 'normal',
  columns = 3,
}: {
  notes: Note[]
  loading: boolean
  emptyHint?: string
  viewMode?: NoteViewMode
  columns?: number
}) {
  const { user } = useAuth()
  const { folderId } = useParams<{ folderId?: string }>()
  const location = useLocation()
  const search = useNoteStore((s) => s.search)
  const isFavorites = location.pathname.endsWith('/favorites')
  const isTrash = location.pathname.endsWith('/trash')

  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const [dragOverSection, setDragOverSection] = useState<'pinned' | 'others' | null>(null)
  const moveNoteRef = useRef<
    (draggedId: string, targetId: string | null, position: 'before' | 'after', targetPinned: boolean) => Promise<void>
  >(async () => {})
  const handleNoteDrop = useCallback(
    (draggedId: string, targetId: string, position: 'before' | 'after', targetPinned: boolean) =>
      moveNoteRef.current(draggedId, targetId, position, targetPinned),
    [],
  )

  useEffect(() => {
    setVisibleCount(BATCH_SIZE)
  }, [folderId, search, isFavorites, isTrash])

  const { pinnedNotes, otherNotes } = useMemo(() => {
    const pinned: Note[] = []
    const others: Note[] = []
    for (let i = 0; i < notes.length; i += 1) {
      const note = notes[i]
      if (note.isPinned) pinned.push(note)
      else others.push(note)
    }
    return { pinnedNotes: pinned, otherNotes: others }
  }, [notes])
  const allOrderedCount = pinnedNotes.length + otherNotes.length
  const renderedCount = Math.min(visibleCount, allOrderedCount)
  const visiblePinnedNotes = pinnedNotes.slice(0, renderedCount)
  const visibleOtherNotes = otherNotes.slice(0, Math.max(0, renderedCount - visiblePinnedNotes.length))
  const hasMore = !loading && renderedCount < allOrderedCount

  useEffect(() => {
    if (!hasMore) return
    const el = sentinelRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleCount((c) => c + BATCH_SIZE)
        }
      },
      { rootMargin: '240px' },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasMore, renderedCount])

  const gridClass =
    viewMode === 'title'
      ? 'grid gap-2 grid-cols-1 sm:grid-cols-2 lg:[grid-template-columns:repeat(var(--note-cols,3),minmax(0,1fr))]'
      : 'grid gap-3 grid-cols-1 sm:grid-cols-2 lg:[grid-template-columns:repeat(var(--note-cols,3),minmax(0,1fr))]'
  const gridStyle = { '--note-cols': columns } as React.CSSProperties
  const dropAxis = viewMode === 'title' || columns === 1 ? 'vertical' : 'horizontal'

  if (loading) {
    return (
      <div className={gridClass} style={gridStyle}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className={cn(
              'animate-pulse rounded-xl border border-hairline bg-canvas-card/60 dark:border-gray-800 dark:bg-dark-elevated/50',
              viewMode === 'title' ? 'h-14' : 'h-40',
            )}
          />
        ))}
      </div>
    )
  }

  if (notes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center text-ink-muted">
        <FileText size={48} className="mb-3 opacity-50 text-ink-muted" />
        <p className="text-lg font-medium text-ink dark:text-gray-100">No notes yet</p>
        <p className="text-sm">{emptyHint ?? 'Click "New Note" to create your first note.'}</p>
      </div>
    )
  }

  function noteOrder(note: Note) {
    return note.order ?? note.updatedAt ?? note.createdAt ?? 0
  }

  async function persistOrder(orderedNotes: Note[]) {
    const editableIndices: number[] = []
    const ranks = notes.map(noteOrder).sort((a, b) => b - a)
    for (let index = 1; index < ranks.length; index += 1) {
      if (ranks[index] >= ranks[index - 1]) ranks[index] = ranks[index - 1] - 0.001
    }
    orderedNotes.forEach((note, index) => {
      const role = resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email)
      if (canEditRole(role)) editableIndices.push(index)
    })
    if (editableIndices.length === 0) return
    await saveNotesOrder(
      editableIndices.map((index) => ({
        id: orderedNotes[index].id,
        order: ranks[index],
        isPinned: orderedNotes[index].isPinned,
      })),
    )
    useNoteStore.getState().setSortBy('custom')
  }

  async function moveNote(
    draggedId: string,
    targetId: string | null,
    position: 'before' | 'after',
    targetPinned: boolean,
  ) {
    const dragged = notes.find((note) => note.id === draggedId)
    if (!dragged) return
    const draggedRole = resolveAccessRole(dragged.userId, dragged.sharedWith, dragged.sharedPermissions, user?.uid, user?.email)
    if (!canEditRole(draggedRole)) return

    const reordered = notes.filter((note) => note.id !== draggedId)
    const moved = { ...dragged, isPinned: targetPinned }
    let insertAt: number
    if (targetId) {
      const targetIndex = reordered.findIndex((note) => note.id === targetId)
      if (targetIndex < 0) return
      insertAt = targetIndex + (position === 'after' ? 1 : 0)
    } else if (targetPinned) {
      insertAt = reordered.filter((note) => note.isPinned).length
    } else {
      insertAt = reordered.length
    }
    reordered.splice(insertAt, 0, moved)

    try {
      await persistOrder(reordered)
      toast.success(
        targetPinned !== dragged.isPinned
          ? targetPinned
            ? 'Pinned note'
            : 'Unpinned note'
          : 'Notes reordered!',
      )
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  moveNoteRef.current = moveNote

  async function handleSectionDrop(e: React.DragEvent, isPinnedTarget: boolean) {
    e.preventDefault()
    setDragOverSection(null)
    const noteId = e.dataTransfer.getData('application/x-note-id') || e.dataTransfer.getData('text/plain')
    if (!noteId) return
    await moveNote(noteId, null, 'after', isPinnedTarget)
  }

  const renderNote = (note: Note) => (
    <NoteCard
      key={note.id}
      note={note}
      viewMode={viewMode}
      dropAxis={dropAxis}
      onNoteDrop={handleNoteDrop}
    />
  )

  return (
    <div className="space-y-5">
      {/* Pinned Section */}
      {visiblePinnedNotes.length > 0 && (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOverSection('pinned')
          }}
          onDragLeave={() => setDragOverSection(null)}
          onDrop={(e) => handleSectionDrop(e, true)}
          className={cn(
            'flow-root rounded-xl p-2 transition-all duration-200 border border-transparent min-h-[60px]',
            dragOverSection === 'pinned' && 'border-dashed border-primary bg-primary/5 scale-[1.005]',
          )}
        >
          <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
            <Pin size={13} className="text-primary fill-primary/10" />
            <span>Pinned</span>
          </div>

          <div className={gridClass} style={gridStyle}>
            {visiblePinnedNotes.map(renderNote)}
          </div>
        </div>
      )}

      {/* Others Section */}
      {(visibleOtherNotes.length > 0 || otherNotes.length === 0) && (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragOverSection('others')
          }}
          onDragLeave={() => setDragOverSection(null)}
          onDrop={(e) => handleSectionDrop(e, false)}
          className={cn(
            'flow-root rounded-xl p-2 transition-all duration-200 border border-transparent min-h-[250px]',
            dragOverSection === 'others' && 'border-dashed border-primary bg-primary/5 scale-[1.005]',
          )}
        >
          {visiblePinnedNotes.length > 0 && (
            <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-muted">
              <span>Others</span>
            </div>
          )}

          {visibleOtherNotes.length > 0 ? (
            <div className={gridClass} style={gridStyle}>
              {visibleOtherNotes.map(renderNote)}
            </div>
          ) : pinnedNotes.length > 0 ? (
            <div className="flex min-h-[100px] items-center justify-center rounded-xl border border-dashed border-hairline text-xs font-medium text-ink-muted/80 dark:border-gray-800">
              Drag here to unpin notes
            </div>
          ) : null}
        </div>
      )}

      {/* Progressive Lazy Load Footer & Sentinel */}
      <div className="flex flex-col items-center gap-2 pt-1 pb-4">
        <p className="text-xs text-ink-muted">
          Hiển thị {renderedCount} / {allOrderedCount} ghi chú
        </p>
        {hasMore && (
          <>
            <div ref={sentinelRef} className="h-4 w-full" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + BATCH_SIZE)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas-card px-3.5 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-300"
            >
              <ChevronDown size={14} />
              Tải thêm ghi chú
            </button>
          </>
        )}
      </div>
    </div>
  )
}
