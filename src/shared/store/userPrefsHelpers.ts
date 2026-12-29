export const PREF_SECTIONS = [
  'ui',
  'workspaceNav',
  'notes',
  'storage',
  'build',
  'podApi',
  'logs',
  'ai',
  'skills',
  'trending',
] as const

export type PrefSection = (typeof PREF_SECTIONS)[number]

export interface UserAccountPreferences {
  ui?: {
    theme?: 'light' | 'dark'
    seasonal?: Record<string, unknown>
  }
  workspaceNav?: Record<string, unknown>
  notes?: {
    viewMode?: 'normal' | 'title'
    columns?: 1 | 2 | 3 | 4
    sortBy?: 'custom' | 'updatedAt' | 'createdAt' | 'title'
    sidebarDefaultCollapsed?: boolean
    sidebarCollapsed?: boolean
    lastFolderId?: string
    collapsedFolderIds?: string[]
    taskFilter?: 'all' | 'active' | 'completed'
  }
  storage?: {
    viewLayout?: 'grid' | 'compact' | 'list'
    sortField?: string
    sortDir?: 'asc' | 'desc'
    storageScope?: 'all' | 'manual' | 'sync'
    winSyncIgnorePatterns?: string[]
  }
  build?: {
    layoutMode?: 'vertical' | 'horizontal'
    cardDensity?: 'compact' | 'full'
    cardColumns?: 1 | 2 | 3 | 4 | 5
    versionStrategy?: 'bump-then-build' | 'build-then-bump'
    activeNoteId?: string
  }
  podApi?: {
    splitLayout?: 'side' | 'stack'
    sidebarWidth?: number
    scopeFilter?: 'personal' | 'shared'
    envFilter?: 'ALL' | 'sit' | 'uat'
    curlInputMode?: 'raw' | 'form'
    varsExpanded?: boolean
    wideResponse?: boolean
    activeTemplateId?: string
  }
  logs?: {
    appPackagePrefix?: string
    hideNoise?: boolean
    foldFramework?: boolean
    useRegex?: boolean
    selectedModelKey?: string
    k8sHistory?: Record<string, unknown>
  }
  ai?: {
    provider?: string
    model?: string
    searchWorkspace?: boolean
  }
  skills?: {
    deletedCustomSlugs?: string[]
    exportOptions?: Record<string, unknown>
    includeCore?: boolean
    includeCustom?: boolean
    selectedStacks?: string[] | null
    styleMode?: 'none' | 'caveman' | 'all' | 'ponytail'
    autoZeroConflict?: boolean
    includedSlugs?: string[]
    excludedSlugs?: string[]
    preferredSlugs?: string[]
    allowConflictForkIds?: string[]
  }
  trending?: {
    since?: string
    mode?: string
    sort?: string
    language?: string
    minStars?: number
    limit?: number
    hideInSkills?: boolean
    onlyWithLicense?: boolean
  }
}

export function mergePreferencesWithDirty(
  current: UserAccountPreferences,
  serverPrefs: UserAccountPreferences,
  dirtyPaths: ReadonlySet<string>,
): UserAccountPreferences {
  const next: Record<string, Record<string, unknown>> = {}
  for (const section of PREF_SECTIONS) {
    const srv = serverPrefs[section]
    const cur = current[section]
    if (!srv && !cur) continue
    const base: Record<string, unknown> =
      srv && typeof srv === 'object' ? { ...(srv as Record<string, unknown>) } : {}
    if (cur && typeof cur === 'object') {
      const curObj = cur as Record<string, unknown>
      for (const [k, v] of Object.entries(curObj)) {
        if (dirtyPaths.has(`${section}.${k}`)) {
          base[k] = v
        }
      }
    }
    next[section] = base
  }
  return next as UserAccountPreferences
}

export function mergePatchIntoPending(
  pending: Record<string, Record<string, unknown>>,
  section: PrefSection,
  partial: Record<string, unknown>,
): Record<string, Record<string, unknown>> {
  return {
    ...pending,
    [section]: {
      ...(pending[section] ?? {}),
      ...partial,
    },
  }
}
