import {
  encodeBase64Utf8,
  injectAuthHeaderIntoSpec
} from './podHttpAuth.ts'
import {
  formatPodHttpSpecAsCurl,
  formatPodHttpSpecAsWget
} from './podHttpCommands.ts'
import { tokenizeStrictCurl } from './strictCurlTokenizer.ts'
export {
  injectAuthHeaderIntoSpec,
  extractTokenByPath,
  buildTokenCurlFromTemplate,
} from './podHttpAuth.ts'
export {
  rewriteSelfServicePodHttpSpec,
  posixShellQuote,
  formatPodHttpSpecAsCurl,
  formatPodHttpSpecAsWget,
} from './podHttpCommands.ts'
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
