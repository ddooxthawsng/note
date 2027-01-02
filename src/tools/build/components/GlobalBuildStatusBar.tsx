import { Loader2, Square, Terminal as TerminalIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/shared/ui'
import { useBuildRuntimeStore } from '../buildRuntimeStore'

export default function GlobalBuildStatusBar() {
  const navigate = useNavigate()
  const accountSession = useBuildRuntimeStore((s) => s.accountSession)
  const activeLocalRun = useBuildRuntimeStore((s) => s.activeLocalRun)
  const runs = useBuildRuntimeStore((s) => s.runs)
  const openRunInTerminal = useBuildRuntimeStore((s) => s.openRunInTerminal)
  const stopRun = useBuildRuntimeStore((s) => s.stopRun)
  const forceClearAccountSession = useBuildRuntimeStore((s) => s.forceClearAccountSession)

  const runningBuild =
    runs.find((r) => !r.isExec && r.status === 'running') ??
    (accountSession ? runs.find((r) => r.id === accountSession.runId) : undefined)

  if (!accountSession && !activeLocalRun && !runningBuild) {
    return null
  }

  const title =
    runningBuild?.title || accountSession?.title || activeLocalRun?.title || 'Đang chạy build'
  const machineLabel =
    runningBuild?.remoteLabel || accountSession?.machineName || activeLocalRun?.profile.name || 'PC'
  const activeStep = runningBuild?.steps.find((s) => s.status === 'running')
  const targetRunId = runningBuild?.id || accountSession?.runId || activeLocalRun?.sessionId || null

  const handleOpen = () => {
    if (targetRunId) {
      openRunInTerminal(targetRunId)
    }
    navigate('/tools/build')
  }

  const handleStop = () => {
    if (runningBuild) {
      void stopRun(runningBuild, activeLocalRun?.profile)
      return
    }
    if (accountSession) {
      forceClearAccountSession()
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
          <p className="truncate text-xs font-semibold text-ink">{title}</p>
          <p className="truncate font-mono text-[11px] text-ink-muted">
            {activeStep ? `${activeStep.label} · ` : ''}
            {machineLabel}
          </p>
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
