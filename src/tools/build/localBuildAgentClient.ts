import {
  buildUnixInstallCommand,
  buildUnixInstallerShContent,
  buildWindowsInstallCommand,
  buildWindowsInstallerBatContent,
  resolveAgentScriptUrl,
  resolveInstallerOrigin,
} from './agentInstallerScripts'
import { ApiError, getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import { getNote, updateNote } from '@/tools/notes/services/noteService'
import {
  DEFAULT_BUILD_NOTE_ID,
  extractNoteEnvVars,
  patchNoteEnvVars,
  type BuildCommandStep,
  type VersionBumpStrategy,
} from './buildNoteParser'
import {
  parseStructuredTemplateJson,
  patchSchemaVariables,
  resolveTemplateVariablesMap,
  serializeBuildTemplateSchema,
} from './buildTemplateSchema'
import {
  computeMonotonicVersionPatch,
  extractAgentVersionFromSource,
  runOptimisticEnvUpdateWithRetry,
} from './buildSyncEngine'
import {
  normalizeBuildStoreState,
  type BuildMachineProfile,
  type BuildToolStoreState,
  type K8sEnvConfig,
} from './buildProfiles'
import { splitImageRef, type K8sDiscoveredImage } from './k8sVersionCheck'
import type { ScannedWorkspaceDir } from './workspacePathAi'

function compareDottedVersionTags(a: string, b: string): number | null {
  const left = a.trim().replace(/^v/i, '')
  const right = b.trim().replace(/^v/i, '')
  if (!/^\d+(?:\.\d+)*$/.test(left) || !/^\d+(?:\.\d+)*$/.test(right)) return null
  const pa = left.split('.').map((n) => Number.parseInt(n, 10))
  const pb = right.split('.').map((n) => Number.parseInt(n, 10))
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na > nb) return 1
    if (na < nb) return -1
  }
  return 0
}

function classifyBrowserK8sSync(currentImage: string, targetImage: string): 'already-synced' | 'cluster-ahead' | 'patch' | 'repo-mismatch' {
  const curRef = splitImageRef(currentImage)
  const tgtRef = splitImageRef(targetImage)
  if (!tgtRef) return 'repo-mismatch'
  if (curRef?.repo && tgtRef.repo && curRef.repo.toLowerCase() !== tgtRef.repo.toLowerCase()) return 'repo-mismatch'
  if (curRef && curRef.image === tgtRef.image) return 'already-synced'
  if (curRef?.tag && tgtRef.tag) {
    const cmp = compareDottedVersionTags(curRef.tag, tgtRef.tag)
    if (cmp === 0) return 'already-synced'
    if (cmp !== null && cmp > 0) return 'cluster-ahead'
  }
  return 'patch'
}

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

export interface K8sCollectResponse {
  ok: boolean
  detectedSourceType: 'kubeconfig' | 'manifest' | 'web-api' | 'web-file'
  transport?: 'direct-api' | 'kubectl' | 'manifest' | 'web-api' | 'web-file'
  resolvedPath: string
  contexts?: string[]
  images: K8sDiscoveredImage[]
}

export interface K8sSetImageRequest {
  workload: string
  namespace?: string
  container?: string
  image: string
}

export interface K8sSetImageResponse {
  ok: boolean
  alreadySynced?: boolean
  syncState?: 'updated' | 'already-synced' | 'cluster-ahead'
  transport: string
  workload: string
  namespace: string
  container: string
  image: string
}

export function isMobileOrTauriAndroid(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
}

