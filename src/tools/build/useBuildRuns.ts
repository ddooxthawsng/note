import { useAutoDeployK8s } from './useAutoDeployK8s'
import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { getNote } from '@/tools/notes/services/noteService'
import {
  incrementNumericString, type BuildCommandStep
} from './buildNoteParser'
import {
  buildStepsForSchemaEnv, loadTemplateSchemaFromContent, resolveTemplateVariablesMap, type TemplateProject
} from './buildTemplateSchema'
import { resolveTargetCwd, updateNoteEnvVarsSafely } from './localBuildAgentClient'
import {
  fetchSharedEnvFast,
  fetchTemplateVersionsFast
} from './buildApiClient'
import {
  isBuildHubConnected
} from './buildHubSocket'
import { useBuildRuntimeStore } from './buildRuntimeStore'
import { resolveBuildTransport } from './buildRuntimeHelpers'
import {
  planPostBuildK8sActions,
  reconcilePreBuildK8sVersions,
  reconcilePreBuildVersions
} from './buildSyncEngine'
import {
  isLikelyKubeconfigContent, loadRecentBuilds,
  recordRecentBuilds,
  type K8sDiscoveredImage, type K8sVersionLogEntry,
  type RecentBuildRecord
} from './k8sVersionCheck'
import { type PendingGuardState } from './components/BuildPendingGuardModal'
import { useBuildRunOrchestrator } from './hooks/useBuildRunOrchestrator'
import { type PlannedVarInfo } from './components/BuildTargetCard'
import type { AppUser } from '@/shared/types/user'
import type { useBuildStore } from './useBuildStore'
import type { useBuildPreferences } from './useBuildPreferences'
import type { useBuildTemplate } from './useBuildTemplate'
import type { useBuildAgent } from './useBuildAgent'
import type { useBuildCloud } from './useBuildCloud'
import type { useBuildVars } from './useBuildVars'

interface Options {
  setPcPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  handleScanK8sRef: React.MutableRefObject<(onlyEnvIds?: string | string[], opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean; }) => Promise<Record<string, K8sDiscoveredImage[]>>>
  setRecentBuilds: React.Dispatch<React.SetStateAction<Record<string, RecentBuildRecord>>>
  setK8sImagesByEnv: React.Dispatch<React.SetStateAction<Record<string, K8sDiscoveredImage[]>>>
  user: AppUser | null
  recentBuilds: Record<string, RecentBuildRecord>
  setK8sLogs: React.Dispatch<React.SetStateAction<K8sVersionLogEntry[]>>
  profiles: Pick<ReturnType<typeof useBuildStore>,
    'activeProfile' | 'activeNoteId' | 'effectiveProfile' | 'storeState'
    | 'userId'
  >
  preferences: Pick<ReturnType<typeof useBuildPreferences>,
    'isMobileMode'
    | 'autoDeployK8s'
    | 'checkK8sBeforeBuild'
  >
  template: Pick<ReturnType<typeof useBuildTemplate>,
    'schema' | 'canEditNote' | 'setVarOverrides' | 'versionsEtagRef' | 'loadNote'
    | 'isStructured' | 'noteRef'
    | 'varOverrides'
  >
  agent: Pick<ReturnType<typeof useBuildAgent>,
    'agentHealthRef' | 'handleOpenLocalAgent'
    | 'agentHealth'
  >
  cloud: Pick<ReturnType<typeof useBuildCloud>,
    'selectedRemoteProfileIdRef' | 'onlineAgentsRef' | 'cloudSharedEnv'
    | 'selectedRemoteProfileId' | 'sharedEnvEtagRef'
    | 'setCloudSharedEnv'
  >
  variables: Pick<ReturnType<typeof useBuildVars>,
    'effectiveTerminalEnvVars' | 'k8sDriftByProject' | 'templateCurrentVars'
    | 'cloudK8sByEnv' | 'plannedVarsMap' | 'resolvedBuildVars'
    | 'profilePathEnvMap'
  >
}

