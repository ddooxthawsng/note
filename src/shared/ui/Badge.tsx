import type { HTMLAttributes } from 'react'
import { cn } from '@/shared/utils/cn'

export type BadgeVariant = 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'outline'

const BADGE_BASE =
  'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-4 tabular-nums transition-colors'

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  default: 'border-line bg-subtle text-ink-muted',
  primary: 'border-accent/25 bg-accent-soft text-accent-text',
  success: 'border-status-ok/25 bg-status-ok-soft text-status-ok',
  warning: 'border-status-warn/25 bg-status-warn-soft text-status-warn',
  danger: 'border-status-err/25 bg-status-err-soft text-status-err',
  info: 'border-status-info/25 bg-status-info-soft text-status-info',
  outline: 'border-line bg-transparent text-ink-body',
}

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
  return <span className={cn(BADGE_BASE, BADGE_VARIANTS[variant], className)} {...props} />
}
