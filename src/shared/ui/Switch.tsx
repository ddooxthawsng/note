import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import { Switch as RadixSwitch } from 'radix-ui'
import { cn } from '@/shared/utils/cn'

export const Switch = forwardRef<
  ElementRef<typeof RadixSwitch.Root>,
  ComponentPropsWithoutRef<typeof RadixSwitch.Root>
>(({ className, ...props }, ref) => (
  <RadixSwitch.Root
    ref={ref}
    className={cn(
      'peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-line-strong transition-colors duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-in-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-accent',
      className,
    )}
    {...props}
  >
    <RadixSwitch.Thumb className="pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm ring-0 transition-transform duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-editorial)] data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0" />
  </RadixSwitch.Root>
))
Switch.displayName = 'Switch'
