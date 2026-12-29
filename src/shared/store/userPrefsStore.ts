import { create } from 'zustand'
import { apiRequest, getApiBaseUrl, getAuthToken, invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import { broadcastToOtherTabs, CLIENT_TAB_ID, onOtherTabMessage } from '@/shared/lib/localCache'
import type { AppUser } from '@/shared/types/user'
import {
  mergePatchIntoPending,
  mergePreferencesWithDirty,
  type PrefSection,
  type UserAccountPreferences,
} from './userPrefsHelpers'

export type { PrefSection, UserAccountPreferences }

const DEBOUNCE_MS = 500
const TAB_SYNC_CHANNEL = 'user-prefs-sync'

type PrefsApplyHandler = (prefs: UserAccountPreferences, uid: string) => void
const applyHandlers = new Set<PrefsApplyHandler>()

export function registerUserPrefsApplyHandler(handler: PrefsApplyHandler): () => void {
  applyHandlers.add(handler)
  return () => {
    applyHandlers.delete(handler)
  }
}

function notifyApplyHandlers(prefs: UserAccountPreferences, uid: string): void {
  for (const handler of applyHandlers) {
    try {
      handler(prefs, uid)
    } catch {
      // Ignore subscriber errors
    }
  }
}

function safeReadJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function collectInitialLocalMigration(uid: string, allowUnscopedUi: boolean): UserAccountPreferences {
  if (typeof window === 'undefined') return {}
  const migrated: UserAccountPreferences = {}

  if (allowUnscopedUi) {
    const theme = window.localStorage.getItem('theme')
    const sidebarRaw = window.localStorage.getItem('ui_sidebar_collapsed')
    if (theme === 'light' || theme === 'dark' || sidebarRaw === 'true' || sidebarRaw === 'false') {
      migrated.ui = {
        ...(theme === 'light' || theme === 'dark' ? { theme } : {}),
        ...(sidebarRaw === 'true' || sidebarRaw === 'false' ? { sidebarCollapsed: sidebarRaw === 'true' } : {}),
      }
    }
    const viewMode = window.localStorage.getItem('notes_view_mode')
    const columnsRaw = window.localStorage.getItem('notes_columns')
    const sidebarCollapsed = window.localStorage.getItem('notes_sidebar_collapsed')
    const sidebarDefaultCollapsed = window.localStorage.getItem('notes_sidebar_default_collapsed')
    const notesObj: NonNullable<UserAccountPreferences['notes']> = {}
    if (viewMode === 'normal' || viewMode === 'title') notesObj.viewMode = viewMode
    const cols = Number(columnsRaw)
    if (cols === 1 || cols === 2 || cols === 3 || cols === 4) notesObj.columns = cols
    if (sidebarCollapsed === 'true' || sidebarCollapsed === 'false') {
      notesObj.sidebarCollapsed = sidebarCollapsed === 'true'
    }
    if (sidebarDefaultCollapsed === 'true' || sidebarDefaultCollapsed === 'false') {
      notesObj.sidebarDefaultCollapsed = sidebarDefaultCollapsed === 'true'
    }
    if (Object.keys(notesObj).length > 0) migrated.notes = notesObj

    const storageLayout = window.localStorage.getItem('tool_storage_view_layout')
    if (storageLayout === 'grid' || storageLayout === 'compact' || storageLayout === 'list') {
      migrated.storage = { ...(migrated.storage ?? {}), viewLayout: storageLayout }
    }

    const podLayout = window.localStorage.getItem('tool-note:pod-api-layout')
    const podWidth = Number(window.localStorage.getItem('tool-note:pod-api-sidebar-w'))
    const podObj: NonNullable<UserAccountPreferences['podApi']> = {}
    if (podLayout === 'side' || podLayout === 'stack') podObj.splitLayout = podLayout
    if (Number.isFinite(podWidth) && podWidth >= 320 && podWidth <= 620) podObj.sidebarWidth = podWidth
    if (Object.keys(podObj).length > 0) migrated.podApi = podObj

    const pkg = window.localStorage.getItem('tool_logs_app_pkg_v1')
    if (pkg && pkg.trim()) migrated.logs = { ...(migrated.logs ?? {}), appPackagePrefix: pkg.trim() }

    const deletedSlugs = safeReadJson<string[]>('tool_skills_deleted_custom_slugs_v1')
    if (Array.isArray(deletedSlugs) && deletedSlugs.length > 0) {
      migrated.skills = { deletedCustomSlugs: deletedSlugs }
    }
  }

  const nav = safeReadJson<Record<string, unknown>>(`tool_workspace_nav_v1:${uid}`)
  if (nav && typeof nav === 'object') migrated.workspaceNav = nav

  const lastFolder = window.localStorage.getItem(`notes_last_folder:${uid}`)
  if (lastFolder) migrated.notes = { ...(migrated.notes ?? {}), lastFolderId: lastFolder }

  const ignorePatterns = safeReadJson<string[]>(`win-sync-ignore:${uid}`)
  if (Array.isArray(ignorePatterns) && ignorePatterns.length > 0) {
    migrated.storage = { ...(migrated.storage ?? {}), winSyncIgnorePatterns: ignorePatterns }
  }

  const k8sHist = safeReadJson<Record<string, unknown>>(`tool_logs_k8s_history_v1:${uid}`)
  if (k8sHist && typeof k8sHist === 'object') {
    migrated.logs = { ...(migrated.logs ?? {}), k8sHistory: k8sHist }
  }

  return migrated
}

interface UserPrefsState {
  activeUid: string | null
  hydratedUid: string | null
  updatedAt: number
  prefs: UserAccountPreferences
  reset: () => void
  hydrateFromServer: (
    user: AppUser,
    opts?: { fromRealtime?: boolean; allowUnscopedMigration?: boolean },
  ) => void
  applyRemotePreferences: (prefs: UserAccountPreferences, updatedAt: number) => void
  patchPrefs: <K extends PrefSection>(
    section: K,
    partial: Partial<NonNullable<UserAccountPreferences[K]>>,
    opts?: { debounceMs?: number; skipNetwork?: boolean },
  ) => void
  flushPending: (opts?: { keepalive?: boolean }) => void
}

let pendingPatch: Record<string, Record<string, unknown>> = {}
const dirtyPaths = new Set<string>()
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let listenersAttached = false
let inFlightFlush = false
let migratedUidSet = new Set<string>()

function clearDebounce(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
}

export const useUserPrefsStore = create<UserPrefsState>((set, get) => {
  const sendFlush = (keepalive = false) => {
    clearDebounce()
    const uid = get().activeUid
    const token = getAuthToken()
    const entries = Object.keys(pendingPatch)
    if (!uid || !token || entries.length === 0) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return

    const snapshotPatch = pendingPatch
    const sentKeys: string[] = []
    for (const [sec, obj] of Object.entries(snapshotPatch)) {
      for (const k of Object.keys(obj)) {
        sentKeys.push(`${sec}.${k}`)
      }
    }
    pendingPatch = {}
    const payload = JSON.stringify({ patch: snapshotPatch, clientId: CLIENT_TAB_ID })

    if (keepalive && typeof fetch === 'function') {
      try {
        const base = getApiBaseUrl()
        void fetch(`${base}/api/preferences`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: payload,
          keepalive: true,
        }).catch(() => undefined)
      } catch {
        // Ignore keepalive failure
      }
      return
    }

    if (inFlightFlush) {
      // Re-merge back so next tick flushes atomically
      for (const [sec, obj] of Object.entries(snapshotPatch)) {
        pendingPatch = mergePatchIntoPending(pendingPatch, sec as PrefSection, obj)
      }
      debounceTimer = setTimeout(() => sendFlush(false), 200)
      return
    }

    inFlightFlush = true
    invalidateApiCachePrefix('/api/bootstrap')
    void apiRequest<{ preferences: UserAccountPreferences; updatedAt: number }>('/api/preferences', {
      method: 'PATCH',
      body: payload,
    })
      .then((res) => {
        for (const k of sentKeys) {
          const [sec, field] = k.split('.')
          if (!pendingPatch[sec] || !(field in pendingPatch[sec])) {
            dirtyPaths.delete(k)
          }
        }
        if (get().activeUid === uid && res && typeof res.updatedAt === 'number') {
          set({ updatedAt: Math.max(get().updatedAt, res.updatedAt) })
        }
      })
      .catch(() => {
        // Keep in-memory & L1 cache; retry on next user edit
      })
      .finally(() => {
        inFlightFlush = false
        if (Object.keys(pendingPatch).length > 0 && debounceTimer === null) {
          debounceTimer = setTimeout(() => sendFlush(false), 250)
        }
      })
  }

  const ensureGlobalListeners = () => {
    if (listenersAttached || typeof window === 'undefined') return
    listenersAttached = true
    window.addEventListener('pagehide', () => sendFlush(true))
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          sendFlush(true)
        }
      })
    }
    onOtherTabMessage<{ uid: string; prefs: UserAccountPreferences; updatedAt: number }>(
      TAB_SYNC_CHANNEL,
      (msg) => {
        const state = get()
        if (!msg || msg.uid !== state.activeUid) return
        const merged = mergePreferencesWithDirty(state.prefs, msg.prefs, dirtyPaths)
        set({ prefs: merged, updatedAt: Math.max(state.updatedAt, msg.updatedAt || 0) })
        notifyApplyHandlers(merged, msg.uid)
      },
    )
  }

  return {
    activeUid: null,
    hydratedUid: null,
    updatedAt: 0,
    prefs: {},

    reset: () => {
      clearDebounce()
      pendingPatch = {}
      dirtyPaths.clear()
      set({ activeUid: null, hydratedUid: null, updatedAt: 0, prefs: {} })
    },

    hydrateFromServer: (user, opts) => {
      ensureGlobalListeners()
      const uid = user.uid
      const state = get()
      const switchingUser = state.activeUid !== uid
      if (switchingUser) {
        clearDebounce()
        pendingPatch = {}
        dirtyPaths.clear()
      }

      const serverPrefs = (user.preferences ?? {}) as UserAccountPreferences
      const serverUpdatedAt = user.preferencesUpdatedAt ?? 0

      if (serverUpdatedAt > 0 || Object.keys(serverPrefs).length > 0) {
        const nextPrefs = switchingUser
          ? serverPrefs
          : mergePreferencesWithDirty(state.prefs, serverPrefs, dirtyPaths)
        set({
          activeUid: uid,
          hydratedUid: uid,
          updatedAt: Math.max(switchingUser ? 0 : state.updatedAt, serverUpdatedAt),
          prefs: nextPrefs,
        })
        notifyApplyHandlers(nextPrefs, uid)
        return
      }

      // First-time cloud empty state: safe one-time migration from local storage
      set({ activeUid: uid, hydratedUid: uid, updatedAt: 0, prefs: switchingUser ? {} : state.prefs })
      if (!opts?.fromRealtime && !migratedUidSet.has(uid)) {
        migratedUidSet.add(uid)
        const migrated = collectInitialLocalMigration(uid, Boolean(opts?.allowUnscopedMigration))
        if (Object.keys(migrated).length > 0) {
          set({ prefs: migrated })
          notifyApplyHandlers(migrated, uid)
          for (const [sec, obj] of Object.entries(migrated)) {
            if (obj && typeof obj === 'object') {
              pendingPatch = mergePatchIntoPending(
                pendingPatch,
                sec as PrefSection,
                obj as Record<string, unknown>,
              )
            }
          }
          clearDebounce()
          debounceTimer = setTimeout(() => sendFlush(false), 600)
        }
      }
    },

    applyRemotePreferences: (remotePrefs, updatedAt) => {
      const state = get()
      const uid = state.activeUid
      if (!uid) return
      if (updatedAt > 0 && updatedAt < state.updatedAt) return
      const merged = mergePreferencesWithDirty(state.prefs, remotePrefs, dirtyPaths)
      set({ prefs: merged, updatedAt: Math.max(state.updatedAt, updatedAt) })
      notifyApplyHandlers(merged, uid)
    },

    patchPrefs: (section, partial, opts) => {
      ensureGlobalListeners()
      const state = get()
      const uid = state.activeUid
      const cleanPartial: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(partial as Record<string, unknown>)) {
        if (v !== undefined) {
          cleanPartial[k] = v
        }
      }
      if (Object.keys(cleanPartial).length === 0) return

      const currentSection = (state.prefs[section] ?? {}) as Record<string, unknown>
      const nextSection: Record<string, unknown> = { ...currentSection }
      for (const [k, v] of Object.entries(cleanPartial)) {
        if (v === null) delete nextSection[k]
        else nextSection[k] = v
      }
      const nextPrefs: UserAccountPreferences = {
        ...state.prefs,
        [section]: nextSection,
      }
      set({ prefs: nextPrefs })

      if (!uid || opts?.skipNetwork) return
      for (const k of Object.keys(cleanPartial)) {
        dirtyPaths.add(`${section}.${k}`)
      }
      pendingPatch = mergePatchIntoPending(pendingPatch, section, cleanPartial)
      broadcastToOtherTabs(TAB_SYNC_CHANNEL, {
        uid,
        prefs: nextPrefs,
        updatedAt: Date.now(),
      })
      clearDebounce()
      debounceTimer = setTimeout(() => sendFlush(false), opts?.debounceMs ?? DEBOUNCE_MS)
    },

    flushPending: (opts) => sendFlush(Boolean(opts?.keepalive)),
  }
})
