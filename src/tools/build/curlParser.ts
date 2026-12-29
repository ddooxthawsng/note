export interface ParsedCurlOutput {
  statusCode: number
  statusText: string
  headers: Record<string, string>
  body: string
  prettyBody: string
  isJson: boolean
  sizeBytes: number
  durationMs: number
}

export function detectCommandKind(command: string): 'curl' | 'shell' {
  const firstLine = (command || '').trim().split(/\r?\n/)[0]?.trim() || ''
  return /^(?:curl|wget)(?:\.exe)?(?:\s|$)/i.test(firstLine) ? 'curl' : 'shell'
}

export function extractCurlMethod(command: string): string {
  const normalized = normalizeMultilineForExec(command)
  if (/^wget(?:\.exe)?(?:\s|$)/i.test(normalized)) {
    const wgetMethod = normalized.match(/(?:^|\s)--method(?:\s+|=)['"]?([A-Za-z]+)['"]?/i)
    if (wgetMethod) return wgetMethod[1].toUpperCase()
    if (/(?:^|\s)(?:--post-data|--body-data|--post-file|--body-file)(?:\s+|=)/i.test(normalized)) {
      return 'POST'
    }
    if (/(?:^|\s)--spider(?:\s|$)/i.test(normalized)) {
      return 'HEAD'
    }
    return 'GET'
  }
  const explicit = normalized.match(/(?:^|\s)(?:-X|--request)(?:\s+|=)['"]?([A-Za-z]+)['"]?/i)
  if (explicit) return explicit[1].toUpperCase()
  if (/(?:^|\s)(?:-d|--data|--data-raw|--data-binary|--data-urlencode|--json|-F|--form)(?:\s+|=)/i.test(normalized)) {
    return 'POST'
  }
  if (/(?:^|\s)(?:-I|--head)(?:\s|$)/i.test(normalized)) {
    return 'HEAD'
  }
  return 'GET'
}

export function normalizeMultilineForExec(command: string): string {
  return String(command || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\\^]\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function prepareCurlForMetadataCapture(command: string): string {
  const normalized = normalizeMultilineForExec(command)
  if (!/^curl(?:\.exe)?(?:\s|$)/i.test(normalized)) return normalized
  if (/(?:^|\s)(?:-i|--include|-D|--dump-header)(?:\s|$)/i.test(normalized)) {
    return normalized
  }
  return normalized.replace(/^curl(?:\.exe)?/i, '$& -sS -i')
}

export function parseCurlOutput(raw: string, durationMs = 0): ParsedCurlOutput {
  const text = String(raw || '')
  const normalized = text.replace(/\r\n/g, '\n')
  const blocks = normalized.split('\n\n')
  let headerIdx = -1
  for (let i = 0; i < blocks.length; i += 1) {
    const trimmed = blocks[i].trim()
    if (/^HTTP\/\d(?:\.\d)?\s+\d{3}/i.test(trimmed)) {
      headerIdx = i
    } else if (headerIdx >= 0) {
      break
    }
  }

  let statusCode = 0
  let statusText = ''
  const headers: Record<string, string> = {}
  let body = text

  if (headerIdx >= 0) {
    const lines = blocks[headerIdx].split('\n')
    const statusMatch = lines[0].trim().match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})\s*(.*)$/i)
    if (statusMatch) {
      statusCode = Number.parseInt(statusMatch[1], 10)
      statusText = statusMatch[2].trim()
    }
    for (let i = 1; i < lines.length; i += 1) {
      const colon = lines[i].indexOf(':')
      if (colon > 0) {
        headers[lines[i].slice(0, colon).trim().toLowerCase()] = lines[i].slice(colon + 1).trim()
      }
    }
    body = blocks.slice(headerIdx + 1).join('\n\n')
  }

  const trimmedBody = body.trim()
  let isJson = false
  let prettyBody = body
  if (
    (trimmedBody.startsWith('{') && trimmedBody.endsWith('}')) ||
    (trimmedBody.startsWith('[') && trimmedBody.endsWith(']'))
  ) {
    try {
      prettyBody = JSON.stringify(JSON.parse(trimmedBody), null, 2)
      isJson = true
    } catch {
      isJson = false
      prettyBody = body
    }
  }

  const sizeBytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(body).length
      : body.length

  return {
    statusCode,
    statusText,
    headers,
    body,
    prettyBody,
    isJson,
    sizeBytes,
    durationMs,
  }
}

export function maskSecretsInText(text: string, secretValues: string[]): string {
  let out = String(text || '')
  for (const val of secretValues) {
    if (val && val.length >= 3) {
      out = out.split(val).join('••••••')
    }
  }
  return out
}

export interface CurlHeaderEntry {
  key: string
  value: string
}

export interface CurlBasicAuth {
  username: string
  password: string
}

export interface StructuredCurlRequest {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
  url: string
  headers: CurlHeaderEntry[]
  body: string
  basicAuth?: CurlBasicAuth | null
  insecure: boolean
  followRedirects: boolean
  hasUnsupportedFlags: boolean
  unsupportedFlags: string[]
}

const VALID_HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const
type SupportedHttpMethod = (typeof VALID_HTTP_METHODS)[number]

const CURL_VALUE_FLAGS = new Set([
  '-X',
  '--request',
  '-H',
  '--header',
  '-d',
  '--data',
  '--data-raw',
  '--data-binary',
  '--data-urlencode',
  '--json',
  '-F',
  '--form',
  '-u',
  '--user',
  '-A',
  '--user-agent',
  '-e',
  '--referer',
  '-b',
  '--cookie',
  '-c',
  '--cookie-jar',
  '-o',
  '--output',
  '-D',
  '--dump-header',
  '-w',
  '--write-out',
  '-m',
  '--max-time',
  '--connect-timeout',
  '--resolve',
  '-x',
  '--proxy',
  '--cacert',
  '--cert',
  '--key',
  '--url',
])

const SAFE_IGNORED_FLAGS = new Set([
  '-s',
  '-S',
  '-sS',
  '-Ss',
  '-i',
  '-v',
  '--verbose',
  '--silent',
  '--show-error',
  '--include',
  '--compressed',
])

const SAFE_IGNORED_CURL_VALUE_FLAGS = new Set([
  '-m',
  '--max-time',
  '--connect-timeout',
  '--noproxy',
  '--proto',
  '--proto-redir',
  '--max-redirs',
])

const SAFE_IGNORED_WGET_FLAGS = new Set([
  '-q',
  '--quiet',
  '-S',
  '--server-response',
  '-v',
  '--verbose',
  '-nv',
  '--no-verbose',
  '-O-',
  '-qO-',
  '-qSO-',
  '-SO-',
  '-SqO-',
  '--no-proxy',
])

function encodePreservingTemplateVars(raw: string): string {
  return String(raw || '')
    .split(/(\{\{[A-Za-z0-9_.-]+\}\})/)
    .map((part) => (/^\{\{[A-Za-z0-9_.-]+\}\}$/.test(part) ? part : encodeURIComponent(part)))
    .join('')
}

function parseBasicAuthPair(raw: string): CurlBasicAuth {
  const colonIdx = raw.indexOf(':')
  if (colonIdx < 0) return { username: raw, password: '' }
  return {
    username: raw.slice(0, colonIdx),
    password: raw.slice(colonIdx + 1),
  }
}

export function extractTemplateVarKeys(command: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const re = /\{\{([A-Za-z0-9_.-]+)\}\}/g
  const text = String(command || '')
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const key = match[1]
    if (!seen.has(key)) {
      seen.add(key)
      result.push(key)
    }
  }
  return result
}

export function resolveCommandVariables(
  command: string,
  vars: Record<string, string>,
  secretKeys: Iterable<string> = [],
  secretValues: string[] = [],
): { execCommand: string; previewCommand: string; missingVars: string[] } {
  const secretKeySet = new Set(secretKeys)
  const missingSet = new Set<string>()
  const missingVars: string[] = []
  const text = String(command || '')
  const re = /\{\{([A-Za-z0-9_.-]+)\}\}/g

  const execCommand = text.replace(re, (full, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      return vars[key]
    }
    if (!missingSet.has(key)) {
      missingSet.add(key)
      missingVars.push(key)
    }
    return full
  })

  const previewRaw = text.replace(re, (full, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      return secretKeySet.has(key) ? '••••••' : vars[key]
    }
    return full
  })

  return {
    execCommand,
    previewCommand: maskSecretsInText(previewRaw, secretValues),
    missingVars,
  }
}

