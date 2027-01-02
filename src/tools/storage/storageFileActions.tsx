import toast from 'react-hot-toast'
import { invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'
import {
  batchRenameStorageFiles,
  batchStorageFiles,
  batchTagStorageFiles, deleteStorageFile, emptyStorageTrash, moveStorageFile,
  renameStorageFile, restoreStorageFile,
  toggleStarStorageFile,
  updateStorageFileTags
} from './storageService'
import type {
  BatchStorageAction, StorageFile, StorageQuota
} from './types'

interface Options {
  canUpload: boolean
  setActiveFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  setQuota: React.Dispatch<React.SetStateAction<StorageQuota>>
  setTrashFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  activeFiles: StorageFile[]
  trashFiles: StorageFile[]
  loadStorageData: (silent?: boolean) => Promise<void>
}

export function storageFileActions({
  canUpload, setActiveFiles, setQuota, setTrashFiles, activeFiles, trashFiles,
  loadStorageData,
}: Options) {
  async function handleUpdateFileTags(file: StorageFile, tags: string[]) {
    if (!canUpload) return
    const prevTags = file.tags ?? []
    setActiveFiles((prev) =>
      prev.map((f) => (f.id === file.id ? { ...f, tags } : f)),
    )
    try {
      const res = await updateStorageFileTags(file.id, tags)
      if (res.file) {
        setActiveFiles((prev) =>
          prev.map((f) => (f.id === file.id ? { ...res.file!, isDeleted: false } : f)),
        )
      }
    } catch (err) {
      setActiveFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, tags: prevTags } : f)),
      )
      toast.error((err as Error).message || 'Không thể cập nhật nhãn.')
    }
  }

  async function handleRequestBatchTag(fileIds: string[]) {
    if (!canUpload || fileIds.length === 0) return
    const raw = await promptDialog(
      `Gắn nhãn cho ${fileIds.length} tệp`,
      'Ví dụ: work, 2026 (tối đa 32 ký tự)',
      '',
    )
    const tag = raw?.trim()
    if (!tag) return
    try {
      const res = await batchTagStorageFiles(fileIds, 'add_tag', tag)
      if (res.quota) setQuota(res.quota)
      const idSet = new Set(fileIds)
      const lower = tag.toLowerCase()
      setActiveFiles((prev) =>
        prev.map((f) => {
          if (!idSet.has(f.id)) return f
          const existing = f.tags ?? []
          if (existing.some((t) => t.toLowerCase() === lower) || existing.length >= 15) return f
          return { ...f, tags: [...existing, tag] }
        }),
      )
      invalidateApiCachePrefix('/api/storage')
      toast.success(`Đã gắn nhãn "#${tag}" cho ${res.affected} tệp.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể gắn nhãn hàng loạt.')
    }
  }

  async function handleApplyBatchRename(
    renames: Array<{ id: string; fileName: string }>,
    undoPayload: Array<{ id: string; fileName: string }>,
  ) {
    if (!canUpload || renames.length === 0) return
    const res = await batchRenameStorageFiles(renames)
    if (res.quota) setQuota(res.quota)
    const map = new Map(renames.map((r) => [r.id, r.fileName]))
    setActiveFiles((prev) =>
      prev.map((f) => {
        const nextName = map.get(f.id)
        return nextName ? { ...f, fileName: nextName, updatedAt: Date.now() } : f
      }),
    )
    invalidateApiCachePrefix('/api/storage')

    toast(
      (t) => (
        <div className="flex items-center gap-3 text-xs">
          <span>Đã đổi tên {res.affected} tệp.</span>
          {undoPayload.length > 0 && (
            <button
              type="button"
              onClick={() => {
                toast.dismiss(t.id)
                void (async () => {
                  try {
                    const undoRes = await batchRenameStorageFiles(undoPayload)
                    if (undoRes.quota) setQuota(undoRes.quota)
                    const undoMap = new Map(undoPayload.map((r) => [r.id, r.fileName]))
                    setActiveFiles((prev) =>
                      prev.map((f) => {
                        const prevName = undoMap.get(f.id)
                        return prevName ? { ...f, fileName: prevName, updatedAt: Date.now() } : f
                      }),
                    )
                    invalidateApiCachePrefix('/api/storage')
                    toast.success(`Đã hoàn tác tên cho ${undoRes.affected} tệp.`)
                  } catch (err) {
                    toast.error((err as Error).message || 'Không thể hoàn tác đổi tên.')
                  }
                })()
              }}
              className="rounded-md bg-accent px-2 py-1 font-semibold text-white hover:bg-accent-hover"
            >
              Hoàn tác
            </button>
          )}
        </div>
      ),
      { duration: 8000 },
    )
  }

  async function handleToggleStarFile(file: StorageFile) {
    if (!canUpload) {
      toast.error('Tài khoản chỉ có quyền xem & tải.')
      return
    }
    const nextStar = !file.isStarred
    setActiveFiles((prev) =>
      prev.map((f) => (f.id === file.id ? { ...f, isStarred: nextStar } : f)),
    )
    try {
      const res = await toggleStarStorageFile(file.id, nextStar)
      if (res.file) {
        setActiveFiles((prev) =>
          prev.map((f) => (f.id === file.id ? { ...res.file!, isDeleted: false } : f)),
        )
      }
    } catch (err) {
      setActiveFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, isStarred: file.isStarred } : f)),
      )
      toast.error((err as Error).message || 'Không thể cập nhật gắn sao.')
    }
  }

  async function handleRenameFile(file: StorageFile, nextName: string) {
    if (!canUpload) return
    try {
      const res = await renameStorageFile(file.id, nextName)
      if (res.quota) setQuota(res.quota)
      setActiveFiles((prev) =>
        prev.map((f) =>
          f.id === file.id ? (res.file ? { ...res.file, isDeleted: false } : { ...f, fileName: nextName }) : f,
        ),
      )
      toast.success('Đã đổi tên tệp.')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đổi tên tệp.')
      throw err
    }
  }

  async function handleMoveFiles(ids: string[], targetFolderId: string | null) {
    if (!canUpload || ids.length === 0) return
    try {
      if (ids.length === 1) {
        const res = await moveStorageFile(ids[0], targetFolderId)
        if (res.quota) setQuota(res.quota)
        setActiveFiles((prev) =>
          prev.map((f) =>
            f.id === ids[0]
              ? res.file
                ? { ...res.file, isDeleted: false }
                : { ...f, folderId: targetFolderId }
              : f,
          ),
        )
      } else {
        const res = await batchStorageFiles(ids, 'move', targetFolderId)
        if (res.quota) setQuota(res.quota)
        const idSet = new Set(ids)
        setActiveFiles((prev) =>
          prev.map((f) => (idSet.has(f.id) ? { ...f, folderId: targetFolderId } : f)),
        )
      }
      toast.success(`Đã di chuyển ${ids.length} tệp.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể di chuyển tệp.')
    }
  }

  async function handleTrashOrDeleteFile(file: StorageFile, permanent: boolean) {
    if (!canUpload) return
    if (permanent) {
      const confirmed = await confirmDialog(
        `Xóa vĩnh viễn "${file.fileName}"?`,
        'Hành động này không thể hoàn tác và sẽ xóa dữ liệu khỏi Cloudflare.',
        'Xóa vĩnh viễn',
      )
      if (!confirmed) return
    }

    try {
      const res = await deleteStorageFile(file.id, permanent)
      if (res.quota) setQuota(res.quota)
      if (permanent) {
        setActiveFiles((prev) => prev.filter((f) => f.id !== file.id))
        setTrashFiles((prev) => prev.filter((f) => f.id !== file.id))
        toast.success(`Đã xóa vĩnh viễn "${file.fileName}"`)
      } else {
        setActiveFiles((prev) => prev.filter((f) => f.id !== file.id))
        setTrashFiles((prev) => [{ ...file, isDeleted: true, deletedAt: Date.now() }, ...prev])
        toast.success(`Đã chuyển "${file.fileName}" vào Thùng rác`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa tệp.')
    }
  }

  async function handleRestoreFile(file: StorageFile) {
    if (!canUpload) return
    try {
      const res = await restoreStorageFile(file.id)
      setTrashFiles((prev) => prev.filter((f) => f.id !== file.id))
      const restored = res.file
        ? { ...res.file, isDeleted: false, deletedAt: null }
        : { ...file, isDeleted: false, deletedAt: null }
      setActiveFiles((prev) => [restored, ...prev])
      toast.success(`Đã khôi phục "${file.fileName}"`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể khôi phục tệp.')
    }
  }

  async function handleBatchAction(
    ids: string[],
    action: BatchStorageAction,
    folderId?: string | null,
  ) {
    if (!canUpload || ids.length === 0) return
    if (action === 'delete') {
      const confirmed = await confirmDialog(
        `Xóa vĩnh viễn ${ids.length} tệp đã chọn?`,
        'Dữ liệu sẽ bị xóa hoàn toàn khỏi Cloudflare và không thể khôi phục.',
        'Xóa vĩnh viễn',
      )
      if (!confirmed) return
    }

    try {
      const res = await batchStorageFiles(ids, action, folderId)
      if (res.quota) setQuota(res.quota)
      invalidateApiCachePrefix('/api/storage')
      const idSet = new Set(ids)
      const now = Date.now()
      if (action === 'move') {
        setActiveFiles((prev) =>
          prev.map((f) => (idSet.has(f.id) ? { ...f, folderId: folderId ?? null, updatedAt: now } : f)),
        )
      } else if (action === 'star' || action === 'unstar') {
        const nextStar = action === 'star'
        setActiveFiles((prev) =>
          prev.map((f) => (idSet.has(f.id) ? { ...f, isStarred: nextStar, updatedAt: now } : f)),
        )
      } else if (action === 'trash') {
        const moved = activeFiles
          .filter((f) => idSet.has(f.id))
          .map((f) => ({ ...f, isDeleted: true, deletedAt: now, updatedAt: now }))
        setActiveFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setTrashFiles((prev) => [...moved, ...prev.filter((f) => !idSet.has(f.id))])
      } else if (action === 'restore') {
        const restored = trashFiles
          .filter((f) => idSet.has(f.id))
          .map((f) => ({ ...f, isDeleted: false, deletedAt: null, updatedAt: now }))
        setTrashFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setActiveFiles((prev) => [...restored, ...prev.filter((f) => !idSet.has(f.id))])
      } else if (action === 'delete') {
        setActiveFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
        setTrashFiles((prev) => prev.filter((f) => !idSet.has(f.id)))
      }
      const labelMap: Record<BatchStorageAction, string> = {
        move: 'di chuyển',
        star: 'gắn sao',
        unstar: 'bỏ sao',
        trash: 'chuyển vào thùng rác',
        restore: 'khôi phục',
        delete: 'xóa vĩnh viễn',
        batch_rename: 'đổi tên',
        set_tags: 'cập nhật nhãn',
        add_tag: 'gắn nhãn',
        remove_tag: 'bỏ nhãn',
      }
      toast.success(`Đã ${labelMap[action]} ${res.affected} tệp.`)
    } catch (err) {
      if (ids.length > 200) {
        invalidateApiCachePrefix('/api/storage')
        void loadStorageData(true)
      }
      toast.error((err as Error).message || 'Thao tác hàng loạt thất bại.')
    }
  }

  async function handleEmptyTrash() {
    if (!canUpload || trashFiles.length === 0) return
    const confirmed = await confirmDialog(
      `Dọn sạch Thùng rác (${trashFiles.length} tệp)?`,
      'Tất cả tệp trong Thùng rác sẽ bị xóa vĩnh viễn khỏi Cloudflare.',
      'Dọn sạch',
    )
    if (!confirmed) return
    try {
      const res = await emptyStorageTrash()
      setTrashFiles([])
      if (res.quota) setQuota(res.quota)
      invalidateApiCachePrefix('/api/storage')
      toast.success(`Đã xóa vĩnh viễn ${res.deletedCount} tệp trong Thùng rác.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể dọn sạch thùng rác.')
    }
  }

  return {
    handleEmptyTrash, handleMoveFiles, handleRequestBatchTag, handleToggleStarFile,
    handleRenameFile, handleTrashOrDeleteFile, handleRestoreFile, handleBatchAction,
    handleUpdateFileTags, handleApplyBatchRename,
  }
}
