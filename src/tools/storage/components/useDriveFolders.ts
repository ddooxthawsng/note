import {
  useMemo
} from 'react'
import {
  computeFolderTreeStats
} from '../utils/arkeQuery'
import type {
  StorageDriveViewMode,
  StorageFile,
  StorageFolder
} from '../types'
import type { FlatFolderRow } from './StorageDriveView'

interface Options {
  folders: StorageFolder[]
  selectedFolderId: string | null
  activeView: StorageDriveViewMode
  searchQuery: string
  files: StorageFile[]
}

export function useDriveFolders({ folders, selectedFolderId, activeView, searchQuery, files }: Options) {
  const folderById = useMemo(() => {
    const map = new Map<string, StorageFolder>()
    for (const f of folders) map.set(f.id, f)
    return map
  }, [folders])

  const childrenByParent = useMemo(() => {
    const map = new Map<string | null, StorageFolder[]>()
    for (const f of folders) {
      const key = f.parentId && folderById.has(f.parentId) ? f.parentId : null
      const list = map.get(key) ?? []
      list.push(f)
      map.set(key, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    }
    return map
  }, [folders, folderById])

  const allFlatFolders = useMemo<FlatFolderRow[]>(() => {
    const rows: FlatFolderRow[] = []
    const visited = new Set<string>()
    const walk = (parentId: string | null, depth: number) => {
      const children = childrenByParent.get(parentId) ?? []
      for (const child of children) {
        if (visited.has(child.id)) continue
        visited.add(child.id)
        rows.push({ folder: child, depth })
        walk(child.id, depth + 1)
      }
    }
    walk(null, 0)
    return rows
  }, [childrenByParent])

  const activeBreadcrumb = useMemo(() => {
    const chain: StorageFolder[] = []
    const visited = new Set<string>()
    let cursorId = selectedFolderId
    while (cursorId && !visited.has(cursorId)) {
      visited.add(cursorId)
      const folder = folderById.get(cursorId)
      if (!folder) break
      chain.unshift(folder)
      cursorId = folder.parentId
    }
    return chain
  }, [selectedFolderId, folderById])

  const childFoldersHere = useMemo(() => {
    if (activeView !== 'all' || searchQuery.trim().length > 0) return []
    return childrenByParent.get(selectedFolderId) ?? []
  }, [activeView, searchQuery, childrenByParent, selectedFolderId])

  const folderStats = useMemo(
    () => computeFolderTreeStats(folders, files),
    [folders, files],
  )

  function getFolderPathLabel(folderId: string | null): string {
    if (!folderId) return 'Kho của tôi'
    const parts: string[] = []
    const visited = new Set<string>()
    let cursor: string | null = folderId
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor)
      const folder = folderById.get(cursor)
      if (!folder) break
      parts.unshift(folder.name)
      cursor = folder.parentId
    }
    return parts.length > 0 ? `Kho của tôi / ${parts.join(' / ')}` : 'Kho của tôi'
  }

  return {
    childFoldersHere, folderById, activeBreadcrumb, folderStats, getFolderPathLabel,
    allFlatFolders,
  }
}
