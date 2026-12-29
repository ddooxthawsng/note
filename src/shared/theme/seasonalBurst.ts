export const BURST_EVENT_NAME = 'seasonal:burst'

/** Trigger an interactive burst of seasonal particles (snow sparkles, fireworks, petals). */
export function triggerSeasonalBurst(x?: number, y?: number): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent(BURST_EVENT_NAME, {
      detail: {
        x: typeof x === 'number' ? x : window.innerWidth * 0.5,
        y: typeof y === 'number' ? y : window.innerHeight * 0.34,
      },
    }),
  )
}
