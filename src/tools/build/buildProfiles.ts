import { DEFAULT_BUILD_NOTE_ID, type VersionBumpStrategy } from './buildNoteParser.ts'

export type K8sSourceType = 'auto' | 'kubeconfig' | 'manifest' | 'web-api' | 'web-file'

export interface K8sEnvConfig {
  path: string
  sourceType: K8sSourceType
  namespace?: string
  context?: string
  token?: string
  fileName?: string
  fileContent?: string
}

export interface ProfileConfigBinding {
  workspaceRoot?: string
  pathOverrides?: Record<string, string>
  k8sConfigs?: Record<string, K8sEnvConfig>
  envVars?: Record<string, string>
}

export const DEFAULT_MAX_CONCURRENT_RUNS = 2
export const MIN_MAX_CONCURRENT_RUNS = 1
export const MAX_MAX_CONCURRENT_RUNS = 8

export function clampMaxConcurrentRuns(raw: unknown): number {
  const parsed =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number.parseInt(raw, 10)
        : NaN
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_CONCURRENT_RUNS
  return Math.min(
    MAX_MAX_CONCURRENT_RUNS,
    Math.max(MIN_MAX_CONCURRENT_RUNS, Math.trunc(parsed)),
  )
}

export interface BuildMachineProfile {
  id: string
  name: string
  agentUrl: string
  token: string
  workspaceRoot: string
  shell: string
  buildkitPlain: boolean
  maxConcurrentRuns: number
  pathOverrides: Record<string, string>
  envVars: Record<string, string>
  k8sConfigs: Record<string, K8sEnvConfig>
  configBindings: Record<string, ProfileConfigBinding>
  defaultTemplateId?: string
  hostname?: string
  platform?: string
  updatedAt: number
}

export interface BuildToolStoreState {
  noteId: string
  versionStrategy: VersionBumpStrategy
  activeProfileId: string
  profiles: BuildMachineProfile[]
}

const DEFAULT_AGENT_URL = 'http://127.0.0.1:17420'

function generateProfileId(): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `prof_${rand}`
}

function stripSurroundingQuotes(raw: string): string {
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function sanitizeEnvVars(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(cleanKey)) continue
    out[cleanKey] = typeof value === 'string' ? value : String(value ?? '')
  }
  return out
}

const SECRET_ENV_KEY_RE = /TOKEN|SECRET|PASSWORD|PASS|KEY/i

function stripSecretEnvVars(envVars: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(envVars)) {
    if (!SECRET_ENV_KEY_RE.test(k)) out[k] = v
  }
  return out
}

function sanitizePathOverrides(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof key === 'string' && key.trim() && typeof value === 'string') {
      const cleaned = stripSurroundingQuotes(value)
      if (cleaned) out[key] = cleaned
    }
  }
  return out
}

const MAX_K8S_FILE_CONTENT_CHARS = 512 * 1024

function sanitizeK8sConfigs(raw: unknown): Record<string, K8sEnvConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, K8sEnvConfig> = {}
  for (const [envId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof envId !== 'string' || !envId.trim()) continue
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const obj = value as Record<string, unknown>
    const path = typeof obj.path === 'string' ? stripSurroundingQuotes(obj.path) : ''
    const sourceType: K8sSourceType =
      obj.sourceType === 'kubeconfig' ||
      obj.sourceType === 'manifest' ||
      obj.sourceType === 'web-api' ||
      obj.sourceType === 'web-file'
        ? obj.sourceType
        : 'auto'
    const namespace = typeof obj.namespace === 'string' ? obj.namespace.trim() : ''
    const context = typeof obj.context === 'string' ? obj.context.trim() : ''
    const token = typeof obj.token === 'string' ? obj.token.trim() : ''
    const fileName = typeof obj.fileName === 'string' ? obj.fileName.trim() : ''
    const rawFileContent =
      typeof obj.fileContent === 'string' ? obj.fileContent.replace(/^\0+|\0+$/g, '') : ''
    const fileContent =
      rawFileContent.trim() && rawFileContent.length <= MAX_K8S_FILE_CONTENT_CHARS
        ? rawFileContent
        : ''
    if (!path && !namespace && !context && !token && !fileName && !fileContent && sourceType === 'auto') continue
    out[envId.trim()] = {
      path,
      sourceType,
      ...(namespace ? { namespace } : {}),
      ...(context ? { context } : {}),
      ...(token ? { token } : {}),
      ...(fileName ? { fileName } : {}),
      ...(fileContent ? { fileContent } : {}),
    }
  }
  return out
}

