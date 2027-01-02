import { useState } from 'react'
import toast from 'react-hot-toast'
import {
  downloadStorageFile,
  downloadStorageFilesAsZip, type BatchZipProgress
} from './storageService'
import type {
  StorageFile,
  StorageFolder
} from './types'

interface Options {
  folders: StorageFolder[]
  scopedFolders: StorageFolder[]
  scopedActiveFiles: StorageFile[]
}

export function useStorageDownloads({ folders, scopedFolders, scopedActiveFiles }: Options) {
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set())
  const [zipProgress, setZipProgress] = useState<BatchZipProgress | null>(null)

  async function handleDownloadFile(file: StorageFile) {
    setDownloadingIds((prev) => new Set(prev).add(file.id))
    try {
      await downloadStorageFile(file)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải xuống tệp.')
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev)
        next.delete(file.id)
        return next
      })
    }
  }

  function buildFolderPathSegments(folderId: string | null, stopAtId: string | null = null): string[] {
    if (!folderId || folderId === stopAtId) return []
    const byId = new Map<string, StorageFolder>()
    for (const f of folders) byId.set(f.id, f)
    const parts: string[] = []
    const visited = new Set<string>()
    let cur: string | null = folderId
    while (cur && cur !== stopAtId && !visited.has(cur)) {
      visited.add(cur)
      const folder = byId.get(cur)
      if (!folder) break
      parts.unshift(folder.name)
      cur = folder.parentId
    }
    return parts
  }

  async function handleDownloadFilesZip(picked: StorageFile[], zipName?: string) {
    if (picked.length === 0) return
    if (picked.length === 1) {
      await handleDownloadFile(picked[0])
      return
    }
    if (zipProgress) {
      toast('Đang đóng gói ZIP, vui lòng đợi hoàn tất...')
      return
    }

    const folderIds = new Set(picked.map((f) => f.folderId ?? ''))
    const includeFolderPrefix = folderIds.size > 1
    setZipProgress({ completed: 0, total: picked.length, currentFileName: picked[0].fileName })
    try {
      const result = await downloadStorageFilesAsZip(picked, {
        zipFileName: zipName,
        relativePathForFile: (file) => {
          if (!includeFolderPrefix || !file.folderId) return file.fileName
          const segs = buildFolderPathSegments(file.folderId)
          return segs.length > 0 ? `${segs.join('/')}/${file.fileName}` : file.fileName
        },
        onProgress: (p) => setZipProgress(p),
      })
      if (result.failed.length > 0) {
        toast.error(
          `Đã tải ${result.zipFileName} (${result.downloaded} tệp), lỗi ${result.failed.length} tệp.`,
        )
      } else {
        toast.success(`Đã đóng gói và tải xuống ${result.zipFileName} (${result.downloaded} tệp).`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đóng gói tệp ZIP.')
    } finally {
      setZipProgress(null)
    }
  }

  async function handleDownloadFolderZip(folder: StorageFolder) {
    if (zipProgress) {
      toast('Đang đóng gói ZIP, vui lòng đợi hoàn tất...')
      return
    }
    const childrenMap = new Map<string, string[]>()
    for (const f of scopedFolders) {
      if (f.parentId) {
        const list = childrenMap.get(f.parentId) ?? []
        list.push(f.id)
        childrenMap.set(f.parentId, list)
      }
    }
    const subtreeIds = new Set<string>([folder.id])
    const queue = [folder.id]
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const childId of childrenMap.get(cur) ?? []) {
        if (!subtreeIds.has(childId)) {
          subtreeIds.add(childId)
          queue.push(childId)
        }
      }
    }

    const folderFiles = scopedActiveFiles.filter(
      (f) => f.folderId !== null && subtreeIds.has(f.folderId),
    )
    if (folderFiles.length === 0) {
      toast.error(`Thư mục "${folder.name}" hiện không có tệp nào.`)
      return
    }

    setZipProgress({
      completed: 0,
      total: folderFiles.length,
      currentFileName: folderFiles[0].fileName,
    })
    try {
      const result = await downloadStorageFilesAsZip(folderFiles, {
        zipFileName: `${folder.name}.zip`,
        relativePathForFile: (file) => {
          const segs = buildFolderPathSegments(file.folderId, folder.id)
          return segs.length > 0 ? `${segs.join('/')}/${file.fileName}` : file.fileName
        },
        onProgress: (p) => setZipProgress(p),
      })
      if (result.failed.length > 0) {
        toast.error(
          `Đã tải ${result.zipFileName} (${result.downloaded} tệp), lỗi ${result.failed.length} tệp.`,
        )
      } else {
        toast.success(`Đã tải thư mục "${folder.name}" (${result.downloaded} tệp).`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đóng gói thư mục ZIP.')
    } finally {
      setZipProgress(null)
    }
  }

  return {
    handleDownloadFilesZip, downloadingIds, zipProgress, handleDownloadFolderZip,
    handleDownloadFile,
  }
}
