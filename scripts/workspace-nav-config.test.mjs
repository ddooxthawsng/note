import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ALL_TOOL_IDS,
  createDefaultWorkspaceNavConfig,
  createGroup,
  deleteGroup,
  MAX_GROUPS,
  moveGroup,
  movePinnedTool,
  moveToolInGroup,
  moveToolToGroup,
  pinToolAt,
  renameGroup,
  reorderGroup,
  reorderPinnedTool,
  reorderTool,
  resolveVisibleWorkspace,
  sanitizeWorkspaceNavConfig,
  setAllGroupsCollapsed,
  setCompactCards,
  setShowDashboardLink,
  toggleGroupCollapsed,
  toggleGroupHidden,
  toggleToolHidden,
  toggleToolPinned,
} from '../src/app/navigation/workspaceNavModel.ts'

test('default config includes every tool across 3 groups with no duplicates', () => {
  const cfg = createDefaultWorkspaceNavConfig()
  assert.equal(cfg.version, 1)
  assert.equal(cfg.groups.length, 3)
  assert.equal(cfg.compactCards, true)

  const seen = []
  for (const group of cfg.groups) {
    seen.push(...group.toolIds)
  }
  assert.equal(seen.length, ALL_TOOL_IDS.length)
  assert.ok(seen.includes('agentWorkspace'))
  assert.deepEqual([...seen].sort(), [...ALL_TOOL_IDS].sort())
  assert.equal(new Set(seen).size, ALL_TOOL_IDS.length)
})

test('sanitizeWorkspaceNavConfig recovers from garbage, strips unknowns, deduplicates, and appends missing tools', () => {
  assert.deepEqual(sanitizeWorkspaceNavConfig(null), createDefaultWorkspaceNavConfig())
  assert.deepEqual(sanitizeWorkspaceNavConfig('invalid'), createDefaultWorkspaceNavConfig())
  assert.deepEqual(sanitizeWorkspaceNavConfig({ groups: [] }), createDefaultWorkspaceNavConfig())

  const sanitized = sanitizeWorkspaceNavConfig({
    groups: [
      { id: 'custom-1', name: '   My Group   ', toolIds: ['notes', 'bogus', 'notes', 'ai'] },
      { id: 'custom-1', name: '', toolIds: ['ai', 'chat', 'nope'] },
    ],
    hiddenToolIds: ['notes', 'unknown', 'notes'],
    pinnedToolIds: ['chat', 'bogus', 'chat'],
    compactCards: false,
  })

  assert.equal(sanitized.groups.length, 2)
  assert.equal(sanitized.groups[0].id, 'custom-1')
  assert.equal(sanitized.groups[0].name, 'My Group')
  assert.equal(sanitized.groups[1].id, 'custom-1-2')
  assert.equal(sanitized.groups[1].name, 'Nhóm')
  assert.equal(sanitized.compactCards, false)

  // Dedup across groups: 'ai' stays in first group only
  assert.ok(sanitized.groups[0].toolIds.includes('ai'))
  assert.ok(!sanitized.groups[1].toolIds.includes('ai'))

  // Every ALL_TOOL_IDS member must be present exactly once
  const allAssigned = sanitized.groups.flatMap((g) => g.toolIds)
  assert.equal(allAssigned.length, ALL_TOOL_IDS.length)
  assert.deepEqual([...allAssigned].sort(), [...ALL_TOOL_IDS].sort())

  assert.deepEqual(sanitized.hiddenToolIds, ['notes'])
  assert.deepEqual(sanitized.pinnedToolIds, ['chat'])
})

