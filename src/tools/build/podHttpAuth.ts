import type {
  PodHttpRequestSpec,
} from './podHttpValidator.ts'

export function encodeBase64Utf8(input: string): string {
  if (typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(input)
    let binary = ''
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i])
    }
    return btoa(binary)
  }
  const bufCtor = (globalThis as { Buffer?: { from: (s: string, enc: string) => { toString: (e: string) => string } } }).Buffer
  if (bufCtor) {
    return bufCtor.from(input, 'utf8').toString('base64')
  }
  throw new Error('Cannot encode Base64 in current runtime')
}


export function injectAuthHeaderIntoSpec(
  spec: PodHttpRequestSpec,
  headerName: string,
  tokenValue: string,
  prefix = 'Bearer ',
): PodHttpRequestSpec {
  const cleanHeader = (headerName || '').trim()
  if (!cleanHeader || !tokenValue) return spec
  if (/[\r\n\0]/.test(cleanHeader) || /[\r\n\0]/.test(tokenValue) || /[\r\n\0]/.test(prefix)) {
    return spec
  }
  const value = `${prefix}${tokenValue}`
  const filtered = spec.headers.filter((h) => h.key.toLowerCase() !== cleanHeader.toLowerCase())
  filtered.push({ key: cleanHeader, value })
  return { ...spec, headers: filtered }
}

const AUTO_TOKEN_PATHS = [
  'data.accessToken',
  'data.access_token',
  'data.token',
  'data.jwt',
  'data.idToken',
  'data.id_token',
  'result.accessToken',
  'result.access_token',
  'result.token',
  'access_token',
  'accessToken',
  'token',
  'id_token',
  'jwt',
  'data',
]

function readJsonPathValue(root: unknown, rawPath: string): unknown {
  const normalized = rawPath.trim().replace(/^\$\.?/, '')
  if (!normalized) return undefined
  const parts: Array<string | number> = []
  const re = /([^.[\]]+)|\[(\d+)\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(normalized)) !== null) {
    if (m[2] !== undefined) parts.push(Number.parseInt(m[2], 10))
    else if (m[1]) parts.push(m[1])
  }
  let curr: unknown = root
  for (const part of parts) {
    if (curr === null || curr === undefined) return undefined
    if (typeof part === 'number') {
      if (!Array.isArray(curr) || part < 0 || part >= curr.length) return undefined
      curr = curr[part]
    } else {
      if (typeof curr !== 'object' || Array.isArray(curr)) return undefined
      curr = (curr as Record<string, unknown>)[part]
    }
  }
  return curr
}

export function extractTokenByPath(
  rawResponseBody: string,
  explicitPath?: string,
): { token: string | null; matchedPath: string | null; errorVi?: string } {
  const cleaned = String(rawResponseBody || '').replace(/^\uFEFF/, '').trim()
  if (!cleaned) {
    return { token: null, matchedPath: null, errorVi: 'Response lấy token trống.' }
  }

  let parsed: unknown = undefined
  let isJson = false
  try {
    parsed = JSON.parse(cleaned)
    isJson = true
  } catch {
    isJson = false
  }

  if (isJson) {
    const customPath = (explicitPath || '').trim()
    if (customPath) {
      const val = readJsonPathValue(parsed, customPath)
      if (typeof val === 'string' && val.trim()) {
        return { token: val.trim(), matchedPath: customPath }
      }
      return {
        token: null,
        matchedPath: null,
        errorVi: `Không tìm thấy chuỗi token tại đường dẫn "${customPath}".`,
      }
    }

    for (const candidate of AUTO_TOKEN_PATHS) {
      const val = readJsonPathValue(parsed, candidate)
      if (typeof val === 'string' && val.trim().length >= 8 && !/\s/.test(val.trim())) {
        return { token: val.trim(), matchedPath: candidate }
      }
    }

    return {
      token: null,
      matchedPath: null,
      errorVi:
        'Không tự dò thấy token trong JSON (đã thử data.accessToken, data.token, access_token, token...). Hãy chỉ định rõ JSON Path.',
    }
  }

  // Raw single-line token fallback (ignore HTML error pages)
  if (!cleaned.includes('\n') && !cleaned.startsWith('<') && cleaned.length >= 8 && cleaned.length <= 8192) {
    return { token: cleaned, matchedPath: '(raw-body)' }
  }

  return {
    token: null,
    matchedPath: null,
    errorVi: 'Response lấy token không phải JSON hoặc chuỗi token hợp lệ.',
  }
}

