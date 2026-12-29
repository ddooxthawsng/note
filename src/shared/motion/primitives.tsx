import type { ReactNode } from 'react'
import { AnimatePresence, m, useReducedMotion, type HTMLMotionProps } from 'motion/react'
import { DURATION, EASE_EDITORIAL, EASE_OUT, SPRING } from './tokens'

export function RouteStage({
  children,
  className,
  skipInitialAnimation = false,
}: {
  children: ReactNode
  className?: string
  /** Skip entrance animation on first paint so LCP is never delayed. */
  skipInitialAnimation?: boolean
}) {
  return (
    <m.div
      initial={skipInitialAnimation ? false : { opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.fast, ease: EASE_EDITORIAL }}
      className={className}
    >
      {children}
    </m.div>
  )
}

export function EditorialReveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode
  className?: string
  /** Clamped subtle stagger delay (<= 0.08s) to stay LCP-safe. */
  delay?: number
}) {
  const prefersReduced = useReducedMotion()
  const safeDelay = Math.max(0, Math.min(delay, 0.08))

  if (prefersReduced) {
    return <div className={className}>{children}</div>
  }

  return (
    <m.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.fast, delay: safeDelay, ease: EASE_EDITORIAL }}
      className={className}
    >
      {children}
    </m.div>
  )
}

export type PresenceSide = 'right' | 'left' | 'bottom' | 'fade'

const PRESENCE_OFFSET: Record<PresenceSide, { x?: number; y?: number }> = {
  right: { x: 24 },
  left: { x: -24 },
  bottom: { y: 20 },
  fade: {},
}

export function PresencePanel({
  open,
  side = 'right',
  className,
  children,
}: {
  open: boolean
  side?: PresenceSide
  className?: string
  children: ReactNode
}) {
  const offset = PRESENCE_OFFSET[side]
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <m.div
          key="presence-panel"
          initial={{ opacity: 0, ...offset }}
          animate={{ opacity: 1, x: 0, y: 0 }}
          exit={{ opacity: 0, ...offset, transition: { duration: DURATION.overlayOut, ease: EASE_OUT } }}
          transition={side === 'fade' ? { duration: DURATION.fast, ease: EASE_EDITORIAL } : SPRING.drawer}
          className={className}
        >
          {children}
        </m.div>
      ) : null}
    </AnimatePresence>
  )
}

export interface SharedIndicatorProps extends Omit<HTMLMotionProps<'span'>, 'layoutId' | 'transition'> {
  layoutId: string
}

export function SharedIndicator({ layoutId, className, ...props }: SharedIndicatorProps) {
  return (
    <m.span
      layoutId={layoutId}
      transition={SPRING.snappy}
      aria-hidden="true"
      className={className}
      {...props}
    />
  )
}

export function StateCrossfade({
  stateKey,
  className,
  children,
}: {
  stateKey: string
  className?: string
  children: ReactNode
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <m.div
        key={stateKey}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: DURATION.instant, ease: EASE_OUT }}
        className={className}
      >
        {children}
      </m.div>
    </AnimatePresence>
  )
}
