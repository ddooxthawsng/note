export type ToolId =
  | 'notes'
  | 'chat'
  | 'storage'
  | 'ai'
  | 'markdown'
  | 'skills'
  | 'build'
  | 'podApi'
  | 'logs'
  | 'jira'
  | 'trending'
  | 'android'

export function isPathActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/'
  return pathname === href || pathname.startsWith(`${href}/`)
}

export const ALL_TOOL_IDS: readonly ToolId[] = [
  'notes',
  'chat',
  'storage',
  'ai',
  'markdown',
  'skills',
  'build',
  'podApi',
  'logs',
  'jira',
  'trending',
  'android',
]

export const DEFAULT_PINNED_TOOL_IDS: readonly ToolId[] = ['notes', 'chat', 'ai']

export const MAX_BAR_PINNED = 6
export const MAX_GROUPS = 12
export const MAX_GROUP_NAME_LENGTH = 40

export interface ToolGroupConfig {
  id: string
  name: string
  toolIds: ToolId[]
  hidden?: boolean
  collapsed?: boolean
}

export interface WorkspaceNavConfig {
  version: 1
  groups: ToolGroupConfig[]
  hiddenToolIds: ToolId[]
  pinnedToolIds: ToolId[]
  compactCards: boolean
  showDashboardLink: boolean
}

export interface ResolvedWorkspaceGroup {
  group: ToolGroupConfig
  tools: ToolId[]
}

export interface ResolvedVisibleWorkspace {
  groups: ResolvedWorkspaceGroup[]
  pinnedTools: ToolId[]
  hiddenCount: number
  allVisibleTools: ToolId[]
}

const TOOL_ID_SET: ReadonlySet<string> = new Set(ALL_TOOL_IDS)

export const DEFAULT_GROUPS: readonly ToolGroupConfig[] = [
  { id: 'workspace', name: 'Làm việc', toolIds: ['notes', 'chat', 'storage'] },
  { id: 'ai-docs', name: 'AI & Tài liệu', toolIds: ['ai', 'markdown'] },
  { id: 'dev-ops', name: 'Dev & Vận hành', toolIds: ['skills', 'build', 'podApi', 'logs', 'jira'] },
  { id: 'utilities', name: 'Khám phá & Ứng dụng', toolIds: ['trending', 'android'] },
]

const DEFAULT_GROUP_BY_TOOL_ID: ReadonlyMap<ToolId, string> = new Map(
  DEFAULT_GROUPS.flatMap((g) => g.toolIds.map((toolId) => [toolId, g.id] as const)),
)

function isToolId(value: unknown): value is ToolId {
  return typeof value === 'string' && TOOL_ID_SET.has(value)
}

function normalizeGroupName(raw: unknown, fallback = 'Nhóm'): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim().replace(/\s+/g, ' ')
  if (!trimmed) return fallback
  return trimmed.slice(0, MAX_GROUP_NAME_LENGTH)
}

function cloneConfig(config: WorkspaceNavConfig): WorkspaceNavConfig {
  return {
    version: 1,
    groups: config.groups.map((g) => ({
      id: g.id,
      name: g.name,
      toolIds: [...g.toolIds],
      ...(g.hidden ? { hidden: true } : {}),
      ...(g.collapsed ? { collapsed: true } : {}),
    })),
    hiddenToolIds: [...config.hiddenToolIds],
    pinnedToolIds: [...config.pinnedToolIds],
    compactCards: config.compactCards,
    showDashboardLink: config.showDashboardLink !== false,
  }
}

export function createDefaultWorkspaceNavConfig(): WorkspaceNavConfig {
  return {
    version: 1,
    groups: DEFAULT_GROUPS.map((g) => ({
      id: g.id,
      name: g.name,
      toolIds: [...g.toolIds],
    })),
    hiddenToolIds: [],
    pinnedToolIds: [...DEFAULT_PINNED_TOOL_IDS],
    compactCards: true,
    showDashboardLink: true,
  }
}

