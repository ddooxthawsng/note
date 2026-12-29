import type { Note } from '@/tools/notes/types/note'
import NoteCard, { type NoteViewMode } from './NoteCard'
import NoteDragOverlay, { type DragIntent, type NoteDragExitTarget } from './NoteDragOverlay'
import { ChevronDown, FileText, Pin } from 'lucide-react'
import { saveNotesOrder, updateNote } from '@/tools/notes/services/noteService'
import toast from 'react-hot-toast'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { AnimatePresence, LayoutGroup, m, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { useNoteDragStore } from '@/tools/notes/store/noteDragStore'
import { useAuth } from '@/shared/hooks/useAuth'
import { canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import {
  canDropNoteInFolder,
  clampDragTilt,
  computeDropPosition,
  computeReorderedNotes,
} from '@/tools/notes/utils/noteDragHelpers'
import { SPRING } from '@/shared/motion/tokens'
import { cn } from '@/shared/utils/cn'

const BATCH_SIZE = 24
const DRAG_THRESHOLD_PX = 6
const SWAP_COOLDOWN_MS = 140
const AUTO_SCROLL_EDGE_PX = 72
const AUTO_SCROLL_STEP_PX = 14

interface PendingDragSession {
  note: Note
  pointerId: number
  startX: number
  startY: number
  grabOffsetX: number
  grabOffsetY: number
  cardWidth: number
  initialNotes: Note[]
}

interface ActiveDragState {
  note: Note
  cardWidth: number
  originalPinned: boolean
  previewPinned: boolean
  dropSection: 'pinned' | 'others' | null
}

function findScrollContainer(el: HTMLElement | null): HTMLElement | null {
  let current = el?.parentElement ?? null
  while (current) {
    const style = window.getComputedStyle(current)
    const overflowY = style.overflowY
    if ((overflowY === 'auto' || overflowY === 'scroll') && current.scrollHeight > current.clientHeight + 4) {
      return current
    }
    current = current.parentElement
  }
  return null
}

function haveNotesOrderChanged(a: Note[], b: Note[]): boolean {
  if (a.length !== b.length) return true
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].isPinned !== b[i].isPinned) return true
  }
  return false
}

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
  const prefersReduced = useReducedMotion()
  const { folderId } = useParams<{ folderId?: string }>()
  const location = useLocation()
  const search = useNoteStore((s) => s.search)
  const isFavorites = location.pathname.endsWith('/favorites')
  const isTrash = location.pathname.endsWith('/trash')

  const hoveredFolder = useNoteDragStore((s) => s.hoveredFolder)
  const recentlyDroppedNoteId = useNoteDragStore((s) => s.recentlyDroppedNoteId)

  const [visibleCount, setVisibleCount] = useState(BATCH_SIZE)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const [activeDrag, setActiveDrag] = useState<ActiveDragState | null>(null)
  const [previewNotes, setPreviewNotes] = useState<Note[] | null>(null)
  const [exitTarget, setExitTarget] = useState<NoteDragExitTarget | null>(null)

  const overlayX = useMotionValue(0)
  const overlayY = useMotionValue(0)
  const rawRotate = useMotionValue(0)
  const overlayRotate = useSpring(rawRotate, { stiffness: 420, damping: 28, mass: 0.4 })

  const notesRef = useRef(notes)
  notesRef.current = notes
  const previewNotesRef = useRef<Note[] | null>(null)
  previewNotesRef.current = previewNotes
  const activeDragRef = useRef<ActiveDragState | null>(null)
  activeDragRef.current = activeDrag
  const pendingDragRef = useRef<PendingDragSession | null>(null)
  const initialNotesRef = useRef<Note[]>([])
  const lastPointerRef = useRef<{ x: number; y: number; t: number }>({ x: 0, y: 0, t: 0 })
  const lastSwapAtRef = useRef(0)
  const lastDragEndAtRef = useRef(0)
  const rafRef = useRef<number | null>(null)
  const latestMoveEventRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const lastFolderRectRef = useRef<DOMRect | null>(null)
  const dropAxisRef = useRef<'horizontal' | 'vertical'>('horizontal')
  const userRef = useRef(user)
  userRef.current = user
  const prefersReducedRef = useRef(prefersReduced)
  prefersReducedRef.current = prefersReduced
  const savedBodyStyleRef = useRef<{ userSelect: string; cursor: string } | null>(null)
  const cleanupListenersRef = useRef<(() => void) | null>(null)

  const isDraggingNote = activeDrag !== null
  const displayNotes = previewNotes ?? notes

  useEffect(() => {
    setVisibleCount(BATCH_SIZE)
  }, [folderId, search, isFavorites, isTrash])

  const { pinnedNotes, otherNotes } = useMemo(() => {
    const pinned: Note[] = []
    const others: Note[] = []
    for (let i = 0; i < displayNotes.length; i += 1) {
      const note = displayNotes[i]
      if (note.isPinned) pinned.push(note)
      else others.push(note)
    }
    return { pinnedNotes: pinned, otherNotes: others }
  }, [displayNotes])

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
  dropAxisRef.current = dropAxis

  const restoreBodyStyle = useCallback(() => {
    if (savedBodyStyleRef.current) {
      document.body.style.userSelect = savedBodyStyleRef.current.userSelect
      document.body.style.cursor = savedBodyStyleRef.current.cursor
      savedBodyStyleRef.current = null
    }
  }, [])

  const resetDragState = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    latestMoveEventRef.current = null
    pendingDragRef.current = null
    lastFolderRectRef.current = null
    rawRotate.set(0)
    restoreBodyStyle()
    setActiveDrag(null)
    setPreviewNotes(null)
    useNoteDragStore.getState().endNoteDrag()
    cleanupListenersRef.current?.()
    cleanupListenersRef.current = null
  }, [rawRotate, restoreBodyStyle])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      restoreBodyStyle()
      cleanupListenersRef.current?.()
      useNoteDragStore.getState().endNoteDrag()
    }
  }, [restoreBodyStyle])

  const persistOrder = useCallback(async (sourceNotes: Note[], orderedNotes: Note[]) => {
    const noteOrder = (note: Note) => note.order ?? note.updatedAt ?? note.createdAt ?? 0
    const editableIndices: number[] = []
    const ranks = sourceNotes.map(noteOrder).sort((a, b) => b - a)
    for (let index = 1; index < ranks.length; index += 1) {
      if (ranks[index] >= ranks[index - 1]) ranks[index] = ranks[index - 1] - 0.001
    }
    const currentUser = userRef.current
    orderedNotes.forEach((note, index) => {
      const role = resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, currentUser?.uid, currentUser?.email)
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
  }, [])

  const shouldSuppressClick = useCallback(
    () => performance.now() - lastDragEndAtRef.current < 260,
    [],
  )

  const processPointerHit = useCallback(() => {
    rafRef.current = null
    const move = latestMoveEventRef.current
    const currentDrag = activeDragRef.current
    const pending = pendingDragRef.current
    if (!move || !currentDrag || !pending) return

    const { clientX, clientY } = move

    // 1. Auto-scroll nearest scroll container when near edges
    const scrollEl = findScrollContainer(containerRef.current)
    if (scrollEl) {
      const sRect = scrollEl.getBoundingClientRect()
      if (clientY < sRect.top + AUTO_SCROLL_EDGE_PX) {
        const strength = 1 - Math.max(0, clientY - sRect.top) / AUTO_SCROLL_EDGE_PX
        scrollEl.scrollTop -= AUTO_SCROLL_STEP_PX * (0.4 + strength * 0.8)
      } else if (clientY > sRect.bottom - AUTO_SCROLL_EDGE_PX) {
        const strength = 1 - Math.max(0, sRect.bottom - clientY) / AUTO_SCROLL_EDGE_PX
        scrollEl.scrollTop += AUTO_SCROLL_STEP_PX * (0.4 + strength * 0.8)
      }
    }

    // 2. Hit-test folder drop targets first
    const elements = document.elementsFromPoint(clientX, clientY)
    let folderEl: HTMLElement | null = null
    let cardEl: HTMLElement | null = null
    let sectionEl: HTMLElement | null = null

    for (let i = 0; i < elements.length; i += 1) {
      const el = elements[i] as HTMLElement
      if (!folderEl && el.dataset?.folderDropId) folderEl = el
      if (!cardEl && el.dataset?.noteCardId) cardEl = el
      if (!sectionEl && el.dataset?.notesSection) sectionEl = el
      if (folderEl) break
    }

    if (folderEl) {
      const id = folderEl.dataset.folderDropId!
      const name = folderEl.dataset.folderDropName || 'Folder'
      const ownerId = folderEl.dataset.folderDropOwner
      const valid = canDropNoteInFolder(currentDrag.note.userId, ownerId, userRef.current?.uid)
      lastFolderRectRef.current = folderEl.getBoundingClientRect()
      useNoteDragStore.getState().setHoveredFolder({ id, name, valid })
      if (currentDrag.dropSection !== null) {
        setActiveDrag((prev) => (prev ? { ...prev, dropSection: null } : prev))
      }
      return
    }

    lastFolderRectRef.current = null
    useNoteDragStore.getState().setHoveredFolder(null)

    const currentPreview = previewNotesRef.current
    if (!currentPreview) return

    const now = performance.now()
    const targetSection =
      sectionEl?.dataset.notesSection === 'pinned'
        ? 'pinned'
        : sectionEl?.dataset.notesSection === 'others'
          ? 'others'
          : null

    if (currentDrag.dropSection !== targetSection) {
      setActiveDrag((prev) => (prev ? { ...prev, dropSection: targetSection } : prev))
    }

    if (now - lastSwapAtRef.current < SWAP_COOLDOWN_MS) return

    if (cardEl) {
      const targetId = cardEl.dataset.noteCardId!
      if (targetId === currentDrag.note.id) return
      const targetNote = currentPreview.find((n) => n.id === targetId)
      if (!targetNote) return
      const rect = cardEl.getBoundingClientRect()
      const pos = computeDropPosition({ x: clientX, y: clientY }, rect, dropAxisRef.current)
      const next = computeReorderedNotes(currentPreview, currentDrag.note.id, targetId, pos, targetNote.isPinned)
      if (next !== currentPreview) {
        lastSwapAtRef.current = now
        previewNotesRef.current = next
        setPreviewNotes(next)
        if (currentDrag.previewPinned !== targetNote.isPinned) {
          setActiveDrag((prev) => (prev ? { ...prev, previewPinned: targetNote.isPinned } : prev))
        }
      }
      return
    }

    if (targetSection) {
      const targetPinned = targetSection === 'pinned'
      const sectionItems = currentPreview.filter(
        (n) => n.isPinned === targetPinned && n.id !== currentDrag.note.id,
      )
      // Drop into an empty section area, or cross-section onto section padding
      if (sectionItems.length === 0 || currentDrag.previewPinned !== targetPinned) {
        const next = computeReorderedNotes(currentPreview, currentDrag.note.id, null, 'after', targetPinned)
        if (next !== currentPreview) {
          lastSwapAtRef.current = now
          previewNotesRef.current = next
          setPreviewNotes(next)
          setActiveDrag((prev) => (prev ? { ...prev, previewPinned: targetPinned } : prev))
        }
      }
    }
  }, [])

  const handleDragPointerDown = useCallback(
    (note: Note, e: React.PointerEvent<HTMLElement>, cardEl: HTMLDivElement) => {
      if (pendingDragRef.current || activeDragRef.current) return
      const rect = cardEl.getBoundingClientRect()
      const pending: PendingDragSession = {
        note,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        grabOffsetX: e.clientX - rect.left,
        grabOffsetY: e.clientY - rect.top,
        cardWidth: rect.width,
        initialNotes: notesRef.current,
      }
      pendingDragRef.current = pending
      lastPointerRef.current = { x: e.clientX, y: e.clientY, t: performance.now() }

      const onPointerMove = (ev: PointerEvent) => {
        const p = pendingDragRef.current
        if (!p || ev.pointerId !== p.pointerId) return

        const dx = ev.clientX - p.startX
        const dy = ev.clientY - p.startY

        if (!activeDragRef.current) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return

          if (!savedBodyStyleRef.current) {
            savedBodyStyleRef.current = {
              userSelect: document.body.style.userSelect,
              cursor: document.body.style.cursor,
            }
          }
          document.body.style.userSelect = 'none'
          document.body.style.cursor = 'grabbing'

          initialNotesRef.current = p.initialNotes
          previewNotesRef.current = p.initialNotes
          overlayX.set(ev.clientX - p.grabOffsetX)
          overlayY.set(ev.clientY - p.grabOffsetY)
          rawRotate.set(0)
          setExitTarget(null)
          setPreviewNotes(p.initialNotes)
          const started: ActiveDragState = {
            note: p.note,
            cardWidth: p.cardWidth,
            originalPinned: p.note.isPinned,
            previewPinned: p.note.isPinned,
            dropSection: p.note.isPinned ? 'pinned' : 'others',
          }
          activeDragRef.current = started
          setActiveDrag(started)
          useNoteDragStore.getState().startNoteDrag(p.note)
        }

        // Update floating overlay coordinates directly via MotionValues (no React re-render)
        overlayX.set(ev.clientX - p.grabOffsetX)
        overlayY.set(ev.clientY - p.grabOffsetY)

        const now = performance.now()
        const dt = Math.max(8, now - lastPointerRef.current.t)
        const vx = ((ev.clientX - lastPointerRef.current.x) / dt) * 16
        lastPointerRef.current = { x: ev.clientX, y: ev.clientY, t: now }
        rawRotate.set(clampDragTilt(vx, 5.5, Boolean(prefersReducedRef.current)))

        latestMoveEventRef.current = { clientX: ev.clientX, clientY: ev.clientY }
        if (rafRef.current === null) {
          rafRef.current = requestAnimationFrame(processPointerHit)
        }
      }

      const onPointerEnd = (ev: PointerEvent) => {
        const p = pendingDragRef.current
        if (!p || ev.pointerId !== p.pointerId) return

        const currentDrag = activeDragRef.current
        if (!currentDrag) {
          pendingDragRef.current = null
          cleanupListenersRef.current?.()
          cleanupListenersRef.current = null
          return
        }

        lastDragEndAtRef.current = performance.now()
        const hovered = useNoteDragStore.getState().hoveredFolder
        const finalPreview = previewNotesRef.current
        const initialSnapshot = initialNotesRef.current
        const draggedNote = currentDrag.note

        if (hovered && lastFolderRectRef.current && hovered.valid) {
          setExitTarget({
            x: lastFolderRectRef.current.left + 20,
            y: lastFolderRectRef.current.top,
            scale: 0.25,
          })
        } else {
          setExitTarget(null)
        }

        resetDragState()

        if (hovered) {
          if (!hovered.valid) {
            toast.error('Chỉ chủ sở hữu mới có thể di chuyển ghi chú vào thư mục này.')
            return
          }
          useNoteDragStore.getState().flashDroppedFolder(hovered.id)
          useNoteStore.getState().upsertNote({ ...draggedNote, folderId: hovered.id })
          void updateNote(draggedNote.id, { folderId: hovered.id })
            .then(() => {
              toast.success(`Note moved to "${hovered.name}"`)
            })
            .catch((err) => {
              useNoteStore.getState().upsertNote(draggedNote)
              toast.error((err as Error).message)
            })
          return
        }

        if (finalPreview && haveNotesOrderChanged(initialSnapshot, finalPreview)) {
          const movedNote = finalPreview.find((n) => n.id === draggedNote.id)
          const targetPinned = movedNote?.isPinned ?? draggedNote.isPinned
          useNoteDragStore.getState().flashDroppedNote(draggedNote.id)
          void persistOrder(initialSnapshot, finalPreview)
            .then(() => {
              toast.success(
                targetPinned !== draggedNote.isPinned
                  ? targetPinned
                    ? 'Pinned note'
                    : 'Unpinned note'
                  : 'Notes reordered!',
              )
            })
            .catch((err) => {
              toast.error((err as Error).message)
            })
        }
      }

      const onPointerCancel = (ev: PointerEvent) => {
        const p = pendingDragRef.current
        if (!p || ev.pointerId !== p.pointerId) return
        setExitTarget(null)
        resetDragState()
      }

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') {
          setExitTarget(null)
          resetDragState()
        }
      }

      window.addEventListener('pointermove', onPointerMove, { passive: true })
      window.addEventListener('pointerup', onPointerEnd)
      window.addEventListener('pointercancel', onPointerCancel)
      window.addEventListener('keydown', onKeyDown)

      cleanupListenersRef.current = () => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', onPointerEnd)
        window.removeEventListener('pointercancel', onPointerCancel)
        window.removeEventListener('keydown', onKeyDown)
      }
    },
    [overlayX, overlayY, persistOrder, processPointerHit, rawRotate, resetDragState],
  )

  const dragIntent: DragIntent = (() => {
    if (!activeDrag) return 'reorder'
    if (hoveredFolder) return hoveredFolder.valid ? 'folder-valid' : 'folder-invalid'
    if (activeDrag.previewPinned !== activeDrag.originalPinned) {
      return activeDrag.previewPinned ? 'pin' : 'unpin'
    }
    return 'reorder'
  })()

  const dropHintLabel = (() => {
    if (!activeDrag) return null
    if (hoveredFolder?.valid) return `→ ${hoveredFolder.name}`
    if (activeDrag.previewPinned !== activeDrag.originalPinned) {
      return activeDrag.previewPinned ? 'Ghim vào đây' : 'Bỏ ghim'
    }
    return 'Thả vào đây'
  })()

  if (loading) {
    return (
      <div className={gridClass} style={gridStyle}>
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className={cn(
              'animate-pulse rounded-xl border border-line bg-panel',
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
        <p className="text-lg font-medium text-ink">No notes yet</p>
        <p className="text-sm">{emptyHint ?? 'Click "New Note" to create your first note.'}</p>
      </div>
    )
  }

  const showPinnedSection = visiblePinnedNotes.length > 0 || isDraggingNote
  const isPinnedDropActive = activeDrag?.dropSection === 'pinned' && !hoveredFolder
  const isOthersDropActive = activeDrag?.dropSection === 'others' && !hoveredFolder

  const renderNote = (note: Note) => {
    const isPlaceholder = activeDrag?.note.id === note.id
    const isJustDropped = recentlyDroppedNoteId === note.id
    return (
      <m.div
        key={note.id}
        layout={prefersReduced ? false : 'position'}
        transition={SPRING.reorder}
        className="min-w-0"
      >
        <NoteCard
          note={note}
          viewMode={viewMode}
          isDraggingPlaceholder={isPlaceholder}
          isJustDropped={isJustDropped}
          isAnyDragging={isDraggingNote}
          dropHintLabel={isPlaceholder ? dropHintLabel : null}
          onDragPointerDown={handleDragPointerDown}
          shouldSuppressClick={shouldSuppressClick}
        />
      </m.div>
    )
  }

  return (
    <div ref={containerRef} className="space-y-5">
      <LayoutGroup id="notes-grid">
        {/* Pinned Section (also revealed dynamically while dragging so users can drag-to-pin) */}
        <AnimatePresence initial={false}>
          {showPinnedSection && (
            <m.div
              key="pinned-section"
              data-notes-section="pinned"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={SPRING.snappy}
              className={cn(
                'flow-root min-h-[60px] rounded-xl border border-transparent p-2 transition-colors duration-150',
                isPinnedDropActive && 'border-dashed border-accent/70 bg-accent/5',
                isDraggingNote && visiblePinnedNotes.length === 0 && !isPinnedDropActive && 'border-dashed border-line-strong bg-subtle/40',
              )}
            >
              <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                <m.span
                  animate={
                    isPinnedDropActive && !prefersReduced
                      ? { scale: 1.2, rotate: -14 }
                      : { scale: 1, rotate: 0 }
                  }
                  transition={SPRING.snappy}
                  className="inline-flex"
                >
                  <Pin size={13} className="fill-accent/10 text-accent-text" />
                </m.span>
                <span>Pinned</span>
              </div>

              {visiblePinnedNotes.length > 0 ? (
                <div className={gridClass} style={gridStyle}>
                  {visiblePinnedNotes.map(renderNote)}
                </div>
              ) : (
                <div className="flex min-h-[76px] items-center justify-center rounded-xl border border-dashed border-line text-xs font-medium text-ink-muted">
                  Kéo vào đây để ghim ghi chú
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>

        {/* Others Section */}
        {(visibleOtherNotes.length > 0 || otherNotes.length === 0) && (
          <div
            data-notes-section="others"
            className={cn(
              'flow-root min-h-[250px] rounded-xl border border-transparent p-2 transition-colors duration-150',
              isOthersDropActive && 'border-dashed border-accent/70 bg-accent/5',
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
              <div className="flex min-h-[100px] items-center justify-center rounded-xl border border-dashed border-line text-xs font-medium text-ink-muted/80">
                Drag here to unpin notes
              </div>
            ) : null}
          </div>
        )}
      </LayoutGroup>

      {/* Progressive Lazy Load Footer & Sentinel */}
      <div className="flex flex-col items-center gap-2 pt-1 pb-20 lg:pb-6">
        <p className="text-xs text-ink-muted">
          Hiển thị {renderedCount} / {allOrderedCount} ghi chú
        </p>
        {hasMore && (
          <>
            <div ref={sentinelRef} className="h-4 w-full" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + BATCH_SIZE)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 py-1.5 text-xs font-medium text-ink-body transition hover:border-accent/50 hover:text-accent-text"
            >
              <ChevronDown size={14} />
              Tải thêm ghi chú
            </button>
          </>
        )}
      </div>

      <NoteDragOverlay
        note={activeDrag?.note ?? null}
        viewMode={viewMode}
        width={activeDrag?.cardWidth ?? 260}
        x={overlayX}
        y={overlayY}
        rotate={overlayRotate}
        intent={dragIntent}
        targetFolderName={hoveredFolder?.name ?? null}
        exitTarget={exitTarget}
      />
    </div>
  )
}
