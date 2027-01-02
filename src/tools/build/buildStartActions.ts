import toast from 'react-hot-toast'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import {
  sendHubMessage, sendTemplateLiveMessage, type AccountBuildSession
} from './buildHubSocket'
import {
  clampMaxConcurrentRuns,
  execLocalCommand,
  startBuildRun
} from './localBuildAgentClient'
import {
  appendLinesWithCap,
  appendSessionWithCap
} from './buildRunHelpers'
import {
  buildTagKeys,
  countActiveBuildsForTarget,
  findConflictingBuildTag,
} from './buildRuntimeHelpers'
import {
  resetStepsForInPlaceRetry
} from './buildSyncEngine'
import type { StoreApi } from 'zustand'
import type {
  BuildRuntimeState,
  ActiveLocalBuildRef,
  StartAccountBuildParams,
  StartQuickCommandParams,
  StartRuntime,
} from './buildRuntimeStore'

export interface QueuedAccountBuildJob {
  sessionId: string
  targetKey: string
  maxConcurrent: number
  params: StartAccountBuildParams
}

type Runtime = Pick<StoreApi<BuildRuntimeState>, 'getState' | 'setState'> & StartRuntime

function upsertAccountSession(
  list: AccountBuildSession[],
  session: AccountBuildSession,
): AccountBuildSession[] {
  const idx = list.findIndex((s) => s.runId === session.runId)
  if (idx >= 0) {
    return list.map((s, i) => (i === idx ? session : s))
  }
  return [...list, session]
}