function tokenizeCurlCommand(command: string): { tokens: string[]; hasShellOperator: boolean } {
  const input = String(command || '').replace(/\r\n/g, '\n')
  const tokens: string[] = []
  let hasShellOperator = false
  let i = 0
  const len = input.length

  while (i < len) {
    // Skip whitespace & line continuations outside quotes
    while (i < len) {
      const ch = input[i]
      if (ch === ' ' || ch === '\t' || ch === '\n') {
        i += 1
        continue
      }
      if ((ch === '\\' || ch === '^') && input[i + 1] === '\n') {
        i += 2
        continue
      }
      break
    }
    if (i >= len) break

    let current = ''
    let hasToken = false

    while (i < len) {
      const ch = input[i]
      if (ch === ' ' || ch === '\t' || ch === '\n') break
      if ((ch === '\\' || ch === '^') && input[i + 1] === '\n') {
        i += 2
        continue
      }

      if (ch === "'") {
        hasToken = true
        i += 1
        while (i < len && input[i] !== "'") {
          current += input[i]
          i += 1
        }
        if (i < len && input[i] === "'") i += 1
        continue
      }

      if (ch === '"') {
        hasToken = true
        i += 1
        while (i < len && input[i] !== '"') {
          if (input[i] === '\\' && i + 1 < len) {
            const next = input[i + 1]
            if (next === '"' || next === '\\') {
              current += next
              i += 2
              continue
            }
            if (next === '\n') {
              i += 2
              continue
            }
          }
          if (input[i] === '`' || (input[i] === '$' && input[i + 1] === '(')) {
            hasShellOperator = true
          }
          current += input[i]
          i += 1
        }
        if (i < len && input[i] === '"') i += 1
        continue
      }

      if (
        ch === '|' ||
        ch === ';' ||
        ch === '>' ||
        ch === '<' ||
        ch === '`' ||
        (ch === '&' && input[i + 1] === '&') ||
        (ch === '$' && input[i + 1] === '(')
      ) {
        hasShellOperator = true
        if (ch === '&' || ch === '$') {
          current += ch + input[i + 1]
          i += 2
        } else if (ch === '|' && input[i + 1] === '|') {
          current += '||'
          i += 2
        } else {
          current += ch
          i += 1
        }
        hasToken = true
        break
      }

      if (ch === '\\' && i + 1 < len) {
        hasToken = true
        current += input[i + 1]
        i += 2
        continue
      }

      hasToken = true
      current += ch
      i += 1
    }

    if (hasToken) {
      tokens.push(current)
    }
  }

  return { tokens, hasShellOperator }
}

