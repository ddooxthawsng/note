import { apiRequest, getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID, getSnapshot, setSnapshot } from '@/shared/lib/localCache'

export interface CloudProfileConfigBinding {
  workspaceRoot?: string
  pathOverrides?: Record<string, string>
  localK8sOverrides?: Record<
    string,
    {
      path?: string
      sourceType?: string
      namespace?: string
      context?: string
      token?: string
    }
  >
}

export interface CloudBuildUiPrefs {
  layoutMode?: 'vertical' | 'horizontal'
  cardDensity?: 'compact' | 'full'
  cardColumns?: 1 | 2 | 3 | 4 | 5
  activeNoteId?: string
}

export interface CloudBuildProfile {
  id: string
  userId: string
  name: string
  agentUrl: string
  shell: string
  buildkitPlain: boolean
  maxConcurrentRuns: number
  autoDeployK8s: boolean
  defaultTemplateId?: string | null
  hostname?: string | null
  platform?: string | null
  hasMachineToken: boolean
  configBindings: Record<string, CloudProfileConfigBinding>
  uiPrefs: CloudBuildUiPrefs
  isDefault: boolean
  lastSeenAt?: number | null
  createdAt: number
  updatedAt: number
}

export interface CloudSharedEnvItem {
  envKey: string
  envValue: string
  isSecret: boolean
  hasValue?: boolean
  hasDecryptError?: boolean
  description: string
  updatedBy?: string | null
  createdAt: number
  updatedAt: number
}

export interface CloudK8sConfigMeta {
  configId: string
  envId: string
  sourceType: 'kubeconfig' | 'manifest' | 'web-api'
  fileName?: string | null
  hasContent: boolean
  filePathHint?: string | null
  namespace?: string | null
  context?: string | null
  updatedBy?: string | null
  updatedAt: number
}

export interface CloudK8sMaterial {
  configId: string
  envId: string
  sourceType: 'kubeconfig' | 'manifest' | 'web-api'
  fileName?: string | null
  fileContent: string
  filePathHint?: string | null
  namespace?: string | null
  context?: string | null
}

export interface ShellRunHistoryEntry {
  ranAt: number
  status: string
  durationMs: number
  machineName: string
  ranBy: string
  snippet: string
}

export interface ShellCommandPodTarget {
  configId?: string
  envId?: string
  namespace?: string
  selectionMode?: 'workload' | 'pod'
  workload?: string
  podName?: string
  container?: string
  preferTool?: 'auto' | 'curl' | 'wget'
}

export interface ApiTokenRequestConfig {
  method: 'POST' | 'GET'
  url: string
  placement: 'iam-basic' | 'json' | 'headers' | 'form' | 'custom'
  headers?: Array<{ key: string; value: string }>
  bodyTemplate?: string
  tokenJsonPath?: string
  injectHeaderName?: string
  injectPrefix?: string
  executeTarget?: 'same' | 'pc'
  insecure?: boolean
}

export interface CloudApiTokenPreset {
  id: string
  scope: 'personal' | 'shared'
  userId: string
  ownerName: string
  name: string
  senderApp: string
  receiverApp: string
  secret: string
  hasSecret: boolean
  hasDecryptError?: boolean
  config: ApiTokenRequestConfig
  createdAt: number
  updatedAt: number
}

export interface ShellCommandMeta {
  targetMode?: 'pc' | 'pod'
  podTarget?: ShellCommandPodTarget
  tokenMode?: 'none' | 'preset'
  tokenPresetId?: string
}

export interface CloudShellCommand {
  id: string
  scope: 'personal' | 'shared'
  userId: string
  ownerName: string
  name: string
  groupTag: string
  kind: 'curl' | 'shell'
  command: string
  cwdOverride?: string | null
  isPinned: boolean
  lastStatus?: string | null
  lastDurationMs?: number | null
  lastRunAt?: number | null
  history: ShellRunHistoryEntry[]
  meta?: ShellCommandMeta
  createdAt: number
  updatedAt: number
}

export interface OnlinePcAgent {
  profileId: string
  machineName: string
  hostname?: string | null
  platform?: string | null
  agentVersion?: string | null
  defaultShell?: string | null
  detectedShells?: Array<{ id: string; label: string; bin: string }>
  activeRuns?: number
  activeBuilds?: number
  connectedAt: number
}

export interface BuildBootstrapPayload {
  profiles: CloudBuildProfile[]
  sharedEnv: CloudSharedEnvItem[]
  k8sConfigs: CloudK8sConfigMeta[]
  shellCommands: CloudShellCommand[]
  tokenPresets?: CloudApiTokenPreset[]
  onlineAgents: OnlinePcAgent[]
}

const BOOTSTRAP_CACHE_KEY_PREFIX = 'build:bootstrap:v2:'

function safeCacheSnapshot(payload: BuildBootstrapPayload): BuildBootstrapPayload {
  // Never persist secret env values or API token preset secrets in IndexedDB SWR cache
  return {
    ...payload,
    sharedEnv: payload.sharedEnv.map((item) =>
      item.isSecret ? { ...item, envValue: '' } : item,
    ),
    tokenPresets: (payload.tokenPresets ?? []).map((preset) => ({
      ...preset,
      secret: '',
    })),
    onlineAgents: [],
  }
}

