import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import { getNote } from '@/tools/notes/services/noteService'
import type { Note } from '@/tools/notes/types/note'
import {
  incrementNumericString,
  maskSecretCommand,
  type BuildCommandStep,
} from '../buildNoteParser'
import {
  buildStepsForSchemaCombo,
  interpolateCommandVars,
  loadTemplateSchemaFromContent,
  resolveTemplateVariablesMap,
  type BuildTemplateSchema,
  type TemplateComboBuild,
  type TemplateProject,
} from '../buildTemplateSchema'
import {
  resolveTargetCwd,
  revertNoteEnvVarSafely,
  stopBuildRun,
  type AgentHealthResponse,
  type BuildMachineProfile,
  type BuildToolStoreState,
} from '../localBuildAgentClient'
import {
  fetchSharedEnvFast,
  fetchTemplateVersionsFast,
  type CloudSharedEnvItem,
  type OnlinePcAgent,
} from '../buildApiClient'
import { isBuildHubConnected, sendHubMessage } from '../buildHubSocket'
import {
  evaluatePendingDeployGuard,
  reconcilePreBuildVersions,
  sliceStepsForRetry,
} from '../buildSyncEngine'
import {
  appendK8sVersionLog,
  buildPreOverwriteLogEntry,
  clearRecentBuild,
  loadRecentBuilds,
  type K8sDiscoveredImage,
  type K8sDriftItem,
  type K8sVersionLogEntry,
  type RecentBuildRecord,
} from '../k8sVersionCheck'
import type { TerminalRunSession } from '../components/AnsiTerminalPanel'
import type { PendingGuardState } from '../components/BuildPendingGuardModal'
import type { PlannedVarInfo } from '../components/BuildTargetCard'
import {
  appendLinesWithCap,
  appendSessionWithCap,
  type QueuedRunJob,
  type RunRetryMeta,
} from '../buildRunHelpers'

