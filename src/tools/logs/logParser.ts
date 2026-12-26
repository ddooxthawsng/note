import type { ErrorCluster, LogEntry, LogFilterState, LogLevel } from './types.ts'

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g

const K8S_TS_PREFIX_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s+(.*)$/

// Spring Boot / Logback / Log4j2:
// e.g. 2026-12-26 10:15:23.456 ERROR 1 --- [http-nio-8080-exec-1] c.v.OrderService : msg
// e.g. 2026-12-26T10:15:23.456Z [main] WARN com.viettel.App - msg
const STRUCTURED_TEXT_LOG_RE =
  /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(?:\[([^\]]+)\]\s+)?(FATAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\b(?:\s+\d+\s+---\s+(?:\[[^\]]+\]\s+)?(?:\[([^\]]+)\]\s+)?([^\s:]+)\s*[:\-]\s*|\s+(?:\[([^\]]+)\]\s+)?(?:([A-Za-z0-9_.$]+)\s*[:\-]\s*)?)(.*)$/i

// Fallback bracket/pipe level line:
// e.g. [ERROR] something failed  |  ERROR: boom  |  WARN | slow query
const BRACKET_LEVEL_RE = /^\[?(FATAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\]?(?:\s*[:|\-]\s*|\s+)(.*)$/i

// Standalone exception / stack trace starts (Java, JS/TS, Python, Rust)
const STANDALONE_EXCEPTION_RE =
  /^(?:Exception in thread "[^"]+"\s+[\w.$]+(?:Exception|Error|Throwable)|[\w.$]+(?:Exception|Error|Throwable)(?::\s*.*|$)|Traceback \(most recent call last\):|thread '[^']*' panicked at\b)/

// Continuation lines attached to current log entry
const CONTINUATION_LINE_RE =
  /^(?:\s+at\s+|\s*Caused by:\s*|\s*Suppressed:\s*|\s*\.\.\.\s+\d+\s+more\b|\s+File\s+"[^"]+",\s+line\s+\d+|\s+\d+:\s+0x[0-9a-f]+|\s+\d+:\s+[\w:<>]+|\s{2,}\S|\t\S)/

const CAUSED_OR_EXC_RE =
  /^(?:Caused by:\s*|Suppressed:\s*|Exception in thread "[^"]+"\s+)?([a-zA-Z0-9_.$]+(?:Exception|Error|Throwable)(?::\s*.{0,220})?)/

const ORA_CODE_RE = /\bORA-\d{5}\b/g
const HTTP_STATUS_PATTERNS = [
  /\b(?:status(?:Code)?|http_status|response_status)"?\s*[:=]\s*["']?([45]\d{2})\b/gi,
  /HTTP\/\d\.\d"\s+([45]\d{2})\b/g,
  /\b([45]\d{2})\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Conflict|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)\b/gi,
]

const DEFAULT_FRAMEWORK_PREFIXES = [
  'org.springframework.',
  'org.apache.',
  'org.hibernate.',
  'org.jboss.',
  'org.eclipse.',
  'org.slf4j.',
  'ch.qos.logback.',
  'com.zaxxer.hikari.',
  'com.fasterxml.',
  'jakarta.',
  'javax.',
  'java.',
  'jdk.',
  'sun.',
  'com.sun.',
  'reactor.',
  'io.netty.',
  'io.undertow.',
  'io.micrometer.',
  'io.lettuce.',
  'oracle.jdbc.',
  'oracle.net.',
  'net.sf.cglib.',
  'org.cglib.',
  'node:',
  'internal/',
]

const NOISE_HEALTH_RE =
  /(?:\/actuator\/health|\/healthz|\/readyz|\/livez|\bkube-probe\b|GET\s+\/health\b)/i
const NOISE_METRICS_RE = /(?:\/actuator\/prometheus|GET\s+\/metrics\b)/i

const SEVERITY_ORDER: Record<LogLevel, number> = {
  FATAL: 0,
  ERROR: 1,
  WARN: 2,
  INFO: 3,
  DEBUG: 4,
  TRACE: 5,
  UNKNOWN: 6,
}

const WARN_IMPORTANT_RE =
  /(?:Exception|Error|ORA-\d{5}|OutOfMemory|OOM|timeout|timed out|refused|deadlock|exhausted|pool|circuit|failed)/i

export function stripAnsiCodes(input: string): string {
  return String(input || '').replace(ANSI_ESCAPE_RE, '')
}

