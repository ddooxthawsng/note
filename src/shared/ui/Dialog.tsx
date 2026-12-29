import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type HTMLAttributes,
} from 'react'
import { Dialog as RadixDialog } from 'radix-ui'
import { X } from 'lucide-react'
import { cn } from '@/shared/utils/cn'

export const Dialog = RadixDialog.Root
export const DialogTrigger = RadixDialog.Trigger
export const DialogPortal = RadixDialog.Portal
export const DialogClose = RadixDialog.Close

export interface DialogOverlayProps
  extends ComponentPropsWithoutRef<typeof RadixDialog.Overlay> {
  zIndexClass?: string
}

export const DialogOverlay = forwardRef<
  ElementRef<typeof RadixDialog.Overlay>,
  DialogOverlayProps
>(({ className, zIndexClass = 'z-[60]', ...props }, ref) => (
  <RadixDialog.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 bg-black/55 backdrop-blur-sm animate-fade-in',
      zIndexClass,
      className,
    )}
    {...props}
  />
))
DialogOverlay.displayName = 'DialogOverlay'

const DIALOG_SIZE_CLASS = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
  full: 'max-w-[calc(100vw-1rem)] sm:max-w-[calc(100vw-2rem)]',
} as const

export type DialogSize = keyof typeof DIALOG_SIZE_CLASS

export interface DialogContentProps
  extends ComponentPropsWithoutRef<typeof RadixDialog.Content> {
  size?: DialogSize
  hideCloseButton?: boolean
  overlayClassName?: string
  zIndexClass?: string
}

export const DialogContent = forwardRef<
  ElementRef<typeof RadixDialog.Content>,
  DialogContentProps
>(
  (
    {
      className,
      children,
      size = 'lg',
      hideCloseButton = false,
      overlayClassName,
      zIndexClass = 'z-[60]',
      'aria-describedby': ariaDescribedBy,
      ...props
    },
    ref,
  ) => (
    <DialogPortal>
      <DialogOverlay zIndexClass={zIndexClass} className={overlayClassName} />
      <RadixDialog.Content
        ref={ref}
        aria-describedby={ariaDescribedBy}
        className={cn(
          'fixed left-1/2 top-1/2 flex max-h-[90dvh] w-[calc(100%-1.5rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas text-ink shadow-2xl outline-none animate-fade-in sm:w-[calc(100%-2.5rem)] dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-100',
          zIndexClass,
          DIALOG_SIZE_CLASS[size],
          className,
        )}
        {...props}
      >
        {children}
        {!hideCloseButton && (
          <RadixDialog.Close
            aria-label="Đóng"
            className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
          >
            <X size={17} />
          </RadixDialog.Close>
        )}
      </RadixDialog.Content>
    </DialogPortal>
  ),
)
DialogContent.displayName = 'DialogContent'

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex shrink-0 flex-col gap-1 border-b border-hairline px-5 py-3.5 dark:border-gray-800',
        className,
      )}
      {...props}
    />
  )
}

export const DialogTitle = forwardRef<
  ElementRef<typeof RadixDialog.Title>,
  ComponentPropsWithoutRef<typeof RadixDialog.Title>
>(({ className, ...props }, ref) => (
  <RadixDialog.Title
    ref={ref}
    className={cn('font-serif text-xl font-normal text-ink dark:text-gray-100', className)}
    {...props}
  />
))
DialogTitle.displayName = 'DialogTitle'

export const DialogDescription = forwardRef<
  ElementRef<typeof RadixDialog.Description>,
  ComponentPropsWithoutRef<typeof RadixDialog.Description>
>(({ className, ...props }, ref) => (
  <RadixDialog.Description
    ref={ref}
    className={cn('text-xs text-ink-muted', className)}
    {...props}
  />
))
DialogDescription.displayName = 'DialogDescription'

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-canvas-soft/60 px-5 py-3 dark:border-gray-800 dark:bg-dark/40',
        className,
      )}
      {...props}
    />
  )
}
