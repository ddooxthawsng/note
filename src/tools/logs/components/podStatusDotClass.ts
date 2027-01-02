import {
  isUnhealthyPod
} from '../k8sPickerHistory'
import type { K8sPodSummary } from '../types'

export function podStatusDotClass(matchedPods: K8sPodSummary[]): string {
  if (matchedPods.length === 0) return 'bg-gray-400/60'
  const hasCritical = matchedPods.some((p) => {
    const r = (p.statusReason || '').toLowerCase()
    return r.includes('oom') || r.includes('crash') || r.includes('error') || r.includes('pull')
  })
  if (hasCritical) return 'bg-red-500'
  if (matchedPods.some((p) => isUnhealthyPod(p))) return 'bg-amber-500'
  return 'bg-emerald-500'
}
