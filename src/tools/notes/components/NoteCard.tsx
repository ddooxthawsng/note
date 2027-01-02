import { Edit3, ExternalLink, Eye, GripVertical, Paperclip, Pin, Star, Trash2, Users } from 'lucide-react'
import { m, useReducedMotion } from 'motion/react'
import { formatRelativeTime } from '@/shared/utils/format'
import toast from 'react-hot-toast'
import type { Note } from '@/tools/notes/types/note'
import { cn } from '@/shared/utils/cn'
import { SPRING } from '@/shared/motion/tokens'
import { prefetchNote, softDeleteNote, togglePin, toggleFavorite } from '@/tools/notes/services/noteService'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { canDeleteRole, canEditRole, extractHtmlPreview, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { extractNoteLinks } from '@/tools/notes/utils/noteLinks'
import { memo, useEffect, useMemo, useRef } from 'react'

export type NoteViewMode = 'normal' | 'title'

export const cardColors: Record<string, string> = {
  red: 'bg-[#fce8e6] border-[#fad2cf] text-[#c5221f] dark:bg-[#3c2422] dark:border-[#5f2e2a] dark:text-[#f28b82]',
  amber: 'bg-[#fef3d6] border-[#feebb7] text-[#b06000] dark:bg-[#3d2f1f] dark:border-[#624a2f] dark:text-[#fdd663]',
  teal: 'bg-[#e6f4ea] border-[#ceead6] text-[#137333] dark:bg-[#223328] dark:border-[#2c4e38] dark:text-[#81c995]',
  blue: 'bg-[#e8f0fe] border-[#d2e3fc] text-[#1a73e8] dark:bg-[#202d3d] dark:border-[#293d56] dark:text-[#8ab4f8]',
  purple: 'bg-[#f3e8fd] border-[#ebd4fc] text-[#a800d7] dark:bg-[#30203d] dark:border-[#422d56] dark:text-[#d7aefb]',
}

export default memo(function NoteCard({
  note,
  viewMode = 'normal',
  isDraggingPlaceholder = false,
  isJustDropped = false,
  isAnyDragging = false,
  dropHintLabel = null,
  onDragPointerDown,
  shouldSuppressClick,
}: {
  note: Note
  viewMode?: NoteViewMode
  isDraggingPlaceholder?: boolean
  isJustDropped?: boolean
  isAnyDragging?: boolean
  dropHintLabel?: string | null
  onDragPointerDown?: (note: Note, e: React.PointerEvent<HTMLElement>, cardEl: HTMLDivElement) => void
  shouldSuppressClick?: () => boolean
}) {
  const { user } = useAuth()
  const prefersReduced = useReducedMotion()
  const cardRef = useRef<HTMLDivElement | null>(null)
  const prefetchTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current)
        prefetchTimerRef.current = null
      }
    }
  }, [])
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const setContextMenu = useUiStore((s) => s.setContextMenu)
  const titleOnly = viewMode === 'title'
  const role = useMemo(
    () => resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email),
    [note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email],
  )
  const previewText = useMemo(
    () => (titleOnly ? '' : extractHtmlPreview(note.content)),
    [note.content, titleOnly],
  )
  const primaryLink = useMemo(
    () => (titleOnly ? null : extractNoteLinks(note.content, 1)[0] ?? null),
    [note.content, titleOnly],
  )
  const isOwner = role === 'owner'
  const canEdit = canEditRole(role)
  const canDelete = canDeleteRole(role)
  const isCollaborating = (note.sharedWith?.length ?? 0) > 0 || !isOwner

  async function withCatch(fn: () => Promise<void>) {
    try {
      await fn()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  function handleCardPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!canEdit || !onDragPointerDown || !cardRef.current) return
    if (e.button !== 0 || e.pointerType === 'touch') return
    const target = e.target as HTMLElement | null
    if (target?.closest('button, a, input, textarea, [data-no-drag]')) return
    onDragPointerDown(note, e, cardRef.current)
  }

  function handleHandlePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (!canEdit || !onDragPointerDown || !cardRef.current) return
    if (e.button !== 0 && e.pointerType !== 'touch') return
    e.stopPropagation()
    onDragPointerDown(note, e, cardRef.current)
  }

  return (
    <m.div
      ref={cardRef}
      data-note-card-id={note.id}
      animate={
        isDraggingPlaceholder
          ? { scale: prefersReduced ? 1 : 0.98 }
          : isJustDropped && !prefersReduced
            ? { scale: [1.03, 0.992, 1] }
            : { scale: 1 }
      }
      transition={isJustDropped ? SPRING.dragDrop : SPRING.snappy}
      onClick={() => {
        if (shouldSuppressClick?.()) return
        setEditingNoteId(note.id)
      }}
      onPointerDown={handleCardPointerDown}
      onMouseEnter={() => {
        if (isAnyDragging || !note.contentTruncated) return
        if (prefetchTimerRef.current !== null) window.clearTimeout(prefetchTimerRef.current)
        prefetchTimerRef.current = window.setTimeout(() => {
          prefetchTimerRef.current = null
          prefetchNote(note.id)
        }, 150)
      }}
      onMouseLeave={() => {
        if (prefetchTimerRef.current !== null) {
          window.clearTimeout(prefetchTimerRef.current)
          prefetchTimerRef.current = null
        }
      }}
      onFocus={() => {
        if (note.contentTruncated) prefetchNote(note.id)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setContextMenu({
          x: e.clientX,
          y: e.clientY,
          type: 'note',
          targetId: note.id,
          data: note,
        })
      }}
      className={cn(
        'group relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-xl border transition-colors duration-150 select-none',
        titleOnly ? 'min-h-[3rem] h-auto p-3' : 'min-h-[8rem] h-auto p-3.5',
        isDraggingPlaceholder
          ? 'border-2 border-dashed border-accent/70 bg-accent-soft/45'
          : note.color
            ? cardColors[note.color] || 'border-line bg-panel'
            : 'border-line bg-panel hover:border-accent/60',
        isJustDropped && 'ring-2 ring-accent/75',
        !isAnyDragging && canEdit && 'active:scale-[0.99]',
        isAnyDragging && !isDraggingPlaceholder && 'transition-transform duration-150',
      )}
    >
      {isDraggingPlaceholder && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-2">
          <m.span
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={SPRING.snappy}
            className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-panel px-2.5 py-0.5 text-[11px] font-semibold text-accent-text shadow-popover"
          >
            {dropHintLabel ?? 'Thả vào đây'}
          </m.span>
        </div>
      )}

      <div className={cn('flex items-start justify-between gap-2', !titleOnly && 'mb-1.5', isDraggingPlaceholder && 'opacity-40')}>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {canEdit && (
            <button
              type="button"
              aria-label="Drag to reorder"
              data-drag-handle="true"
              onPointerDown={handleHandlePointerDown}
              onClick={(e) => e.stopPropagation()}
              className="touch-none -ml-1 shrink-0 cursor-grab rounded p-0.5 text-ink-faint opacity-60 transition hover:bg-ground/60 hover:text-ink-muted active:cursor-grabbing sm:opacity-0 sm:group-hover:opacity-100"
            >
              <GripVertical size={14} />
            </button>
          )}
          {note.isPinned && (
            <m.span
              key={isJustDropped ? 'pin-pop' : 'pin-static'}
              initial={isJustDropped && !prefersReduced ? { scale: 0.65, rotate: -22 } : false}
              animate={{ scale: 1, rotate: 0 }}
              transition={SPRING.dragDrop}
              className="shrink-0 inline-flex"
            >
              <Pin size={14} className="fill-accent/10 text-accent-text" />
            </m.span>
          )}
          <h3
            title={note.title || 'Untitled Note'}
            className="overflow-hidden break-words text-[17px] font-medium text-ink"
            style={{
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 1,
            }}
          >
            {note.title || 'Untitled Note'}
          </h3>
        </div>

        {(canEdit || canDelete) && !isAnyDragging && (
          <div className="hidden shrink-0 items-center gap-1 group-hover:flex">
            {canEdit && (
              <>
                <button
                  aria-label="Pin"
                  onClick={(e) => {
                    e.stopPropagation()
                    withCatch(() => togglePin(note.id, !note.isPinned))
                  }}
                  className={cn('rounded p-1 hover:bg-ground', note.isPinned && 'text-accent-text')}
                >
                  <Pin size={15} />
                </button>
                <button
                  aria-label="Favorite"
                  onClick={(e) => {
                    e.stopPropagation()
                    withCatch(() => toggleFavorite(note.id, !note.isFavorite))
                  }}
                  className={cn('rounded p-1 hover:bg-ground', note.isFavorite && 'text-status-warn')}
                >
                  <Star size={15} />
                </button>
              </>
            )}
            {canDelete && (
              <button
                aria-label="Delete"
                onClick={(e) => {
                  e.stopPropagation()
                  withCatch(async () => {
                    await softDeleteNote(note.id)
                    toast.success('Moved to trash')
                  })
                }}
                className="rounded p-1 text-ink-muted hover:bg-ground hover:text-status-err"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        )}
      </div>

      {!titleOnly && (
        <div className={cn('flex flex-1 flex-col', isDraggingPlaceholder && 'opacity-30')}>
          <p
            title={previewText}
            className="mb-3 flex-1 overflow-hidden break-words text-sm text-ink-muted"
            style={{
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
            }}
          >
            {previewText || 'No content yet...'}
          </p>

          <div className="flex items-center justify-between text-xs text-ink-muted/80">
            <span>
              {note.updatedAt
                ? formatRelativeTime(note.updatedAt)
                : 'just now'}
            </span>
            <span className="flex items-center gap-2">
              {isCollaborating && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                    !isOwner && canEdit
                      ? 'bg-status-warn-soft text-status-warn'
                      : 'bg-accent/10 text-accent-text',
                  )}
                  title={
                    isOwner
                      ? `Đang chia sẻ với ${note.sharedWith?.length ?? 0} người`
                      : canEdit
                        ? 'Được chia sẻ (Có thể sửa)'
                        : 'Được chia sẻ (Chỉ xem)'
                  }
                >
                  {isOwner ? <Users size={11} /> : canEdit ? <Edit3 size={10} /> : <Eye size={10} />}
                  {isOwner ? note.sharedWith?.length : canEdit ? 'Sửa' : 'Xem'}
                </span>
              )}
              {!!note.attachments?.length && <span className="flex items-center gap-1"><Paperclip size={12} />{note.attachments.length}</span>}
              <span className="tabular-nums">{note.wordCount} words</span>
            </span>
          </div>

          {primaryLink && (
            <a
              href={primaryLink.href}
              target="_blank"
              rel="noopener noreferrer"
              data-no-drag
              title={primaryLink.href}
              onClick={(e) => e.stopPropagation()}
              className="mt-2 inline-flex max-w-full items-center gap-1 self-start rounded-full border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-accent-text transition hover:border-accent/50 hover:bg-accent/5"
            >
              <ExternalLink size={11} className="shrink-0" />
              <span className="truncate">{primaryLink.label}</span>
            </a>
          )}

          {note.tags.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1">
              {note.tags.slice(0, 3).map((t) => (
                <span key={t} className="rounded-full border border-line bg-ground px-2.5 py-0.5 text-[11px] font-medium text-ink-muted">
                  #{t}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </m.div>
  )
})
