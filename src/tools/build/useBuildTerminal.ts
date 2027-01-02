import { useMemo } from 'react'
import { useBuildRuntimeStore } from './buildRuntimeStore'

export function useBuildTerminal() {
  const hubConnected = useBuildRuntimeStore((s) => s.hubConnected)
  const accountSessions = useBuildRuntimeStore((s) => s.accountSessions)
  const activeLocalRuns = useBuildRuntimeStore((s) => s.activeLocalRuns)
  const runs = useBuildRuntimeStore((s) => s.runs)
  const setRuns = useBuildRuntimeStore((s) => s.setRuns)
  const activeRunId = useBuildRuntimeStore((s) => s.activeRunId)
  const setActiveRunId = useBuildRuntimeStore((s) => s.setActiveRunId)
  const terminalOpen = useBuildRuntimeStore((s) => s.terminalOpen)
  const setTerminalOpen = useBuildRuntimeStore((s) => s.setTerminalOpen)
  const terminalCollapsed = useBuildRuntimeStore((s) => s.terminalCollapsed)
  const setTerminalCollapsed = useBuildRuntimeStore((s) => s.setTerminalCollapsed)

  const runningCount = useMemo(() => runs.filter((r) => r.status === 'running').length, [runs])
  const queuedCount = useMemo(() => runs.filter((r) => r.status === 'queued').length, [runs])
  const runningTitles = useMemo(
    () => runs.filter((r) => r.status === 'running').map((r) => r.title),
    [runs],
  )
  const queuedTitles = useMemo(
    () => runs.filter((r) => r.status === 'queued').map((r) => r.title),
    [runs],
  )

  return {
    hubConnected, runningCount, queuedCount, setTerminalOpen, terminalOpen,
    setTerminalCollapsed, accountSessions, activeLocalRuns, runs, runningTitles, queuedTitles,
    activeRunId, setActiveRunId, setRuns, terminalCollapsed,
  }
}
