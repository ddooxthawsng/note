import { createBuildRunEvents } from './buildRunEvents'
import { buildStartActions, type QueuedAccountBuildJob } from './buildStartActions'
import { create } from 'zustand'
import toast from 'react-hot-toast'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { BuildCommandStep } from './buildNoteParser'
import type { OnlinePcAgent } from './buildApiClient'
import {
  connectBuildHub,
  isBuildHubConnected,
  sendHubMessage, sendStopSessionKeepalive,
  sendTemplateLiveMessage,
  setBuildHubKeepAliveInBackground,
  type AccountBuildSession,
  type BuildHubHandlers, type SharedEnvChangedEvent
} from './buildHubSocket'
import {
  stopBuildRun,
  stopLocalBuildRunKeepalive, type BuildMachineProfile
} from './localBuildAgentClient'
import {
  appendLinesWithCap, type RunRetryMeta
} from './buildRunHelpers'
import {
  hasActiveAccountBuilds,
  shouldWarnOnBuildUnload
} from './buildRuntimeHelpers'
import type { TerminalRunSession } from './components/AnsiTerminalPanel'

export interface ActiveLocalBuildRef {
  sessionId: string
  agentRunId: string | null
  profile: Pick<BuildMachineProfile, 'agentUrl' | 'token' | 'name'>
  title: string
  originClientId: string
  noteId?: string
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

// ============================================================================
// Module-level runtime state (survives route unmounts & background tabs)
// ============================================================================
let hubUnsub: (() => void) | null = null
let connectedUid: string | null = null
let hubWasDisconnected = false
let prevOnlineAgentsMap = new Map<string, number>()
let pageCallbacks: BuildPageCallbacks | null = null
let runtimeChannel: BroadcastChannel | null = null
let channelBound = false

const localAbortControllers = new Map<string, AbortController>()
const runRetryMetaMap = new Map<string, RunRetryMeta>()
const queuedBuildJobs: QueuedAccountBuildJob[] = []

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

export interface BuildRuntimeState {
  uid: string | null
  hubConnected: boolean
  onlineAgents: OnlinePcAgent[]
  accountSessions: AccountBuildSession[]
  webClientCount: number
  runs: TerminalRunSession[]
  activeRunId: string | null
  terminalOpen: boolean
  terminalCollapsed: boolean
  activeLocalRuns: ActiveLocalBuildRef[]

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

