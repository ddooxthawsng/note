import type {
  PodHttpRequestSpec,
} from './podHttpValidator.ts';

export function rewriteSelfServicePodHttpSpec(
  spec: PodHttpRequestSpec,
  target: { namespace?: string; workload?: string; podName?: string },
): { rewrittenSpec: PodHttpRequestSpec; originalHost: string } | null {
  let svc = ''
  const rawWl = (target.workload || '').trim()
  if (rawWl) {
    const parts = rawWl.split('/')
    svc = (parts[parts.length - 1] || '').trim().toLowerCase()
  } else if (target.podName?.trim()) {
    const pod = target.podName.trim().toLowerCase()
    svc = pod
      .replace(/-[a-z0-9]{8,10}-[a-z0-9]{5}$/, '')
      .replace(/-\d+$/, '')
  }
  if (!svc) return null

  let parsed: URL
  try {
    parsed = new URL(spec.url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:') return null

  const hostLower = parsed.hostname.toLowerCase().replace(/\.$/, '')
  const ns = (target.namespace || '').trim().toLowerCase()
  const escapedSvc = svc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const isSelfHost =
    hostLower === svc ||
    (ns
      ? hostLower === `${svc}.${ns}` ||
        hostLower === `${svc}.${ns}.svc` ||
        hostLower === `${svc}.${ns}.svc.cluster.local`
      : new RegExp(`^${escapedSvc}\\.[a-z0-9-]+\\.svc(?:\\.cluster\\.local)?$`, 'i').test(hostLower))

  if (!isSelfHost) return null

  const originalHost = parsed.host
  const loopbackUrl = new URL(parsed.toString())
  loopbackUrl.hostname = '127.0.0.1'

  const hasHostHeader = spec.headers.some((h) => h.key.toLowerCase() === 'host')
  const headers = hasHostHeader
    ? spec.headers
    : [...spec.headers, { key: 'Host', value: originalHost }]

  return {
    originalHost,
    rewrittenSpec: {
      ...spec,
      url: loopbackUrl.toString(),
      headers,
    },
  }
}


export function posixShellQuote(value: string): string {
  const clean = String(value ?? '').replace(/\0/g, '')
  return `'${clean.replace(/'/g, `'\\''`)}'`
}

export function formatPodHttpSpecAsCurl(
  spec: PodHttpRequestSpec,
  opts?: { includeResponseHeaders?: boolean; multiline?: boolean },
): string {
  const parts: string[] = []
  let head = 'curl -sS'
  if (opts?.includeResponseHeaders) head += ' -i'
  if (spec.insecure) head += ' -k'
  if (spec.followRedirects) head += ' -L'
  if (spec.method === 'HEAD') {
    head += ' -I'
  } else {
    head += ` -X ${spec.method}`
  }
  head += ` ${posixShellQuote(spec.url)}`
  parts.push(head)
  for (const h of spec.headers) {
    if (!h.key.trim()) continue
    parts.push(`-H ${posixShellQuote(`${h.key.trim()}: ${h.value}`)}`)
  }
  if (spec.body.length > 0 && spec.method !== 'HEAD') {
    parts.push(`--data-raw ${posixShellQuote(spec.body)}`)
  }
  return parts.join(opts?.multiline === false ? ' ' : ' \\\n  ')
}

export function formatPodHttpSpecAsWget(
  spec: PodHttpRequestSpec,
  opts?: { includeResponseHeaders?: boolean; multiline?: boolean },
): string {
  const parts: string[] = []
  let head = spec.method === 'HEAD' ? 'wget -q --spider' : 'wget -qO-'
  if (opts?.includeResponseHeaders) head += ' -S'
  if (spec.insecure) head += ' --no-check-certificate'
  if (spec.method !== 'GET' && spec.method !== 'POST' && spec.method !== 'HEAD') {
    head += ` --method=${spec.method}`
  }
  parts.push(head)
  for (const h of spec.headers) {
    if (!h.key.trim()) continue
    parts.push(`--header=${posixShellQuote(`${h.key.trim()}: ${h.value}`)}`)
  }
  if (spec.method === 'POST') {
    // Always emit --post-data='' on empty POST so BusyBox wget doesn't downgrade to GET
    parts.push(`--post-data=${posixShellQuote(spec.body)}`)
  } else if (spec.body.length > 0 && spec.method !== 'HEAD') {
    parts.push(`--body-data=${posixShellQuote(spec.body)}`)
  }
  parts.push(posixShellQuote(spec.url))
  return parts.join(opts?.multiline === false ? ' ' : ' \\\n  ')
}
