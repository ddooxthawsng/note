import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type HTMLAttributes,
} from 'react'
import { Dialog as RadixDialog } from 'radix-ui'
import { X } from 'lucide-react'
import { cn } from '@/shared/utils/cn'

export const Sheet = RadixDialog.Root
export const SheetTrigger = RadixDialog.Trigger
export const SheetClose = RadixDialog.Close
export const SheetPortal = RadixDialog.Portal

export const SheetOverlay = forwardRef<
  ElementRef<typeof RadixDialog.Overlay>,
  ComponentPropsWithoutRef<typeof RadixDialog.Overlay> & { zIndexClass?: string }
>(({ className, zIndexClass = 'z-[60]', ...props }, ref) => (
  <RadixDialog.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 bg-black/50 backdrop-blur-sm animate-fade-in',
      zIndexClass,
      className,
    )}
    {...props}
  />
))
SheetOverlay.displayName = 'SheetOverlay'

export type SheetSide = 'right' | 'left' | 'bottom'

export interface SheetContentProps
  extends ComponentPropsWithoutRef<typeof RadixDialog.Content> {
  side?: SheetSide
  /** On mobile (<sm), render a bottom sheet; on sm+, render a right-side drawer. */
  responsiveBottom?: boolean
  hideCloseButton?: boolean
  overlayClassName?: string
  zIndexClass?: string
}

const SHEET_SIDE_CLASS: Record<SheetSide, string> = {
  right: 'inset-y-0 right-0 h-[100dvh] w-full max-w-[440px] border-l pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
  left: 'inset-y-0 left-0 h-[100dvh] w-72 max-w-[85vw] border-r pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
  bottom:
    'inset-x-0 bottom-0 max-h-[85dvh] w-full rounded-t-2xl border-t pb-[env(safe-area-inset-bottom)]',
}

export const SheetContent = forwardRef<
  ElementRef<typeof RadixDialog.Content>,
  SheetContentProps
>(
  (
    {
      className,
      children,
      side = 'right',
      responsiveBottom = false,
      hideCloseButton = false,
      overlayClassName,
      zIndexClass = 'z-[60]',
      'aria-describedby': ariaDescribedBy,
      ...props
    },
    ref,
  ) => (
    <SheetPortal>
      <SheetOverlay zIndexClass={zIndexClass} className={overlayClassName} />
      <RadixDialog.Content
        ref={ref}
        aria-describedby={ariaDescribedBy}
        className={cn(
          'fixed flex flex-col overflow-hidden border-hairline bg-canvas text-ink shadow-2xl outline-none animate-fade-in dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-100',
          zIndexClass,
          responsiveBottom
            ? 'inset-x-0 bottom-0 max-h-[85dvh] w-full rounded-t-2xl border-t pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:inset-y-0 sm:right-0 sm:h-[100dvh] sm:max-h-[100dvh] sm:w-[420px] sm:rounded-none sm:border-l sm:border-t-0 sm:pt-[env(safe-area-inset-top)] sm:pb-[env(safe-area-inset-bottom)]'
            : SHEET_SIDE_CLASS[side],
          className,
        )}
        {...props}
      >
        {children}
        {!hideCloseButton && (
          <RadixDialog.Close
            aria-label="Đóng"
            className="absolute right-3 top-[calc(0.75rem+env(safe-area-inset-top))] inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
          >
            <X size={17} />
          </RadixDialog.Close>
        )}
      </RadixDialog.Content>
    </SheetPortal>
  ),
)
SheetContent.displayName = 'SheetContent'

export function SheetHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-between gap-2 border-b border-hairline px-4 py-3 dark:border-gray-800',
        className,
      )}
      {...props}
    />
  )
}

export const SheetTitle = forwardRef<
  ElementRef<typeof RadixDialog.Title>,
  ComponentPropsWithoutRef<typeof RadixDialog.Title>
>(({ className, ...props }, ref) => (
  <RadixDialog.Title
    ref={ref}
    className={cn('text-sm font-semibold text-ink dark:text-gray-100', className)}
    {...props}
  />
))
SheetTitle.displayName = 'SheetTitle'

export const SheetDescription = forwardRef<
  ElementRef<typeof RadixDialog.Description>,
  ComponentPropsWithoutRef<typeof RadixDialog.Description>
>(({ className, ...props }, ref) => (
  <RadixDialog.Description
    ref={ref}
    className={cn('text-xs text-ink-muted', className)}
    {...props}
  />
))
SheetDescription.displayName = 'SheetDescription'

export function SheetFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-end gap-2 border-t border-hairline bg-canvas-soft/60 px-4 py-3 dark:border-gray-800 dark:bg-dark/40',
        className,
      )}
      {...props}
    />
  )
}
