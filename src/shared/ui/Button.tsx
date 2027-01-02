import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Slot } from 'radix-ui'
import { Loader2 } from 'lucide-react'
import { cn } from '@/shared/utils/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'subtle'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm'

const BUTTON_BASE =
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-duration-instant)] ease-[var(--motion-ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:pointer-events-none disabled:opacity-50 select-none'

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-accent-ink hover:bg-accent-hover active:scale-[0.98]',
  secondary: 'border border-line bg-subtle text-ink hover:border-line-strong hover:bg-active active:scale-[0.98]',
  outline: 'border border-line bg-panel text-ink-body hover:border-line-strong hover:bg-subtle hover:text-ink',
  ghost: 'text-ink-body hover:bg-subtle hover:text-ink',
  danger: 'bg-status-err text-white hover:opacity-90 active:scale-[0.98]',
  subtle: 'bg-accent-soft text-accent-text hover:bg-accent/15',
}

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-[11px]',
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3.5 text-[13px]',
  lg: 'h-10 px-4 text-sm',
  icon: 'h-9 w-9 p-0',
  'icon-sm': 'h-7 w-7 p-0',
}

const PRIMARY_PILL_SIZES: Partial<Record<ButtonSize, string>> = {
  xs: 'rounded-full px-3',
  sm: 'rounded-full px-3.5',
  md: 'rounded-full px-4',
  lg: 'rounded-full px-5',
}

export function buttonVariants({
  variant = 'primary',
  size = 'md',
}: {
  variant?: ButtonVariant
  size?: ButtonSize
} = {}): string {
  return cn(
    BUTTON_BASE,
    BUTTON_VARIANTS[variant],
    BUTTON_SIZES[size],
    variant === 'primary' && PRIMARY_PILL_SIZES[size],
  )
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  asChild?: boolean
  loading?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, disabled, type, children, ...props }, ref) => {
    const Comp = asChild ? Slot.Root : 'button'
    if (asChild) {
      return (
        <Comp
          ref={ref}
          className={cn(buttonVariants({ variant, size }), className)}
          {...props}
        >
          {children}
        </Comp>
      )
    }
    return (
      <Comp
        ref={ref}
        type={type ?? 'button'}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      >
        {loading && <Loader2 size={size === 'xs' || size === 'sm' ? 12 : 14} className="shrink-0 animate-spin" />}
        {children}
      </Comp>
    )
  },
)
Button.displayName = 'Button'