function normalizeLevel(raw: string): LogLevel {
  const up = String(raw || '').trim().toUpperCase()
  if (up === 'FATAL' || up === 'CRITICAL' || up === 'PANIC') return 'FATAL'
  if (up === 'ERROR' || up === 'ERR' || up === 'SEVERE') return 'ERROR'
  if (up === 'WARN' || up === 'WARNING') return 'WARN'
  if (up === 'INFO' || up === 'INFORMATION') return 'INFO'
  if (up === 'DEBUG') return 'DEBUG'
  if (up === 'TRACE') return 'TRACE'
  return 'UNKNOWN'
}

function extractJavaFrameSymbol(line: string): string | null {
  const trimmed = line.trim()
  const javaMatch = trimmed.match(/^at\s+([A-Za-z0-9_.$<>/-]+\([^)]*\))/)
  if (javaMatch) return javaMatch[1]
  const jsMatch = trimmed.match(/^at\s+(?:async\s+)?(?:[^\s(]+\s+\()?([^()\s]+:\d+:\d+)\)?/)
  if (jsMatch) return jsMatch[1]
  const pyMatch = trimmed.match(/^File\s+"([^"]+)",\s+line\s+(\d+),\s+in\s+(\S+)/)
  if (pyMatch) return `${pyMatch[1]}:${pyMatch[2]} (${pyMatch[3]})`
  return null
}

function extractFrameFileHint(symbol: string): string {
  // e.g. com.viettel.order.OrderService.save(OrderService.java:142) -> OrderService.java:142
  const paren = symbol.match(/\(([^)]+:\d+)\)/)
  if (paren) return paren[1]
  return symbol
}

export function isFrameworkStackLine(line: string, appPackagePrefixes: string[] = []): boolean {
  const trimmed = line.trim()
  if (!trimmed) return false
  if (/^(?:Caused by:|Suppressed:|Traceback|\.\.\.\s+\d+\s+more)/.test(trimmed)) return false
  const isFrame = /^(?:at\s+|File\s+")/.test(trimmed)
  if (!isFrame) return false

  const symbol = extractJavaFrameSymbol(trimmed) || trimmed
  const cleanApp = appPackagePrefixes.map((p) => p.trim()).filter(Boolean)
  if (cleanApp.some((prefix) => symbol.includes(prefix))) {
    return false
  }
  return DEFAULT_FRAMEWORK_PREFIXES.some(
    (prefix) => symbol.startsWith(prefix) || symbol.includes(`/${prefix}`) || symbol.includes(`(${prefix}`),
  )
}

function detectNoise(level: LogLevel, message: string): { isNoise: boolean; noiseReason?: string } {
  if (level === 'DEBUG' || level === 'TRACE') {
    return { isNoise: true, noiseReason: level.toLowerCase() }
  }
  if (NOISE_HEALTH_RE.test(message)) {
    return { isNoise: true, noiseReason: 'health-probe' }
  }
  if (NOISE_METRICS_RE.test(message)) {
    return { isNoise: true, noiseReason: 'metrics-scrape' }
  }
  return { isNoise: false }
}

function extractOraCodes(text: string): string[] {
  const matches = text.match(ORA_CODE_RE)
  if (!matches) return []
  return Array.from(new Set(matches))
}

function extractHttpStatuses(text: string): number[] {
  const found = new Set<number>()
  for (const re of HTTP_STATUS_PATTERNS) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const code = Number.parseInt(m[1], 10)
      if (code >= 400 && code <= 599) found.add(code)
    }
  }
  return Array.from(found).sort((a, b) => a - b)
}

