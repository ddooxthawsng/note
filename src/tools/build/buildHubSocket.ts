import { AUTH_EXPIRED_EVENT, getAuthToken, getWsUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { AgentStreamEvent } from './localBuildAgentClient'
import type { OnlinePcAgent } from './buildApiClient'

const HEARTBEAT_MS = 45_000
const INITIAL_RECONNECT_MS = 1_500
const MAX_RECONNECT_MS = 30_000
const DISCONNECT_GRACE_MS = 250
const DEFAULT_RPC_TIMEOUT_MS = 35_000

export interface RelayedBuildEvent {
  originClientId?: string
  profileId?: string
  event: AgentStreamEvent & { timedOut?: boolean; error?: string }
}

export interface RelayedK8sLogEvent {
  originClientId?: string
  profileId?: string
  event: {
    type: 'log_start' | 'log_chunk' | 'log_end' | 'log_error'
    streamId: string
    data?: string
    ok?: boolean
    reason?: string
    error?: string
    namespace?: string
    pod?: string
    container?: string
    follow?: boolean
    previous?: boolean
    transport?: string
  }
}

export interface BuildHubHandlers {
  onAgentsOnline?: (agents: OnlinePcAgent[]) => void
  onBuildEvent?: (payload: RelayedBuildEvent) => void
  onK8sLogEvent?: (payload: RelayedK8sLogEvent) => void
  onAgentStatus?: (payload: { profileId?: string; activeRuns?: number; hostname?: string; platform?: string }) => void
  onSharedEnvChanged?: (envKey?: string) => void
  onConnectionChange?: (connected: boolean) => void
}

export interface ActiveBuildPresence {
  projectId: string
  envId: string
  versionValue?: string
  machineName?: string
  userName?: string
  userId?: string
  startedAt: number
  expiresAt: number
}

export interface BuildTemplateLiveHandlers {
  onActiveBuildsSnapshot?: (builds: ActiveBuildPresence[]) => void
  onBuildStarted?: (build: ActiveBuildPresence) => void
  onBuildFinished?: (payload: { projectId: string; envId: string; status?: string }) => void
  onVersionUpdated?: (payload: {
    noteId: string
    updatedAt?: number
    reason?: string
    envId?: string
    actorClientId?: string
    lastEditedBy?: string
  }) => void
  onK8sSynced?: (payload: {
    projectId: string
    envId: string
    versionTag?: string
    syncState?: string
    machineName?: string
  }) => void
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

// ============================================================================
// Hub Socket (`build-hub:{uid}`) — reference-counted singleton
// ============================================================================
const hubSubs = new Map<symbol, { userId: string; handlers: BuildHubHandlers }>()
const pendingRpcs = new Map<string, PendingRpc>()

let hubUserId: string | null = null
let hubSocket: WebSocket | null = null
let hubPingTimer: ReturnType<typeof setInterval> | null = null
let hubReconnectTimer: ReturnType<typeof setTimeout> | null = null
let hubGraceTimer: ReturnType<typeof setTimeout> | null = null
let hubReconnectDelayMs = INITIAL_RECONNECT_MS
let hubListenersAttached = false

function rejectAllPendingRpcs(reason: string): void {
  for (const [reqId, pending] of pendingRpcs.entries()) {
    clearTimeout(pending.timer)
    pending.reject(new Error(reason))
    pendingRpcs.delete(reqId)
  }
}

function clearHubTimers(): void {
  if (hubPingTimer !== null) {
    clearInterval(hubPingTimer)
    hubPingTimer = null
  }
  if (hubReconnectTimer !== null) {
    clearTimeout(hubReconnectTimer)
    hubReconnectTimer = null
  }
  if (hubGraceTimer !== null) {
    clearTimeout(hubGraceTimer)
    hubGraceTimer = null
  }
}

function closeHubSocket(): void {
  clearHubTimers()
  rejectAllPendingRpcs('Kết nối Build Hub đã đóng.')
  const current = hubSocket
  hubSocket = null
  if (current) {
    current.onmessage = null
    current.onerror = null
    current.onclose = null
    if (current.readyState === WebSocket.OPEN) {
      current.onopen = null
      try {
        current.close(1000, 'client_disconnect')
      } catch {
        // ignore
      }
    } else if (current.readyState === WebSocket.CONNECTING) {
      current.onopen = () => {
        try {
          current.close(1000, 'client_disconnect')
        } catch {
          // ignore
        }
      }
    } else {
      current.onopen = null
    }
  }
  for (const sub of hubSubs.values()) {
    sub.handlers.onConnectionChange?.(false)
  }
}

function scheduleHubReconnect(): void {
  if (!hubUserId || hubReconnectTimer !== null) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (!getAuthToken()) return
  const delay = hubReconnectDelayMs
  hubReconnectDelayMs = Math.min(hubReconnectDelayMs * 2, MAX_RECONNECT_MS)
  hubReconnectTimer = setTimeout(() => {
    hubReconnectTimer = null
    openHubSocket()
  }, delay)
}

function openHubSocket(): void {
  if (!hubUserId || typeof WebSocket === 'undefined') return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (!getAuthToken()) return
  if (hubSocket && (hubSocket.readyState === WebSocket.OPEN || hubSocket.readyState === WebSocket.CONNECTING)) {
    return
  }
  let ws: WebSocket
  try {
    ws = new WebSocket(getWsUrl('/api/build/ws'))
  } catch {
    scheduleHubReconnect()
    return
  }
  hubSocket = ws

  ws.onopen = () => {
    if (hubSocket !== ws) return
    hubReconnectDelayMs = INITIAL_RECONNECT_MS
    for (const sub of hubSubs.values()) sub.handlers.onConnectionChange?.(true)
    if (hubPingTimer !== null) clearInterval(hubPingTimer)
    hubPingTimer = setInterval(() => {
      if (hubSocket === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ping' }))
        } catch {
          // ignore
        }
      }
    }, HEARTBEAT_MS)
  }

  ws.onmessage = (evt) => {
    if (hubSocket !== ws || typeof evt.data !== 'string') return
    let data: Record<string, unknown>
    try {
      data = JSON.parse(evt.data) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof data.type === 'string' ? data.type : ''
    if (type === 'agents_online' && Array.isArray(data.agents)) {
      for (const sub of hubSubs.values()) sub.handlers.onAgentsOnline?.(data.agents as OnlinePcAgent[])
      return
    }
    if (type === 'build_event' && data.event) {
      const payload: RelayedBuildEvent = {
        originClientId: typeof data.originClientId === 'string' ? data.originClientId : undefined,
        profileId: typeof data.profileId === 'string' ? data.profileId : undefined,
        event: data.event as RelayedBuildEvent['event'],
      }
      for (const sub of hubSubs.values()) sub.handlers.onBuildEvent?.(payload)
      return
    }
    if (type === 'k8s_log_event' && data.event) {
      const payload: RelayedK8sLogEvent = {
        originClientId: typeof data.originClientId === 'string' ? data.originClientId : undefined,
        profileId: typeof data.profileId === 'string' ? data.profileId : undefined,
        event: data.event as RelayedK8sLogEvent['event'],
      }
      for (const sub of hubSubs.values()) sub.handlers.onK8sLogEvent?.(payload)
      return
    }
    if (type === 'agent_status') {
      for (const sub of hubSubs.values()) {
        sub.handlers.onAgentStatus?.({
          profileId: typeof data.profileId === 'string' ? data.profileId : undefined,
          activeRuns: typeof data.activeRuns === 'number' ? data.activeRuns : undefined,
          hostname: typeof data.hostname === 'string' ? data.hostname : undefined,
          platform: typeof data.platform === 'string' ? data.platform : undefined,
        })
      }
      return
    }
    if (type === 'shared_env_changed') {
      for (const sub of hubSubs.values()) {
        sub.handlers.onSharedEnvChanged?.(typeof data.envKey === 'string' ? data.envKey : undefined)
      }
      return
    }
    if (type === 'rpc_result' && typeof data.reqId === 'string') {
      const pending = pendingRpcs.get(data.reqId)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingRpcs.delete(data.reqId)
      if (data.ok) {
        pending.resolve(data.data)
      } else {
        pending.reject(new Error(typeof data.error === 'string' ? data.error : 'RPC failed'))
      }
    }
  }

  ws.onerror = () => {
    // handled in onclose
  }

  ws.onclose = () => {
    if (hubSocket !== ws) return
    hubSocket = null
    if (hubPingTimer !== null) {
      clearInterval(hubPingTimer)
      hubPingTimer = null
    }
    rejectAllPendingRpcs('Mất kết nối Build Hub.')
    for (const sub of hubSubs.values()) sub.handlers.onConnectionChange?.(false)
    scheduleHubReconnect()
  }
}

function onHubVisibility(): void {
  if (!hubUserId || typeof document === 'undefined' || document.hidden) return
  if (!hubSocket || hubSocket.readyState === WebSocket.CLOSED) {
    hubReconnectDelayMs = INITIAL_RECONNECT_MS
    openHubSocket()
  }
}

function onHubOnline(): void {
  if (!hubUserId) return
  if (!hubSocket || hubSocket.readyState === WebSocket.CLOSED || hubSocket.readyState === WebSocket.CLOSING) {
    hubReconnectDelayMs = INITIAL_RECONNECT_MS
    openHubSocket()
  }
}

function onHubAuthExpired(): void {
  closeHubSocket()
}

function attachHubWindowListeners(): void {
  if (hubListenersAttached || typeof window === 'undefined') return
  window.addEventListener('online', onHubOnline)
  window.addEventListener(AUTH_EXPIRED_EVENT, onHubAuthExpired)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onHubVisibility)
  }
  hubListenersAttached = true
}

