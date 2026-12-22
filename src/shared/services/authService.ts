import { AUTH_EXPIRED_EVENT, apiRequest, getAuthToken, setAuthToken } from '@/shared/lib/apiClient'
import { getFreshSnapshot, getSnapshot, notifyDataChanged, onDataChanged, setSnapshot } from '@/shared/lib/localCache'
import type { AppUser } from '@/shared/types/user'
import type { Note } from '@/tools/notes/types/note'
import type { Folder } from '@/tools/notes/types/folder'
import type { Task } from '@/tools/notes/tasks/types/task'

export const PRIMARY_ADMIN_EMAIL = 'ddooxthawsng@gmail.com'
const CACHED_AUTH_USER_KEY = 'cached_auth_user'
const POLL_INTERVAL_MS = 600_000

export interface StorageQuotaInfo {
  usedBytes: number
  limitBytes: number
  remainingBytes: number
  fileCount: number
  maxFileBytes: number
  backend: 'r2' | 'd1' | string
}

export interface BootstrapResponse {
  user?: AppUser | null
  notes?: Note[]
  folders?: Folder[]
  tasks?: Task[]
  geminiApiKey?: string | null
  geminiConfig?: { apiKey?: string | null } | null
  storageQuota?: StorageQuotaInfo | null
  quota?: StorageQuotaInfo | null
}

export interface ApprovedUser {
  uid: string
  email: string
  displayName: string
  role: 'admin' | 'user'
}

type AuthListener = (user: AppUser | null) => void
const authListeners = new Set<AuthListener>()
let currentAuthUser: AppUser | null = readCachedAuthUser()
let inflightBootstrap: Promise<BootstrapResponse | null> | null = null
let lastBootstrapAt = 0

export function waitForActiveBootstrap(): Promise<BootstrapResponse | null> {
  return inflightBootstrap ?? Promise.resolve(null)
}

export function hasRecentBootstrap(withinMs = 20_000): boolean {
  return lastBootstrapAt > 0 && Date.now() - lastBootstrapAt <= withinMs
}

function readCachedAuthUser(): AppUser | null {
  if (!getAuthToken()) return null
  try {
    const raw = localStorage.getItem(CACHED_AUTH_USER_KEY)
    return raw ? (JSON.parse(raw) as AppUser) : null
  } catch {
    return null
  }
}

function writeCachedAuthUser(user: AppUser | null): void {
  currentAuthUser = user
  try {
    if (user) localStorage.setItem(CACHED_AUTH_USER_KEY, JSON.stringify(user))
    else localStorage.removeItem(CACHED_AUTH_USER_KEY)
  } catch {
    // Ignore storage errors
  }
}

function notifyAuthListeners(user: AppUser | null): void {
  writeCachedAuthUser(user)
  for (const cb of authListeners) {
    try {
      cb(user)
    } catch {
      // Ignore listener errors
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener(AUTH_EXPIRED_EVENT, () => {
    notifyAuthListeners(null)
  })
}

export async function signUp(email: string, password: string, displayName: string): Promise<AppUser> {
  const res = await apiRequest<{ token: string; user: AppUser }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, displayName }),
  })
  setAuthToken(res.token)
  notifyAuthListeners(res.user)
  return res.user
}

export async function signIn(email: string, password: string): Promise<AppUser> {
  const res = await apiRequest<{ token: string; user: AppUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  setAuthToken(res.token)
  notifyAuthListeners(res.user)
  return res.user
}

export async function logOut(): Promise<void> {
  setAuthToken(null)
  try {
    localStorage.removeItem('gemini_api_key')
  } catch {
    // Ignore
  }
  notifyAuthListeners(null)
}

export async function updateDisplayName(displayName: string): Promise<AppUser> {
  const res = await apiRequest<{ user: AppUser }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({ displayName }),
  })
  notifyAuthListeners(res.user)
  return res.user
}

export async function updateGeminiApiKey(geminiApiKey: string): Promise<void> {
  const res = await apiRequest<{ user: AppUser }>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({ geminiApiKey: geminiApiKey || null }),
  })
  notifyAuthListeners(res.user)
}

export async function saveSharedGeminiConfig(geminiApiKey: string, updatedBy?: string | null): Promise<void> {
  const cleanKey = geminiApiKey.trim()
  if (cleanKey) localStorage.setItem('gemini_api_key', cleanKey)
  else localStorage.removeItem('gemini_api_key')

  await apiRequest('/api/config/gemini', {
    method: 'PUT',
    body: JSON.stringify({
      apiKey: cleanKey || null,
      updatedBy: updatedBy ?? null,
    }),
  })
  notifyDataChanged('config:gemini')
}

export function subscribeToSharedGeminiConfig(
  cb?: (apiKey: string) => void,
  options?: { skipInitial?: boolean },
): () => void {
  let stopped = false

  const load = async () => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    try {
      const res = await apiRequest<{ data?: { apiKey?: string | null } | null }>('/api/config/gemini')
      if (stopped || !res.data) return
      const key = typeof res.data.apiKey === 'string' ? res.data.apiKey : ''
      if (key) localStorage.setItem('gemini_api_key', key)
      else localStorage.removeItem('gemini_api_key')
      cb?.(key)
    } catch {
      // Ignore permission or network errors before approval / offline
    }
  }

  if (!options?.skipInitial) {
    void load()
  }
  const unsubEvent = onDataChanged('config:gemini', () => void load())
  const timer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void load()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    unsubEvent()
    clearInterval(timer)
  }
}

