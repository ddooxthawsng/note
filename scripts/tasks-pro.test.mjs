import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildCalendarMonthGrid,
  collectAllTaskTags,
  filterTasks,
  formatDuePreset,
  getSubtaskProgress,
  getTaskStatus,
  groupTasks,
  sortTasks,
  splitTextWithLinks,
} from '../src/tools/notes/tasks/utils/taskHelpers.ts'

function makeTask(overrides = {}) {
  return {
    id: overrides.id ?? 't-1',
    userId: 'u-1',
    title: overrides.title ?? 'Default Task',
    isCompleted: overrides.isCompleted ?? false,
    status: overrides.status ?? (overrides.isCompleted ? 'done' : 'todo'),
    description: overrides.description ?? '',
    subtasks: overrides.subtasks ?? [],
    tags: overrides.tags ?? [],
    dueDate: overrides.dueDate ?? null,
    priority: overrides.priority ?? 'medium',
    recurrence: overrides.recurrence ?? null,
    linkedNoteId: overrides.linkedNoteId ?? null,
    sortOrder: overrides.sortOrder ?? null,
    completedAt: overrides.completedAt ?? null,
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
  }
}

const FIXED_NOW = new Date(2026, 4, 15, 12, 0, 0) // 2026-05-15 12:00 local

test('getTaskStatus derives canonical status consistently', () => {
  assert.equal(getTaskStatus({ isCompleted: true, status: 'todo' }), 'done')
  assert.equal(getTaskStatus({ isCompleted: false, status: 'done' }), 'done')
  assert.equal(getTaskStatus({ isCompleted: false, status: 'in_progress' }), 'in_progress')
  assert.equal(getTaskStatus({ isCompleted: false, status: 'todo' }), 'todo')
  assert.equal(getTaskStatus({ isCompleted: false }), 'todo')
})

test('getSubtaskProgress computes done, total, and percentage', () => {
  assert.deepEqual(getSubtaskProgress([]), { done: 0, total: 0, pct: 0 })
  assert.deepEqual(getSubtaskProgress(undefined), { done: 0, total: 0, pct: 0 })
  assert.deepEqual(
    getSubtaskProgress([
      { id: '1', title: 'A', done: true },
      { id: '2', title: 'B', done: true },
      { id: '3', title: 'C', done: false },
    ]),
    { done: 2, total: 3, pct: 67 },
  )
})

test('formatDuePreset handles today, tomorrow, and nextWeek', () => {
  assert.equal(formatDuePreset('today', FIXED_NOW), '2026-05-15')
  assert.equal(formatDuePreset('tomorrow', FIXED_NOW), '2026-05-16')
  assert.equal(formatDuePreset('nextWeek', FIXED_NOW), '2026-05-22')
})

test('filterTasks supports smart filters, search, priority, and tag', () => {
  const sample = [
    makeTask({ id: 'overdue', title: 'Fix prod bug', dueDate: '2026-05-14', priority: 'high', tags: ['backend'] }),
    makeTask({ id: 'today', title: 'Write spec', dueDate: '2026-05-15T18:00', status: 'in_progress', priority: 'medium', tags: ['docs'] }),
    makeTask({ id: 'upcoming', title: 'Release v2', dueDate: '2026-05-20', priority: 'low', tags: ['backend', 'release'] }),
    makeTask({ id: 'done', title: 'Deploy v1', dueDate: '2026-05-14', isCompleted: true, priority: 'high', tags: ['backend'] }),
    makeTask({ id: 'nodate', title: 'Clean desk', description: 'Check https://example.com', subtasks: [{ id: 's1', title: 'Sort cables', done: false }] }),
  ]

  assert.deepEqual(
    filterTasks(sample, { smartFilter: 'overdue' }, FIXED_NOW).map((t) => t.id),
    ['overdue'],
  )
  assert.deepEqual(
    filterTasks(sample, { smartFilter: 'today' }, FIXED_NOW).map((t) => t.id),
    ['today'],
  )
  assert.deepEqual(
    filterTasks(sample, { smartFilter: 'upcoming' }, FIXED_NOW).map((t) => t.id),
    ['upcoming'],
  )
  assert.deepEqual(
    filterTasks(sample, { smartFilter: 'in_progress' }, FIXED_NOW).map((t) => t.id),
    ['today'],
  )
  assert.deepEqual(
    filterTasks(sample, { smartFilter: 'completed' }, FIXED_NOW).map((t) => t.id),
    ['done'],
  )
  assert.deepEqual(
    filterTasks(sample, { tag: 'backend', priority: 'high' }, FIXED_NOW).map((t) => t.id),
    ['overdue', 'done'],
  )
  assert.deepEqual(
    filterTasks(sample, { search: 'cables' }, FIXED_NOW).map((t) => t.id),
    ['nodate'],
  )
  assert.deepEqual(
    filterTasks(sample, { search: 'example.com' }, FIXED_NOW).map((t) => t.id),
    ['nodate'],
  )
})

