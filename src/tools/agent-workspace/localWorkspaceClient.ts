import {
  connectOrAutoPairAgent,
  getActiveProfile,
  isMobileOrTauriAndroid,
  loadBuildToolStore,
  startBuildRun,
  type AgentHealthResponse,
  type BuildMachineProfile,
} from '@/tools/build/localBuildAgentClient'

export const LOCAL_WORKSPACE_URL = 'http://127.0.0.1:17421'
export const EXPECTED_LOCAL_AGENT_VERSION = 'm6.2'
const LOCAL_TOKEN_PREFIX = 'faro_workspace_local_token_v1:'

export type ProviderKind = 'codex-stdio' | 'claude-cli' | 'gemini-cli' | 'generic-cli' | 'sim'
import type { WorkspaceMode } from './workspaceModes'

export interface LocalProviderConfig {
  id: string
  kind: ProviderKind
  cmd: string
  args: string[]
  readArgs: string[]
  writeArgs: string[]
  timeoutSec: number
  stdin: boolean
  supportsWrite: boolean
  builtin?: boolean
  ready?: boolean
}

export interface LocalPresetConfig {
  id: string
  cmd: string
  args: string[]
  timeoutSec: number
}

export interface LocalBindingStatus {
  id: string
  alias: string
  root: string
  head: string
  currentHead: string | null
  branch?: string
  headStale: boolean
  dirtyCount: number
  isSubmodule?: boolean
  hasSubmodules?: boolean
  submoduleCount?: number
  allowWrite: boolean
  pendingSync?: boolean
  workspaceMode?: WorkspaceMode
  presets: string[]
  repoValid: boolean
}

export interface LocalWorktreeInfo {
  runId: string
  alias: string
  root: string
  workDir: string
  branch: string
  exists: boolean
  createdAt: number
}

export interface LocalCloudStatus {
  paired: boolean
  connected: boolean
  revoked: boolean
  origin: string | null
  machineId: string | null
  uid: string | null
}

export interface LocalOfflineQueueStatus {
  pendingOutbox: number
  pendingRunRpcs: number
  pendingCount: number
  capabilitiesDirty: boolean
  lastSyncedAt: number | null
  lastSyncError: string | null
}

export interface LocalWorkspaceStatus {
  agentVersion: string
  platform: string
  hostname: string
  homeDir: string
  cloud: LocalCloudStatus
  providers: LocalProviderConfig[]
  presets: LocalPresetConfig[]
  bindings: LocalBindingStatus[]
  worktrees?: LocalWorktreeInfo[]
  cachedSkills?: Record<string, string>
  offlineQueue?: LocalOfflineQueueStatus
}

export interface LocalPingResult {
  ok: boolean
  service: string
  agentVersion: string
  paired: boolean
}

export interface BrowseDirEntry {
  name: string
  path: string
  isGitRepo: boolean
  isSubmodule?: boolean
  hasSubmodules?: boolean
}

export interface BrowseDirResponse {
  currentPath: string
  parentPath: string | null
  currentIsGitRepo?: boolean
  currentIsSubmodule?: boolean
  currentHasSubmodules?: boolean
  gitTopLevel?: string | null
  entries: BrowseDirEntry[]
}

export type PickDirResponse =
  | { cancelled: true; path: '' }
  | {
      cancelled: false
      path: string
      name: string
      isGitRepo: boolean
      isSubmodule: boolean
      hasSubmodules: boolean
      gitTopLevel: string | null
    }

export interface ProviderTestResult {
  ok: boolean
  ready: boolean
  exitCode: number
  versionOutput: string
}

export interface LocalRunArtifactItem {
  file: string
  stepId: string
  role: string
  mode: string
  provider: string
  attempt: number
  ok: boolean
  exitCode: number | null
  content: string
  stderr: string
  finishedAt: number
}

export interface LocalRunArtifactsResponse {
  runId: string
  artifacts: LocalRunArtifactItem[]
  patches: string[]
  worktree: { branch: string; exists: boolean } | null
}

export interface LocalLiveChunk {
  seq: number
  ts: number
  stream: 'stdout' | 'stderr' | 'system'
  text: string
}

