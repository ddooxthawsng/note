import type { HTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/shared/utils/cn'

export const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-4 tabular-nums transition-colors',
  {
    variants: {
      variant: {
        default: 'border-line bg-subtle text-ink-muted',
        primary: 'border-accent/25 bg-accent-soft text-accent-text',
        success: 'border-status-ok/25 bg-status-ok-soft text-status-ok',
        warning: 'border-status-warn/25 bg-status-warn-soft text-status-warn',
        danger: 'border-status-err/25 bg-status-err-soft text-status-err',
        info: 'border-status-info/25 bg-status-info-soft text-status-info',
        outline: 'border-line bg-transparent text-ink-body',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />
}
