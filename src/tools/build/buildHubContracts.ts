import type { AgentStreamEvent } from './localBuildAgentClient'
import type { OnlinePcAgent } from './buildApiClient'


export interface AccountBuildSession {
  runId: string
  profileId: string
  machineName?: string
  originClientId?: string
  title?: string
  noteId?: string
  projectId?: string
  envId?: string
  tagKeys?: string[]
  versionValue?: string
  startedAt: number
  expiresAt: number
}

export interface RelayedBuildEvent {
  originClientId?: string
  profileId?: string
  event: AgentStreamEvent & {
    timedOut?: boolean
    error?: string
    code?: string
    activeSession?: AccountBuildSession
    activeRunId?: string
  }
}

export interface RelayedK8sLogEvent {
  originClientId?: string
  profileId?: string
  event: {
    type: 'log_start' | 'log_chunk' | 'log_end' | 'log_error'
    streamId: string
    data?: string
    ok?: boolean
    reason?: string
    error?: string
    namespace?: string
    pod?: string
    container?: string
    follow?: boolean
    previous?: boolean
    transport?: string
  }
}

export interface SharedEnvChangedEvent {
  envKey?: string
  deleted?: boolean
  updatedBy?: string
  updatedAt?: number
  actorClientId?: string
}

export interface BuildHubHandlers {
  onAgentsOnline?: (agents: OnlinePcAgent[]) => void
  onAccountSessionSnapshot?: (payload: {
    sessions: AccountBuildSession[]
    session: AccountBuildSession | null
    webClientCount: number
  }) => void
  onAccountSessionChanged?: (payload: {
    sessions: AccountBuildSession[]
    session: AccountBuildSession | null
    webClientCount?: number
    endedRunId?: string
    endedRunIds?: string[]
  }) => void
  onWebClientsCount?: (count: number) => void
  onBuildEvent?: (payload: RelayedBuildEvent) => void
  onK8sLogEvent?: (payload: RelayedK8sLogEvent) => void
  onAgentStatus?: (payload: {
    profileId?: string
    activeRuns?: number
    activeBuilds?: number
    hostname?: string
    platform?: string
    agentVersion?: string
    defaultShell?: string
    detectedShells?: Array<{ id: string; label: string; bin: string }>
  }) => void
  onSharedEnvChanged?: (payload: SharedEnvChangedEvent) => void
  onProfilesChanged?: (payload: { profileId?: string; action?: string }) => void
  onShellCommandsChanged?: (payload: { commandId?: string; scope?: string }) => void
  onTokenPresetsChanged?: (payload: { presetId?: string; scope?: string; action?: string }) => void
  onConnectionChange?: (connected: boolean) => void
}

export interface ActiveBuildPresence {
  projectId: string
  envId: string
  versionValue?: string
  machineName?: string
  userName?: string
  userId?: string
  startedAt: number
  expiresAt: number
}

export interface BuildTemplateLiveHandlers {
  onConnectionChange?: (connected: boolean) => void
  onActiveBuildsSnapshot?: (builds: ActiveBuildPresence[]) => void
  onBuildStarted?: (build: ActiveBuildPresence) => void
  onBuildFinished?: (payload: { projectId: string; envId: string; status?: string }) => void
  onVersionUpdated?: (payload: {
    noteId: string
    updatedAt?: number
    reason?: string
    envId?: string
    actorClientId?: string
    lastEditedBy?: string
    variables?: Record<string, string>
  }) => void
  onK8sSynced?: (payload: {
    projectId: string
    envId: string
    versionTag?: string
    syncState?: string
    machineName?: string
    actorClientId?: string
  }) => void
}

export interface RemoteRunSummary {
  runId: string
  title: string
  cwd: string
  shell: string
  isExec: boolean
  status: 'running' | 'success' | 'error' | 'aborted'
  active: boolean
  startedAt: number
  durationMs: number | null
  lineCount: number
  updatedAt: number
}

export interface RemoteRunAttachPayload {
  runId: string
  title?: string
  cwd?: string
  shell?: string
  status?: 'running' | 'success' | 'error' | 'aborted'
  active?: boolean
  startedAt?: number
  durationMs?: number | null
  steps?: Array<{
    id: string
    label: string
    status: 'pending' | 'running' | 'success' | 'error'
    durationMs?: number
  }>
  lines: Array<{ stream: 'stdout' | 'stderr'; data: string }>
  linesTruncated?: boolean
  pendingCompletion: (AgentStreamEvent & { timedOut?: boolean; error?: string }) | null
}
