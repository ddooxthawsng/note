import { AUTH_EXPIRED_EVENT, getApiBaseUrl, getAuthToken, resolveWsUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { AgentStreamEvent } from './localBuildAgentClient'
import type { OnlinePcAgent } from './buildApiClient'

const HEARTBEAT_MS = 45_000
const PONG_TIMEOUT_MS = 12_000
const WAKE_PROBE_TIMEOUT_MS = 4_000
const INITIAL_RECONNECT_MS = 1_500
const MAX_RECONNECT_MS = 30_000
const DISCONNECT_GRACE_MS = 250
const DEFAULT_RPC_TIMEOUT_MS = 35_000

export interface AccountBuildSession {
  runId: string
  profileId: string
  machineName?: string
  originClientId?: string
  title?: string
  noteId?: string
  projectId?: string
  envId?: string
  versionValue?: string
  startedAt: number
  expiresAt: number
}

export interface RelayedBuildEvent {
  originClientId?: string
  profileId?: string
  event: AgentStreamEvent & {
    timedOut?: boolean
    error?: string
    code?: string
    activeSession?: AccountBuildSession
    activeRunId?: string
  }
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

export interface SharedEnvChangedEvent {
  envKey?: string
  deleted?: boolean
  updatedBy?: string
  updatedAt?: number
  actorClientId?: string
}

export interface BuildHubHandlers {
  onAgentsOnline?: (agents: OnlinePcAgent[]) => void
  onAccountSessionSnapshot?: (payload: {
    session: AccountBuildSession | null
    webClientCount: number
  }) => void
  onAccountSessionChanged?: (payload: {
    session: AccountBuildSession | null
    webClientCount?: number
    endedRunId?: string
  }) => void
  onWebClientsCount?: (count: number) => void
  onBuildEvent?: (payload: RelayedBuildEvent) => void
  onK8sLogEvent?: (payload: RelayedK8sLogEvent) => void
  onAgentStatus?: (payload: {
    profileId?: string
    activeRuns?: number
    activeBuilds?: number
    hostname?: string
    platform?: string
    agentVersion?: string
    defaultShell?: string
    detectedShells?: Array<{ id: string; label: string; bin: string }>
  }) => void
  onSharedEnvChanged?: (payload: SharedEnvChangedEvent) => void
  onProfilesChanged?: (payload: { profileId?: string; action?: string }) => void
  onShellCommandsChanged?: (payload: { commandId?: string; scope?: string }) => void
  onTokenPresetsChanged?: (payload: { presetId?: string; scope?: string; action?: string }) => void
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
  onConnectionChange?: (connected: boolean) => void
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
    variables?: Record<string, string>
  }) => void
  onK8sSynced?: (payload: {
    projectId: string
    envId: string
    versionTag?: string
    syncState?: string
    machineName?: string
    actorClientId?: string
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
let hubPongTimer: ReturnType<typeof setTimeout> | null = null
let hubReconnectTimer: ReturnType<typeof setTimeout> | null = null
let hubGraceTimer: ReturnType<typeof setTimeout> | null = null
let hubReconnectDelayMs = INITIAL_RECONNECT_MS
let hubListenersAttached = false
let hubKeepAliveInBackground = false
let lastOnlineAgents: OnlinePcAgent[] | null = null
let lastAccountSession: AccountBuildSession | null | undefined = undefined
let lastWebClientCount: number | null = null

export function setBuildHubKeepAliveInBackground(active: boolean): void {
  hubKeepAliveInBackground = active
  if (active && hubUserId) {
    forceHubReconnectOrProbe()
  }
}

export function sendStopSessionKeepalive(payload: {
  runId?: string
  profileId?: string
  originClientId?: string
  forceClear?: boolean
}): void {
  try {
    const token = getAuthToken()
    const base = getApiBaseUrl()
    if (!token || !base) return
    void fetch(`${base.replace(/\/+$/, '')}/api/build/session/stop`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => undefined)
  } catch {
    // best-effort stop on pagehide
  }
}

function rejectAllPendingRpcs(reason: string): void {
  for (const [reqId, pending] of pendingRpcs.entries()) {
    clearTimeout(pending.timer)
    pending.reject(new Error(reason))
    pendingRpcs.delete(reqId)
  }
}

function clearHubPongTimer(): void {
  if (hubPongTimer !== null) {
    clearTimeout(hubPongTimer)
    hubPongTimer = null
  }
}

function clearHubTimers(): void {
  if (hubPingTimer !== null) {
    clearInterval(hubPingTimer)
    hubPingTimer = null
  }
  clearHubPongTimer()
  if (hubReconnectTimer !== null) {
    clearTimeout(hubReconnectTimer)
    hubReconnectTimer = null
  }
  if (hubGraceTimer !== null) {
    clearTimeout(hubGraceTimer)
    hubGraceTimer = null
  }
}

function sendHubPing(timeoutMs = PONG_TIMEOUT_MS): void {
  const ws = hubSocket
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  try {
    ws.send(JSON.stringify({ type: 'ping' }))
  } catch {
    return
  }
  clearHubPongTimer()
  hubPongTimer = setTimeout(() => {
    hubPongTimer = null
    if (hubSocket !== ws) return
    try {
      ws.close(4000, 'pong_timeout')
    } catch {
      // ignore
    }
    if (hubSocket === ws) {
      hubSocket = null
      clearHubTimers()
      rejectAllPendingRpcs('Mất kết nối Build Hub (timeout).')
      scheduleHubReconnect()
      for (const sub of hubSubs.values()) sub.handlers.onConnectionChange?.(false)
    }
  }, timeoutMs)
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
  if (typeof document !== 'undefined' && document.hidden && !hubKeepAliveInBackground) return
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
  if (typeof document !== 'undefined' && document.hidden && !hubKeepAliveInBackground) return
  if (!getAuthToken()) return
  if (hubSocket && (hubSocket.readyState === WebSocket.OPEN || hubSocket.readyState === WebSocket.CONNECTING)) {
    return
  }
  const targetUserId = hubUserId
  void resolveWsUrl('/api/build/ws')
    .then((wsUrl) => {
      if (!targetUserId || hubUserId !== targetUserId || hubSocket) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (typeof document !== 'undefined' && document.hidden && !hubKeepAliveInBackground) return
      if (!getAuthToken()) return
      let ws: WebSocket
      try {
        ws = new WebSocket(wsUrl)
      } catch {
        scheduleHubReconnect()
        return
      }
      hubSocket = ws
      attachHubSocketHandlers(ws)
    })
    .catch(() => {
      if (hubUserId === targetUserId) scheduleHubReconnect()
    })
}

function attachHubSocketHandlers(ws: WebSocket): void {

  ws.onopen = () => {
    if (hubSocket !== ws) return
    hubReconnectDelayMs = INITIAL_RECONNECT_MS
    for (const sub of hubSubs.values()) sub.handlers.onConnectionChange?.(true)
    if (hubPingTimer !== null) clearInterval(hubPingTimer)
    hubPingTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden && !hubKeepAliveInBackground) return
      if (hubSocket === ws && ws.readyState === WebSocket.OPEN) {
        sendHubPing(PONG_TIMEOUT_MS)
      }
    }, HEARTBEAT_MS)
  }

  ws.onmessage = (evt) => {
    if (hubSocket !== ws || typeof evt.data !== 'string') return
    // Any incoming frame proves the socket is alive
    clearHubPongTimer()
    let data: Record<string, unknown>
    try {
      data = JSON.parse(evt.data) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof data.type === 'string' ? data.type : ''
    if (type === 'pong') return
    if (type === 'agents_online' && Array.isArray(data.agents)) {
      lastOnlineAgents = data.agents as OnlinePcAgent[]
      for (const sub of hubSubs.values()) sub.handlers.onAgentsOnline?.(lastOnlineAgents)
      return
    }
    if (type === 'account_session_snapshot') {
      const session = (data.session && typeof data.session === 'object'
        ? (data.session as AccountBuildSession)
        : null)
      const webClientCount = typeof data.webClientCount === 'number' ? data.webClientCount : 1
      lastAccountSession = session
      lastWebClientCount = webClientCount
      for (const sub of hubSubs.values()) {
        sub.handlers.onAccountSessionSnapshot?.({ session, webClientCount })
      }
      return
    }
    if (type === 'account_session_changed') {
      const session = (data.session && typeof data.session === 'object'
        ? (data.session as AccountBuildSession)
        : null)
      const webClientCount =
        typeof data.webClientCount === 'number' ? data.webClientCount : undefined
      const endedRunId = typeof data.endedRunId === 'string' ? data.endedRunId : undefined
      lastAccountSession = session
      if (webClientCount !== undefined) lastWebClientCount = webClientCount
      for (const sub of hubSubs.values()) {
        sub.handlers.onAccountSessionChanged?.({ session, webClientCount, endedRunId })
      }
      return
    }
    if (type === 'web_clients_count' && typeof data.count === 'number') {
      lastWebClientCount = data.count
      for (const sub of hubSubs.values()) sub.handlers.onWebClientsCount?.(data.count)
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
      const statusPayload = {
        profileId: typeof data.profileId === 'string' ? data.profileId : undefined,
        activeRuns: typeof data.activeRuns === 'number' ? data.activeRuns : undefined,
        activeBuilds: typeof data.activeBuilds === 'number' ? data.activeBuilds : undefined,
        hostname: typeof data.hostname === 'string' ? data.hostname : undefined,
        platform: typeof data.platform === 'string' ? data.platform : undefined,
        agentVersion:
          typeof data.version === 'string'
            ? data.version
            : typeof data.agentVersion === 'string'
              ? data.agentVersion
              : undefined,
        defaultShell: typeof data.defaultShell === 'string' ? data.defaultShell : undefined,
        detectedShells: Array.isArray(data.detectedShells)
          ? (data.detectedShells as Array<{ id: string; label: string; bin: string }>)
          : undefined,
      }
      if (statusPayload.profileId && lastOnlineAgents) {
        lastOnlineAgents = lastOnlineAgents.map((a) =>
          a.profileId === statusPayload.profileId
            ? {
                ...a,
                ...(statusPayload.activeRuns !== undefined ? { activeRuns: statusPayload.activeRuns } : {}),
                ...(statusPayload.activeBuilds !== undefined ? { activeBuilds: statusPayload.activeBuilds } : {}),
                ...(statusPayload.hostname ? { hostname: statusPayload.hostname } : {}),
                ...(statusPayload.platform ? { platform: statusPayload.platform } : {}),
                ...(statusPayload.agentVersion ? { agentVersion: statusPayload.agentVersion } : {}),
                ...(statusPayload.defaultShell ? { defaultShell: statusPayload.defaultShell } : {}),
                ...(statusPayload.detectedShells ? { detectedShells: statusPayload.detectedShells } : {}),
              }
            : a,
        )
      }
      for (const sub of hubSubs.values()) {
        sub.handlers.onAgentStatus?.(statusPayload)
      }
      return
    }
    if (type === 'shared_env_changed') {
      const payload: SharedEnvChangedEvent = {
        envKey: typeof data.envKey === 'string' ? data.envKey : undefined,
        deleted: data.deleted === true ? true : undefined,
        updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : undefined,
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
        actorClientId: typeof data.actorClientId === 'string' ? data.actorClientId : undefined,
      }
      for (const sub of hubSubs.values()) {
        sub.handlers.onSharedEnvChanged?.(payload)
      }
      return
    }
    if (type === 'profiles_changed') {
      const payload = {
        profileId: typeof data.profileId === 'string' ? data.profileId : undefined,
        action: typeof data.action === 'string' ? data.action : undefined,
      }
      for (const sub of hubSubs.values()) {
        sub.handlers.onProfilesChanged?.(payload)
      }
      return
    }
    if (type === 'shell_commands_changed') {
      const payload = {
        commandId: typeof data.commandId === 'string' ? data.commandId : undefined,
        scope: typeof data.scope === 'string' ? data.scope : undefined,
      }
      for (const sub of hubSubs.values()) {
        sub.handlers.onShellCommandsChanged?.(payload)
      }
      return
    }
    if (type === 'token_presets_changed') {
      const payload = {
        presetId: typeof data.presetId === 'string' ? data.presetId : undefined,
        scope: typeof data.scope === 'string' ? data.scope : undefined,
        action: typeof data.action === 'string' ? data.action : undefined,
      }
      for (const sub of hubSubs.values()) {
        sub.handlers.onTokenPresetsChanged?.(payload)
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
    clearHubPongTimer()
    rejectAllPendingRpcs('Mất kết nối Build Hub.')
    scheduleHubReconnect()
    for (const sub of hubSubs.values()) sub.handlers.onConnectionChange?.(false)
  }
}

function forceHubReconnectOrProbe(): void {
  if (!hubUserId) return
  if (!hubSocket || hubSocket.readyState === WebSocket.CLOSED || hubSocket.readyState === WebSocket.CLOSING) {
    if (hubReconnectTimer !== null) {
      clearTimeout(hubReconnectTimer)
      hubReconnectTimer = null
    }
    hubReconnectDelayMs = INITIAL_RECONNECT_MS
    openHubSocket()
  } else if (hubSocket.readyState === WebSocket.OPEN) {
    sendHubPing(WAKE_PROBE_TIMEOUT_MS)
  }
}

function onHubVisibility(): void {
  if (!hubUserId || typeof document === 'undefined') return
  if (document.hidden) {
    if (!hubKeepAliveInBackground) clearHubPongTimer()
    return
  }
  forceHubReconnectOrProbe()
}

function onHubOnline(): void {
  forceHubReconnectOrProbe()
}

function onHubAuthExpired(): void {
  lastOnlineAgents = null
  lastAccountSession = undefined
  lastWebClientCount = null
  hubKeepAliveInBackground = false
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
        lastOnlineAgents = null
        lastAccountSession = undefined
        lastWebClientCount = null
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
    lastOnlineAgents = null
    lastAccountSession = undefined
    lastWebClientCount = null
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
    if (lastOnlineAgents !== null) {
      handlers.onAgentsOnline?.(lastOnlineAgents)
    }
    if (lastAccountSession !== undefined) {
      handlers.onAccountSessionSnapshot?.({
        session: lastAccountSession,
        webClientCount: lastWebClientCount ?? 1,
      })
    } else if (lastWebClientCount !== null) {
      handlers.onWebClientsCount?.(lastWebClientCount)
    }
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
  steps?: Array<{
    id: string
    label: string
    status: 'pending' | 'running' | 'success' | 'error'
    durationMs?: number
  }>
  lines: Array<{ stream: 'stdout' | 'stderr'; data: string }>
  linesTruncated?: boolean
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
let tplPongTimer: ReturnType<typeof setTimeout> | null = null
let tplReconnectTimer: ReturnType<typeof setTimeout> | null = null
let tplGraceTimer: ReturnType<typeof setTimeout> | null = null
let tplReconnectDelayMs = INITIAL_RECONNECT_MS
let tplListenersAttached = false
let lastActiveBuilds: ActiveBuildPresence[] | null = null
const tplSubs = new Map<symbol, { noteId: string; handlers: BuildTemplateLiveHandlers }>()

function clearTplPongTimer(): void {
  if (tplPongTimer !== null) {
    clearTimeout(tplPongTimer)
    tplPongTimer = null
  }
}

function scheduleTplReconnect(): void {
  if (!tplNoteId || tplReconnectTimer !== null) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (!getAuthToken()) return
  const delay = tplReconnectDelayMs
  tplReconnectDelayMs = Math.min(tplReconnectDelayMs * 2, MAX_RECONNECT_MS)
  tplReconnectTimer = setTimeout(() => {
    tplReconnectTimer = null
    openTplSocket()
  }, delay)
}

function sendTplPing(timeoutMs = PONG_TIMEOUT_MS): void {
  const ws = tplSocket
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  try {
    ws.send(JSON.stringify({ type: 'ping' }))
  } catch {
    return
  }
  clearTplPongTimer()
  tplPongTimer = setTimeout(() => {
    tplPongTimer = null
    if (tplSocket !== ws) return
    try {
      ws.close(4000, 'pong_timeout')
    } catch {
      // ignore
    }
    if (tplSocket === ws) {
      tplSocket = null
      if (tplPingTimer !== null) {
        clearInterval(tplPingTimer)
        tplPingTimer = null
      }
      scheduleTplReconnect()
      for (const sub of tplSubs.values()) sub.handlers.onConnectionChange?.(false)
    }
  }, timeoutMs)
}

function forceTplReconnectOrProbe(): void {
  if (!tplNoteId) return
  if (!tplSocket || tplSocket.readyState === WebSocket.CLOSED || tplSocket.readyState === WebSocket.CLOSING) {
    if (tplReconnectTimer !== null) {
      clearTimeout(tplReconnectTimer)
      tplReconnectTimer = null
    }
    tplReconnectDelayMs = INITIAL_RECONNECT_MS
    openTplSocket()
  } else if (tplSocket.readyState === WebSocket.OPEN) {
    sendTplPing(WAKE_PROBE_TIMEOUT_MS)
  }
}

function onTplVisibility(): void {
  if (!tplNoteId || typeof document === 'undefined') return
  if (document.hidden) {
    clearTplPongTimer()
    return
  }
  forceTplReconnectOrProbe()
}

function onTplOnline(): void {
  forceTplReconnectOrProbe()
}

function onTplAuthExpired(): void {
  lastActiveBuilds = null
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
  clearTplPongTimer()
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
  for (const sub of tplSubs.values()) {
    sub.handlers.onConnectionChange?.(false)
  }
}

function openTplSocket(): void {
  if (!tplNoteId || typeof WebSocket === 'undefined' || !getAuthToken()) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  if (typeof document !== 'undefined' && document.hidden) return
  if (tplSocket && (tplSocket.readyState === WebSocket.OPEN || tplSocket.readyState === WebSocket.CONNECTING)) {
    return
  }
  const targetNoteId = tplNoteId
  void resolveWsUrl(`/api/build/template/${encodeURIComponent(targetNoteId)}/ws`)
    .then((wsUrl) => {
      if (!targetNoteId || tplNoteId !== targetNoteId || tplSocket) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (typeof document !== 'undefined' && document.hidden) return
      if (!getAuthToken()) return
      let ws: WebSocket
      try {
        ws = new WebSocket(wsUrl)
      } catch {
        scheduleTplReconnect()
        return
      }
      tplSocket = ws
      attachTplSocketHandlers(ws)
    })
    .catch(() => {
      if (tplNoteId === targetNoteId) scheduleTplReconnect()
    })
}

function attachTplSocketHandlers(ws: WebSocket): void {

  ws.onopen = () => {
    if (tplSocket !== ws) return
    tplReconnectDelayMs = INITIAL_RECONNECT_MS
    for (const sub of tplSubs.values()) sub.handlers.onConnectionChange?.(true)
    if (tplPingTimer !== null) clearInterval(tplPingTimer)
    tplPingTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (tplSocket === ws && ws.readyState === WebSocket.OPEN) {
        sendTplPing(PONG_TIMEOUT_MS)
      }
    }, HEARTBEAT_MS)
  }

  ws.onmessage = (evt) => {
    if (tplSocket !== ws || typeof evt.data !== 'string') return
    clearTplPongTimer()
    let data: Record<string, unknown>
    try {
      data = JSON.parse(evt.data) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof data.type === 'string' ? data.type : ''
    if (type === 'pong') return
    if (type === 'active_builds_snapshot' && Array.isArray(data.builds)) {
      lastActiveBuilds = data.builds as ActiveBuildPresence[]
    } else if (type === 'build_started') {
      const started = data as unknown as ActiveBuildPresence
      lastActiveBuilds = [
        ...(lastActiveBuilds ?? []).filter(
          (b) => !(b.projectId === started.projectId && b.envId === started.envId),
        ),
        started,
      ]
    } else if (type === 'build_finished') {
      const pId = String(data.projectId || '')
      const eId = String(data.envId || '')
      if (lastActiveBuilds) {
        lastActiveBuilds = lastActiveBuilds.filter((b) => !(b.projectId === pId && b.envId === eId))
      }
    }
    for (const sub of tplSubs.values()) {
      if (type === 'active_builds_snapshot' && Array.isArray(data.builds)) {
        sub.handlers.onActiveBuildsSnapshot?.(lastActiveBuilds ?? [])
      } else if (type === 'build_started') {
        sub.handlers.onBuildStarted?.(data as unknown as ActiveBuildPresence)
      } else if (type === 'build_finished') {
        sub.handlers.onBuildFinished?.({
          projectId: String(data.projectId || ''),
          envId: String(data.envId || ''),
          status: typeof data.status === 'string' ? data.status : undefined,
        })
      } else if (type === 'template_version_updated') {
        let variables: Record<string, string> | undefined
        if (data.variables && typeof data.variables === 'object' && !Array.isArray(data.variables)) {
          const clean: Record<string, string> = {}
          for (const [k, v] of Object.entries(data.variables as Record<string, unknown>)) {
            if (typeof v === 'string') clean[k] = v
          }
          if (Object.keys(clean).length > 0) variables = clean
        }
        sub.handlers.onVersionUpdated?.({
          noteId: String(data.noteId || tplNoteId || ''),
          updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : undefined,
          reason: typeof data.reason === 'string' ? data.reason : undefined,
          envId: typeof data.envId === 'string' ? data.envId : undefined,
          actorClientId: typeof data.actorClientId === 'string' ? data.actorClientId : undefined,
          lastEditedBy: typeof data.lastEditedBy === 'string' ? data.lastEditedBy : undefined,
          ...(variables ? { variables } : {}),
        })
      } else if (type === 'k8s_synced') {
        sub.handlers.onK8sSynced?.({
          projectId: String(data.projectId || ''),
          envId: String(data.envId || ''),
          versionTag: typeof data.versionTag === 'string' ? data.versionTag : undefined,
          syncState: typeof data.syncState === 'string' ? data.syncState : undefined,
          machineName: typeof data.machineName === 'string' ? data.machineName : undefined,
          actorClientId: typeof data.actorClientId === 'string' ? data.actorClientId : undefined,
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
    clearTplPongTimer()
    scheduleTplReconnect()
    for (const sub of tplSubs.values()) sub.handlers.onConnectionChange?.(false)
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
    lastActiveBuilds = null
    tplReconnectDelayMs = INITIAL_RECONNECT_MS
    closeTplSocket()
    openTplSocket()
  } else if (!tplSocket) {
    openTplSocket()
  } else if (tplSocket.readyState === WebSocket.OPEN) {
    handlers.onConnectionChange?.(true)
    if (lastActiveBuilds !== null) {
      handlers.onActiveBuildsSnapshot?.(lastActiveBuilds)
    }
  }

  return () => {
    tplSubs.delete(token)
    if (tplSubs.size === 0 && tplGraceTimer === null) {
      tplGraceTimer = setTimeout(() => {
        tplGraceTimer = null
        if (tplSubs.size > 0) return
        tplNoteId = null
        lastActiveBuilds = null
        closeTplSocket()
        detachTplWindowListeners()
      }, DISCONNECT_GRACE_MS)
    }
  }
}

export function sendTemplateLiveMessage(payload: Record<string, unknown>): void {
  if (!tplSocket || tplSocket.readyState !== WebSocket.OPEN) return
  try {
    tplSocket.send(
      JSON.stringify({
        actorClientId: CLIENT_TAB_ID,
        ...payload,
      }),
    )
  } catch {
    // ignore
  }
}