export async function bootstrapWorkspace(): Promise<BootstrapResponse | null> {
  if (!getAuthToken()) return null
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null
  if (inflightBootstrap) return inflightBootstrap

  inflightBootstrap = (async () => {
    try {
      const res = await apiRequest<BootstrapResponse>('/api/bootstrap')
      const uid = res.user?.uid ?? currentAuthUser?.uid
      if (res.user && JSON.stringify(currentAuthUser) !== JSON.stringify(res.user)) {
        notifyAuthListeners(res.user)
      }

      const writes: Promise<void>[] = []
      if (uid) {
        if (Array.isArray(res.notes)) {
          writes.push(setSnapshot(`notes:${uid}`, res.notes))
        }
        if (Array.isArray(res.folders)) {
          writes.push(setSnapshot(`folders:${uid}`, res.folders))
        }
        if (Array.isArray(res.tasks)) {
          writes.push(setSnapshot(`tasks:${uid}`, res.tasks))
        }
      }

      const quota = res.storageQuota ?? res.quota
      if (quota) {
        writes.push(setSnapshot('storageQuota', quota))
      }

      const geminiKey =
        typeof res.geminiApiKey === 'string'
          ? res.geminiApiKey
          : typeof res.geminiConfig?.apiKey === 'string'
            ? res.geminiConfig.apiKey
            : null
      try {
        if (geminiKey) {
          localStorage.setItem('gemini_api_key', geminiKey)
        } else if (res.geminiApiKey === null || res.geminiConfig?.apiKey === null) {
          localStorage.removeItem('gemini_api_key')
        }
      } catch {
        // Ignore storage errors
      }

      await Promise.all(writes)
      lastBootstrapAt = Date.now()
      notifyDataChanged('notes')
      notifyDataChanged('folders')
      notifyDataChanged('tasks')
      if (quota) {
        notifyDataChanged('storage')
      }
      return res
    } catch {
      return null
    } finally {
      inflightBootstrap = null
    }
  })()

  return inflightBootstrap
}

export async function refreshCurrentUser(): Promise<AppUser | null> {
  const token = getAuthToken()
  if (!token) {
    notifyAuthListeners(null)
    return null
  }
  const res = await apiRequest<{ user: AppUser }>('/api/auth/me')
  notifyAuthListeners(res.user)
  return res.user
}

export function subscribeToAuth(cb: (user: AppUser | null) => void): () => void {
  authListeners.add(cb)
  const token = getAuthToken()
  let refreshTimer: ReturnType<typeof setTimeout> | null = null

  if (!token) {
    cb(null)
  } else {
    const cached = readCachedAuthUser()
    if (cached) {
      cb(cached)
    }
    if (typeof navigator === 'undefined' || navigator.onLine) {
      if (cached) {
        refreshTimer = setTimeout(() => {
          refreshTimer = null
          if (!getAuthToken() || inflightBootstrap || hasRecentBootstrap(15_000)) return
          void refreshCurrentUser().catch(() => {
            if (!getAuthToken()) cb(null)
          })
        }, 350)
      } else {
        void refreshCurrentUser().catch(() => {
          if (!getAuthToken()) cb(null)
          else cb(null)
        })
      }
    } else if (!cached) {
      cb(null)
    }
  }

  return () => {
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer)
      refreshTimer = null
    }
    authListeners.delete(cb)
  }
}

export async function ensureUserProfile(
  _uid: string,
  _email: string | null,
  _displayName: string | null,
): Promise<void> {
  if (!getAuthToken() || (typeof navigator !== 'undefined' && !navigator.onLine)) return
  await refreshCurrentUser()
}

export function subscribeToApprovedUsers(cb: (users: ApprovedUser[]) => void): () => void {
  let stopped = false
  const cacheKey = 'users:approved'

  const load = async () => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    try {
      const res = await apiRequest<{ users: ApprovedUser[] }>('/api/users/approved')
      if (stopped) return
      const list = (res.users ?? [])
        .map((u) => ({
          uid: u.uid,
          email: u.email.trim().toLowerCase(),
          displayName: u.displayName || u.email.split('@')[0] || 'User',
          role: u.role || 'user',
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName))
      void setSnapshot(cacheKey, list)
      cb(list)
    } catch {
      // Keep cached users or empty fallback
    }
  }

  void getFreshSnapshot<ApprovedUser[]>(cacheKey, 60_000).then(async (fresh) => {
    if (stopped) return
    if (fresh) {
      cb(fresh)
      return
    }
    const cached = await getSnapshot<ApprovedUser[]>(cacheKey)
    if (!stopped && cached) cb(cached)
    void load()
  })
  const unsubEvent = onDataChanged('users:approved', () => void load())
  const timer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void load()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    unsubEvent()
    clearInterval(timer)
  }
}

export function getAuthProviderInfo(): {
  hasPassword: boolean
  hasGoogle: boolean
  email: string | null
} {
  return {
    hasPassword: true,
    hasGoogle: false,
    email: currentAuthUser?.email ?? null,
  }
}

export async function changeEmailPassword(currentPassword: string, newPassword: string): Promise<void> {
  const res = await apiRequest<{ ok: boolean; user: AppUser }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  })
  if (res.user) {
    notifyAuthListeners(res.user)
  }
}