test('group CRUD: createGroup, renameGroup, deleteGroup, moveGroup, and moveToolInGroup', () => {
  let cfg = createDefaultWorkspaceNavConfig()

  // Ignore blank group names
  assert.equal(createGroup(cfg, '   '), cfg)

  cfg = createGroup(cfg, '  Dự án   X  ')
  assert.equal(cfg.groups.length, 4)
  const created = cfg.groups[3]
  assert.equal(created.name, 'Dự án X')
  assert.deepEqual(created.toolIds, [])

  // Enforce MAX_GROUPS
  let full = cfg
  for (let i = 0; i < 20; i += 1) {
    full = createGroup(full, `G${i}`)
  }
  assert.equal(full.groups.length, MAX_GROUPS)

  // Rename
  assert.equal(renameGroup(cfg, created.id, '   '), cfg)
  cfg = renameGroup(cfg, created.id, 'Team Alpha')
  assert.equal(cfg.groups[3].name, 'Team Alpha')

  // Move tool to new group and reorder group
  cfg = moveToolToGroup(cfg, 'jira', created.id)
  assert.deepEqual(cfg.groups[3].toolIds, ['jira'])
  assert.ok(!cfg.groups[2].toolIds.includes('jira'))

  // Move group up & bounds check
  const movedUp = moveGroup(cfg, created.id, 'up')
  assert.equal(movedUp.groups[2].id, created.id)
  assert.equal(moveGroup(cfg, cfg.groups[0].id, 'up'), cfg)
  assert.equal(moveGroup(cfg, cfg.groups[cfg.groups.length - 1].id, 'down'), cfg)

  // Move tool inside group
  const wsId = cfg.groups[0].id
  const reordered = moveToolInGroup(cfg, wsId, 'chat', 'up')
  assert.deepEqual(reordered.groups[0].toolIds, ['chat', 'notes', 'storage'])
  assert.equal(moveToolInGroup(cfg, wsId, 'notes', 'up'), cfg)

  // Delete group moves its tools into first remaining group
  const afterDelete = deleteGroup(cfg, created.id)
  assert.equal(afterDelete.groups.length, 3)
  assert.ok(afterDelete.groups[0].toolIds.includes('jira'))

  // Refuse deleting last remaining group
  let single = afterDelete
  while (single.groups.length > 1) {
    single = deleteGroup(single, single.groups[single.groups.length - 1].id)
  }
  assert.equal(single.groups.length, 1)
  assert.equal(deleteGroup(single, single.groups[0].id), single)
})

test('moveToolToGroup transfers cleanly without duplication and ignores unknown group', () => {
  const cfg = createDefaultWorkspaceNavConfig()
  assert.equal(moveToolToGroup(cfg, 'notes', 'missing-group'), cfg)
  assert.equal(moveToolToGroup(cfg, 'notes', 'workspace'), cfg)

  const next = moveToolToGroup(cfg, 'notes', 'ai-docs')
  assert.ok(!next.groups[0].toolIds.includes('notes'))
  assert.ok(next.groups[1].toolIds.includes('notes'))
  const all = next.groups.flatMap((g) => g.toolIds)
  assert.equal(all.length, ALL_TOOL_IDS.length)
})

test('resolveVisibleWorkspace respects permissions, hidden tools, hidden groups, and pinned filtering', () => {
  let cfg = createDefaultWorkspaceNavConfig()
  cfg = toggleToolHidden(cfg, 'chat')
  cfg = toggleGroupHidden(cfg, 'ai-docs')
  cfg = toggleToolPinned(cfg, 'storage')
  cfg = toggleToolPinned(cfg, 'build')
  cfg = toggleGroupCollapsed(cfg, 'dev-ops')
  cfg = setCompactCards(cfg, false)

  assert.equal(cfg.groups.find((g) => g.id === 'dev-ops')?.collapsed, true)
  assert.equal(cfg.compactCards, false)

  const allExpanded = setAllGroupsCollapsed(cfg, false)
  assert.equal(allExpanded.groups.find((g) => g.id === 'dev-ops')?.collapsed, undefined)

  // User does NOT have permission for 'build' or 'podApi'
  const permitted = new Set(['notes', 'chat', 'storage', 'ai', 'markdown', 'skills', 'logs', 'jira'])
  const resolved = resolveVisibleWorkspace(cfg, permitted)

  // Hidden group 'ai-docs' excluded entirely
  assert.ok(!resolved.groups.some((entry) => entry.group.id === 'ai-docs'))
  // 'chat' hidden in workspace
  const ws = resolved.groups.find((entry) => entry.group.id === 'workspace')
  assert.deepEqual(ws?.tools, ['notes', 'storage'])
  // 'build' and 'podApi' unpermitted in dev-ops
  const devOps = resolved.groups.find((entry) => entry.group.id === 'dev-ops')
  assert.deepEqual(devOps?.tools, ['skills', 'logs', 'jira'])

  // Pinned excludes hidden ('chat', 'ai') and unpermitted ('build')
  assert.deepEqual(resolved.pinnedTools, ['notes', 'storage'])

  // hiddenCount counts permitted tools not visible: chat (hidden), ai & markdown (group hidden) => 3
  assert.equal(resolved.hiddenCount, 3)
  assert.equal(resolved.allVisibleTools.length, 5)
})

test('showDashboardLink defaults to true and persists false through sanitizeWorkspaceNavConfig', () => {
  let cfg = createDefaultWorkspaceNavConfig()
  assert.equal(cfg.showDashboardLink, true)
  cfg = setShowDashboardLink(cfg, false)
  assert.equal(cfg.showDashboardLink, false)
  assert.equal(setShowDashboardLink(cfg, false), cfg)

  const sanitized = sanitizeWorkspaceNavConfig(cfg)
  assert.equal(sanitized.showDashboardLink, false)
})

