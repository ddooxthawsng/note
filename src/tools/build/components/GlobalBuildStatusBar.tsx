import { Loader2, Square, Terminal as TerminalIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/shared/ui'
import { useBuildRuntimeStore } from '../buildRuntimeStore'

export default function GlobalBuildStatusBar() {
  const navigate = useNavigate()
  const accountSessions = useBuildRuntimeStore((s) => s.accountSessions)
  const activeLocalRuns = useBuildRuntimeStore((s) => s.activeLocalRuns)
  const runs = useBuildRuntimeStore((s) => s.runs)
  const openRunInTerminal = useBuildRuntimeStore((s) => s.openRunInTerminal)
  const stopRun = useBuildRuntimeStore((s) => s.stopRun)
  const forceClearAccountSession = useBuildRuntimeStore((s) => s.forceClearAccountSession)

  const runningBuilds = runs.filter((r) => !r.isExec && r.status === 'running')
  const queuedCount = runs.filter((r) => !r.isExec && r.status === 'queued').length

  const activeIds = new Set<string>()
  for (const r of runningBuilds) activeIds.add(r.agentRunId || r.id)
  for (const s of accountSessions) if (s.runId) activeIds.add(s.runId)
  for (const l of activeLocalRuns) activeIds.add(l.agentRunId || l.sessionId)
  const activeCount = activeIds.size

  if (activeCount === 0 && queuedCount === 0) {
    return null
  }

  const primarySession = accountSessions[0] ?? null
  const primaryLocal = activeLocalRuns[0] ?? null
  const primaryBuild =
    runningBuilds[0] ??
    (primarySession ? runs.find((r) => r.id === primarySession.runId || r.agentRunId === primarySession.runId) : undefined) ??
    runs.find((r) => !r.isExec && r.status === 'queued')

  const title =
    primaryBuild?.title || primarySession?.title || primaryLocal?.title || 'Đang chạy build'
  const machineLabel =
    primaryBuild?.remoteLabel || primarySession?.machineName || primaryLocal?.profile.name || 'PC'
  const activeStep = primaryBuild?.steps.find((s) => s.status === 'running')
  const targetRunId = primaryBuild?.id || primarySession?.runId || primaryLocal?.sessionId || null

  const statusLine =
    activeCount > 1
      ? `${activeCount} đang chạy${queuedCount > 0 ? ` · ${queuedCount} chờ` : ''} · ${machineLabel}`
      : activeCount === 0 && queuedCount > 0
        ? `${queuedCount} đang chờ · ${machineLabel}`
        : `${activeStep ? `${activeStep.label} · ` : ''}${machineLabel}`

  const handleOpen = () => {
    if (targetRunId) {
      openRunInTerminal(targetRunId)
    }
    navigate('/tools/build')
  }

  const handleStop = () => {
    if (primaryBuild) {
      const localProfile = activeLocalRuns.find((l) => l.sessionId === primaryBuild.id)?.profile ?? primaryLocal?.profile
      void stopRun(primaryBuild, localProfile)
      return
    }
    if (primarySession) {
      forceClearAccountSession(primarySession.runId)
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 z-40 flex items-center justify-between gap-2.5 rounded-xl border border-line bg-panel px-3 py-2 text-ink shadow-lg sm:left-auto sm:min-w-[320px] sm:max-w-[440px] lg:right-4 lg:bottom-4"
    >
      <button
        type="button"
        onClick={handleOpen}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
          <Loader2 size={14} className="animate-spin" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="truncate text-xs font-semibold text-ink">{title}</p>
            {activeCount > 1 && (
              <span className="shrink-0 rounded-full bg-accent/15 px-1.5 py-0 font-mono text-[10px] font-semibold text-accent-text">
                +{activeCount - 1}
              </span>
            )}
          </div>
          <p className="truncate font-mono text-[11px] text-ink-muted">{statusLine}</p>
        </div>
      </button>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={handleStop}
          className="inline-flex h-7 items-center gap-1 rounded-full border border-status-danger/40 bg-status-danger-soft px-2.5 text-[11px] font-medium text-status-danger transition-colors hover:bg-status-danger/20"
        >
          <Square size={10} />
          Dừng
        </button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={handleOpen}
          className="h-7 rounded-full px-3 text-[11px]"
        >
          <TerminalIcon size={11} />
          Mở Build
        </Button>
      </div>
    </div>
  )
}
