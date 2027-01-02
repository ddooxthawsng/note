import {
  useEffect,
  useMemo
} from 'react'
import {
  isArkeQueryEmpty,
  matchesArkeQuery,
  parseArkeSearchQuery
} from '../utils/arkeQuery'
import type {
  StorageDriveViewMode,
  StorageFile,
  StorageFolder, StorageSortDir,
  StorageSortField, StorageViewLayout
} from '../types'

interface Options {
  searchQuery: string
  files: StorageFile[]
  activeView: StorageDriveViewMode
  viewLayout: StorageViewLayout
  selectedFolderId: string | null
  sortField: StorageSortField
  sortDir: StorageSortDir
  onVisibleFilesChange: ((files: StorageFile[]) => void) | undefined
  childFoldersHere: StorageFolder[]
  selectedKeys: Set<string>
}

export function useDriveFiles({
  searchQuery, files, activeView, viewLayout, selectedFolderId, sortField, sortDir,
  onVisibleFilesChange, childFoldersHere, selectedKeys,
}: Options) {
  const parsedQuery = useMemo(() => parseArkeSearchQuery(searchQuery), [searchQuery])
  const hasSearchQuery = !isArkeQueryEmpty(parsedQuery)

  const visibleFiles = useMemo(() => {
    const nowMs = Date.now()
    const filtered = files.filter((file) => {
      if (activeView === 'trash') {
        if (!file.isDeleted) return false
      } else {
        if (file.isDeleted) return false
        if (activeView === 'starred' && !file.isStarred) return false
        if (activeView === 'all' && !hasSearchQuery && viewLayout !== 'photos') {
          if (selectedFolderId !== null) {
            if (file.folderId !== selectedFolderId) return false
          } else {
            if (file.folderId !== null) return false
          }
        }
      }
      if (!hasSearchQuery) return true
      return matchesArkeQuery(file, parsedQuery, nowMs)
    })

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0
      if (sortField === 'name') {
        cmp = a.fileName.localeCompare(b.fileName, 'vi')
      } else if (sortField === 'sizeBytes') {
        cmp = a.sizeBytes - b.sizeBytes
      } else {
        cmp = a.updatedAt - b.updatedAt
      }
      return sortDir === 'asc' ? cmp : -cmp
    })

    if (activeView === 'recent' && !hasSearchQuery) {
      return sorted.slice(0, 50)
    }
    return sorted
  }, [files, activeView, selectedFolderId, hasSearchQuery, parsedQuery, sortField, sortDir, viewLayout])

  useEffect(() => {
    onVisibleFilesChange?.(visibleFiles)
  }, [visibleFiles, onVisibleFilesChange])

  const orderedSelectKeys = useMemo(
    () => [
      ...childFoldersHere.map((f) => `folder:${f.id}`),
      ...visibleFiles.map((f) => `file:${f.id}`),
    ],
    [childFoldersHere, visibleFiles],
  )

  const selectedFolderIds = useMemo(
    () => childFoldersHere.filter((f) => selectedKeys.has(`folder:${f.id}`)).map((f) => f.id),
    [childFoldersHere, selectedKeys],
  )

  const selectedFileIds = useMemo(
    () => visibleFiles.filter((f) => selectedKeys.has(`file:${f.id}`)).map((f) => f.id),
    [visibleFiles, selectedKeys],
  )

  const totalSelectedCount = selectedFolderIds.length + selectedFileIds.length
  const allVisibleSelected =
    orderedSelectKeys.length > 0 && orderedSelectKeys.every((k) => selectedKeys.has(k))

  return {
    orderedSelectKeys, allVisibleSelected, totalSelectedCount, selectedFileIds, visibleFiles,
    selectedFolderIds,
  }
}
