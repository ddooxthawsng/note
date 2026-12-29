import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type FormEvent,
  type HTMLAttributes,
} from 'react'
import { AlertDialog as RadixAlertDialog } from 'radix-ui'
import { cn } from '@/shared/utils/cn'
import { buttonVariants } from './Button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './Dialog'
import { Input } from './Input'
import {
  resolveActiveDialog,
  subscribeDialogRequest,
  type DialogRequest,
} from '@/shared/utils/dialog'

export const AlertDialog = RadixAlertDialog.Root
export const AlertDialogTrigger = RadixAlertDialog.Trigger
export const AlertDialogPortal = RadixAlertDialog.Portal

export const AlertDialogOverlay = forwardRef<
  ElementRef<typeof RadixAlertDialog.Overlay>,
  ComponentPropsWithoutRef<typeof RadixAlertDialog.Overlay>
>(({ className, ...props }, ref) => (
  <RadixAlertDialog.Overlay
    ref={ref}
    className={cn(
      'fixed inset-0 z-[90] bg-black/55 backdrop-blur-sm animate-fade-in',
      className,
    )}
    {...props}
  />
))
AlertDialogOverlay.displayName = 'AlertDialogOverlay'

export const AlertDialogContent = forwardRef<
  ElementRef<typeof RadixAlertDialog.Content>,
  ComponentPropsWithoutRef<typeof RadixAlertDialog.Content>
>(({ className, 'aria-describedby': ariaDescribedBy, ...props }, ref) => (
  <AlertDialogPortal>
    <AlertDialogOverlay />
    <RadixAlertDialog.Content
      ref={ref}
      aria-describedby={ariaDescribedBy}
      className={cn(
        'fixed left-1/2 top-1/2 z-[90] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-2xl border border-hairline bg-canvas p-6 text-ink shadow-2xl outline-none animate-fade-in dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-100',
        className,
      )}
      {...props}
    />
  </AlertDialogPortal>
))
AlertDialogContent.displayName = 'AlertDialogContent'

export function AlertDialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex flex-col gap-1.5', className)} {...props} />
}

export const AlertDialogTitle = forwardRef<
  ElementRef<typeof RadixAlertDialog.Title>,
  ComponentPropsWithoutRef<typeof RadixAlertDialog.Title>
>(({ className, ...props }, ref) => (
  <RadixAlertDialog.Title
    ref={ref}
    className={cn('font-serif text-xl font-normal text-ink dark:text-gray-100', className)}
    {...props}
  />
))
AlertDialogTitle.displayName = 'AlertDialogTitle'

export const AlertDialogDescription = forwardRef<
  ElementRef<typeof RadixAlertDialog.Description>,
  ComponentPropsWithoutRef<typeof RadixAlertDialog.Description>
>(({ className, ...props }, ref) => (
  <RadixAlertDialog.Description
    ref={ref}
    className={cn('whitespace-pre-wrap text-sm text-ink-body dark:text-gray-300', className)}
    {...props}
  />
))
AlertDialogDescription.displayName = 'AlertDialogDescription'

export function AlertDialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-1 flex items-center justify-end gap-2', className)} {...props} />
}

export const AlertDialogAction = forwardRef<
  ElementRef<typeof RadixAlertDialog.Action>,
  ComponentPropsWithoutRef<typeof RadixAlertDialog.Action>
>(({ className, ...props }, ref) => (
  <RadixAlertDialog.Action
    ref={ref}
    className={cn(buttonVariants({ variant: 'primary', size: 'md' }), className)}
    {...props}
  />
))
AlertDialogAction.displayName = 'AlertDialogAction'

export const AlertDialogCancel = forwardRef<
  ElementRef<typeof RadixAlertDialog.Cancel>,
  ComponentPropsWithoutRef<typeof RadixAlertDialog.Cancel>
>(({ className, ...props }, ref) => (
  <RadixAlertDialog.Cancel
    ref={ref}
    className={cn(buttonVariants({ variant: 'secondary', size: 'md' }), className)}
    {...props}
  />
))
AlertDialogCancel.displayName = 'AlertDialogCancel'

/**
 * Global host mounted once in App.tsx to serve imperative confirmDialog() / promptDialog()
 * calls via Radix AlertDialog / Dialog at z-[90].
 */
export function GlobalDialogHost() {
  const [request, setRequest] = useState<DialogRequest | null>(null)
  const [promptValue, setPromptValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => subscribeDialogRequest(setRequest), [])

  useEffect(() => {
    if (request?.kind === 'prompt') {
      setPromptValue(request.defaultValue)
      const raf = window.requestAnimationFrame(() => {
        inputRef.current?.focus()
        inputRef.current?.select()
      })
      return () => window.cancelAnimationFrame(raf)
    }
  }, [request])

  if (!request) return null

  if (request.kind === 'confirm') {
    return (
      <AlertDialog
        open
        onOpenChange={(open) => {
          if (!open) resolveActiveDialog(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{request.title}</AlertDialogTitle>
            {request.text ? (
              <AlertDialogDescription>{request.text}</AlertDialogDescription>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => resolveActiveDialog(false)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction onClick={() => resolveActiveDialog(true)}>
              {request.confirmText}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    )
  }

  function handlePromptSubmit(e: FormEvent) {
    e.preventDefault()
    resolveActiveDialog(promptValue)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) resolveActiveDialog(null)
      }}
    >
      <DialogContent size="md" hideCloseButton zIndexClass="z-[90]">
        <form onSubmit={handlePromptSubmit} className="flex flex-col">
          <DialogHeader>
            <DialogTitle>{request.title}</DialogTitle>
          </DialogHeader>
          <div className="p-5">
            <Input
              ref={inputRef}
              value={promptValue}
              onChange={(e) => setPromptValue(e.target.value)}
              placeholder={request.placeholder}
            />
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => resolveActiveDialog(null)}
              className={buttonVariants({ variant: 'secondary', size: 'md' })}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={buttonVariants({ variant: 'primary', size: 'md' })}
            >
              Submit
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
