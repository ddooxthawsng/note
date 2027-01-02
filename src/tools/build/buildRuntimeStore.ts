import { create } from 'zustand'
import toast from 'react-hot-toast'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { BuildCommandStep } from './buildNoteParser'
import type { OnlinePcAgent } from './buildApiClient'
import {
  connectBuildHub,
  isBuildHubConnected,
  sendHubMessage,
  sendListRuns,
  sendRunAttach,
  sendStopSessionKeepalive,
  sendTemplateLiveMessage,
  setBuildHubKeepAliveInBackground,
  type AccountBuildSession,
  type BuildHubHandlers,
  type RelayedBuildEvent,
  type RemoteRunAttachPayload,
  type SharedEnvChangedEvent,
} from './buildHubSocket'
import {
  execLocalCommand,
  startBuildRun,
  stopBuildRun,
  stopLocalBuildRunKeepalive,
  type AgentStreamEvent,
  type BuildMachineProfile,
} from './localBuildAgentClient'
import {
  appendLinesWithCap,
  appendSessionWithCap,
  type RunRetryMeta,
} from './buildRunHelpers'
import {
  createPlaceholderObserverRun,
  isBuildBusyState,
  shouldWarnOnBuildUnload,
} from './buildRuntimeHelpers'
import {
  resetStepsForInPlaceRetry,
  shouldOwnRunSideEffects,
} from './buildSyncEngine'
import type { TerminalRunSession } from './components/AnsiTerminalPanel'

export interface ActiveLocalBuildRef {
  sessionId: string
  agentRunId: string | null
  profile: Pick<BuildMachineProfile, 'agentUrl' | 'token' | 'name'>
  title: string
  originClientId: string
  projectId?: string
  envId?: string
}

export interface RemoteRunCallbackEntry {
  sessionId: string
  onCompletedEnvs?: (envs: string[]) => Promise<string | null>
  onOutputChunk?: (chunk: string) => void
  onOutputComplete?: (raw: string, exitCode: number, durationMs: number, machineName: string) => void
  projectId?: string
  envId?: string
  isExec?: boolean
  rawOutput: string
  resolveExec?: () => void
  rejectExec?: (err: Error) => void
  timeoutTimer?: number
}

export interface BuildPageCallbacks {
  onSharedEnvChanged?: (payload: SharedEnvChangedEvent) => void
  onProfilesChanged?: (payload: { profileId?: string; action?: string }) => void
  onAgentsOnlineExtra?: (agents: OnlinePcAgent[], reconnectedIds: string[]) => void
  onHubReconnected?: () => void
}

export interface StartAccountBuildParams {
  title: string
  baseTitle?: string
  cwd: string
  allowHomeFallback?: boolean
  steps: BuildCommandStep[]
  projectId?: string
  envId?: string
  versionValue?: string
  templateNoteId?: string
  machineName?: string
  profileSnapshot: BuildMachineProfile
  envVars: Record<string, string>
  secretValues: string[]
  transport: { mode: 'cloud'; profileId: string } | { mode: 'local' }
  onCompletedEnvs?: (envs: string[]) => Promise<string | null>
  reuseSession?: {
    sessionId: string
    startIndex: number
    mode: 'from-step' | 'single-step'
    retryLabel: string
  }
}

export interface StartQuickCommandParams {
  command: string
  cwd: string
  title?: string
  profileSnapshot: BuildMachineProfile
  envVars: Record<string, string>
  secretValues: string[]
  transport: { mode: 'cloud'; profileId: string } | { mode: 'local' }
}

interface PendingOutputChunk {
  stream: 'stdout' | 'stderr' | 'meta'
  text: string
}

// ============================================================================
// Module-level runtime state (survives route unmounts & background tabs)
// ============================================================================
let hubUnsub: (() => void) | null = null
let connectedUid: string | null = null
let hubWasDisconnected = false
let lineSeq = 1
let flushTimer: number | null = null
let flushMode: 'raf' | 'timeout' | null = null
let prevOnlineAgentsMap = new Map<string, number>()
let pageCallbacks: BuildPageCallbacks | null = null
let runtimeChannel: BroadcastChannel | null = null
let channelBound = false

const pendingOutputMap = new Map<string, PendingOutputChunk[]>()
const activeRemoteRuns = new Map<string, { profileId: string; sessionId: string }>()
const remoteRunCallbacks = new Map<string, RemoteRunCallbackEntry>()
const activeLocalAgentRunIds = new Set<string>()
const localAbortControllers = new Map<string, AbortController>()
const runRetryMetaMap = new Map<string, RunRetryMeta>()
const autoAttachInFlight = new Set<string>()
const attachRunInFlight = new Set<string>()

function nextLineId(): number {
  return lineSeq++
}

function getRuntimeChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!runtimeChannel) {
    try {
      runtimeChannel = new BroadcastChannel('tool-note-build-runtime-v1')
    } catch {
      return null
    }
  }
  if (!channelBound && runtimeChannel) {
    channelBound = true
    runtimeChannel.onmessage = (evt) => {
      const data = evt.data as { type?: string; runId?: string; status?: string; sourceTab?: string } | null
      if (!data || data.sourceTab === CLIENT_TAB_ID) return
      if (data.type === 'run_focus' && typeof data.runId === 'string') {
        useBuildRuntimeStore.getState().openRunInTerminal(data.runId)
      }
    }
  }
  return runtimeChannel
}

function syncBackgroundKeepAlive(): void {
  const s = useBuildRuntimeStore.getState()
  const active = isBuildBusyState({
    accountSession: s.accountSession,
    hasActiveLocalRun: s.activeLocalRun !== null,
    runs: s.runs,
  })
  setBuildHubKeepAliveInBackground(active)
}

function flushPendingOutputNow(): void {
  if (flushTimer !== null) {
    if (flushMode === 'raf') {
      window.cancelAnimationFrame(flushTimer)
    } else {
      window.clearTimeout(flushTimer)
    }
    flushTimer = null
    flushMode = null
  }
  if (pendingOutputMap.size === 0) return
  const snapshot = new Map(pendingOutputMap)
  pendingOutputMap.clear()
  useBuildRuntimeStore.setState((state) => ({
    runs: state.runs.map((run) => {
      const chunks = snapshot.get(run.id)
      if (!chunks || chunks.length === 0) return run
      return {
        ...run,
        lines: appendLinesWithCap(
          run.lines,
          chunks.map((c) => ({ id: nextLineId(), stream: c.stream, text: c.text })),
        ),
      }
    }),
  }))
}

