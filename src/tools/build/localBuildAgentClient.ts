import {
  buildAgentAuthHeaders as buildAuthHeaders,
  createTimeoutSignal,
  normalizeAgentUrl,
  parseAgentHttpErrorText as parseAgentError,
} from '@/shared/agent/agentTransport'
import {
  buildUnixInstallCommand,
  buildUnixInstallerShContent,
  buildWindowsInstallCommand,
  buildWindowsInstallerBatContent,
  resolveAgentScriptUrl,
  resolveInstallerOrigin,
} from './agentInstallerScripts'
import { getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import {
  DEFAULT_BUILD_NOTE_ID, type BuildCommandStep,
  type VersionBumpStrategy
} from './buildNoteParser'
import {
  extractAgentVersionFromSource
} from './buildSyncEngine'
import {
  normalizeBuildStoreState,
  type BuildMachineProfile,
  type BuildToolStoreState
} from './buildProfiles'
import type { ScannedWorkspaceDir } from './workspacePathAi'
export {
  type K8sCollectResponse,
  type K8sSetImageRequest,
  type K8sSetImageResponse,
  collectK8sImages,
  collectK8sImagesFromWebApi,
  updateK8sWorkloadImage,
} from './agentK8sClient.ts'
export {
  updateNoteEnvVarsSafely,
  revertNoteEnvVarSafely,
} from './buildNoteUpdates.ts'

export {
  buildUnixInstallCommand,
  buildUnixInstallerShContent,
  buildWindowsInstallCommand,
  buildWindowsInstallerBatContent,
  resolveAgentScriptUrl,
  resolveInstallerOrigin,
}

export {
  DEFAULT_MAX_CONCURRENT_RUNS,
  MAX_MAX_CONCURRENT_RUNS,
  MIN_MAX_CONCURRENT_RUNS,
  buildProfilePathEnvEntries,
  buildProfilePathEnvMap,
  buildProjectPathEnvKey,
  clampMaxConcurrentRuns,
  createProfile,
  deleteProfile,
  exportProfilesJson,
  getActiveProfile,
  getEffectiveProfileForConfig,
  importProfilesJson,
  renameProfile,
  resolveTargetCwd,
  updateProfile,
  updateProfileConfigBinding,
  type BuildMachineProfile,
  type BuildToolStoreState,
  type K8sEnvConfig,
  type K8sSourceType,
  type ProfileConfigBinding,
  type ProfilePathEnvEntry,
} from './buildProfiles'

const CONFIG_STORAGE_KEY = 'tool_build_agent_config_v1'
const AGENT_ENABLED_STORAGE_KEY = 'tool_build_agent_enabled_v1'

export function loadAgentEnabled(): boolean {
  try {
    const raw = localStorage.getItem(AGENT_ENABLED_STORAGE_KEY)
    if (raw === null) return true
    return raw !== 'false' && raw !== '0'
  } catch {
    return true
  }
}

export function saveAgentEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AGENT_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // ignore storage quota / private mode
  }
}

export interface BuildAgentConfig {
  noteId: string
  agentUrl: string
  token: string
  workspaceRoot: string
  shell: string
  versionStrategy: VersionBumpStrategy
  pathOverrides: Record<string, string>
  buildkitPlain: boolean
}

export interface DetectedShell {
  id: string
  label: string
  bin: string
}

export interface AgentHealthResponse {
  ok: boolean
  version: string
  platform: string
  hostname: string
  homeDir: string
  defaultShell: string
  detectedShells: DetectedShell[]
  activeRuns?: number
  activeBuilds?: number
  activeBuildRunId?: string | null
  activeBuildRunIds?: string[]
  cloudConnected?: boolean
  cloudProfileId?: string | null
  cloudProfileName?: string | null
  cloudError?: string | null
}

export interface CheckPathsResponse {
  workspaceRoot: string
  workspaceRootExists: boolean
  results: Record<string, { fullPath: string; exists: boolean }>
  scannedDirs?: ScannedWorkspaceDir[]
}

export function isMobileOrTauriAndroid(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
}

export async function fetchLatestAgentVersion(origin?: string): Promise<string | null> {
  const scriptUrl = resolveAgentScriptUrl(origin)
  const { signal, cleanup } = createTimeoutSignal(8000)
  try {
    const res = await fetch(scriptUrl, {
      method: 'GET',
      cache: 'no-store',
      signal,
    })
    if (!res.ok) return null
    const text = await res.text()
    return extractAgentVersionFromSource(text)
  } catch {
    return null
  } finally {
    cleanup()
  }
}

