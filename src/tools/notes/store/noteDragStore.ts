import { create } from 'zustand'
import type { Note } from '@/tools/notes/types/note'

export interface HoveredFolderTarget {
  id: string
  name: string
  valid: boolean
}

interface NoteDragState {
  draggingNote: Note | null
  hoveredFolder: HoveredFolderTarget | null
  recentlyDroppedNoteId: string | null
  recentlyDroppedFolderId: string | null
  startNoteDrag: (note: Note) => void
  setHoveredFolder: (folder: HoveredFolderTarget | null) => void
  endNoteDrag: () => void
  flashDroppedNote: (noteId: string) => void
  flashDroppedFolder: (folderId: string) => void
}

let droppedNoteTimer: ReturnType<typeof setTimeout> | null = null
let droppedFolderTimer: ReturnType<typeof setTimeout> | null = null

export const useNoteDragStore = create<NoteDragState>((set) => ({
  draggingNote: null,
  hoveredFolder: null,
  recentlyDroppedNoteId: null,
  recentlyDroppedFolderId: null,
  startNoteDrag: (note) => set({ draggingNote: note, hoveredFolder: null }),
  setHoveredFolder: (folder) =>
    set((state) => {
      if (
        state.hoveredFolder?.id === folder?.id &&
        state.hoveredFolder?.valid === folder?.valid &&
        state.hoveredFolder?.name === folder?.name
      ) {
        return state
      }
      return { hoveredFolder: folder }
    }),
  endNoteDrag: () => set({ draggingNote: null, hoveredFolder: null }),
  flashDroppedNote: (noteId) => {
    if (droppedNoteTimer) clearTimeout(droppedNoteTimer)
    set({ recentlyDroppedNoteId: noteId })
    droppedNoteTimer = setTimeout(() => {
      droppedNoteTimer = null
      set((state) => (state.recentlyDroppedNoteId === noteId ? { recentlyDroppedNoteId: null } : state))
    }, 560)
  },
  flashDroppedFolder: (folderId) => {
    if (droppedFolderTimer) clearTimeout(droppedFolderTimer)
    set({ recentlyDroppedFolderId: folderId })
    droppedFolderTimer = setTimeout(() => {
      droppedFolderTimer = null
      set((state) => (state.recentlyDroppedFolderId === folderId ? { recentlyDroppedFolderId: null } : state))
    }, 620)
  },
}))