function scheduleFlushOutput(): void {
  if (flushTimer !== null) return
  const isHidden = typeof document !== 'undefined' && document.hidden
  if (isHidden) {
    flushMode = 'timeout'
    flushTimer = window.setTimeout(flushPendingOutputNow, 150)
  } else {
    flushMode = 'raf'
    flushTimer = window.requestAnimationFrame(flushPendingOutputNow)
  }
}

function applyStreamEvent(sessionId: string, evt: AgentStreamEvent): void {
  if (evt.type === 'output') {
    const list = pendingOutputMap.get(sessionId)
    if (list) {
      list.push({ stream: evt.stream, text: evt.data })
    } else {
      pendingOutputMap.set(sessionId, [{ stream: evt.stream, text: evt.data }])
    }
    scheduleFlushOutput()
    return
  }

  const buffered = pendingOutputMap.get(sessionId)
  if (buffered && buffered.length > 0) {
    pendingOutputMap.delete(sessionId)
  }

  useBuildRuntimeStore.setState((state) => ({
    runs: state.runs.map((run) => {
      if (run.id !== sessionId) return run
      const baseLines =
        buffered && buffered.length > 0
          ? appendLinesWithCap(
              run.lines,
              buffered.map((c) => ({ id: nextLineId(), stream: c.stream, text: c.text })),
            )
          : run.lines
      if (evt.type === 'run_start') {
        return {
          ...run,
          agentRunId: evt.runId,
          cwd: evt.cwd,
          isExec: evt.isExec ?? run.isExec,
          lines: appendLinesWithCap(baseLines, [
            {
              id: nextLineId(),
              stream: 'meta',
              text: `[${evt.shellLabel || evt.shell}] cwd: ${evt.cwd}\n`,
            },
          ]),
        }
      }
      if (evt.type === 'step_start') {
        const exists = run.steps.some((s) => s.id === evt.stepId)
        const nextSteps = exists
          ? run.steps.map((s) => (s.id === evt.stepId ? { ...s, status: 'running' as const } : s))
          : [...run.steps, { id: evt.stepId, label: evt.label, status: 'running' as const }]
        return {
          ...run,
          steps: nextSteps,
          lines: appendLinesWithCap(baseLines, [
            {
              id: nextLineId(),
              stream: 'meta',
              text: `\n▶ [${evt.index + 1}/${evt.total}] ${evt.label}\n$ ${evt.command}\n`,
            },
          ]),
        }
      }
      if (evt.type === 'step_end') {
        return {
          ...run,
          steps: run.steps.map((s) =>
            s.id === evt.stepId
              ? { ...s, status: evt.exitCode === 0 ? 'success' : 'error', durationMs: evt.durationMs }
              : s,
          ),
          lines: appendLinesWithCap(baseLines, [
            {
              id: nextLineId(),
              stream: evt.exitCode === 0 ? 'meta' : 'stderr',
              text:
                evt.exitCode === 0
                  ? `✓ Hoàn tất (${evt.durationMs}ms)\n`
                  : `✗ Dừng với mã lỗi ${evt.exitCode} (${evt.durationMs}ms)\n`,
            },
          ]),
        }
      }
      if (evt.type === 'run_end') {
        const endLines = evt.error
          ? appendLinesWithCap(baseLines, [
              { id: nextLineId(), stream: 'stderr', text: `\n✗ ${evt.error}\n` },
            ])
          : baseLines
        return {
          ...run,
          status: evt.aborted ? 'aborted' : evt.ok ? 'success' : 'error',
          durationMs: evt.durationMs,
          lines: endLines,
        }
      }
      return run
    }),
  }))

  if (evt.type === 'run_end') {
    syncBackgroundKeepAlive()
  }
}

function finalizeRemoteCallback(
  runId: string,
  sessionId: string,
  profileId: string | undefined,
  endEvt: AgentStreamEvent & { timedOut?: boolean; error?: string },
  isOwnerTab: boolean,
): void {
  if (endEvt.type !== 'run_end') return
  const cb = remoteRunCallbacks.get(runId)
  if (cb?.timeoutTimer !== undefined) {
    window.clearTimeout(cb.timeoutTimer)
  }
  activeRemoteRuns.delete(runId)
  if (cb?.onOutputComplete) {
    const machineName =
      useBuildRuntimeStore.getState().onlineAgents.find((a) => a.profileId === profileId)?.machineName ||
      'PC Remote'
    cb.onOutputComplete(cb.rawOutput, endEvt.exitCode, endEvt.durationMs, machineName)
  }
  if (isOwnerTab && endEvt.completedEnvs?.length && cb?.onCompletedEnvs) {
    void cb.onCompletedEnvs(endEvt.completedEnvs).then((syncNote) => {
      if (syncNote) {
        useBuildRuntimeStore.setState((state) => ({
          runs: state.runs.map((r) => (r.id === sessionId ? { ...r, noteSyncStatus: syncNote } : r)),
        }))
      }
    })
  }
  if (isOwnerTab && cb?.projectId && cb?.envId) {
    sendTemplateLiveMessage({
      type: 'build_finished',
      projectId: cb.projectId,
      envId: cb.envId,
      status: endEvt.ok ? 'success' : 'error',
    })
  }
  if (cb?.isExec && !endEvt.ok && endEvt.error && !cb.rawOutput) {
    cb.rejectExec?.(new Error(endEvt.error))
  } else {
    cb?.resolveExec?.()
  }
  remoteRunCallbacks.delete(runId)
}