export function sanitizeWorkspaceNavConfig(raw: unknown): WorkspaceNavConfig {
  if (!raw || typeof raw !== 'object') {
    return createDefaultWorkspaceNavConfig()
  }

  const record = raw as Record<string, unknown>
  const rawGroups = Array.isArray(record.groups) ? record.groups : []

  const groups: ToolGroupConfig[] = []
  const usedGroupIds = new Set<string>()
  const assignedTools = new Set<ToolId>()

  for (const item of rawGroups) {
    if (groups.length >= MAX_GROUPS) break
    if (!item || typeof item !== 'object') continue

    const g = item as Record<string, unknown>
    const baseId =
      typeof g.id === 'string' && g.id.trim()
        ? g.id.trim().slice(0, 64)
        : `group-${groups.length + 1}`

    let uniqueId = baseId
    let suffix = 2
    while (usedGroupIds.has(uniqueId)) {
      uniqueId = `${baseId}-${suffix}`
      suffix += 1
    }
    usedGroupIds.add(uniqueId)

    const name = normalizeGroupName(g.name, 'Nhóm')
    const rawToolIds = Array.isArray(g.toolIds) ? g.toolIds : []
    const toolIds: ToolId[] = []
    for (const candidate of rawToolIds) {
      if (!isToolId(candidate) || assignedTools.has(candidate)) continue
      assignedTools.add(candidate)
      toolIds.push(candidate)
    }

    const sanitizedGroup: ToolGroupConfig = { id: uniqueId, name, toolIds }
    if (g.hidden === true) sanitizedGroup.hidden = true
    if (g.collapsed === true) sanitizedGroup.collapsed = true
    groups.push(sanitizedGroup)
  }

  if (groups.length === 0) {
    return createDefaultWorkspaceNavConfig()
  }

  const groupMap = new Map<string, ToolGroupConfig>(groups.map((g) => [g.id, g]))
  for (const toolId of ALL_TOOL_IDS) {
    if (assignedTools.has(toolId)) continue
    const defaultGroupId = DEFAULT_GROUP_BY_TOOL_ID.get(toolId)
    const target = (defaultGroupId && groupMap.get(defaultGroupId)) || groups[0]
    target.toolIds.push(toolId)
    assignedTools.add(toolId)
  }

  const hiddenToolIds: ToolId[] = []
  const hiddenSeen = new Set<ToolId>()
  if (Array.isArray(record.hiddenToolIds)) {
    for (const candidate of record.hiddenToolIds) {
      if (!isToolId(candidate) || hiddenSeen.has(candidate)) continue
      hiddenSeen.add(candidate)
      hiddenToolIds.push(candidate)
    }
  }

  const pinnedToolIds: ToolId[] = []
  const pinnedSeen = new Set<ToolId>()
  if (Array.isArray(record.pinnedToolIds)) {
    for (const candidate of record.pinnedToolIds) {
      if (!isToolId(candidate) || pinnedSeen.has(candidate)) continue
      pinnedSeen.add(candidate)
      pinnedToolIds.push(candidate)
    }
  } else {
    for (const candidate of DEFAULT_PINNED_TOOL_IDS) {
      pinnedToolIds.push(candidate)
    }
  }

  return {
    version: 1,
    groups,
    hiddenToolIds,
    pinnedToolIds,
    compactCards: typeof record.compactCards === 'boolean' ? record.compactCards : true,
    showDashboardLink: record.showDashboardLink !== false,
  }
}

export function resolveVisibleWorkspace(
  config: WorkspaceNavConfig,
  permittedToolIds: ReadonlySet<ToolId>,
): ResolvedVisibleWorkspace {
  const hiddenSet = new Set<ToolId>(config.hiddenToolIds)
  const groups: ResolvedWorkspaceGroup[] = []
  const allVisibleTools: ToolId[] = []
  const visibleSet = new Set<ToolId>()

  for (const group of config.groups) {
    if (group.hidden) continue
    const tools: ToolId[] = []
    for (const toolId of group.toolIds) {
      if (!permittedToolIds.has(toolId) || hiddenSet.has(toolId)) continue
      tools.push(toolId)
      allVisibleTools.push(toolId)
      visibleSet.add(toolId)
    }
    if (tools.length > 0) {
      groups.push({ group, tools })
    }
  }

  const pinnedTools: ToolId[] = []
  const pinnedSeen = new Set<ToolId>()
  for (const toolId of config.pinnedToolIds) {
    if (!visibleSet.has(toolId) || pinnedSeen.has(toolId)) continue
    pinnedSeen.add(toolId)
    pinnedTools.push(toolId)
  }

  let hiddenCount = 0
  for (const toolId of permittedToolIds) {
    if (!visibleSet.has(toolId)) {
      hiddenCount += 1
    }
  }

  return {
    groups,
    pinnedTools,
    hiddenCount,
    allVisibleTools,
  }
}

export function toggleToolHidden(config: WorkspaceNavConfig, toolId: ToolId): WorkspaceNavConfig {
  const next = cloneConfig(config)
  const idx = next.hiddenToolIds.indexOf(toolId)
  if (idx >= 0) {
    next.hiddenToolIds.splice(idx, 1)
  } else {
    next.hiddenToolIds.push(toolId)
  }
  return next
}

export function toggleToolPinned(config: WorkspaceNavConfig, toolId: ToolId): WorkspaceNavConfig {
  const next = cloneConfig(config)
  const idx = next.pinnedToolIds.indexOf(toolId)
  if (idx >= 0) {
    next.pinnedToolIds.splice(idx, 1)
  } else {
    next.pinnedToolIds.push(toolId)
  }
  return next
}