function sanitizeConfigBindings(raw: unknown): Record<string, ProfileConfigBinding> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, ProfileConfigBinding> = {}
  for (const [configId, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = configId.trim()
    if (!cleanId || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const b = value as Record<string, unknown>
    const entry: ProfileConfigBinding = {}
    if (typeof b.workspaceRoot === 'string') {
      entry.workspaceRoot = stripSurroundingQuotes(b.workspaceRoot)
    }
    if (b.pathOverrides !== undefined) {
      entry.pathOverrides = sanitizePathOverrides(b.pathOverrides)
    }
    if (b.k8sConfigs !== undefined) {
      entry.k8sConfigs = sanitizeK8sConfigs(b.k8sConfigs)
    }
    if (b.envVars !== undefined) {
      entry.envVars = sanitizeEnvVars(b.envVars)
    }
    if (
      entry.workspaceRoot !== undefined ||
      entry.pathOverrides !== undefined ||
      entry.k8sConfigs !== undefined ||
      entry.envVars !== undefined
    ) {
      out[cleanId] = entry
    }
  }
  return out
}

function stripK8sTokens(configs: Record<string, K8sEnvConfig>): Record<string, K8sEnvConfig> {
  return Object.fromEntries(
    Object.entries(configs).map(([k, v]) => {
      const { token: _t, fileContent: _fc, ...rest } = v
      void _t
      void _fc
      return [k, rest]
    }),
  )
}

function normalizeUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_AGENT_URL
  return raw.trim().replace(/\/+$/, '')
}

export function createDefaultProfile(overrides: Partial<BuildMachineProfile> = {}): BuildMachineProfile {
  return {
    id: typeof overrides.id === 'string' && overrides.id.trim() ? overrides.id.trim() : 'default',
    name: typeof overrides.name === 'string' && overrides.name.trim() ? overrides.name.trim() : 'Mặc định',
    agentUrl: normalizeUrl(overrides.agentUrl),
    token: typeof overrides.token === 'string' ? overrides.token.trim() : '',
    workspaceRoot: typeof overrides.workspaceRoot === 'string' ? stripSurroundingQuotes(overrides.workspaceRoot) : '',
    shell: typeof overrides.shell === 'string' && overrides.shell.trim() ? overrides.shell.trim() : 'auto',
    buildkitPlain: typeof overrides.buildkitPlain === 'boolean' ? overrides.buildkitPlain : true,
    maxConcurrentRuns: clampMaxConcurrentRuns(overrides.maxConcurrentRuns),
    pathOverrides: sanitizePathOverrides(overrides.pathOverrides),
    envVars: sanitizeEnvVars(overrides.envVars),
    k8sConfigs: sanitizeK8sConfigs(overrides.k8sConfigs),
    configBindings: sanitizeConfigBindings(overrides.configBindings),
    ...(typeof overrides.defaultTemplateId === 'string' && overrides.defaultTemplateId.trim()
      ? { defaultTemplateId: overrides.defaultTemplateId.trim() }
      : {}),
    ...(typeof overrides.hostname === 'string' && overrides.hostname.trim()
      ? { hostname: overrides.hostname.trim() }
      : {}),
    ...(typeof overrides.platform === 'string' && overrides.platform.trim()
      ? { platform: overrides.platform.trim() }
      : {}),
    updatedAt: typeof overrides.updatedAt === 'number' && Number.isFinite(overrides.updatedAt)
      ? overrides.updatedAt
      : Date.now(),
  }
}

function normalizeProfileObject(raw: unknown, fallbackId: string, fallbackName: string): BuildMachineProfile {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createDefaultProfile({ id: fallbackId, name: fallbackName })
  }
  const obj = raw as Record<string, unknown>
  return createDefaultProfile({
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : fallbackId,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackName,
    agentUrl: typeof obj.agentUrl === 'string' ? obj.agentUrl : undefined,
    token: typeof obj.token === 'string' ? obj.token : undefined,
    workspaceRoot: typeof obj.workspaceRoot === 'string' ? obj.workspaceRoot : undefined,
    shell: typeof obj.shell === 'string' ? obj.shell : undefined,
    buildkitPlain: typeof obj.buildkitPlain === 'boolean' ? obj.buildkitPlain : undefined,
    maxConcurrentRuns: clampMaxConcurrentRuns(obj.maxConcurrentRuns),
    pathOverrides: sanitizePathOverrides(obj.pathOverrides),
    envVars: sanitizeEnvVars(obj.envVars),
    k8sConfigs: sanitizeK8sConfigs(obj.k8sConfigs),
    configBindings: sanitizeConfigBindings(obj.configBindings),
    defaultTemplateId: typeof obj.defaultTemplateId === 'string' ? obj.defaultTemplateId : undefined,
    hostname: typeof obj.hostname === 'string' ? obj.hostname : undefined,
    platform: typeof obj.platform === 'string' ? obj.platform : undefined,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : undefined,
  })
}

