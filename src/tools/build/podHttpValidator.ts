export type PodHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export interface PodHttpHeader {
  key: string
  value: string
}

export interface PodHttpRequestSpec {
  method: PodHttpMethod
  url: string
  headers: PodHttpHeader[]
  body: string
  insecure: boolean
  followRedirects: boolean
  timeoutSec: number
  preferTool?: 'auto' | 'curl' | 'wget'
}

export type PodHttpCompileResult =
  | { ok: true; spec: PodHttpRequestSpec }
  | { ok: false; ruleCode: string; errorVi: string }

export const MAX_POD_HTTP_BODY_BYTES = 256 * 1024
export const MAX_POD_HTTP_TIMEOUT_SEC = 25
export const DEFAULT_POD_HTTP_TIMEOUT_SEC = 25

const VALID_METHODS = new Set<PodHttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
])

const FORBIDDEN_CURL_FLAGS = new Set([
  '-o',
  '--output',
  '-O',
  '--remote-name',
  '--remote-header-name',
  '-J',
  '-T',
  '--upload-file',
  '-F',
  '--form',
  '--form-string',
  '-K',
  '--config',
  '-c',
  '--cookie-jar',
  '-D',
  '--dump-header',
  '--trace',
  '--trace-ascii',
  '--trace-time',
  '--stderr',
  '--unix-socket',
  '--abstract-unix-socket',
  '-x',
  '--proxy',
  '--preproxy',
  '--proxy-user',
  '-U',
  '--netrc',
  '--netrc-file',
  '--netrc-optional',
  '--libcurl',
  '-w',
  '--write-out',
  '-E',
  '--cert',
  '--key',
  '--cacert',
  '--capath',
  '--crlfile',
  '--output-dir',
  '--create-dirs',
])

const ALLOWED_VALUE_FLAGS = new Set([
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
  '-u',
  '--user',
  '-A',
  '--user-agent',
  '-e',
  '--referer',
  '-b',
  '--cookie',
  '-m',
  '--max-time',
  '--connect-timeout',
  '--url',
])

const SAFE_IGNORED_FLAGS = new Set([
  '-s',
  '-S',
  '-sS',
  '-Ss',
  '-i',
  '--silent',
  '--show-error',
  '--include',
  '--compressed',
  '-v',
  '--verbose',
])

const BLOCKED_EXACT_HOSTS = new Set([
  '0.0.0.0',
  '::',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  'kubernetes',
  'kubernetes.default',
  'kubernetes.default.svc',
  'kubernetes.default.svc.cluster.local',
])

function encodeBase64Utf8(input: string): string {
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

export function isBlockedPodHttpHost(hostname: string): boolean {
  const host = (hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!host) return true
  if (BLOCKED_EXACT_HOSTS.has(host)) return true
  if (host.startsWith('169.254.')) return true
  if (host.startsWith('::ffff:169.254.')) return true
  if (host.startsWith('::ffff:a9fe:')) return true
  if (host === 'fd00:ec2::254') return true
  if (/^fe80:/i.test(host)) return true
  if (/^kubernetes(?:\.default(?:\.svc(?:\..+)?)?)?$/i.test(host)) return true
  if (host.endsWith('.metadata.google.internal')) return true
  return false
}

export function validatePodHttpUrl(rawUrl: string): { ok: true; url: string } | { ok: false; ruleCode: string; errorVi: string } {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) {
    return { ok: false, ruleCode: 'MISSING_URL', errorVi: 'Thiếu URL cần gọi trong Pod.' }
  }
  if (/[\0\r\n]/.test(trimmed)) {
    return { ok: false, ruleCode: 'INVALID_URL_CHAR', errorVi: 'URL chứa ký tự điều khiển không hợp lệ.' }
  }
  if (/\{\{[A-Za-z0-9_.-]+\}\}/.test(trimmed)) {
    return {
      ok: false,
      ruleCode: 'UNRESOLVED_VAR',
      errorVi: 'URL còn biến {{...}} chưa được khai báo trong tab Env.',
    }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      ok: false,
      ruleCode: 'INVALID_URL',
      errorVi: `URL không hợp lệ: ${trimmed}. Ví dụ đúng: http://127.0.0.1:8080/actuator/health`,
    }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      ruleCode: 'DISALLOWED_PROTOCOL',
      errorVi: `Chỉ cho phép giao thức http:// hoặc https:// trong Pod (đang chặn ${parsed.protocol}).`,
    }
  }
  if (isBlockedPodHttpHost(parsed.hostname)) {
    return {
      ok: false,
      ruleCode: 'BLOCKED_HOST',
      errorVi: `Đã chặn host nhạy cảm (${parsed.hostname}) vì lý do bảo mật cluster/metadata.`,
    }
  }
  return { ok: true, url: trimmed }
}

