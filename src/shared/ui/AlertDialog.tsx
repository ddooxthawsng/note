import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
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
        <RadixAlertDialog.Portal>
          <RadixAlertDialog.Overlay className="fixed inset-0 z-[90] bg-black/45 backdrop-blur-[2px] animate-fade-in" />
          <RadixAlertDialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-1/2 z-[90] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl border border-line bg-panel p-5 text-ink shadow-overlay outline-none animate-fade-in"
          >
            <div className="flex flex-col gap-1.5">
              <RadixAlertDialog.Title className="text-base font-semibold tracking-tight text-ink">
                {request.title}
              </RadixAlertDialog.Title>
              {request.text ? (
                <RadixAlertDialog.Description className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink-body">
                  {request.text}
                </RadixAlertDialog.Description>
              ) : null}
            </div>
            <div className="mt-1 flex items-center justify-end gap-2">
              <RadixAlertDialog.Cancel
                onClick={() => resolveActiveDialog(false)}
                className={cn(buttonVariants({ variant: 'secondary', size: 'md' }))}
              >
                Cancel
              </RadixAlertDialog.Cancel>
              <RadixAlertDialog.Action
                onClick={() => resolveActiveDialog(true)}
                className={cn(buttonVariants({ variant: 'primary', size: 'md' }))}
              >
                {request.confirmText}
              </RadixAlertDialog.Action>
            </div>
          </RadixAlertDialog.Content>
        </RadixAlertDialog.Portal>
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
