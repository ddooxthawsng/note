import { sendBuildRpc } from './buildHubSocket'
import type { PodHttpRequestSpec } from './podHttpValidator'
import type { K8sLogSourceRef, K8sLogTransport } from '@/tools/logs/k8sLogClient'

export interface PodHttpResponse {
  ok: boolean
  rawOutput: string
  stderr: string
  exitCode: number
  durationMs: number
  namespace: string
  podName: string
  container: string
  workload: string
  toolUsed: 'curl' | 'wget' | string
  transport: string
  truncated: boolean
}

export class PodHttpAgentError extends Error {
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'PodHttpAgentError'
    this.code = code
  }
}

function normalizeUrl(url: string): string {
  return (url || 'http://127.0.0.1:17420').trim().replace(/\/+$/, '')
}

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) }
  if (token.trim()) headers.Authorization = `Bearer ${token.trim()}`
  return headers
}

async function parseError(res: Response): Promise<PodHttpAgentError> {
  if (res.status === 404) {
    return new PodHttpAgentError(
      'Local Agent đang ở phiên bản cũ (chưa hỗ trợ gọi API trong Pod). Hãy cập nhật Local Agent v2.4.0 trở lên.',
      'AGENT_UPGRADE_REQUIRED',
    )
  }
  try {
    const text = await res.text()
    if (!text) return new PodHttpAgentError(`Agent lỗi HTTP ${res.status}`)
    const parsed = JSON.parse(text) as { error?: string; message?: string }
    return new PodHttpAgentError(parsed.error || parsed.message || text)
  } catch {
    return new PodHttpAgentError(`Agent lỗi HTTP ${res.status}`)
  }
}

export async function executePodHttpRequest(
  transport: K8sLogTransport,
  source: K8sLogSourceRef,
  opts: {
    workload?: string
    pod?: string
    container?: string
    request: PodHttpRequestSpec
    maskedValues?: string[]
  },
): Promise<PodHttpResponse> {
  const payload = {
    ...(source.envCfg ? { envCfg: source.envCfg } : {}),
    ...(source.cloudK8sRef ? { cloudK8sRef: source.cloudK8sRef } : {}),
    ...(source.namespace ? { namespace: source.namespace } : {}),
    ...(opts.workload ? { workload: opts.workload } : {}),
    ...(opts.pod ? { pod: opts.pod } : {}),
    ...(opts.container ? { container: opts.container } : {}),
    request: opts.request,
    ...(opts.maskedValues?.length ? { maskedValues: opts.maskedValues } : {}),
  }

  if (transport.kind === 'cloud-relay') {
    try {
      return await sendBuildRpc<PodHttpResponse>(
        transport.profileId,
        { type: 'k8s_pod_http', ...payload },
        35_000,
      )
    } catch (err) {
      const msg = (err as Error)?.message || String(err)
      if (/timeout|RPC failed/i.test(msg)) {
        throw new PodHttpAgentError(
          `Không nhận được phản hồi từ PC Agent (${msg}). Nếu Agent đang ở bản cũ < v2.4.0, hãy cập nhật Agent mới nhất.`,
        )
      }
      throw new PodHttpAgentError(msg)
    }
  }

  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 35_000)
  try {
    const res = await fetch(`${normalizeUrl(transport.agentUrl)}/api/k8s/pod-http`, {
      method: 'POST',
      headers: authHeaders(transport.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as PodHttpResponse
  } catch (err) {
    if (err instanceof PodHttpAgentError) throw err
    if ((err as Error)?.name === 'AbortError') {
      throw new PodHttpAgentError('Quá thời gian chờ phản hồi từ Local Agent (35s).')
    }
    throw new PodHttpAgentError((err as Error)?.message || String(err))
  } finally {
    window.clearTimeout(timer)
  }
}
