import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from 'react'
import { DropdownMenu as RadixDropdownMenu } from 'radix-ui'
import { Check, ChevronRight } from 'lucide-react'
import { cn } from '@/shared/utils/cn'

export const DropdownMenu = RadixDropdownMenu.Root
export const DropdownMenuTrigger = RadixDropdownMenu.Trigger
export const DropdownMenuGroup = RadixDropdownMenu.Group
export const DropdownMenuPortal = RadixDropdownMenu.Portal
export const DropdownMenuSub = RadixDropdownMenu.Sub

export const DropdownMenuContent = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Content>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content>
>(({ className, sideOffset = 6, collisionPadding = 8, ...props }, ref) => (
  <RadixDropdownMenu.Portal>
    <RadixDropdownMenu.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        'z-[70] max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[180px] overflow-y-auto rounded-xl border border-hairline bg-canvas/95 p-1.5 text-ink shadow-xl backdrop-blur-xl outline-none animate-fade-in dark:border-gray-800 dark:bg-dark-elevated/95 dark:text-gray-100',
        className,
      )}
      {...props}
    />
  </RadixDropdownMenu.Portal>
))
DropdownMenuContent.displayName = 'DropdownMenuContent'

export const DropdownMenuItem = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Item>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item> & { inset?: boolean }
>(({ className, inset, ...props }, ref) => (
  <RadixDropdownMenu.Item
    ref={ref}
    className={cn(
      'relative flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-xs sm:text-sm font-medium text-ink-body outline-none transition hover:bg-canvas-card hover:text-ink data-[highlighted]:bg-canvas-card data-[highlighted]:text-ink data-[disabled]:pointer-events-none data-[disabled]:opacity-50 dark:text-gray-200 dark:hover:bg-dark dark:data-[highlighted]:bg-dark',
      inset && 'pl-8',
      className,
    )}
    {...props}
  />
))
DropdownMenuItem.displayName = 'DropdownMenuItem'

export const DropdownMenuCheckboxItem = forwardRef<
  ElementRef<typeof RadixDropdownMenu.CheckboxItem>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.CheckboxItem>
>(({ className, children, checked, ...props }, ref) => (
  <RadixDropdownMenu.CheckboxItem
    ref={ref}
    checked={checked}
    className={cn(
      'relative flex cursor-pointer select-none items-center rounded-lg py-1.5 pl-8 pr-2.5 text-xs sm:text-sm font-medium text-ink-body outline-none transition data-[highlighted]:bg-canvas-card data-[highlighted]:text-ink data-[disabled]:pointer-events-none data-[disabled]:opacity-50 dark:text-gray-200 dark:data-[highlighted]:bg-dark',
      className,
    )}
    {...props}
  >
    <span className="absolute left-2 flex h-4 w-4 items-center justify-center">
      <RadixDropdownMenu.ItemIndicator>
        <Check size={14} className="text-primary" />
      </RadixDropdownMenu.ItemIndicator>
    </span>
    {children}
  </RadixDropdownMenu.CheckboxItem>
))
DropdownMenuCheckboxItem.displayName = 'DropdownMenuCheckboxItem'

export const DropdownMenuLabel = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Label>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Label>
>(({ className, ...props }, ref) => (
  <RadixDropdownMenu.Label
    ref={ref}
    className={cn(
      'px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted',
      className,
    )}
    {...props}
  />
))
DropdownMenuLabel.displayName = 'DropdownMenuLabel'

export const DropdownMenuSeparator = forwardRef<
  ElementRef<typeof RadixDropdownMenu.Separator>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.Separator>
>(({ className, ...props }, ref) => (
  <RadixDropdownMenu.Separator
    ref={ref}
    className={cn('my-1 h-px bg-hairline/80 dark:bg-gray-800/80', className)}
    {...props}
  />
))
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator'

export const DropdownMenuSubTrigger = forwardRef<
  ElementRef<typeof RadixDropdownMenu.SubTrigger>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.SubTrigger>
>(({ className, children, ...props }, ref) => (
  <RadixDropdownMenu.SubTrigger
    ref={ref}
    className={cn(
      'flex cursor-pointer select-none items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs sm:text-sm font-medium text-ink-body outline-none transition data-[highlighted]:bg-canvas-card data-[state=open]:bg-canvas-card dark:text-gray-200 dark:data-[highlighted]:bg-dark dark:data-[state=open]:bg-dark',
      className,
    )}
    {...props}
  >
    <span className="flex min-w-0 items-center gap-2">{children}</span>
    <ChevronRight size={14} className="shrink-0 text-ink-muted" />
  </RadixDropdownMenu.SubTrigger>
))
DropdownMenuSubTrigger.displayName = 'DropdownMenuSubTrigger'

export const DropdownMenuSubContent = forwardRef<
  ElementRef<typeof RadixDropdownMenu.SubContent>,
  ComponentPropsWithoutRef<typeof RadixDropdownMenu.SubContent>
>(({ className, sideOffset = 6, collisionPadding = 8, ...props }, ref) => (
  <RadixDropdownMenu.Portal>
    <RadixDropdownMenu.SubContent
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        'z-[70] min-w-[170px] overflow-hidden rounded-xl border border-hairline bg-canvas/95 p-1 text-ink shadow-xl backdrop-blur-xl outline-none animate-fade-in dark:border-gray-800 dark:bg-dark-elevated/95 dark:text-gray-100',
        className,
      )}
      {...props}
    />
  </RadixDropdownMenu.Portal>
))
DropdownMenuSubContent.displayName = 'DropdownMenuSubContent'
