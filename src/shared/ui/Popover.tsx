import {
  forwardRef,
  useRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type ReactNode,
} from 'react'
import { Popover as RadixPopover } from 'radix-ui'
import { cn } from '@/shared/utils/cn'

export const Popover = RadixPopover.Root
export const PopoverTrigger = RadixPopover.Trigger
export const PopoverAnchor = RadixPopover.Anchor
export const PopoverClose = RadixPopover.Close

export const PopoverContent = forwardRef<
  ElementRef<typeof RadixPopover.Content>,
  ComponentPropsWithoutRef<typeof RadixPopover.Content>
>(({ className, align = 'center', sideOffset = 6, collisionPadding = 8, ...props }, ref) => (
  <RadixPopover.Portal>
    <RadixPopover.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        'z-[70] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border border-hairline bg-canvas/95 p-3 text-ink shadow-xl backdrop-blur-xl outline-none animate-fade-in dark:border-gray-800 dark:bg-dark-elevated/95 dark:text-gray-100',
        className,
      )}
      {...props}
    />
  </RadixPopover.Portal>
))
PopoverContent.displayName = 'PopoverContent'

interface Measurable {
  getBoundingClientRect: () => DOMRect
}

export interface FloatingPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  anchorEl?: HTMLElement | null
  point?: { x: number; y: number } | null
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  className?: string
  modal?: boolean
  children: ReactNode
}

export function FloatingPopover({
  open,
  onOpenChange,
  anchorEl,
  point,
  side = 'bottom',
  align = 'start',
  sideOffset = 4,
  className,
  modal = false,
  children,
}: FloatingPopoverProps) {
  const virtualRef = useRef<Measurable>({
    getBoundingClientRect: () => new DOMRect(0, 0, 0, 0),
  })

  if (anchorEl) {
    virtualRef.current = anchorEl
  } else if (point) {
    const px = point.x
    const py = point.y
    virtualRef.current = {
      getBoundingClientRect: () => new DOMRect(px, py, 0, 0),
    }
  }

  if (!open || (!anchorEl && !point)) return null

  return (
    <Popover open={open} onOpenChange={onOpenChange} modal={modal}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={cn('p-1.5', className)}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          const target = e.target as Node | null
          if (anchorEl && target && anchorEl.contains(target)) {
            e.preventDefault()
          }
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