export interface UseBuildRunOrchestratorParams {
  activeNoteId: string
  activeProfile: BuildMachineProfile
  effectiveProfile: BuildMachineProfile
  schema: BuildTemplateSchema
  storeState: BuildToolStoreState
  isStructured: boolean
  canEditNote: boolean
  user: { email?: string | null; displayName?: string | null } | null
  userId: string | null
  recentBuilds: Record<string, RecentBuildRecord>
  k8sDriftByProject: Record<string, Record<string, K8sDriftItem>>
  templateCurrentVars: Record<string, string>
  varOverrides: Record<string, string>
  plannedVarsMap: Record<string, PlannedVarInfo>
  resolvedBuildVars: Record<string, string>
  effectiveTerminalEnvVars: Record<string, string>
  profilePathEnvMap: Record<string, string>
  cloudSharedEnv: CloudSharedEnvItem[]
  isMobileMode: boolean
  noteRef: MutableRefObject<Note | null>
  versionsEtagRef: MutableRefObject<string | null>
  sharedEnvEtagRef: MutableRefObject<string | null>
  handleScanK8sRef: MutableRefObject<
    (
      onlyEnvIds?: string | string[],
      opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean },
    ) => Promise<Record<string, K8sDiscoveredImage[]>>
  >
  syncCompletedProjectEnvsRef: MutableRefObject<
    (
      project: TemplateProject,
      completedEnvIds: string[],
      plannedMapSnapshot?: Record<string, PlannedVarInfo>,
    ) => Promise<string | null>
  >
  runRetryMetaRef: MutableRefObject<Map<string, RunRetryMeta>>
  selectedRemoteProfileIdRef: MutableRefObject<string | null>
  onlineAgentsRef: MutableRefObject<OnlinePcAgent[]>
  agentHealthRef: MutableRefObject<AgentHealthResponse | null>
  pendingBuildActionRef: MutableRefObject<((pickedRemoteId: string | null) => void) | null>
  lineSeqRef: MutableRefObject<number>
  remoteRunCallbacksRef: MutableRefObject<Map<string, { sessionId: string; isExec?: boolean; rawOutput: string }>>
  activeRemoteRunsRef: MutableRefObject<Map<string, { profileId: string; sessionId: string }>>
  activeRunningIdsRef: MutableRefObject<Set<string>>
  maxConcurrentRunsRef: MutableRefObject<number>
  queuedJobsRef: MutableRefObject<QueuedRunJob[]>
  abortControllersRef: MutableRefObject<Map<string, AbortController>>
  executeRunProjectEnvDirect: (
    project: TemplateProject,
    envId: string,
    extraVars?: Record<string, string>,
    skipPendingCheckForVars?: Record<string, string>,
  ) => Promise<void>
  getScannableK8sEnvIds: (envIds: string[]) => string[]
  applyPreBuildK8sCheck: (opts: {
    project: TemplateProject
    targetEnvIds: string[]
    scannableEnvIds: string[]
    k8sImagesResult: Record<string, K8sDiscoveredImage[]>
    freshStrategy: BuildToolStoreState['versionStrategy']
    freshPlannedMap: Record<string, PlannedVarInfo>
    freshResolvedBuildVars: Record<string, string>
    manualOverrideKeys: Set<string>
  }) => void
  launchRun: (opts: {
    title: string
    baseTitle?: string
    cwd: string
    allowHomeFallback?: boolean
    steps: BuildCommandStep[]
    projectId?: string
    envId?: string
    overrideEnvVars?: Record<string, string>
    overrideSecretValues?: string[]
    onCompletedEnvs?: (envs: string[]) => Promise<string | null>
    reuseSession?: {
      sessionId: string
      startIndex: number
      mode: 'from-step' | 'single-step'
      retryLabel: string
    }
  }) => Promise<void>
  loadNote: (targetId: string, silent?: boolean, bypassCache?: boolean) => Promise<void>
  handleOpenLocalAgent: () => Promise<void>
  drainRunQueue: () => void
  setPendingGuard: (val: PendingGuardState | null) => void
  setK8sLogs: (next: K8sVersionLogEntry[]) => void
  setRecentBuilds: (next: Record<string, RecentBuildRecord>) => void
  setVarOverrides: Dispatch<SetStateAction<Record<string, string>>>
  setPreBuildCheckingProjectIds: Dispatch<SetStateAction<Set<string>>>
  setCloudSharedEnv: (items: CloudSharedEnvItem[]) => void
  setPcPickerOpen: (open: boolean) => void
  setRuns: Dispatch<SetStateAction<TerminalRunSession[]>>
  setTerminalOpen: (open: boolean) => void
  setTerminalCollapsed: (collapsed: boolean) => void
  setActiveRunId: (id: string | null) => void
}

