import {
  buildAgentAuthHeaders,
  createTimeoutSignal,
  normalizeAgentUrl,
  parseAgentHttpErrorText,
  type AgentK8sSourceRef as K8sLogSourceRef,
  type AgentTransport as K8sLogTransport,
} from '../../shared/agent/agentTransport.ts'
import { sendBuildRpc } from './buildHubSocket'
import type { PodHttpRequestSpec } from './podHttpValidator'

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

async function parseError(res: Response): Promise<PodHttpAgentError> {
  if (res.status === 404) {
    return new PodHttpAgentError(
      'Local Agent đang ở phiên bản cũ (chưa hỗ trợ gọi API trong Pod). Hãy cập nhật Local Agent v2.4.0 trở lên.',
      'AGENT_UPGRADE_REQUIRED',
    )
  }
  return new PodHttpAgentError(await parseAgentHttpErrorText(res, 'Agent lỗi HTTP'))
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

  const { signal, cleanup } = createTimeoutSignal(35_000)
  try {
    const res = await fetch(`${normalizeAgentUrl(transport.agentUrl)}/api/k8s/pod-http`, {
      method: 'POST',
      headers: buildAgentAuthHeaders(transport.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) throw await parseError(res)
    return (await res.json()) as PodHttpResponse
  } catch (err) {
    if (err instanceof PodHttpAgentError) throw err
    if ((err as Error)?.name === 'AbortError' || (err as Error)?.name === 'TimeoutError') {
      throw new PodHttpAgentError('Quá thời gian chờ phản hồi từ Local Agent (35s).')
    }
    throw new PodHttpAgentError((err as Error)?.message || String(err))
  } finally {
    cleanup()
  }
}
