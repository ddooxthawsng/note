import { connectBuildHub, sendBuildRpc, sendHubMessage, type RelayedK8sLogEvent } from '@/tools/build/buildHubSocket'
import type { K8sEnvConfig } from '@/tools/build/buildProfiles'
import type { K8sPodEventDto, K8sPodSummary } from './types'

export class K8sLogAgentError extends Error {
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'K8sLogAgentError'
    this.code = code
  }
}

export type K8sLogTransport =
  | {
      kind: 'local'
      agentUrl: string
      token: string
      agentVersion?: string
    }
  | {
      kind: 'cloud-relay'
      userId: string
      profileId: string
      machineName?: string
      agentVersion?: string
    }

export interface K8sLogSourceRef {
  envCfg?: Partial<K8sEnvConfig>
  cloudK8sRef?: { configId: string; envId: string }
  namespace?: string
  workloadFilter?: string
}

export interface ListPodsResponse {
  ok: boolean
  transport: string
  namespace: string
  namespaces: string[]
  pods: K8sPodSummary[]
}

export interface PodEventsResponse {
  ok: boolean
  transport: string
  namespace: string
  pod: string
  events: K8sPodEventDto[]
}

export interface PodLogStreamCallbacks {
  onStart?: (meta: { streamId: string; pod?: string; container?: string; transport?: string }) => void
  onChunk: (data: string) => void
  onEnd?: (info: { ok: boolean; reason?: string; error?: string }) => void
  onError?: (err: Error) => void
}

