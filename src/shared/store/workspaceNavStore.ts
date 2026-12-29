import { create } from 'zustand'
import {
  createDefaultWorkspaceNavConfig,
  createGroup,
  deleteGroup,
  moveGroup,
  movePinnedTool,
  moveToolInGroup,
  moveToolToGroup,
  pinToolAt,
  renameGroup,
  reorderGroup,
  reorderPinnedTool,
  reorderTool,
  sanitizeWorkspaceNavConfig,
  setAllGroupsCollapsed,
  setCompactCards,
  setShowDashboardLink,
  toggleGroupCollapsed,
  toggleGroupHidden,
  toggleToolHidden,
  toggleToolPinned,
  type ToolId,
  type WorkspaceNavConfig,
} from '@/app/navigation/workspaceNavModel'

function storageKeyFor(uid: string | null): string {
  return `tool_workspace_nav_v1:${uid || 'guest'}`
}

function readStoredConfig(uid: string | null): WorkspaceNavConfig {
  if (typeof window === 'undefined') {
    return createDefaultWorkspaceNavConfig()
  }
  try {
    const raw = window.localStorage.getItem(storageKeyFor(uid))
    if (!raw) return createDefaultWorkspaceNavConfig()
    return sanitizeWorkspaceNavConfig(JSON.parse(raw))
  } catch {
    return createDefaultWorkspaceNavConfig()
  }
}

function writeStoredConfig(uid: string | null, config: WorkspaceNavConfig): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKeyFor(uid), JSON.stringify(config))
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

import { useUserPrefsStore } from '@/shared/store/userPrefsStore'

interface WorkspaceNavState {
  activeUid: string | null
  config: WorkspaceNavConfig
  configModalOpen: boolean
  syncForUser: (uid: string | null) => void
  applyRemoteNavConfig: (uid: string, rawConfig: Record<string, unknown>) => void
  openConfigModal: () => void
  closeConfigModal: () => void
  toggleToolHidden: (toolId: ToolId) => void
  toggleToolPinned: (toolId: ToolId) => void
  toggleGroupHidden: (groupId: string) => void
  toggleGroupCollapsed: (groupId: string) => void
  setAllGroupsCollapsed: (collapsed: boolean) => void
  createGroup: (name: string) => void
  renameGroup: (groupId: string, name: string) => void
  deleteGroup: (groupId: string) => void
  moveToolToGroup: (toolId: ToolId, targetGroupId: string) => void
  moveGroup: (groupId: string, direction: 'up' | 'down') => void
  reorderGroup: (sourceGroupId: string, targetGroupId: string, position?: 'before' | 'after') => void
  moveToolInGroup: (groupId: string, toolId: ToolId, direction: 'up' | 'down') => void
  reorderTool: (
    toolId: ToolId,
    targetGroupId: string,
    targetToolId?: ToolId | null,
    position?: 'before' | 'after',
  ) => void
  pinToolAt: (toolId: ToolId, targetToolId?: ToolId | null, position?: 'before' | 'after') => void
  reorderPinnedTool: (sourceToolId: ToolId, targetToolId: ToolId, position?: 'before' | 'after') => void
  movePinnedTool: (toolId: ToolId, direction: 'left' | 'right') => void
  setCompactCards: (compact: boolean) => void
  setShowDashboardLink: (show: boolean) => void
  resetConfig: () => void
}

export const useWorkspaceNavStore = create<WorkspaceNavState>((set, get) => {
  const apply = (updater: (current: WorkspaceNavConfig) => WorkspaceNavConfig) => {
    const current = get().config
    const next = updater(current)
    if (next === current) return
    const uid = get().activeUid
    writeStoredConfig(uid, next)
    set({ config: next })
    if (uid) {
      useUserPrefsStore.getState().patchPrefs('workspaceNav', next as unknown as Record<string, unknown>)
    }
  }

  return {
    activeUid: null,
    config: readStoredConfig(null),
    configModalOpen: false,

    syncForUser: (uid) => {
      if (uid === get().activeUid) return
      set({
        activeUid: uid,
        config: readStoredConfig(uid),
      })
    },

    applyRemoteNavConfig: (uid, rawConfig) => {
      const sanitized = sanitizeWorkspaceNavConfig(rawConfig)
      writeStoredConfig(uid, sanitized)
      if (uid === get().activeUid) {
        set({ config: sanitized })
      }
    },

    openConfigModal: () => set({ configModalOpen: true }),
    closeConfigModal: () => set({ configModalOpen: false }),

    toggleToolHidden: (toolId) => apply((c) => toggleToolHidden(c, toolId)),
    toggleToolPinned: (toolId) => apply((c) => toggleToolPinned(c, toolId)),
    toggleGroupHidden: (groupId) => apply((c) => toggleGroupHidden(c, groupId)),
    toggleGroupCollapsed: (groupId) => apply((c) => toggleGroupCollapsed(c, groupId)),
    setAllGroupsCollapsed: (collapsed) => apply((c) => setAllGroupsCollapsed(c, collapsed)),
    createGroup: (name) => apply((c) => createGroup(c, name)),
    renameGroup: (groupId, name) => apply((c) => renameGroup(c, groupId, name)),
    deleteGroup: (groupId) => apply((c) => deleteGroup(c, groupId)),
    moveToolToGroup: (toolId, targetGroupId) => apply((c) => moveToolToGroup(c, toolId, targetGroupId)),
    moveGroup: (groupId, direction) => apply((c) => moveGroup(c, groupId, direction)),
    reorderGroup: (sourceGroupId, targetGroupId, position) =>
      apply((c) => reorderGroup(c, sourceGroupId, targetGroupId, position)),
    moveToolInGroup: (groupId, toolId, direction) =>
      apply((c) => moveToolInGroup(c, groupId, toolId, direction)),
    reorderTool: (toolId, targetGroupId, targetToolId, position) =>
      apply((c) => reorderTool(c, toolId, targetGroupId, targetToolId, position)),
    pinToolAt: (toolId, targetToolId, position) =>
      apply((c) => pinToolAt(c, toolId, targetToolId, position)),
    reorderPinnedTool: (sourceToolId, targetToolId, position) =>
      apply((c) => reorderPinnedTool(c, sourceToolId, targetToolId, position)),
    movePinnedTool: (toolId, direction) => apply((c) => movePinnedTool(c, toolId, direction)),
    setCompactCards: (compact) => apply((c) => setCompactCards(c, compact)),
    setShowDashboardLink: (show) => apply((c) => setShowDashboardLink(c, show)),

    resetConfig: () => {
      const defaults = createDefaultWorkspaceNavConfig()
      const uid = get().activeUid
      writeStoredConfig(uid, defaults)
      set({ config: defaults })
      if (uid) {
        useUserPrefsStore.getState().patchPrefs('workspaceNav', defaults as unknown as Record<string, unknown>)
      }
    },
  }
})
