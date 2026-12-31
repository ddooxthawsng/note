import { create } from 'zustand'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'

export type Theme = 'light' | 'dark'

const SIDEBAR_COLLAPSED_KEY = 'ui_sidebar_collapsed'

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'light'
  const stored = localStorage.getItem('theme')
  if (stored === 'light' || stored === 'dark') return stored
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getInitialSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false
  return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true'
}

function applyTheme(theme: Theme) {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('dark', theme === 'dark')
  try {
    localStorage.setItem('theme', theme)
  } catch {
    // ignore storage errors
  }
}

function clearLegacySeasonAttributes() {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  delete root.dataset.season
  delete root.dataset.seasonIntensity
  delete root.dataset.seasonTinted
  delete root.dataset.seasonDecor
}

export interface ContextMenuItemData {
  userId?: string
  name?: string
  sharedWith?: string[]
  sharedPermissions?: Record<string, 'view' | 'edit'>
  isPinned?: boolean
  isFavorite?: boolean
}

export interface ContextMenuConfig {
  x: number
  y: number
  type: 'note' | 'folder' | 'trash-note'
  targetId: string
  data?: ContextMenuItemData
}

interface UiState {
  theme: Theme
  sidebarCollapsed: boolean
  commandPaletteOpen: boolean
  editingNoteId: string | null
  contextMenu: ContextMenuConfig | null
  toggleTheme: () => void
  setTheme: (theme: Theme) => void
  toggleSidebarCollapsed: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  openCommandPalette: () => void
  closeCommandPalette: () => void
  setCommandPaletteOpen: (open: boolean) => void
  applyRemoteUiPrefs: (prefs: {
    theme?: Theme
    sidebarCollapsed?: boolean
    [key: string]: unknown
  }) => void
  setEditingNoteId: (id: string | null) => void
  setContextMenu: (menu: ContextMenuConfig | null) => void
}

export const useUiStore = create<UiState>((set, get) => {
  const theme = getInitialTheme()
  const sidebarCollapsed = getInitialSidebarCollapsed()
  clearLegacySeasonAttributes()
  applyTheme(theme)

  return {
    theme,
    sidebarCollapsed,
    commandPaletteOpen: false,
    editingNoteId: null,
    contextMenu: null,
    toggleTheme: () => {
      const next: Theme = get().theme === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      set({ theme: next })
      useUserPrefsStore.getState().patchPrefs('ui', { theme: next })
    },
    setTheme: (next) => {
      if (next === get().theme) return
      applyTheme(next)
      set({ theme: next })
      useUserPrefsStore.getState().patchPrefs('ui', { theme: next })
    },
    toggleSidebarCollapsed: () => {
      const next = !get().sidebarCollapsed
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next))
      } catch {
        // ignore storage errors
      }
      set({ sidebarCollapsed: next })
      useUserPrefsStore.getState().patchPrefs('ui', { sidebarCollapsed: next })
    },
    setSidebarCollapsed: (collapsed) => {
      if (collapsed === get().sidebarCollapsed) return
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed))
      } catch {
        // ignore storage errors
      }
      set({ sidebarCollapsed: collapsed })
      useUserPrefsStore.getState().patchPrefs('ui', { sidebarCollapsed: collapsed })
    },
    openCommandPalette: () => set({ commandPaletteOpen: true }),
    closeCommandPalette: () => set({ commandPaletteOpen: false }),
    setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
    applyRemoteUiPrefs: (prefs) => {
      // Legacy `prefs.seasonal` from older D1 rows is intentionally ignored.
      if (prefs.theme === 'light' || prefs.theme === 'dark') {
        if (prefs.theme !== get().theme) {
          applyTheme(prefs.theme)
          set({ theme: prefs.theme })
        }
      }
      if (typeof prefs.sidebarCollapsed === 'boolean') {
        if (prefs.sidebarCollapsed !== get().sidebarCollapsed) {
          try {
            localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(prefs.sidebarCollapsed))
          } catch {
            // ignore storage errors
          }
          set({ sidebarCollapsed: prefs.sidebarCollapsed })
        }
      }
    },
    setEditingNoteId: (editingNoteId) => set({ editingNoteId }),
    setContextMenu: (contextMenu) => set({ contextMenu }),
  }
})
