import type { ReactNode } from 'react'
import { cn } from '@/shared/utils/cn'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
  secondaryAction?: ReactNode
  compact?: boolean
  className?: string
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-line bg-panel text-center',
        compact ? 'px-4 py-6' : 'px-6 py-10',
        className,
      )}
    >
      {icon && (
        <div
          className={cn(
            'mb-3 flex items-center justify-center rounded-lg border border-line bg-subtle text-ink-muted',
            compact ? 'h-9 w-9' : 'h-11 w-11',
          )}
        >
          {icon}
        </div>
      )}
      <h3 className={cn('font-semibold text-ink', compact ? 'text-sm' : 'text-[15px]')}>
        {title}
      </h3>
      {description && (
        <p className={cn('mt-1 max-w-md text-ink-muted', compact ? 'text-xs' : 'text-[13px]')}>
          {description}
        </p>
      )}
      {(action || secondaryAction) && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  )
}
