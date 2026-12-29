export interface KeyValueParamRow {
  id: string
  key: string
  value: string
  enabled: boolean
}

export type JsonValueType = 'string' | 'number' | 'boolean' | 'null' | 'json'

export interface JsonKeyValueRow {
  id: string
  key: string
  value: string
  valueType: JsonValueType
  enabled: boolean
}

export type HttpBodyEditorMode = 'none' | 'form' | 'json-kv' | 'raw'

let rowCounter = 0

export function makeParamRowId(): string {
  rowCounter += 1
  return `kv_${rowCounter}_${Math.random().toString(36).slice(2, 7)}`
}

export function encodeParamPreservingVars(value: string): string {
  return String(value ?? '')
    .split(/(\{\{[A-Za-z0-9_.-]+\}\})/)
    .map((part) => (/^\{\{[A-Za-z0-9_.-]+\}\}$/.test(part) ? part : encodeURIComponent(part)))
    .join('')
}

export function decodeParamComponentSafe(raw: string): string {
  const withSpaces = String(raw ?? '').replace(/\+/g, ' ')
  try {
    return decodeURIComponent(withSpaces)
  } catch {
    return withSpaces
  }
}

export function splitUrlAndQueryParams(rawUrl: string): {
  baseUrl: string
  hash: string
  queryRows: KeyValueParamRow[]
} {
  const trimmed = String(rawUrl ?? '').trim()
  if (!trimmed) return { baseUrl: '', hash: '', queryRows: [] }

  const hashIdx = trimmed.indexOf('#')
  const withoutHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
  const hash = hashIdx >= 0 ? trimmed.slice(hashIdx) : ''

  const qIdx = withoutHash.indexOf('?')
  if (qIdx < 0) {
    return { baseUrl: withoutHash, hash, queryRows: [] }
  }

  const baseUrl = withoutHash.slice(0, qIdx)
  const queryStr = withoutHash.slice(qIdx + 1)
  if (!queryStr) {
    return { baseUrl, hash, queryRows: [] }
  }

  const queryRows: KeyValueParamRow[] = []
  for (const part of queryStr.split('&')) {
    if (!part) continue
    const eqIdx = part.indexOf('=')
    if (eqIdx < 0) {
      queryRows.push({
        id: makeParamRowId(),
        key: decodeParamComponentSafe(part),
        value: '',
        enabled: true,
      })
    } else {
      queryRows.push({
        id: makeParamRowId(),
        key: decodeParamComponentSafe(part.slice(0, eqIdx)),
        value: decodeParamComponentSafe(part.slice(eqIdx + 1)),
        enabled: true,
      })
    }
  }
  return { baseUrl, hash, queryRows }
}

export function buildUrlWithQueryParams(
  baseUrl: string,
  rows: KeyValueParamRow[],
  hash = '',
): string {
  const cleanBase = String(baseUrl ?? '').trim()
  const pairs: string[] = []
  for (const row of rows) {
    if (!row.enabled) continue
    const k = row.key.trim()
    if (!k && row.value === '') continue
    pairs.push(`${encodeParamPreservingVars(k)}=${encodeParamPreservingVars(row.value)}`)
  }
  const qs = pairs.length > 0 ? `?${pairs.join('&')}` : ''
  return `${cleanBase}${qs}${hash}`
}

export function detectHttpBodyMode(
  body: string,
  headers?: Array<{ key: string; value: string }>,
): HttpBodyEditorMode {
  const trimmed = String(body ?? '').trim()
  if (!trimmed) return 'none'

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return 'json-kv'
      }
    } catch {
      // fall through
    }
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('<')) {
    return 'raw'
  }

  const contentType = (headers || [])
    .find((h) => h.key.trim().toLowerCase() === 'content-type')
    ?.value.toLowerCase()
  if (contentType && contentType.includes('application/x-www-form-urlencoded')) {
    return 'form'
  }

  if (!trimmed.includes('\n')) {
    const parts = trimmed.split('&').filter((p) => p.length > 0)
    if (parts.length > 0 && parts.every((p) => /^[^{}[\]<>]+=/.test(p))) {
      return 'form'
    }
  }

  return 'raw'
}

export function parseFormUrlencodedRows(body: string): KeyValueParamRow[] {
  const trimmed = String(body ?? '').trim()
  if (!trimmed) return []
  const rows: KeyValueParamRow[] = []
  for (const part of trimmed.split('&')) {
    if (!part) continue
    const eqIdx = part.indexOf('=')
    if (eqIdx < 0) {
      rows.push({
        id: makeParamRowId(),
        key: decodeParamComponentSafe(part),
        value: '',
        enabled: true,
      })
    } else {
      rows.push({
        id: makeParamRowId(),
        key: decodeParamComponentSafe(part.slice(0, eqIdx)),
        value: decodeParamComponentSafe(part.slice(eqIdx + 1)),
        enabled: true,
      })
    }
  }
  return rows
}

export function buildFormUrlencodedBody(rows: KeyValueParamRow[]): string {
  const pairs: string[] = []
  for (const row of rows) {
    if (!row.enabled) continue
    const k = row.key.trim()
    if (!k && row.value === '') continue
    pairs.push(`${encodeParamPreservingVars(k)}=${encodeParamPreservingVars(row.value)}`)
  }
  return pairs.join('&')
}

export function parseJsonObjectRows(
  body: string,
): { ok: true; rows: JsonKeyValueRow[] } | { ok: false } {
  const trimmed = String(body ?? '').trim()
  if (!trimmed) return { ok: true, rows: [] }
  try {
    const parsed = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false }
    }
    const rows: JsonKeyValueRow[] = Object.entries(parsed as Record<string, unknown>).map(
      ([k, v]) => {
        if (v === null) {
          return { id: makeParamRowId(), key: k, value: 'null', valueType: 'null', enabled: true }
        }
        if (typeof v === 'boolean') {
          return {
            id: makeParamRowId(),
            key: k,
            value: String(v),
            valueType: 'boolean',
            enabled: true,
          }
        }
        if (typeof v === 'number') {
          return {
            id: makeParamRowId(),
            key: k,
            value: String(v),
            valueType: 'number',
            enabled: true,
          }
        }
        if (typeof v === 'object') {
          return {
            id: makeParamRowId(),
            key: k,
            value: JSON.stringify(v),
            valueType: 'json',
            enabled: true,
          }
        }
        return {
          id: makeParamRowId(),
          key: k,
          value: String(v),
          valueType: 'string',
          enabled: true,
        }
      },
    )
    return { ok: true, rows }
  } catch {
    return { ok: false }
  }
}

export function buildJsonObjectBody(rows: JsonKeyValueRow[]): string {
  const obj: Record<string, unknown> = {}
  for (const row of rows) {
    if (!row.enabled) continue
    const k = row.key.trim()
    if (!k) continue
    if (row.valueType === 'null') {
      obj[k] = null
    } else if (row.valueType === 'boolean') {
      obj[k] = row.value.trim().toLowerCase() === 'true'
    } else if (row.valueType === 'number') {
      const trimmedVal = row.value.trim()
      const num = Number(trimmedVal)
      obj[k] = trimmedVal !== '' && Number.isFinite(num) ? num : row.value
    } else if (row.valueType === 'json') {
      try {
        obj[k] = JSON.parse(row.value)
      } catch {
        obj[k] = row.value
      }
    } else {
      obj[k] = row.value
    }
  }
  return Object.keys(obj).length > 0 ? JSON.stringify(obj, null, 2) : '{}'
}
