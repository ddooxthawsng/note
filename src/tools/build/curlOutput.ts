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