function clampTimeoutSec(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_POD_HTTP_TIMEOUT_SEC
  return Math.min(MAX_POD_HTTP_TIMEOUT_SEC, Math.max(1, Math.trunc(raw)))
}

function tokenizeStrictCurl(command: string):
  | { ok: true; tokens: string[] }
  | { ok: false; ruleCode: string; errorVi: string } {
  const input = String(command || '').replace(/\r\n/g, '\n')
  if (input.includes('\0')) {
    return {
      ok: false,
      ruleCode: 'NULL_BYTE',
      errorVi: 'Lệnh chứa ký tự null (\\0) không hợp lệ.',
    }
  }

  const tokens: string[] = []
  let i = 0
  const len = input.length

  while (i < len) {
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
        if (i >= len) {
          return {
            ok: false,
            ruleCode: 'UNCLOSED_QUOTE',
            errorVi: "Thiếu dấu nháy đơn (') đóng lại trong lệnh cURL.",
          }
        }
        i += 1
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
            return {
              ok: false,
              ruleCode: 'SHELL_SUBSHELL',
              errorVi: 'Chặn toán tử subshell ($(...) hoặc `) bên trong dấu nháy kép vì lý do an toàn Pod.',
            }
          }
          current += input[i]
          i += 1
        }
        if (i >= len) {
          return {
            ok: false,
            ruleCode: 'UNCLOSED_QUOTE',
            errorVi: 'Thiếu dấu nháy kép (") đóng lại trong lệnh cURL.',
          }
        }
        i += 1
        continue
      }

      if (
        ch === ';' ||
        ch === '|' ||
        ch === '>' ||
        ch === '<' ||
        ch === '`' ||
        (ch === '&' && input[i + 1] === '&') ||
        (ch === '$' && input[i + 1] === '(')
      ) {
        return {
          ok: false,
          ruleCode: 'SHELL_OPERATOR',
          errorVi: `Chặn toán tử shell ("${ch}") khi chạy trong Pod. Chế độ Pod chỉ cho phép 1 lệnh cURL HTTP duy nhất (không dùng sh -c).`,
        }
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

    if (hasToken) tokens.push(current)
  }

  return { ok: true, tokens }
}

function flagNameFromToken(tok: string): string {
  const eqIdx = tok.indexOf('=')
  return eqIdx > 0 ? tok.slice(0, eqIdx) : tok
}

