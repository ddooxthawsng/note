import toast from 'react-hot-toast'
import { invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import { confirmDialog } from '@/shared/utils/dialog'
import { collectDescendantFolderIds } from './selectionUtils'
import {
  batchDeleteStorageFolders, batchStorageFiles, createStorageFolder, deleteStorageFolder, renameStorageFolder
} from './storageService'
import type {
  StorageDriveViewMode,
  StorageFile,
  StorageFolder, StorageQuota
} from './types'
import type { MachineIdentity } from '@/tools/storage/windowsDirectory'

interface Options {
  canUpload: boolean
  storageScope: "all" | "manual" | "sync"
  selectedMachineId: string | null
  machineIdentity: MachineIdentity
  setFolders: React.Dispatch<React.SetStateAction<StorageFolder[]>>
  setExpandedFolderIds: React.Dispatch<React.SetStateAction<Set<string>>>
  setActiveView: React.Dispatch<React.SetStateAction<StorageDriveViewMode>>
  setSelectedFolderId: React.Dispatch<React.SetStateAction<string | null>>
  setQuota: React.Dispatch<React.SetStateAction<StorageQuota>>
  folders: StorageFolder[]
  activeFiles: StorageFile[]
  setActiveFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  setTrashFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  selectedFolderId: string | null
}

export function storageFolders({
  canUpload, storageScope, selectedMachineId, machineIdentity, setFolders,
  setExpandedFolderIds, setActiveView, setSelectedFolderId, setQuota, folders, activeFiles,
  setActiveFiles, setTrashFiles, selectedFolderId,
}: Options) {
  async function handleCreateFolder(name: string, parentId: string | null) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    try {
      const isSyncScope = storageScope === 'sync'
      const created = await createStorageFolder(
        name,
        parentId,
        isSyncScope
          ? {
              scope: 'sync',
              machineId: selectedMachineId || machineIdentity.machineId,
              machineName: machineIdentity.machineName,
            }
          : { scope: 'manual' },
      )
      setFolders((prev) => [...prev, created])
      if (parentId) {
        setExpandedFolderIds((prev) => new Set(prev).add(parentId))
      }
      setActiveView('all')
      setSelectedFolderId(created.id)
      toast.success(`Đã tạo thư mục "${created.name}"`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tạo thư mục.')
      throw err
    }
  }

  async function handleRenameFolder(folder: StorageFolder, nextName: string) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    try {
      const updated = await renameStorageFolder(folder.id, nextName)
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? updated : f)))
      toast.success('Đã đổi tên thư mục.')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đổi tên thư mục.')
      throw err
    }
  }

  function applyDeletedFoldersLocally(deletedIds: string[], nextQuota?: StorageQuota) {
    const deletedSet = new Set(deletedIds)
    if (deletedSet.size === 0) {
      if (nextQuota) setQuota(nextQuota)
      return
    }
    const now = Date.now()
    const folderById = new Map(folders.map((f) => [f.id, f]))

    const movedToTrash = activeFiles
      .filter((f) => f.folderId && deletedSet.has(f.folderId))
      .map((f) => ({ ...f, folderId: null, isDeleted: true, deletedAt: now, updatedAt: now }))
    const movedIds = new Set(movedToTrash.map((f) => f.id))

    setFolders((prev) => prev.filter((f) => !deletedSet.has(f.id)))
    setActiveFiles((prev) => prev.filter((f) => !f.folderId || !deletedSet.has(f.folderId)))
    setTrashFiles((prev) => {
      const cleaned = prev
        .filter((f) => !movedIds.has(f.id))
        .map((f) => (f.folderId && deletedSet.has(f.folderId) ? { ...f, folderId: null, updatedAt: now } : f))
      return [...movedToTrash, ...cleaned]
    })

    if (selectedFolderId && deletedSet.has(selectedFolderId)) {
      let cursor: string | null = folderById.get(selectedFolderId)?.parentId ?? null
      const visited = new Set<string>()
      while (cursor && deletedSet.has(cursor) && !visited.has(cursor)) {
        visited.add(cursor)
        cursor = folderById.get(cursor)?.parentId ?? null
      }
      setSelectedFolderId(cursor && !deletedSet.has(cursor) ? cursor : null)
    }

    if (nextQuota) setQuota(nextQuota)
    invalidateApiCachePrefix('/api/storage')
  }

  async function handleDeleteFolder(folder: StorageFolder) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    const descendantIds = collectDescendantFolderIds([folder.id], folders)
    const subfolderCount = Math.max(0, descendantIds.size - 1)
    const nestedFileCount = activeFiles.filter(
      (f) => f.folderId && descendantIds.has(f.folderId),
    ).length

    const detailParts: string[] = []
    if (subfolderCount > 0) detailParts.push(`${subfolderCount} thư mục con`)
    if (nestedFileCount > 0) detailParts.push(`${nestedFileCount} tệp bên trong`)
    const message =
      detailParts.length > 0
        ? `Thư mục "${folder.name}" cùng ${detailParts.join(' và ')} sẽ bị dọn sạch (tệp được chuyển vào Thùng rác, không bị sổ ra ngoài).`
        : `Xóa thư mục trống "${folder.name}"?`

    const confirmed = await confirmDialog(
      `Xóa thư mục "${folder.name}"?`,
      message,
      'Xóa thư mục',
    )
    if (!confirmed) return
    try {
      const res = await deleteStorageFolder(folder.id)
      const deletedIds =
        res.deletedFolderIds && res.deletedFolderIds.length > 0
          ? res.deletedFolderIds
          : Array.from(descendantIds)
      applyDeletedFoldersLocally(deletedIds, res.quota)
      const totalDeletedFolders = res.deletedFolderCount ?? deletedIds.length
      const movedCount = res.affectedFiles ?? nestedFileCount
      toast.success(
        movedCount > 0
          ? `Đã xóa ${totalDeletedFolders} thư mục và chuyển ${movedCount} tệp vào Thùng rác.`
          : `Đã xóa ${totalDeletedFolders} thư mục.`,
      )
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa thư mục.')
    }
  }

  async function handleBatchDeleteItems(folderIds: string[], fileIds: string[]) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    if (folderIds.length === 0 && fileIds.length === 0) return

    const deletedFolderSet = collectDescendantFolderIds(folderIds, folders)
    const nestedFileCount = activeFiles.filter(
      (f) => f.folderId && deletedFolderSet.has(f.folderId),
    ).length
    const standaloneFileIds = fileIds.filter((id) => {
      const f = activeFiles.find((item) => item.id === id)
      return Boolean(f && (!f.folderId || !deletedFolderSet.has(f.folderId)))
    })

    const totalFolders = deletedFolderSet.size || folderIds.length
    const totalFiles = nestedFileCount + standaloneFileIds.length
    const summaryParts: string[] = []
    if (totalFolders > 0) summaryParts.push(`${totalFolders} thư mục (gồm cả thư mục con)`)
    if (totalFiles > 0) summaryParts.push(`${totalFiles} tệp`)

    const confirmed = await confirmDialog(
      `Xóa ${summaryParts.join(' và ')}?`,
      totalFiles > 0
        ? 'Các thư mục đã chọn (và thư mục con) sẽ bị xóa; toàn bộ tệp bên trong và tệp đã chọn sẽ được chuyển vào Thùng rác.'
        : 'Các thư mục đã chọn (và thư mục con) sẽ bị xóa.',
      'Xóa đã chọn',
    )
    if (!confirmed) return

    try {
      let latestQuota: StorageQuota | undefined
      let actualDeletedFolders = 0
      let actualMovedFiles = 0

      if (folderIds.length > 0) {
        const folderRes = await batchDeleteStorageFolders(folderIds)
        const deletedIds =
          folderRes.deletedFolderIds && folderRes.deletedFolderIds.length > 0
            ? folderRes.deletedFolderIds
            : Array.from(deletedFolderSet)
        actualDeletedFolders = folderRes.deletedFolderCount ?? deletedIds.length
        actualMovedFiles += folderRes.affectedFiles ?? nestedFileCount
        latestQuota = folderRes.quota
        applyDeletedFoldersLocally(deletedIds, latestQuota)
      }

      if (standaloneFileIds.length > 0) {
        const fileRes = await batchStorageFiles(standaloneFileIds, 'trash')
        latestQuota = fileRes.quota
        actualMovedFiles += fileRes.affected
        const idSet = new Set(standaloneFileIds)
        const now = Date.now()
        const moved = activeFiles
          .filter((f) => idSet.has(f.id))
          .map((f) => ({ ...f, isDeleted: true, deletedAt: now, updatedAt: now }))
        setActiveFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setTrashFiles((prev) => [...moved, ...prev.filter((f) => !idSet.has(f.id))])
        if (latestQuota) setQuota(latestQuota)
        invalidateApiCachePrefix('/api/storage')
      }

      const doneParts: string[] = []
      if (actualDeletedFolders > 0) doneParts.push(`xóa ${actualDeletedFolders} thư mục`)
      if (actualMovedFiles > 0) doneParts.push(`chuyển ${actualMovedFiles} tệp vào Thùng rác`)
      toast.success(`Đã ${doneParts.join(' và ')}.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa các mục đã chọn.')
    }
  }

  return {
    handleDeleteFolder, handleCreateFolder, handleRenameFolder, handleBatchDeleteItems,
  }
}