export async function fetchLatestAgentVersion(origin?: string): Promise<string | null> {
  const scriptUrl = resolveAgentScriptUrl(origin)
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(scriptUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!res.ok) return null
    const text = await res.text()
    return extractAgentVersionFromSource(text)
  } catch {
    return null
  } finally {
    window.clearTimeout(timeout)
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

export function loadBuildAgentConfig(): BuildAgentConfig {
  const store = loadBuildToolStore()
  const active: BuildMachineProfile =
    store.profiles.find((p) => p.id === store.activeProfileId) ?? store.profiles[0]
  return {
    noteId: store.noteId,
    agentUrl: active.agentUrl,
    token: active.token,
    workspaceRoot: active.workspaceRoot,
    shell: active.shell,
    versionStrategy: store.versionStrategy,
    pathOverrides: active.pathOverrides,
    buildkitPlain: active.buildkitPlain,
  }
}

export function saveBuildAgentConfig(config: BuildAgentConfig): void {
  const store = loadBuildToolStore()
  const updatedProfiles = store.profiles.map((p) =>
    p.id === store.activeProfileId
      ? {
          ...p,
          agentUrl: config.agentUrl,
          token: config.token,
          workspaceRoot: config.workspaceRoot,
          shell: config.shell,
          pathOverrides: config.pathOverrides,
          buildkitPlain: config.buildkitPlain,
          updatedAt: Date.now(),
        }
      : p,
  )
  saveBuildToolStore({
    ...store,
    noteId: config.noteId,
    versionStrategy: config.versionStrategy,
    profiles: updatedProfiles,
  })
}

function normalizeAgentUrl(agentUrl: string): string {
  return (agentUrl || DEFAULT_BUILD_AGENT_CONFIG.agentUrl).trim().replace(/\/+$/, '')
}

function buildAuthHeaders(token: string, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = { ...(extra ?? {}) }
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`
  }
  return headers
}

async function parseAgentError(res: Response): Promise<string> {
  try {
    const text = await res.text()
    if (!text) return `Agent error (${res.status})`
    const parsed = JSON.parse(text) as { error?: string; message?: string }
    return parsed.error || parsed.message || text
  } catch {
    return `Agent error (${res.status})`
  }
}

export async function checkAgentHealth(config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>): Promise<AgentHealthResponse> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/health`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 3500)
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildAuthHeaders(config.token),
      signal: controller.signal,
    })
    if (!res.ok) {
      const msg = await parseAgentError(res)
      const err = new Error(msg) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    return (await res.json()) as AgentHealthResponse
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function autoPairAgent(
  agentUrl: string,
): Promise<AgentHealthResponse & { token: string }> {
  const url = `${normalizeAgentUrl(agentUrl)}/api/pair`
  const userJwt = getAuthToken() || ''
  const cloudApiBase = getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : '')
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 15000)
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
      signal: controller.signal,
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
    window.clearTimeout(timeout)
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

