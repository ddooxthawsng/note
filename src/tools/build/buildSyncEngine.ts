import { incrementNumericString, type VersionBumpStrategy } from './buildNoteParser.ts'
import type { BuildTemplateSchema } from './buildTemplateSchema.ts'
import type {
  BuildMachineProfile
} from './buildProfiles.ts'
import {
  compareSchemaWithK8sImages,
  compareVersions,
  type K8sDiscoveredImage,
  type K8sDriftItem,
  type RecentBuildRecord,
} from './k8sVersionCheck.ts'
export {
  type LegacyCloudMigrationPayload,
  mapLegacyLocalStoreToCloudPayload,
  type CloudSafeK8sOverride,
  type CloudSafeConfigBinding,
  type CloudSafeUiPrefs,
  type CloudProfileSyncInput,
  buildCloudProfileBindings,
  buildCloudProfilePayload,
  mergeCloudProfilesIntoStore,
  resolveAutoCloudPairProfileId,
} from './cloudProfileSync.ts'

export interface OverrideConflict {
  key: string
  overrideValue: string
  previousTemplateValue: string
  serverValue: string
}

export function reconcilePreBuildVersions(opts: {
  templateVars: Record<string, string>
  freshServerVars: Record<string, string>
  varOverrides: Record<string, string>
  versionStrategy: VersionBumpStrategy
}): {
  effectiveVars: Record<string, string>
  updatedKeys: string[]
  overrideConflicts: OverrideConflict[]
} {
  const effectiveVars: Record<string, string> = { ...opts.templateVars }
  const updatedKeys: string[] = []
  const overrideConflicts: OverrideConflict[] = []

  for (const [key, serverVal] of Object.entries(opts.freshServerVars)) {
    const prevVal = opts.templateVars[key]
    if (prevVal !== serverVal) {
      if (opts.varOverrides[key] !== undefined && opts.varOverrides[key] !== serverVal) {
        overrideConflicts.push({
          key,
          overrideValue: opts.varOverrides[key],
          previousTemplateValue: prevVal ?? '',
          serverValue: serverVal,
        })
      }
      effectiveVars[key] = serverVal
      updatedKeys.push(key)
    }
  }

  return { effectiveVars, updatedKeys, overrideConflicts }
}

export function computeMonotonicVersionPatch(opts: {
  serverVars: Record<string, string>
  plannedUpdates: Record<string, string>
  forceRevert?: boolean
}): {
  patch: Record<string, string>
  skippedAlreadyAtOrAhead: string[]
} {
  const patch: Record<string, string> = {}
  const skippedAlreadyAtOrAhead: string[] = []

  for (const [key, desiredVal] of Object.entries(opts.plannedUpdates)) {
    const serverVal = opts.serverVars[key]
    if (serverVal === undefined) {
      patch[key] = desiredVal
      continue
    }
    if (serverVal === desiredVal) {
      skippedAlreadyAtOrAhead.push(key)
      continue
    }
    if (opts.forceRevert) {
      patch[key] = desiredVal
      continue
    }
    const cmp = compareVersions(serverVal, desiredVal)
    if (cmp !== null && cmp >= 0) {
      // Monotonic guard: server is already at or ahead of planned version
      skippedAlreadyAtOrAhead.push(key)
      continue
    }
    patch[key] = desiredVal
  }

  return { patch, skippedAlreadyAtOrAhead }
}

export interface PendingDeployGuardResult {
  shouldPrompt: boolean
  previousValue?: string
  builtValue?: string
  k8sTag?: string
}

export function evaluatePendingDeployGuard(opts: {
  projectId: string
  envId: string
  varKey: string
  recentBuild?: RecentBuildRecord
  drift?: K8sDriftItem
}): PendingDeployGuardResult {
  if (opts.drift && opts.drift.status === 'pending-deploy') {
    return {
      shouldPrompt: true,
      previousValue: opts.recentBuild?.previousValue,
      builtValue: opts.recentBuild?.builtValue ?? opts.drift.templateValue,
      k8sTag: opts.drift.k8sTag,
    }
  }
  if (
    opts.recentBuild &&
    opts.recentBuild.projectId === opts.projectId &&
    opts.recentBuild.envId === opts.envId &&
    opts.recentBuild.varKey === opts.varKey &&
    opts.drift &&
    opts.drift.status !== 'match' &&
    opts.drift.status !== 'k8s-ahead'
  ) {
    return {
      shouldPrompt: true,
      previousValue: opts.recentBuild.previousValue,
      builtValue: opts.recentBuild.builtValue,
      k8sTag: opts.drift.k8sTag,
    }
  }
  return { shouldPrompt: false }
}

export function shouldOwnRunSideEffects(
  eventOriginClientId: string | undefined,
  thisClientId: string,
): boolean {
  if (!eventOriginClientId || !thisClientId) return false
  return eventOriginClientId === thisClientId
}