function detachHubWindowListeners(): void {
  if (!hubListenersAttached || typeof window === 'undefined') return
  window.removeEventListener('online', onHubOnline)
  window.removeEventListener(AUTH_EXPIRED_EVENT, onHubAuthExpired)
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onHubVisibility)
  }
  hubListenersAttached = false
}

function syncHubConnection(): void {
  let desiredUser: string | null = null
  for (const sub of hubSubs.values()) {
    if (sub.userId) desiredUser = sub.userId
  }
  if (!desiredUser) {
    if (hubGraceTimer === null) {
      hubGraceTimer = setTimeout(() => {
        hubGraceTimer = null
        if (hubSubs.size > 0) return
        hubUserId = null
        closeHubSocket()
        detachHubWindowListeners()
      }, DISCONNECT_GRACE_MS)
    }
    return
  }
  if (hubGraceTimer !== null) {
    clearTimeout(hubGraceTimer)
    hubGraceTimer = null
  }
  attachHubWindowListeners()
  if (desiredUser !== hubUserId) {
    hubUserId = desiredUser
    hubReconnectDelayMs = INITIAL_RECONNECT_MS
    closeHubSocket()
    openHubSocket()
    return
  }
  if (!hubSocket && hubReconnectTimer === null) {
    openHubSocket()
  }
}