export function normalizeBuildStoreState(raw: unknown): BuildToolStoreState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    const def = createDefaultProfile()
    return {
      noteId: DEFAULT_BUILD_NOTE_ID,
      versionStrategy: 'bump-then-build',
      activeProfileId: def.id,
      profiles: [def],
    }
  }

  const obj = raw as Record<string, unknown>
  const noteId =
    typeof obj.noteId === 'string' && obj.noteId.trim() ? obj.noteId.trim() : DEFAULT_BUILD_NOTE_ID
  const versionStrategy: VersionBumpStrategy =
    obj.versionStrategy === 'build-then-bump' ? 'build-then-bump' : 'bump-then-build'

  // v2 multi-profile format
  if (Array.isArray(obj.profiles) && obj.profiles.length > 0) {
    const seenIds = new Set<string>()
    const profiles: BuildMachineProfile[] = []
    obj.profiles.forEach((entry, index) => {
      let prof = normalizeProfileObject(entry, index === 0 ? 'default' : generateProfileId(), `Profile ${index + 1}`)
      if (seenIds.has(prof.id)) {
        prof = { ...prof, id: generateProfileId() }
      }
      seenIds.add(prof.id)
      profiles.push(prof)
    })
    const activeProfileId =
      typeof obj.activeProfileId === 'string' && profiles.some((p) => p.id === obj.activeProfileId)
        ? obj.activeProfileId
        : profiles[0].id
    return {
      noteId,
      versionStrategy,
      activeProfileId,
      profiles,
    }
  }

  // Legacy v1 flat BuildAgentConfig migration
  const migrated = normalizeProfileObject(obj, 'default', 'Mặc định')
  return {
    noteId,
    versionStrategy,
    activeProfileId: migrated.id,
    profiles: [migrated],
  }
}

export function getActiveProfile(state: BuildToolStoreState): BuildMachineProfile {
  return state.profiles.find((p) => p.id === state.activeProfileId) ?? state.profiles[0] ?? createDefaultProfile()
}

export function createProfile(
  state: BuildToolStoreState,
  opts: { name: string; cloneFromId?: string; includeToken?: boolean },
): BuildToolStoreState {
  const name = opts.name.trim() || `Máy ${state.profiles.length + 1}`
  const source = opts.cloneFromId ? state.profiles.find((p) => p.id === opts.cloneFromId) : undefined
  let id = generateProfileId()
  while (state.profiles.some((p) => p.id === id)) {
    id = generateProfileId()
  }

  const nextProfile = source
    ? createDefaultProfile({
        ...source,
        id,
        name,
        token: opts.includeToken ? source.token : '',
        pathOverrides: { ...source.pathOverrides },
        envVars: { ...source.envVars },
        k8sConfigs: sanitizeK8sConfigs(source.k8sConfigs),
        configBindings: sanitizeConfigBindings(source.configBindings),
        defaultTemplateId: source.defaultTemplateId,
        hostname: undefined,
        platform: undefined,
        updatedAt: Date.now(),
      })
    : createDefaultProfile({ id, name, updatedAt: Date.now() })

  return {
    ...state,
    activeProfileId: nextProfile.id,
    profiles: [...state.profiles, nextProfile],
  }
}

