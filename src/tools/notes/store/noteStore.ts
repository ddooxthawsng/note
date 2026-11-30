import { create } from 'zustand'
import type { Note } from '@/tools/notes/types/note'
import { subscribeToNotes } from '@/tools/notes/services/noteService'
import { filterAndSortNotes } from '@/tools/notes/utils/noteCore'

type SortKey = 'updatedAt' | 'createdAt' | 'title' | 'custom'

interface NoteState {
  notes: Note[]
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
  loading: true,
  error: null,
  search: '',
  sortBy: 'custom',
  unsub: null,
  setSearch: (search) => set({ search }),
  setSortBy: (sortBy) => set({ sortBy }),
  subscribe: (userId, userEmail) => {
    get().unsub?.()
    set({ loading: true, error: null })
    const unsub = subscribeToNotes(
      userId,
      userEmail,
      (notes) => set({ notes, loading: false }),
      (err) => set({ error: err.message, loading: false }),
    )
    set({ unsub })
  },
  unsubscribe: () => {
    get().unsub?.()
    set({ unsub: null, notes: [], loading: true })
  },
}))

/** Derived, filtered + sorted view for the dashboard. */
export function selectVisibleNotes(state: NoteState): Note[] {
  return filterAndSortNotes(state.notes, state.search, state.sortBy)
}