export function useBuildRuns({
  setPcPickerOpen, handleScanK8sRef, setRecentBuilds, setK8sImagesByEnv, user, recentBuilds,
  setK8sLogs, profiles, preferences, template, agent, cloud, variables,
}: Options) {
  const {
    activeProfile, activeNoteId, effectiveProfile, storeState, userId
  } = profiles
  const {
    isMobileMode, autoDeployK8s, checkK8sBeforeBuild
  } = preferences
  const {
    schema, canEditNote, setVarOverrides, versionsEtagRef, loadNote, isStructured,
    noteRef, varOverrides
  } = template
  const {
    agentHealthRef, handleOpenLocalAgent, agentHealth
  } = agent
  const {
    selectedRemoteProfileIdRef, onlineAgentsRef, cloudSharedEnv,
    selectedRemoteProfileId, sharedEnvEtagRef, setCloudSharedEnv
  } = cloud
  const {
    effectiveTerminalEnvVars, k8sDriftByProject, templateCurrentVars,
    cloudK8sByEnv, plannedVarsMap, resolvedBuildVars, profilePathEnvMap
  } = variables
  const [preBuildCheckingProjectIds, setPreBuildCheckingProjectIds] = useState<Set<string>>(() => new Set())
  const [pendingGuard, setPendingGuard] = useState<PendingGuardState | null>(null)
  const autoDeployCompletedEnvRef = useRef<
    (
      project: TemplateProject,
      envId: string,
      builtFullTag: string,
      updatedVars?: Record<string, string>,
    ) => Promise<void>
  >(async () => {})
  const syncCompletedProjectEnvsRef = useRef<
    (
      project: TemplateProject,
      completedEnvIds: string[],
      plannedOverride?: Record<string, PlannedVarInfo>,
    ) => Promise<string | null>
  >(async () => null)
  const pendingBuildActionRef = useRef<((pickedRemoteId?: string | null) => void) | null>(null)

  useEffect(() => {
    const store = useBuildRuntimeStore.getState()
    store.setTargetMaxConcurrentRuns(activeProfile.id, activeProfile.maxConcurrentRuns)
    store.setTargetMaxConcurrentRuns('__local__', activeProfile.maxConcurrentRuns)
  }, [activeProfile.id, activeProfile.maxConcurrentRuns])

  const launchRun = useCallback(
    async (opts: {
      title: string
      baseTitle?: string
      cwd: string
      allowHomeFallback?: boolean
      steps: BuildCommandStep[]
      projectId?: string
      envId?: string
      versionValue?: string
      overrideRemoteProfileId?: string | null
      overrideEnvVars?: Record<string, string>
      overrideSecretValues?: string[]
      onCompletedEnvs?: (envs: string[]) => Promise<string | null>
      reuseSession?: {
        sessionId: string
        startIndex: number
        mode: 'from-step' | 'single-step'
        retryLabel: string
      }
    }) => {
      if (opts.steps.length === 0) {
        toast.error('Không có lệnh để chạy.')
        return
      }
      const targetRemoteId =
        opts.overrideRemoteProfileId !== undefined
          ? opts.overrideRemoteProfileId
          : selectedRemoteProfileIdRef.current
      const liveOnlineAgents = onlineAgentsRef.current
      const runtimeState = useBuildRuntimeStore.getState()
      const decision = resolveBuildTransport({
        selectedRemoteProfileId: targetRemoteId,
        activeProfileId: activeProfile.id,
        agentCloudProfileId: agentHealthRef.current?.cloudProfileId,
        onlineAgentIds: liveOnlineAgents.map((a) => a.profileId),
        hubConnected: runtimeState.hubConnected,
        hasLocalAgentHealth: Boolean(agentHealthRef.current),
      })
      if (decision.mode === 'none') {
        if (isMobileMode || liveOnlineAgents.length > 0) {
          pendingBuildActionRef.current = (pickedRemoteId) => {
            void launchRun({ ...opts, overrideRemoteProfileId: pickedRemoteId })
          }
          setPcPickerOpen(true)
          return
        }
        void handleOpenLocalAgent()
        return
      }

      const secretValues =
        opts.overrideSecretValues ??
        cloudSharedEnv
          .filter((e) => e.isSecret && e.envValue.length >= 3)
          .map((e) => e.envValue)
      const runEnvVars = opts.overrideEnvVars ?? effectiveTerminalEnvVars

      runtimeState.startAccountBuildRun({
        title: opts.title,
        baseTitle: opts.baseTitle,
        cwd: opts.cwd,
        allowHomeFallback: opts.allowHomeFallback,
        steps: opts.steps,
        projectId: opts.projectId,
        envId: opts.envId,
        versionValue: opts.versionValue,
        templateNoteId: activeNoteId,
        machineName: effectiveProfile.name,
        profileSnapshot: effectiveProfile,
        envVars: runEnvVars,
        secretValues,
        transport: decision,
        onCompletedEnvs: opts.onCompletedEnvs,
        reuseSession: opts.reuseSession,
      })
    },
    [activeNoteId, activeProfile.id, cloudSharedEnv, effectiveProfile, effectiveTerminalEnvVars, handleOpenLocalAgent, isMobileMode],
  )

  const autoDeployCompletedEnv = useAutoDeployK8s({
    autoDeployK8s,
    k8sDriftByProject,
    handleScanK8sRef,
    templateCurrentVars,
    schema,
    activeNoteId,
    effectiveProfile,
    cloudK8sByEnv,
    selectedRemoteProfileId,
    setRecentBuilds,
    setK8sImagesByEnv,
  })
  autoDeployCompletedEnvRef.current = autoDeployCompletedEnv

  const syncCompletedProjectEnvs = useCallback(
    async (
      project: TemplateProject,
      completedEnvIds: string[],
      plannedOverride?: Record<string, PlannedVarInfo>,
    ): Promise<string | null> => {
      const updates: Record<string, string> = {}
      const builtRecords: RecentBuildRecord[] = []
      const parts: string[] = []
      const autoDeployQueue: Array<{ envId: string; fullTag: string }> = []
      const envMap = new Map(schema.environments.map((e) => [e.id, e]))
      const sourcePlanned = plannedOverride ?? plannedVarsMap
      const now = Date.now()
      for (const envId of completedEnvIds) {
        const envSpec = project.envs.find((pe) => pe.envId === envId)
        if (!envSpec?.versionVarKey) continue
        const info = sourcePlanned[envSpec.versionVarKey]
        if (!info || !info.isNumeric) continue
        updates[info.key] = info.savedValue
        autoDeployQueue.push({ envId, fullTag: `${info.prefix}${info.buildValue}` })
        builtRecords.push({
          noteId: activeNoteId,
          projectId: project.id,
          envId,
          varKey: info.key,
          previousValue: info.currentValue,
          builtValue: info.buildValue,
          savedValue: info.savedValue,
          builtAt: now,
        })
        parts.push(`${envMap.get(envId)?.label || envId}→${info.prefix}${info.savedValue}`)
      }
      const configuredEnvIds = schema.environments
        .filter((e) => {
          const cfg = effectiveProfile.k8sConfigs?.[e.id]
          const cloud = cloudK8sByEnv[e.id]
          return Boolean((cfg?.fileContent || '').trim() || (cfg?.path || '').trim() || cloud?.hasContent)
        })
        .map((e) => e.id)
      const k8sPlan = planPostBuildK8sActions({
        completedEnvIds,
        autoDeployK8s,
        autoDeployQueue,
        configuredEnvIds,
      })
      const triggerPostBuildK8s = (allowAutoDeploy: boolean, savedUpdates?: Record<string, string>) => {
        if (allowAutoDeploy && k8sPlan.autoDeployItems.length > 0) {
          for (const item of k8sPlan.autoDeployItems) {
            void autoDeployCompletedEnvRef.current(project, item.envId, item.fullTag, savedUpdates)
          }
        }
        const scanTargets = allowAutoDeploy
          ? k8sPlan.envsToScan
          : Array.from(new Set([...k8sPlan.envsToScan, ...k8sPlan.autoDeployItems.map((i) => i.envId)]))
        if (scanTargets.length > 0) {
          void handleScanK8sRef.current(scanTargets, {
            openModal: false,
            silent: true,
            showLoading: true,
          })
        }
      }
      if (Object.keys(updates).length === 0) {
        triggerPostBuildK8s(false)
        return null
      }
      if (!canEditNote) {
        toast('Build thành công nhưng bạn chỉ có quyền xem nên không tự lưu.')
        triggerPostBuildK8s(false)
        return 'Chưa lưu (chỉ xem)'
      }
      try {
        const res = await updateNoteEnvVarsSafely(
          activeNoteId,
          updates,
          user?.email ?? user?.displayName ?? null,
          { monotonic: true },
        )
        recordRecentBuilds(builtRecords)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          for (const k of Object.keys(updates)) delete next[k]
          return next
        })
        versionsEtagRef.current = null
        await loadNote(activeNoteId, true, true)
        const skippedMsg =
          res.skippedAlreadyAtOrAhead && res.skippedAlreadyAtOrAhead.length > 0
            ? ` (giữ ver server đã ≥)`
            : ''
        const label = `Đã cập nhật: ${parts.join(', ')}${skippedMsg}${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}`
        toast.success(label)
        triggerPostBuildK8s(true, updates)
        return label
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi lưu version'
        toast.error(`Build xong nhưng lưu lỗi: ${errMsg}`)
        triggerPostBuildK8s(false)
        return `Lưu lỗi: ${errMsg}`
      }
    },
    [activeNoteId, autoDeployK8s, canEditNote, cloudK8sByEnv, effectiveProfile.k8sConfigs, loadNote, plannedVarsMap, schema.environments, user?.displayName, user?.email],
  )
  syncCompletedProjectEnvsRef.current = syncCompletedProjectEnvs

  const getScannableK8sEnvIds = useCallback(
    (envIds: string[]): string[] => {
      const unique = Array.from(new Set(envIds.filter(Boolean)))
      return unique.filter((envId) => {
        const cfg = effectiveProfile.k8sConfigs?.[envId]
        const cloud = cloudK8sByEnv[envId]
        const hasLocalFile = Boolean((cfg?.fileContent || '').trim())
        const hasLocalPath = Boolean((cfg?.path || '').trim())
        const hasCloud = Boolean(cloud?.hasContent)
        if (!hasLocalFile && !hasLocalPath && !hasCloud) return false
        const isLocalManifest =
          hasLocalFile &&
          cfg?.sourceType !== 'kubeconfig' &&
          cfg?.sourceType !== 'web-api' &&
          !isLikelyKubeconfigContent(cfg?.fileContent || '')
        if (isLocalManifest || cfg?.sourceType === 'web-api') return true
        if (agentHealth) return true
        if (selectedRemoteProfileId && isBuildHubConnected()) return true
        return false
      })
    },
    [agentHealth, cloudK8sByEnv, effectiveProfile.k8sConfigs, selectedRemoteProfileId],
  )

  const applyPreBuildK8sCheck = useCallback(
    (params: {
      project: TemplateProject
      targetEnvIds: string[]
      scannableEnvIds: string[]
      k8sImagesResult: Record<string, K8sDiscoveredImage[]>
      freshStrategy: typeof storeState.versionStrategy
      freshPlannedMap: Record<string, PlannedVarInfo>
      freshResolvedBuildVars: Record<string, string>
      manualOverrideKeys: Set<string>
    }) => {
      const {
        project,
        scannableEnvIds,
        k8sImagesResult,
        freshStrategy,
        freshPlannedMap,
        freshResolvedBuildVars,
        manualOverrideKeys,
      } = params
      if (scannableEnvIds.length === 0) return

      const failedEnvLabels = scannableEnvIds
        .filter((id) => !Array.isArray(k8sImagesResult[id]) || k8sImagesResult[id].length === 0)
        .map((id) => schema.environments.find((e) => e.id === id)?.label || id.toUpperCase())
      if (failedEnvLabels.length > 0) {
        toast(
          `Không kiểm tra được K8s (${failedEnvLabels.join(', ')}) trước khi build — dùng version hiện tại trên template.`,
          { icon: '⚠️' },
        )
      }

      const k8sRec = reconcilePreBuildK8sVersions({
        schema,
        projectId: project.id,
        targetEnvIds: scannableEnvIds,
        plannedMap: freshPlannedMap,
        k8sImagesByEnv: k8sImagesResult,
        versionStrategy: freshStrategy,
        manualOverrideKeys,
      })

      if (k8sRec.overrideConflicts.length > 0) {
        const msg = k8sRec.overrideConflicts
          .map((c) => `${c.envLabel} K8s đã ở ${c.prefix}${c.k8sValue} (override tay: ${c.prefix}${c.overrideValue})`)
          .join(', ')
        toast(`Cảnh báo trùng version K8s: ${msg}`, { icon: '⚠️', duration: 6000 })
      }

      if (k8sRec.bumpedFromK8s.length > 0) {
        for (const bump of k8sRec.bumpedFromK8s) {
          freshPlannedMap[bump.varKey] = k8sRec.nextPlannedMap[bump.varKey]
          freshResolvedBuildVars[bump.varKey] = bump.nextBuildValue
        }
        const summary = k8sRec.bumpedFromK8s
          .map(
            (b) =>
              `${b.envLabel} ${b.prefix}${b.k8sValue} → build ${b.prefix}${b.nextBuildValue}`,
          )
          .join(', ')
        toast(`K8s vừa có người cập nhật! Tự nâng version trước khi build: ${summary}`, {
          icon: '🔄',
          duration: 6000,
        })
      }
    },
    [schema],
  )

  const executeRunProjectEnvDirect = useCallback(
    async (
      project: TemplateProject,
      envId: string,
      overrideVars?: Record<string, string>,
      explicitSavedValues?: Record<string, string>,
    ) => {
      let freshStrategy = storeState.versionStrategy
      let freshPlannedMap: Record<string, PlannedVarInfo> = { ...plannedVarsMap }
      let freshResolvedBuildVars: Record<string, string> = { ...resolvedBuildVars }
      let freshTerminalEnvVars: Record<string, string> = effectiveTerminalEnvVars
      let freshSecretValues: string[] | undefined

      const scannableEnvIds = checkK8sBeforeBuild ? getScannableK8sEnvIds([envId]) : []
      if (scannableEnvIds.length > 0) {
        setPreBuildCheckingProjectIds((prev) => {
          const next = new Set(prev)
          next.add(project.id)
          return next
        })
      }
      let k8sImagesResult: Record<string, K8sDiscoveredImage[]> = {}
      let versionsResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchTemplateVersionsFast>>>
      let sharedEnvResult: PromiseSettledResult<Awaited<ReturnType<typeof fetchSharedEnvFast>> | null>
      try {
        // Pre-build ETag/304 fast check for template versions, shared global env, AND live K8s check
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
          varOverrides: overrideVars ?? varOverrides,
          versionStrategy: freshStrategy,
        })
        const conflictKeySet = new Set(rec.overrideConflicts.map((c) => c.key))
        if (rec.overrideConflicts.length > 0) {
          toast(`Lưu ý: Server vừa nâng ${rec.overrideConflicts.map((c) => `${c.key}=${c.serverValue}`).join(', ')}, đang dùng override tay của bạn.`, { icon: '⚠️' })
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

      if (overrideVars) {
        for (const [key, val] of Object.entries(overrideVars)) {
          freshResolvedBuildVars[key] = val
          const existing = freshPlannedMap[key]
          if (existing) {
            const isNum = /^\d+$/.test(val.trim())
            const explicitSave = explicitSavedValues?.[key]
            const savedVal = explicitSave ?? (freshStrategy === 'bump-then-build' ? val : (isNum ? (incrementNumericString(val) ?? val) : val))
            freshPlannedMap[key] = {
              ...existing,
              buildValue: val,
              savedValue: savedVal,
              isNumeric: isNum,
            }
          }
        }
      }

      const manualOverrideKeys = new Set<string>([
        ...Object.keys(overrideVars ?? {}),
        ...Object.keys(varOverrides),
      ])
      applyPreBuildK8sCheck({
        project,
        targetEnvIds: [envId],
        scannableEnvIds,
        k8sImagesResult,
        freshStrategy,
        freshPlannedMap,
        freshResolvedBuildVars,
        manualOverrideKeys,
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
      const envMeta = schema.environments.find((e) => e.id === envId)
      const envSpec = project.envs.find((pe) => pe.envId === envId)
      const steps = buildStepsForSchemaEnv(schema, project, envId, freshResolvedBuildVars)
      const versionInfo = envSpec?.versionVarKey ? freshPlannedMap[envSpec.versionVarKey] : undefined
      await launchRun({
        title: `${project.name} · ${envMeta?.label || envId}`,
        cwd: cwd || effectiveProfile.workspaceRoot.trim(),
        allowHomeFallback: !cwd && !effectiveProfile.workspaceRoot.trim(),
        steps,
        projectId: project.id,
        envId,
        versionValue: versionInfo ? `${versionInfo.prefix}${versionInfo.buildValue}` : undefined,
        overrideEnvVars: freshTerminalEnvVars,
        overrideSecretValues: freshSecretValues,
        onCompletedEnvs: (envs) => syncCompletedProjectEnvsRef.current(project, envs, freshPlannedMap),
      })
    },
    [activeNoteId, applyPreBuildK8sCheck, checkK8sBeforeBuild, effectiveProfile.envVars, effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, effectiveTerminalEnvVars, getScannableK8sEnvIds, isStructured, launchRun, loadNote, plannedVarsMap, profilePathEnvMap, resolvedBuildVars, schema, storeState.versionStrategy, templateCurrentVars, userId, varOverrides],
  )

  const {
    handleRunProjectEnv,
    handleRevertPendingBuild,
    handleRunProjectCombo,
    handleRetryRunStep,
    handleRunSetup,
    handleRunQuickCommand,
    handleStopRun,
  } = useBuildRunOrchestrator({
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
    checkK8sBeforeBuild,
    noteRef,
    versionsEtagRef,
    sharedEnvEtagRef,
    handleScanK8sRef,
    syncCompletedProjectEnvsRef,
    selectedRemoteProfileIdRef,
    onlineAgentsRef,
    agentHealthRef,
    pendingBuildActionRef,
    executeRunProjectEnvDirect,
    getScannableK8sEnvIds,
    applyPreBuildK8sCheck,
    launchRun,
    loadNote,
    handleOpenLocalAgent,
    setPendingGuard,
    setK8sLogs,
    setRecentBuilds,
    setVarOverrides,
    setPreBuildCheckingProjectIds,
    setCloudSharedEnv,
    setPcPickerOpen,
  })

  return {
    handleStopRun, preBuildCheckingProjectIds, handleRevertPendingBuild, handleRunProjectEnv,
    handleRunProjectCombo, handleRetryRunStep, handleRunQuickCommand, handleRunSetup,
    pendingGuard, setPendingGuard, executeRunProjectEnvDirect, pendingBuildActionRef,
  }
}