function attachSingleRun(
  profileId: string,
  runId: string,
  hint?: Partial<AccountBuildSession>,
): void {
  if (!profileId || !runId || !isBuildHubConnected()) return
  if (activeLocalAgentRunIds.has(runId)) return
  if (attachRunInFlight.has(runId)) return
  attachRunInFlight.add(runId)
  activeRemoteRuns.set(runId, { profileId, sessionId: runId })

  void sendRunAttach<RemoteRunAttachPayload>(profileId, runId)
    .then((buf) => {
      if (!buf || !Array.isArray(buf.lines)) return
      const machineName =
        hint?.machineName ||
        useBuildRuntimeStore.getState().onlineAgents.find((a) => a.profileId === profileId)?.machineName ||
        'PC Remote'
      const restoredLines = buf.lines.map((l) => ({
        id: nextLineId(),
        stream: l.stream,
        text: l.data,
      }))
      const restoredSteps = Array.isArray(buf.steps) ? buf.steps : []
      const existingCallbackSessionId =
        remoteRunCallbacks.get(runId)?.sessionId ??
        activeRemoteRuns.get(runId)?.sessionId ??
        runId
      const finalStatus =
        buf.pendingCompletion?.type === 'run_end'
          ? buf.pendingCompletion.aborted
            ? 'aborted'
            : buf.pendingCompletion.ok
              ? 'success'
              : 'error'
          : buf.status || 'running'

      pendingOutputMap.delete(existingCallbackSessionId)
      useBuildRuntimeStore.setState((state) => {
        const idx = state.runs.findIndex((r) => r.id === existingCallbackSessionId)
        if (idx >= 0) {
          return {
            runs: state.runs.map((r) =>
              r.id === existingCallbackSessionId
                ? {
                    ...r,
                    status: finalStatus,
                    durationMs: buf.durationMs ?? r.durationMs,
                    title: r.title || buf.title || hint?.title || r.title,
                    remoteLabel: r.remoteLabel || machineName,
                    steps:
                      restoredSteps.length > 0 && r.steps.length <= restoredSteps.length
                        ? restoredSteps
                        : r.steps,
                    lines:
                      existingCallbackSessionId !== runId
                        ? r.lines
                        : restoredLines.length > 0
                          ? appendLinesWithCap([], restoredLines)
                          : r.lines,
                  }
                : r,
            ),
          }
        }
        return {
          runs: appendSessionWithCap(state.runs, {
            id: runId,
            agentRunId: runId,
            title: buf.title || hint?.title || `Remote · ${machineName}`,
            cwd: buf.cwd || '',
            status: finalStatus,
            startedAt: buf.startedAt || hint?.startedAt || Date.now(),
            durationMs: buf.durationMs ?? undefined,
            lines: appendLinesWithCap([], restoredLines),
            steps: restoredSteps,
            isObserver: true,
            remoteLabel: machineName,
          }),
          activeRunId: state.activeRunId || (finalStatus === 'running' ? runId : null),
        }
      })

      if (buf.pendingCompletion) {
        const isOwner = shouldOwnRunSideEffects(hint?.originClientId, CLIENT_TAB_ID)
        applyStreamEvent(existingCallbackSessionId, buf.pendingCompletion)
        finalizeRemoteCallback(runId, existingCallbackSessionId, profileId, buf.pendingCompletion, isOwner)
      }
      syncBackgroundKeepAlive()
    })
    .catch(() => undefined)
    .finally(() => {
      attachRunInFlight.delete(runId)
    })
}

async function attachRemoteRunsForProfile(profileId: string): Promise<void> {
  if (!profileId || !isBuildHubConnected()) return
  if (autoAttachInFlight.has(profileId)) return
  autoAttachInFlight.add(profileId)
  try {
    const res = await sendListRuns(profileId)
    const remoteRuns = Array.isArray(res?.runs) ? res.runs : []
    const candidates = remoteRuns.filter((r) => r.active && !r.isExec).slice(0, 2)
    if (
      candidates.length === 0 &&
      useBuildRuntimeStore.getState().runs.length === 0 &&
      remoteRuns.length > 0
    ) {
      candidates.push(remoteRuns[0])
    }
    for (const summary of candidates) {
      if (!summary?.runId) continue
      if (activeLocalAgentRunIds.has(summary.runId)) continue
      const existing = useBuildRuntimeStore.getState().runs.find((r) => r.id === summary.runId)
      if (existing && existing.status === summary.status && existing.lines.length > 0) {
        continue
      }
      attachSingleRun(profileId, summary.runId, { title: summary.title, startedAt: summary.startedAt })
    }
  } catch {
    // Agent may be < v2.1.0 without list_runs support
  } finally {
    autoAttachInFlight.delete(profileId)
  }
}

function handleHubBuildEvent(payload: RelayedBuildEvent): void {
  const evt = payload.event
  const runId = evt.runId
  if (!runId) return
  // Ignore mirrored cloud events for runs already streaming directly via local HTTP NDJSON
  if (activeLocalAgentRunIds.has(runId)) return

  const isOwnerTab = shouldOwnRunSideEffects(payload.originClientId, CLIENT_TAB_ID)
  const cb = remoteRunCallbacks.get(runId)
  const sessionId = cb?.sessionId ?? activeRemoteRuns.get(runId)?.sessionId ?? runId

  // Handle single-session conflict reply from DO / Agent
  if (evt.type === 'run_end' && evt.code === 'ACCOUNT_BUILD_BUSY') {
    if (cb?.timeoutTimer !== undefined) window.clearTimeout(cb.timeoutTimer)
    remoteRunCallbacks.delete(runId)
    activeRemoteRuns.delete(runId)
    // Remove optimistic rejected run entry
    useBuildRuntimeStore.setState((state) => {
      const remaining = state.runs.filter((r) => r.id !== sessionId)
      const busySession = evt.activeSession ?? state.accountSession
      const nextActiveId = busySession?.runId ?? remaining[remaining.length - 1]?.id ?? null
      return {
        runs: remaining,
        accountSession: busySession ?? state.accountSession,
        activeRunId: nextActiveId,
        terminalOpen: true,
        terminalCollapsed: false,
      }
    })
    if (evt.activeSession) {
      attachSingleRun(evt.activeSession.profileId, evt.activeSession.runId, evt.activeSession)
    }
    toast.error(
      evt.error || 'Tài khoản đang có 1 phiên build khác đang chạy. Đã mở phiên đang chạy.',
    )
    syncBackgroundKeepAlive()
    return
  }

  if (evt.type === 'run_start') {
    if ((cb?.isExec || evt.isExec) && !cb) return
    if (!cb?.isExec) {
      if (payload.profileId) {
        activeRemoteRuns.set(runId, { profileId: payload.profileId, sessionId })
      }
      const machineName =
        useBuildRuntimeStore.getState().onlineAgents.find((a) => a.profileId === payload.profileId)
          ?.machineName || 'PC Remote'
      useBuildRuntimeStore.setState((state) => {
        if (state.runs.some((r) => r.id === sessionId)) {
          return {
            runs: state.runs.map((r) =>
              r.id === sessionId && r.steps.length === 0 && evt.steps?.length
                ? {
                    ...r,
                    agentRunId: runId,
                    steps: evt.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' as const })),
                  }
                : r.id === sessionId
                  ? { ...r, agentRunId: runId }
                  : r,
            ),
          }
        }
        const placeholder = createPlaceholderObserverRun({
          runId: sessionId,
          title: evt.title || (isOwnerTab ? 'Remote Build' : `Remote · ${machineName}`),
          cwd: evt.cwd,
          machineName,
          startedAt: evt.startedAt,
          steps: (evt.steps ?? []).map((s) => ({ id: s.id, label: s.label, status: 'pending' as const })),
        })
        return {
          runs: appendSessionWithCap(state.runs, placeholder),
          activeRunId: isOwnerTab ? sessionId : state.activeRunId || sessionId,
          ...(isOwnerTab ? { terminalOpen: true, terminalCollapsed: false } : {}),
        }
      })
    }
  } else if (evt.type === 'output' && cb) {
    const MAX_RAW_OUTPUT = 256 * 1024
    if (cb.rawOutput.length < MAX_RAW_OUTPUT) {
      cb.rawOutput += evt.data.slice(0, MAX_RAW_OUTPUT - cb.rawOutput.length)
    }
    cb.onOutputChunk?.(evt.data)
  } else if (!cb?.isExec && !useBuildRuntimeStore.getState().runs.some((r) => r.id === sessionId)) {
    // Mid-build join: create placeholder immediately so ZERO events are dropped, then backfill
    const machineName =
      useBuildRuntimeStore.getState().onlineAgents.find((a) => a.profileId === payload.profileId)
        ?.machineName || 'PC Remote'
    useBuildRuntimeStore.setState((state) => ({
      runs: appendSessionWithCap(
        state.runs,
        createPlaceholderObserverRun({
          runId: sessionId,
          machineName,
          title: state.accountSession?.runId === runId ? state.accountSession.title : undefined,
        }),
      ),
      activeRunId: state.activeRunId || sessionId,
    }))
    if (payload.profileId) {
      attachSingleRun(payload.profileId, runId)
    }
  }

  if (!cb?.isExec) {
    applyStreamEvent(sessionId, evt)
  }

  if (evt.type === 'run_end') {
    finalizeRemoteCallback(runId, sessionId, payload.profileId, evt, isOwnerTab)
    if (!cb?.isExec && !isOwnerTab && evt.ok && typeof document !== 'undefined' && document.hidden) {
      toast.success('Build nền đã hoàn tất ✓')
    }
  }
  syncBackgroundKeepAlive()
}

