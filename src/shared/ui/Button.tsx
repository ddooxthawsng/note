import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Slot } from 'radix-ui'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/shared/utils/cn'

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:pointer-events-none disabled:opacity-50 select-none',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-white shadow-sm hover:bg-primary-hover active:scale-[0.98]',
        secondary:
          'border border-hairline bg-canvas-card text-ink-body hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark dark:text-gray-200 dark:hover:bg-dark-soft',
        outline:
          'border border-hairline bg-canvas text-ink-body hover:border-primary/50 hover:text-ink dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200 dark:hover:border-primary/50 dark:hover:text-gray-100',
        ghost:
          'text-ink-body hover:bg-canvas-card hover:text-ink dark:text-gray-300 dark:hover:bg-dark dark:hover:text-gray-100',
        danger: 'bg-error text-white shadow-sm hover:opacity-90 active:scale-[0.98]',
        subtle: 'bg-primary/10 text-primary hover:bg-primary/20',
      },
      size: {
        xs: 'h-7 px-2 text-[11px]',
        sm: 'h-8 px-2.5 text-xs',
        md: 'h-9 px-3.5 text-sm',
        lg: 'h-10 px-4 text-sm',
        icon: 'h-9 w-9 p-0',
        'icon-sm': 'h-7 w-7 p-0',
      },
    },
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
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot.Root : 'button'
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    )
  },
)
Button.displayName = 'Button'
