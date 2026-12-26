/**
 * Pure TypeScript formatting and escaping helpers (zero `@/` imports so bare
 * `node --test` scripts can import this file directly via relative `.ts` path).
 */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

const VI_DATETIME_FORMATTER = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
})

const EN_LONG_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const EN_TASK_DATE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

const EN_TASK_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

const EN_RELATIVE_FORMATTER = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

export function formatDateTime(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return '—'
  return VI_DATETIME_FORMATTER.format(new Date(ts))
}

export function formatDateLong(ts: number): string {
  return EN_LONG_DATETIME_FORMATTER.format(new Date(ts))
}

export function formatRelativeTime(ts: number): string {
  const diffSec = Math.round((ts - Date.now()) / 1000)
  const absSec = Math.abs(diffSec)
  if (absSec < 45) {
    return diffSec <= 0 ? 'less than a minute ago' : 'in less than a minute'
  }
  const absMin = Math.round(absSec / 60)
  if (absMin < 60) {
    return EN_RELATIVE_FORMATTER.format(diffSec < 0 ? -absMin : absMin, 'minute')
  }
  const absHours = Math.round(absSec / 3600)
  if (absHours < 24) {
    return EN_RELATIVE_FORMATTER.format(diffSec < 0 ? -absHours : absHours, 'hour')
  }
  const absDays = Math.round(absSec / 86_400)
  if (absDays < 30) {
    return EN_RELATIVE_FORMATTER.format(diffSec < 0 ? -absDays : absDays, 'day')
  }
  const absMonths = Math.round(absDays / 30)
  if (absMonths < 12) {
    return EN_RELATIVE_FORMATTER.format(diffSec < 0 ? -absMonths : absMonths, 'month')
  }
  const absYears = Math.round(absDays / 365)
  return EN_RELATIVE_FORMATTER.format(diffSec < 0 ? -absYears : absYears, 'year')
}

export function parseIsoDate(value: string): Date {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
  }
  return new Date(value)
}

export function isDatePast(date: Date): boolean {
  return date.getTime() < Date.now()
}

export function isDateToday(date: Date): boolean {
  const now = new Date()
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}

export function formatTaskDueDate(date: Date, includeTime: boolean): string {
  return includeTime
    ? EN_TASK_DATETIME_FORMATTER.format(date)
    : EN_TASK_DATE_FORMATTER.format(date)
}

export function escapePsSingleQuoted(value: string): string {
  return value.replace(/'/g, "''")
}