  startAccountBuildRun: (params: StartAccountBuildParams) => { started: boolean; queued?: boolean; busy?: boolean; sessionId?: string }
  startQuickCommand: (params: StartQuickCommandParams) => { started: boolean; sessionId?: string }
  setTargetMaxConcurrentRuns: (targetKey: string, maxConcurrent: number) => void
  stopRun: (run: TerminalRunSession, fallbackLocalProfile?: Pick<BuildMachineProfile, 'agentUrl' | 'token'>) => Promise<void>
  forceClearAccountSession: (runId?: string) => void
  stopLocalRunsOnDisconnect: () => void
}

export type StartRuntime = Pick<ReturnType<typeof createBuildRunEvents>,
  'attachSingleRun' | 'nextLineId' | 'syncBackgroundKeepAlive' | 'applyStreamEvent' |
  'activeRemoteRuns' | 'remoteRunCallbacks' | 'activeLocalAgentRunIds'
> & {
  getRuntimeChannel: typeof getRuntimeChannel
  localAbortControllers: typeof localAbortControllers
  runRetryMetaMap: typeof runRetryMetaMap
  queuedBuildJobs: typeof queuedBuildJobs
}

export const useBuildRuntimeStore = create<BuildRuntimeState>((set, get, store) => {
  let drainQueueFn: () => void = () => {}
  const {
    activeRemoteRuns, remoteRunCallbacks, activeLocalAgentRunIds,
    attachSingleRun, attachRemoteRunsForProfile, handleHubBuildEvent,
    applyStreamEvent, nextLineId, syncBackgroundKeepAlive,
    clearPendingOutput, pendingOutputMap,
  } = createBuildRunEvents(store, () => drainQueueFn())
  const startRuntime = {
    attachSingleRun,
    nextLineId,
    syncBackgroundKeepAlive,
    getRuntimeChannel,
    applyStreamEvent,
    activeRemoteRuns,
    remoteRunCallbacks,
    activeLocalAgentRunIds,
    localAbortControllers,
    runRetryMetaMap,
    queuedBuildJobs,
  }
  const startActions = buildStartActions({ getState: get, setState: set, ...startRuntime })
  drainQueueFn = startActions.drainBuildQueue

  return {
    uid: null,
    hubConnected: false,
    onlineAgents: [],
    accountSessions: [],
    webClientCount: 1,
    runs: [],
    activeRunId: null,
    terminalOpen: false,
    terminalCollapsed: false,
    activeLocalRuns: [],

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
        queuedBuildJobs.length = 0
        setBuildHubKeepAliveInBackground(false)
        set({
          uid: null,
          hubConnected: false,
          onlineAgents: [],
          accountSessions: [],
          webClientCount: 1,
          activeLocalRuns: [],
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
          for (const session of get().accountSessions) {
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
        onAccountSessionSnapshot: ({ sessions, webClientCount }) => {
          set({ accountSessions: sessions, webClientCount })
          for (const session of sessions) {
            attachSingleRun(session.profileId, session.runId, session)
          }
          syncBackgroundKeepAlive()
          drainQueueFn()
        },
        onAccountSessionChanged: ({ sessions, webClientCount, endedRunId, endedRunIds }) => {
          const endedSet = new Set<string>(endedRunIds ?? [])
          if (endedRunId) endedSet.add(endedRunId)
          set((state) => {
            const nextState: Partial<BuildRuntimeState> = {
              accountSessions: sessions,
              ...(webClientCount !== undefined ? { webClientCount } : {}),
            }
            if (endedSet.size > 0) {
              let mutated = false
              const nextRuns = state.runs.map((r) => {
                if (endedSet.has(r.id) && r.status === 'running') {
                  mutated = true
                  return {
                    ...r,
                    status: 'aborted' as const,
                    durationMs: Date.now() - r.startedAt,
                    lines: appendLinesWithCap(r.lines, [
                      { id: nextLineId(), stream: 'meta', text: '\n⊘ Phiên build đã kết thúc hoặc bị giải phóng.\n' },
                    ]),
                  }
                }
                return r
              })
              if (mutated) nextState.runs = nextRuns
            }
            return nextState
          })
          for (const session of sessions) {
            attachSingleRun(session.profileId, session.runId, session)
          }
          syncBackgroundKeepAlive()
          drainQueueFn()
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
      const qIdx = queuedBuildJobs.findIndex((j) => j.sessionId === runId)
      if (qIdx >= 0) queuedBuildJobs.splice(qIdx, 1)
      runRetryMetaMap.delete(runId)
      pendingOutputMap.delete(runId)
      set((state) => {
        const kept = state.runs.filter((r) => r.id !== runId)
        return {
          runs: kept,
          activeRunId: state.activeRunId === runId ? kept[kept.length - 1]?.id ?? null : state.activeRunId,
        }
      })
      syncBackgroundKeepAlive()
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
      return hasActiveAccountBuilds({
        accountSessions: s.accountSessions,
        activeLocalRunCount: s.activeLocalRuns.length,
        runs: s.runs,
      })
    },

    shouldWarnOnUnload: () => {
      const s = get()
      const ownsAnyActiveSession =
        s.accountSessions.some((sess) => sess.originClientId === CLIENT_TAB_ID) ||
        queuedBuildJobs.length > 0
      return shouldWarnOnBuildUnload({
        hasActiveBuild: get().hasActiveBuild(),
        hasActiveLocalRun: s.activeLocalRuns.length > 0,
        ownsAnyActiveSession,
        webClientCount: s.webClientCount,
      })
    },

    stopOwnedActiveBuildOnUnload: () => {
      if (!get().shouldWarnOnUnload()) return
      const s = get()
      queuedBuildJobs.length = 0
      for (const localRun of s.activeLocalRuns) {
        localAbortControllers.get(localRun.sessionId)?.abort()
        if (localRun.agentRunId) {
          stopLocalBuildRunKeepalive(localRun.profile, localRun.agentRunId)
        }
      }
      const sessionsToStop =
        s.webClientCount <= 1
          ? s.accountSessions
          : s.accountSessions.filter((sess) => sess.originClientId === CLIENT_TAB_ID)
      if (sessionsToStop.length > 0) {
        if (isBuildHubConnected()) {
          for (const sess of sessionsToStop) {
            sendHubMessage({
              type: 'build_stop',
              targetProfileId: sess.profileId,
              runId: sess.runId,
              reason: 'tab_closed',
            })
          }
        }
        sendStopSessionKeepalive({
          runIds: sessionsToStop.map((sess) => sess.runId),
          originClientId: CLIENT_TAB_ID,
        })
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

    startAccountBuildRun: startActions.startAccountBuildRun,
    startQuickCommand: startActions.startQuickCommand,
    setTargetMaxConcurrentRuns: startActions.setTargetMaxConcurrentRuns,

    stopRun: async (run, fallbackLocalProfile) => {
      if (run.status === 'queued') {
        const qIdx = queuedBuildJobs.findIndex((j) => j.sessionId === run.id)
        if (qIdx >= 0) queuedBuildJobs.splice(qIdx, 1)
        set((prev) => ({
          runs: prev.runs.map((r) =>
            r.id === run.id
              ? {
                  ...r,
                  status: 'aborted',
                  durationMs: 0,
                  lines: appendLinesWithCap(r.lines, [
                    { id: nextLineId(), stream: 'meta', text: '\n⊘ Đã huỷ khỏi hàng đợi.\n' },
                  ]),
                }
              : r,
          ),
        }))
        syncBackgroundKeepAlive()
        toast('Đã huỷ lệnh khỏi hàng đợi')
        return
      }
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
      const localRun = get().activeLocalRuns.find((r) => r.sessionId === run.id)
      if (localRun && (run.agentRunId || localRun.agentRunId)) {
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

    forceClearAccountSession: (runId) => {
      const current = get().accountSessions
      const targets = runId ? current.filter((s) => s.runId === runId) : current
      if (targets.length === 0) return
      const targetIds = new Set(targets.map((t) => t.runId))
      if (isBuildHubConnected()) {
        for (const session of targets) {
          sendHubMessage({
            type: 'build_stop',
            targetProfileId: session.profileId,
            runId: session.runId,
            forceClear: true,
          })
        }
      }
      sendStopSessionKeepalive({
        runIds: Array.from(targetIds),
        originClientId: CLIENT_TAB_ID,
        forceClear: true,
      })
      set((prev) => ({
        accountSessions: prev.accountSessions.filter((s) => !targetIds.has(s.runId)),
        runs: prev.runs.map((r) =>
          targetIds.has(r.id) && r.status === 'running'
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
      drainQueueFn()
      toast('Đã giải phóng phiên build')
    },

    stopLocalRunsOnDisconnect: () => {
      for (const localRun of get().activeLocalRuns) {
        if (localRun.projectId && localRun.envId) {
          sendTemplateLiveMessage({
            type: 'build_finished',
            projectId: localRun.projectId,
            envId: localRun.envId,
            status: 'aborted',
          })
        }
      }
      queuedBuildJobs.length = 0
      for (const ctrl of localAbortControllers.values()) {
        ctrl.abort()
      }
      localAbortControllers.clear()
      clearPendingOutput()
      set((prev) => ({
        activeLocalRuns: [],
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
  }
})
