import {
  type K8sEnvConfig
} from '../localBuildAgentClient'
import {
  type K8sDriftItem
} from '../k8sVersionCheck'


export function makeItemKey(item: K8sDriftItem): string {
  return `${item.projectId}::${item.envId}::${item.varKey}`
}

export function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      hour12: false,
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return String(ts)
  }
}

export function isVersionOlder(current: string, target: string): boolean {
  const pa = current.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = target.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return true
    if (na > nb) return false
  }
  return false
}

export function hasEnvSource(cfg?: K8sEnvConfig): boolean {
  if (!cfg) return false
  return Boolean((cfg.fileContent || '').trim() || (cfg.path || '').trim())
}

export function getBaseName(input: string): string {
  const cleaned = input.trim().replace(/[\\/]+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}
