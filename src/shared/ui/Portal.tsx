import type { ComponentPropsWithoutRef } from 'react'
import { Portal as RadixPortal } from 'radix-ui'

export type PortalProps = ComponentPropsWithoutRef<typeof RadixPortal.Root>

export function Portal({ container, children, ...props }: PortalProps) {
  return (
    <RadixPortal.Root container={container} {...props}>
      {children}
    </RadixPortal.Root>
  )
}
