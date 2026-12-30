import { incrementNumericString, type VersionBumpStrategy } from './buildNoteParser.ts'
import type { BuildTemplateSchema } from './buildTemplateSchema.ts'
import type {
  BuildMachineProfile,
  BuildToolStoreState,
  K8sEnvConfig,
  K8sSourceType,
  ProfileConfigBinding,
} from './buildProfiles.ts'
import {
  compareSchemaWithK8sImages,
  compareVersions,
  type K8sDiscoveredImage,
  type K8sDriftItem,
  type RecentBuildRecord,
} from './k8sVersionCheck.ts'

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

export interface CloudSafeK8sOverride {
  path?: string
  sourceType?: string
  namespace?: string
  context?: string
}

export interface CloudSafeConfigBinding {
  workspaceRoot?: string
  pathOverrides?: Record<string, string>
  localK8sOverrides?: Record<string, CloudSafeK8sOverride>
}

export interface CloudSafeUiPrefs {
  layoutMode?: 'vertical' | 'horizontal'
  cardDensity?: 'compact' | 'full'
  cardColumns?: 1 | 2 | 3 | 4 | 5
  activeNoteId?: string
}

export interface CloudProfileSyncInput {
  id: string
  name: string
  agentUrl: string
  shell: string
  buildkitPlain: boolean
  maxConcurrentRuns: number
  autoDeployK8s?: boolean
  defaultTemplateId?: string | null
  hostname?: string | null
  platform?: string | null
  configBindings?: Record<string, CloudSafeConfigBinding>
  uiPrefs?: CloudSafeUiPrefs
  isDefault?: boolean
  updatedAt?: number
}

