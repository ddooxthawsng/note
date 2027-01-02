/**
 * Pure TypeScript task helpers (zero `@/` imports and zero DOM dependencies so
 * `node --test scripts/tasks-pro.test.mjs` can import this file directly).
 */
import { parseIsoDate } from '../../../../shared/utils/format.ts'
import { findUrlMatchesInText } from '../../utils/noteLinks.ts'
import type {
  Task,
  TaskGroupBy,
  TaskPriority,
  TaskSmartFilter,
  TaskSortBy,
  TaskStatus,
  TaskSubtask,
} from '../types/task.ts'

export interface SubtaskProgress {
  done: number
  total: number
  pct: number
}

export interface TaskGroup {
  id: string
  label: string
  tasks: Task[]
}

export interface CalendarDayCell {
  dateKey: string
  day: number
  inCurrentMonth: boolean
  isToday: boolean
  tasks: Task[]
}

export interface TextLinkSegment {
  kind: 'text' | 'link'
  value: string
  href?: string
}

export interface FilterTasksOptions {
  smartFilter?: TaskSmartFilter
  search?: string
  priority?: TaskPriority | 'all'
  tag?: string | null
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
}

export function getTaskStatus(task: Pick<Task, 'status' | 'isCompleted'>): TaskStatus {
  if (task.isCompleted || task.status === 'done') return 'done'
  if (task.status === 'in_progress') return 'in_progress'
  return 'todo'
}

export function getSubtaskProgress(subtasks?: TaskSubtask[] | null): SubtaskProgress {
  if (!Array.isArray(subtasks) || subtasks.length === 0) {
    return { done: 0, total: 0, pct: 0 }
  }
  let done = 0
  for (const s of subtasks) {
    if (s.done) done += 1
  }
  const total = subtasks.length
  return {
    done,
    total,
    pct: total > 0 ? Math.round((done / total) * 100) : 0,
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function toLocalDateKey(dateStr: string | null | undefined): string | null {
  if (!dateStr || !dateStr.trim()) return null
  const trimmed = dateStr.trim()
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed)
  if (match) return match[1]
  const parsed = parseIsoDate(trimmed)
  if (Number.isNaN(parsed.getTime())) return null
  return formatLocalDateKey(parsed)
}

export function formatDuePreset(
  preset: 'today' | 'tomorrow' | 'nextWeek',
  refDate: Date = new Date(),
): string {
  const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate())
  if (preset === 'tomorrow') {
    d.setDate(d.getDate() + 1)
  } else if (preset === 'nextWeek') {
    d.setDate(d.getDate() + 7)
  }
  return formatLocalDateKey(d)
}

export function presetToDateTimeLocal(
  preset: 'today' | 'tomorrow' | 'nextWeek',
  refDate: Date = new Date(),
  timeSuffix = '18:00',
): string {
  return `${formatDuePreset(preset, refDate)}T${timeSuffix}`
}

