const TOKEN_KEY = 'tool_auth_token'
export const AUTH_EXPIRED_EVENT = 'tool:auth-expired'

const MAX_CACHE_ENTRIES = 120
const inflightGets = new Map<string, Promise<unknown>>()
const etagCache = new Map<string, { etag: string; data: unknown }>()
const responseCache = new Map<string, { expiresAt: number; data: unknown }>()

function setBoundedCache<V>(map: Map<string, V>, key: string, value: V): void {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  if (map.size > MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value
    if (oldestKey !== undefined) map.delete(oldestKey)
  }
}

function clearApiCaches(): void {
  inflightGets.clear()
  etagCache.clear()
  responseCache.clear()
}

const RESOURCE_PREFIXES = [
  '/api/notes',
  '/api/folders',
  '/api/tasks',
  '/api/storage',
  '/api/files',
  '/api/skills',
  '/api/chat',
  '/api/ai',
  '/api/build',
  '/api/config',
  '/api/admin',
  '/api/users',
]

function resolveGetTtlMs(path: string): number {
  const clean = path.split('?')[0]
  if (clean.startsWith('/api/markdown/capabilities') || clean === '/api/ai/ranking') {
    return 300_000
  }
  if (
    clean.startsWith('/api/config/') ||
    clean === '/api/users/approved' ||
    clean === '/api/ai/config' ||
    clean === '/api/ai/retention'
  ) {
    return 300_000
  }
  if (clean === '/api/storage/machines') {
    return 120_000
  }
  if (clean === '/api/bootstrap') {
    return 15_000
  }
  if (clean === '/api/build/bootstrap') {
    return 20_000
  }
  if (
    clean.startsWith('/api/admin/') ||
    clean === '/api/auth/me' ||
    clean === '/api/ai/quota' ||
    clean === '/api/health'
  ) {
    return 0
  }
  if (
    clean.startsWith('/api/notes') ||
    clean.startsWith('/api/folders') ||
    clean.startsWith('/api/tasks') ||
    clean.startsWith('/api/skills') ||
    clean.startsWith('/api/storage/') ||
    clean.startsWith('/api/chat/') ||
    clean.startsWith('/api/ai/')
  ) {
    return 60_000
  }
  return 0
}

function getResourcePrefix(path: string): string | null {
  const clean = (path.startsWith('/') ? path : `/${path}`).split('?')[0]
  for (const prefix of RESOURCE_PREFIXES) {
    if (clean === prefix || clean.startsWith(`${prefix}/`) || clean.startsWith(prefix)) {
      return prefix
    }
  }
  return null
}

export function invalidateApiCachePrefix(prefix: string): void {
  const normalized = prefix.startsWith('/') ? prefix : `/${prefix}`
  for (const key of Array.from(responseCache.keys())) {
    if (key.includes(normalized)) {
      responseCache.delete(key)
    }
  }
}

function invalidateApiCacheForPath(path: string): void {
  const prefix = getResourcePrefix(path)
  if (!prefix) {
    clearApiCaches()
    return
  }
  invalidateApiCachePrefix(prefix)
  invalidateApiCachePrefix('/api/bootstrap')
  if (prefix === '/api/files') {
    invalidateApiCachePrefix('/api/storage')
  }
}

export class ApiError extends Error {
  readonly status: number
  readonly data?: unknown
  constructor(message: string, status: number, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data
  }
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return configured.trim().replace(/\/+$/, '')
  }
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    return 'https://tool-note-api.thangdo-note.workers.dev'
  }
  return import.meta.env.DEV ? 'http://127.0.0.1:8787' : ''
}

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setAuthToken(token: string | null): void {
  if (!token) {
    clearApiCaches()
  }
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function handleUnauthorized(path: string, hadToken: boolean): void {
  const isAuthAttempt = path.startsWith('/api/auth/login') || path.startsWith('/api/auth/signup')
  if (isAuthAttempt) return
  setAuthToken(null)
  if (hadToken && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT))
  }
}

function buildUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${getApiBaseUrl()}${normalized}`
}

async function parseErrorPayload(response: Response): Promise<{ message: string; data?: unknown }> {
  try {
    const text = await response.text()
    if (!text) return { message: `Request failed (${response.status})` }
    const json = JSON.parse(text) as { error?: string; message?: string }
    return {
      message: json.error || json.message || text,
      data: json,
    }
  } catch {
    return { message: `Request failed (${response.status})` }
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method || 'GET').toUpperCase()
  const isGet = method === 'GET'
  const bypassCache = init.cache === 'no-store'
  const token = getAuthToken()
  const url = buildUrl(path)
  const cacheKey = `${token ?? ''}:${url}`
  const ttlMs = isGet && !bypassCache ? resolveGetTtlMs(path) : 0

  if (!isGet) {
    invalidateApiCacheForPath(path)
  }

  if (isGet && ttlMs > 0) {
    const fresh = responseCache.get(cacheKey)
    if (fresh && fresh.expiresAt > Date.now()) {
      return fresh.data as T
    }
  }

  if (isGet) {
    const inflight = inflightGets.get(cacheKey)
    if (inflight) {
      return inflight as Promise<T>
    }
  }

  const execute = async (): Promise<T> => {
    const headers = new Headers(init.headers)
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`)
    }
    if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }

    const cached = isGet ? etagCache.get(cacheKey) : undefined
    if (isGet && cached && !headers.has('If-None-Match')) {
      headers.set('If-None-Match', cached.etag)
    }

    const response = await fetch(url, {
      ...init,
      headers,
    })

    if (response.status === 401) {
      handleUnauthorized(path, Boolean(token))
      const parsed = await parseErrorPayload(response)
      throw new ApiError(parsed.message, 401, parsed.data)
    }

    if (isGet && response.status === 304 && cached) {
      if (ttlMs > 0) {
        setBoundedCache(responseCache, cacheKey, { expiresAt: Date.now() + ttlMs, data: cached.data })
      }
      return cached.data as T
    }

    if (!response.ok) {
      const parsed = await parseErrorPayload(response)
      throw new ApiError(parsed.message, response.status, parsed.data)
    }

    let data: T
    if (response.status === 204) {
      data = undefined as T
    } else {
      const text = await response.text()
      data = text ? (JSON.parse(text) as T) : (undefined as T)
    }

    if (isGet) {
      const etag = response.headers.get('ETag')
      if (etag) {
        setBoundedCache(etagCache, cacheKey, { etag, data })
      }
      if (ttlMs > 0) {
        setBoundedCache(responseCache, cacheKey, { expiresAt: Date.now() + ttlMs, data })
      }
    } else {
      invalidateApiCacheForPath(path)
    }

    return data
  }

  if (isGet) {
    const promise = execute().finally(() => {
      inflightGets.delete(cacheKey)
    })
    inflightGets.set(cacheKey, promise)
    return promise
  }

  return execute()
}

export function apiUpload<T>(
  path: string,
  formData: FormData,
  onProgress?: (percent: number) => void,
): Promise<T> {
  invalidateApiCachePrefix('/api/storage')
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const token = getAuthToken()

    xhr.open('POST', buildUrl(path))
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }

    xhr.onload = () => {
      if (xhr.status === 401) {
        handleUnauthorized(path, Boolean(token))
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as T) : (undefined as T)
          resolve(parsed)
        } catch (err) {
          reject(err)
        }
        return
      }
      let message = `Upload failed (${xhr.status})`
      try {
        const parsed = JSON.parse(xhr.responseText) as { error?: string; message?: string }
        message = parsed.error || parsed.message || message
      } catch {
        if (xhr.responseText) message = xhr.responseText
      }
      reject(new ApiError(message, xhr.status))
    }

    xhr.onerror = () => reject(new TypeError('Network error during upload'))
    xhr.onabort = () => reject(new Error('Upload aborted'))
    xhr.send(formData)
  })
}

export function getFileDownloadUrl(
  key: string,
  options?: { includeTokenQuery?: boolean },
): string {
  const base = buildUrl(`/api/files/${encodeURIComponent(key)}`)
  if (options?.includeTokenQuery !== true) return base
  const token = getAuthToken()
  return token ? `${base}?token=${encodeURIComponent(token)}` : base
}

export function getWsUrl(path: string): string {
  const base = getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8787')
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://').replace(/\/+$/, '')
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const token = getAuthToken()
  if (!token) return `${wsBase}${normalizedPath}`
  const sep = normalizedPath.includes('?') ? '&' : '?'
  return `${wsBase}${normalizedPath}${sep}token=${encodeURIComponent(token)}`
}

/**
 * Exchange Bearer JWT for a short-lived (30s), path-scoped WebSocket ticket so
 * 7-day JWTs are never placed in WebSocket URL query strings.
 * Falls back to getWsUrl(path) only on 404 (rolling deploy compatibility).
 */
export async function resolveWsUrl(path: string): Promise<string> {
  const base = getApiBaseUrl() || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8787')
  const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://').replace(/\/+$/, '')
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  if (!getAuthToken()) return `${wsBase}${normalizedPath}`
  try {
    const res = await apiRequest<{ ticket?: string }>('/api/auth/ws-ticket', {
      method: 'POST',
      body: JSON.stringify({ path: normalizedPath }),
    })
    if (res?.ticket) {
      const sep = normalizedPath.includes('?') ? '&' : '?'
      return `${wsBase}${normalizedPath}${sep}ticket=${encodeURIComponent(res.ticket)}`
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return getWsUrl(normalizedPath)
    }
    throw err
  }
  return getWsUrl(normalizedPath)
}
