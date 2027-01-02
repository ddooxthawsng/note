import { formatTaskDueDate, parseIsoDate } from '@/shared/utils/format'
import type { TaskPriority, TaskRecurrence, TaskStatus } from '@/tools/notes/tasks/types/task'

export const PRIORITY_META: Record<
  TaskPriority,
  { label: string; shortLabel: string; badgeClass: string; dotClass: string; chipClass: string }
> = {
  high: {
    label: 'Cao',
    shortLabel: 'Cao',
    badgeClass: 'bg-status-err/15 text-status-err border-status-err/30',
    dotClass: 'bg-status-err',
    chipClass: 'bg-status-err/15 text-status-err border-status-err/30 hover:bg-status-err/25',
  },
  medium: {
    label: 'Trung bình',
    shortLabel: 'TB',
    badgeClass: 'bg-status-warn/15 text-status-warn border-status-warn/30',
    dotClass: 'bg-status-warn',
    chipClass: 'bg-status-warn/15 text-status-warn border-status-warn/30 hover:bg-status-warn/25',
  },
  low: {
    label: 'Thấp',
    shortLabel: 'Thấp',
    badgeClass: 'bg-status-info/15 text-status-info border-status-info/30',
    dotClass: 'bg-status-info',
    chipClass: 'bg-status-info/15 text-status-info border-status-info/30 hover:bg-status-info/25',
  },
}

export const STATUS_META: Record<TaskStatus, { label: string; badgeClass: string }> = {
  todo: {
    label: 'Cần làm',
    badgeClass: 'bg-subtle text-ink-muted border-line',
  },
  in_progress: {
    label: 'Đang làm',
    badgeClass: 'bg-status-info/15 text-status-info border-status-info/30',
  },
  done: {
    label: 'Hoàn thành',
    badgeClass: 'bg-status-ok/15 text-status-ok border-status-ok/30',
  },
}

export const RECURRENCE_META: Record<TaskRecurrence, string> = {
  daily: 'Hàng ngày',
  weekly: 'Hàng tuần',
  monthly: 'Hàng tháng',
}

export function formatDueLabel(dateStr: string | null): string {
  if (!dateStr) return ''
  try {
    const parsed = parseIsoDate(dateStr)
    if (Number.isNaN(parsed.getTime())) return dateStr
    return formatTaskDueDate(parsed, dateStr.includes('T'))
  } catch (err) {
    console.warn('Invalid dueDate:', err)
    return dateStr
  }
}
