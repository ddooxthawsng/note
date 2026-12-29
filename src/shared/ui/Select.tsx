import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from 'react'
import { Select as RadixSelect } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/shared/utils/cn'

export const Select = RadixSelect.Root
export const SelectGroup = RadixSelect.Group
export const SelectValue = RadixSelect.Value

export interface SelectTriggerProps
  extends ComponentPropsWithoutRef<typeof RadixSelect.Trigger> {
  size?: 'xs' | 'sm' | 'md'
}

const TRIGGER_SIZE_CLASS = {
  xs: 'h-7 px-2 text-[11px]',
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3 text-sm',
} as const

export const SelectTrigger = forwardRef<
  ElementRef<typeof RadixSelect.Trigger>,
  SelectTriggerProps
>(({ className, children, size = 'sm', ...props }, ref) => (
  <RadixSelect.Trigger
    ref={ref}
    className={cn(
      'inline-flex items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas text-left font-medium text-ink outline-none transition hover:border-primary/60 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/15 disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-ink-muted-soft dark:border-gray-700 dark:bg-dark dark:text-gray-200',
      TRIGGER_SIZE_CLASS[size],
      className,
    )}
    {...props}
  >
    <span className="min-w-0 truncate">{children}</span>
    <RadixSelect.Icon asChild>
      <ChevronDown size={size === 'md' ? 15 : 13} className="shrink-0 text-ink-muted" />
    </RadixSelect.Icon>
  </RadixSelect.Trigger>
))
SelectTrigger.displayName = 'SelectTrigger'

export const SelectContent = forwardRef<
  ElementRef<typeof RadixSelect.Content>,
  ComponentPropsWithoutRef<typeof RadixSelect.Content>
>(({ className, children, position = 'popper', sideOffset = 4, ...props }, ref) => (
  <RadixSelect.Portal>
    <RadixSelect.Content
      ref={ref}
      position={position}
      sideOffset={sideOffset}
      collisionPadding={8}
      className={cn(
        'z-[70] max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-hairline bg-canvas/95 text-ink shadow-xl backdrop-blur-xl animate-fade-in dark:border-gray-800 dark:bg-dark-elevated/95 dark:text-gray-100',
        className,
      )}
      {...props}
    >
      <RadixSelect.Viewport className="p-1">{children}</RadixSelect.Viewport>
    </RadixSelect.Content>
  </RadixSelect.Portal>
))
SelectContent.displayName = 'SelectContent'

export const SelectLabel = forwardRef<
  ElementRef<typeof RadixSelect.Label>,
  ComponentPropsWithoutRef<typeof RadixSelect.Label>
>(({ className, ...props }, ref) => (
  <RadixSelect.Label
    ref={ref}
    className={cn(
      'px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted',
      className,
    )}
    {...props}
  />
))
SelectLabel.displayName = 'SelectLabel'

export const SelectItem = forwardRef<
  ElementRef<typeof RadixSelect.Item>,
  ComponentPropsWithoutRef<typeof RadixSelect.Item>
>(({ className, children, ...props }, ref) => (
  <RadixSelect.Item
    ref={ref}
    className={cn(
      'relative flex cursor-pointer select-none items-center justify-between gap-2 rounded-lg py-1.5 pl-2.5 pr-7 text-xs font-medium text-ink-body outline-none transition data-[highlighted]:bg-canvas-card data-[highlighted]:text-ink data-[state=checked]:bg-primary data-[state=checked]:text-white data-[disabled]:pointer-events-none data-[disabled]:opacity-45 dark:text-gray-200 dark:data-[highlighted]:bg-dark',
      className,
    )}
    {...props}
  >
    <RadixSelect.ItemText>{children}</RadixSelect.ItemText>
    <span className="absolute right-2 flex h-3.5 w-3.5 items-center justify-center">
      <RadixSelect.ItemIndicator>
        <Check size={13} />
      </RadixSelect.ItemIndicator>
    </span>
  </RadixSelect.Item>
))
SelectItem.displayName = 'SelectItem'

export const SelectSeparator = forwardRef<
  ElementRef<typeof RadixSelect.Separator>,
  ComponentPropsWithoutRef<typeof RadixSelect.Separator>
>(({ className, ...props }, ref) => (
  <RadixSelect.Separator
    ref={ref}
    className={cn('my-1 h-px bg-hairline/80 dark:bg-gray-800/80', className)}
    {...props}
  />
))
SelectSeparator.displayName = 'SelectSeparator'
