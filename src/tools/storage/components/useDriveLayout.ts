import {
  useEffect, useState
} from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import type {
  StorageSortDir,
  StorageSortField, StorageViewLayout
} from '../types'

const VIEW_LAYOUT_STORAGE_KEY = 'tool_storage_view_layout'
const ARKE_LAYOUTS: readonly StorageViewLayout[] = ['grid', 'compact', 'list', 'columns', 'photos']

function isStorageViewLayout(v: unknown): v is StorageViewLayout {
  return typeof v === 'string' && (ARKE_LAYOUTS as readonly string[]).includes(v)
}

function readInitialViewLayout(): StorageViewLayout {
  try {
    const raw = localStorage.getItem(VIEW_LAYOUT_STORAGE_KEY)
    if (isStorageViewLayout(raw)) return raw
  } catch {
    // Ignore storage access errors
  }
  return 'compact'
}

interface Options {
  paneMode: boolean
}

export function useDriveLayout({ paneMode }: Options) {
  const [viewLayout, setViewLayout] = useState<StorageViewLayout>(() => {
    if (paneMode) return 'compact'
    const remote = useUserPrefsStore.getState().prefs.storage?.viewLayout
    if (isStorageViewLayout(remote)) return remote
    return readInitialViewLayout()
  })
  const [iconZoom, setIconZoom] = useState<number>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.iconZoom
    return typeof remote === 'number' && remote >= 96 && remote <= 240 ? remote : 160
  })
  const [expandedListFolderIds, setExpandedListFolderIds] = useState<Set<string>>(new Set())
  const [sortField, setSortField] = useState<StorageSortField>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.sortField
    return (remote === 'name' || remote === 'sizeBytes' || remote === 'updatedAt' ? remote : 'updatedAt')
  })
  const [sortDir, setSortDir] = useState<StorageSortDir>(() => {
    const remote = useUserPrefsStore.getState().prefs.storage?.sortDir
    return remote === 'asc' || remote === 'desc' ? remote : 'desc'
  })
  const remoteStoragePrefs = useUserPrefsStore((s) => s.prefs.storage)

  useEffect(() => {
    if (!remoteStoragePrefs) return
    if (!paneMode && isStorageViewLayout(remoteStoragePrefs.viewLayout)) {
      setViewLayout(remoteStoragePrefs.viewLayout)
      try { localStorage.setItem(VIEW_LAYOUT_STORAGE_KEY, remoteStoragePrefs.viewLayout) } catch { /* ignore storage quota */ }
    }
    if (
      typeof remoteStoragePrefs.iconZoom === 'number' &&
      remoteStoragePrefs.iconZoom >= 96 &&
      remoteStoragePrefs.iconZoom <= 240
    ) {
      setIconZoom(remoteStoragePrefs.iconZoom)
    }
    if (
      remoteStoragePrefs.sortField === 'name' ||
      remoteStoragePrefs.sortField === 'sizeBytes' ||
      remoteStoragePrefs.sortField === 'updatedAt'
    ) {
      setSortField(remoteStoragePrefs.sortField)
    }
    if (remoteStoragePrefs.sortDir === 'asc' || remoteStoragePrefs.sortDir === 'desc') {
      setSortDir(remoteStoragePrefs.sortDir)
    }
  }, [remoteStoragePrefs, paneMode])

  function updateViewLayout(next: StorageViewLayout) {
    setViewLayout(next)
    if (!paneMode) {
      try { localStorage.setItem(VIEW_LAYOUT_STORAGE_KEY, next) } catch { /* ignore storage quota */ }
      useUserPrefsStore.getState().patchPrefs('storage', { viewLayout: next })
    }
  }

  function updateIconZoom(next: number) {
    const clamped = Math.max(96, Math.min(240, Math.round(next)))
    setIconZoom(clamped)
    if (!paneMode) {
      useUserPrefsStore.getState().patchPrefs('storage', { iconZoom: clamped })
    }
  }

  function updateSortField(next: StorageSortField) {
    setSortField(next)
    useUserPrefsStore.getState().patchPrefs('storage', { sortField: next })
  }

  function toggleSortDir() {
    setSortDir((d) => {
      const next: StorageSortDir = d === 'asc' ? 'desc' : 'asc'
      useUserPrefsStore.getState().patchPrefs('storage', { sortDir: next })
      return next
    })
  }

  return {
    viewLayout, sortField, sortDir, updateSortField, toggleSortDir, updateViewLayout,
    iconZoom, updateIconZoom, expandedListFolderIds, setExpandedListFolderIds,
  }
}