export interface AgentSelfUpdateResult {
  supported: boolean
  ok: boolean
  fromVersion?: string
  toVersion?: string
  error?: string
  status?: number
}

export async function triggerAgentSelfUpdate(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  sourceUrl?: string,
): Promise<AgentSelfUpdateResult> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/self-update`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sourceUrl: sourceUrl || resolveAgentScriptUrl(),
      }),
      signal: controller.signal,
    })
    if (res.status === 404) {
      return { supported: false, ok: false, status: 404 }
    }
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      fromVersion?: string
      toVersion?: string
      error?: string
    }
    if (!res.ok) {
      return {
        supported: true,
        ok: false,
        status: res.status,
        error: data.error || `Lỗi cập nhật (${res.status})`,
      }
    }
    return {
      supported: true,
      ok: Boolean(data.ok),
      fromVersion: data.fromVersion,
      toVersion: data.toVersion,
    }
  } catch (err) {
    return {
      supported: true,
      ok: false,
      error: err instanceof Error ? err.message : 'Không kết nối được Local Agent để cập nhật.',
    }
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function cloudPairLocalAgent(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  payload: {
    apiBaseUrl: string
    machineToken: string
    profileId: string
    profileName: string
  },
): Promise<{
  ok: boolean
  profileId: string
  profileName: string
  cloudConnected?: boolean
  cloudError?: string | null
}> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/cloud-pair`
  const res = await fetch(url, {
    method: 'POST',
    headers: buildAuthHeaders(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    throw new Error(await parseAgentError(res))
  }
  return (await res.json()) as {
    ok: boolean
    profileId: string
    profileName: string
    cloudConnected?: boolean
    cloudError?: string | null
  }
}

export async function cloudUnpairLocalAgent(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
): Promise<void> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/cloud-unpair`
  const res = await fetch(url, {
    method: 'POST',
    headers: buildAuthHeaders(config.token),
  })
  if (!res.ok && res.status !== 404) {
    throw new Error(await parseAgentError(res))
  }
}

export type AgentStreamEvent =
  | {
      type: 'run_start'
      runId: string
      title?: string
      isExec?: boolean
      noteId?: string
      projectId?: string
      envId?: string
      cwd: string
      shell: string
      shellLabel?: string
      startedAt: number
      steps?: Array<{ id: string; label: string; completesEnv?: string }>
    }
  | {
      type: 'step_start'
      runId: string
      stepId: string
      label: string
      command: string
      index: number
      total: number
      completesEnv?: string
    }
  | {
      type: 'output'
      runId: string
      stepId: string
      stream: 'stdout' | 'stderr'
      data: string
    }
  | {
      type: 'step_end'
      runId: string
      stepId: string
      exitCode: number
      durationMs: number
      completesEnv?: string
    }
  | {
      type: 'run_end'
      runId: string
      ok: boolean
      exitCode: number
      aborted: boolean
      timedOut?: boolean
      error?: string
      completedEnvs: string[]
      durationMs: number
    }

export const DEFAULT_BUILD_AGENT_CONFIG: BuildAgentConfig = {
  noteId: DEFAULT_BUILD_NOTE_ID,
  agentUrl: 'http://127.0.0.1:17420',
  token: '',
  workspaceRoot: '',
  shell: 'auto',
  versionStrategy: 'bump-then-build',
  pathOverrides: {},
  buildkitPlain: true,
}

export function getBuildToolStorageKey(userId?: string | null): string {
  const clean = (userId || '').trim()
  return clean ? `${CONFIG_STORAGE_KEY}:${clean}` : CONFIG_STORAGE_KEY
}

export function loadBuildToolStore(userId?: string | null): BuildToolStoreState {
  const scopedKey = getBuildToolStorageKey(userId)
  try {
    const raw = localStorage.getItem(scopedKey)
    if (raw) {
      return normalizeBuildStoreState(JSON.parse(raw))
    }
    // One-time migration from legacy unscoped key so existing users keep their paths
    if (scopedKey !== CONFIG_STORAGE_KEY) {
      const legacy = localStorage.getItem(CONFIG_STORAGE_KEY)
      if (legacy) {
        const migrated = normalizeBuildStoreState(JSON.parse(legacy))
        localStorage.setItem(scopedKey, JSON.stringify(migrated))
        return migrated
      }
    }
    return normalizeBuildStoreState(null)
  } catch {
    return normalizeBuildStoreState(null)
  }
}

export function saveBuildToolStore(state: BuildToolStoreState, userId?: string | null): void {
  const scopedKey = getBuildToolStorageKey(userId)
  try {
    localStorage.setItem(scopedKey, JSON.stringify(state))
  } catch {
    // ignore storage quota / private mode
  }
}

export async function checkAgentHealth(config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>): Promise<AgentHealthResponse> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/health`
  const { signal, cleanup } = createTimeoutSignal(3500)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildAuthHeaders(config.token),
      signal,
    })
    if (!res.ok) {
      const msg = await parseAgentError(res)
      const err = new Error(msg) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    return (await res.json()) as AgentHealthResponse
  } finally {
    cleanup()
  }
}