export function updateProfile(
  state: BuildToolStoreState,
  profileId: string,
  patch: Partial<Omit<BuildMachineProfile, 'id'>>,
): BuildToolStoreState {
  let changed = false
  const profiles = state.profiles.map((p) => {
    if (p.id !== profileId) return p
    changed = true
    return {
      ...p,
      ...patch,
      agentUrl: patch.agentUrl !== undefined ? normalizeUrl(patch.agentUrl) : p.agentUrl,
      workspaceRoot: patch.workspaceRoot !== undefined ? stripSurroundingQuotes(patch.workspaceRoot) : p.workspaceRoot,
      maxConcurrentRuns:
        patch.maxConcurrentRuns !== undefined
          ? clampMaxConcurrentRuns(patch.maxConcurrentRuns)
          : p.maxConcurrentRuns,
      pathOverrides: patch.pathOverrides !== undefined ? sanitizePathOverrides(patch.pathOverrides) : p.pathOverrides,
      envVars: patch.envVars !== undefined ? sanitizeEnvVars(patch.envVars) : p.envVars,
      k8sConfigs: patch.k8sConfigs !== undefined ? sanitizeK8sConfigs(patch.k8sConfigs) : p.k8sConfigs,
      configBindings:
        patch.configBindings !== undefined ? sanitizeConfigBindings(patch.configBindings) : p.configBindings,
      updatedAt: Date.now(),
    }
  })
  return changed ? { ...state, profiles } : state
}

export function renameProfile(
  state: BuildToolStoreState,
  profileId: string,
  nextName: string,
): BuildToolStoreState {
  const trimmed = nextName.trim()
  if (!trimmed) return state
  return updateProfile(state, profileId, { name: trimmed })
}

export function activateProfile(state: BuildToolStoreState, target: BuildMachineProfile): BuildToolStoreState {
  return {
    ...state,
    activeProfileId: target.id,
    noteId: target.defaultTemplateId || state.noteId,
  }
}

export function deleteProfile(state: BuildToolStoreState, profileId: string): BuildToolStoreState {
  if (state.profiles.length <= 1) return state
  const remaining = state.profiles.filter((p) => p.id !== profileId)
  if (remaining.length === state.profiles.length || remaining.length === 0) return state
  const activeProfileId =
    state.activeProfileId === profileId ? remaining[0].id : state.activeProfileId
  return {
    ...state,
    activeProfileId,
    profiles: remaining,
  }
}

export function exportProfilesJson(state: BuildToolStoreState, includeTokens = false): string {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    profiles: state.profiles.map((p) => ({
      name: p.name,
      agentUrl: p.agentUrl,
      ...(includeTokens && p.token ? { token: p.token } : {}),
      workspaceRoot: p.workspaceRoot,
      shell: p.shell,
      buildkitPlain: p.buildkitPlain,
      maxConcurrentRuns: p.maxConcurrentRuns,
      pathOverrides: p.pathOverrides,
      envVars: includeTokens ? p.envVars : stripSecretEnvVars(p.envVars),
      k8sConfigs: includeTokens ? p.k8sConfigs : stripK8sTokens(p.k8sConfigs),
      configBindings: Object.fromEntries(
        Object.entries(p.configBindings ?? {}).map(([cfgId, binding]) => [
          cfgId,
          {
            ...(binding.workspaceRoot !== undefined ? { workspaceRoot: binding.workspaceRoot } : {}),
            ...(binding.pathOverrides !== undefined ? { pathOverrides: binding.pathOverrides } : {}),
            ...(binding.envVars !== undefined
              ? { envVars: includeTokens ? binding.envVars : stripSecretEnvVars(binding.envVars) }
              : {}),
            ...(binding.k8sConfigs !== undefined
              ? { k8sConfigs: includeTokens ? binding.k8sConfigs : stripK8sTokens(binding.k8sConfigs) }
              : {}),
          },
        ]),
      ),
      ...(p.defaultTemplateId ? { defaultTemplateId: p.defaultTemplateId } : {}),
      ...(p.hostname ? { hostname: p.hostname } : {}),
      ...(p.platform ? { platform: p.platform } : {}),
    })),
  }
  return JSON.stringify(payload, null, 2)
}

export function importProfilesJson(
  state: BuildToolStoreState,
  rawJson: string,
): { state: BuildToolStoreState; importedCount: number } {
  const parsed = JSON.parse(rawJson) as unknown
  let items: unknown[] = []
  if (Array.isArray(parsed)) {
    items = parsed
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    if (Array.isArray(obj.profiles)) {
      items = obj.profiles
    } else if ('workspaceRoot' in obj || 'name' in obj || 'pathOverrides' in obj) {
      items = [obj]
    }
  }
  if (items.length === 0) {
    throw new Error('File JSON không chứa profile hợp lệ.')
  }

  const existingIds = new Set(state.profiles.map((p) => p.id))
  const imported: BuildMachineProfile[] = []
  for (let i = 0; i < items.length; i += 1) {
    let id = generateProfileId()
    while (existingIds.has(id)) {
      id = generateProfileId()
    }
    existingIds.add(id)
    const prof = normalizeProfileObject(items[i], id, `Imported ${i + 1}`)
    imported.push({ ...prof, id, updatedAt: Date.now() })
  }

  return {
    state: {
      ...state,
      activeProfileId: imported[0].id,
      profiles: [...state.profiles, ...imported],
    },
    importedCount: imported.length,
  }
}