export function toDateTimeLocalValue(dateStr: string | null | undefined): string {
  if (!dateStr || !dateStr.trim()) return ''
  const trimmed = dateStr.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 16)
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T18:00`
  }
  return ''
}

export function isTaskDueToday(task: Pick<Task, 'dueDate'>, now: Date = new Date()): boolean {
  const key = toLocalDateKey(task.dueDate)
  if (!key) return false
  return key === formatLocalDateKey(now)
}

export function isTaskOverdue(
  task: Pick<Task, 'dueDate' | 'isCompleted' | 'status'>,
  now: Date = new Date(),
): boolean {
  if (getTaskStatus(task) === 'done') return false
  if (!task.dueDate) return false
  const trimmed = task.dueDate.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed < formatLocalDateKey(now)
  }
  const parsed = parseIsoDate(trimmed)
  if (Number.isNaN(parsed.getTime())) return false
  return parsed.getTime() < now.getTime()
}

export function isTaskUpcoming(
  task: Pick<Task, 'dueDate' | 'isCompleted' | 'status'>,
  now: Date = new Date(),
): boolean {
  if (getTaskStatus(task) === 'done') return false
  const key = toLocalDateKey(task.dueDate)
  if (!key) return false
  return key > formatLocalDateKey(now)
}

export function filterTasks(
  tasks: Task[],
  options: FilterTasksOptions,
  now: Date = new Date(),
): Task[] {
  const smartFilter = options.smartFilter ?? 'all'
  const priority = options.priority ?? 'all'
  const q = (options.search ?? '').trim().toLowerCase()
  const tag = (options.tag ?? '').trim().toLowerCase()

  return tasks.filter((task) => {
    const status = getTaskStatus(task)
    if (smartFilter === 'today') {
      if (status === 'done' || !isTaskDueToday(task, now)) return false
    } else if (smartFilter === 'overdue') {
      if (!isTaskOverdue(task, now)) return false
    } else if (smartFilter === 'upcoming') {
      if (!isTaskUpcoming(task, now)) return false
    } else if (smartFilter === 'in_progress') {
      if (status !== 'in_progress') return false
    } else if (smartFilter === 'completed') {
      if (status !== 'done') return false
    }

    if (priority !== 'all' && (task.priority ?? 'medium') !== priority) {
      return false
    }

    if (tag) {
      const taskTags = task.tags ?? []
      if (!taskTags.some((t) => t.toLowerCase() === tag)) return false
    }

    if (q) {
      const inTitle = task.title.toLowerCase().includes(q)
      const inDesc = (task.description ?? '').toLowerCase().includes(q)
      const inTags = (task.tags ?? []).some((t) => t.toLowerCase().includes(q))
      const inSubtasks = (task.subtasks ?? []).some((s) => s.title.toLowerCase().includes(q))
      if (!inTitle && !inDesc && !inTags && !inSubtasks) return false
    }

    return true
  })
}

function dueTimestampOrInfinity(task: Task): number {
  if (!task.dueDate) return Number.POSITIVE_INFINITY
  const parsed = parseIsoDate(task.dueDate)
  const ms = parsed.getTime()
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms
}

export function sortTasks(tasks: Task[], sortBy: TaskSortBy): Task[] {
  const copy = tasks.slice()
  copy.sort((a, b) => {
    if (sortBy === 'custom') {
      const ao = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder) ? a.sortOrder : null
      const bo = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder) ? b.sortOrder : null
      if (ao !== null && bo !== null && ao !== bo) return ao - bo
      if (ao !== null && bo === null) return -1
      if (ao === null && bo !== null) return 1
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    }
    if (sortBy === 'dueDate') {
      const at = dueTimestampOrInfinity(a)
      const bt = dueTimestampOrInfinity(b)
      if (at !== bt) return at - bt
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    }
    if (sortBy === 'priority') {
      const ar = PRIORITY_RANK[a.priority ?? 'medium']
      const br = PRIORITY_RANK[b.priority ?? 'medium']
      if (ar !== br) return ar - br
      return dueTimestampOrInfinity(a) - dueTimestampOrInfinity(b)
    }
    // createdAt newest first
    return (b.createdAt ?? 0) - (a.createdAt ?? 0)
  })
  return copy
}

export function groupTasks(
  tasks: Task[],
  groupBy: TaskGroupBy,
  now: Date = new Date(),
): TaskGroup[] {
  if (groupBy === 'none') {
    return tasks.length > 0 ? [{ id: 'all', label: 'Tất cả công việc', tasks }] : []
  }

  if (groupBy === 'priority') {
    const buckets: Record<string, Task[]> = {
      high: [],
      medium: [],
      low: [],
      done: [],
    }
    for (const task of tasks) {
      if (getTaskStatus(task) === 'done') {
        buckets.done.push(task)
      } else {
        const p = task.priority ?? 'medium'
        buckets[p].push(task)
      }
    }
    const ordered: TaskGroup[] = [
      { id: 'high', label: 'Ưu tiên cao', tasks: buckets.high },
      { id: 'medium', label: 'Trung bình', tasks: buckets.medium },
      { id: 'low', label: 'Thấp', tasks: buckets.low },
      { id: 'done', label: 'Hoàn thành', tasks: buckets.done },
    ]
    return ordered.filter((g) => g.tasks.length > 0)
  }

  // schedule
  const overdue: Task[] = []
  const today: Task[] = []
  const upcoming: Task[] = []
  const noDate: Task[] = []
  const done: Task[] = []

  for (const task of tasks) {
    if (getTaskStatus(task) === 'done') {
      done.push(task)
    } else if (isTaskOverdue(task, now)) {
      overdue.push(task)
    } else if (isTaskDueToday(task, now)) {
      today.push(task)
    } else if (isTaskUpcoming(task, now)) {
      upcoming.push(task)
    } else {
      noDate.push(task)
    }
  }

  const ordered: TaskGroup[] = [
    { id: 'overdue', label: 'Quá hạn', tasks: overdue },
    { id: 'today', label: 'Hôm nay', tasks: today },
    { id: 'upcoming', label: 'Sắp tới', tasks: upcoming },
    { id: 'no_date', label: 'Không có hạn', tasks: noDate },
    { id: 'done', label: 'Hoàn thành', tasks: done },
  ]
  return ordered.filter((g) => g.tasks.length > 0)
}

export function buildCalendarMonthGrid(
  year: number,
  month: number,
  tasks: Task[],
  today: Date = new Date(),
): CalendarDayCell[] {
  const firstDay = new Date(year, month, 1)
  // Convert Sunday=0..Saturday=6 into Monday-first offset 0..6
  const startOffset = (firstDay.getDay() + 6) % 7
  const daysInCurrent = new Date(year, month + 1, 0).getDate()
  const totalCells = startOffset + daysInCurrent > 35 ? 42 : 35
  const todayKey = formatLocalDateKey(today)

  const tasksByDate = new Map<string, Task[]>()
  for (const task of tasks) {
    const key = toLocalDateKey(task.dueDate)
    if (!key) continue
    const list = tasksByDate.get(key)
    if (list) list.push(task)
    else tasksByDate.set(key, [task])
  }

  const cells: CalendarDayCell[] = []
  for (let i = 0; i < totalCells; i += 1) {
    const cellDate = new Date(year, month, 1 - startOffset + i)
    const dateKey = formatLocalDateKey(cellDate)
    cells.push({
      dateKey,
      day: cellDate.getDate(),
      inCurrentMonth: cellDate.getMonth() === month && cellDate.getFullYear() === year,
      isToday: dateKey === todayKey,
      tasks: tasksByDate.get(dateKey) ?? [],
    })
  }
  return cells
}

export function collectAllTaskTags(tasks: Task[]): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>()
  for (const task of tasks) {
    for (const raw of task.tags ?? []) {
      const tag = raw.trim().toLowerCase()
      if (!tag) continue
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export function splitTextWithLinks(text: string): TextLinkSegment[] {
  if (!text) return []
  const matches = findUrlMatchesInText(text)
  if (matches.length === 0) {
    return [{ kind: 'text', value: text }]
  }
  const segments: TextLinkSegment[] = []
  let cursor = 0
  for (const m of matches) {
    if (m.start > cursor) {
      segments.push({ kind: 'text', value: text.slice(cursor, m.start) })
    }
    segments.push({ kind: 'link', value: m.raw, href: m.href })
    cursor = m.end
  }
  if (cursor < text.length) {
    segments.push({ kind: 'text', value: text.slice(cursor) })
  }
  return segments
}

export function normalizeTagInput(raw: string): string {
  return raw.trim().toLowerCase().slice(0, 40)
}
