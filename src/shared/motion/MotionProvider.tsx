import type { ReactNode } from 'react'
import { LazyMotion, MotionConfig } from 'motion/react'

const loadMotionFeatures = () => import('./motionFeatures').then((mod) => mod.domMax)

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  )
}