export async function autoPairAgent(
  agentUrl: string,
): Promise<AgentHealthResponse & { token: string }> {
  const url = `${normalizeAgentUrl(agentUrl)}/api/pair`
  const userJwt = getAuthToken() || ''
  const cloudApiBase = getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : '')
  const { signal, cleanup } = createTimeoutSignal(15000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Tool-Note-Pair': '1',
        ...(userJwt ? { 'X-Tool-Note-User-Jwt': userJwt } : {}),
      },
      body: JSON.stringify({
        cloudApiBase,
        ...(userJwt ? { userJwt } : {}),
      }),
      signal,
    })
    if (!res.ok) {
      const msg = await parseAgentError(res)
      const err = new Error(msg) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    const data = (await res.json()) as AgentHealthResponse & { token?: string }
    if (!data.token) {
      throw new Error('Agent không trả về token ghép nối.')
    }
    return { ...data, token: data.token }
  } finally {
    cleanup()
  }
}

export async function connectOrAutoPairAgent(
  profile: Pick<BuildMachineProfile, 'agentUrl' | 'token'>,
): Promise<{ health: AgentHealthResponse; pairedToken?: string }> {
  if (profile.token.trim()) {
    try {
      const health = await checkAgentHealth(profile)
      return { health }
    } catch (err) {
      const status = (err as { status?: number } | null)?.status
      if (status !== 401) {
        throw err
      }
      // Token rotated or belongs to another machine -> try 1-click auto-pair
    }
  }
  const paired = await autoPairAgent(profile.agentUrl)
  const { token, ...health } = paired
  return { health, pairedToken: token }
}

export function triggerLocalAgentProtocol(): void {
  const link = document.createElement('a')
  link.href = 'toolnote-agent://start'
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  window.setTimeout(() => link.remove(), 500)
}