function stripK8sConfigToCloudSafe(
  k8sConfigs: Record<string, K8sEnvConfig> | undefined,
): Record<string, CloudSafeK8sOverride> | undefined {
  if (!k8sConfigs) return undefined
  const out: Record<string, CloudSafeK8sOverride> = {}
  for (const [envId, cfg] of Object.entries(k8sConfigs)) {
    if (!cfg || !envId.trim()) continue
    const entry: CloudSafeK8sOverride = {}
    if (cfg.path && cfg.path.trim()) entry.path = cfg.path.trim()
    if (cfg.sourceType && cfg.sourceType !== 'auto') entry.sourceType = cfg.sourceType
    if (cfg.namespace && cfg.namespace.trim()) entry.namespace = cfg.namespace.trim()
    if (cfg.context && cfg.context.trim()) entry.context = cfg.context.trim()
    // STRICTLY exclude fileContent and token
    if (Object.keys(entry).length > 0) {
      out[envId] = entry
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function buildCloudProfileBindings(
  profile: BuildMachineProfile,
  activeNoteId?: string,
): Record<string, CloudSafeConfigBinding> {
  const out: Record<string, CloudSafeConfigBinding> = {}
  for (const [cfgId, binding] of Object.entries(profile.configBindings ?? {})) {
    const cleanId = cfgId.trim()
    if (!cleanId || !binding) continue
    const safeK8s = stripK8sConfigToCloudSafe(binding.k8sConfigs)
    const entry: CloudSafeConfigBinding = {}
    if (binding.workspaceRoot !== undefined) entry.workspaceRoot = binding.workspaceRoot
    if (binding.pathOverrides !== undefined) entry.pathOverrides = { ...binding.pathOverrides }
    if (safeK8s) entry.localK8sOverrides = safeK8s
    if (
      entry.workspaceRoot !== undefined ||
      entry.pathOverrides !== undefined ||
      entry.localK8sOverrides !== undefined
    ) {
      out[cleanId] = entry
    }
  }

  const fallbackCfgId = (profile.defaultTemplateId || activeNoteId || '').trim()
  const flatK8s = stripK8sConfigToCloudSafe(profile.k8sConfigs)
  const hasFlatData =
    Boolean(profile.workspaceRoot?.trim()) ||
    Object.keys(profile.pathOverrides ?? {}).length > 0 ||
    Boolean(flatK8s)
  if (fallbackCfgId && !out[fallbackCfgId] && hasFlatData) {
    out[fallbackCfgId] = {
      ...(profile.workspaceRoot ? { workspaceRoot: profile.workspaceRoot } : {}),
      ...(Object.keys(profile.pathOverrides ?? {}).length > 0
        ? { pathOverrides: { ...profile.pathOverrides } }
        : {}),
      ...(flatK8s ? { localK8sOverrides: flatK8s } : {}),
    }
  }
  return out
}

export function buildCloudProfilePayload(
  profile: BuildMachineProfile,
  opts?: {
    activeNoteId?: string
    autoDeployK8s?: boolean
    layoutMode?: 'vertical' | 'horizontal'
    cardDensity?: 'compact' | 'full'
    cardColumns?: 1 | 2 | 3 | 4 | 5
    isDefault?: boolean
  },
): {
  id: string
  name: string
  agentUrl: string
  shell: string
  buildkitPlain: boolean
  maxConcurrentRuns: number
  autoDeployK8s?: boolean
  defaultTemplateId?: string
  hostname?: string
  platform?: string
  configBindings: Record<string, CloudSafeConfigBinding>
  uiPrefs?: CloudSafeUiPrefs
  isDefault?: boolean
} {
  const uiPrefs: CloudSafeUiPrefs | undefined =
    opts?.layoutMode || opts?.cardDensity || opts?.cardColumns || opts?.activeNoteId
      ? {
          ...(opts.layoutMode ? { layoutMode: opts.layoutMode } : {}),
          ...(opts.cardDensity ? { cardDensity: opts.cardDensity } : {}),
          ...(opts.cardColumns ? { cardColumns: opts.cardColumns } : {}),
          ...(opts.activeNoteId ? { activeNoteId: opts.activeNoteId } : {}),
        }
      : undefined
  return {
    id: profile.id,
    name: profile.name,
    agentUrl: profile.agentUrl,
    shell: profile.shell,
    buildkitPlain: profile.buildkitPlain,
    maxConcurrentRuns: profile.maxConcurrentRuns,
    ...(opts?.autoDeployK8s !== undefined ? { autoDeployK8s: opts.autoDeployK8s } : {}),
    ...(profile.defaultTemplateId ? { defaultTemplateId: profile.defaultTemplateId } : {}),
    ...(profile.hostname ? { hostname: profile.hostname } : {}),
    ...(profile.platform ? { platform: profile.platform } : {}),
    configBindings: buildCloudProfileBindings(profile, opts?.activeNoteId),
    ...(uiPrefs ? { uiPrefs } : {}),
    ...(opts?.isDefault !== undefined ? { isDefault: opts.isDefault } : {}),
  }
}

function isValidK8sSourceType(raw: string | undefined): K8sSourceType {
  if (raw === 'kubeconfig' || raw === 'manifest' || raw === 'web-api' || raw === 'web-file') {
    return raw
  }
  return 'auto'
}

function mergeK8sOverridesPreserveSecrets(
  localK8s: Record<string, K8sEnvConfig> | undefined,
  cloudOverrides: Record<string, CloudSafeK8sOverride> | undefined,
): Record<string, K8sEnvConfig> {
  const out: Record<string, K8sEnvConfig> = {}
  if (localK8s) {
    for (const [envId, cfg] of Object.entries(localK8s)) {
      out[envId] = { ...cfg }
    }
  }
  if (cloudOverrides) {
    for (const [envId, ov] of Object.entries(cloudOverrides)) {
      if (!ov) continue
      const existing = out[envId]
      out[envId] = {
        path: ov.path !== undefined ? ov.path : existing?.path ?? '',
        sourceType: ov.sourceType ? isValidK8sSourceType(ov.sourceType) : existing?.sourceType ?? 'auto',
        ...(ov.namespace !== undefined
          ? ov.namespace
            ? { namespace: ov.namespace }
            : {}
          : existing?.namespace
            ? { namespace: existing.namespace }
            : {}),
        ...(ov.context !== undefined
          ? ov.context
            ? { context: ov.context }
            : {}
          : existing?.context
            ? { context: existing.context }
            : {}),
        // Strictly preserve local-only secrets (token, fileName, fileContent)
        ...(existing?.token ? { token: existing.token } : {}),
        ...(existing?.fileName ? { fileName: existing.fileName } : {}),
        ...(existing?.fileContent ? { fileContent: existing.fileContent } : {}),
      }
    }
  }
  return out
}

function isBlankDefaultPlaceholder(profile: BuildMachineProfile): boolean {
  if (profile.id !== 'default') return false
  if (profile.hostname || profile.platform) return false
  if (profile.workspaceRoot.trim()) return false
  if (Object.keys(profile.pathOverrides ?? {}).length > 0) return false
  if (Object.keys(profile.configBindings ?? {}).length > 0) return false
  if (Object.keys(profile.envVars ?? {}).length > 0) return false
  if (Object.keys(profile.k8sConfigs ?? {}).length > 0) return false
  return true
}

export function mergeCloudProfilesIntoStore(
  localState: BuildToolStoreState,
  cloudProfiles: CloudProfileSyncInput[],
  opts?: { preferredActiveId?: string | null; isMobileMode?: boolean },
): BuildToolStoreState {
  if (!Array.isArray(cloudProfiles) || cloudProfiles.length === 0) {
    return localState
  }

  const localById = new Map(localState.profiles.map((p) => [p.id, p]))
  const merged: BuildMachineProfile[] = []
  const cloudIds = new Set<string>()

  for (const cp of cloudProfiles) {
    if (!cp || !cp.id) continue
    cloudIds.add(cp.id)
    const local = localById.get(cp.id)

    const nextBindings: Record<string, ProfileConfigBinding> = {
      ...(local?.configBindings ?? {}),
    }
    const cloudBindings = cp.configBindings ?? {}
    for (const [cfgId, cb] of Object.entries(cloudBindings)) {
      if (!cfgId || !cb) continue
      const prevB = nextBindings[cfgId]
      nextBindings[cfgId] = {
        workspaceRoot: cb.workspaceRoot !== undefined ? cb.workspaceRoot : prevB?.workspaceRoot ?? '',
        pathOverrides: cb.pathOverrides !== undefined ? { ...cb.pathOverrides } : { ...(prevB?.pathOverrides ?? {}) },
        k8sConfigs: mergeK8sOverridesPreserveSecrets(prevB?.k8sConfigs, cb.localK8sOverrides),
        ...(prevB?.envVars ? { envVars: { ...prevB.envVars } } : {}),
      }
    }

    const defaultCfgId = cp.defaultTemplateId || local?.defaultTemplateId || localState.noteId
    const defaultBinding = defaultCfgId ? nextBindings[defaultCfgId] : undefined
    const firstBinding = defaultBinding ?? Object.values(nextBindings)[0]

    merged.push({
      id: cp.id,
      name: cp.name || local?.name || cp.id,
      agentUrl: cp.agentUrl || local?.agentUrl || 'http://127.0.0.1:17420',
      // Strictly preserve local loopback token only
      token: local?.token ?? '',
      workspaceRoot: defaultBinding?.workspaceRoot ?? firstBinding?.workspaceRoot ?? local?.workspaceRoot ?? '',
      shell: cp.shell || local?.shell || 'auto',
      buildkitPlain: typeof cp.buildkitPlain === 'boolean' ? cp.buildkitPlain : local?.buildkitPlain ?? true,
      maxConcurrentRuns: cp.maxConcurrentRuns || local?.maxConcurrentRuns || 2,
      pathOverrides: defaultBinding?.pathOverrides ?? firstBinding?.pathOverrides ?? local?.pathOverrides ?? {},
      // Strictly preserve local envVars only
      envVars: local?.envVars ? { ...local.envVars } : {},
      k8sConfigs: mergeK8sOverridesPreserveSecrets(
        local?.k8sConfigs,
        defaultCfgId ? cloudBindings[defaultCfgId]?.localK8sOverrides : undefined,
      ),
      configBindings: nextBindings,
      ...(cp.defaultTemplateId
        ? { defaultTemplateId: cp.defaultTemplateId }
        : local?.defaultTemplateId
          ? { defaultTemplateId: local.defaultTemplateId }
          : {}),
      ...(cp.hostname ? { hostname: cp.hostname } : local?.hostname ? { hostname: local.hostname } : {}),
      ...(cp.platform ? { platform: cp.platform } : local?.platform ? { platform: local.platform } : {}),
      updatedAt: cp.updatedAt ?? local?.updatedAt ?? Date.now(),
    })
  }

  for (const local of localState.profiles) {
    if (cloudIds.has(local.id)) continue
    if (isBlankDefaultPlaceholder(local)) continue
    merged.push(local)
  }

  if (merged.length === 0) return localState

  let activeProfileId = merged[0].id
  const preferred = opts?.preferredActiveId?.trim()
  if (preferred && merged.some((p) => p.id === preferred)) {
    activeProfileId = preferred
  } else if (
    localState.activeProfileId &&
    merged.some((p) => p.id === localState.activeProfileId) &&
    !(opts?.isMobileMode && localState.activeProfileId === 'default' && !cloudIds.has('default'))
  ) {
    activeProfileId = localState.activeProfileId
  } else {
    const cloudDefault = cloudProfiles.find((p) => p.isDefault && merged.some((m) => m.id === p.id))
    if (cloudDefault) activeProfileId = cloudDefault.id
  }

  return {
    ...localState,
    activeProfileId,
    profiles: merged,
  }
}

export function resolveAutoCloudPairProfileId(opts: {
  activeProfile: BuildMachineProfile
  cloudProfiles: Array<{
    id: string
    hostname?: string | null
    platform?: string | null
  }>
  health: {
    hostname?: string
    platform?: string
    cloudProfileId?: string | null
  }
  generateId?: () => string
}): { targetProfileId: string; needsCreate: boolean; shouldAdoptId: boolean } {
  const genId =
    opts.generateId ??
    (() => {
      const rand =
        typeof globalThis.crypto?.randomUUID === 'function'
          ? globalThis.crypto.randomUUID().slice(0, 8)
          : Math.random().toString(36).slice(2, 10)
      return `prof_${rand}`
    })

  const healthCloudId = opts.health.cloudProfileId?.trim()
  if (healthCloudId && opts.cloudProfiles.some((p) => p.id === healthCloudId)) {
    return {
      targetProfileId: healthCloudId,
      needsCreate: false,
      shouldAdoptId: opts.activeProfile.id !== healthCloudId,
    }
  }

  const hn = (opts.health.hostname || opts.activeProfile.hostname || '').trim().toLowerCase()
  const pl = (opts.health.platform || opts.activeProfile.platform || '').trim().toLowerCase()
  if (hn && pl) {
    const byHost = opts.cloudProfiles.find(
      (p) =>
        (p.hostname || '').trim().toLowerCase() === hn &&
        (p.platform || '').trim().toLowerCase() === pl,
    )
    if (byHost) {
      return {
        targetProfileId: byHost.id,
        needsCreate: false,
        shouldAdoptId: opts.activeProfile.id !== byHost.id,
      }
    }
  }

  if (opts.activeProfile.id !== 'default') {
    const exists = opts.cloudProfiles.some((p) => p.id === opts.activeProfile.id)
    return {
      targetProfileId: opts.activeProfile.id,
      needsCreate: !exists,
      shouldAdoptId: false,
    }
  }

  // Active profile is 'default' -> generate a unique prof_* ID so two PCs never collide on D1
  const existingIds = new Set(opts.cloudProfiles.map((p) => p.id))
  let nextId = genId()
  while (existingIds.has(nextId) || nextId === 'default') {
    nextId = genId()
  }
  return {
    targetProfileId: nextId,
    needsCreate: true,
    shouldAdoptId: true,
  }
}

export function isAgentVersionAtLeast(version: string | undefined, minVersion: string): boolean {
  if (!version || typeof version !== 'string') return false
  const parse = (raw: string): number[] | null => {
    const clean = raw.trim().replace(/^v/i, '')
    if (!/^\d+(?:\.\d+)*$/.test(clean)) return null
    return clean.split('.').map((n) => Number.parseInt(n, 10))
  }
  const a = parse(version)
  const b = parse(minVersion)
  if (!a || !b) return false
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i += 1) {
    const na = a[i] ?? 0
    const nb = b[i] ?? 0
    if (na > nb) return true
    if (na < nb) return false
  }
  return true
}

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