export async function collectK8sImages(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  req: K8sEnvConfig,
): Promise<K8sCollectResponse> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/k8s/collect`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sourceType: req.sourceType,
        path: req.path,
        ...(req.context ? { context: req.context } : {}),
        ...(req.namespace ? { namespace: req.namespace } : {}),
        ...(req.fileContent ? { fileContent: req.fileContent } : {}),
        ...(req.fileName ? { fileName: req.fileName } : {}),
      }),
      signal: controller.signal,
    })
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(
          'Local Agent đang chạy phiên bản cũ (chưa có API /api/k8s/collect). Hãy vào tab Agent → tải & chạy lại "Cài 1-click Windows (.bat)" (hoặc khởi động lại node public/tool-build-agent.mjs) để cập nhật.',
        )
      }
      const errMsg = await parseAgentError(res)
      if (res.status === 400 && req.fileContent && !req.path && errMsg.includes('Thiếu đường dẫn')) {
        throw new Error(
          'Local Agent đang ở phiên bản cũ (chưa hỗ trợ đọc file kubeconfig lưu trực tiếp). Hãy cập nhật Agent lên v1.4.0 bằng file .bat 1-click.',
        )
      }
      throw new Error(errMsg)
    }
    return (await res.json()) as K8sCollectResponse
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function collectK8sImagesFromWebApi(req: K8sEnvConfig): Promise<K8sCollectResponse> {
  const baseUrl = req.path.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('URL K8s API phải bắt đầu bằng http:// hoặc https:// (vd: https://k8s-api.example.com:6443).')
  }
  const ns = (req.namespace || '').trim()
  const nsSegment = ns ? `namespaces/${encodeURIComponent(ns)}/` : ''
  const resources: Array<{ name: string; kind: string }> = [
    { name: 'deployments', kind: 'Deployment' },
    { name: 'statefulsets', kind: 'StatefulSet' },
    { name: 'daemonsets', kind: 'DaemonSet' },
  ]
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (req.token && req.token.trim()) {
    headers.Authorization = `Bearer ${req.token.trim()}`
  }

  const images: K8sDiscoveredImage[] = []
  const seen = new Set<string>()
  const errors: string[] = []
  let succeeded = 0
  let sawNetworkError = false

  const results = await Promise.allSettled(
    resources.map(async (r) => {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 15000)
      try {
        const res = await fetch(`${baseUrl}/apis/apps/v1/${nsSegment}${r.name}`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        })
        if (!res.ok) {
          const text = await res.text().catch(() => '')
          throw new Error(`HTTP ${res.status}: ${text.slice(0, 180)}`)
        }
        return (await res.json()) as {
          items?: Array<{
            kind?: string
            metadata?: { name?: string; namespace?: string }
            spec?: {
              template?: {
                spec?: {
                  containers?: Array<{ name?: string; image?: string }>
                  initContainers?: Array<{ name?: string; image?: string }>
                }
              }
            }
          }>
        }
      } catch (err) {
        if (err instanceof TypeError) sawNetworkError = true
        throw err
      } finally {
        window.clearTimeout(timer)
      }
    }),
  )

  results.forEach((result, idx) => {
    if (result.status !== 'fulfilled') {
      const msg = result.reason instanceof Error ? result.reason.message : String(result.reason)
      errors.push(`${resources[idx].name}: ${msg}`)
      return
    }
    succeeded += 1
    const items = Array.isArray(result.value?.items) ? result.value.items : []
    for (const item of items) {
      const kind = item.kind || resources[idx].kind
      const name = item.metadata?.name || ''
      const itemNs = item.metadata?.namespace || ns
      const workload = kind && name ? `${kind}/${name}` : name
      const spec = item.spec?.template?.spec
      const containers = [
        ...(Array.isArray(spec?.containers) ? spec.containers : []),
        ...(Array.isArray(spec?.initContainers) ? spec.initContainers : []),
      ]
      for (const c of containers) {
        if (!c.image) continue
        const ref = splitImageRef(c.image)
        if (!ref) continue
        const key = `${ref.image}|${workload}|${itemNs}|${c.name || ''}`
        if (seen.has(key)) continue
        seen.add(key)
        images.push({
          image: ref.image,
          repo: ref.repo,
          tag: ref.tag,
          ...(workload ? { workload } : {}),
          ...(itemNs ? { namespace: itemNs } : {}),
          ...(c.name ? { container: c.name } : {}),
        })
      }
    }
  })

  if (succeeded === 0) {
    if (sawNetworkError) {
      throw new Error(
        'Trình duyệt không thể gọi trực tiếp K8s API (bị chặn CORS, SSL tự ký hoặc mạng nội bộ VPN). Hãy chuyển sang chế độ Local Agent (tự chạy ẩn, không cần mở terminal).',
      )
    }
    throw new Error(`Không lấy được dữ liệu từ Web K8s API: ${errors.join('; ').slice(0, 360)}`)
  }

  return {
    ok: true,
    detectedSourceType: 'web-api',
    transport: 'web-api',
    resolvedPath: baseUrl,
    images,
  }
}

export async function updateK8sWorkloadImage(
  agentConfig: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  envCfg: K8sEnvConfig,
  target: K8sSetImageRequest,
): Promise<K8sSetImageResponse> {
  if (envCfg.sourceType === 'web-api') {
    const baseUrl = envCfg.path.trim().replace(/\/+$/, '')
    const parts = target.workload.trim().split('/')
    if (parts.length !== 2) {
      throw new Error(`Workload không hợp lệ: ${target.workload}`)
    }
    const rawKind = parts[0].toLowerCase()
    const name = parts[1].trim()
    const plural =
      rawKind === 'deployment' || rawKind === 'deployments' || rawKind === 'deploy'
        ? 'deployments'
        : rawKind === 'statefulset' || rawKind === 'statefulsets' || rawKind === 'sts'
          ? 'statefulsets'
          : rawKind === 'daemonset' || rawKind === 'daemonsets' || rawKind === 'ds'
            ? 'daemonsets'
            : ''
    if (!plural) {
      throw new Error(`Không hỗ trợ loại workload: ${parts[0]}`)
    }
    const ns = (target.namespace || envCfg.namespace || 'default').trim()
    const resourceUrl = `${baseUrl}/apis/apps/v1/namespaces/${encodeURIComponent(ns)}/${plural}/${encodeURIComponent(name)}`
    const authHeaders: Record<string, string> = { Accept: 'application/json' }
    if (envCfg.token && envCfg.token.trim()) {
      authHeaders.Authorization = `Bearer ${envCfg.token.trim()}`
    }

    let containerName = (target.container || '').trim()
    const webController = new AbortController()
    const webTimer = window.setTimeout(() => webController.abort(), 15000)
    try {
      const getRes = await fetch(resourceUrl, {
        method: 'GET',
        headers: authHeaders,
        signal: webController.signal,
      })
      if (!getRes.ok) {
        throw new Error(`HTTP ${getRes.status} khi đọc ${target.workload}`)
      }
      const existing = (await getRes.json()) as {
        spec?: {
          template?: {
            spec?: {
              containers?: Array<{ name?: string; image?: string }>
              initContainers?: Array<{ name?: string; image?: string }>
            }
          }
        }
      }
      const containers = Array.isArray(existing?.spec?.template?.spec?.containers)
        ? existing.spec!.template!.spec!.containers!
        : []
      const initContainers = Array.isArray(existing?.spec?.template?.spec?.initContainers)
        ? existing.spec!.template!.spec!.initContainers!
        : []

      let listKey: 'containers' | 'initContainers' = 'containers'
      let containerIdx = -1
      if (containerName) {
        containerIdx = containers.findIndex((c) => c?.name === containerName)
        if (containerIdx < 0) {
          containerIdx = initContainers.findIndex((c) => c?.name === containerName)
          if (containerIdx >= 0) listKey = 'initContainers'
        }
        if (containerIdx < 0) {
          throw new Error(`Không tìm thấy container "${containerName}" trong ${target.workload} — huỷ để bảo toàn cấu trúc pod.`)
        }
      } else if (containers.length === 1) {
        containerIdx = 0
      } else if (containers.length > 1) {
        throw new Error(`${target.workload} có ${containers.length} container. Hãy chỉ định rõ tên container để không sửa nhầm sidecar.`)
      } else {
        throw new Error(`Không tìm thấy container trong ${target.workload}`)
      }

      const found = (listKey === 'initContainers' ? initContainers : containers)[containerIdx]
      containerName = String(found.name || '')
      const currentImage = typeof found.image === 'string' ? found.image : ''
      const outcome = classifyBrowserK8sSync(currentImage, target.image)
      if (outcome === 'repo-mismatch') {
        const currentRef = splitImageRef(currentImage)
        const newRef = splitImageRef(target.image)
        throw new Error(`Chỉ cho phép đổi tag/version cùng repository (hiện tại: ${currentRef?.repo || currentImage}, mới: ${newRef?.repo || target.image}).`)
      }
      if (outcome === 'already-synced' || outcome === 'cluster-ahead') {
        return {
          ok: true,
          alreadySynced: true,
          syncState: outcome,
          transport: 'web-api',
          workload: target.workload,
          namespace: target.namespace || 'default',
          container: containerName,
          image: currentImage,
        }
      }

      const patchRes = await fetch(resourceUrl, {
        method: 'PATCH',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json-patch+json',
        },
        body: JSON.stringify([
          { op: 'test', path: `/spec/template/spec/${listKey}/${containerIdx}/name`, value: containerName },
          { op: 'test', path: `/spec/template/spec/${listKey}/${containerIdx}/image`, value: currentImage },
          { op: 'replace', path: `/spec/template/spec/${listKey}/${containerIdx}/image`, value: target.image },
        ]),
        signal: webController.signal,
      })
      if (!patchRes.ok) {
        if (patchRes.status === 409 || patchRes.status === 422) {
          const retryGet = await fetch(resourceUrl, {
            method: 'GET',
            headers: authHeaders,
            signal: webController.signal,
          })
          if (retryGet.ok) {
            const retryObj = (await retryGet.json()) as {
              spec?: { template?: { spec?: { containers?: Array<{ name?: string; image?: string }>; initContainers?: Array<{ name?: string; image?: string }> } } }
            }
            const retryList = listKey === 'initContainers' ? retryObj?.spec?.template?.spec?.initContainers : retryObj?.spec?.template?.spec?.containers
            const retryMatch = Array.isArray(retryList) ? retryList.find((c) => c?.name === containerName) : undefined
            const latestImage = typeof retryMatch?.image === 'string' ? retryMatch.image : ''
            const retryOutcome = classifyBrowserK8sSync(latestImage, target.image)
            if (retryOutcome === 'already-synced' || retryOutcome === 'cluster-ahead') {
              return {
                ok: true,
                alreadySynced: true,
                syncState: retryOutcome,
                transport: 'web-api',
                workload: target.workload,
                namespace: target.namespace || 'default',
                container: containerName,
                image: latestImage,
              }
            }
          }
        }
        const text = await patchRes.text().catch(() => '')
        throw new Error(`K8s PATCH HTTP ${patchRes.status}: ${text.slice(0, 200)}`)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('K8s API timeout sau 15s — kiểm tra lại mạng/VPN rồi thử lại.')
      }
      if (err instanceof TypeError) {
        throw new Error(
          'Trình duyệt không thể PATCH trực tiếp K8s API (CORS/SSL tự ký/VPN). Hãy chuyển sang Local Agent.',
        )
      }
      throw err
    } finally {
      window.clearTimeout(webTimer)
    }

    return {
      ok: true,
      transport: 'web-api',
      workload: target.workload,
      namespace: ns,
      container: containerName,
      image: target.image,
    }
  }

  const url = `${normalizeAgentUrl(agentConfig.agentUrl)}/api/k8s/set-image`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(agentConfig.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        path: envCfg.path,
        ...(envCfg.fileContent ? { fileContent: envCfg.fileContent } : {}),
        ...(envCfg.fileName ? { fileName: envCfg.fileName } : {}),
        context: envCfg.context,
        namespace: target.namespace || envCfg.namespace,
        workload: target.workload,
        container: target.container,
        image: target.image,
      }),
      signal: controller.signal,
    })
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(
          'Local Agent đang chạy phiên bản cũ (chưa có API /api/k8s/set-image). Hãy cập nhật Agent lên v1.4.0.',
        )
      }
      const errMsg = await parseAgentError(res)
      if (res.status === 400 && envCfg.fileContent && !envCfg.path && errMsg.includes('Thiếu đường dẫn')) {
        throw new Error(
          'Local Agent đang ở phiên bản cũ (chưa hỗ trợ cập nhật từ file kubeconfig lưu trực tiếp). Hãy cập nhật Agent lên v1.4.0.',
        )
      }
      throw new Error(errMsg)
    }
    return (await res.json()) as K8sSetImageResponse
  } finally {
    window.clearTimeout(timeout)
  }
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

export async function updateNoteEnvVarsSafely(
  noteId: string,
  updates: Record<string, string>,
  editorEmail: string | null,
  options?: { forceRevert?: boolean; monotonic?: boolean; reason?: string; maxAttempts?: number },
): Promise<{
  updatedAt: number | null
  changedCount: number
  content: string
  linkedSynced?: boolean
  skippedAlreadyAtOrAhead?: string[]
}> {
  const effectiveReason = options?.forceRevert ? 'revert' : (options?.reason ?? 'build-env-updated')
  const isConflictError = (err: unknown) => err instanceof ApiError && err.status === 409

  const extractHtmlVarsMap = (html: string): Record<string, string> => {
    const map: Record<string, string> = {}
    for (const v of extractNoteEnvVars(html)) {
      map[v.key] = v.value
    }
    return map
  }

  const attempt = async () => {
    const fresh = await getNote(noteId, { bypassCache: true })
    if (!fresh) {
      throw new Error('Không tìm thấy template để cập nhật version.')
    }
    const structured = parseStructuredTemplateJson(fresh.content || '')
    if (structured) {
      const serverVars = resolveTemplateVariablesMap(structured)
      const { patch, skippedAlreadyAtOrAhead } =
        options?.monotonic && !options?.forceRevert
          ? computeMonotonicVersionPatch({
              serverVars,
              plannedUpdates: updates,
              forceRevert: false,
            })
          : { patch: updates, skippedAlreadyAtOrAhead: [] }
      if (Object.keys(patch).length === 0) {
        return {
          updatedAt: fresh.updatedAt ?? null,
          changedCount: 0,
          content: fresh.content || '',
          linkedSynced: false,
          skippedAlreadyAtOrAhead,
        }
      }
      const patchedSchema = patchSchemaVariables(structured, patch)
      if (patchedSchema.changedCount === 0) {
        return {
          updatedAt: fresh.updatedAt ?? null,
          changedCount: 0,
          content: fresh.content || '',
          linkedSynced: false,
          skippedAlreadyAtOrAhead,
        }
      }
      const nextContent = serializeBuildTemplateSchema(patchedSchema.schema)
      const saved = await updateNote(
        noteId,
        {
          content: nextContent,
          lastEditedBy: editorEmail,
        },
        {
          expectedUpdatedAt: fresh.updatedAt ?? undefined,
          notifyBuildTemplate: true,
          reason: effectiveReason,
        },
      )

      // Best-effort sync back to linked manual Note so copy-paste Note stays up to date!
      let linkedSynced = false
      const linkedNoteId = patchedSchema.schema.linkedNoteId
      if (linkedNoteId && linkedNoteId !== noteId) {
        try {
          linkedSynced = await runOptimisticEnvUpdateWithRetry(
            async () => {
              const linkedNote = await getNote(linkedNoteId, { bypassCache: true })
              if (!linkedNote) return false
              const linkedContent = linkedNote.content || ''
              const linkedPatch =
                options?.monotonic && !options?.forceRevert
                  ? computeMonotonicVersionPatch({
                      serverVars: extractHtmlVarsMap(linkedContent),
                      plannedUpdates: patch,
                      forceRevert: false,
                    }).patch
                  : patch
              if (Object.keys(linkedPatch).length === 0) return false
              const linkedPatched = patchNoteEnvVars(linkedContent, linkedPatch)
              if (linkedPatched.changedCount === 0) return false
              await updateNote(
                linkedNoteId,
                { content: linkedPatched.html, lastEditedBy: editorEmail },
                {
                  expectedUpdatedAt: linkedNote.updatedAt ?? undefined,
                  notifyBuildTemplate: true,
                  reason: effectiveReason,
                },
              )
              return true
            },
            { maxAttempts: 3, isConflict: isConflictError },
          )
        } catch {
          // ignore linked note failure (e.g. read-only or removed)
        }
      }

      return {
        updatedAt: saved?.updatedAt ?? Date.now(),
        changedCount: patchedSchema.changedCount,
        content: saved?.content ?? nextContent,
        linkedSynced,
        skippedAlreadyAtOrAhead,
      }
    }

    // Legacy HTML note path
    const htmlContent = fresh.content || ''
    const { patch, skippedAlreadyAtOrAhead } =
      options?.monotonic && !options?.forceRevert
        ? computeMonotonicVersionPatch({
            serverVars: extractHtmlVarsMap(htmlContent),
            plannedUpdates: updates,
            forceRevert: false,
          })
        : { patch: updates, skippedAlreadyAtOrAhead: [] }
    if (Object.keys(patch).length === 0) {
      return {
        updatedAt: fresh.updatedAt ?? null,
        changedCount: 0,
        content: htmlContent,
        skippedAlreadyAtOrAhead,
      }
    }
    const patched = patchNoteEnvVars(htmlContent, patch)
    if (patched.changedCount === 0) {
      return {
        updatedAt: fresh.updatedAt ?? null,
        changedCount: 0,
        content: htmlContent,
        skippedAlreadyAtOrAhead,
      }
    }
    const saved = await updateNote(
      noteId,
      {
        content: patched.html,
        lastEditedBy: editorEmail,
      },
      {
        expectedUpdatedAt: fresh.updatedAt ?? undefined,
        notifyBuildTemplate: true,
        reason: effectiveReason,
      },
    )
    return {
      updatedAt: saved?.updatedAt ?? Date.now(),
      changedCount: patched.changedCount,
      content: saved?.content ?? patched.html,
      skippedAlreadyAtOrAhead,
    }
  }

  return await runOptimisticEnvUpdateWithRetry(attempt, {
    maxAttempts: options?.maxAttempts ?? 5,
    isConflict: isConflictError,
  })
}

export async function revertNoteEnvVarSafely(
  noteId: string,
  varKey: string,
  previousValue: string,
  editorEmail: string | null,
): Promise<{ updatedAt: number | null; changedCount: number; content: string; linkedSynced?: boolean }> {
  return updateNoteEnvVarsSafely(
    noteId,
    { [varKey]: previousValue },
    editorEmail,
    { forceRevert: true, monotonic: false },
  )
}