export async function getCachedBuildBootstrap(userId: string): Promise<BuildBootstrapPayload | null> {
  return getSnapshot<BuildBootstrapPayload>(`${BOOTSTRAP_CACHE_KEY_PREFIX}${userId}`)
}

export async function fetchBuildBootstrap(
  userId: string,
  options?: { force?: boolean },
): Promise<BuildBootstrapPayload> {
  const data = await apiRequest<BuildBootstrapPayload>(
    '/api/build/bootstrap',
    options?.force ? { cache: 'no-store' } : undefined,
  )
  void setSnapshot(`${BOOTSTRAP_CACHE_KEY_PREFIX}${userId}`, safeCacheSnapshot(data))
  return data
}

export async function createCloudProfile(payload: {
  id?: string
  name: string
  agentUrl?: string
  shell?: string
  buildkitPlain?: boolean
  maxConcurrentRuns?: number
  autoDeployK8s?: boolean
  defaultTemplateId?: string
  hostname?: string
  platform?: string
  configBindings?: Record<string, CloudProfileConfigBinding>
  uiPrefs?: CloudBuildUiPrefs
  isDefault?: boolean
}): Promise<CloudBuildProfile> {
  const res = await apiRequest<{ profile: CloudBuildProfile }>('/api/build/profiles', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return res.profile
}

export async function patchCloudProfile(
  profileId: string,
  patch: Partial<{
    name: string
    agentUrl: string
    shell: string
    buildkitPlain: boolean
    maxConcurrentRuns: number
    autoDeployK8s: boolean
    defaultTemplateId: string | null
    hostname: string | null
    platform: string | null
    configBindings: Record<string, CloudProfileConfigBinding>
    uiPrefs: CloudBuildUiPrefs
    isDefault: boolean
  }>,
): Promise<CloudBuildProfile> {
  const res = await apiRequest<{ profile: CloudBuildProfile }>(
    `/api/build/profiles/${encodeURIComponent(profileId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  )
  return res.profile
}

export async function deleteCloudProfile(profileId: string): Promise<void> {
  await apiRequest(`/api/build/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  })
}

export async function issueProfilePairToken(profileId: string): Promise<{
  profileId: string
  profileName: string
  machineToken: string
}> {
  return apiRequest(`/api/build/profiles/${encodeURIComponent(profileId)}/pair-token`, {
    method: 'POST',
  })
}

export async function revokeProfileToken(profileId: string): Promise<void> {
  await apiRequest(`/api/build/profiles/${encodeURIComponent(profileId)}/revoke-token`, {
    method: 'POST',
  })
}

export async function fetchSharedEnvFast(
  userId: string,
  lastEtag?: string | null,
): Promise<
  | { notModified: true; etag: string }
  | { notModified: false; etag: string | null; sharedEnv: CloudSharedEnvItem[] }
> {
  const token = getAuthToken()
  const base = getApiBaseUrl()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (lastEtag) headers['If-None-Match'] = lastEtag

  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch(`${base}/api/build/env`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: controller.signal,
    })
    if (res.status === 304) {
      return { notModified: true, etag: res.headers.get('ETag') || lastEtag || '' }
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const data = (await res.json()) as { sharedEnv?: CloudSharedEnvItem[] }
    const sharedEnv = data.sharedEnv || []
    const cacheKey = `${BOOTSTRAP_CACHE_KEY_PREFIX}${userId}`
    void getSnapshot<BuildBootstrapPayload>(cacheKey).then((cached) => {
      if (cached) {
        void setSnapshot(cacheKey, safeCacheSnapshot({ ...cached, sharedEnv }))
      }
    })
    return {
      notModified: false,
      etag: res.headers.get('ETag'),
      sharedEnv,
    }
  } finally {
    globalThis.clearTimeout(timer)
  }
}

export async function upsertSharedEnv(
  envKey: string,
  payload: { value: string; isSecret?: boolean; description?: string },
): Promise<CloudSharedEnvItem> {
  const res = await apiRequest<{ env: CloudSharedEnvItem }>(
    `/api/build/env/${encodeURIComponent(envKey)}`,
    {
      method: 'PUT',
      headers: { 'X-Sync-Client': CLIENT_TAB_ID },
      body: JSON.stringify({ ...payload, clientId: CLIENT_TAB_ID }),
    },
  )
  return res.env
}

export async function deleteSharedEnv(envKey: string): Promise<void> {
  await apiRequest(`/api/build/env/${encodeURIComponent(envKey)}`, {
    method: 'DELETE',
    headers: { 'X-Sync-Client': CLIENT_TAB_ID },
  })
}