export function compileCurlToPodHttpSpec(
  rawCurlCommand: string,
  defaultTimeoutSec = DEFAULT_POD_HTTP_TIMEOUT_SEC,
): PodHttpCompileResult {
  const trimmed = String(rawCurlCommand || '').trim()
  if (!trimmed) {
    return { ok: false, ruleCode: 'EMPTY_COMMAND', errorVi: 'Chưa nhập lệnh cURL để gọi trong Pod.' }
  }

  const tokenized = tokenizeStrictCurl(trimmed)
  if (!tokenized.ok) return tokenized
  const { tokens } = tokenized

  if (tokens.length === 0) {
    return { ok: false, ruleCode: 'EMPTY_COMMAND', errorVi: 'Chưa nhập lệnh HTTP để gọi trong Pod.' }
  }

  const isWget = /^wget(?:\.exe)?$/i.test(tokens[0])
  const isCurl = /^curl(?:\.exe)?$/i.test(tokens[0])
  if (!isCurl && !isWget) {
    return {
      ok: false,
      ruleCode: 'NOT_CURL',
      errorVi: 'Chế độ Trong Pod K8s chỉ cho phép lệnh HTTP bắt đầu bằng curl hoặc wget (không chạy lệnh shell tuỳ ý).',
    }
  }

  if (isWget) {
    return compileWgetTokensToPodHttpSpec(tokens, defaultTimeoutSec)
  }

  let method: PodHttpMethod = 'GET'
  let explicitMethod = false
  let url = ''
  const headers: PodHttpHeader[] = []
  const bodyParts: string[] = []
  let hasBody = false
  let usedJsonFlag = false
  let insecure = false
  let followRedirects = false
  let timeoutSec = clampTimeoutSec(defaultTimeoutSec)

  const readFlagValue = (tok: string, idx: number): { value: string; nextIdx: number } => {
    const eqIdx = tok.indexOf('=')
    if (eqIdx > 0 && tok.startsWith('--')) {
      return { value: tok.slice(eqIdx + 1), nextIdx: idx }
    }
    return { value: tokens[idx + 1] ?? '', nextIdx: idx + 1 }
  }

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]
    const flagName = flagNameFromToken(tok)

    if (FORBIDDEN_CURL_FLAGS.has(flagName)) {
      return {
        ok: false,
        ruleCode: 'FORBIDDEN_FLAG',
        errorVi: `Đã chặn cờ "${flagName}" khi chạy trong Pod (cấm đọc/ghi file, proxy, config hoặc unix socket).`,
      }
    }

    if (tok === '-X' || tok === '--request' || tok.startsWith('--request=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      const upper = value.trim().toUpperCase() as PodHttpMethod
      if (!VALID_METHODS.has(upper)) {
        return { ok: false, ruleCode: 'INVALID_METHOD', errorVi: `HTTP method không hợp lệ: ${value}` }
      }
      method = upper
      explicitMethod = true
      continue
    }

    if (tok === '--url' || tok.startsWith('--url=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      url = value.trim()
      continue
    }

    if (tok === '-H' || tok === '--header' || tok.startsWith('--header=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      if (value.startsWith('@')) {
        return {
          ok: false,
          ruleCode: 'FORBIDDEN_FILE_REF',
          errorVi: 'Không cho phép đọc header từ file (@file) trong Pod.',
        }
      }
      if (/[\r\n\0]/.test(value)) {
        return {
          ok: false,
          ruleCode: 'CRLF_HEADER',
          errorVi: 'Header chứa ký tự xuống dòng (CRLF) không hợp lệ.',
        }
      }
      const colonIdx = value.indexOf(':')
      if (colonIdx <= 0) {
        return { ok: false, ruleCode: 'INVALID_HEADER', errorVi: `Header không hợp lệ: "${value}"` }
      }
      headers.push({
        key: value.slice(0, colonIdx).trim(),
        value: value.slice(colonIdx + 1).trim(),
      })
      continue
    }

    if (tok === '-u' || tok === '--user' || tok.startsWith('--user=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      if (/[\r\n\0]/.test(value)) {
        return { ok: false, ruleCode: 'CRLF_HEADER', errorVi: 'Thông tin -u không hợp lệ.' }
      }
      headers.push({
        key: 'Authorization',
        value: `Basic ${encodeBase64Utf8(value)}`,
      })
      continue
    }

    if (tok === '-A' || tok === '--user-agent' || tok.startsWith('--user-agent=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      if (/[\r\n\0]/.test(value)) {
        return { ok: false, ruleCode: 'CRLF_HEADER', errorVi: 'User-Agent không hợp lệ.' }
      }
      headers.push({ key: 'User-Agent', value })
      continue
    }

    if (tok === '-e' || tok === '--referer' || tok.startsWith('--referer=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      if (/[\r\n\0]/.test(value)) {
        return { ok: false, ruleCode: 'CRLF_HEADER', errorVi: 'Referer không hợp lệ.' }
      }
      headers.push({ key: 'Referer', value })
      continue
    }

    if (tok === '-b' || tok === '--cookie' || tok.startsWith('--cookie=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      if (!value.includes('=')) {
        return {
          ok: false,
          ruleCode: 'FORBIDDEN_FILE_REF',
          errorVi: 'Không cho phép đọc cookie từ file trong Pod. Hãy truyền dạng key=value.',
        }
      }
      if (/[\r\n\0]/.test(value)) {
        return { ok: false, ruleCode: 'CRLF_HEADER', errorVi: 'Cookie không hợp lệ.' }
      }
      headers.push({ key: 'Cookie', value })
      continue
    }

    if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--data-urlencode' ||
      tok === '--json' ||
      tok.startsWith('--data=') ||
      tok.startsWith('--data-raw=') ||
      tok.startsWith('--data-binary=') ||
      tok.startsWith('--data-urlencode=') ||
      tok.startsWith('--json=')
    ) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      if (
        flagName !== '--data-raw' &&
        (value.startsWith('@') || value.trimStart().startsWith('@/'))
      ) {
        return {
          ok: false,
          ruleCode: 'FORBIDDEN_FILE_REF',
          errorVi: `Chặn đọc file trong container Pod (${flagName} @file). Body sẽ luôn truyền qua --data-raw.`,
        }
      }
      bodyParts.push(value)
      hasBody = true
      if (flagName === '--json') usedJsonFlag = true
      continue
    }

    if (tok === '-m' || tok === '--max-time' || tok.startsWith('--max-time=')) {
      const { value, nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      const parsed = Number.parseFloat(value)
      if (Number.isFinite(parsed) && parsed > 0) {
        timeoutSec = clampTimeoutSec(parsed)
      }
      continue
    }

    if (tok === '--connect-timeout' || tok.startsWith('--connect-timeout=')) {
      const { nextIdx } = readFlagValue(tok, i)
      i = nextIdx
      continue
    }

    if (tok === '-k' || tok === '--insecure') {
      insecure = true
      continue
    }

    if (tok === '-L' || tok === '--location') {
      followRedirects = true
      continue
    }

    if (tok === '-I' || tok === '--head') {
      method = 'HEAD'
      explicitMethod = true
      continue
    }

    if (SAFE_IGNORED_FLAGS.has(tok) || /^-[sSiv]+$/.test(tok)) {
      continue
    }

    if (tok.startsWith('-') && tok !== '-') {
      return {
        ok: false,
        ruleCode: 'UNKNOWN_FLAG',
        errorVi: `Cờ "${tok}" chưa nằm trong danh sách an toàn khi chạy trong Pod.`,
      }
    }

    if (!url) {
      url = tok.trim()
    } else {
      return {
        ok: false,
        ruleCode: 'MULTIPLE_URLS',
        errorVi: `Chỉ cho phép 1 URL mỗi lần gọi trong Pod (dư tham số "${tok}").`,
      }
    }
  }

  const urlCheck = validatePodHttpUrl(url)
  if (!urlCheck.ok) return urlCheck

  const body = bodyParts.join('&')
  const bodyBytes =
    typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(body).length : body.length
  if (bodyBytes > MAX_POD_HTTP_BODY_BYTES) {
    return {
      ok: false,
      ruleCode: 'BODY_TOO_LARGE',
      errorVi: 'Body request vượt quá giới hạn 256 KB khi gọi trong Pod.',
    }
  }

  if (usedJsonFlag) {
    if (!explicitMethod) method = 'POST'
    if (!headers.some((h) => h.key.toLowerCase() === 'content-type')) {
      headers.push({ key: 'Content-Type', value: 'application/json' })
    }
    if (!headers.some((h) => h.key.toLowerCase() === 'accept')) {
      headers.push({ key: 'Accept', value: 'application/json' })
    }
  } else if (hasBody && !explicitMethod) {
    method = 'POST'
  }

  // Ensure unsupported flags aren't silently ignored
  void ALLOWED_VALUE_FLAGS

  return {
    ok: true,
    spec: {
      method,
      url: urlCheck.url,
      headers,
      body,
      insecure,
      followRedirects,
      timeoutSec,
    },
  }
}