function normalizeMethod(raw: string): SupportedHttpMethod | null {
  const upper = raw.trim().toUpperCase()
  return (VALID_HTTP_METHODS as readonly string[]).includes(upper)
    ? (upper as SupportedHttpMethod)
    : null
}

const WGET_VALUE_FLAGS = new Set([
  '-O',
  '--output-document',
  '--header',
  '--post-data',
  '--body-data',
  '--method',
  '-T',
  '--timeout',
  '-Y',
  '--proxy',
  '-U',
  '--user-agent',
])

export function extractCurlUrl(command: string): string | null {
  const normalized = normalizeMultilineForExec(command)
  const isWget = /^wget(?:\.exe)?(?:\s|$)/i.test(normalized)
  const isCurl = /^curl(?:\.exe)?(?:\s|$)/i.test(normalized)
  if (!isCurl && !isWget) return null
  const { tokens } = tokenizeCurlCommand(normalized)
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]
    if (!isWget && tok === '--url') {
      return tokens[i + 1] || null
    }
    if (!isWget && tok.startsWith('--url=')) {
      return tok.slice('--url='.length) || null
    }
    if ((isWget ? WGET_VALUE_FLAGS : CURL_VALUE_FLAGS).has(tok)) {
      i += 1
      continue
    }
    if (tok.startsWith('-')) {
      continue
    }
    return tok
  }
  return null
}