export function resolveTargetedK8sFastPath(drift: K8sDriftItem | undefined): {
  canSkipScan: boolean
  workload?: string
  namespace?: string
  container?: string
} {
  if (!drift || !drift.workload || !drift.workload.trim()) {
    return { canSkipScan: false }
  }
  return {
    canSkipScan: true,
    workload: drift.workload.trim(),
    ...(drift.namespace ? { namespace: drift.namespace } : {}),
    ...(drift.container ? { container: drift.container } : {}),
  }
}

export interface PostBuildK8sPlan {
  envsToScan: string[]
  autoDeployItems: Array<{ envId: string; fullTag: string }>
}

export function planPostBuildK8sActions(opts: {
  completedEnvIds: string[]
  autoDeployK8s: boolean
  autoDeployQueue: Array<{ envId: string; fullTag: string }>
  configuredEnvIds: Iterable<string>
}): PostBuildK8sPlan {
  const configuredSet = new Set(opts.configuredEnvIds)
  const seenCompleted = new Set<string>()
  const configuredCompleted: string[] = []

  for (const envId of opts.completedEnvIds) {
    if (!envId || seenCompleted.has(envId) || !configuredSet.has(envId)) continue
    seenCompleted.add(envId)
    configuredCompleted.push(envId)
  }

  if (!opts.autoDeployK8s) {
    return { envsToScan: configuredCompleted, autoDeployItems: [] }
  }

  const seenAutoDeploy = new Set<string>()
  const autoDeployItems: Array<{ envId: string; fullTag: string }> = []
  for (const item of opts.autoDeployQueue) {
    if (!item.envId || seenAutoDeploy.has(item.envId) || !seenCompleted.has(item.envId)) continue
    seenAutoDeploy.add(item.envId)
    autoDeployItems.push(item)
  }

  const envsToScan = configuredCompleted.filter((envId) => !seenAutoDeploy.has(envId))
  return { envsToScan, autoDeployItems }
}

export function findRetryStartIndex(
  steps: Array<{ status: 'pending' | 'running' | 'success' | 'error' }>,
): number {
  if (steps.length === 0) return -1
  const errIdx = steps.findIndex((s) => s.status === 'error')
  if (errIdx >= 0) return errIdx
  return steps.findIndex((s) => s.status !== 'success')
}

export function sliceStepsForRetry<T>(
  steps: T[],
  startIndex: number,
  mode: 'from-step' | 'single-step',
): T[] {
  if (startIndex < 0 || startIndex >= steps.length) return []
  return mode === 'single-step' ? [steps[startIndex]] : steps.slice(startIndex)
}

export function resetStepsForInPlaceRetry<
  T extends { status: 'pending' | 'running' | 'success' | 'error'; durationMs?: number },
>(steps: T[], startIndex: number, mode: 'from-step' | 'single-step'): T[] {
  if (startIndex < 0 || startIndex >= steps.length) return steps
  return steps.map((step, idx) => {
    const shouldReset = mode === 'single-step' ? idx === startIndex : idx >= startIndex
    if (!shouldReset) return step
    const { durationMs: _drop, ...rest } = step
    void _drop
    return { ...rest, status: 'pending' as const } as T
  })
}

import { isAgentVersionAtLeast } from '../../shared/agent/agentTransport.ts'
export { isAgentVersionAtLeast }

export function isCloudAuthError(cloudError?: string | null): boolean {
  if (!cloudError || typeof cloudError !== 'string') return false
  return /401|403|thu hồi|revoked|không hợp lệ/i.test(cloudError)
}

export function shouldTriggerAutoCloudPair(opts: {
  activeProfile: BuildMachineProfile
  cloudProfiles: Array<{ id: string; hasMachineToken?: boolean }>
  health: {
    cloudConnected?: boolean
    cloudProfileId?: string | null
    cloudError?: string | null
  }
}): boolean {
  const healthCloudId = opts.health.cloudProfileId?.trim()
  if (!healthCloudId) return true
  const matched = opts.cloudProfiles.find((p) => p.id === healthCloudId)
  if (!matched) return true
  if (matched.hasMachineToken === false) return true
  if (isCloudAuthError(opts.health.cloudError)) return true
  // Already paired to a valid profile in this account (even if momentarily reconnecting)
  return false
}

export interface RemoteTemplateVarChange {
  key: string
  previousValue: string
  nextValue: string
}