test('reorderGroup and reorderTool support precise before/after drag-and-drop without duplicates', () => {
  let cfg = createDefaultWorkspaceNavConfig()

  // Group reorder: move 'dev-ops' before 'workspace'
  cfg = reorderGroup(cfg, 'dev-ops', 'workspace', 'before')
  assert.deepEqual(cfg.groups.map((g) => g.id), ['dev-ops', 'workspace', 'ai-docs'])
  // Move 'dev-ops' after 'ai-docs'
  cfg = reorderGroup(cfg, 'dev-ops', 'ai-docs', 'after')
  assert.deepEqual(cfg.groups.map((g) => g.id), ['workspace', 'ai-docs', 'dev-ops'])
  assert.equal(reorderGroup(cfg, 'workspace', 'workspace', 'before'), cfg)
  assert.equal(reorderGroup(cfg, 'workspace', 'missing', 'before'), cfg)

  // Tool reorder within same group downward (notes after storage)
  cfg = reorderTool(cfg, 'notes', 'workspace', 'storage', 'after')
  assert.deepEqual(cfg.groups[0].toolIds, ['chat', 'storage', 'notes'])

  // Tool reorder across groups (jira before ai)
  cfg = reorderTool(cfg, 'jira', 'ai-docs', 'ai', 'before')
  assert.deepEqual(cfg.groups[1].toolIds, ['jira', 'ai', 'markdown'])
  assert.ok(!cfg.groups[2].toolIds.includes('jira'))

  // Tool drop into empty custom group
  cfg = createGroup(cfg, 'Empty')
  const emptyId = cfg.groups[cfg.groups.length - 1].id
  cfg = reorderTool(cfg, 'notes', emptyId)
  assert.deepEqual(cfg.groups[cfg.groups.length - 1].toolIds, ['notes'])

  const allAssigned = cfg.groups.flatMap((g) => g.toolIds)
  assert.equal(allAssigned.length, ALL_TOOL_IDS.length)
  assert.equal(new Set(allAssigned).size, ALL_TOOL_IDS.length)
})

test('pinToolAt, reorderPinnedTool, and movePinnedTool manage top-left shortcuts cleanly', () => {
  let cfg = createDefaultWorkspaceNavConfig()
  assert.deepEqual(cfg.pinnedToolIds, ['notes', 'chat', 'ai'])

  // Pin 'storage' before 'chat'
  cfg = pinToolAt(cfg, 'storage', 'chat', 'before')
  assert.deepEqual(cfg.pinnedToolIds, ['notes', 'storage', 'chat', 'ai'])

  // Append 'build' at end
  cfg = pinToolAt(cfg, 'build')
  assert.deepEqual(cfg.pinnedToolIds, ['notes', 'storage', 'chat', 'ai', 'build'])

  // Reorder pinned chip 'build' before 'notes'
  cfg = reorderPinnedTool(cfg, 'build', 'notes', 'before')
  assert.deepEqual(cfg.pinnedToolIds, ['build', 'notes', 'storage', 'chat', 'ai'])

  // Move left / right
  cfg = movePinnedTool(cfg, 'notes', 'left')
  assert.deepEqual(cfg.pinnedToolIds, ['notes', 'build', 'storage', 'chat', 'ai'])
  assert.equal(movePinnedTool(cfg, 'notes', 'left'), cfg)
  assert.equal(movePinnedTool(cfg, 'ai', 'right'), cfg)
})

test('sanitizeWorkspaceNavConfig strips removed trending/android ids and drops empty legacy utilities group while keeping empty custom groups', () => {
  const sanitized = sanitizeWorkspaceNavConfig({
    groups: [
      { id: 'workspace', name: 'Làm việc', toolIds: ['notes', 'chat', 'storage'] },
      { id: 'utilities', name: 'Khám phá & Ứng dụng', toolIds: ['trending', 'android'] },
      { id: 'custom-empty', name: 'Nhóm trống', toolIds: [] },
    ],
    hiddenToolIds: ['trending', 'android', 'chat'],
    pinnedToolIds: ['trending', 'notes', 'android'],
    compactCards: true,
  })

  assert.ok(!sanitized.groups.some((g) => g.id === 'utilities'))
  assert.ok(sanitized.groups.some((g) => g.id === 'custom-empty'))
  assert.deepEqual(sanitized.hiddenToolIds, ['chat'])
  assert.deepEqual(sanitized.pinnedToolIds, ['notes'])
  const allAssigned = sanitized.groups.flatMap((g) => g.toolIds)
  assert.equal(allAssigned.length, ALL_TOOL_IDS.length)
  assert.deepEqual([...allAssigned].sort(), [...ALL_TOOL_IDS].sort())
})