function normalizeUrl(url: string): string {
  return (url || 'http://127.0.0.1:17420').trim().replace(/\/+$/, '')
}

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) }
  if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`
  return headers
}

async function parseError(res: Response): Promise<K8sLogAgentError> {
  if (res.status === 404) {
    return new K8sLogAgentError(
      'Local Agent đang ở phiên bản cũ (chưa hỗ trợ API K8s Pod Logs). Hãy tải & chạy bộ cài 1-click mới nhất để nâng cấp.',
      'AGENT_UPGRADE_REQUIRED',
    )
  }
  try {
    const text = await res.text()
    if (!text) return new K8sLogAgentError(`Agent lỗi HTTP ${res.status}`)
    const parsed = JSON.parse(text) as { error?: string; message?: string }
    return new K8sLogAgentError(parsed.error || parsed.message || text)
  } catch {
    return new K8sLogAgentError(`Agent lỗi HTTP ${res.status}`)
  }
}

function buildRequestPayload(source: K8sLogSourceRef, extra?: Record<string, unknown>): Record<string, unknown> {
  return {
    ...(source.envCfg ? { envCfg: source.envCfg } : {}),
    ...(source.cloudK8sRef ? { cloudK8sRef: source.cloudK8sRef } : {}),
    ...(source.namespace ? { namespace: source.namespace } : {}),
    ...(source.workloadFilter ? { workloadFilter: source.workloadFilter } : {}),
    ...(extra ?? {}),
  }
}

export async function listK8sPods(
  transport: K8sLogTransport,
  source: K8sLogSourceRef,
): Promise<ListPodsResponse> {
  const payload = buildRequestPayload(source)
  if (transport.kind === 'cloud-relay') {
    return sendBuildRpc<ListPodsResponse>(
      transport.profileId,
      { type: 'k8s_list_pods', ...payload },
      25_000,
    )
  }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 25_000)
  try {
    const res = await fetch(`${normalizeUrl(transport.agentUrl)}/api/k8s/pods`, {
      method: 'POST',
      headers: authHeaders(transport.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as ListPodsResponse
  } finally {
    window.clearTimeout(timer)
  }
}

export async function fetchK8sPodEvents(
  transport: K8sLogTransport,
  source: K8sLogSourceRef,
  pod: string,
): Promise<PodEventsResponse> {
  const payload = buildRequestPayload(source, { pod })
  if (transport.kind === 'cloud-relay') {
    return sendBuildRpc<PodEventsResponse>(
      transport.profileId,
      { type: 'k8s_pod_events', ...payload },
      20_000,
    )
  }
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 20_000)
  try {
    const res = await fetch(`${normalizeUrl(transport.agentUrl)}/api/k8s/pod-events`, {
      method: 'POST',
      headers: authHeaders(transport.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as PodEventsResponse
  } finally {
    window.clearTimeout(timer)
  }
}

export function startK8sPodLogs(
  transport: K8sLogTransport,
  source: K8sLogSourceRef,
  opts: {
    pod: string
    container?: string
    tailLines?: number
    sinceSeconds?: number
    previous?: boolean
    follow?: boolean
  },
  callbacks: PodLogStreamCallbacks,
): { streamId: string; stop: () => void } {
  const streamId = `k8slog_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const payload = buildRequestPayload(source, {
    streamId,
    pod: opts.pod,
    ...(opts.container ? { container: opts.container } : {}),
    tailLines: opts.tailLines ?? 500,
    ...(opts.sinceSeconds ? { sinceSeconds: opts.sinceSeconds } : {}),
    previous: Boolean(opts.previous),
    follow: Boolean(opts.follow),
    timestamps: true,
  })

  let closed = false

  if (transport.kind === 'cloud-relay') {
    let unsub: (() => void) | null = null
    const cleanup = () => {
      if (unsub) {
        unsub()
        unsub = null
      }
    }
    unsub = connectBuildHub(transport.userId, {
      onConnectionChange: (connected) => {
        if (!connected && !closed) {
          closed = true
          cleanup()
          callbacks.onError?.(new Error('Mất kết nối Build Hub WebSocket khi đang stream log.'))
        }
      },
      onK8sLogEvent: (msg: RelayedK8sLogEvent) => {
        if (closed || msg.event.streamId !== streamId) return
        const evt = msg.event
        if (evt.type === 'log_start') {
          callbacks.onStart?.({
            streamId,
            pod: evt.pod,
            container: evt.container,
            transport: evt.transport,
          })
        } else if (evt.type === 'log_chunk' && evt.data) {
          callbacks.onChunk(evt.data)
        } else if (evt.type === 'log_end') {
          closed = true
          cleanup()
          callbacks.onEnd?.({ ok: Boolean(evt.ok), reason: evt.reason, error: evt.error })
        } else if (evt.type === 'log_error') {
          closed = true
          cleanup()
          callbacks.onError?.(new Error(evt.error || 'Lỗi stream log từ PC Agent'))
        }
      },
    })

    const sent = sendHubMessage({
      type: 'k8s_logs_start',
      targetProfileId: transport.profileId,
      ...payload,
    })
    if (!sent) {
      closed = true
      cleanup()
      callbacks.onError?.(new Error('Chưa kết nối Build Hub WebSocket.'))
    }

    return {
      streamId,
      stop: () => {
        if (closed) return
        closed = true
        cleanup()
        sendHubMessage({
          type: 'k8s_logs_stop',
          targetProfileId: transport.profileId,
          streamId,
        })
      },
    }
  }

  // Local HTTP NDJSON streaming
  const controller = new AbortController()
  void (async () => {
    try {
      const res = await fetch(`${normalizeUrl(transport.agentUrl)}/api/k8s/pod-logs`, {
        method: 'POST',
        headers: authHeaders(transport.token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      if (!res.ok) throw await parseError(res)
      if (!res.body) throw new Error('Agent không hỗ trợ stream NDJSON.')

      const reader = res.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let remainder = ''

      while (!closed) {
        const { done, value } = await reader.read()
        if (done) break
        remainder += decoder.decode(value, { stream: true })
        const lines = remainder.split('\n')
        remainder = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          try {
            const evt = JSON.parse(trimmed) as RelayedK8sLogEvent['event']
            if (evt.type === 'log_start') {
              callbacks.onStart?.({
                streamId,
                pod: evt.pod,
                container: evt.container,
                transport: evt.transport,
              })
            } else if (evt.type === 'log_chunk' && evt.data) {
              callbacks.onChunk(evt.data)
            } else if (evt.type === 'log_end') {
              closed = true
              callbacks.onEnd?.({ ok: Boolean(evt.ok), reason: evt.reason, error: evt.error })
            }
          } catch {
            // Ignore malformed NDJSON line
          }
        }
      }
      if (!closed) {
        closed = true
        callbacks.onEnd?.({ ok: true, reason: 'eof' })
      }
    } catch (err) {
      if (closed) return
      closed = true
      if ((err as Error)?.name === 'AbortError') {
        callbacks.onEnd?.({ ok: true, reason: 'stopped' })
      } else {
        callbacks.onError?.(err instanceof Error ? err : new Error(String(err)))
      }
    }
  })()

  return {
    streamId,
    stop: () => {
      if (closed) return
      closed = true
      controller.abort()
      void fetch(`${normalizeUrl(transport.agentUrl)}/api/k8s/pod-logs/${encodeURIComponent(streamId)}/stop`, {
        method: 'POST',
        headers: authHeaders(transport.token),
      }).catch(() => undefined)
    },
  }
}

export function isAgentVersionAtLeast(version: string | undefined, target: string): boolean {
  if (!version) return false
  const pa = version.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = target.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const a = pa[i] ?? 0
    const b = pb[i] ?? 0
    if (a > b) return true
    if (a < b) return false
  }
  return true
}