export interface LocalRunLiveResponse {
  runId: string
  active: boolean
  stepId: string
  role: string
  mode: string
  provider: string
  attempt: number
  startedAt: number
  nextSeq: number
  reset: boolean
  truncated: boolean
  chunks: LocalLiveChunk[]
}

export interface LocalDiffFileItem {
  path: string
  op: 'add' | 'modify' | 'delete'
  additions: number
  deletions: number
  diff: string
}

export interface LocalRunDiffResponse {
  runId: string
  checkpointId: string | null
  baseCommit: string
  workspaceMode: WorkspaceMode
  stats: { changedFiles: number; additions: number; deletions: number }
  truncated: boolean
  files: LocalDiffFileItem[]
}

export type LocalGitActionKind = 'rollback-c0' | 'apply-patch' | 'merge-worktree' | 'commit-scoped'

export interface LocalGitActionPayload {
  runId: string
  action: LocalGitActionKind
  dryRun?: boolean
  force?: boolean
  strategy?: 'squash' | 'merge'
  cleanupWorktree?: boolean
  message?: string
}

export interface LocalGitActionResponse {
  ok: boolean
  dryRun?: boolean
  needsForce?: boolean
  action: LocalGitActionKind
  branch?: string
  sourceBranch?: string
  targetBranch?: string
  strategy?: 'squash' | 'merge'
  patchFile?: string
  commit?: string
  clean?: boolean
  restoredCount?: number
  filesCount?: number
  files?: Array<{ path: string; op?: string }>
  modifiedExternally?: string[]
  message?: string
  error?: string
}

export interface SyncSkillPayloadItem {
  slug: string
  sha256: string
  content: string
}

export { isMobileOrTauriAndroid }

function tokenKey(uid: string | null | undefined): string {
  return `${LOCAL_TOKEN_PREFIX}${(uid || 'anon').trim()}`
}

export function getSavedLocalToken(uid: string | null | undefined): string {
  try {
    return localStorage.getItem(tokenKey(uid)) || ''
  } catch {
    return ''
  }
}

function saveLocalToken(uid: string | null | undefined, token: string): void {
  try {
    localStorage.setItem(tokenKey(uid), token)
  } catch {
    // ignore storage quota / private mode
  }
}

export function clearSavedLocalToken(uid: string | null | undefined): void {
  try {
    localStorage.removeItem(tokenKey(uid))
  } catch {
    // ignore storage errors
  }
}

async function localFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST'
    token?: string
    body?: object
    timeoutMs?: number
  } = {},
): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000)
  try {
    const res = await fetch(`${LOCAL_WORKSPACE_URL}${path}`, {
      method: options.method ?? (options.body ? 'POST' : 'GET'),
      headers: {
        'X-Faro-Workspace-Local': '1',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string } & T
    if (!res.ok) {
      const err = new Error(data.error || `Local Agent HTTP ${res.status}`) as Error & { status?: number }
      err.status = res.status
      throw err
    }
    return data
  } finally {
    window.clearTimeout(timer)
  }
}

export async function pingLocalWorkspace(timeoutMs = 1800): Promise<LocalPingResult | null> {
  try {
    const res = await localFetch<LocalPingResult>('/local/ping', { method: 'GET', timeoutMs })
    return res?.ok && res.service === 'faro-workspace-agent' ? res : null
  } catch {
    return null
  }
}

export async function connectLocalWorkspace(
  uid: string | null | undefined,
  cloudOrigin: string,
  userJwt: string,
): Promise<{ localToken: string; status: LocalWorkspaceStatus }> {
  const cached = getSavedLocalToken(uid)
  if (cached) {
    try {
      const status = await localFetch<LocalWorkspaceStatus>('/local/status', {
        method: 'GET',
        token: cached,
        timeoutMs: 5000,
      })
      return { localToken: cached, status }
    } catch (err) {
      if ((err as { status?: number })?.status !== 401) throw err
      clearSavedLocalToken(uid)
    }
  }
  const session = await localFetch<{ ok: boolean; localToken: string; status: LocalWorkspaceStatus }>(
    '/local/session',
    {
      method: 'POST',
      body: { cloudOrigin, userJwt },
      timeoutMs: 12_000,
    },
  )
  saveLocalToken(uid, session.localToken)
  return { localToken: session.localToken, status: session.status }
}

export function getLocalStatus(token: string): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/status', { method: 'GET', token, timeoutMs: 8000 })
}

