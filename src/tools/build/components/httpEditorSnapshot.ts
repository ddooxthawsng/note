import {
  buildCurlFromStructured,
  parseCurlToStructured,
  type CurlBasicAuth,
} from '../curlParser'
import {
  buildFormUrlencodedBody,
  buildJsonObjectBody,
  buildUrlWithQueryParams,
  detectHttpBodyMode,
  makeParamRowId,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  splitUrlAndQueryParams,
  type HttpBodyEditorMode,
  type JsonKeyValueRow,
  type JsonValueType,
  type KeyValueParamRow,
} from '../httpParamsCodec'


export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'

export interface EditorSnapshot {
  method: HttpMethod
  baseUrl: string
  urlHash: string
  queryRows: KeyValueParamRow[]
  headerRows: KeyValueParamRow[]
  basicAuthEnabled: boolean
  basicUsername: string
  basicPassword: string
  bodyMode: HttpBodyEditorMode
  formBodyRows: KeyValueParamRow[]
  jsonBodyRows: JsonKeyValueRow[]
  rawBodyText: string
  insecure: boolean
  followRedirects: boolean
  hasUnsupportedFlags: boolean
  unsupportedFlags: string[]
}

export function hydrateFromCommand(command: string): EditorSnapshot {
  const parsed = parseCurlToStructured(command)
  const { baseUrl, hash, queryRows } = splitUrlAndQueryParams(parsed.url)
  const bodyMode = detectHttpBodyMode(parsed.body, parsed.headers)
  const formBodyRows = bodyMode === 'form' ? parseFormUrlencodedRows(parsed.body) : []
  const jsonParsed = bodyMode === 'json-kv' ? parseJsonObjectRows(parsed.body) : { ok: true as const, rows: [] }
  const jsonBodyRows = jsonParsed.ok ? jsonParsed.rows : []
  const finalBodyMode: HttpBodyEditorMode =
    bodyMode === 'json-kv' && !jsonParsed.ok ? 'raw' : bodyMode

  return {
    method: parsed.method,
    baseUrl,
    urlHash: hash,
    queryRows,
    headerRows: parsed.headers.map((h) => ({
      id: makeParamRowId(),
      key: h.key,
      value: h.value,
      enabled: true,
    })),
    basicAuthEnabled: Boolean(parsed.basicAuth && (parsed.basicAuth.username || parsed.basicAuth.password)),
    basicUsername: parsed.basicAuth?.username ?? '',
    basicPassword: parsed.basicAuth?.password ?? '',
    bodyMode: finalBodyMode,
    formBodyRows,
    jsonBodyRows,
    rawBodyText: parsed.body,
    insecure: parsed.insecure,
    followRedirects: parsed.followRedirects,
    hasUnsupportedFlags: parsed.hasUnsupportedFlags,
    unsupportedFlags: parsed.unsupportedFlags,
  }
}

export function serializeSnapshot(snap: EditorSnapshot): string {
  const fullUrl = buildUrlWithQueryParams(snap.baseUrl, snap.queryRows, snap.urlHash)
  const headers = snap.headerRows
    .filter((h) => h.enabled && h.key.trim())
    .map((h) => ({ key: h.key.trim(), value: h.value }))

  let body = ''
  if (snap.bodyMode === 'form') {
    body = buildFormUrlencodedBody(snap.formBodyRows)
  } else if (snap.bodyMode === 'json-kv') {
    body = buildJsonObjectBody(snap.jsonBodyRows)
  } else if (snap.bodyMode === 'raw') {
    body = snap.rawBodyText
  }

  const basicAuth: CurlBasicAuth | null =
    snap.basicAuthEnabled && (snap.basicUsername || snap.basicPassword)
      ? { username: snap.basicUsername, password: snap.basicPassword }
      : null

  return buildCurlFromStructured({
    method: snap.method,
    url: fullUrl,
    headers,
    body,
    basicAuth,
    insecure: snap.insecure,
    followRedirects: snap.followRedirects,
  })
}

export function ensureContentTypeHeader(
  rows: KeyValueParamRow[],
  targetContentType: string,
): KeyValueParamRow[] {
  const hasCt = rows.some((r) => r.key.trim().toLowerCase() === 'content-type')
  if (hasCt) return rows
  return [
    ...rows,
    {
      id: makeParamRowId(),
      key: 'Content-Type',
      value: targetContentType,
      enabled: true,
    },
  ]
}

export const JSON_TYPE_OPTIONS: Array<{ value: JsonValueType; label: string }> = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Bool' },
  { value: 'json', label: 'JSON' },
  { value: 'null', label: 'Null' },
]