export function buildStartActions({
  getState: get,
  setState: set,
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
}: Runtime) {

  function getRemoteRunProfileMap(): Map<string, string> {
    const out = new Map<string, string>()
    for (const [runId, info] of activeRemoteRuns.entries()) {
      out.set(runId, info.profileId)
      out.set(info.sessionId, info.profileId)
    }
    return out
  }

  function pruneDroppedMeta(ids: string[]): void {
    for (const id of ids) runRetryMetaMap.delete(id)
  }

  function dispatchBuildRun(
    sessionId: string,
    params: StartAccountBuildParams,
    opts: { waitedInQueue: boolean; alreadyInserted: boolean },
  ): { started: boolean; sessionId?: string } {
    const state = get()
    const reuse = params.reuseSession
    const dividerLine =
      reuse && !opts.alreadyInserted
        ? {
            id: nextLineId(),
            stream: 'meta' as const,
            text: `\n──────── ↻ ${reuse.retryLabel} ────────\n`,
          }
        : null
    const dequeueLine = opts.waitedInQueue
      ? {
          id: nextLineId(),
          stream: 'meta' as const,
          text: '▶ Đến lượt thực thi...\n',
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
      const extraLines = [dividerLine, dequeueLine, metaLine].filter(
        (l): l is NonNullable<typeof l> => l !== null,
      )
      remoteRunCallbacks.set(remoteRunId, {
        sessionId,
        onCompletedEnvs: params.onCompletedEnvs,
        projectId: params.projectId,
        envId: params.envId,
        rawOutput: '',
      })
      activeRemoteRuns.set(remoteRunId, { profileId: targetProfileId, sessionId })

      const incomingTagKeys = buildTagKeys(params.templateNoteId, params.projectId, params.envId)
      const optimisticSession: AccountBuildSession = {
        runId: remoteRunId,
        profileId: targetProfileId,
        machineName,
        originClientId: CLIENT_TAB_ID,
        title: params.title,
        noteId: params.templateNoteId,
        projectId: params.projectId,
        envId: params.envId,
        tagKeys: incomingTagKeys,
        versionValue: params.versionValue,
        startedAt: Date.now(),
        expiresAt: Date.now() + 30 * 60 * 1000,
      }

      set((prev) => {
        const nextRuns =
          reuse || opts.alreadyInserted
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
                      noteId: params.templateNoteId,
                      projectId: params.projectId,
                      envId: params.envId,
                      steps:
                        reuse && !opts.alreadyInserted
                          ? resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode)
                          : r.steps,
                      lines: appendLinesWithCap(r.lines, extraLines),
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
                  noteId: params.templateNoteId,
                  projectId: params.projectId,
                  envId: params.envId,
                  lines: extraLines,
                  steps: params.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
                },
                pruneDroppedMeta,
              )
        return {
          runs: nextRuns,
          accountSessions: upsertAccountSession(prev.accountSessions, optimisticSession),
          activeRunId: opts.waitedInQueue ? prev.activeRunId || sessionId : sessionId,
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
          accountSessions: prev.accountSessions.filter((s) => s.runId !== remoteRunId),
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
        drainBuildQueue()
        return { started: false }
      }
      syncBackgroundKeepAlive()
      if (!opts.waitedInQueue) {
        getRuntimeChannel()?.postMessage({ type: 'run_focus', runId: sessionId, sourceTab: CLIENT_TAB_ID })
      }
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
      noteId: params.templateNoteId,
      projectId: params.projectId,
      envId: params.envId,
    }
    const extraLocalLines = [dividerLine, dequeueLine].filter(
      (l): l is NonNullable<typeof l> => l !== null,
    )
    set((prev) => {
      const nextRuns =
        reuse || opts.alreadyInserted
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
                    noteId: params.templateNoteId,
                    projectId: params.projectId,
                    envId: params.envId,
                    steps:
                      reuse && !opts.alreadyInserted
                        ? resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode)
                        : r.steps,
                    lines: extraLocalLines.length > 0 ? appendLinesWithCap(r.lines, extraLocalLines) : r.lines,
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
                noteId: params.templateNoteId,
                projectId: params.projectId,
                envId: params.envId,
                lines: extraLocalLines,
                steps: params.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
              },
              pruneDroppedMeta,
            )
      return {
        runs: nextRuns,
        activeLocalRuns: [...prev.activeLocalRuns.filter((r) => r.sessionId !== sessionId), localRef],
        activeRunId: opts.waitedInQueue ? prev.activeRunId || sessionId : sessionId,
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
            templateNoteId: params.templateNoteId,
            projectId: params.projectId,
            envId: params.envId,
          },
          (evt) => {
            if (evt.type === 'run_start') {
              localAgentRunId = evt.runId
              activeLocalAgentRunIds.add(evt.runId)
              set((prev) => ({
                activeLocalRuns: prev.activeLocalRuns.map((r) =>
                  r.sessionId === sessionId ? { ...r, agentRunId: evt.runId } : r,
                ),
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
          activeLocalRuns: prev.activeLocalRuns.filter((r) => r.sessionId !== sessionId),
        }))
        syncBackgroundKeepAlive()
        drainBuildQueue()
      }
    })()

    return { started: true, sessionId }
  }

  function drainBuildQueue(): void {
    if (queuedBuildJobs.length === 0) return
    const remoteMap = getRemoteRunProfileMap()
    let idx = 0
    while (idx < queuedBuildJobs.length) {
      const job = queuedBuildJobs[idx]
      const state = get()
      const activeForTarget = countActiveBuildsForTarget({
        targetKey: job.targetKey,
        accountSessions: state.accountSessions,
        activeLocalRunCount: state.activeLocalRuns.length,
        runs: state.runs,
        remoteRunProfileByRunId: remoteMap,
      })
      if (activeForTarget < job.maxConcurrent) {
        queuedBuildJobs.splice(idx, 1)
        const dispatched = dispatchBuildRun(job.sessionId, job.params, {
          waitedInQueue: true,
          alreadyInserted: true,
        })
        if (dispatched.started && job.targetKey !== '__local__') {
          remoteMap.set(job.sessionId, job.targetKey)
        }
        continue
      }
      idx += 1
    }
  }

  function setTargetMaxConcurrentRuns(targetKey: string, maxConcurrent: number): void {
    const clamped = clampMaxConcurrentRuns(maxConcurrent)
    let changed = false
    for (const job of queuedBuildJobs) {
      if (job.targetKey === targetKey && job.maxConcurrent !== clamped) {
        job.maxConcurrent = clamped
        changed = true
      }
    }
    if (changed) {
      drainBuildQueue()
    }
  }

  return {
    drainBuildQueue,
    setTargetMaxConcurrentRuns,

    startAccountBuildRun: (params: StartAccountBuildParams) => {
      const state = get()
      const reuse = params.reuseSession
      const incomingTagKeys = buildTagKeys(params.templateNoteId, params.projectId, params.envId)
      if (incomingTagKeys.length > 0) {
        const conflict = findConflictingBuildTag({
          incomingTagKeys,
          excludeRunId: reuse?.sessionId,
          accountSessions: state.accountSessions,
          activeLocalRuns: state.activeLocalRuns,
          runs: state.runs,
        })
        if (conflict) {
          toast.error(
            `Tag "${conflict.title}" đang được build (${conflict.machineName}). Mỗi tag chỉ cho phép 1 phiên build cùng lúc trên cùng tài khoản.`,
          )
          const existingRun = state.runs.find(
            (r) => r.id === conflict.runId || r.agentRunId === conflict.runId,
          )
          if (existingRun) {
            set({ activeRunId: existingRun.id, terminalOpen: true, terminalCollapsed: false })
          } else if (conflict.session) {
            attachSingleRun(conflict.session.profileId, conflict.session.runId, conflict.session)
            set({
              activeRunId: conflict.session.runId,
              terminalOpen: true,
              terminalCollapsed: false,
            })
          } else {
            set({ terminalOpen: true, terminalCollapsed: false })
          }
          return { started: false, busy: true }
        }
      }

      const sessionId = reuse ? reuse.sessionId : crypto.randomUUID()
      if (!reuse) {
        runRetryMetaMap.set(sessionId, {
          baseTitle: params.baseTitle || params.title,
          cwd: params.cwd,
          allowHomeFallback: params.allowHomeFallback,
          steps: params.steps,
          templateNoteId: params.templateNoteId,
          projectId: params.projectId,
          envId: params.envId,
          versionValue: params.versionValue,
          onCompletedEnvs: params.onCompletedEnvs,
        })
      }

      const targetKey = params.transport.mode === 'cloud' ? params.transport.profileId : '__local__'
      const maxConcurrent = clampMaxConcurrentRuns(params.profileSnapshot.maxConcurrentRuns)
      const activeForTarget = countActiveBuildsForTarget({
        targetKey,
        accountSessions: state.accountSessions,
        activeLocalRunCount: state.activeLocalRuns.length,
        runs: state.runs,
        remoteRunProfileByRunId: getRemoteRunProfileMap(),
      })

      if (activeForTarget >= maxConcurrent) {
        const dividerLine = reuse
          ? {
              id: nextLineId(),
              stream: 'meta' as const,
              text: `\n──────── ↻ ${reuse.retryLabel} ────────\n`,
            }
          : null
        const queueLine = {
          id: nextLineId(),
          stream: 'meta' as const,
          text: `⏳ Đang chờ hàng đợi (tối đa ${maxConcurrent} terminal chạy cùng lúc)...\n`,
        }
        const machineName =
          params.transport.mode === 'cloud'
            ? state.onlineAgents.find(
                (a) => params.transport.mode === 'cloud' && a.profileId === params.transport.profileId,
              )?.machineName ||
              params.machineName ||
              'PC Remote'
            : params.machineName || params.profileSnapshot.name
        const queueLines = dividerLine ? [dividerLine, queueLine] : [queueLine]

        set((prev) => ({
          runs: reuse
            ? prev.runs.map((r) =>
                r.id === sessionId
                  ? {
                      ...r,
                      agentRunId: null,
                      status: 'queued' as const,
                      startedAt: Date.now(),
                      durationMs: undefined,
                      noteSyncStatus: undefined,
                      remoteLabel: machineName,
                      isExec: false,
                      noteId: params.templateNoteId,
                      projectId: params.projectId,
                      envId: params.envId,
                      steps: resetStepsForInPlaceRetry(r.steps, reuse.startIndex, reuse.mode),
                      lines: appendLinesWithCap(r.lines, queueLines),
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
                  status: 'queued',
                  startedAt: Date.now(),
                  canRetry: params.steps.length > 0,
                  remoteLabel: machineName,
                  isExec: false,
                  noteId: params.templateNoteId,
                  projectId: params.projectId,
                  envId: params.envId,
                  lines: queueLines,
                  steps: params.steps.map((s) => ({ id: s.id, label: s.label, status: 'pending' })),
                },
                pruneDroppedMeta,
              ),
          activeRunId: reuse ? sessionId : prev.activeRunId || sessionId,
          terminalOpen: true,
          terminalCollapsed: false,
        }))

        queuedBuildJobs.push({ sessionId, targetKey, maxConcurrent, params })
        const queuePos = queuedBuildJobs.length
        toast(`Đã xếp hàng chờ (#${queuePos}): ${params.title}`, { icon: '⏳' })
        syncBackgroundKeepAlive()
        return { started: true, queued: true, sessionId }
      }

      return dispatchBuildRun(sessionId, params, { waitedInQueue: false, alreadyInserted: false })
    },

    startQuickCommand: (params: StartQuickCommandParams) => {
      // Quick shell commands bypass build concurrency queue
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
  }
}