export interface BuildRuntimeState {
  uid: string | null
  hubConnected: boolean
  onlineAgents: OnlinePcAgent[]
  accountSession: AccountBuildSession | null
  webClientCount: number
  runs: TerminalRunSession[]
  activeRunId: string | null
  terminalOpen: boolean
  terminalCollapsed: boolean
  activeLocalRun: ActiveLocalBuildRef | null

  connectForUser: (uid: string | null) => void
  registerPageCallbacks: (callbacks: BuildPageCallbacks | null) => () => void
  setTerminalOpen: (open: boolean) => void
  setTerminalCollapsed: (collapsed: boolean) => void
  setActiveRunId: (id: string | null) => void
  openRunInTerminal: (runId: string) => void
  setRuns: (updater: TerminalRunSession[] | ((prev: TerminalRunSession[]) => TerminalRunSession[])) => void
  clearFinishedRuns: () => void
  removeRun: (runId: string) => void
  setOnlineAgents: (agents: OnlinePcAgent[] | ((prev: OnlinePcAgent[]) => OnlinePcAgent[])) => void

  registerRemoteCallback: (runId: string, entry: RemoteRunCallbackEntry) => void
  unregisterRemoteCallback: (runId: string) => void
  getRemoteCallback: (runId: string) => RemoteRunCallbackEntry | undefined
  clearAllRemoteCallbacks: (reason?: string) => void
  getRetryMeta: (sessionId: string) => RunRetryMeta | undefined
  setRetryMeta: (sessionId: string, meta: RunRetryMeta) => void
  trackRemoteRun: (remoteRunId: string, profileId: string, sessionId: string) => void
  untrackRemoteRun: (remoteRunId: string) => void
  hasActiveBuild: () => boolean
  shouldWarnOnUnload: () => boolean
  stopOwnedActiveBuildOnUnload: () => void
  reattachActiveRemoteRuns: (onlyProfileId?: string) => void
  attachRemoteRunsForProfile: (profileId: string) => Promise<void>

  startAccountBuildRun: (params: StartAccountBuildParams) => { started: boolean; busy?: boolean; sessionId?: string }
  startQuickCommand: (params: StartQuickCommandParams) => { started: boolean; sessionId?: string }
  stopRun: (run: TerminalRunSession, fallbackLocalProfile?: Pick<BuildMachineProfile, 'agentUrl' | 'token'>) => Promise<void>
  forceClearAccountSession: () => void
  stopLocalRunsOnDisconnect: () => void
}

