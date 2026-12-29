export const EASE_OUT = [0.22, 1, 0.36, 1] as const
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const
export const EASE_EDITORIAL = [0.19, 1, 0.22, 1] as const

/** Backward-compatible aliases */
export const EASE_OUT_EXPO = EASE_EDITORIAL
export const EASE_OUT_FAST = EASE_OUT

export const DURATION = {
  instant: 0.1,
  fast: 0.2,
  state: 0.2,
  base: 0.35,
  overlayIn: 0.22,
  overlayOut: 0.14,
} as const

export const SPRING = {
  snappy: { type: 'spring' as const, stiffness: 520, damping: 42, mass: 0.7 },
  drawer: { type: 'spring' as const, stiffness: 400, damping: 38, mass: 0.85 },
  reorder: { type: 'spring' as const, stiffness: 480, damping: 40, mass: 0.75 },
  dragPickup: { type: 'spring' as const, stiffness: 560, damping: 32, mass: 0.6 },
  dragDrop: { type: 'spring' as const, stiffness: 460, damping: 28, mass: 0.72 },
} as const
