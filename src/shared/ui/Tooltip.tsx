import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import { Tooltip as RadixTooltip } from 'radix-ui'
import { cn } from '@/shared/utils/cn'

export const TooltipProvider = RadixTooltip.Provider
export const Tooltip = RadixTooltip.Root
export const TooltipTrigger = RadixTooltip.Trigger

export const TooltipContent = forwardRef<
  ElementRef<typeof RadixTooltip.Content>,
  ComponentPropsWithoutRef<typeof RadixTooltip.Content>
>(({ className, sideOffset = 6, collisionPadding = 8, ...props }, ref) => (
  <RadixTooltip.Portal>
    <RadixTooltip.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        'z-[80] max-w-xs rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink shadow-lg animate-fade-in dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
        className,
      )}
      {...props}
    />
  </RadixTooltip.Portal>
))
TooltipContent.displayName = 'TooltipContent'
