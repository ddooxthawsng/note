import {
  buildAgentAuthHeaders,
  buildK8sSourcePayload as buildRequestPayload,
  createTimeoutSignal,
  fetchK8sPods,
  isAgentVersionAtLeast,
  K8sLogAgentError,
  normalizeAgentUrl,
  parseK8sLogAgentError as parseError,
  type AgentK8sSourceRef as K8sLogSourceRef,
  type AgentTransport as K8sLogTransport,
  type ListK8sPodsResponse as ListPodsResponse,
} from '../../shared/agent/agentTransport.ts'
import { connectBuildHub, sendBuildRpc, sendHubMessage, type RelayedK8sLogEvent } from '@/tools/build/buildHubSocket'
import type { K8sPodEventDto } from './types'

export {
  isAgentVersionAtLeast,
  K8sLogAgentError,
  type K8sLogSourceRef,
  type K8sLogTransport,
  type ListPodsResponse,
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

export async function listK8sPods(
  transport: K8sLogTransport,
  source: K8sLogSourceRef,
): Promise<ListPodsResponse> {
  return fetchK8sPods(transport, source, sendBuildRpc)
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
  const { signal, cleanup } = createTimeoutSignal(20_000)
  try {
    const res = await fetch(`${normalizeAgentUrl(transport.agentUrl)}/api/k8s/pod-events`, {
      method: 'POST',
      headers: buildAgentAuthHeaders(transport.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as PodEventsResponse
  } finally {
    cleanup()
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
      const res = await fetch(`${normalizeAgentUrl(transport.agentUrl)}/api/k8s/pod-logs`, {
        method: 'POST',
        headers: buildAgentAuthHeaders(transport.token, { 'Content-Type': 'application/json' }),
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
      void fetch(`${normalizeAgentUrl(transport.agentUrl)}/api/k8s/pod-logs/${encodeURIComponent(streamId)}/stop`, {
        method: 'POST',
        headers: buildAgentAuthHeaders(transport.token),
      }).catch(() => undefined)
    },
  }
}
