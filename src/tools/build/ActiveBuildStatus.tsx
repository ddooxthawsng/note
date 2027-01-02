import { useBuildAgent } from './useBuildAgent'
import { useBuildTerminal } from './useBuildTerminal'
import { useBuildCloud } from './useBuildCloud'
import { useBuildRuns } from './useBuildRuns'
import { Loader2, Terminal as TerminalIcon, X } from 'lucide-react'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import { useBuildRuntimeStore } from './buildRuntimeStore'

type Props = Pick<ReturnType<typeof useBuildTerminal>, 'accountSessions' | 'activeLocalRuns' | 'runs'> & {
  onlineAgents: ReturnType<typeof useBuildCloud>['onlineAgents']
  agentHealth: ReturnType<typeof useBuildAgent>['agentHealth']
  handleStopRun: ReturnType<typeof useBuildRuns>['handleStopRun']
}

interface ActiveStatusRow {
  key: string
  runId: string
  title: string
  machineName: string
  isLocal: boolean
  isOwner: boolean
  isCloudSession: boolean
  targetAgentOnline: boolean
}

export function ActiveBuildStatus({
  accountSessions, activeLocalRuns, runs, handleStopRun, onlineAgents, agentHealth,
}: Props) {
  const seenIds = new Set<string>()
  const rows: ActiveStatusRow[] = []

  for (const session of accountSessions) {
    if (!session.runId || seenIds.has(session.runId)) continue
    seenIds.add(session.runId)
    rows.push({
      key: `cloud:${session.runId}`,
      runId: session.runId,
      title: session.title || 'Phiên build đang chạy',
      machineName: session.machineName || 'PC',
      isLocal: false,
      isOwner: Boolean(session.originClientId && session.originClientId === CLIENT_TAB_ID),
      isCloudSession: true,
      targetAgentOnline: onlineAgents.some((a) => a.profileId === session.profileId),
    })
  }

  for (const localRun of activeLocalRuns) {
    const id = localRun.agentRunId || localRun.sessionId
    if (seenIds.has(localRun.sessionId) || seenIds.has(id)) continue
    seenIds.add(localRun.sessionId)
    if (localRun.agentRunId) seenIds.add(localRun.agentRunId)
    rows.push({
      key: `local:${localRun.sessionId}`,
      runId: localRun.sessionId,
      title: localRun.title || 'Phiên build đang chạy',
      machineName: localRun.profile.name || 'PC',
      isLocal: true,
      isOwner: true,
      isCloudSession: false,
      targetAgentOnline: Boolean(agentHealth),
    })
  }

  if (rows.length === 0) return null

  return (
    <div className="space-y-1.5">
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/35 bg-accent/10 px-3 py-2 text-xs text-ink"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Loader2 size={14} className="shrink-0 animate-spin text-accent-text" />
            <span className="truncate font-semibold">{row.title}</span>
            <span className="shrink-0 rounded-full border border-line bg-panel px-2 py-0.5 font-mono text-[10px] text-ink-muted">
              {row.machineName}
            </span>
            {!row.isLocal && !row.isOwner && (
              <span className="hidden shrink-0 rounded-full bg-panel/80 px-2 py-0.5 text-[10px] text-ink-muted sm:inline">
                Đang xem từ phiên khác
              </span>
            )}
            {row.isCloudSession && !row.targetAgentOnline && (
              <span className="shrink-0 rounded-full bg-status-warn-soft px-2 py-0.5 text-[10px] font-medium text-status-warn">
                PC Offline
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => useBuildRuntimeStore.getState().openRunInTerminal(row.runId)}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-accent px-2.5 text-[11px] font-semibold text-accent-ink transition hover:bg-accent-hover"
            >
              <TerminalIcon size={11} />
              Xem Terminal
            </button>
            {row.isCloudSession && !row.targetAgentOnline ? (
              <button
                type="button"
                onClick={() => useBuildRuntimeStore.getState().forceClearAccountSession(row.runId)}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-status-danger/40 bg-status-danger-soft px-2.5 text-[11px] font-semibold text-status-danger transition hover:bg-status-danger/20"
              >
                <X size={11} />
                Giải phóng phiên
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const targetRun = runs.find((r) => r.id === row.runId || r.agentRunId === row.runId)
                  if (targetRun) {
                    void handleStopRun(targetRun)
                  } else if (row.isCloudSession) {
                    useBuildRuntimeStore.getState().forceClearAccountSession(row.runId)
                  }
                }}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-status-danger/40 bg-status-danger-soft px-2.5 text-[11px] font-semibold text-status-danger transition hover:bg-status-danger/20"
              >
                <X size={11} />
                Dừng
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