export function triggerLocalCloudSync(token: string): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/sync', { body: {}, token, timeoutMs: 15_000 })
}

export async function wakeLocalAgentSync(uid: string | null | undefined): Promise<void> {
  if (typeof window === 'undefined' || isMobileOrTauriAndroid()) return
  const token = getSavedLocalToken(uid)
  if (!token) return
  try {
    await triggerLocalCloudSync(token)
  } catch {
    /* non-blocking: local daemon may be stopped or on another PC */
  }
}

export function pairLocalToCloud(
  token: string,
  payload: { cloudOrigin: string; code: string; uid: string | null },
): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/cloud-pair', { body: payload, token, timeoutMs: 15_000 })
}

export function unpairLocalFromCloud(token: string): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/cloud-unpair', { body: {}, token })
}

export function browseLocalDirs(token: string, path?: string): Promise<BrowseDirResponse> {
  return localFetch('/local/fs/browse', { body: { path: path || '' }, token })
}

export function pickLocalDir(token: string, initialPath?: string): Promise<PickDirResponse> {
  return localFetch('/local/fs/pick', {
    body: { initialPath: initialPath || '' },
    token,
    timeoutMs: 185_000,
  })
}

export function saveLocalBinding(
  token: string,
  payload: { alias: string; root: string; presets: string[]; allowWrite: boolean; workspaceMode?: WorkspaceMode },
): Promise<{ bindingId: string; queuedOffline?: boolean; status: LocalWorkspaceStatus }> {
  return localFetch('/local/bindings', { body: payload, token, timeoutMs: 20_000 })
}

export function removeLocalWorktree(
  token: string,
  payload: { runId: string; deleteBranch?: boolean },
): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/worktrees/remove', { body: payload, token, timeoutMs: 15_000 })
}

export function getLocalRunArtifacts(
  token: string,
  runId: string,
): Promise<LocalRunArtifactsResponse> {
  return localFetch('/local/runs/artifacts', { body: { runId }, token, timeoutMs: 10_000 })
}

export function getLocalRunLive(
  token: string,
  runId: string,
  afterSeq = 0,
): Promise<LocalRunLiveResponse> {
  return localFetch('/local/runs/live', { body: { runId, afterSeq }, token, timeoutMs: 8_000 })
}

export function getLocalRunDiff(
  token: string,
  runId: string,
  checkpointId?: string,
): Promise<LocalRunDiffResponse> {
  return localFetch('/local/runs/diff', {
    body: { runId, ...(checkpointId ? { checkpointId } : {}) },
    token,
    timeoutMs: 15_000,
  })
}

export function runLocalGitAction(
  token: string,
  payload: LocalGitActionPayload,
): Promise<LocalGitActionResponse> {
  return localFetch('/local/runs/git-action', { body: payload, token, timeoutMs: 30_000 })
}

export function syncLocalSkills(
  token: string,
  skills: SyncSkillPayloadItem[],
): Promise<{ ok: boolean; synced: string[]; cachedSkills: Record<string, string> }> {
  return localFetch('/local/skills/sync', { body: { skills }, token, timeoutMs: 20_000 })
}

export async function syncManifestSkillsToLocal(
  token: string,
  existingCache: Record<string, string> | undefined,
  manifestEntries: Array<{ slug: string; staticPath: string; sha256: string }>,
  onlySlugs?: string[],
): Promise<{ syncedCount: number; cachedSkills: Record<string, string> }> {
  const filterSet = onlySlugs && onlySlugs.length > 0 ? new Set(onlySlugs) : null
  const current = existingCache ?? {}
  const missing = manifestEntries.filter(
    (entry) =>
      (!filterSet || filterSet.has(entry.slug)) &&
      current[entry.slug] !== entry.sha256,
  )
  if (missing.length === 0) {
    return { syncedCount: 0, cachedSkills: current }
  }
  const batch: SyncSkillPayloadItem[] = []
  for (const entry of missing.slice(0, 32)) {
    try {
      const resp = await fetch(entry.staticPath, { cache: 'default' })
      if (!resp.ok) continue
      const content = await resp.text()
      if (!content.trim()) continue
      batch.push({ slug: entry.slug, sha256: entry.sha256, content })
    } catch {
      /* skip unreachable static asset */
    }
  }
  if (batch.length === 0) {
    return { syncedCount: 0, cachedSkills: current }
  }
  const res = await syncLocalSkills(token, batch)
  return { syncedCount: res.synced.length, cachedSkills: res.cachedSkills }
}

