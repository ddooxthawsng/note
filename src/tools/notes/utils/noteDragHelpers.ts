/**
 * Pure TypeScript drag-and-drop helpers for Notes (zero `@/` alias or DOM
 * dependencies so both Vite bundles and bare `node --test` execute directly).
 */

export type DropPosition = 'before' | 'after'

export interface ReorderableNoteLike {
  id: string
  isPinned: boolean
}

export function computeReorderedNotes<T extends ReorderableNoteLike>(
  notes: T[],
  draggedId: string,
  targetId: string | null,
  position: DropPosition,
  targetPinned: boolean,
): T[] {
  if (targetId === draggedId) return notes
  const draggedIndex = notes.findIndex((n) => n.id === draggedId)
  if (draggedIndex < 0) return notes

  const dragged = notes[draggedIndex]
  const rest = notes.filter((n) => n.id !== draggedId)
  const moved: T = dragged.isPinned === targetPinned ? dragged : { ...dragged, isPinned: targetPinned }

  let insertAt: number
  if (targetId !== null) {
    const targetIndex = rest.findIndex((n) => n.id === targetId)
    if (targetIndex < 0) return notes
    insertAt = targetIndex + (position === 'after' ? 1 : 0)
  } else if (targetPinned) {
    insertAt = rest.filter((n) => n.isPinned).length
  } else {
    insertAt = rest.length
  }

  const next = rest.slice()
  next.splice(insertAt, 0, moved)

  if (next.length === notes.length) {
    let unchanged = true
    for (let i = 0; i < next.length; i += 1) {
      if (next[i].id !== notes[i].id || next[i].isPinned !== notes[i].isPinned) {
        unchanged = false
        break
      }
    }
    if (unchanged) return notes
  }

  return next
}

export function computeDropPosition(
  point: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
  axis: 'horizontal' | 'vertical',
): DropPosition {
  const before =
    axis === 'vertical'
      ? point.y < rect.top + rect.height / 2
      : point.x < rect.left + rect.width / 2
  return before ? 'before' : 'after'
}

export function clampDragTilt(
  velocityX: number,
  maxDeg = 5.5,
  reducedMotion = false,
): number {
  if (reducedMotion || !Number.isFinite(velocityX)) return 0
  const scaled = velocityX * 0.32
  if (scaled > maxDeg) return maxDeg
  if (scaled < -maxDeg) return -maxDeg
  return scaled
}

export function canDropNoteInFolder(
  noteOwnerId: string | undefined,
  folderOwnerId: string | undefined,
  currentUserId: string | undefined,
): boolean {
  return Boolean(currentUserId && noteOwnerId === currentUserId && folderOwnerId === currentUserId)
}