const WGET_SAFE_FLAGS = new Set([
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

const WGET_FORBIDDEN_FLAGS = new Set([
  '--post-file',
  '--body-file',
  '-i',
  '--input-file',
  '-P',
  '--directory-prefix',
  '-o',
  '--output-file',
  '-a',
  '--append-output',
  '-e',
  '--execute',
  '--config',
  '--load-cookies',
  '--save-cookies',
  '-r',
  '--recursive',
  '-m',
  '--mirror',
])

function compileWgetTokensToPodHttpSpec(
  tokens: string[],
  defaultTimeoutSec: number,
): PodHttpCompileResult {
  let method: PodHttpMethod = 'GET'
  let explicitMethod = false
  let url = ''
  const headers: PodHttpHeader[] = []
  let body = ''
  let hasBody = false
  let insecure = false
  let timeoutSec = clampTimeoutSec(defaultTimeoutSec)

  const readVal = (tok: string, idx: number): { value: string; nextIdx: number } => {
    const eqIdx = tok.indexOf('=')
    if (eqIdx > 0 && tok.startsWith('--')) {
      return { value: tok.slice(eqIdx + 1), nextIdx: idx }
    }
    return { value: tokens[idx + 1] ?? '', nextIdx: idx + 1 }
  }

  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]
    const flagName = flagNameFromToken(tok)

    if (WGET_FORBIDDEN_FLAGS.has(flagName)) {
      return {
        ok: false,
        ruleCode: 'FORBIDDEN_FLAG',
        errorVi: `Đã chặn cờ wget "${flagName}" khi chạy trong Pod (cấm đọc/ghi file hoặc config).`,
      }
    }

    if (WGET_SAFE_FLAGS.has(tok)) {
      continue
    }

    if (tok === '-O' || tok === '--output-document' || tok.startsWith('--output-document=')) {
      const { value, nextIdx } = readVal(tok, i)
      i = nextIdx
      if (value !== '-') {
        return {
          ok: false,
          ruleCode: 'FORBIDDEN_FLAG',
          errorVi: `Chặn ghi file trong Pod (wget -O ${value}). Chỉ cho phép "-O -" để in ra stdout.`,
        }
      }
      continue
    }

    if (tok === '-Y' || tok === '--proxy' || tok.startsWith('--proxy=')) {
      const { value, nextIdx } = readVal(tok, i)
      i = nextIdx
      if (value.trim().toLowerCase() !== 'off') {
        return {
          ok: false,
          ruleCode: 'FORBIDDEN_FLAG',
          errorVi: 'Chỉ cho phép "--proxy=off" / "-Y off" khi chạy wget trong Pod.',
        }
      }
      continue
    }

    if (tok === '--no-check-certificate') {
      insecure = true
      continue
    }

    if (tok === '--spider') {
      method = 'HEAD'
      explicitMethod = true
      continue
    }

    if (tok === '--method' || tok.startsWith('--method=')) {
      const { value, nextIdx } = readVal(tok, i)
      i = nextIdx
      const upper = value.trim().toUpperCase() as PodHttpMethod
      if (!VALID_METHODS.has(upper)) {
        return { ok: false, ruleCode: 'INVALID_METHOD', errorVi: `HTTP method không hợp lệ: ${value}` }
      }
      method = upper
      explicitMethod = true
      continue
    }

    if (tok === '--header' || tok.startsWith('--header=')) {
      const { value, nextIdx } = readVal(tok, i)
      i = nextIdx
      if (/[\r\n\0]/.test(value)) {
        return { ok: false, ruleCode: 'CRLF_HEADER', errorVi: 'Header chứa ký tự xuống dòng (CRLF) không hợp lệ.' }
      }
      const colonIdx = value.indexOf(':')
      if (colonIdx <= 0) {
        return { ok: false, ruleCode: 'INVALID_HEADER', errorVi: `Header không hợp lệ: "${value}"` }
      }
      headers.push({ key: value.slice(0, colonIdx).trim(), value: value.slice(colonIdx + 1).trim() })
      continue
    }

    if (tok === '-U' || tok === '--user-agent' || tok.startsWith('--user-agent=')) {
      const { value, nextIdx } = readVal(tok, i)
      i = nextIdx
      if (/[\r\n\0]/.test(value)) {
        return { ok: false, ruleCode: 'CRLF_HEADER', errorVi: 'User-Agent không hợp lệ.' }
      }
      headers.push({ key: 'User-Agent', value })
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
      body = value
      hasBody = true
      continue
    }

    if (tok === '-T' || tok === '--timeout' || tok.startsWith('--timeout=')) {
      const { value, nextIdx } = readVal(tok, i)
      i = nextIdx
      const parsed = Number.parseFloat(value)
      if (Number.isFinite(parsed) && parsed > 0) timeoutSec = clampTimeoutSec(parsed)
      continue
    }

    if (tok.startsWith('-') && tok !== '-') {
      return {
        ok: false,
        ruleCode: 'UNKNOWN_FLAG',
        errorVi: `Cờ wget "${tok}" chưa nằm trong danh sách an toàn khi chạy trong Pod.`,
      }
    }

    if (!url) {
      url = tok.trim()
    } else {
      return {
        ok: false,
        ruleCode: 'MULTIPLE_URLS',
        errorVi: `Chỉ cho phép 1 URL mỗi lần gọi trong Pod (dư tham số "${tok}").`,
      }
    }
  }

  const urlCheck = validatePodHttpUrl(url)
  if (!urlCheck.ok) return urlCheck

  const bodyBytes =
    typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(body).length : body.length
  if (bodyBytes > MAX_POD_HTTP_BODY_BYTES) {
    return {
      ok: false,
      ruleCode: 'BODY_TOO_LARGE',
      errorVi: 'Body request vượt quá giới hạn 256 KB khi gọi trong Pod.',
    }
  }

  if (hasBody && !explicitMethod) method = 'POST'

  return {
    ok: true,
    spec: {
      method,
      url: urlCheck.url,
      headers,
      body,
      insecure,
      followRedirects: false,
      timeoutSec,
      preferTool: 'wget',
    },
  }
}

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

