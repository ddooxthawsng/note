import type { HTMLAttributes } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/shared/utils/cn'

export const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold leading-4 transition',
  {
    variants: {
      variant: {
        default:
          'border-hairline bg-canvas-soft text-ink-muted dark:border-gray-700 dark:bg-dark-soft dark:text-gray-300',
        primary: 'border-primary/30 bg-primary/10 text-primary',
        success:
          'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        warning:
          'border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-300',
        danger: 'border-error/30 bg-error/15 text-error',
        outline:
          'border-hairline bg-transparent text-ink-body dark:border-gray-700 dark:text-gray-300',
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
