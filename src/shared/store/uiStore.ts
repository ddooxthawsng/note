import { create } from 'zustand'
import {
  DEFAULT_SEASONAL_SETTINGS,
  MAX_CUSTOM_SEASONAL_EVENTS,
  parseLocalDateString,
  resolveSeasonalContext,
  sanitizeSeasonalSettings,
  type CustomSeasonalEvent,
  type SeasonalIntensity,
  type SeasonalSettings,
  type SeasonalThemeId,
  type SeasonalThemeMode,
} from '@/shared/theme/seasonalTheme'

type Theme = 'light' | 'dark'

const SEASONAL_CONFIG_V2_KEY = 'seasonal_theme_config_v2'
const LEGACY_SEASONAL_MODE_KEY = 'seasonal_theme_mode'
const LEGACY_SEASONAL_EFFECTS_KEY = 'seasonal_theme_effects'

function getInitialTheme(): Theme {
  const stored = localStorage.getItem('theme')
  if (stored === 'light' || stored === 'dark') return stored
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function readInitialSeasonalConfig(): SeasonalSettings {
  try {
    const raw = localStorage.getItem(SEASONAL_CONFIG_V2_KEY)
    const legacy = {
      mode: localStorage.getItem(LEGACY_SEASONAL_MODE_KEY),
      effects: localStorage.getItem(LEGACY_SEASONAL_EFFECTS_KEY),
    }
    return sanitizeSeasonalSettings(raw ? JSON.parse(raw) : null, legacy)
  } catch {
    return { ...DEFAULT_SEASONAL_SETTINGS, customEvents: [] }
  }
}

function saveSeasonalConfig(config: SeasonalSettings) {
  try {
    localStorage.setItem(SEASONAL_CONFIG_V2_KEY, JSON.stringify(config))
    localStorage.setItem(LEGACY_SEASONAL_MODE_KEY, config.mode)
    localStorage.setItem(LEGACY_SEASONAL_EFFECTS_KEY, String(config.effects))
  } catch {
    // ignore storage errors
  }
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark')
  localStorage.setItem('theme', theme)
}

function computeActive(
  config: SeasonalSettings,
  previewDate: string | null,
  fallbackNow: Date = new Date(),
): { activeSeason: SeasonalThemeId; activeCustomEvent: CustomSeasonalEvent | null } {
  const effectiveDate = parseLocalDateString(previewDate) ?? fallbackNow
  if (config.mode === 'auto' || previewDate) {
    const ctx = resolveSeasonalContext(effectiveDate, config.customEvents)
    return { activeSeason: ctx.season, activeCustomEvent: ctx.matchedEvent }
  }
  return { activeSeason: config.mode, activeCustomEvent: null }
}

function applySeasonDom(season: SeasonalThemeId, config: SeasonalSettings) {
  const root = document.documentElement
  root.dataset.season = season
  root.dataset.seasonIntensity = config.intensity
  root.dataset.seasonTinted = String(config.tintedSurfaces && season !== 'default')
  root.dataset.seasonDecor = String(config.decorations && season !== 'default')
}

export interface ContextMenuConfig {
  x: number
  y: number
  type: 'note' | 'folder' | 'trash-note'
  targetId: string
  data?: any
}

interface UiState {
  theme: Theme
  seasonalConfig: SeasonalSettings
  seasonalMode: SeasonalThemeMode
  activeSeason: SeasonalThemeId
  activeCustomEvent: CustomSeasonalEvent | null
  seasonalEffects: boolean
  previewDate: string | null
  seasonalModalOpen: boolean
  editingNoteId: string | null
  contextMenu: ContextMenuConfig | null
  toggleTheme: () => void
  applyRemoteUiPrefs: (prefs: { theme?: Theme; seasonal?: Record<string, unknown> }) => void
  setSeasonalMode: (mode: SeasonalThemeMode) => void
  setSeasonalEffects: (enabled: boolean) => void
  setSeasonalIntensity: (intensity: SeasonalIntensity) => void
  updateSeasonalConfig: (partial: Partial<SeasonalSettings>) => void
  addCustomSeasonalEvent: (event: Omit<CustomSeasonalEvent, 'id'>) => void
  removeCustomSeasonalEvent: (id: string) => void
  setPreviewDate: (dateStr: string | null) => void
  openSeasonalModal: () => void
  closeSeasonalModal: () => void
  resetSeasonalConfig: () => void
  refreshSeasonalTheme: (now?: Date) => void
  setEditingNoteId: (id: string | null) => void
  setContextMenu: (menu: ContextMenuConfig | null) => void
}

import { useUserPrefsStore } from '@/shared/store/userPrefsStore'

export const useUiStore = create<UiState>((set, get) => {
  const theme = getInitialTheme()
  const seasonalConfig = readInitialSeasonalConfig()
  const { activeSeason, activeCustomEvent } = computeActive(seasonalConfig, null)
  applyTheme(theme)
  applySeasonDom(activeSeason, seasonalConfig)

  const commitConfig = (
    nextConfig: SeasonalSettings,
    previewDateOverride?: string | null,
    opts?: { skipCloudSync?: boolean },
  ) => {
    const previewDate = previewDateOverride === undefined ? get().previewDate : previewDateOverride
    saveSeasonalConfig(nextConfig)
    const computed = computeActive(nextConfig, previewDate)
    applySeasonDom(computed.activeSeason, nextConfig)
    set({
      seasonalConfig: nextConfig,
      seasonalMode: nextConfig.mode,
      seasonalEffects: nextConfig.effects,
      activeSeason: computed.activeSeason,
      activeCustomEvent: computed.activeCustomEvent,
      previewDate,
    })
    if (!opts?.skipCloudSync) {
      useUserPrefsStore.getState().patchPrefs('ui', {
        seasonal: nextConfig as unknown as Record<string, unknown>,
      })
    }
  }

  return {
    theme,
    seasonalConfig,
    seasonalMode: seasonalConfig.mode,
    activeSeason,
    activeCustomEvent,
    seasonalEffects: seasonalConfig.effects,
    previewDate: null,
    seasonalModalOpen: false,
    editingNoteId: null,
    contextMenu: null,
    toggleTheme: () => {
      const next: Theme = get().theme === 'dark' ? 'light' : 'dark'
      applyTheme(next)
      set({ theme: next })
      useUserPrefsStore.getState().patchPrefs('ui', { theme: next })
    },
    applyRemoteUiPrefs: (prefs) => {
      if (prefs.theme === 'light' || prefs.theme === 'dark') {
        if (prefs.theme !== get().theme) {
          applyTheme(prefs.theme)
          set({ theme: prefs.theme })
        }
      }
      if (prefs.seasonal && typeof prefs.seasonal === 'object') {
        const sanitized = sanitizeSeasonalSettings(prefs.seasonal)
        if (JSON.stringify(sanitized) !== JSON.stringify(get().seasonalConfig)) {
          commitConfig(sanitized, undefined, { skipCloudSync: true })
        }
      }
    },
    setSeasonalMode: (mode) => {
      // Exiting date simulator when manually choosing a mode so change is unmistakable
      commitConfig({ ...get().seasonalConfig, mode }, mode === 'auto' ? get().previewDate : null)
    },
    setSeasonalEffects: (effects) => {
      commitConfig({ ...get().seasonalConfig, effects })
    },
    setSeasonalIntensity: (intensity) => {
      commitConfig({ ...get().seasonalConfig, intensity })
    },
    updateSeasonalConfig: (partial) => {
      commitConfig(sanitizeSeasonalSettings({ ...get().seasonalConfig, ...partial }))
    },
    addCustomSeasonalEvent: (input) => {
      const current = get().seasonalConfig
      if (current.customEvents.length >= MAX_CUSTOM_SEASONAL_EVENTS) return
      const newEvent: CustomSeasonalEvent = {
        id: `ev-${Date.now().toString(36)}`,
        title: input.title.trim().slice(0, 60),
        month: input.month,
        day: input.day,
        themeId: input.themeId,
        ...(input.greeting?.trim() ? { greeting: input.greeting.trim().slice(0, 140) } : {}),
      }
      commitConfig({
        ...current,
        customEvents: [...current.customEvents, newEvent],
      })
    },
    removeCustomSeasonalEvent: (id) => {
      const current = get().seasonalConfig
      commitConfig({
        ...current,
        customEvents: current.customEvents.filter((ev) => ev.id !== id),
      })
    },
    setPreviewDate: (dateStr) => {
      const clean = dateStr && parseLocalDateString(dateStr) ? dateStr : null
      const config = get().seasonalConfig
      const computed = computeActive(config, clean)
      applySeasonDom(computed.activeSeason, config)
      set({
        previewDate: clean,
        activeSeason: computed.activeSeason,
        activeCustomEvent: computed.activeCustomEvent,
      })
    },
    openSeasonalModal: () => set({ seasonalModalOpen: true }),
    closeSeasonalModal: () => set({ seasonalModalOpen: false }),
    resetSeasonalConfig: () => {
      commitConfig({ ...DEFAULT_SEASONAL_SETTINGS, customEvents: [] }, null)
    },
    refreshSeasonalTheme: (now) => {
      const { seasonalConfig: cfg, previewDate, activeSeason: prevSeason, activeCustomEvent: prevEv } = get()
      const computed = computeActive(cfg, previewDate, now)
      if (computed.activeSeason !== prevSeason || computed.activeCustomEvent?.id !== prevEv?.id) {
        applySeasonDom(computed.activeSeason, cfg)
        set({
          activeSeason: computed.activeSeason,
          activeCustomEvent: computed.activeCustomEvent,
        })
      }
    },
    setEditingNoteId: (editingNoteId) => set({ editingNoteId }),
    setContextMenu: (contextMenu) => set({ contextMenu }),
  }
})