test('sortTasks supports custom, dueDate, priority, and createdAt', () => {
  const sample = [
    makeTask({ id: 'a', sortOrder: 200, dueDate: '2026-05-20', priority: 'low', createdAt: 100 }),
    makeTask({ id: 'b', sortOrder: 100, dueDate: '2026-05-10', priority: 'high', createdAt: 300 }),
    makeTask({ id: 'c', sortOrder: null, dueDate: null, priority: 'medium', createdAt: 200 }),
  ]

  assert.deepEqual(sortTasks(sample, 'custom').map((t) => t.id), ['b', 'a', 'c'])
  assert.deepEqual(sortTasks(sample, 'dueDate').map((t) => t.id), ['b', 'a', 'c'])
  assert.deepEqual(sortTasks(sample, 'priority').map((t) => t.id), ['b', 'c', 'a'])
  assert.deepEqual(sortTasks(sample, 'createdAt').map((t) => t.id), ['b', 'c', 'a'])
})

test('groupTasks supports schedule, priority, and none', () => {
  const sample = [
    makeTask({ id: 'ov', dueDate: '2026-05-10', priority: 'high' }),
    makeTask({ id: 'td', dueDate: '2026-05-15T16:00', priority: 'medium' }),
    makeTask({ id: 'up', dueDate: '2026-05-18', priority: 'low' }),
    makeTask({ id: 'nd', dueDate: null, priority: 'high' }),
    makeTask({ id: 'dn', isCompleted: true, priority: 'high' }),
  ]

  const bySchedule = groupTasks(sample, 'schedule', FIXED_NOW)
  assert.deepEqual(
    bySchedule.map((g) => [g.id, g.tasks.map((t) => t.id)]),
    [
      ['overdue', ['ov']],
      ['today', ['td']],
      ['upcoming', ['up']],
      ['no_date', ['nd']],
      ['done', ['dn']],
    ],
  )

  const byPriority = groupTasks(sample, 'priority', FIXED_NOW)
  assert.deepEqual(
    byPriority.map((g) => [g.id, g.tasks.map((t) => t.id)]),
    [
      ['high', ['ov', 'nd']],
      ['medium', ['td']],
      ['low', ['up']],
      ['done', ['dn']],
    ],
  )

  const flat = groupTasks(sample, 'none', FIXED_NOW)
  assert.equal(flat.length, 1)
  assert.equal(flat[0].tasks.length, 5)
})

test('buildCalendarMonthGrid aligns Monday-first and matches tasks to dates', () => {
  const sample = [
    makeTask({ id: 't1', dueDate: '2026-05-15T09:00' }),
    makeTask({ id: 't2', dueDate: '2026-05-15' }),
    makeTask({ id: 't3', dueDate: '2026-05-01' }),
  ]
  const grid = buildCalendarMonthGrid(2026, 4, sample, FIXED_NOW) // May 2026 (starts Friday)
  assert.equal(grid.length, 35)
  assert.equal(grid[0].dateKey, '2026-04-27')
  assert.equal(grid[0].inCurrentMonth, false)
  const may1 = grid.find((c) => c.dateKey === '2026-05-01')
  assert.equal(may1?.inCurrentMonth, true)
  assert.equal(may1?.tasks.length, 1)
  const may15 = grid.find((c) => c.dateKey === '2026-05-15')
  assert.equal(may15?.isToday, true)
  assert.equal(may15?.tasks.length, 2)
})

test('collectAllTaskTags counts and sorts tags cleanly', () => {
  const sample = [
    makeTask({ id: '1', tags: ['Work', 'urgent'] }),
    makeTask({ id: '2', tags: ['work', 'api'] }),
  ]
  assert.deepEqual(collectAllTaskTags(sample), [
    { tag: 'work', count: 2 },
    { tag: 'api', count: 1 },
    { tag: 'urgent', count: 1 },
  ])
})

test('splitTextWithLinks reuses findUrlMatchesInText safely', () => {
  assert.deepEqual(splitTextWithLinks(''), [])
  assert.deepEqual(splitTextWithLinks('Plain text only'), [
    { kind: 'text', value: 'Plain text only' },
  ])
  assert.deepEqual(
    splitTextWithLinks('Docs: https://example.com/a?b=1, and www.github.com.'),
    [
      { kind: 'text', value: 'Docs: ' },
      { kind: 'link', value: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { kind: 'text', value: ', and ' },
      { kind: 'link', value: 'www.github.com', href: 'https://www.github.com' },
      { kind: 'text', value: '.' },
    ],
  )
})
