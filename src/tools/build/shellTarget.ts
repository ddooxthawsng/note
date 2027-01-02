import type { CloudShellCommand, ShellCommandPodTarget } from './buildApiClient'

export function resolveShellTarget(
  saved: CloudShellCommand | undefined,
  mode: 'pc' | 'pod',
  pod: ShellCommandPodTarget,
): { mode: 'pc' | 'pod'; pod: ShellCommandPodTarget } {
  if (!saved) return { mode, pod }
  const target = saved.meta?.podTarget
  return {
    mode: saved.meta?.targetMode === 'pod' ? 'pod' : 'pc',
    pod: target ? { selectionMode: 'workload', ...target } : pod,
  }
}