export function getEffectiveProfileForConfig(
  profile: BuildMachineProfile,
  configId: string,
): BuildMachineProfile {
  const cleanId = configId.trim()
  const binding = cleanId ? profile.configBindings?.[cleanId] : undefined
  if (binding) {
    return {
      ...profile,
      workspaceRoot: binding.workspaceRoot ?? '',
      pathOverrides: binding.pathOverrides ? { ...binding.pathOverrides } : {},
      k8sConfigs: binding.k8sConfigs ? sanitizeK8sConfigs(binding.k8sConfigs) : {},
      envVars: binding.envVars ? { ...binding.envVars } : {},
    }
  }

  const hasAnyBinding = Object.keys(profile.configBindings ?? {}).length > 0
  const legacyOwnerId = profile.defaultTemplateId || DEFAULT_BUILD_NOTE_ID
  const useLegacyFlat =
    !cleanId ||
    cleanId === legacyOwnerId ||
    (!hasAnyBinding && !profile.defaultTemplateId)

  if (useLegacyFlat) {
    return profile
  }

  return {
    ...profile,
    workspaceRoot: '',
    pathOverrides: {},
    k8sConfigs: {},
    envVars: {},
  }
}

export function updateProfileConfigBinding(
  state: BuildToolStoreState,
  profileId: string,
  configId: string,
  patch: Partial<ProfileConfigBinding>,
): BuildToolStoreState {
  const cleanConfigId = configId.trim()
  if (!cleanConfigId) {
    return updateProfile(state, profileId, patch)
  }
  const p = state.profiles.find((item) => item.id === profileId)
  if (!p) return state

  const current = getEffectiveProfileForConfig(p, cleanConfigId)
  const nextBinding: ProfileConfigBinding = {
    workspaceRoot:
      patch.workspaceRoot !== undefined
        ? stripSurroundingQuotes(patch.workspaceRoot)
        : current.workspaceRoot,
    pathOverrides:
      patch.pathOverrides !== undefined
        ? sanitizePathOverrides(patch.pathOverrides)
        : current.pathOverrides,
    k8sConfigs:
      patch.k8sConfigs !== undefined
        ? sanitizeK8sConfigs(patch.k8sConfigs)
        : current.k8sConfigs,
    envVars:
      patch.envVars !== undefined
        ? sanitizeEnvVars(patch.envVars)
        : current.envVars,
  }

  const legacyOwnerId = p.defaultTemplateId || DEFAULT_BUILD_NOTE_ID
  const nextBindings: Record<string, ProfileConfigBinding> = {
    ...(p.configBindings ?? {}),
  }
  const hasExistingBindings = Object.keys(nextBindings).length > 0
  const hasLegacyData =
    Boolean(p.workspaceRoot) ||
    Object.keys(p.pathOverrides ?? {}).length > 0 ||
    Object.keys(p.k8sConfigs ?? {}).length > 0 ||
    Object.keys(p.envVars ?? {}).length > 0

  if (!hasExistingBindings && hasLegacyData && legacyOwnerId !== cleanConfigId) {
    nextBindings[legacyOwnerId] = {
      workspaceRoot: p.workspaceRoot,
      pathOverrides: { ...p.pathOverrides },
      k8sConfigs: sanitizeK8sConfigs(p.k8sConfigs),
      envVars: { ...p.envVars },
    }
  }
  nextBindings[cleanConfigId] = nextBinding

  const mirrorToFlat = cleanConfigId === legacyOwnerId
  return updateProfile(state, profileId, {
    configBindings: nextBindings,
    ...(mirrorToFlat
      ? {
          workspaceRoot: nextBinding.workspaceRoot,
          pathOverrides: nextBinding.pathOverrides,
          k8sConfigs: nextBinding.k8sConfigs,
          envVars: nextBinding.envVars,
        }
      : {}),
  })
}