export function parseCurlToStructured(command: string): StructuredCurlRequest {
  const result: StructuredCurlRequest = {
    method: 'GET',
    url: '',
    headers: [],
    body: '',
    insecure: false,
    followRedirects: false,
    hasUnsupportedFlags: false,
    unsupportedFlags: [],
  }

  const trimmed = String(command || '').trim()
  if (!trimmed) return result

  const { tokens, hasShellOperator } = tokenizeCurlCommand(trimmed)
  if (hasShellOperator) {
    result.hasUnsupportedFlags = true
    result.unsupportedFlags.push('shell-operator')
  }

  const unsupportedSet = new Set<string>(result.unsupportedFlags)
  const addUnsupported = (flag: string) => {
    result.hasUnsupportedFlags = true
    if (!unsupportedSet.has(flag)) {
      unsupportedSet.add(flag)
      result.unsupportedFlags.push(flag)
    }
  }

  const isWget = tokens.length > 0 && /^wget(?:\.exe)?$/i.test(tokens[0])
  const isCurl = tokens.length > 0 && /^curl(?:\.exe)?$/i.test(tokens[0])
  if (!isCurl && !isWget) {
    addUnsupported(tokens[0] || 'command')
    return result
  }

  let explicitMethod = false
  let hasBody = false
  let useGetQuery = false
  let endOfFlags = false
  const bodyParts: string[] = []
  let usedJsonFlag = false

  if (isWget) {
    const readVal = (tok: string, idx: number): { value: string; nextIdx: number } => {
      const eqIdx = tok.indexOf('=')
      if (eqIdx > 0 && tok.startsWith('--')) {
        return { value: tok.slice(eqIdx + 1), nextIdx: idx }
      }
      return { value: tokens[idx + 1] ?? '', nextIdx: idx + 1 }
    }
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i]
      if (!endOfFlags && tok === '--') {
        endOfFlags = true
        continue
      }
      if (!endOfFlags) {
        if (SAFE_IGNORED_WGET_FLAGS.has(tok) || tok.startsWith('--max-redirect=')) {
          continue
        }
        if (tok === '-O' || tok === '--output-document' || tok.startsWith('--output-document=')) {
          const { value, nextIdx } = readVal(tok, i)
          i = nextIdx
          if (value !== '-') addUnsupported(`${tok} ${value}`)
          continue
        }
        if (tok === '-Y' || tok === '--proxy' || tok.startsWith('--proxy=')) {
          const { value, nextIdx } = readVal(tok, i)
          i = nextIdx
          if (value.trim().toLowerCase() !== 'off') addUnsupported(tok)
          continue
        }
        if (tok === '-T' || tok === '--timeout' || tok.startsWith('--timeout=')) {
          const { nextIdx } = readVal(tok, i)
          i = nextIdx
          continue
        }
        if (tok === '--no-check-certificate') {
          result.insecure = true
          continue
        }
        if (tok === '--spider') {
          result.method = 'HEAD'
          explicitMethod = true
          continue
        }
        if (tok === '--method' || tok.startsWith('--method=')) {
          const { value, nextIdx } = readVal(tok, i)
          i = nextIdx
          const m = normalizeMethod(value)
          if (m) {
            result.method = m
            explicitMethod = true
          } else if (value) {
            addUnsupported(`--method=${value}`)
          }
          continue
        }
        if (tok === '--header' || tok.startsWith('--header=')) {
          const { value, nextIdx } = readVal(tok, i)
          i = nextIdx
          const colonIdx = value.indexOf(':')
          if (colonIdx > 0) {
            result.headers.push({
              key: value.slice(0, colonIdx).trim(),
              value: value.slice(colonIdx + 1).trim(),
            })
          } else if (value.trim()) {
            addUnsupported(`--header=${value}`)
          }
          continue
        }
        if (tok === '-U' || tok === '--user-agent' || tok.startsWith('--user-agent=')) {
          const { value, nextIdx } = readVal(tok, i)
          i = nextIdx
          result.headers.push({ key: 'User-Agent', value })
          continue
        }
        if (
          tok === '--post-data' ||
          tok.startsWith('--post-data=') ||
          tok === '--body-data' ||
          tok.startsWith('--body-data=')
        ) {
          const { value, nextIdx } = readVal(tok, i)
          i = nextIdx
          bodyParts.push(value)
          hasBody = true
          continue
        }
        if (tok.startsWith('-') && tok !== '-') {
          addUnsupported(tok)
          if (WGET_VALUE_FLAGS.has(tok) && i + 1 < tokens.length) i += 1
          continue
        }
      }
      if (!result.url) {
        result.url = tok
      } else {
        addUnsupported(tok)
      }
    }
    result.body = bodyParts.join('&')
    if (hasBody && !explicitMethod) result.method = 'POST'
    return result
  }

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]

    if (!endOfFlags && tok === '--') {
      endOfFlags = true
      continue
    }
    if (endOfFlags) {
      if (!result.url) result.url = tok
      else addUnsupported(tok)
      continue
    }

    if (tok === '-X' || tok === '--request') {
      const next = tokens[++i] || ''
      const m = normalizeMethod(next)
      if (m) {
        result.method = m
        explicitMethod = true
      } else if (next) {
        addUnsupported(`-X ${next}`)
      }
      continue
    }
    if (tok.startsWith('--request=')) {
      const val = tok.slice('--request='.length)
      const m = normalizeMethod(val)
      if (m) {
        result.method = m
        explicitMethod = true
      } else {
        addUnsupported(tok)
      }
      continue
    }
    if (tok === '--url') {
      result.url = tokens[++i] || ''
      continue
    }
    if (tok.startsWith('--url=')) {
      result.url = tok.slice('--url='.length)
      continue
    }
    if (tok === '-u' || tok === '--user') {
      const rawUser = tokens[++i] ?? ''
      result.basicAuth = parseBasicAuthPair(rawUser)
      continue
    }
    if (tok.startsWith('--user=')) {
      result.basicAuth = parseBasicAuthPair(tok.slice('--user='.length))
      continue
    }
    if (tok === '-A' || tok === '--user-agent') {
      result.headers.push({ key: 'User-Agent', value: tokens[++i] ?? '' })
      continue
    }
    if (tok.startsWith('--user-agent=')) {
      result.headers.push({ key: 'User-Agent', value: tok.slice('--user-agent='.length) })
      continue
    }
    if (tok === '-e' || tok === '--referer') {
      result.headers.push({ key: 'Referer', value: tokens[++i] ?? '' })
      continue
    }
    if (tok.startsWith('--referer=')) {
      result.headers.push({ key: 'Referer', value: tok.slice('--referer='.length) })
      continue
    }
    if (tok === '-b' || tok === '--cookie') {
      result.headers.push({ key: 'Cookie', value: tokens[++i] ?? '' })
      continue
    }
    if (tok.startsWith('--cookie=')) {
      result.headers.push({ key: 'Cookie', value: tok.slice('--cookie='.length) })
      continue
    }
    if (tok === '-H' || tok === '--header') {
      const rawHeader = tokens[++i] || ''
      const colonIdx = rawHeader.indexOf(':')
      if (colonIdx > 0) {
        result.headers.push({
          key: rawHeader.slice(0, colonIdx).trim(),
          value: rawHeader.slice(colonIdx + 1).trim(),
        })
      } else if (rawHeader.trim()) {
        addUnsupported(`-H ${rawHeader}`)
      }
      continue
    }
    if (tok.startsWith('--header=')) {
      const rawHeader = tok.slice('--header='.length)
      const colonIdx = rawHeader.indexOf(':')
      if (colonIdx > 0) {
        result.headers.push({
          key: rawHeader.slice(0, colonIdx).trim(),
          value: rawHeader.slice(colonIdx + 1).trim(),
        })
      } else if (rawHeader.trim()) {
        addUnsupported(tok)
      }
      continue
    }
    if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--json'
    ) {
      const next = tokens[++i] ?? ''
      bodyParts.push(next)
      hasBody = true
      if (tok === '--json') usedJsonFlag = true
      continue
    }
    if (
      tok.startsWith('--data=') ||
      tok.startsWith('--data-raw=') ||
      tok.startsWith('--data-binary=') ||
      tok.startsWith('--json=')
    ) {
      const eq = tok.indexOf('=')
      bodyParts.push(tok.slice(eq + 1))
      hasBody = true
      if (tok.startsWith('--json=')) usedJsonFlag = true
      continue
    }
    if (tok === '--data-urlencode' || tok.startsWith('--data-urlencode=')) {
      const rawData =
        tok === '--data-urlencode' ? (tokens[++i] ?? '') : tok.slice('--data-urlencode='.length)
      const eqIdx = rawData.indexOf('=')
      if (eqIdx > 0) {
        bodyParts.push(`${rawData.slice(0, eqIdx)}=${encodePreservingTemplateVars(rawData.slice(eqIdx + 1))}`)
      } else {
        bodyParts.push(encodePreservingTemplateVars(rawData))
      }
      hasBody = true
      continue
    }
    if (tok === '-G' || tok === '--get') {
      useGetQuery = true
      continue
    }
    if (tok === '-k' || tok === '--insecure') {
      result.insecure = true
      continue
    }
    if (tok === '-L' || tok === '--location') {
      result.followRedirects = true
      continue
    }
    if (tok === '-I' || tok === '--head') {
      result.method = 'HEAD'
      explicitMethod = true
      continue
    }
    const eqPos = tok.indexOf('=')
    const flagBase = eqPos > 0 ? tok.slice(0, eqPos) : tok
    if (SAFE_IGNORED_CURL_VALUE_FLAGS.has(flagBase)) {
      if (eqPos < 0 && i + 1 < tokens.length) i += 1
      continue
    }
    if (SAFE_IGNORED_FLAGS.has(tok) || /^-[sSiv]+$/.test(tok)) {
      continue
    }
    if (tok.startsWith('-') && tok !== '-') {
      addUnsupported(tok)
      if (CURL_VALUE_FLAGS.has(tok) && i + 1 < tokens.length) {
        i += 1
      }
      continue
    }
    if (!result.url) {
      result.url = tok
    } else {
      addUnsupported(tok)
    }
  }

  if (useGetQuery && bodyParts.length > 0) {
    const qs = bodyParts.join('&')
    if (result.url) {
      result.url += result.url.includes('?') ? `&${qs}` : `?${qs}`
    }
    result.body = ''
  } else {
    result.body = bodyParts.join('&')
    if (usedJsonFlag) {
      if (!explicitMethod) result.method = 'POST'
      const hasContentType = result.headers.some((h) => h.key.toLowerCase() === 'content-type')
      if (!hasContentType) {
        result.headers.push({ key: 'Content-Type', value: 'application/json' })
      }
    } else if (hasBody && !explicitMethod) {
      result.method = 'POST'
    }
  }

  return result
}

function escapeDoubleQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function escapeSingleQuoted(value: string): string {
  return value.replace(/'/g, `'\\''`)
}

export function buildCurlFromStructured(
  req: Omit<StructuredCurlRequest, 'hasUnsupportedFlags' | 'unsupportedFlags'>,
): string {
  const parts: string[] = []
  let head = 'curl'
  if (req.insecure) head += ' -k'
  if (req.followRedirects) head += ' -L'
  if (req.method && req.method !== 'GET') {
    head += ` -X ${req.method}`
  }
  const cleanUrl = (req.url || '').trim()
  if (cleanUrl) {
    head += ` "${escapeDoubleQuoted(cleanUrl)}"`
  }
  parts.push(head)

  if (req.basicAuth && (req.basicAuth.username || req.basicAuth.password)) {
    parts.push(`-u "${escapeDoubleQuoted(`${req.basicAuth.username}:${req.basicAuth.password}`)}"`)
  }

  for (const h of req.headers || []) {
    const k = h.key.trim()
    if (!k) continue
    parts.push(`-H "${escapeDoubleQuoted(`${k}: ${h.value}`)}"`)
  }

  const body = req.body || ''
  if (body.trim()) {
    parts.push(`--data-raw '${escapeSingleQuoted(body)}'`)
  }

  return parts.join(' \\\n  ')
}
