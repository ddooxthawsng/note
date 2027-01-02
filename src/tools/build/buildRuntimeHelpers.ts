import type { AccountBuildSession } from './buildHubSocket.ts'
import type { TerminalRunSession } from './components/AnsiTerminalPanel.tsx'

export interface BuildUnloadCheckInput {
  hasActiveBuild: boolean
  hasActiveLocalRun: boolean
  ownsAnyActiveSession: boolean
  webClientCount: number
}

/**
 * Q2 = B: Warn before closing/reloading (and stop on pagehide) if this tab owns
 * any active/queued build OR is the sole remaining open web tab for the account.
 * Secondary observer tabs close silently without interrupting active builds.
 */
export function shouldWarnOnBuildUnload(input: BuildUnloadCheckInput): boolean {
  if (!input.hasActiveBuild) return false
  if (input.hasActiveLocalRun || input.ownsAnyActiveSession) return true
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
 * the Hub for multi-browser sync and remote control. Fall back to direct Local
 * HTTP only when offline / unpaired.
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
 * Returns true when at least one non-exec build is active or queued.
 * Used for WS keepalive, unload warning, and status display (never blocks new builds).
 */
export function hasActiveAccountBuilds(input: {
  accountSessions: ReadonlyArray<AccountBuildSession>
  activeLocalRunCount: number
  runs: ReadonlyArray<Pick<TerminalRunSession, 'status' | 'isExec'>>
  now?: number
}): boolean {
  const now = input.now ?? Date.now()
  if (input.activeLocalRunCount > 0) return true
  if (input.accountSessions.some((s) => s.expiresAt > now)) return true
  return input.runs.some((r) => !r.isExec && (r.status === 'running' || r.status === 'queued'))
}

/**
 * Count deduplicated active non-exec builds for a specific execution target
 * (`'__local__'` for direct HTTP, or `profileId` for Cloud Hub relay).
 */
export function countActiveBuildsForTarget(input: {
  targetKey: string
  accountSessions: ReadonlyArray<AccountBuildSession>
  activeLocalRunCount: number
  runs: ReadonlyArray<Pick<TerminalRunSession, 'id' | 'agentRunId' | 'status' | 'isExec'>>
  remoteRunProfileByRunId: ReadonlyMap<string, string>
  now?: number
}): number {
  if (input.targetKey === '__local__') {
    return input.activeLocalRunCount
  }
  const now = input.now ?? Date.now()
  const activeRunIds = new Set<string>()
  for (const session of input.accountSessions) {
    if (session.profileId === input.targetKey && session.expiresAt > now && session.runId) {
      activeRunIds.add(session.runId)
    }
  }
  for (const run of input.runs) {
    if (run.isExec || run.status !== 'running') continue
    const key = run.agentRunId || run.id
    const mappedProfile =
      (run.agentRunId ? input.remoteRunProfileByRunId.get(run.agentRunId) : undefined) ??
      input.remoteRunProfileByRunId.get(run.id)
    if (mappedProfile === input.targetKey) {
      activeRunIds.add(key)
    }
  }
  return activeRunIds.size
}

export function buildTagKeys(
  noteId?: string | null,
  projectId?: string | null,
  envId?: string | null,
): string[] {
  const pid = typeof projectId === 'string' ? projectId.trim() : ''
  const rawEnv = typeof envId === 'string' ? envId.trim() : ''
  if (!pid || !rawEnv) return []
  const nid = typeof noteId === 'string' ? noteId.trim() : ''
  const parts = new Set<string>()
  for (const seg of rawEnv.split('+')) {
    const clean = seg.trim().toLowerCase()
    if (clean) parts.add(clean)
  }
  return Array.from(parts)
    .sort()
    .map((part) => (nid ? `${nid}::${pid}::${part}` : `${pid}::${part}`))
}

export interface BuildTagConflict {
  runId: string
  profileId?: string
  title: string
  machineName: string
  session?: AccountBuildSession
}

export function findConflictingBuildTag(input: {
  incomingTagKeys: ReadonlyArray<string>
  excludeRunId?: string | null
  accountSessions: ReadonlyArray<AccountBuildSession>
  activeLocalRuns: ReadonlyArray<{
    sessionId: string
    agentRunId?: string | null
    title: string
    profile: { name: string }
    noteId?: string
    projectId?: string
    envId?: string
  }>
  runs: ReadonlyArray<
    Pick<TerminalRunSession, 'id' | 'agentRunId' | 'title' | 'status' | 'isExec' | 'remoteLabel' | 'noteId' | 'projectId' | 'envId'>
  >
  now?: number
}): BuildTagConflict | null {
  if (input.incomingTagKeys.length === 0) return null
  const want = new Set(input.incomingTagKeys)
  const exclude = input.excludeRunId || ''
  const now = input.now ?? Date.now()
  const overlaps = (keys: ReadonlyArray<string>) => keys.some((k) => want.has(k))

  for (const session of input.accountSessions) {
    if (session.expiresAt <= now) continue
    if (exclude && session.runId === exclude) continue
    const keys =
      session.tagKeys && session.tagKeys.length > 0
        ? session.tagKeys
        : buildTagKeys(session.noteId, session.projectId, session.envId)
    if (overlaps(keys)) {
      return {
        runId: session.runId,
        profileId: session.profileId,
        title: session.title || 'tag đang build',
        machineName: session.machineName || 'PC Remote',
        session,
      }
    }
  }

  for (const local of input.activeLocalRuns) {
    if (exclude && (local.sessionId === exclude || local.agentRunId === exclude)) continue
    const keys = buildTagKeys(local.noteId, local.projectId, local.envId)
    if (overlaps(keys)) {
      return {
        runId: local.sessionId,
        title: local.title || 'tag đang build',
        machineName: local.profile.name || 'PC',
      }
    }
  }

  for (const run of input.runs) {
    if (run.isExec || (run.status !== 'running' && run.status !== 'queued')) continue
    if (exclude && (run.id === exclude || run.agentRunId === exclude)) continue
    const keys = buildTagKeys(run.noteId, run.projectId, run.envId)
    if (overlaps(keys)) {
      return {
        runId: run.id,
        title: run.title || 'tag đang build',
        machineName: run.remoteLabel || 'PC',
      }
    }
  }

  return null
}

export function createPlaceholderObserverRun(opts: {
  runId: string
  title?: string
  cwd?: string
  machineName?: string
  startedAt?: number
  steps?: TerminalRunSession['steps']
  noteId?: string
  projectId?: string
  envId?: string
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
    noteId: opts.noteId,
    projectId: opts.projectId,
    envId: opts.envId,
  }
}