export function reconcileRemoteTemplateUpdate(opts: {
  prevVars: Record<string, string>
  nextVars: Record<string, string>
  varOverrides: Record<string, string>
  envDrafts: Record<string, string>
}): {
  changedKeys: RemoteTemplateVarChange[]
  nextVarOverrides: Record<string, string>
  nextEnvDrafts: Record<string, string>
  prunedOverrideKeys: string[]
  prunedDraftKeys: string[]
} {
  const changedKeys: RemoteTemplateVarChange[] = []
  const nextVarOverrides: Record<string, string> = { ...opts.varOverrides }
  const nextEnvDrafts: Record<string, string> = { ...opts.envDrafts }
  const prunedOverrideKeys: string[] = []
  const prunedDraftKeys: string[] = []

  for (const [key, nextVal] of Object.entries(opts.nextVars)) {
    const prevVal = opts.prevVars[key]
    if (prevVal === nextVal) continue
    changedKeys.push({
      key,
      previousValue: prevVal ?? '',
      nextValue: nextVal,
    })

    const overrideVal = nextVarOverrides[key]
    if (overrideVal !== undefined) {
      const cmp = compareVersions(nextVal, overrideVal)
      if (overrideVal === nextVal || (cmp !== null && cmp >= 0)) {
        delete nextVarOverrides[key]
        prunedOverrideKeys.push(key)
      }
    }

    const draftVal = nextEnvDrafts[key]
    if (draftVal !== undefined) {
      const cmp = compareVersions(nextVal, draftVal)
      if (draftVal === nextVal || draftVal === prevVal || (cmp !== null && cmp >= 0)) {
        delete nextEnvDrafts[key]
        prunedDraftKeys.push(key)
      }
    }
  }

  return {
    changedKeys,
    nextVarOverrides,
    nextEnvDrafts,
    prunedOverrideKeys,
    prunedDraftKeys,
  }
}

export function shouldAcceptLoadedNote(opts: {
  currentNoteId: string | null
  currentUpdatedAt: number | null
  incomingNoteId: string
  incomingUpdatedAt: number | null
  expectedActiveNoteId: string
}): boolean {
  if (opts.incomingNoteId !== opts.expectedActiveNoteId) return false
  if (
    opts.currentNoteId === opts.incomingNoteId &&
    typeof opts.currentUpdatedAt === 'number' &&
    Number.isFinite(opts.currentUpdatedAt) &&
    typeof opts.incomingUpdatedAt === 'number' &&
    Number.isFinite(opts.incomingUpdatedAt) &&
    opts.incomingUpdatedAt < opts.currentUpdatedAt
  ) {
    return false
  }
  return true
}

export interface PreBuildPlannedVar {
  key: string
  prefix: string
  currentValue: string
  buildValue: string
  savedValue: string
  isNumeric: boolean
}

export interface PreBuildK8sBump {
  envId: string
  envLabel: string
  varKey: string
  prefix: string
  previousCurrentValue: string
  previousBuildValue: string
  k8sValue: string
  nextBuildValue: string
  nextSavedValue: string
}

export interface PreBuildK8sOverrideConflict {
  envId: string
  envLabel: string
  varKey: string
  prefix: string
  k8sValue: string
  overrideValue: string
}

