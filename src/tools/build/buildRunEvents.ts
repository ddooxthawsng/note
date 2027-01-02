import toast from 'react-hot-toast'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import {
  isBuildHubConnected, sendListRuns,
  sendRunAttach, sendTemplateLiveMessage,
  setBuildHubKeepAliveInBackground,
  type AccountBuildSession, type RelayedBuildEvent,
  type RemoteRunAttachPayload
} from './buildHubSocket'
import type { AgentStreamEvent } from './localBuildAgentClient'
import {
  appendLinesWithCap,
  appendSessionWithCap
} from './buildRunHelpers'
import {
  createPlaceholderObserverRun,
  hasActiveAccountBuilds
} from './buildRuntimeHelpers'
import {
  shouldOwnRunSideEffects
} from './buildSyncEngine'

import type { StoreApi } from 'zustand'
import type { BuildRuntimeState, RemoteRunCallbackEntry } from './buildRuntimeStore'

interface PendingOutputChunk {
  stream: 'stdout' | 'stderr' | 'meta'
  text: string
}

export function createBuildRunEvents(
  store: StoreApi<BuildRuntimeState>,
  onSlotsMayBeAvailable?: () => void,
) {
  let lineSeq = 1
  let flushTimer: number | null = null
  let flushMode: 'raf' | 'timeout' | null = null
  const pendingOutputMap = new Map<string, PendingOutputChunk[]>()
  const activeRemoteRuns = new Map<string, { profileId: string; sessionId: string }>()
  const remoteRunCallbacks = new Map<string, RemoteRunCallbackEntry>()
  const activeLocalAgentRunIds = new Set<string>()
  const autoAttachInFlight = new Set<string>()
  const attachRunInFlight = new Set<string>()

  function nextLineId(): number {
    return lineSeq++
  }

  function syncBackgroundKeepAlive(): void {
    const s = store.getState()
    const active = hasActiveAccountBuilds({
      accountSessions: s.accountSessions,
      activeLocalRunCount: s.activeLocalRuns.length,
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
    store.setState((state) => ({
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

    store.setState((state) => ({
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
        store.getState().onlineAgents.find((a) => a.profileId === profileId)?.machineName ||
        'PC Remote'
      cb.onOutputComplete(cb.rawOutput, endEvt.exitCode, endEvt.durationMs, machineName)
    }
    if (isOwnerTab && endEvt.completedEnvs?.length && cb?.onCompletedEnvs) {
      void cb.onCompletedEnvs(endEvt.completedEnvs).then((syncNote) => {
        if (syncNote) {
          store.setState((state) => ({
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
          store.getState().onlineAgents.find((a) => a.profileId === profileId)?.machineName ||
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
        store.setState((state) => {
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
              noteId: hint?.noteId,
              projectId: hint?.projectId,
              envId: hint?.envId,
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
      const candidates = remoteRuns.filter((r) => r.active && !r.isExec).slice(0, 12)
      if (
        candidates.length === 0 &&
        store.getState().runs.length === 0 &&
        remoteRuns.length > 0
      ) {
        candidates.push(remoteRuns[0])
      }
      for (const summary of candidates) {
        if (!summary?.runId) continue
        if (activeLocalAgentRunIds.has(summary.runId)) continue
        const existing = store.getState().runs.find((r) => r.id === summary.runId)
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

    // Handle per-tag account conflict reply from DO / Agent
    if (evt.type === 'run_end' && evt.code === 'BUILD_TAG_BUSY') {
      if (cb?.timeoutTimer !== undefined) window.clearTimeout(cb.timeoutTimer)
      remoteRunCallbacks.delete(runId)
      activeRemoteRuns.delete(runId)
      const activeSess = evt.activeSession
      store.setState((state) => {
        const remainingRuns = state.runs.filter((r) => r.id !== sessionId)
        const nextSessions = state.accountSessions.filter((s) => s.runId !== runId)
        if (activeSess && !nextSessions.some((s) => s.runId === activeSess.runId)) {
          nextSessions.push(activeSess)
        }
        return {
          runs: remainingRuns,
          accountSessions: nextSessions,
          activeRunId: activeSess?.runId ?? remainingRuns[remainingRuns.length - 1]?.id ?? null,
          terminalOpen: true,
          terminalCollapsed: false,
        }
      })
      if (activeSess) {
        attachSingleRun(activeSess.profileId, activeSess.runId, activeSess)
      }
      toast.error(
        evt.error || 'Tag này đang được build ở phiên khác trên cùng tài khoản. Đã mở phiên đang chạy.',
      )
      syncBackgroundKeepAlive()
      onSlotsMayBeAvailable?.()
      return
    }

    // Handle legacy agent (< v2.7.0) single-build rejection without locking future builds
    if (evt.type === 'run_end' && evt.code === 'ACCOUNT_BUILD_BUSY') {
      if (cb?.timeoutTimer !== undefined) window.clearTimeout(cb.timeoutTimer)
      remoteRunCallbacks.delete(runId)
      activeRemoteRuns.delete(runId)
      const legacyMsg =
        'Local Agent trên PC đang ở bản cũ (< v2.7.0) chỉ hỗ trợ 1 build cùng lúc. Hãy cập nhật Local Agent lên v2.7.0 để chạy build song song.'
      store.setState((state) => ({
        accountSessions: state.accountSessions.filter((s) => s.runId !== runId),
        runs: state.runs.map((r) =>
          r.id === sessionId
            ? {
                ...r,
                status: 'error',
                durationMs: Date.now() - r.startedAt,
                lines: appendLinesWithCap(r.lines, [
                  { id: nextLineId(), stream: 'stderr', text: `\n✗ ${legacyMsg}\n` },
                ]),
              }
            : r,
        ),
        terminalOpen: true,
        terminalCollapsed: false,
      }))
      toast.error(legacyMsg)
      syncBackgroundKeepAlive()
      onSlotsMayBeAvailable?.()
      return
    }

    if (evt.type === 'run_start') {
      if ((cb?.isExec || evt.isExec) && !cb) return
      if (!cb?.isExec) {
        if (payload.profileId) {
          activeRemoteRuns.set(runId, { profileId: payload.profileId, sessionId })
        }
        const machineName =
          store.getState().onlineAgents.find((a) => a.profileId === payload.profileId)
            ?.machineName || 'PC Remote'
        store.setState((state) => {
          if (state.runs.some((r) => r.id === sessionId)) {
            return {
              runs: state.runs.map((r) =>
                r.id === sessionId
                  ? {
                      ...r,
                      agentRunId: runId,
                      ...(evt.noteId ? { noteId: evt.noteId } : {}),
                      ...(evt.projectId ? { projectId: evt.projectId } : {}),
                      ...(evt.envId ? { envId: evt.envId } : {}),
                      ...(r.steps.length === 0 && evt.steps?.length
                        ? { steps: evt.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' as const })) }
                        : {}),
                    }
                  : r,
              ),
            }
          }
          const matchedSession = state.accountSessions.find((s) => s.runId === runId)
          const placeholder = createPlaceholderObserverRun({
            runId: sessionId,
            title: evt.title || matchedSession?.title || (isOwnerTab ? 'Remote Build' : `Remote · ${machineName}`),
            cwd: evt.cwd,
            machineName,
            startedAt: evt.startedAt,
            noteId: evt.noteId || matchedSession?.noteId,
            projectId: evt.projectId || matchedSession?.projectId,
            envId: evt.envId || matchedSession?.envId,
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
    } else if (!cb?.isExec && !store.getState().runs.some((r) => r.id === sessionId)) {
      // Mid-build join: create placeholder immediately so ZERO events are dropped, then backfill
      const machineName =
        store.getState().onlineAgents.find((a) => a.profileId === payload.profileId)
          ?.machineName || 'PC Remote'
      store.setState((state) => {
        const matchedSession = state.accountSessions.find((s) => s.runId === runId)
        return {
          runs: appendSessionWithCap(
            state.runs,
            createPlaceholderObserverRun({
              runId: sessionId,
              machineName,
              title: matchedSession?.title,
              noteId: matchedSession?.noteId,
              projectId: matchedSession?.projectId,
              envId: matchedSession?.envId,
            }),
          ),
          activeRunId: state.activeRunId || sessionId,
        }
      })
      if (payload.profileId) {
        attachSingleRun(payload.profileId, runId)
      }
    }

    if (!cb?.isExec) {
      applyStreamEvent(sessionId, evt)
    }

    if (evt.type === 'run_end') {
      finalizeRemoteCallback(runId, sessionId, payload.profileId, evt, isOwnerTab)
      store.setState((state) =>
        state.accountSessions.some((s) => s.runId === runId)
          ? { accountSessions: state.accountSessions.filter((s) => s.runId !== runId) }
          : state,
      )
      if (!cb?.isExec && !isOwnerTab && evt.ok && typeof document !== 'undefined' && document.hidden) {
        toast.success('Build nền đã hoàn tất ✓')
      }
      if (!cb?.isExec) {
        onSlotsMayBeAvailable?.()
      }
    }
    syncBackgroundKeepAlive()
  }

  function clearPendingOutput() {
    pendingOutputMap.clear()
    if (flushTimer !== null) {
      if (flushMode === 'raf') window.cancelAnimationFrame(flushTimer)
      else window.clearTimeout(flushTimer)
      flushTimer = null
      flushMode = null
    }
  }

  return {
    activeRemoteRuns, remoteRunCallbacks, activeLocalAgentRunIds,
    attachSingleRun, attachRemoteRunsForProfile, handleHubBuildEvent,
    applyStreamEvent, nextLineId, syncBackgroundKeepAlive,
    clearPendingOutput, pendingOutputMap,
  }
}
