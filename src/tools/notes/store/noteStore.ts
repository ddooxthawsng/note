import { create } from 'zustand'
import type { Note } from '@/tools/notes/types/note'
import { subscribeToNotes } from '@/tools/notes/services/noteSubscriptions'
import { filterAndSortNotes } from '@/tools/notes/utils/noteCore'
import { isHiddenBuildOnlyNote } from '@/tools/build/buildNoteParser'

type SortKey = 'updatedAt' | 'createdAt' | 'title' | 'custom'

function regularNotesOnly(notes: Note[]): Note[] {
  return notes.filter((n) => !isHiddenBuildOnlyNote(n))
}

interface NoteState {
  notes: Note[]
  visibleNotes: Note[]
  loading: boolean
  error: string | null
  search: string
  sortBy: SortKey
  unsub: (() => void) | null
  setSearch: (search: string) => void
  setSortBy: (sortBy: SortKey) => void
  upsertNote: (note: Note) => void
  removeNote: (noteId: string) => void
  applyOptimisticOrder: (positions: Array<{ id: string; order: number; isPinned: boolean }>) => Note[]
  restoreNotesSnapshot: (previousNotes: Note[]) => void
  subscribe: (userId: string, userEmail?: string | null) => void
  unsubscribe: () => void
}

export const useNoteStore = create<NoteState>((set, get) => ({
  notes: [],
  visibleNotes: [],
  loading: true,
  error: null,
  search: '',
  sortBy: 'custom',
  unsub: null,
  setSearch: (search) =>
    set((state) => ({
      search,
      visibleNotes: filterAndSortNotes(regularNotesOnly(state.notes), search, state.sortBy),
    })),
  setSortBy: (sortBy) =>
    set((state) => ({
      sortBy,
      visibleNotes: filterAndSortNotes(regularNotesOnly(state.notes), state.search, sortBy),
    })),
  upsertNote: (note) =>
    set((state) => {
      const exists = state.notes.some((n) => n.id === note.id)
      const notes = exists
        ? state.notes.map((n) => (n.id === note.id ? note : n))
        : [note, ...state.notes]
      return {
        notes,
        visibleNotes: filterAndSortNotes(regularNotesOnly(notes), state.search, state.sortBy),
        loading: false,
      }
    }),
  removeNote: (noteId) =>
    set((state) => {
      const notes = state.notes.filter((n) => n.id !== noteId)
      return {
        notes,
        visibleNotes: filterAndSortNotes(regularNotesOnly(notes), state.search, state.sortBy),
        loading: false,
      }
    }),
  applyOptimisticOrder: (positions) => {
    const previous = get().notes
    if (positions.length === 0) return previous
    const posMap = new Map(positions.map((p) => [p.id, p]))
    set((state) => {
      const notes = state.notes.map((n) => {
        const pos = posMap.get(n.id)
        return pos ? { ...n, order: pos.order, isPinned: pos.isPinned } : n
      })
      return {
        notes,
        sortBy: 'custom',
        visibleNotes: filterAndSortNotes(regularNotesOnly(notes), state.search, 'custom'),
      }
    })
    return previous
  },
  restoreNotesSnapshot: (previousNotes) =>
    set((state) => ({
      notes: previousNotes,
      visibleNotes: filterAndSortNotes(regularNotesOnly(previousNotes), state.search, state.sortBy),
    })),
  subscribe: (userId, userEmail) => {
    get().unsub?.()
    set({ loading: true, error: null })
    const unsub = subscribeToNotes(
      userId,
      userEmail,
      (notes) =>
        set((state) => ({
          notes,
          visibleNotes: filterAndSortNotes(regularNotesOnly(notes), state.search, state.sortBy),
          loading: false,
        })),
      (err) => set({ error: err.message, loading: false }),
    )
    set({ unsub })
  },
  unsubscribe: () => {
    get().unsub?.()
    set({ unsub: null, notes: [], visibleNotes: [], loading: true })
  },
}))

/** Derived, filtered + sorted view for the dashboard. */
export function selectVisibleNotes(state: NoteState): Note[] {
  return state.visibleNotes
}
