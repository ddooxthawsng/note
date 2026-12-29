import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Slot } from 'radix-ui'
import { cva, type VariantProps } from 'class-variance-authority'
import { Loader2 } from 'lucide-react'
import { cn } from '@/shared/utils/cn'

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,border-color,color,transform] duration-[var(--motion-duration-instant)] ease-[var(--motion-ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:pointer-events-none disabled:opacity-50 select-none',
  {
    variants: {
      variant: {
        primary:
          'bg-accent text-accent-ink hover:bg-accent-hover active:scale-[0.98]',
        secondary:
          'border border-line bg-subtle text-ink hover:border-line-strong hover:bg-active active:scale-[0.98]',
        outline:
          'border border-line bg-panel text-ink-body hover:border-line-strong hover:bg-subtle hover:text-ink',
        ghost:
          'text-ink-body hover:bg-subtle hover:text-ink',
        danger:
          'bg-status-err text-white hover:opacity-90 active:scale-[0.98]',
        subtle:
          'bg-accent-soft text-accent-text hover:bg-accent/15',
      },
      size: {
        xs: 'h-7 px-2 text-[11px]',
        sm: 'h-8 px-2.5 text-xs',
        md: 'h-9 px-3.5 text-[13px]',
        lg: 'h-10 px-4 text-sm',
        icon: 'h-9 w-9 p-0',
        'icon-sm': 'h-7 w-7 p-0',
      },
    },
    compoundVariants: [
      { variant: 'primary', size: 'xs', className: 'rounded-full px-3' },
      { variant: 'primary', size: 'sm', className: 'rounded-full px-3.5' },
      { variant: 'primary', size: 'md', className: 'rounded-full px-4' },
      { variant: 'primary', size: 'lg', className: 'rounded-full px-5' },
    ],
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
)

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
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