export function connectBuildHub(userId: string, handlers: BuildHubHandlers): () => void {
  const token = Symbol('build-hub')
  hubSubs.set(token, { userId, handlers })
  syncHubConnection()
  if (hubSocket?.readyState === WebSocket.OPEN) {
    handlers.onConnectionChange?.(true)
  }
  return () => {
    hubSubs.delete(token)
    syncHubConnection()
  }
}

export function isBuildHubConnected(): boolean {
  return Boolean(hubSocket && hubSocket.readyState === WebSocket.OPEN)
}

export function sendHubMessage(payload: Record<string, unknown>): boolean {
  if (!hubSocket || hubSocket.readyState !== WebSocket.OPEN) return false
  try {
    hubSocket.send(JSON.stringify({ ...payload, originClientId: CLIENT_TAB_ID }))
    return true
  } catch {
    return false
  }
}

export function sendBuildRpc<T = unknown>(
  targetProfileId: string,
  payload: Record<string, unknown>,
  timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
): Promise<T> {
  if (!hubSocket || hubSocket.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error('Chưa kết nối Build Hub WebSocket.'))
  }
  const reqId = `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRpcs.delete(reqId)
      reject(new Error('PC Agent phản hồi quá thời gian (35s).'))
    }, timeoutMs)
    pendingRpcs.set(reqId, {
      resolve: (val) => resolve(val as T),
      reject,
      timer,
    })
    try {
      hubSocket!.send(
        JSON.stringify({
          ...payload,
          type: payload.type,
          reqId,
          targetProfileId,
          originClientId: CLIENT_TAB_ID,
        }),
      )
    } catch (err) {
      clearTimeout(timer)
      pendingRpcs.delete(reqId)
      reject(err instanceof Error ? err : new Error('Không thể gửi lệnh qua Build Hub.'))
    }
  })
}

export interface RemoteRunSummary {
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
}

export interface RemoteRunAttachPayload {
  runId: string
  title?: string
  cwd?: string
  shell?: string
  status?: 'running' | 'success' | 'error' | 'aborted'
  active?: boolean
  startedAt?: number
  durationMs?: number | null
  lines: Array<{ stream: 'stdout' | 'stderr'; data: string }>
  pendingCompletion: (AgentStreamEvent & { timedOut?: boolean; error?: string }) | null
}

export function sendRunAttach<T = RemoteRunAttachPayload>(
  targetProfileId: string,
  runId: string,
): Promise<T> {
  return sendBuildRpc<T>(targetProfileId, { type: 'run_attach', runId }, 10_000)
}

export function sendListRuns(
  targetProfileId: string,
): Promise<{ runs: RemoteRunSummary[]; activeRuns: number }> {
  return sendBuildRpc<{ runs: RemoteRunSummary[]; activeRuns: number }>(
    targetProfileId,
    { type: 'list_runs' },
    10_000,
  )
}

// ============================================================================
// Template Live Socket (`build-template:{noteId}`)
// ============================================================================
let tplNoteId: string | null = null
let tplSocket: WebSocket | null = null
let tplPingTimer: ReturnType<typeof setInterval> | null = null
let tplReconnectTimer: ReturnType<typeof setTimeout> | null = null
let tplGraceTimer: ReturnType<typeof setTimeout> | null = null
let tplListenersAttached = false
const tplSubs = new Map<symbol, { noteId: string; handlers: BuildTemplateLiveHandlers }>()

function onTplVisibility(): void {
  if (!tplNoteId || typeof document === 'undefined' || document.hidden) return
  if (!tplSocket || tplSocket.readyState === WebSocket.CLOSED) {
    openTplSocket()
  }
}

function onTplOnline(): void {
  if (!tplNoteId) return
  if (!tplSocket || tplSocket.readyState === WebSocket.CLOSED || tplSocket.readyState === WebSocket.CLOSING) {
    openTplSocket()
  }
}

function onTplAuthExpired(): void {
  closeTplSocket()
}

function attachTplWindowListeners(): void {
  if (tplListenersAttached || typeof window === 'undefined') return
  window.addEventListener('online', onTplOnline)
  window.addEventListener(AUTH_EXPIRED_EVENT, onTplAuthExpired)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onTplVisibility)
  }
  tplListenersAttached = true
}

function detachTplWindowListeners(): void {
  if (!tplListenersAttached || typeof window === 'undefined') return
  window.removeEventListener('online', onTplOnline)
  window.removeEventListener(AUTH_EXPIRED_EVENT, onTplAuthExpired)
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onTplVisibility)
  }
  tplListenersAttached = false
}

function closeTplSocket(): void {
  if (tplPingTimer !== null) {
    clearInterval(tplPingTimer)
    tplPingTimer = null
  }
  if (tplReconnectTimer !== null) {
    clearTimeout(tplReconnectTimer)
    tplReconnectTimer = null
  }
  const current = tplSocket
  tplSocket = null
  if (current) {
    current.onmessage = null
    current.onclose = null
    current.onerror = null
    if (current.readyState === WebSocket.OPEN) {
      current.onopen = null
      try {
        current.close(1000, 'client_disconnect')
      } catch {
        // ignore
      }
    } else if (current.readyState === WebSocket.CONNECTING) {
      current.onopen = () => {
        try {
          current.close(1000, 'client_disconnect')
        } catch {
          // ignore
        }
      }
    } else {
      current.onopen = null
    }
  }
}

function openTplSocket(): void {
  if (!tplNoteId || typeof WebSocket === 'undefined' || !getAuthToken()) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (tplSocket && (tplSocket.readyState === WebSocket.OPEN || tplSocket.readyState === WebSocket.CONNECTING)) {
    return
  }
  let ws: WebSocket
  try {
    ws = new WebSocket(getWsUrl(`/api/build/template/${encodeURIComponent(tplNoteId)}/ws`))
  } catch {
    return
  }
  tplSocket = ws

  ws.onopen = () => {
    if (tplSocket !== ws) return
    if (tplPingTimer !== null) clearInterval(tplPingTimer)
    tplPingTimer = setInterval(() => {
      if (tplSocket === ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ping' }))
        } catch {
          // ignore
        }
      }
    }, HEARTBEAT_MS)
  }

  ws.onmessage = (evt) => {
    if (tplSocket !== ws || typeof evt.data !== 'string') return
    let data: Record<string, unknown>
    try {
      data = JSON.parse(evt.data) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof data.type === 'string' ? data.type : ''
    for (const sub of tplSubs.values()) {
      if (type === 'active_builds_snapshot' && Array.isArray(data.builds)) {
        sub.handlers.onActiveBuildsSnapshot?.(data.builds as ActiveBuildPresence[])
      } else if (type === 'build_started') {
        sub.handlers.onBuildStarted?.(data as unknown as ActiveBuildPresence)
      } else if (type === 'build_finished') {
        sub.handlers.onBuildFinished?.({
          projectId: String(data.projectId || ''),
          envId: String(data.envId || ''),
          status: typeof data.status === 'string' ? data.status : undefined,
        })
      } else if (type === 'template_version_updated') {
        sub.handlers.onVersionUpdated?.({
          noteId: String(data.noteId || tplNoteId || ''),
          updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
          reason: typeof data.reason === 'string' ? data.reason : undefined,
          envId: typeof data.envId === 'string' ? data.envId : undefined,
          actorClientId: typeof data.actorClientId === 'string' ? data.actorClientId : undefined,
          lastEditedBy: typeof data.lastEditedBy === 'string' ? data.lastEditedBy : undefined,
        })
      } else if (type === 'k8s_synced') {
        sub.handlers.onK8sSynced?.({
          projectId: String(data.projectId || ''),
          envId: String(data.envId || ''),
          versionTag: typeof data.versionTag === 'string' ? data.versionTag : undefined,
          syncState: typeof data.syncState === 'string' ? data.syncState : undefined,
          machineName: typeof data.machineName === 'string' ? data.machineName : undefined,
        })
      }
    }
  }

  ws.onclose = () => {
    if (tplSocket !== ws) return
    tplSocket = null
    if (tplPingTimer !== null) {
      clearInterval(tplPingTimer)
      tplPingTimer = null
    }
    if (tplNoteId && tplReconnectTimer === null && typeof document !== 'undefined' && !document.hidden) {
      tplReconnectTimer = setTimeout(() => {
        tplReconnectTimer = null
        openTplSocket()
      }, 3000)
    }
  }
}

export function connectBuildTemplateLive(
  noteId: string,
  handlers: BuildTemplateLiveHandlers,
): () => void {
  const token = Symbol('build-template')
  tplSubs.set(token, { noteId, handlers })
  if (tplGraceTimer !== null) {
    clearTimeout(tplGraceTimer)
    tplGraceTimer = null
  }
  attachTplWindowListeners()
  if (tplNoteId !== noteId) {
    tplNoteId = noteId
    closeTplSocket()
    openTplSocket()
  } else if (!tplSocket) {
    openTplSocket()
  }

  return () => {
    tplSubs.delete(token)
    if (tplSubs.size === 0 && tplGraceTimer === null) {
      tplGraceTimer = setTimeout(() => {
        tplGraceTimer = null
        if (tplSubs.size > 0) return
        tplNoteId = null
        closeTplSocket()
        detachTplWindowListeners()
      }, DISCONNECT_GRACE_MS)
    }
  }
}

export function sendTemplateLiveMessage(payload: Record<string, unknown>): void {
  if (!tplSocket || tplSocket.readyState !== WebSocket.OPEN) return
  try {
    tplSocket.send(JSON.stringify(payload))
  } catch {
    // ignore
  }
}