export function useBuildRunOrchestrator({
  activeNoteId,
  activeProfile,
  effectiveProfile,
  schema,
  storeState,
  isStructured,
  canEditNote,
  user,
  userId,
  recentBuilds,
  k8sDriftByProject,
  templateCurrentVars,
  varOverrides,
  plannedVarsMap,
  resolvedBuildVars,
  effectiveTerminalEnvVars,
  profilePathEnvMap,
  cloudSharedEnv,
  isMobileMode,
  noteRef,
  versionsEtagRef,
  sharedEnvEtagRef,
  handleScanK8sRef,
  syncCompletedProjectEnvsRef,
  runRetryMetaRef,
  selectedRemoteProfileIdRef,
  onlineAgentsRef,
  agentHealthRef,
  pendingBuildActionRef,
  lineSeqRef,
  remoteRunCallbacksRef,
  activeRemoteRunsRef,
  activeRunningIdsRef,
  maxConcurrentRunsRef,
  queuedJobsRef,
  abortControllersRef,
  executeRunProjectEnvDirect,
  getScannableK8sEnvIds,
  applyPreBuildK8sCheck,
  launchRun,
  loadNote,
  handleOpenLocalAgent,
  drainRunQueue,
  setPendingGuard,
  setK8sLogs,
  setRecentBuilds,
  setVarOverrides,
  setPreBuildCheckingProjectIds,
  setCloudSharedEnv,
  setPcPickerOpen,
  setRuns,
  setTerminalOpen,
  setTerminalCollapsed,
  setActiveRunId,
}: UseBuildRunOrchestratorParams) {
  const handleRunProjectEnv = useCallback(
    async (project: TemplateProject, envId: string) => {
      const envSpec = project.envs.find((pe) => pe.envId === envId)
      if (envSpec?.versionVarKey) {
        const guard = evaluatePendingDeployGuard({
          projectId: project.id,
          envId,
          varKey: envSpec.versionVarKey,
          recentBuild: recentBuilds[envSpec.versionVarKey],
          drift: k8sDriftByProject[project.id]?.[envId],
        })
        if (guard.shouldPrompt && guard.builtValue) {
          setPendingGuard({
            project,
            envId,
            varKey: envSpec.versionVarKey,
            previousValue: guard.previousValue,
            builtValue: guard.builtValue,
            k8sTag: guard.k8sTag,
          })
          return
        }
      }
      await executeRunProjectEnvDirect(project, envId)
    },
    [executeRunProjectEnvDirect, k8sDriftByProject, recentBuilds, setPendingGuard],
  )

  const handleRevertPendingBuild = useCallback(
    async (project: TemplateProject, envId: string, varKey: string) => {
      if (!canEditNote) {
        toast.error('Bạn chỉ có quyền xem cấu hình này.')
        return
      }
      const recent = recentBuilds[varKey]
      const prevVal = recent?.previousValue
      if (!prevVal) {
        toast.error('Không tìm thấy version trước đó để hoàn tác.')
        return
      }
      const ok = await confirmDialog(
        'Hoàn tác version vừa build?',
        `Đưa ${varKey} từ ${templateCurrentVars[varKey] ?? '?'} về lại ${prevVal}? Hệ thống sẽ lưu snapshot log trước khi hoàn tác và đồng bộ cho các máy khác.`,
        'Hoàn tác ver',
      )
      if (!ok) return
      const envLabel = schema.environments.find((e) => e.id === envId)?.label || envId
      setK8sLogs(
        appendK8sVersionLog(
          buildPreOverwriteLogEntry({
            action: 'build-cancel-revert',
            profileId: effectiveProfile.id,
            profileName: effectiveProfile.name,
            noteId: activeNoteId,
            sources: ['manual-cancel-revert'],
            changes: [
              {
                varKey,
                projectName: project.name,
                envId,
                envLabel,
                previousValue: templateCurrentVars[varKey] ?? '?',
                nextValue: prevVal,
                wasRevertRisk: false,
              },
            ],
          }),
        ),
      )
      try {
        await revertNoteEnvVarSafely(
          activeNoteId,
          varKey,
          prevVal,
          user?.email ?? user?.displayName ?? null,
        )
        clearRecentBuild(activeNoteId, varKey)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          delete next[varKey]
          return next
        })
        versionsEtagRef.current = null
        await loadNote(activeNoteId, true, true)
        toast.success(`Đã hoàn tác ${varKey} → ${prevVal} ✓`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi hoàn tác version')
      }
    },
    [
      activeNoteId,
      canEditNote,
      effectiveProfile.id,
      effectiveProfile.name,
      loadNote,
      recentBuilds,
      schema.environments,
      setK8sLogs,
      setRecentBuilds,
      setVarOverrides,
      templateCurrentVars,
      user?.displayName,
      user?.email,
      versionsEtagRef,
    ],
  )

  const handleRunProjectCombo = useCallback(
    async (project: TemplateProject, combo: TemplateComboBuild) => {
      let freshStrategy = storeState.versionStrategy
      const freshPlannedMap: Record<string, PlannedVarInfo> = { ...plannedVarsMap }
      let freshResolvedBuildVars: Record<string, string> = { ...resolvedBuildVars }
      let freshTerminalEnvVars: Record<string, string> = effectiveTerminalEnvVars
      let freshSecretValues: string[] | undefined

      const scannableEnvIds = getScannableK8sEnvIds(combo.envIds)
      setPreBuildCheckingProjectIds((prev) => {
        const next = new Set(prev)
        next.add(project.id)
        return next
      })
      let k8sImagesResult: Record<string, K8sDiscoveredImage[]> = {}
      let versionsResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchTemplateVersionsFast>>>
      let sharedEnvResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchSharedEnvFast>> | null>
      try {
        const [vRes, sRes, kRes] = await Promise.allSettled([
          fetchTemplateVersionsFast(activeNoteId, versionsEtagRef.current),
          userId ? fetchSharedEnvFast(userId, sharedEnvEtagRef.current) : Promise.resolve(null),
          scannableEnvIds.length > 0
            ? handleScanK8sRef.current(scannableEnvIds, {
                openModal: false,
                silent: true,
                showLoading: true,
              })
            : Promise.resolve({} as Record<string, K8sDiscoveredImage[]>),
        ])
        versionsResult = vRes
        sharedEnvResult = sRes
        if (kRes.status === 'fulfilled' && kRes.value) {
          k8sImagesResult = kRes.value
        }
      } finally {
        setPreBuildCheckingProjectIds((prev) => {
          if (!prev.has(project.id)) return prev
          const next = new Set(prev)
          next.delete(project.id)
          return next
        })
      }

      if (sharedEnvResult.status === 'fulfilled' && sharedEnvResult.value && !sharedEnvResult.value.notModified) {
        const freshSharedItems = sharedEnvResult.value.sharedEnv
        sharedEnvEtagRef.current = sharedEnvResult.value.etag
        setCloudSharedEnv(freshSharedItems)
        const freshSharedMap: Record<string, string> = {}
        for (const item of freshSharedItems) {
          if (item.isSecret && !item.envValue) continue
          freshSharedMap[item.envKey] = item.envValue
        }
        freshSecretValues = freshSharedItems
          .filter((e) => e.isSecret && e.envValue.length >= 3)
          .map((e) => e.envValue)
        freshTerminalEnvVars = {
          ...freshSharedMap,
          ...profilePathEnvMap,
          ...(effectiveProfile.envVars ?? {}),
        }
        const baseTemplate = resolveTemplateVariablesMap(schema)
        const plannedOverrides: Record<string, string> = {}
        for (const [k, info] of Object.entries(freshPlannedMap)) {
          plannedOverrides[k] = info.buildValue
        }
        freshResolvedBuildVars = {
          ...freshSharedMap,
          ...baseTemplate,
          ...profilePathEnvMap,
          ...(effectiveProfile.envVars ?? {}),
          ...plannedOverrides,
        }
      }

      if (versionsResult.status === 'fulfilled' && !versionsResult.value.notModified) {
        const fast = versionsResult.value
        versionsEtagRef.current = fast.etag
        freshStrategy = fast.versionStrategy ?? storeState.versionStrategy
        let freshServerVars = fast.variables
        if (
          !isStructured &&
          Object.keys(freshServerVars).length === 0 &&
          fast.updatedAt > (noteRef.current?.updatedAt ?? 0)
        ) {
          const freshNote = await getNote(activeNoteId, { bypassCache: true }).catch(() => null)
          if (freshNote) {
            freshServerVars = resolveTemplateVariablesMap(
              loadTemplateSchemaFromContent(freshNote.content || '', freshNote.id).schema,
            )
          }
        }
        const rec = reconcilePreBuildVersions({
          templateVars: templateCurrentVars,
          freshServerVars,
          varOverrides,
          versionStrategy: freshStrategy,
        })
        const conflictKeySet = new Set(rec.overrideConflicts.map((c) => c.key))
        if (rec.overrideConflicts.length > 0) {
          toast(
            `Lưu ý: Server vừa nâng ${rec.overrideConflicts.map((c) => `${c.key}=${c.serverValue}`).join(', ')}, đang dùng override tay của bạn.`,
            { icon: '⚠️' },
          )
        }
        const nonConflictingUpdated = rec.updatedKeys.filter((k) => !conflictKeySet.has(k))
        if (nonConflictingUpdated.length > 0) {
          for (const key of nonConflictingUpdated) {
            const existing = freshPlannedMap[key]
            const freshVal = rec.effectiveVars[key]
            if (existing && freshVal !== undefined) {
              const isNum = /^\d+$/.test(freshVal.trim())
              const nextVal = isNum ? (incrementNumericString(freshVal) ?? freshVal) : freshVal
              const buildVal = freshStrategy === 'bump-then-build' ? nextVal : freshVal
              const savedVal = freshStrategy === 'bump-then-build' ? buildVal : nextVal
              freshPlannedMap[key] = {
                ...existing,
                currentValue: freshVal,
                buildValue: buildVal,
                savedValue: savedVal,
                isNumeric: isNum,
              }
              freshResolvedBuildVars[key] = buildVal
            }
          }
          toast(`Đã tự cập nhật config mới nhất trước khi build (${nonConflictingUpdated.join(', ')})`, { icon: '🔄' })
          void loadNote(activeNoteId, true, true)
        }
      }

      applyPreBuildK8sCheck({
        project,
        targetEnvIds: combo.envIds,
        scannableEnvIds,
        k8sImagesResult,
        freshStrategy,
        freshPlannedMap,
        freshResolvedBuildVars,
        manualOverrideKeys: new Set<string>(Object.keys(varOverrides)),
      })

      const cwd = resolveTargetCwd(
        effectiveProfile.workspaceRoot,
        project.relativePath,
        effectiveProfile.pathOverrides[project.id],
        effectiveProfile.envVars,
      )
      if (!cwd && !effectiveProfile.workspaceRoot.trim()) {
        toast.error('Vui lòng nhập Workspace Root hoặc đường dẫn riêng cho dự án.')
        return
      }
      const steps = buildStepsForSchemaCombo(schema, project, combo, freshResolvedBuildVars)
      await launchRun({
        title: `${project.name} · ${combo.label}`,
        cwd: cwd || effectiveProfile.workspaceRoot.trim(),
        allowHomeFallback: !cwd && !effectiveProfile.workspaceRoot.trim(),
        steps,
        projectId: project.id,
        envId: combo.envIds.join('+'),
        overrideEnvVars: freshTerminalEnvVars,
        overrideSecretValues: freshSecretValues,
        onCompletedEnvs: (envs) => syncCompletedProjectEnvsRef.current(project, envs, freshPlannedMap),
      })
    },
    [
      activeNoteId,
      applyPreBuildK8sCheck,
      effectiveProfile.envVars,
      effectiveProfile.pathOverrides,
      effectiveProfile.workspaceRoot,
      effectiveTerminalEnvVars,
      getScannableK8sEnvIds,
      handleScanK8sRef,
      isStructured,
      launchRun,
      loadNote,
      noteRef,
      plannedVarsMap,
      profilePathEnvMap,
      resolvedBuildVars,
      schema,
      setCloudSharedEnv,
      setPreBuildCheckingProjectIds,
      sharedEnvEtagRef,
      storeState.versionStrategy,
      syncCompletedProjectEnvsRef,
      templateCurrentVars,
      userId,
      varOverrides,
      versionsEtagRef,
    ],
  )

  const handleRetryRunStep = useCallback(
    async (run: TerminalRunSession, startIndex: number, mode: 'from-step' | 'single-step') => {
      if (run.status === 'running' || run.status === 'queued') return
      const meta = runRetryMetaRef.current.get(run.id)
      if (!meta) {
        toast.error('Không tìm thấy thông tin bước để thử lại.')
        return
      }
      const nextSteps = sliceStepsForRetry(meta.steps, startIndex, mode)
      if (nextSteps.length === 0) return
      const stepLabel = meta.steps[startIndex]?.label || `Bước ${startIndex + 1}`
      const retryLabel =
        mode === 'single-step'
          ? `Chạy lại bước #${startIndex + 1}: ${stepLabel}`
          : `Chạy tiếp từ bước #${startIndex + 1}/${meta.steps.length}: ${stepLabel}`
      await launchRun({
        ...meta,
        title: run.title,
        baseTitle: meta.baseTitle,
        steps: nextSteps,
        reuseSession: {
          sessionId: run.id,
          startIndex,
          mode,
          retryLabel,
        },
      })
    },
    [launchRun, runRetryMetaRef],
  )

  const handleRunSetup = useCallback(
    async (name: string, rawCommands: string[], cwd: string, allowHomeFallback: boolean) => {
      const steps: BuildCommandStep[] = rawCommands
        .map((c) => interpolateCommandVars(c.trim(), resolvedBuildVars))
        .filter(Boolean)
        .map((cmd, i) => ({
          id: `setup-${i + 1}`,
          label: maskSecretCommand(cmd).slice(0, 42),
          command: cmd,
        }))
      await launchRun({ title: name, cwd, allowHomeFallback, steps })
    },
    [launchRun, resolvedBuildVars],
  )

  const handleRunQuickCommand = useCallback(
    async (command: string, cwd: string, overrideRemoteProfileId?: string | null) => {
      const targetRemoteId =
        overrideRemoteProfileId !== undefined
          ? overrideRemoteProfileId
          : selectedRemoteProfileIdRef.current
      const liveOnlineAgents = onlineAgentsRef.current
      const remoteIsOnline = Boolean(
        targetRemoteId && liveOnlineAgents.some((a) => a.profileId === targetRemoteId),
      )
      const useRemote = Boolean(remoteIsOnline && isBuildHubConnected())
      if (!useRemote && !agentHealthRef.current) {
        if (isMobileMode || liveOnlineAgents.length > 0) {
          pendingBuildActionRef.current = (pickedRemoteId) => {
            void handleRunQuickCommand(command, cwd, pickedRemoteId)
          }
          setPcPickerOpen(true)
          return
        }
        void handleOpenLocalAgent()
        return
      }

      const sessionId = crypto.randomUUID()
      const title = command.slice(0, 24)
      const secretValues = cloudSharedEnv
        .filter((e) => e.isSecret && e.envValue.length >= 3)
        .map((e) => e.envValue)

      if (useRemote && targetRemoteId) {
        const machineName =
          liveOnlineAgents.find((a) => a.profileId === targetRemoteId)?.machineName || 'PC Remote'
        const session: TerminalRunSession = {
          id: sessionId,
          agentRunId: sessionId,
          title,
          cwd,
          status: 'running',
          startedAt: Date.now(),
          remoteLabel: machineName,
          lines: [
            {
              id: lineSeqRef.current++,
              stream: 'meta',
              text: `→ Gửi lệnh nhanh tới PC (${machineName})...\n`,
            },
          ],
          steps: [{ id: 'exec', label: command.slice(0, 36), status: 'running' }],
        }
        remoteRunCallbacksRef.current.set(sessionId, {
          sessionId,
          isExec: false,
          rawOutput: '',
        })
        activeRemoteRunsRef.current.set(sessionId, { profileId: targetRemoteId, sessionId })
        setRuns((prev) => appendSessionWithCap(prev, session))
        setTerminalOpen(true)
        setTerminalCollapsed(false)
        setActiveRunId(sessionId)
        const sent = sendHubMessage({
          type: 'build_exec',
          targetProfileId: targetRemoteId,
          runId: sessionId,
          title,
          cwd,
          shell: effectiveProfile.shell || 'auto',
          command,
          maskedValues: secretValues,
          env: effectiveTerminalEnvVars,
        })
        if (!sent) {
          remoteRunCallbacksRef.current.delete(sessionId)
          activeRemoteRunsRef.current.delete(sessionId)
          toast.error('Mất kết nối Build Hub WebSocket.')
        }
        return
      }

      const willQueue = activeRunningIdsRef.current.size >= maxConcurrentRunsRef.current
      const session: TerminalRunSession = {
        id: sessionId,
        agentRunId: null,
        title,
        cwd,
        status: willQueue ? 'queued' : 'running',
        startedAt: Date.now(),
        lines: willQueue
          ? [
              {
                id: lineSeqRef.current++,
                stream: 'meta',
                text: `⏳ Đang chờ hàng đợi (tối đa ${maxConcurrentRunsRef.current} terminal chạy cùng lúc)...\n`,
              },
            ]
          : [],
        steps: [{ id: 'exec', label: command.slice(0, 36), status: willQueue ? 'pending' : 'running' }],
      }
      queuedJobsRef.current.push({
        sessionId,
        kind: 'exec',
        title: session.title,
        cwd,
        command,
        waitedInQueue: willQueue,
        profileSnapshot: { ...effectiveProfile, envVars: effectiveTerminalEnvVars },
      })
      setRuns((prev) => appendSessionWithCap(prev, session))
      setTerminalOpen(true)
      setTerminalCollapsed(false)
      if (!willQueue) {
        setActiveRunId(sessionId)
      } else {
        const queuePos = queuedJobsRef.current.length
        toast(`Đã xếp hàng chờ (#${queuePos}): ${session.title}`, { icon: '⏳' })
      }
      drainRunQueue()
    },
    [
      activeRemoteRunsRef,
      activeRunningIdsRef,
      agentHealthRef,
      cloudSharedEnv,
      drainRunQueue,
      effectiveProfile,
      effectiveTerminalEnvVars,
      handleOpenLocalAgent,
      isMobileMode,
      lineSeqRef,
      maxConcurrentRunsRef,
      onlineAgentsRef,
      pendingBuildActionRef,
      queuedJobsRef,
      remoteRunCallbacksRef,
      selectedRemoteProfileIdRef,
      setActiveRunId,
      setPcPickerOpen,
      setRuns,
      setTerminalCollapsed,
      setTerminalOpen,
    ],
  )

  const handleStopRun = useCallback(
    async (run: TerminalRunSession) => {
      if (run.status === 'queued') {
        queuedJobsRef.current = queuedJobsRef.current.filter((j) => j.sessionId !== run.id)
        setRuns((prev) =>
          prev.map((r) =>
            r.id === run.id
              ? {
                  ...r,
                  status: 'aborted',
                  durationMs: 0,
                  lines: appendLinesWithCap(r.lines, [
                    { id: lineSeqRef.current++, stream: 'meta', text: '⊘ Đã huỷ khỏi hàng đợi.\n' },
                  ]),
                }
              : r,
          ),
        )
        toast('Đã huỷ lệnh đang chờ')
        return
      }
      const activeRemote =
        (run.agentRunId ? activeRemoteRunsRef.current.get(run.agentRunId) : undefined) ??
        activeRemoteRunsRef.current.get(run.id)
      if (activeRemote && isBuildHubConnected() && run.agentRunId) {
        sendHubMessage({
          type: 'build_stop',
          targetProfileId: activeRemote.profileId,
          runId: run.agentRunId,
        })
        toast('Đã gửi tín hiệu dừng lệnh tới PC Remote')
        return
      }
      if (run.agentRunId) {
        try {
          await stopBuildRun(activeProfile, run.agentRunId)
          toast('Đã gửi tín hiệu dừng lệnh (Ctrl+C)')
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Không thể dừng tiến trình')
        }
      } else {
        abortControllersRef.current.get(run.id)?.abort()
      }
    },
    [abortControllersRef, activeProfile, activeRemoteRunsRef, lineSeqRef, queuedJobsRef, setRuns],
  )

  return {
    handleRunProjectEnv,
    handleRevertPendingBuild,
    handleRunProjectCombo,
    handleRetryRunStep,
    handleRunSetup,
    handleRunQuickCommand,
    handleStopRun,
  }
}