export function reconcilePreBuildK8sVersions(opts: {
  schema: BuildTemplateSchema
  projectId: string
  targetEnvIds: string[]
  plannedMap: Record<string, PreBuildPlannedVar>
  k8sImagesByEnv: Record<string, K8sDiscoveredImage[]>
  versionStrategy: VersionBumpStrategy
  manualOverrideKeys?: Set<string>
}): {
  nextPlannedMap: Record<string, PreBuildPlannedVar>
  bumpedFromK8s: PreBuildK8sBump[]
  overrideConflicts: PreBuildK8sOverrideConflict[]
  checkedEnvIds: string[]
  matchedDriftByEnv: Record<string, K8sDriftItem>
} {
  const nextPlannedMap: Record<string, PreBuildPlannedVar> = { ...opts.plannedMap }
  const bumpedFromK8s: PreBuildK8sBump[] = []
  const overrideConflicts: PreBuildK8sOverrideConflict[] = []
  const matchedDriftByEnv: Record<string, K8sDriftItem> = {}
  const manualKeys = opts.manualOverrideKeys ?? new Set<string>()

  const project = opts.schema.projects.find((p) => p.id === opts.projectId)
  if (!project) {
    return { nextPlannedMap, bumpedFromK8s, overrideConflicts, checkedEnvIds: [], matchedDriftByEnv }
  }

  const scopedImages: Record<string, K8sDiscoveredImage[]> = {}
  const checkedEnvIds: string[] = []
  for (const envId of opts.targetEnvIds) {
    const imgs = opts.k8sImagesByEnv[envId]
    if (Array.isArray(imgs) && imgs.length > 0) {
      scopedImages[envId] = imgs
      checkedEnvIds.push(envId)
    }
  }
  if (checkedEnvIds.length === 0) {
    return { nextPlannedMap, bumpedFromK8s, overrideConflicts, checkedEnvIds, matchedDriftByEnv }
  }

  const currentVars: Record<string, string> = {}
  for (const v of opts.schema.variables) {
    currentVars[v.key] = nextPlannedMap[v.key]?.currentValue ?? v.value
  }
  const drifts = compareSchemaWithK8sImages(opts.schema, currentVars, scopedImages)

  for (const envId of checkedEnvIds) {
    const envSpec = project.envs.find((pe) => pe.envId === envId)
    const drift = drifts.find((d) => d.projectId === project.id && d.envId === envId)
    if (!drift || drift.status === 'not-found') continue
    matchedDriftByEnv[envId] = drift
    if (!envSpec?.versionVarKey || !drift.k8sExtractedValue) continue

    const varKey = envSpec.versionVarKey
    const existing = nextPlannedMap[varKey]
    if (!existing || !existing.isNumeric) continue

    const k8sVal = drift.k8sExtractedValue.trim()
    if (!/^\d+$/.test(k8sVal)) continue

    const cmpBuild = compareVersions(k8sVal, existing.buildValue)
    const cmpCurrent = compareVersions(k8sVal, existing.currentValue)

    if (manualKeys.has(varKey)) {
      if (cmpBuild !== null && cmpBuild >= 0) {
        overrideConflicts.push({
          envId,
          envLabel: drift.envLabel,
          varKey,
          prefix: existing.prefix,
          k8sValue: k8sVal,
          overrideValue: existing.buildValue,
        })
      }
      continue
    }

    const shouldBump =
      opts.versionStrategy === 'bump-then-build'
        ? (cmpCurrent !== null && cmpCurrent > 0) || (cmpBuild !== null && cmpBuild >= 0)
        : cmpBuild !== null && cmpBuild >= 0

    if (!shouldBump) continue

    const nextAfterK8s = incrementNumericString(k8sVal, 1) ?? k8sVal
    const nextCurrent = opts.versionStrategy === 'bump-then-build' ? k8sVal : nextAfterK8s
    const nextBuild = nextAfterK8s
    const nextSaved =
      opts.versionStrategy === 'bump-then-build'
        ? nextBuild
        : incrementNumericString(nextBuild, 1) ?? nextBuild

    bumpedFromK8s.push({
      envId,
      envLabel: drift.envLabel,
      varKey,
      prefix: existing.prefix,
      previousCurrentValue: existing.currentValue,
      previousBuildValue: existing.buildValue,
      k8sValue: k8sVal,
      nextBuildValue: nextBuild,
      nextSavedValue: nextSaved,
    })
    nextPlannedMap[varKey] = {
      ...existing,
      currentValue: nextCurrent,
      buildValue: nextBuild,
      savedValue: nextSaved,
    }
  }

  return { nextPlannedMap, bumpedFromK8s, overrideConflicts, checkedEnvIds, matchedDriftByEnv }
}

export function extractAgentVersionFromSource(source: string): string | null {
  if (!source || typeof source !== 'string') return null
  const match = source.match(/export\s+const\s+AGENT_VERSION\s*=\s*['"](\d+(?:\.\d+)*)['"]/)
  return match ? match[1] : null
}

export function isAgentVersionNewer(latestVersion: string | undefined | null, currentVersion: string | undefined | null): boolean {
  if (!latestVersion || typeof latestVersion !== 'string') return false
  const cleanLatest = latestVersion.trim().replace(/^v/i, '')
  if (!/^\d+(?:\.\d+)*$/.test(cleanLatest)) return false
  if (!currentVersion || typeof currentVersion !== 'string') return true
  const cleanCurrent = currentVersion.trim().replace(/^v/i, '')
  if (!/^\d+(?:\.\d+)*$/.test(cleanCurrent)) return true
  return !isAgentVersionAtLeast(cleanCurrent, cleanLatest)
}

export async function runOptimisticEnvUpdateWithRetry<T>(
  attemptFn: (attempt: number) => Promise<T>,
  opts?: {
    maxAttempts?: number
    isConflict?: (err: unknown) => boolean
    retryDelayMs?: (attempt: number) => number
  },
): Promise<T> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 5)
  const isConflict =
    opts?.isConflict ??
    ((err: unknown) =>
      Boolean(
        err &&
          typeof err === 'object' &&
          'status' in err &&
          (err as { status?: unknown }).status === 409,
      ))
  const retryDelayMs =
    opts?.retryDelayMs ?? ((attempt: number) => 50 + attempt * 45 + Math.floor(Math.random() * 55))

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await attemptFn(attempt)
    } catch (err) {
      if (!isConflict(err) || attempt + 1 >= maxAttempts) {
        throw err
      }
      const delay = retryDelayMs(attempt)
      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }
  throw new Error('Exhausted optimistic update retries')
}