export function buildTokenCurlFromTemplate(opts: {
  method: 'POST' | 'GET'
  url: string
  placement: 'iam-basic' | 'json' | 'headers' | 'form' | 'custom'
  headers?: Array<{ key: string; value: string }>
  bodyTemplate?: string
  senderApp: string
  receiverApp: string
  secret: string
  vars?: Record<string, string>
  insecure?: boolean
}): string {
  const basicAuth = encodeBase64Utf8(`${opts.senderApp}:${opts.secret}`)
  const lookup: Record<string, string> = {
    ...(opts.vars ?? {}),
    APP_SEND: opts.senderApp,
    APP_RECV: opts.receiverApp,
    APP_SECRET: opts.secret,
    BASIC_AUTH: basicAuth,
  }
  const replaceVars = (str: string) =>
    String(str || '').replace(/\{\{([A-Za-z0-9_.-]+)\}\}/g, (full, k: string) =>
      Object.prototype.hasOwnProperty.call(lookup, k) ? lookup[k] : full,
    )

  const resolvedUrl = replaceVars(opts.url).trim()
  const headers: Array<{ key: string; value: string }> = (opts.headers ?? [])
    .filter((h) => h.key.trim())
    .map((h) => ({ key: h.key.trim(), value: replaceVars(h.value) }))

  let body = ''
  if (opts.placement === 'iam-basic') {
    if (!headers.some((h) => h.key.toLowerCase() === 'authorization')) {
      headers.push({ key: 'Authorization', value: `Basic ${basicAuth}` })
    }
    if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) {
      headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' })
    }
    if (!headers.some((h) => h.key.toLowerCase() === 'accept')) {
      headers.push({ key: 'Accept', value: 'application/json' })
    }
  }
  if (opts.method !== 'GET') {
    if (opts.placement === 'iam-basic') {
      if (opts.bodyTemplate?.trim()) {
        body = replaceVars(opts.bodyTemplate.trim())
      } else {
        const recv = opts.receiverApp.trim()
        body = recv
          ? `grant_type=client_credentials&audience=${encodeURIComponent(recv)}`
          : 'grant_type=client_credentials'
      }
    } else if (opts.placement === 'json') {
      if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) {
        headers.push({ key: 'Content-Type', value: 'application/json' })
      }
      const tpl =
        opts.bodyTemplate?.trim() ||
        '{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}'
      body = replaceVars(tpl)
    } else if (opts.placement === 'form') {
      if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) {
        headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' })
      }
      const tpl =
        opts.bodyTemplate?.trim() ||
        'client_id={{APP_SEND}}&client_secret={{APP_SECRET}}&audience={{APP_RECV}}&grant_type=client_credentials'
      body = replaceVars(tpl)
    } else if (opts.placement === 'custom') {
      body = replaceVars(opts.bodyTemplate || '')
    }
  }

  if (opts.placement === 'headers' && (!opts.headers || opts.headers.length === 0)) {
    headers.push({ key: 'X-Sender-App', value: opts.senderApp })
    headers.push({ key: 'X-Receiver-App', value: opts.receiverApp })
    headers.push({ key: 'X-App-Secret', value: opts.secret })
  }

  const escDouble = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const escSingle = (s: string) => s.replace(/'/g, `'\\''`)
  const parts: string[] = []
  let head = 'curl'
  if (opts.insecure) head += ' -k'
  if (opts.method !== 'GET') head += ` -X ${opts.method}`
  head += ` "${escDouble(resolvedUrl)}"`
  parts.push(head)
  for (const h of headers) {
    parts.push(`-H "${escDouble(`${h.key}: ${h.value}`)}"`)
  }
  if (body.trim()) {
    parts.push(`--data-raw '${escSingle(body)}'`)
  }
  return parts.join(' \\\n  ')
}