function finalizeEntry(entry: LogEntry, appPackagePrefixes: string[]): LogEntry {
  const fullText = entry.stackLines.length > 0
    ? `${entry.rawText}\n${entry.stackLines.join('\n')}`
    : entry.rawText
  entry.rawText = fullText

  const chain: string[] = []
  const topExc = entry.message.match(CAUSED_OR_EXC_RE)
  if (topExc && topExc[1]) chain.push(topExc[1].trim())

  const appFrames: string[] = []
  for (const sLine of entry.stackLines) {
    const trimmed = sLine.trim()
    if (/^(?:Caused by:|Suppressed:)/.test(trimmed)) {
      const m = trimmed.match(CAUSED_OR_EXC_RE)
      if (m && m[1]) chain.push(m[1].trim())
    } else if (/^(?:at\s+|File\s+")/.test(trimmed) && !isFrameworkStackLine(trimmed, appPackagePrefixes)) {
      const sym = extractJavaFrameSymbol(trimmed)
      if (sym && !appFrames.includes(sym)) appFrames.push(sym)
    } else if (chain.length === 0) {
      const m = trimmed.match(CAUSED_OR_EXC_RE)
      if (m && m[1] && !trimmed.startsWith('at ')) chain.push(m[1].trim())
    }
  }

  entry.exceptionChain = chain
  entry.rootException = chain.length > 0 ? chain[chain.length - 1] : undefined
  entry.oraCodes = extractOraCodes(fullText)
  entry.httpStatuses = extractHttpStatuses(fullText)
  entry.appFrames = appFrames.slice(0, 12)

  // Only mark noise if it does NOT contain actual ORA/exception/HTTP error signals
  if (
    entry.level !== 'ERROR' &&
    entry.level !== 'FATAL' &&
    entry.oraCodes.length === 0 &&
    entry.exceptionChain.length === 0
  ) {
    const noise = detectNoise(entry.level, entry.message)
    entry.isNoise = noise.isNoise
    entry.noiseReason = noise.noiseReason
  } else {
    entry.isNoise = false
  }

  entry.fingerprint = computeErrorFingerprint(entry)
  return entry
}

function normalizeForFingerprint(text: string): string {
  return String(text || '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?\b/g, '<TS>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<IP>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
    .replace(/"[^"]{2,60}"/g, '"<STR>"')
    .replace(/'[^']{2,60}'/g, "'<STR>'")
    .replace(/\b\d{3,}\b/g, '<N>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}

export function computeErrorFingerprint(entry: LogEntry): string {
  const excPart = entry.rootException
    ? normalizeForFingerprint(entry.rootException)
    : normalizeForFingerprint(entry.message)
  const oraPart = entry.oraCodes.length > 0 ? entry.oraCodes[0] : ''
  const framePart = entry.appFrames.length > 0 ? extractFrameFileHint(entry.appFrames[0]) : ''
  return [entry.level, oraPart, excPart, framePart].filter(Boolean).join('|')
}

function tryParseJsonLogLine(
  line: string,
  lineNum: number,
  k8sTimestamp: string | undefined,
  nextId: number,
): LogEntry | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null
  let obj: Record<string, unknown>
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    return null
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null
  const rawLevel = obj.level ?? obj.severity ?? obj.lvl ?? obj.log_level
  const levelStr =
    typeof rawLevel === 'string'
      ? rawLevel
      : typeof rawLevel === 'number'
        ? rawLevel >= 60
          ? 'FATAL'
          : rawLevel >= 50
            ? 'ERROR'
            : rawLevel >= 40
              ? 'WARN'
              : rawLevel >= 30
                ? 'INFO'
                : 'DEBUG'
        : ''
  const msgRaw = obj.message ?? obj.msg ?? obj.error ?? obj.event
  if (!levelStr && msgRaw === undefined) return null

  const tsRaw = obj.timestamp ?? obj['@timestamp'] ?? obj.time ?? obj.ts
  const timestamp = typeof tsRaw === 'string' || typeof tsRaw === 'number' ? String(tsRaw) : k8sTimestamp
  const loggerRaw = obj.logger ?? obj.logger_name ?? obj.name ?? obj.service
  const threadRaw = obj.thread ?? obj.thread_name
  const stackRaw =
    obj.stack_trace ??
    obj.stack ??
    obj.stackTrace ??
    obj.exception ??
    (obj.err && typeof obj.err === 'object' ? (obj.err as Record<string, unknown>).stack : undefined)

  const message =
    typeof msgRaw === 'string'
      ? msgRaw
      : msgRaw !== undefined
        ? JSON.stringify(msgRaw)
        : trimmed
  const stackLines = typeof stackRaw === 'string'
    ? stackRaw.replace(/\r/g, '').split('\n').filter((l) => l.length > 0)
    : []

  return {
    id: nextId,
    lineStart: lineNum,
    lineEnd: lineNum,
    timestamp,
    k8sTimestamp,
    level: normalizeLevel(levelStr),
    logger: typeof loggerRaw === 'string' ? loggerRaw : undefined,
    thread: typeof threadRaw === 'string' ? threadRaw : undefined,
    message,
    stackLines,
    rawText: trimmed,
    isNoise: false,
    exceptionChain: [],
    oraCodes: [],
    httpStatuses: [],
    appFrames: [],
  }
}

export function parseRawLogText(
  rawText: string,
  opts?: { appPackagePrefixes?: string[]; maxEntries?: number },
): LogEntry[] {
  if (!rawText || typeof rawText !== 'string') return []
  const appPackagePrefixes = opts?.appPackagePrefixes ?? []
  const maxEntries = opts?.maxEntries ?? 10_000
  const lines = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')

  const entries: LogEntry[] = []
  let current: LogEntry | null = null
  let nextId = 1

  const flushCurrent = () => {
    if (!current) return
    entries.push(finalizeEntry(current, appPackagePrefixes))
    current = null
  }

  for (let i = 0; i < lines.length; i += 1) {
    const cleanLine = stripAnsiCodes(lines[i])
    const lineNum = i + 1

    if (!cleanLine.trim()) {
      if (current && current.stackLines.length > 0) {
        current.lineEnd = lineNum
      }
      continue
    }

    let k8sTimestamp: string | undefined
    let body = cleanLine
    const k8sMatch = cleanLine.match(K8S_TS_PREFIX_RE)
    if (k8sMatch) {
      k8sTimestamp = k8sMatch[1]
      body = k8sMatch[2]
    }

    // 1. JSON structured log line
    const jsonEntry = tryParseJsonLogLine(body, lineNum, k8sTimestamp, nextId)
    if (jsonEntry) {
      flushCurrent()
      current = jsonEntry
      nextId += 1
      continue
    }

    // 2. Structured timestamp + LEVEL text line (Spring Boot / Logback / Log4j2)
    const structMatch = body.match(STRUCTURED_TEXT_LOG_RE)
    if (structMatch) {
      flushCurrent()
      const ts = structMatch[1]
      const thread = structMatch[2] || structMatch[4] || structMatch[6] || undefined
      const level = normalizeLevel(structMatch[3])
      const logger = structMatch[5] || structMatch[7] || undefined
      const message = (structMatch[8] || '').trim()
      current = {
        id: nextId++,
        lineStart: lineNum,
        lineEnd: lineNum,
        timestamp: ts,
        k8sTimestamp,
        level,
        thread,
        logger,
        message,
        stackLines: [],
        rawText: body,
        isNoise: false,
        exceptionChain: [],
        oraCodes: [],
        httpStatuses: [],
        appFrames: [],
      }
      continue
    }

    // 3. Continuation line for active entry (stack frames, Caused by, indented multiline)
    if (current && CONTINUATION_LINE_RE.test(body)) {
      current.stackLines.push(body)
      current.lineEnd = lineNum
      continue
    }

    // 4. Bracketed/prefixed level line without leading ISO timestamp
    const bracketMatch = body.match(BRACKET_LEVEL_RE)
    if (bracketMatch) {
      flushCurrent()
      const level = normalizeLevel(bracketMatch[1])
      const message = (bracketMatch[2] || '').trim()
      current = {
        id: nextId++,
        lineStart: lineNum,
        lineEnd: lineNum,
        timestamp: k8sTimestamp,
        k8sTimestamp,
        level,
        message,
        stackLines: [],
        rawText: body,
        isNoise: false,
        exceptionChain: [],
        oraCodes: [],
        httpStatuses: [],
        appFrames: [],
      }
      continue
    }

    // 5. Standalone exception / stack trace start
    if (STANDALONE_EXCEPTION_RE.test(body.trim())) {
      // If active ERROR/WARN entry has no stack lines yet and this line is an exception right beneath it, attach as continuation!
      if (
        current &&
        (current.level === 'ERROR' || current.level === 'FATAL' || current.level === 'WARN') &&
        !body.trim().startsWith('Exception in thread')
      ) {
        current.stackLines.push(body)
        current.lineEnd = lineNum
        continue
      }
      flushCurrent()
      current = {
        id: nextId++,
        lineStart: lineNum,
        lineEnd: lineNum,
        timestamp: k8sTimestamp,
        k8sTimestamp,
        level: 'ERROR',
        message: body.trim(),
        stackLines: [],
        rawText: body,
        isNoise: false,
        exceptionChain: [],
        oraCodes: [],
        httpStatuses: [],
        appFrames: [],
      }
      continue
    }

    // 6. Plain continuation line right after an exception line inside an active block
    if (
      current &&
      (current.stackLines.length > 0 || STANDALONE_EXCEPTION_RE.test(current.message)) &&
      /^(?:at\s+|Caused by:|Suppressed:|\.\.\.\s+\d+\s+more)/.test(body.trim())
    ) {
      current.stackLines.push(body)
      current.lineEnd = lineNum
      continue
    }

    // 7. Generic plain log line
    flushCurrent()
    const inferredLevel: LogLevel =
      /\bORA-\d{5}\b/.test(body) || /\b(?:OutOfMemoryError|NullPointerException|SQLException)\b/.test(body)
        ? 'ERROR'
        : k8sTimestamp
          ? 'INFO'
          : 'UNKNOWN'
    current = {
      id: nextId++,
      lineStart: lineNum,
      lineEnd: lineNum,
      timestamp: k8sTimestamp,
      k8sTimestamp,
      level: inferredLevel,
      message: body,
      stackLines: [],
      rawText: body,
      isNoise: false,
      exceptionChain: [],
      oraCodes: [],
      httpStatuses: [],
      appFrames: [],
    }
  }

  flushCurrent()
  if (entries.length > maxEntries) {
    return entries.slice(entries.length - maxEntries)
  }
  return entries
}

export function clusterLogErrors(entries: LogEntry[]): ErrorCluster[] {
  const map = new Map<string, ErrorCluster>()
  for (const entry of entries) {
    const isImportantWarn =
      entry.level === 'WARN' &&
      (entry.exceptionChain.length > 0 ||
        entry.oraCodes.length > 0 ||
        WARN_IMPORTANT_RE.test(entry.message))
    if (entry.level !== 'FATAL' && entry.level !== 'ERROR' && !isImportantWarn) continue

    const fp = entry.fingerprint || computeErrorFingerprint(entry)
    const existing = map.get(fp)
    if (existing) {
      existing.count += 1
      existing.entryIds.push(entry.id)
      if (entry.timestamp) existing.lastTimestamp = entry.timestamp
      for (const c of entry.oraCodes) {
        if (!existing.oraCodes.includes(c)) existing.oraCodes.push(c)
      }
      for (const s of entry.httpStatuses) {
        if (!existing.httpStatuses.includes(s)) existing.httpStatuses.push(s)
      }
    } else {
      const clusterLevel: 'FATAL' | 'ERROR' | 'WARN' =
        entry.level === 'FATAL' ? 'FATAL' : entry.level === 'ERROR' ? 'ERROR' : 'WARN'
      const topAppFrame = entry.appFrames[0] ? extractFrameFileHint(entry.appFrames[0]) : undefined
      const titleSource = entry.rootException || entry.message || 'Unknown error'
      map.set(fp, {
        fingerprint: fp,
        count: 1,
        level: clusterLevel,
        title: titleSource.slice(0, 140),
        rootException: entry.rootException,
        sampleEntryId: entry.id,
        entryIds: [entry.id],
        firstTimestamp: entry.timestamp,
        lastTimestamp: entry.timestamp,
        oraCodes: [...entry.oraCodes],
        httpStatuses: [...entry.httpStatuses],
        topAppFrame,
        sampleRaw: entry.rawText.slice(0, 2000),
      })
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.level] - SEVERITY_ORDER[b.level]
    if (sevDiff !== 0) return sevDiff
    return b.count - a.count
  })
}

export function filterLogEntries(
  entries: LogEntry[],
  filter: LogFilterState,
): { entries: LogEntry[]; regexError?: string } {
  const search = filter.search.trim()
  let matcher: RegExp | null = null
  let regexError: string | undefined

  if (search && filter.useRegex) {
    if (search.length > 200) {
      regexError = 'Biểu thức Regex quá dài (tối đa 200 ký tự).'
    } else {
      try {
        matcher = new RegExp(search, 'i')
      } catch (err) {
        regexError = `Regex không hợp lệ: ${(err as Error).message}`
      }
    }
  }

  const lowerSearch = search.toLowerCase()
  const filtered = entries.filter((entry) => {
    if (filter.onlyClusterFingerprint && entry.fingerprint !== filter.onlyClusterFingerprint) {
      return false
    }
    if (!filter.levels.has(entry.level)) return false
    if (filter.hideNoise && entry.isNoise) return false
    if (!search || regexError) return true
    if (matcher) return matcher.test(entry.rawText)
    return entry.rawText.toLowerCase().includes(lowerSearch)
  })

  return { entries: filtered, ...(regexError ? { regexError } : {}) }
}
