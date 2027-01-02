import {
  HEARTBEAT_MS,
  PONG_TIMEOUT_MS,
  WAKE_PROBE_TIMEOUT_MS,
  INITIAL_RECONNECT_MS,
  MAX_RECONNECT_MS,
  DISCONNECT_GRACE_MS,
} from './buildSocketTiming.ts'
import { AUTH_EXPIRED_EVENT, getApiBaseUrl, getAuthToken, resolveWsUrl } from '@/shared/lib/apiClient'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { OnlinePcAgent } from './buildApiClient'
import type { AccountBuildSession, RelayedBuildEvent, RelayedK8sLogEvent, SharedEnvChangedEvent, BuildHubHandlers, RemoteRunSummary, RemoteRunAttachPayload } from './buildHubContracts.ts'
export {
  connectBuildTemplateLive,
  sendTemplateLiveMessage,
} from './buildTemplateSocket.ts'

export { type AccountBuildSession, type RelayedBuildEvent, type RelayedK8sLogEvent, type SharedEnvChangedEvent, type BuildHubHandlers, type ActiveBuildPresence, type BuildTemplateLiveHandlers, type RemoteRunSummary, type RemoteRunAttachPayload } from './buildHubContracts.ts'


const DEFAULT_RPC_TIMEOUT_MS = 35_000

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
let lastAccountSessions: AccountBuildSession[] | undefined = undefined
let lastWebClientCount: number | null = null

function parseAccountSessions(data: Record<string, unknown>): AccountBuildSession[] {
  if (Array.isArray(data.sessions)) {
    return data.sessions.filter(
      (item): item is AccountBuildSession =>
        Boolean(item && typeof item === 'object' && typeof (item as { runId?: unknown }).runId === 'string'),
    )
  }
  if (data.session && typeof data.session === 'object') {
    return [data.session as AccountBuildSession]
  }
  return []
}

export function setBuildHubKeepAliveInBackground(active: boolean): void {
  hubKeepAliveInBackground = active
  if (active && hubUserId) {
    forceHubReconnectOrProbe()
  }
}

export function sendStopSessionKeepalive(payload: {
  runId?: string
  runIds?: string[]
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
      const sessions = parseAccountSessions(data)
      const session = sessions[0] ?? null
      const webClientCount = typeof data.webClientCount === 'number' ? data.webClientCount : 1
      lastAccountSessions = sessions
      lastWebClientCount = webClientCount
      for (const sub of hubSubs.values()) {
        sub.handlers.onAccountSessionSnapshot?.({ sessions, session, webClientCount })
      }
      return
    }
    if (type === 'account_session_changed') {
      const sessions = parseAccountSessions(data)
      const session = sessions[0] ?? null
      const webClientCount =
        typeof data.webClientCount === 'number' ? data.webClientCount : undefined
      const endedRunId = typeof data.endedRunId === 'string' ? data.endedRunId : undefined
      const endedRunIds = Array.isArray(data.endedRunIds)
        ? data.endedRunIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : undefined
      lastAccountSessions = sessions
      if (webClientCount !== undefined) lastWebClientCount = webClientCount
      for (const sub of hubSubs.values()) {
        sub.handlers.onAccountSessionChanged?.({
          sessions,
          session,
          webClientCount,
          endedRunId,
          endedRunIds,
        })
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
  lastAccountSessions = undefined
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
        lastAccountSessions = undefined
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
    lastAccountSessions = undefined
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
    if (lastAccountSessions !== undefined) {
      handlers.onAccountSessionSnapshot?.({
        sessions: lastAccountSessions,
        session: lastAccountSessions[0] ?? null,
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