export async function upsertCloudK8sConfig(
  configId: string,
  envId: string,
  payload: {
    sourceType: 'kubeconfig' | 'manifest' | 'web-api'
    fileName?: string
    fileContent?: string
    filePathHint?: string
    namespace?: string
    context?: string
  },
): Promise<CloudK8sConfigMeta> {
  const res = await apiRequest<{ config: CloudK8sConfigMeta }>(
    `/api/build/k8s-configs/${encodeURIComponent(configId)}/${encodeURIComponent(envId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  )
  return res.config
}

export async function deleteCloudK8sConfig(configId: string, envId: string): Promise<void> {
  await apiRequest(
    `/api/build/k8s-configs/${encodeURIComponent(configId)}/${encodeURIComponent(envId)}`,
    { method: 'DELETE' },
  )
}

export async function fetchCloudK8sMaterialFallback(
  configId: string,
  envId: string,
): Promise<CloudK8sMaterial> {
  return apiRequest<CloudK8sMaterial>(
    `/api/build/k8s-configs/${encodeURIComponent(configId)}/${encodeURIComponent(envId)}/material`,
    {
      method: 'POST',
      cache: 'no-store',
    },
  )
}

export async function fetchTemplateVersionsFast(
  noteId: string,
  lastEtag?: string | null,
): Promise<
  | { notModified: true; etag: string }
  | {
      notModified: false
      etag: string | null
      updatedAt: number
      versionStrategy?: 'bump-then-build' | 'build-then-bump'
      variables: Record<string, string>
    }
> {
  const token = getAuthToken()
  const base = getApiBaseUrl()
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (lastEtag) headers['If-None-Match'] = lastEtag

  const controller = new AbortController()
  const timer = globalThis.setTimeout(() => controller.abort(), 6000)
  try {
    const res = await fetch(`${base}/api/build/template/${encodeURIComponent(noteId)}/versions`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })
    if (res.status === 304) {
      return { notModified: true, etag: res.headers.get('ETag') || lastEtag || '' }
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const data = (await res.json()) as {
      updatedAt: number
      versionStrategy?: 'bump-then-build' | 'build-then-bump'
      variables: Record<string, string>
    }
    return {
      notModified: false,
      etag: res.headers.get('ETag'),
      updatedAt: data.updatedAt,
      versionStrategy: data.versionStrategy,
      variables: data.variables || {},
    }
  } finally {
    globalThis.clearTimeout(timer)
  }
}

export async function fetchShellCommands(): Promise<CloudShellCommand[]> {
  const res = await apiRequest<{ commands?: CloudShellCommand[] }>('/api/build/shell-commands')
  return res.commands || []
}

export async function createShellCommand(payload: {
  scope: 'personal' | 'shared'
  name: string
  groupTag?: string
  kind: 'curl' | 'shell'
  command: string
  cwdOverride?: string
  isPinned?: boolean
  meta?: ShellCommandMeta
}): Promise<CloudShellCommand> {
  const res = await apiRequest<{ command: CloudShellCommand }>('/api/build/shell-commands', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return res.command
}

export async function patchShellCommand(
  id: string,
  patch: Partial<{
    scope: 'personal' | 'shared'
    name: string
    groupTag: string
    kind: 'curl' | 'shell'
    command: string
    cwdOverride: string | null
    isPinned: boolean
    meta: ShellCommandMeta
  }>,
): Promise<CloudShellCommand> {
  const res = await apiRequest<{ command: CloudShellCommand }>(
    `/api/build/shell-commands/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  )
  return res.command
}

export async function deleteShellCommand(id: string): Promise<void> {
  await apiRequest(`/api/build/shell-commands/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export async function recordShellCommandRun(
  id: string,
  payload: {
    status: string
    durationMs: number
    machineName: string
    snippet: string
  },
): Promise<{
  lastStatus: string
  lastDurationMs: number
  lastRunAt: number
  history: ShellRunHistoryEntry[]
}> {
  return apiRequest(`/api/build/shell-commands/${encodeURIComponent(id)}/record-run`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function fetchTokenPresets(): Promise<CloudApiTokenPreset[]> {
  const res = await apiRequest<{ tokenPresets?: CloudApiTokenPreset[] }>('/api/build/token-presets', {
    cache: 'no-store',
  })
  return res.tokenPresets ?? []
}

export async function createTokenPreset(payload: {
  scope: 'personal' | 'shared'
  name: string
  senderApp: string
  receiverApp: string
  secret: string
  config: ApiTokenRequestConfig
}): Promise<CloudApiTokenPreset> {
  const res = await apiRequest<{ preset: CloudApiTokenPreset }>('/api/build/token-presets', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return res.preset
}

export async function patchTokenPreset(
  id: string,
  patch: Partial<{
    scope: 'personal' | 'shared'
    name: string
    senderApp: string
    receiverApp: string
    secret: string
    config: ApiTokenRequestConfig
  }>,
): Promise<CloudApiTokenPreset> {
  const res = await apiRequest<{ preset: CloudApiTokenPreset }>(
    `/api/build/token-presets/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  )
  return res.preset
}

export async function deleteTokenPreset(id: string): Promise<void> {
  await apiRequest(`/api/build/token-presets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
