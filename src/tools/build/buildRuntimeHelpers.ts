import type { AccountBuildSession } from './buildHubSocket.ts'
import type { TerminalRunSession } from './components/AnsiTerminalPanel.tsx'

export interface BuildUnloadCheckInput {
  hasActiveBuild: boolean
  hasActiveLocalRun: boolean
  sessionOriginClientId?: string | null
  currentClientTabId: string
  webClientCount: number
}

/**
 * Q2 = B: Warn before closing/reloading (and stop on pagehide) if this tab owns
 * the active build OR is the sole remaining open web tab for the account.
 * Secondary observer tabs close silently without interrupting the build.
 */
export function shouldWarnOnBuildUnload(input: BuildUnloadCheckInput): boolean {
  if (!input.hasActiveBuild) return false
  if (input.hasActiveLocalRun) return true
  if (input.sessionOriginClientId && input.sessionOriginClientId === input.currentClientTabId) {
    return true
  }
  return input.webClientCount <= 1
}

export interface BuildTransportInput {
  selectedRemoteProfileId?: string | null
  activeProfileId?: string | null
  agentCloudProfileId?: string | null
  onlineAgentIds: Iterable<string>
  hubConnected: boolean
  hasLocalAgentHealth: boolean
}

export type BuildTransportDecision =
  | { mode: 'cloud'; profileId: string }
  | { mode: 'local' }
  | { mode: 'none' }

/**
 * Route builds through Cloud Hub whenever a matching agent profile is online on
 * the Hub so Durable Object enforces the single-session lock across all browsers
 * and devices. Fall back to direct Local HTTP only when offline / unpaired.
 */
export function resolveBuildTransport(input: BuildTransportInput): BuildTransportDecision {
  const onlineSet = input.onlineAgentIds instanceof Set
    ? input.onlineAgentIds
    : new Set(input.onlineAgentIds)

  if (input.hubConnected) {
    if (input.selectedRemoteProfileId && onlineSet.has(input.selectedRemoteProfileId)) {
      return { mode: 'cloud', profileId: input.selectedRemoteProfileId }
    }
    if (input.agentCloudProfileId && onlineSet.has(input.agentCloudProfileId)) {
      return { mode: 'cloud', profileId: input.agentCloudProfileId }
    }
    if (input.activeProfileId && onlineSet.has(input.activeProfileId)) {
      return { mode: 'cloud', profileId: input.activeProfileId }
    }
  }

  if (input.hasLocalAgentHealth) {
    return { mode: 'local' }
  }
  return { mode: 'none' }
}

/**
 * Q1 = A & Q3 = A: Returns true when an account-wide build (non-exec) is active.
 * Quick commands (exec) do NOT block new builds.
 */
export function isBuildBusyState(input: {
  accountSession: AccountBuildSession | null
  hasActiveLocalRun: boolean
  runs: ReadonlyArray<Pick<TerminalRunSession, 'status' | 'isExec'>>
  now?: number
}): boolean {
  const now = input.now ?? Date.now()
  if (input.hasActiveLocalRun) return true
  if (input.accountSession && input.accountSession.expiresAt > now) {
    return true
  }
  return input.runs.some((r) => !r.isExec && r.status === 'running')
}

export function createPlaceholderObserverRun(opts: {
  runId: string
  title?: string
  cwd?: string
  machineName?: string
  startedAt?: number
  steps?: TerminalRunSession['steps']
}): TerminalRunSession {
  const machineLabel = opts.machineName || 'PC Remote'
  return {
    id: opts.runId,
    agentRunId: opts.runId,
    title: opts.title || `Remote · ${machineLabel}`,
    cwd: opts.cwd || '',
    status: 'running',
    startedAt: opts.startedAt || Date.now(),
    lines: [],
    steps: opts.steps ?? [],
    isObserver: true,
    remoteLabel: machineLabel,
  }
}
