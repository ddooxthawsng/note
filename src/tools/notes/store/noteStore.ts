import { create } from 'zustand'
import type { Note } from '@/tools/notes/types/note'
import { subscribeToNotes } from '@/tools/notes/services/noteService'
import { filterAndSortNotes } from '@/tools/notes/utils/noteCore'

type SortKey = 'updatedAt' | 'createdAt' | 'title' | 'custom'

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
      visibleNotes: filterAndSortNotes(state.notes, search, state.sortBy),
    })),
  setSortBy: (sortBy) =>
    set((state) => ({
      sortBy,
      visibleNotes: filterAndSortNotes(state.notes, state.search, sortBy),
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
          visibleNotes: filterAndSortNotes(notes, state.search, state.sortBy),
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