export function toggleGroupHidden(config: WorkspaceNavConfig, groupId: string): WorkspaceNavConfig {
  const next = cloneConfig(config)
  const group = next.groups.find((g) => g.id === groupId)
  if (!group) return next
  if (group.hidden) {
    delete group.hidden
  } else {
    group.hidden = true
  }
  return next
}

export function toggleGroupCollapsed(
  config: WorkspaceNavConfig,
  groupId: string,
): WorkspaceNavConfig {
  const next = cloneConfig(config)
  const group = next.groups.find((g) => g.id === groupId)
  if (!group) return next
  if (group.collapsed) {
    delete group.collapsed
  } else {
    group.collapsed = true
  }
  return next
}

export function setAllGroupsCollapsed(
  config: WorkspaceNavConfig,
  collapsed: boolean,
): WorkspaceNavConfig {
  const next = cloneConfig(config)
  for (const group of next.groups) {
    if (collapsed) {
      group.collapsed = true
    } else {
      delete group.collapsed
    }
  }
  return next
}

export function createGroup(config: WorkspaceNavConfig, rawName: string): WorkspaceNavConfig {
  const trimmed = rawName.trim().replace(/\s+/g, ' ')
  if (!trimmed || config.groups.length >= MAX_GROUPS) return config

  const next = cloneConfig(config)
  const existingIds = new Set(next.groups.map((g) => g.id))
  const baseId = `custom-${Date.now().toString(36)}`
  let uniqueId = baseId
  let n = 1
  while (existingIds.has(uniqueId)) {
    uniqueId = `${baseId}-${n}`
    n += 1
  }

  next.groups.push({
    id: uniqueId,
    name: trimmed.slice(0, MAX_GROUP_NAME_LENGTH),
    toolIds: [],
  })
  return next
}

export function renameGroup(
  config: WorkspaceNavConfig,
  groupId: string,
  rawName: string,
): WorkspaceNavConfig {
  const trimmed = rawName.trim().replace(/\s+/g, ' ')
  if (!trimmed) return config

  const next = cloneConfig(config)
  const group = next.groups.find((g) => g.id === groupId)
  if (!group) return config
  group.name = trimmed.slice(0, MAX_GROUP_NAME_LENGTH)
  return next
}

export function deleteGroup(config: WorkspaceNavConfig, groupId: string): WorkspaceNavConfig {
  if (config.groups.length <= 1) return config
  const targetIdx = config.groups.findIndex((g) => g.id === groupId)
  if (targetIdx < 0) return config

  const next = cloneConfig(config)
  const [removed] = next.groups.splice(targetIdx, 1)
  if (removed.toolIds.length > 0 && next.groups.length > 0) {
    const existing = new Set(next.groups[0].toolIds)
    for (const toolId of removed.toolIds) {
      if (!existing.has(toolId)) {
        next.groups[0].toolIds.push(toolId)
        existing.add(toolId)
      }
    }
  }
  return next
}

export function moveToolToGroup(
  config: WorkspaceNavConfig,
  toolId: ToolId,
  targetGroupId: string,
): WorkspaceNavConfig {
  const targetExists = config.groups.some((g) => g.id === targetGroupId)
  if (!targetExists) return config

  const next = cloneConfig(config)
  const currentGroup = next.groups.find((g) => g.toolIds.includes(toolId))
  if (currentGroup && currentGroup.id === targetGroupId) return config

  for (const group of next.groups) {
    const idx = group.toolIds.indexOf(toolId)
    if (idx >= 0) {
      group.toolIds.splice(idx, 1)
    }
  }

  const target = next.groups.find((g) => g.id === targetGroupId)
  if (target && !target.toolIds.includes(toolId)) {
    target.toolIds.push(toolId)
  }
  return next
}

export function moveGroup(
  config: WorkspaceNavConfig,
  groupId: string,
  direction: 'up' | 'down',
): WorkspaceNavConfig {
  const idx = config.groups.findIndex((g) => g.id === groupId)
  if (idx < 0) return config
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1
  if (swapIdx < 0 || swapIdx >= config.groups.length) return config

  const next = cloneConfig(config)
  const temp = next.groups[idx]
  next.groups[idx] = next.groups[swapIdx]
  next.groups[swapIdx] = temp
  return next
}

export function moveToolInGroup(
  config: WorkspaceNavConfig,
  groupId: string,
  toolId: ToolId,
  direction: 'up' | 'down',
): WorkspaceNavConfig {
  const group = config.groups.find((g) => g.id === groupId)
  if (!group) return config
  const idx = group.toolIds.indexOf(toolId)
  if (idx < 0) return config
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1
  if (swapIdx < 0 || swapIdx >= group.toolIds.length) return config

  const next = cloneConfig(config)
  const nextGroup = next.groups.find((g) => g.id === groupId)
  if (!nextGroup) return config
  const temp = nextGroup.toolIds[idx]
  nextGroup.toolIds[idx] = nextGroup.toolIds[swapIdx]
  nextGroup.toolIds[swapIdx] = temp
  return next
}