export const useBuildRuntimeStore = create<BuildRuntimeState>((set, get) => ({
  uid: null,
  hubConnected: false,
  onlineAgents: [],
  accountSession: null,
  webClientCount: 1,
  runs: [],
  activeRunId: null,
  terminalOpen: false,
  terminalCollapsed: false,
  activeLocalRun: null,

  connectForUser: (uid) => {
    if (connectedUid === uid && (uid === null || hubUnsub !== null)) return
    if (hubUnsub) {
      hubUnsub()
      hubUnsub = null
    }
    connectedUid = uid
    if (!uid) {
      prevOnlineAgentsMap.clear()
      activeRemoteRuns.clear()
      remoteRunCallbacks.clear()
      activeLocalAgentRunIds.clear()
      localAbortControllers.clear()
      setBuildHubKeepAliveInBackground(false)
      set({
        uid: null,
        hubConnected: false,
        onlineAgents: [],
        accountSession: null,
        webClientCount: 1,
        activeLocalRun: null,
      })
      return
    }
    getRuntimeChannel()
    set({ uid })

    const handlers: BuildHubHandlers = {
      onConnectionChange: (connected) => {
        set({ hubConnected: connected })
        if (!connected) {
          hubWasDisconnected = true
          return
        }
        if (hubWasDisconnected) {
          hubWasDisconnected = false
          pageCallbacks?.onHubReconnected?.()
        }
        get().reattachActiveRemoteRuns()
        const session = get().accountSession
        if (session) {
          attachSingleRun(session.profileId, session.runId, session)
        }
      },
      onAgentsOnline: (agents) => {
        const nextMap = new Map<string, number>()
        const reconnectedIds: string[] = []
        for (const a of agents) {
          nextMap.set(a.profileId, a.connectedAt)
          const prevAt = prevOnlineAgentsMap.get(a.profileId)
          if (prevAt === undefined || prevAt !== a.connectedAt) {
            reconnectedIds.push(a.profileId)
          }
        }
        prevOnlineAgentsMap = nextMap
        set({ onlineAgents: agents })
        pageCallbacks?.onAgentsOnlineExtra?.(agents, reconnectedIds)

        // Auto-attach active builds on ANY online PC (fixes Desktop null selectedRemoteProfileId bug)
        for (const agent of agents) {
          if ((agent.activeBuilds ?? 0) > 0 || (agent.activeRuns ?? 0) > 0) {
            void attachRemoteRunsForProfile(agent.profileId)
          } else if (reconnectedIds.includes(agent.profileId)) {
            get().reattachActiveRemoteRuns(agent.profileId)
          }
        }
      },
      onAccountSessionSnapshot: ({ session, webClientCount }) => {
        set({ accountSession: session, webClientCount })
        if (session) {
          attachSingleRun(session.profileId, session.runId, session)
        }
        syncBackgroundKeepAlive()
      },
      onAccountSessionChanged: ({ session, webClientCount, endedRunId }) => {
        set((state) => {
          const nextState: Partial<BuildRuntimeState> = {
            accountSession: session,
            ...(webClientCount !== undefined ? { webClientCount } : {}),
          }
          if (!session && endedRunId) {
            const endedRun = state.runs.find((r) => r.id === endedRunId)
            if (endedRun && endedRun.status === 'running') {
              nextState.runs = state.runs.map((r) =>
                r.id === endedRunId
                  ? {
                      ...r,
                      status: 'aborted',
                      durationMs: Date.now() - r.startedAt,
                      lines: appendLinesWithCap(r.lines, [
                        { id: nextLineId(), stream: 'meta', text: '\n⊘ Phiên build đã kết thúc hoặc bị giải phóng.\n' },
                      ]),
                    }
                  : r,
              )
            }
          }
          return nextState
        })
        if (session) {
          attachSingleRun(session.profileId, session.runId, session)
        }
        syncBackgroundKeepAlive()
      },
      onWebClientsCount: (count) => {
        set({ webClientCount: count })
      },
      onAgentStatus: (status) => {
        if (!status.profileId) return
        set((state) => ({
          onlineAgents: state.onlineAgents.map((a) =>
            a.profileId === status.profileId
              ? {
                  ...a,
                  ...(status.activeRuns !== undefined ? { activeRuns: status.activeRuns } : {}),
                  ...(status.activeBuilds !== undefined ? { activeBuilds: status.activeBuilds } : {}),
                  ...(status.hostname ? { hostname: status.hostname } : {}),
                  ...(status.platform ? { platform: status.platform } : {}),
                  ...(status.agentVersion ? { agentVersion: status.agentVersion } : {}),
                  ...(status.defaultShell ? { defaultShell: status.defaultShell } : {}),
                  ...(status.detectedShells ? { detectedShells: status.detectedShells } : {}),
                }
              : a,
          ),
        }))
        if ((status.activeBuilds ?? 0) > 0) {
          void attachRemoteRunsForProfile(status.profileId)
        }
      },
      onSharedEnvChanged: (payload) => pageCallbacks?.onSharedEnvChanged?.(payload),
      onProfilesChanged: (payload) => pageCallbacks?.onProfilesChanged?.(payload),
      onBuildEvent: handleHubBuildEvent,
    }

    hubUnsub = connectBuildHub(uid, handlers)
  },

  registerPageCallbacks: (callbacks) => {
    pageCallbacks = callbacks
    return () => {
      if (pageCallbacks === callbacks) {
        pageCallbacks = null
      }
    }
  },

  setTerminalOpen: (open) => set({ terminalOpen: open }),
  setTerminalCollapsed: (collapsed) => set({ terminalCollapsed: collapsed }),
  setActiveRunId: (id) => set({ activeRunId: id }),
  openRunInTerminal: (runId) =>
    set({
      activeRunId: runId,
      terminalOpen: true,
      terminalCollapsed: false,
    }),

  setRuns: (updater) =>
    set((state) => ({
      runs: typeof updater === 'function' ? updater(state.runs) : updater,
    })),

  clearFinishedRuns: () =>
    set((state) => {
      const kept = state.runs.filter((r) => r.status === 'running' || r.status === 'queued')
      return {
        runs: kept,
        activeRunId: kept.some((r) => r.id === state.activeRunId)
          ? state.activeRunId
          : kept[kept.length - 1]?.id ?? null,
      }
    }),

  removeRun: (runId) => {
    runRetryMetaMap.delete(runId)
    pendingOutputMap.delete(runId)
    set((state) => {
      const kept = state.runs.filter((r) => r.id !== runId)
      return {
        runs: kept,
        activeRunId: state.activeRunId === runId ? kept[kept.length - 1]?.id ?? null : state.activeRunId,
      }
    })
  },

  setOnlineAgents: (agents) =>
    set((state) => ({
      onlineAgents: typeof agents === 'function' ? agents(state.onlineAgents) : agents,
    })),

  registerRemoteCallback: (runId, entry) => {
    remoteRunCallbacks.set(runId, entry)
  },
  unregisterRemoteCallback: (runId) => {
    const existing = remoteRunCallbacks.get(runId)
    if (existing?.timeoutTimer !== undefined) {
      window.clearTimeout(existing.timeoutTimer)
    }
    remoteRunCallbacks.delete(runId)
  },
  getRemoteCallback: (runId) => remoteRunCallbacks.get(runId),
  clearAllRemoteCallbacks: (reason) => {
    for (const cb of remoteRunCallbacks.values()) {
      if (cb.timeoutTimer !== undefined) window.clearTimeout(cb.timeoutTimer)
      if (reason) cb.rejectExec?.(new Error(reason))
    }
    remoteRunCallbacks.clear()
    activeRemoteRuns.clear()
  },
  getRetryMeta: (sessionId) => runRetryMetaMap.get(sessionId),
  setRetryMeta: (sessionId, meta) => {
    runRetryMetaMap.set(sessionId, meta)
  },
  trackRemoteRun: (remoteRunId, profileId, sessionId) => {
    activeRemoteRuns.set(remoteRunId, { profileId, sessionId })
  },
  untrackRemoteRun: (remoteRunId) => {
    activeRemoteRuns.delete(remoteRunId)
  },

  hasActiveBuild: () => {
    const s = get()
    return isBuildBusyState({
      accountSession: s.accountSession,
      hasActiveLocalRun: s.activeLocalRun !== null,
      runs: s.runs,
    })
  },

  shouldWarnOnUnload: () => {
    const s = get()
    return shouldWarnOnBuildUnload({
      hasActiveBuild: get().hasActiveBuild(),
      hasActiveLocalRun: s.activeLocalRun !== null,
      sessionOriginClientId: s.accountSession?.originClientId,
      currentClientTabId: CLIENT_TAB_ID,
      webClientCount: s.webClientCount,
    })
  },

  stopOwnedActiveBuildOnUnload: () => {
    if (!get().shouldWarnOnUnload()) return
    const s = get()
    if (s.activeLocalRun) {
      const { sessionId, agentRunId, profile } = s.activeLocalRun
      localAbortControllers.get(sessionId)?.abort()
      if (agentRunId) {
        stopLocalBuildRunKeepalive(profile, agentRunId)
      }
    }
    if (s.accountSession) {
      const payload = {
        runId: s.accountSession.runId,
        profileId: s.accountSession.profileId,
        originClientId: CLIENT_TAB_ID,
      }
      if (isBuildHubConnected()) {
        sendHubMessage({
          type: 'build_stop',
          targetProfileId: payload.profileId,
          runId: payload.runId,
          reason: 'tab_closed',
        })
      }
      sendStopSessionKeepalive(payload)
    }
  },

  reattachActiveRemoteRuns: (onlyProfileId) => {
    if (!isBuildHubConnected() || activeRemoteRuns.size === 0) return
    for (const [remoteRunId, info] of Array.from(activeRemoteRuns.entries())) {
      if (onlyProfileId && info.profileId !== onlyProfileId) continue
      attachSingleRun(info.profileId, remoteRunId)
    }
  },

  attachRemoteRunsForProfile,

  startAccountBuildRun: (params) => {
    const state = get()
    // Q1 = A: strictly 1 active build per account across all tabs/browsers
    if (
      isBuildBusyState({
        accountSession: state.accountSession,
        hasActiveLocalRun: state.activeLocalRun !== null,
        runs: state.runs,
      })
    ) {
      const runningRun =
        state.runs.find((r) => !r.isExec && r.status === 'running') ??
        (state.accountSession ? state.runs.find((r) => r.id === state.accountSession?.runId) : undefined)
      const busyLabel = state.accountSession?.title || runningRun?.title || 'build khác'
      toast.error(
        `Tài khoản đang chạy "${busyLabel}". Chỉ cho phép 1 phiên build tại 1 thời điểm.`,
      )
      if (runningRun) {
        set({ activeRunId: runningRun.id, terminalOpen: true, terminalCollapsed: false })
      } else if (state.accountSession) {
        attachSingleRun(state.accountSession.profileId, state.accountSession.runId, state.accountSession)
        set({
          activeRunId: state.accountSession.runId,
          terminalOpen: true,
          terminalCollapsed: false,
        })
      } else {
        set({ terminalOpen: true, terminalCollapsed: false })
      }
      return { started: false, busy: true }
    }

    const reuse = params.reuseSession
    const sessionId = reuse ? reuse.sessionId : crypto.randomUUID()
    if (!reuse) {
      runRetryMetaMap.set(sessionId, {
        baseTitle: params.baseTitle || params.title,
        cwd: params.cwd,
        allowHomeFallback: params.allowHomeFallback,
        steps: params.steps,
        projectId: params.projectId,
        envId: params.envId,
        versionValue: params.versionValue,
        onCompletedEnvs: params.onCompletedEnvs,
      })
    }
    const pruneDroppedMeta = (ids: string[]) => {
      for (const id of ids) runRetryMetaMap.delete(id)
    }
    const dividerLine = reuse
      ? {
          id: nextLineId(),
          stream: 'meta' as const,
          text: `\n──────── ↻ ${reuse.retryLabel} ────────\n`,
        }
      : null

    if (params.transport.mode === 'cloud') {
      const targetProfileId = params.transport.profileId
      const remoteRunId = reuse ? crypto.randomUUID() : sessionId
      const machineName =
        state.onlineAgents.find((a) => a.profileId === targetProfileId)?.machineName ||
        params.machineName ||
        'PC Remote'

      if (params.projectId && params.envId) {
        sendTemplateLiveMessage({
          type: 'build_started',
          projectId: params.projectId,
          envId: params.envId,
          versionValue: params.versionValue,
          machineName,
        })
      }
      const metaLine = {
        id: nextLineId(),
        stream: 'meta' as const,
        text: `→ Đang gửi lệnh tới PC (${machineName})...\n`,
      }
      remoteRunCallbacks.set(remoteRunId, {
        sessionId,
        onCompletedEnvs: params.onCompletedEnvs,
        projectId: params.projectId,
        envId: params.envId,
        rawOutput: '',
      })
      activeRemoteRuns.set(remoteRunId, { profileId: targetProfileId, sessionId })

      const optimisticSession: AccountBuildSession = {
        runId: remoteRunId,
        profileId: targetProfileId,
        machineName,
        originClientId: CLIENT_TAB_ID,
        title: params.title,
        noteId: params.templateNoteId,
        projectId: params.projectId,
        envId: params.envId,
        versionValue: params.versionValue,
        startedAt: Date.now(),
        expiresAt: Date.now() + 30 * 60 * 1000,
      }

      set((prev) => {
        const nextRuns = reuse
          ? prev.runs.map((r) =>
              r.id === sessionId
                ? {
                    ...r,
                    agentRunId: remoteRunId,
                    status: 'running' as const,
                    startedAt: Date.now(),
                    durationMs: undefined,
                    noteSyncStatus: undefined,
                    remoteLabel: machineName,
                    isExec: false,
                    steps: resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode),
                    lines: appendLinesWithCap(
                      r.lines,
                      dividerLine ? [dividerLine, metaLine] : [metaLine],
                    ),
                  }
                : r,
            )
          : appendSessionWithCap(
              prev.runs,
              {
                id: sessionId,
                agentRunId: remoteRunId,
                title: params.title,
                cwd: params.cwd,
                status: 'running',
                startedAt: Date.now(),
                canRetry: params.steps.length > 0,
                remoteLabel: machineName,
                isExec: false,
                lines: [metaLine],
                steps: params.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
              },
              pruneDroppedMeta,
            )
        return {
          runs: nextRuns,
          accountSession: optimisticSession,
          activeRunId: sessionId,
          terminalOpen: true,
          terminalCollapsed: false,
        }
      })

      const sent = sendHubMessage({
        type: 'build_run',
        targetProfileId,
        runId: remoteRunId,
        title: params.title,
        cwd: params.cwd,
        shell: params.profileSnapshot.shell || 'auto',
        allowHomeFallback: Boolean(params.allowHomeFallback),
        env: {
          ...params.envVars,
          ...(params.profileSnapshot.buildkitPlain ? { BUILDKIT_PROGRESS: 'plain' } : {}),
        },
        maskedValues: params.secretValues,
        steps: params.steps,
        templateNoteId: params.templateNoteId,
        projectId: params.projectId,
        envId: params.envId,
        versionValue: params.versionValue,
      })
      if (!sent) {
        remoteRunCallbacks.delete(remoteRunId)
        activeRemoteRuns.delete(remoteRunId)
        set((prev) => ({
          accountSession: prev.accountSession?.runId === remoteRunId ? null : prev.accountSession,
          runs: prev.runs.map((r) =>
            r.id === sessionId
              ? {
                  ...r,
                  status: 'error',
                  durationMs: Date.now() - r.startedAt,
                  lines: appendLinesWithCap(r.lines, [
                    { id: nextLineId(), stream: 'stderr', text: '✗ Mất kết nối Build Hub WebSocket.\n' },
                  ]),
                }
              : r,
          ),
        }))
        if (params.projectId && params.envId) {
          sendTemplateLiveMessage({
            type: 'build_finished',
            projectId: params.projectId,
            envId: params.envId,
            status: 'error',
          })
        }
        toast.error('Mất kết nối Build Hub WebSocket.')
        syncBackgroundKeepAlive()
        return { started: false }
      }
      syncBackgroundKeepAlive()
      getRuntimeChannel()?.postMessage({ type: 'run_focus', runId: sessionId, sourceTab: CLIENT_TAB_ID })
      return { started: true, sessionId }
    }

    // Fallback: Direct Local HTTP (offline / unpaired)
    const controller = new AbortController()
    localAbortControllers.set(sessionId, controller)
    const localRef: ActiveLocalBuildRef = {
      sessionId,
      agentRunId: null,
      profile: {
        agentUrl: params.profileSnapshot.agentUrl,
        token: params.profileSnapshot.token,
        name: params.profileSnapshot.name,
      },
      title: params.title,
      originClientId: CLIENT_TAB_ID,
      projectId: params.projectId,
      envId: params.envId,
    }
    set((prev) => {
      const nextRuns = reuse
        ? prev.runs.map((r) =>
            r.id === sessionId
              ? {
                  ...r,
                  agentRunId: null,
                  status: 'running' as const,
                  startedAt: Date.now(),
                  durationMs: undefined,
                  noteSyncStatus: undefined,
                  isExec: false,
                  steps: resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode),
                  lines: appendLinesWithCap(r.lines, dividerLine ? [dividerLine] : []),
                }
              : r,
          )
        : appendSessionWithCap(
            prev.runs,
            {
              id: sessionId,
              agentRunId: null,
              title: params.title,
              cwd: params.cwd,
              status: 'running',
              startedAt: Date.now(),
              canRetry: params.steps.length > 0,
              isExec: false,
              lines: [],
              steps: params.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
            },
            pruneDroppedMeta,
          )
      return {
        runs: nextRuns,
        activeLocalRun: localRef,
        activeRunId: sessionId,
        terminalOpen: true,
        terminalCollapsed: false,
      }
    })
    syncBackgroundKeepAlive()

    if (params.projectId && params.envId) {
      sendTemplateLiveMessage({
        type: 'build_started',
        projectId: params.projectId,
        envId: params.envId,
        versionValue: params.versionValue,
        machineName: params.machineName || params.profileSnapshot.name,
      })
    }

    let completedEnvs: string[] = []
    let runFailed = false
    let localAgentRunId: string | null = null

    void (async () => {
      try {
        await startBuildRun(
          { ...params.profileSnapshot, envVars: params.envVars },
          {
            title: params.title,
            cwd: params.cwd,
            allowHomeFallback: params.allowHomeFallback,
            steps: params.steps,
          },
          (evt) => {
            if (evt.type === 'run_start') {
              localAgentRunId = evt.runId
              activeLocalAgentRunIds.add(evt.runId)
              set((prev) => ({
                activeLocalRun:
                  prev.activeLocalRun?.sessionId === sessionId
                    ? { ...prev.activeLocalRun, agentRunId: evt.runId }
                    : prev.activeLocalRun,
              }))
            }
            if (evt.type === 'run_end') {
              completedEnvs = evt.completedEnvs || []
              if (!evt.ok) runFailed = true
            }
            applyStreamEvent(sessionId, evt)
          },
          controller.signal,
        )
        if (completedEnvs.length > 0 && params.onCompletedEnvs) {
          const syncNote = await params.onCompletedEnvs(completedEnvs)
          if (syncNote) {
            set((prev) => ({
              runs: prev.runs.map((r) => (r.id === sessionId ? { ...r, noteSyncStatus: syncNote } : r)),
            }))
          }
        }
      } catch (err) {
        runFailed = true
        const msg = err instanceof Error ? err.message : 'Lỗi chạy lệnh'
        set((prev) => ({
          runs: prev.runs.map((r) =>
            r.id === sessionId
              ? {
                  ...r,
                  status: 'error',
                  durationMs: Date.now() - r.startedAt,
                  lines: appendLinesWithCap(r.lines, [
                    { id: nextLineId(), stream: 'stderr', text: `\n✗ ${msg}\n` },
                  ]),
                }
              : r,
          ),
        }))
        toast.error(msg)
      } finally {
        if (localAgentRunId) {
          activeLocalAgentRunIds.delete(localAgentRunId)
        }
        if (params.projectId && params.envId) {
          sendTemplateLiveMessage({
            type: 'build_finished',
            projectId: params.projectId,
            envId: params.envId,
            status: !runFailed && completedEnvs.length > 0 ? 'success' : 'error',
          })
        }
        localAbortControllers.delete(sessionId)
        set((prev) => ({
          activeLocalRun: prev.activeLocalRun?.sessionId === sessionId ? null : prev.activeLocalRun,
        }))
        syncBackgroundKeepAlive()
      }
    })()

    return { started: true, sessionId }
  },

  startQuickCommand: (params) => {
    // Q3 = A: Quick shell commands bypass single-build lock
    const sessionId = crypto.randomUUID()
    const title = params.title || params.command.slice(0, 24)

    if (params.transport.mode === 'cloud') {
      const targetProfileId = params.transport.profileId
      const machineName =
        get().onlineAgents.find((a) => a.profileId === targetProfileId)?.machineName || 'PC Remote'
      remoteRunCallbacks.set(sessionId, {
        sessionId,
        isExec: false,
        rawOutput: '',
      })
      activeRemoteRuns.set(sessionId, { profileId: targetProfileId, sessionId })
      set((prev) => ({
        runs: appendSessionWithCap(prev.runs, {
          id: sessionId,
          agentRunId: sessionId,
          title,
          cwd: params.cwd,
          status: 'running',
          startedAt: Date.now(),
          remoteLabel: machineName,
          isExec: true,
          lines: [
            {
              id: nextLineId(),
              stream: 'meta',
              text: `→ Gửi lệnh nhanh tới PC (${machineName})...\n`,
            },
          ],
          steps: [{ id: 'exec', label: params.command.slice(0, 36), status: 'running' }],
        }),
        activeRunId: sessionId,
        terminalOpen: true,
        terminalCollapsed: false,
      }))
      const sent = sendHubMessage({
        type: 'build_exec',
        targetProfileId,
        runId: sessionId,
        title,
        cwd: params.cwd,
        shell: params.profileSnapshot.shell || 'auto',
        command: params.command,
        maskedValues: params.secretValues,
        env: params.envVars,
      })
      if (!sent) {
        remoteRunCallbacks.delete(sessionId)
        activeRemoteRuns.delete(sessionId)
        toast.error('Mất kết nối Build Hub WebSocket.')
        return { started: false }
      }
      return { started: true, sessionId }
    }

    const controller = new AbortController()
    localAbortControllers.set(sessionId, controller)
    set((prev) => ({
      runs: appendSessionWithCap(prev.runs, {
        id: sessionId,
        agentRunId: null,
        title,
        cwd: params.cwd,
        status: 'running',
        startedAt: Date.now(),
        isExec: true,
        lines: [],
        steps: [{ id: 'exec', label: params.command.slice(0, 36), status: 'running' }],
      }),
      activeRunId: sessionId,
      terminalOpen: true,
      terminalCollapsed: false,
    }))

    let localAgentRunId: string | null = null
    void (async () => {
      try {
        await execLocalCommand(
          { ...params.profileSnapshot, envVars: params.envVars },
          { cwd: params.cwd, command: params.command },
          (evt) => {
            if (evt.type === 'run_start') {
              localAgentRunId = evt.runId
              activeLocalAgentRunIds.add(evt.runId)
            }
            applyStreamEvent(sessionId, evt)
          },
          controller.signal,
        )
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi chạy lệnh'
        set((prev) => ({
          runs: prev.runs.map((r) =>
            r.id === sessionId
              ? {
                  ...r,
                  status: 'error',
                  durationMs: Date.now() - r.startedAt,
                  lines: appendLinesWithCap(r.lines, [
                    { id: nextLineId(), stream: 'stderr', text: `\n✗ ${msg}\n` },
                  ]),
                }
              : r,
          ),
        }))
        toast.error(msg)
      } finally {
        if (localAgentRunId) activeLocalAgentRunIds.delete(localAgentRunId)
        localAbortControllers.delete(sessionId)
      }
    })()

    return { started: true, sessionId }
  },

  stopRun: async (run, fallbackLocalProfile) => {
    const activeRemote =
      (run.agentRunId ? activeRemoteRuns.get(run.agentRunId) : undefined) ??
      activeRemoteRuns.get(run.id)
    if (activeRemote && isBuildHubConnected() && (run.agentRunId || run.id)) {
      sendHubMessage({
        type: 'build_stop',
        targetProfileId: activeRemote.profileId,
        runId: run.agentRunId || run.id,
      })
      toast('Đã gửi tín hiệu dừng lệnh tới PC Remote')
      return
    }
    const localRun = get().activeLocalRun
    if (localRun && localRun.sessionId === run.id && (run.agentRunId || localRun.agentRunId)) {
      try {
        await stopBuildRun(localRun.profile, run.agentRunId || localRun.agentRunId!)
        toast('Đã gửi tín hiệu dừng lệnh (Ctrl+C)')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không thể dừng tiến trình')
      }
      return
    }
    if (run.agentRunId && fallbackLocalProfile) {
      try {
        await stopBuildRun(fallbackLocalProfile, run.agentRunId)
        toast('Đã gửi tín hiệu dừng lệnh (Ctrl+C)')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không thể dừng tiến trình')
      }
      return
    }
    localAbortControllers.get(run.id)?.abort()
  },

  forceClearAccountSession: () => {
    const session = get().accountSession
    if (!session) return
    if (isBuildHubConnected()) {
      sendHubMessage({
        type: 'build_stop',
        targetProfileId: session.profileId,
        runId: session.runId,
        forceClear: true,
      })
    }
    sendStopSessionKeepalive({
      runId: session.runId,
      profileId: session.profileId,
      originClientId: CLIENT_TAB_ID,
      forceClear: true,
    })
    set((prev) => ({
      accountSession: null,
      runs: prev.runs.map((r) =>
        r.id === session.runId && r.status === 'running'
          ? {
              ...r,
              status: 'aborted',
              durationMs: Date.now() - r.startedAt,
              lines: appendLinesWithCap(r.lines, [
                { id: nextLineId(), stream: 'meta', text: '\n⊘ Đã giải phóng phiên build.\n' },
              ]),
            }
          : r,
      ),
    }))
    syncBackgroundKeepAlive()
    toast('Đã giải phóng phiên build')
  },

  stopLocalRunsOnDisconnect: () => {
    const localRun = get().activeLocalRun
    if (localRun?.projectId && localRun.envId) {
      sendTemplateLiveMessage({
        type: 'build_finished',
        projectId: localRun.projectId,
        envId: localRun.envId,
        status: 'aborted',
      })
    }
    for (const ctrl of localAbortControllers.values()) {
      ctrl.abort()
    }
    localAbortControllers.clear()
    pendingOutputMap.clear()
    if (flushTimer !== null) {
      if (flushMode === 'raf') window.cancelAnimationFrame(flushTimer)
      else window.clearTimeout(flushTimer)
      flushTimer = null
      flushMode = null
    }
    set((prev) => ({
      activeLocalRun: null,
      runs: prev.runs.map((r) =>
        r.status === 'running' || r.status === 'queued'
          ? {
              ...r,
              status: 'aborted',
              durationMs: r.status === 'running' ? Date.now() - r.startedAt : 0,
              lines: appendLinesWithCap(r.lines, [
                {
                  id: nextLineId(),
                  stream: 'meta',
                  text: '\n⊘ Đã tắt kết nối Terminal Build.\n',
                },
              ]),
            }
          : r,
      ),
    }))
    syncBackgroundKeepAlive()
  },
}))