export interface ProfilePathEnvEntry {
  key: string
  scope: 'workspace-root' | 'project'
  projectId?: string
  projectName?: string
  projectGroup?: string
  projectKind?: string
  defaultRelativePath: string
  overrideValue: string
  resolvedPath: string
}

function interpolatePathVars(input: string, vars?: Record<string, string>): string {
  if (!input || !vars) return input
  let out = input
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{{${k}}}`).join(v)
  }
  return out
}

function isAbsoluteAnyOsPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/') || p.startsWith('~')
}

export function resolveTargetCwd(
  workspaceRoot: string,
  relPath: string,
  overridePath?: string,
  profileEnvVars?: Record<string, string>,
): string {
  const cleanRootRaw = workspaceRoot.trim()
  const rootInterpolated = interpolatePathVars(cleanRootRaw, profileEnvVars).replace(/[\\/]+$/, '')
  const mergedVars: Record<string, string> = {
    ...(profileEnvVars ?? {}),
    ...(rootInterpolated ? { WORKSPACE_ROOT: rootInterpolated } : {}),
  }

  const custom = interpolatePathVars((overridePath || '').trim(), mergedVars)
  if (custom) {
    if (isAbsoluteAnyOsPath(custom) || !rootInterpolated) return custom
    const sepOverride = rootInterpolated.includes('\\') && !rootInterpolated.includes('/') ? '\\' : '/'
    const cleanCustom = custom.replace(/^[\\/]+/, '')
    return `${rootInterpolated}${sepOverride}${sepOverride === '\\' ? cleanCustom.replace(/\//g, '\\') : cleanCustom}`
  }

  const relRaw = interpolatePathVars((relPath || '').trim(), mergedVars)
  if (relRaw && isAbsoluteAnyOsPath(relRaw)) return relRaw
  const rel = relRaw.replace(/^[\\/]+/, '')
  if (!rootInterpolated) return rel
  if (!rel) return rootInterpolated
  const sep = rootInterpolated.includes('\\') && !rootInterpolated.includes('/') ? '\\' : '/'
  return `${rootInterpolated}${sep}${sep === '\\' ? rel.replace(/\//g, '\\') : rel}`
}

export function buildProjectPathEnvKey(
  project: { id: string; name: string },
  usedKeys?: Set<string>,
): string {
  const normalizeToken = (raw: string) =>
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')

  let base = normalizeToken(project.name || '') || normalizeToken(project.id || '') || 'PROJECT'
  if (base.startsWith('PATH_')) {
    base = base.slice(5) || 'PROJECT'
  }
  const candidateBase = `PATH_${base}`
  if (!usedKeys) return candidateBase

  let candidate = candidateBase
  let suffix = 2
  while (usedKeys.has(candidate)) {
    candidate = `${candidateBase}_${suffix}`
    suffix += 1
  }
  usedKeys.add(candidate)
  return candidate
}

export function buildProfilePathEnvEntries(
  profile: Pick<BuildMachineProfile, 'workspaceRoot' | 'pathOverrides' | 'envVars'>,
  projects: Array<{ id: string; name: string; group?: string; kind?: string; relativePath: string }>,
): ProfilePathEnvEntry[] {
  const usedKeys = new Set<string>(['WORKSPACE_ROOT'])
  const rootTrimmed = (profile.workspaceRoot || '').trim()
  const entries: ProfilePathEnvEntry[] = [
    {
      key: 'WORKSPACE_ROOT',
      scope: 'workspace-root',
      defaultRelativePath: '',
      overrideValue: profile.workspaceRoot || '',
      resolvedPath: rootTrimmed,
    },
  ]

  for (const p of projects) {
    const key = buildProjectPathEnvKey(p, usedKeys)
    const overrideValue = profile.pathOverrides?.[p.id] || ''
    entries.push({
      key,
      scope: 'project',
      projectId: p.id,
      projectName: p.name,
      projectGroup: p.group,
      projectKind: p.kind,
      defaultRelativePath: p.relativePath || '',
      overrideValue,
      resolvedPath: resolveTargetCwd(
        profile.workspaceRoot || '',
        p.relativePath || '',
        overrideValue || undefined,
        profile.envVars,
      ),
    })
  }
  return entries
}

export function buildProfilePathEnvMap(entries: ProfilePathEnvEntry[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of entries) {
    if (entry.resolvedPath) {
      out[entry.key] = entry.resolvedPath
    }
  }
  return out
}