export function setCompactCards(
  config: WorkspaceNavConfig,
  compact: boolean,
): WorkspaceNavConfig {
  if (config.compactCards === compact) return config
  const next = cloneConfig(config)
  next.compactCards = compact
  return next
}

export function setShowDashboardLink(
  config: WorkspaceNavConfig,
  show: boolean,
): WorkspaceNavConfig {
  if ((config.showDashboardLink !== false) === show) return config
  const next = cloneConfig(config)
  next.showDashboardLink = show
  return next
}

export function reorderGroup(
  config: WorkspaceNavConfig,
  sourceGroupId: string,
  targetGroupId: string,
  position: 'before' | 'after' = 'before',
): WorkspaceNavConfig {
  if (sourceGroupId === targetGroupId) return config
  const sourceIdx = config.groups.findIndex((g) => g.id === sourceGroupId)
  const targetIdx = config.groups.findIndex((g) => g.id === targetGroupId)
  if (sourceIdx < 0 || targetIdx < 0) return config

  const next = cloneConfig(config)
  const [moved] = next.groups.splice(sourceIdx, 1)
  const updatedTargetIdx = next.groups.findIndex((g) => g.id === targetGroupId)
  const insertAt = position === 'after' ? updatedTargetIdx + 1 : updatedTargetIdx
  next.groups.splice(insertAt, 0, moved)
  return next
}

export function reorderTool(
  config: WorkspaceNavConfig,
  toolId: ToolId,
  targetGroupId: string,
  targetToolId?: ToolId | null,
  position: 'before' | 'after' = 'after',
): WorkspaceNavConfig {
  const targetGroupExists = config.groups.some((g) => g.id === targetGroupId)
  if (!targetGroupExists) return config
  if (targetToolId && targetToolId === toolId) return config

  const next = cloneConfig(config)
  let found = false
  for (const group of next.groups) {
    const idx = group.toolIds.indexOf(toolId)
    if (idx >= 0) {
      group.toolIds.splice(idx, 1)
      found = true
    }
  }
  if (!found) return config

  const targetGroup = next.groups.find((g) => g.id === targetGroupId)
  if (!targetGroup) return config

  if (targetToolId) {
    const refIdx = targetGroup.toolIds.indexOf(targetToolId)
    if (refIdx >= 0) {
      const insertAt = position === 'after' ? refIdx + 1 : refIdx
      targetGroup.toolIds.splice(insertAt, 0, toolId)
      return next
    }
  }

  targetGroup.toolIds.push(toolId)
  return next
}

export function pinToolAt(
  config: WorkspaceNavConfig,
  toolId: ToolId,
  targetToolId?: ToolId | null,
  position: 'before' | 'after' = 'after',
): WorkspaceNavConfig {
  if (!isToolId(toolId)) return config
  if (targetToolId && targetToolId === toolId) return config

  const next = cloneConfig(config)
  const existingIdx = next.pinnedToolIds.indexOf(toolId)
  if (existingIdx >= 0) {
    next.pinnedToolIds.splice(existingIdx, 1)
  }

  if (targetToolId) {
    const refIdx = next.pinnedToolIds.indexOf(targetToolId)
    if (refIdx >= 0) {
      const insertAt = position === 'after' ? refIdx + 1 : refIdx
      next.pinnedToolIds.splice(insertAt, 0, toolId)
      return next
    }
  }

  next.pinnedToolIds.push(toolId)
  return next
}

export function reorderPinnedTool(
  config: WorkspaceNavConfig,
  sourceToolId: ToolId,
  targetToolId: ToolId,
  position: 'before' | 'after' = 'before',
): WorkspaceNavConfig {
  if (sourceToolId === targetToolId) return config
  if (!config.pinnedToolIds.includes(sourceToolId)) return config
  if (!config.pinnedToolIds.includes(targetToolId)) return config
  return pinToolAt(config, sourceToolId, targetToolId, position)
}

export function movePinnedTool(
  config: WorkspaceNavConfig,
  toolId: ToolId,
  direction: 'left' | 'right',
): WorkspaceNavConfig {
  const idx = config.pinnedToolIds.indexOf(toolId)
  if (idx < 0) return config
  const swapIdx = direction === 'left' ? idx - 1 : idx + 1
  if (swapIdx < 0 || swapIdx >= config.pinnedToolIds.length) return config

  const next = cloneConfig(config)
  const temp = next.pinnedToolIds[idx]
  next.pinnedToolIds[idx] = next.pinnedToolIds[swapIdx]
  next.pinnedToolIds[swapIdx] = temp
  return next
}