export function removeLocalBinding(token: string, id: string): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/bindings/remove', { body: { id }, token })
}

export function saveLocalProvider(
  token: string,
  cfg: Omit<LocalProviderConfig, 'builtin' | 'ready'>,
): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/providers', { body: cfg, token })
}

export function removeLocalProvider(token: string, id: string): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/providers/remove', { body: { id }, token })
}

export function testLocalProvider(token: string, id: string): Promise<ProviderTestResult> {
  return localFetch('/local/providers/test', { body: { id }, token, timeoutMs: 10_000 })
}

export function saveLocalPreset(token: string, cfg: LocalPresetConfig): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/presets', { body: cfg, token })
}

export function removeLocalPreset(token: string, id: string): Promise<LocalWorkspaceStatus> {
  return localFetch('/local/presets/remove', { body: { id }, token })
}

export function selfUpdateLocalWorkspace(token: string, source: string): Promise<{ ok: boolean }> {
  return localFetch('/local/self-update', { body: { source }, token, timeoutMs: 15_000 })
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

async function encodeAgentSourceGzipBase64(source: string): Promise<{ b64: string; gzipped: boolean }> {
  const rawBytes = new TextEncoder().encode(source)
  if (typeof CompressionStream === 'function') {
    const stream = new Blob([rawBytes]).stream().pipeThrough(new CompressionStream('gzip'))
    const buf = new Uint8Array(await new Response(stream).arrayBuffer())
    return { b64: bytesToBase64(buf), gzipped: true }
  }
  return { b64: bytesToBase64(rawBytes), gzipped: false }
}

function splitChunks(str: string, size: number): string[] {
  const out: string[] = []
  for (let i = 0; i < str.length; i += size) {
    out.push(str.slice(i, i + size))
  }
  return out
}

export async function probeExistingBuildAgent(
  userId: string | null | undefined,
): Promise<{ profile: BuildMachineProfile; health: AgentHealthResponse } | null> {
  if (isMobileOrTauriAndroid()) return null
  try {
    const store = loadBuildToolStore(userId)
    const active = getActiveProfile(store)
    const { health, pairedToken } = await connectOrAutoPairAgent(active)
    const profile = pairedToken ? { ...active, token: pairedToken } : active
    return { profile, health }
  } catch {
    return null
  }
}

export async function bootstrapViaBuildAgent(
  profile: Pick<BuildMachineProfile, 'agentUrl' | 'token' | 'shell' | 'buildkitPlain'>,
  agentSource: string,
): Promise<LocalPingResult> {
  const { b64, gzipped } = await encodeAgentSourceGzipBase64(agentSource)
  const chunks = splitChunks(b64, 3000)
  const steps = chunks.map((chunk, idx) => ({
    id: `chunk-${idx}`,
    label: `Ghi gói agent (${idx + 1}/${chunks.length})`,
    command: `node -e "const fs=require('fs'),p=require('path'),d=p.join(require('os').homedir(),'.faro','workspace');fs.mkdirSync(d,{recursive:true});fs.${idx === 0 ? 'writeFileSync' : 'appendFileSync'}(p.join(d,'.agent.b64'),'${chunk}')"`,
  }))
  steps.push({
    id: 'install',
    label: 'Cài đặt và khởi động Workspace Agent',
    command: `node -e "const fs=require('fs'),p=require('path'),z=require('zlib'),c=require('child_process'),d=p.join(require('os').homedir(),'.faro','workspace'),b=Buffer.from(fs.readFileSync(p.join(d,'.agent.b64'),'utf8'),'base64'),f=p.join(d,'workspace-agent.mjs');fs.writeFileSync(f,${gzipped ? 'z.gunzipSync(b)' : 'b'});fs.unlinkSync(p.join(d,'.agent.b64'));c.execFileSync(process.execPath,[f,'--install'],{stdio:'inherit'})"`,
  })

  let runError: string | null = null
  await startBuildRun(
    profile,
    {
      title: 'Cài đặt FARO Workspace Agent',
      cwd: '',
      allowHomeFallback: true,
      steps,
    },
    (event) => {
      if (event.type === 'run_end' && !event.ok) {
        runError = event.error || `Cài đặt thất bại (exit ${event.exitCode})`
      }
    },
  )
  if (runError) throw new Error(runError)

  for (let i = 0; i < 12; i++) {
    const ping = await pingLocalWorkspace(1000)
    if (ping) return ping
    await new Promise((r) => window.setTimeout(r, 300))
  }
  throw new Error('Đã chạy cài đặt nhưng chưa kết nối được http://127.0.0.1:17421.')
}

export async function downloadOneClickWorkspaceInstaller(
  osType: 'win' | 'unix',
  agentSource: string,
): Promise<void> {
  const { b64, gzipped } = await encodeAgentSourceGzipBase64(agentSource)
  const chunks = splitChunks(b64, 3000)
  let content: string
  let filename: string
  if (osType === 'win') {
    const lines = [
      '@echo off',
      'setlocal EnableExtensions',
      'chcp 65001 >nul',
      'echo ======================================================',
      'echo   Cai dat FARO Workspace Agent (1-click)',
      'echo ======================================================',
      'where node >nul 2>nul',
      'if errorlevel 1 (',
      '  echo [LOI] Khong tim thay Node.js 20+. Hay cai tai https://nodejs.org',
      '  pause',
      '  exit /b 1',
      ')',
      ...chunks.map(
        (chunk, idx) =>
          `node -e "const fs=require('fs'),p=require('path'),d=p.join(require('os').homedir(),'.faro','workspace');fs.mkdirSync(d,{recursive:true});fs.${idx === 0 ? 'writeFileSync' : 'appendFileSync'}(p.join(d,'.agent.b64'),'${chunk}')" || exit /b 1`,
      ),
      `node -e "const fs=require('fs'),p=require('path'),z=require('zlib'),c=require('child_process'),d=p.join(require('os').homedir(),'.faro','workspace'),b=Buffer.from(fs.readFileSync(p.join(d,'.agent.b64'),'utf8'),'base64'),f=p.join(d,'workspace-agent.mjs');fs.writeFileSync(f,${gzipped ? 'z.gunzipSync(b)' : 'b'});fs.unlinkSync(p.join(d,'.agent.b64'));c.execFileSync(process.execPath,[f,'--install'],{stdio:'inherit'})" || (pause & exit /b 1)`,
      'echo.',
      'echo Quay lai trinh duyet FARO de ghep may 1-click!',
      'timeout /t 3 >nul',
      'exit /b 0',
      '',
    ]
    content = lines.join('\r\n')
    filename = 'install-faro-workspace-agent.bat'
  } else {
    const lines = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'if ! command -v node >/dev/null 2>&1; then',
      '  echo "[ERROR] Node.js 20+ not found. Please install from https://nodejs.org" >&2',
      '  exit 1',
      'fi',
      'DIR="$HOME/.faro/workspace"',
      'mkdir -p "$DIR"',
      `cat <<'EOF_FARO_AGENT' > "$DIR/.agent.b64"`,
      ...splitChunks(b64, 76),
      'EOF_FARO_AGENT',
      `node -e "const fs=require('fs'),p=require('path'),z=require('zlib'),c=require('child_process'),d=p.join(require('os').homedir(),'.faro','workspace'),b=Buffer.from(fs.readFileSync(p.join(d,'.agent.b64'),'utf8').replace(/\\s+/g,''),'base64'),f=p.join(d,'workspace-agent.mjs');fs.writeFileSync(f,${gzipped ? 'z.gunzipSync(b)' : 'b'});fs.unlinkSync(p.join(d,'.agent.b64'));c.execFileSync(process.execPath,[f,'--install'],{stdio:'inherit'})"`,
      '',
    ]
    content = lines.join('\n')
    filename = 'install-faro-workspace-agent.sh'
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}
