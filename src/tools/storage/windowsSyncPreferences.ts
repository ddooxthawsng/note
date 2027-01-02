import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  DEFAULT_WIN_SYNC_IGNORE_PATTERNS,parseIgnorePatterns
} from './syncIgnore'
import type {
WinSyncHistoryEntry,
WinSyncScopeMode,WinSyncTargetConfig
} from './types'

const HISTORY_LIMIT = 20

export function normalizeSyncProfileId(userId: string | null | undefined): string {
  const trimmed = (userId ?? '').trim()
  if (!trimmed || trimmed === 'anonymous' || trimmed === 'default') {
    throw new Error('Cần đăng nhập tài khoản hợp lệ để sử dụng Đồng bộ Windows theo từng profile.')
  }
  return trimmed
}

export function getStorageKey(userId: string): string {
  return `win-sync-dir:${normalizeSyncProfileId(userId)}`
}

function getHistoryStorageKey(userId: string): string {
  return `win-sync-history:${normalizeSyncProfileId(userId)}`
}

function getIgnoreStorageKey(userId: string): string {
  return `win-sync-ignore:${normalizeSyncProfileId(userId)}`
}

function getTargetStorageKey(userId: string): string {
  return `win-sync-target:${normalizeSyncProfileId(userId)}`
}

export function getWindowsSyncTargetConfig(userId: string): WinSyncTargetConfig {
  try {
    const raw = localStorage.getItem(getTargetStorageKey(userId))
    if (!raw) return { mode: 'machine', cloudFolderId: null }
    const parsed = JSON.parse(raw) as Partial<WinSyncTargetConfig>
    const mode: WinSyncScopeMode = parsed.mode === 'unified' ? 'unified' : 'machine'
    const cloudFolderId =
      typeof parsed.cloudFolderId === 'string' && parsed.cloudFolderId.trim().length > 0
        ? parsed.cloudFolderId.trim()
        : null
    return { mode, cloudFolderId }
  } catch {
    return { mode: 'machine', cloudFolderId: null }
  }
}

export function saveWindowsSyncTargetConfig(
  userId: string,
  config: WinSyncTargetConfig,
): WinSyncTargetConfig {
  const clean: WinSyncTargetConfig = {
    mode: config.mode === 'unified' ? 'unified' : 'machine',
    cloudFolderId:
      typeof config.cloudFolderId === 'string' && config.cloudFolderId.trim().length > 0
        ? config.cloudFolderId.trim()
        : null,
  }
  try {
    localStorage.setItem(getTargetStorageKey(userId), JSON.stringify(clean))
  } catch {
    // Ignore storage quota errors
  }
  return clean
}

export function getWindowsSyncIgnorePatterns(userId: string): string[] {
  const remote = useUserPrefsStore.getState().prefs.storage?.winSyncIgnorePatterns
  if (Array.isArray(remote) && remote.length > 0) {
    return parseIgnorePatterns(remote.join('\n'))
  }
  try {
    const key = getIgnoreStorageKey(userId)
    const raw = localStorage.getItem(key)
    if (raw === null) return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
    const cleanLines = parsed.filter((item): item is string => typeof item === 'string')
    return parseIgnorePatterns(cleanLines.join('\n'))
  } catch {
    return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
  }
}

export function saveWindowsSyncIgnorePatterns(userId: string, patterns: string[]): string[] {
  const normalized = parseIgnorePatterns(patterns.join('\n'))
  try {
    const key = getIgnoreStorageKey(userId)
    localStorage.setItem(key, JSON.stringify(normalized))
  } catch {
    // Ignore storage quota / private mode errors
  }
  useUserPrefsStore.getState().patchPrefs('storage', { winSyncIgnorePatterns: normalized })
  return normalized
}

export function resetWindowsSyncIgnorePatterns(userId: string): string[] {
  try {
    const key = getIgnoreStorageKey(userId)
    localStorage.removeItem(key)
  } catch {
    // Ignore missing/invalid userId or storage errors
  }
  useUserPrefsStore.getState().patchPrefs('storage', { winSyncIgnorePatterns: null as unknown as undefined })
  return [...DEFAULT_WIN_SYNC_IGNORE_PATTERNS]
}

export function buildProfileFolderSlug(email?: string | null, uid?: string): string {
  const raw = (email && email.trim()) || (uid && uid.trim()) || 'profile'
  const replaced = raw
    .toLowerCase()
    .replace(/[@.\\/:*?"<>|\s]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
  const candidate = replaced.slice(0, 64) || 'profile'
  return safeSegmentOrFallback(candidate, 'profile')
}

export function getWindowsSyncHistory(userId: string): WinSyncHistoryEntry[] {
  try {
    const key = getHistoryStorageKey(userId)
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.slice(0, HISTORY_LIMIT) as WinSyncHistoryEntry[]
  } catch {
    return []
  }
}

export function appendWindowsSyncHistory(
  userId: string,
  entry: WinSyncHistoryEntry,
): WinSyncHistoryEntry[] {
  const key = getHistoryStorageKey(userId)
  const existing = getWindowsSyncHistory(userId)
  const next = [entry, ...existing.filter((item) => item.id !== entry.id)].slice(0, HISTORY_LIMIT)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    // Ignore storage quota / private mode errors
  }
  return next
}

export function clearWindowsSyncHistory(userId: string): void {
  try {
    const key = getHistoryStorageKey(userId)
    localStorage.removeItem(key)
  } catch {
    // Ignore errors
  }
}

/** Sanitize a single Windows file/folder segment and reject path traversal. */
export function sanitizeWindowsSegment(rawName: string): string {
  const trimmed = rawName.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    throw new Error(`Tên thư mục hoặc tệp không hợp lệ: "${rawName}"`)
  }
  const cleaned = trimmed
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error(`Tên thư mục hoặc tệp không hợp lệ: "${rawName}"`)
  }
  return cleaned.slice(0, 200)
}

export function safeSegmentOrFallback(rawName: string, fallback: string): string {
  try {
    return sanitizeWindowsSegment(rawName)
  } catch {
    return fallback
  }
}
