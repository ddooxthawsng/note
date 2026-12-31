export const DEFAULT_LOCAL_AGENT_URL = 'http://127.0.0.1:17420'

export interface AgentK8sEnvConfigLike {
  sourceType?: 'kubeconfig' | 'manifest' | 'web-api' | 'web-file' | string
  kubeconfigPath?: string
  kubeContext?: string
  namespace?: string
  manifestPath?: string
  webApiUrl?: string
  webApiToken?: string
  webFilePath?: string
  webFileName?: string
  webFileContent?: string
}

export type AgentTransport =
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

export interface AgentK8sSourceRef {
  envCfg?: Partial<AgentK8sEnvConfigLike>
  cloudK8sRef?: { configId: string; envId: string }
  namespace?: string
  workloadFilter?: string
}

export function normalizeAgentUrl(
  agentUrl?: string,
  fallback = DEFAULT_LOCAL_AGENT_URL,
): string {
  return (agentUrl || fallback).trim().replace(/\/+$/, '')
}

export function buildAgentAuthHeaders(
  token: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) }
  if (token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`
  }
  return headers
}

export async function parseAgentHttpErrorText(
  res: Response,
  fallbackPrefix = 'Agent error',
): Promise<string> {
  try {
    const text = await res.text()
    if (!text) return `${fallbackPrefix} (${res.status})`
    const parsed = JSON.parse(text) as { error?: string; message?: string }
    return parsed.error || parsed.message || text
  } catch {
    return `${fallbackPrefix} (${res.status})`
  }
}

export function createTimeoutSignal(timeoutMs: number): {
  signal: AbortSignal
  cleanup: () => void
} {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(timeoutMs), cleanup: () => {} }
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  }
}

export function isAgentVersionAtLeast(version: string | undefined, minVersion: string): boolean {
  if (!version || typeof version !== 'string') return false
  const parse = (raw: string): number[] | null => {
    const clean = raw.trim().replace(/^v/i, '')
    if (!/^\d+(?:\.\d+)*$/.test(clean)) return null
    return clean.split('.').map((n) => Number.parseInt(n, 10))
  }
  const a = parse(version)
  const b = parse(minVersion)
  if (!a || !b) return false
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i += 1) {
    const na = a[i] ?? 0
    const nb = b[i] ?? 0
    if (na > nb) return true
    if (na < nb) return false
  }
  return true
}

export interface K8sContainerStatusDto {
  name: string
  image: string
  ready: boolean
  restartCount: number
  state: 'running' | 'waiting' | 'terminated' | 'unknown' | string
  reason: string
  exitCode: number | null
  lastTerminationReason: string
  lastExitCode: number | null
}

export interface K8sPodSummary {
  name: string
  namespace: string
  phase: string
  podIP: string
  nodeName: string
  createdAt: string
  ageSec: number
  ownerWorkload: string
  readyCount: number
  totalContainers: number
  restarts: number
  statusReason: string
  containers: K8sContainerStatusDto[]
  initContainers: K8sContainerStatusDto[]
}

export interface ListK8sPodsResponse {
  ok: boolean
  transport: string
  namespace: string
  namespaces: string[]
  pods: K8sPodSummary[]
}

export class K8sLogAgentError extends Error {
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'K8sLogAgentError'
    this.code = code
  }
}

export function buildK8sSourcePayload(
  source: AgentK8sSourceRef,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    ...(source.envCfg ? { envCfg: source.envCfg } : {}),
    ...(source.cloudK8sRef ? { cloudK8sRef: source.cloudK8sRef } : {}),
    ...(source.namespace ? { namespace: source.namespace } : {}),
    ...(source.workloadFilter ? { workloadFilter: source.workloadFilter } : {}),
    ...(extra ?? {}),
  }
}

export async function parseK8sLogAgentError(res: Response): Promise<K8sLogAgentError> {
  if (res.status === 404) {
    return new K8sLogAgentError(
      'Local Agent đang ở phiên bản cũ (chưa hỗ trợ API K8s Pod Logs). Hãy tải & chạy bộ cài 1-click mới nhất để nâng cấp.',
      'AGENT_UPGRADE_REQUIRED',
    )
  }
  return new K8sLogAgentError(await parseAgentHttpErrorText(res, 'Agent lỗi HTTP'))
}

export async function fetchK8sPods(
  transport: AgentTransport,
  source: AgentK8sSourceRef,
  sendRpc: <T>(profileId: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<T>,
): Promise<ListK8sPodsResponse> {
  const payload = buildK8sSourcePayload(source)
  if (transport.kind === 'cloud-relay') {
    return sendRpc<ListK8sPodsResponse>(
      transport.profileId,
      { type: 'k8s_list_pods', ...payload },
      25_000,
    )
  }
  const { signal, cleanup } = createTimeoutSignal(25_000)
  try {
    const res = await fetch(`${normalizeAgentUrl(transport.agentUrl)}/api/k8s/pods`, {
      method: 'POST',
      headers: buildAgentAuthHeaders(transport.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) throw await parseK8sLogAgentError(res)
    return (await res.json()) as ListK8sPodsResponse
  } finally {
    cleanup()
  }
}
