import type { VersionBumpStrategy } from './buildNoteParser.ts'
import type { BuildToolStoreState } from './buildProfiles.ts'
import { compareVersions, type K8sDriftItem, type RecentBuildRecord } from './k8sVersionCheck.ts'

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

const SECRET_ENV_KEY_RE = /TOKEN|SECRET|PASSWORD|PASS|KEY/i

export interface LegacyCloudMigrationPayload {
  profiles: Array<{
    id: string
    name: string
    agentUrl: string
    shell: string
    buildkitPlain: boolean
    maxConcurrentRuns: number
    autoDeployK8s: boolean
    defaultTemplateId?: string
    hostname?: string
    platform?: string
    configBindings: Record<string, { workspaceRoot?: string; pathOverrides?: Record<string, string> }>
    uiPrefs: { activeNoteId?: string }
    isDefault: boolean
  }>
  legacyEnvVars: Record<string, string>
  hasSecretEnvKeys: boolean
}

export function mapLegacyLocalStoreToCloudPayload(
  legacyState: BuildToolStoreState,
): LegacyCloudMigrationPayload {
  const legacyEnvVars: Record<string, string> = {}
  let hasSecretEnvKeys = false

  const profiles = legacyState.profiles.map((p, idx) => {
    for (const [k, v] of Object.entries(p.envVars ?? {})) {
      if (k && !(k in legacyEnvVars)) {
        legacyEnvVars[k] = v
        if (SECRET_ENV_KEY_RE.test(k)) hasSecretEnvKeys = true
      }
    }
    const cleanBindings: Record<
      string,
      { workspaceRoot?: string; pathOverrides?: Record<string, string> }
    > = {}
    for (const [cfgId, b] of Object.entries(p.configBindings ?? {})) {
      cleanBindings[cfgId] = {
        ...(b.workspaceRoot ? { workspaceRoot: b.workspaceRoot } : {}),
        ...(b.pathOverrides ? { pathOverrides: { ...b.pathOverrides } } : {}),
      }
      for (const [k, v] of Object.entries(b.envVars ?? {})) {
        if (k && !(k in legacyEnvVars)) {
          legacyEnvVars[k] = v
          if (SECRET_ENV_KEY_RE.test(k)) hasSecretEnvKeys = true
        }
      }
    }
    const defaultCfgId = p.defaultTemplateId || legacyState.noteId
    if (
      defaultCfgId &&
      !cleanBindings[defaultCfgId] &&
      (p.workspaceRoot || Object.keys(p.pathOverrides ?? {}).length > 0)
    ) {
      cleanBindings[defaultCfgId] = {
        ...(p.workspaceRoot ? { workspaceRoot: p.workspaceRoot } : {}),
        ...(p.pathOverrides ? { pathOverrides: { ...p.pathOverrides } } : {}),
      }
    }
    // Intentionally omit loopback `token` so it is never uploaded to D1
    return {
      id: p.id,
      name: p.name,
      agentUrl: p.agentUrl,
      shell: p.shell,
      buildkitPlain: p.buildkitPlain,
      maxConcurrentRuns: p.maxConcurrentRuns,
      autoDeployK8s: false,
      ...(p.defaultTemplateId ? { defaultTemplateId: p.defaultTemplateId } : {}),
      ...(p.hostname ? { hostname: p.hostname } : {}),
      ...(p.platform ? { platform: p.platform } : {}),
      configBindings: cleanBindings,
      uiPrefs: { activeNoteId: legacyState.noteId },
      isDefault: idx === 0,
    }
  })

  return { profiles, legacyEnvVars, hasSecretEnvKeys }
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