function triggerFileDownload(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function downloadWindowsOneClickInstaller(): Promise<void> {
  triggerFileDownload(
    buildWindowsInstallerBatContent(),
    'install-tool-build-agent.bat',
    'text/plain;charset=utf-8',
  )
}

export async function downloadUnixOneClickInstaller(): Promise<void> {
  triggerFileDownload(
    buildUnixInstallerShContent(),
    'install-tool-build-agent.sh',
    'text/x-shellscript;charset=utf-8',
  )
}

export async function checkWorkspacePaths(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token' | 'workspaceRoot'>,
  relPaths: string[],
  opts?: { scanDirs?: boolean; maxDepth?: number; maxDirs?: number },
): Promise<CheckPathsResponse> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/check-paths`
  const res = await fetch(url, {
    method: 'POST',
    headers: buildAuthHeaders(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      workspaceRoot: config.workspaceRoot,
      paths: relPaths,
      ...(opts?.scanDirs ? { scanDirs: true, maxDepth: opts.maxDepth ?? 3, maxDirs: opts.maxDirs ?? 200 } : {}),
    }),
  })
  if (!res.ok) {
    throw new Error(await parseAgentError(res))
  }
  return (await res.json()) as CheckPathsResponse
}

async function streamAgentNdjson(
  url: string,
  token: string,
  body: Record<string, unknown>,
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: buildAuthHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    throw new Error(await parseAgentError(res))
  }
  if (!res.body) {
    throw new Error('Agent response stream is empty.')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) continue
      try {
        const event = JSON.parse(line) as AgentStreamEvent
        onEvent(event)
      } catch {
        // ignore malformed chunk
      }
    }
  }

  const trailing = buffer.trim()
  if (trailing) {
    try {
      onEvent(JSON.parse(trailing) as AgentStreamEvent)
    } catch {
      // ignore trailing fragment
    }
  }
}

export async function startBuildRun(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token' | 'shell' | 'buildkitPlain'> & {
    envVars?: Record<string, string>
  },
  payload: {
    title?: string
    cwd: string
    allowHomeFallback?: boolean
    steps: BuildCommandStep[]
    maskedValues?: string[]
    templateNoteId?: string
    projectId?: string
    envId?: string
  },
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const env: Record<string, string> = { ...(config.envVars ?? {}) }
  if (config.buildkitPlain) {
    env.BUILDKIT_PROGRESS = 'plain'
  }
  await streamAgentNdjson(
    `${normalizeAgentUrl(config.agentUrl)}/api/runs`,
    config.token,
    {
      originClientId: CLIENT_TAB_ID,
      ...(payload.title ? { title: payload.title } : {}),
      ...(payload.templateNoteId ? { templateNoteId: payload.templateNoteId } : {}),
      ...(payload.projectId ? { projectId: payload.projectId } : {}),
      ...(payload.envId ? { envId: payload.envId } : {}),
      cwd: payload.cwd,
      shell: config.shell || 'auto',
      allowHomeFallback: Boolean(payload.allowHomeFallback),
      env,
      maskedValues: payload.maskedValues,
      steps: payload.steps,
    },
    onEvent,
    signal,
  )
}

export async function execLocalCommand(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token' | 'shell' | 'buildkitPlain'> & {
    envVars?: Record<string, string>
  },
  payload: { title?: string; cwd: string; command: string; maskedValues?: string[] },
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const env: Record<string, string> = { ...(config.envVars ?? {}) }
  if (config.buildkitPlain) {
    env.BUILDKIT_PROGRESS = 'plain'
  }
  await streamAgentNdjson(
    `${normalizeAgentUrl(config.agentUrl)}/api/exec`,
    config.token,
    {
      originClientId: CLIENT_TAB_ID,
      ...(payload.title ? { title: payload.title } : {}),
      cwd: payload.cwd,
      shell: config.shell || 'auto',
      env,
      maskedValues: payload.maskedValues,
      command: payload.command,
    },
    onEvent,
    signal,
  )
}

export async function stopBuildRun(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  runId: string,
): Promise<void> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/runs/${encodeURIComponent(runId)}/stop`
  const res = await fetch(url, {
    method: 'POST',
    headers: buildAuthHeaders(config.token),
  })
  if (!res.ok && res.status !== 404) {
    throw new Error(await parseAgentError(res))
  }
}

export function stopLocalBuildRunKeepalive(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  runId: string,
): void {
  if (!runId) return
  try {
    const url = `${normalizeAgentUrl(config.agentUrl)}/api/runs/${encodeURIComponent(runId)}/stop`
    void fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(config.token),
      keepalive: true,
    }).catch(() => undefined)
  } catch {
    // best-effort stop on pagehide
  }
}

export async function fetchLocalAgentRuns(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
): Promise<{
  runs: Array<{
    runId: string
    title: string
    cwd: string
    shell: string
    isExec: boolean
    status: 'running' | 'success' | 'error' | 'aborted'
    active: boolean
    startedAt: number
    durationMs: number | null
    lineCount: number
    updatedAt: number
  }>
  activeRuns: number
  activeBuilds: number
  activeBuildRunId: string | null
  activeBuildRunIds?: string[]
}> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/runs`
  const { signal, cleanup } = createTimeoutSignal(4000)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildAuthHeaders(config.token),
      signal,
    })
    if (!res.ok) {
      throw new Error(await parseAgentError(res))
    }
    return (await res.json()) as {
      runs: Array<{
        runId: string
        title: string
        cwd: string
        shell: string
        isExec: boolean
        status: 'running' | 'success' | 'error' | 'aborted'
        active: boolean
        startedAt: number
        durationMs: number | null
        lineCount: number
        updatedAt: number
      }>
      activeRuns: number
      activeBuilds: number
      activeBuildRunId: string | null
      activeBuildRunIds?: string[]
    }
  } finally {
    cleanup()
  }
}
