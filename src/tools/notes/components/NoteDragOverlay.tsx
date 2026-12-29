import { useMemo } from 'react'
import { AnimatePresence, m, useReducedMotion, type MotionValue } from 'motion/react'
import { AlertCircle, FolderInput, Pin, PinOff } from 'lucide-react'
import type { Note } from '@/tools/notes/types/note'
import { extractHtmlPreview } from '@/tools/notes/utils/noteCore'
import { Portal } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { DURATION, EASE_OUT, SPRING } from '@/shared/motion/tokens'
import { cardColors, type NoteViewMode } from './NoteCard'

export type DragIntent = 'reorder' | 'pin' | 'unpin' | 'folder-valid' | 'folder-invalid'

export interface NoteDragExitTarget {
  x: number
  y: number
  scale: number
}

export default function NoteDragOverlay({
  note,
  viewMode,
  width,
  x,
  y,
  rotate,
  intent,
  targetFolderName,
  exitTarget,
}: {
  note: Note | null
  viewMode: NoteViewMode
  width: number
  x: MotionValue<number>
  y: MotionValue<number>
  rotate: MotionValue<number>
  intent: DragIntent
  targetFolderName: string | null
  exitTarget: NoteDragExitTarget | null
}) {
  const prefersReduced = useReducedMotion()
  const titleOnly = viewMode === 'title'

  const previewText = useMemo(
    () => (note && !titleOnly ? extractHtmlPreview(note.content) : ''),
    [note, titleOnly],
  )

  const isFolderIntent = intent === 'folder-valid' || intent === 'folder-invalid'
  const restingScale = isFolderIntent ? 0.64 : prefersReduced ? 1 : 1.04

  const badge = (() => {
    if (intent === 'pin') {
      return {
        key: 'pin',
        icon: <Pin size={11} className="shrink-0" />,
        label: 'Ghim',
        className: 'bg-accent text-accent-ink',
      }
    }
    if (intent === 'unpin') {
      return {
        key: 'unpin',
        icon: <PinOff size={11} className="shrink-0" />,
        label: 'Bỏ ghim',
        className: 'border border-line-strong bg-panel text-ink',
      }
    }
    if (intent === 'folder-valid') {
      return {
        key: `folder-valid-${targetFolderName ?? ''}`,
        icon: <FolderInput size={11} className="shrink-0" />,
        label: targetFolderName ? `→ ${targetFolderName}` : 'Chuyển thư mục',
        className: 'bg-accent text-accent-ink',
      }
    }
    if (intent === 'folder-invalid') {
      return {
        key: 'folder-invalid',
        icon: <AlertCircle size={11} className="shrink-0" />,
        label: 'Chỉ chủ sở hữu',
        className: 'border border-status-warn/40 bg-status-warn-soft text-status-warn',
      }
    }
    return null
  })()

  return (
    <Portal>
      <div className="pointer-events-none fixed left-0 top-0 z-[75]" aria-hidden="true">
        <AnimatePresence>
          {note ? (
            <m.div
              key={note.id}
              style={{
                x,
                y,
                rotate: prefersReduced ? 0 : rotate,
                width: Math.max(180, width),
                transformOrigin: 'top left',
              }}
              initial={{ opacity: 0.9, scale: prefersReduced ? 1 : 0.98 }}
              animate={{ opacity: 1, scale: restingScale }}
              exit={
                exitTarget
                  ? {
                      x: exitTarget.x,
                      y: exitTarget.y,
                      scale: prefersReduced ? 1 : exitTarget.scale,
                      opacity: 0,
                      transition: { duration: DURATION.overlayOut, ease: EASE_OUT },
                    }
                  : {
                      opacity: 0,
                      scale: prefersReduced ? 1 : 0.96,
                      transition: { duration: DURATION.overlayOut, ease: EASE_OUT },
                    }
              }
              transition={SPRING.dragPickup}
              className="relative"
            >
              <div
                className={cn(
                  'flex min-w-0 flex-col overflow-hidden rounded-xl border shadow-overlay ring-2 select-none',
                  titleOnly ? 'min-h-[3rem] p-3' : 'min-h-[8rem] p-3.5',
                  note.color ? cardColors[note.color] || 'border-line bg-panel' : 'border-line bg-panel',
                  intent === 'folder-invalid'
                    ? 'ring-status-warn/70'
                    : isFolderIntent
                      ? 'ring-accent'
                      : 'ring-accent/80',
                )}
              >
                <div className={cn('flex items-start justify-between gap-2', !titleOnly && 'mb-1.5')}>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {(intent === 'pin' || (note.isPinned && intent !== 'unpin')) && (
                      <Pin size={14} className="shrink-0 fill-accent/15 text-accent-text" />
                    )}
                    <h3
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
                </div>

                {!titleOnly && (
                  <>
                    <p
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
                      <span>{note.wordCount} words</span>
                      {note.tags.length > 0 && (
                        <span className="truncate rounded-full border border-line bg-ground px-2 py-0.5 text-[10px] font-medium">
                          #{note.tags[0]}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>

              <AnimatePresence mode="wait">
                {badge && (
                  <m.div
                    key={badge.key}
                    initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.78, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: -4 }}
                    transition={SPRING.snappy}
                    className={cn(
                      'absolute -right-2 -top-2.5 inline-flex max-w-[180px] items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold shadow-popover',
                      badge.className,
                    )}
                  >
                    {badge.icon}
                    <span className="truncate">{badge.label}</span>
                  </m.div>
                )}
              </AnimatePresence>
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
    </Portal>
  )
}