export type ResolvedExternalHttpCommands =
  | {
      ok: true
      curl: string
      wget: string
      spec: PodHttpRequestSpec
      unresolvedVars: string[]
    }
  | {
      ok: false
      fallbackCommand: string
      unresolvedVars: string[]
      errorVi: string
    }

export function buildResolvedExternalHttpCommands(opts: {
  rawCommand: string
  vars: Record<string, string>
  authHeader?: { name: string; value: string; prefix?: string } | null
  includeResponseHeaders?: boolean
  multiline?: boolean
}): ResolvedExternalHttpCommands {
  const unresolvedSet = new Set<string>()
  const resolvedRaw = String(opts.rawCommand || '').replace(
    /\{\{([A-Za-z0-9_.-]+)\}\}/g,
    (full, key: string) => {
      if (Object.prototype.hasOwnProperty.call(opts.vars, key) && opts.vars[key] !== '') {
        return opts.vars[key]
      }
      unresolvedSet.add(key)
      return full
    },
  )
  const unresolvedVars = Array.from(unresolvedSet)
  const compiled = compileCurlToPodHttpSpec(resolvedRaw)
  if (!compiled.ok) {
    return {
      ok: false,
      fallbackCommand: resolvedRaw,
      unresolvedVars,
      errorVi: compiled.errorVi,
    }
  }
  const finalSpec =
    opts.authHeader && opts.authHeader.value
      ? injectAuthHeaderIntoSpec(
          compiled.spec,
          opts.authHeader.name || 'Authorization',
          opts.authHeader.value,
          opts.authHeader.prefix ?? 'Bearer ',
        )
      : compiled.spec
  return {
    ok: true,
    curl: formatPodHttpSpecAsCurl(finalSpec, {
      includeResponseHeaders: opts.includeResponseHeaders,
      multiline: opts.multiline,
    }),
    wget: formatPodHttpSpecAsWget(finalSpec, {
      includeResponseHeaders: opts.includeResponseHeaders,
      multiline: opts.multiline,
    }),
    spec: finalSpec,
    unresolvedVars,
  }
}
