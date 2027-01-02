import { useMemo, useState, type KeyboardEvent } from 'react'
import { ChevronRight, Download, Eye, Folder, FolderOpen, Star } from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import { isPreviewableStorageFile } from '../storageService'
import type { FolderTreeStat } from '../utils/arkeQuery'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import AuthStorageImage from './AuthStorageImage'
import type { StorageFile, StorageFolder } from '../types'

interface DriveColumnsViewProps {
  folders: StorageFolder[]
  files: StorageFile[]
  selectedFolderId: string | null
  folderStats: Map<string, FolderTreeStat>
  failedThumbs: Set<string>
  canUpload: boolean
  onSelectFolder: (folderId: string | null) => void
  onFocusFile: (file: StorageFile) => void
  onQuickLook: (file: StorageFile) => void
  onDownload: (file: StorageFile) => void
  onToggleStar: (file: StorageFile) => void
  onThumbError: (fileId: string) => void
}

export default function DriveColumnsView({
  folders,
  files,
  selectedFolderId,
  folderStats,
  failedThumbs,
  canUpload,
  onSelectFolder,
  onFocusFile,
  onQuickLook,
  onDownload,
  onToggleStar,
  onThumbError,
}: DriveColumnsViewProps) {
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null)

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

  const filesByFolder = useMemo(() => {
    const map = new Map<string | null, StorageFile[]>()
    for (const file of files) {
      if (file.isDeleted) continue
      const key = file.folderId && folderById.has(file.folderId) ? file.folderId : null
      const list = map.get(key) ?? []
      list.push(file)
      map.set(key, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.fileName.localeCompare(b.fileName, 'vi'))
    }
    return map
  }, [files, folderById])

  // Build folder path chain from root -> selectedFolderId
  const pathChain = useMemo(() => {
    const chain: Array<string | null> = []
    const visited = new Set<string>()
    let cursor = selectedFolderId
    const stack: string[] = []
    while (cursor && !visited.has(cursor) && folderById.has(cursor)) {
      visited.add(cursor)
      stack.unshift(cursor)
      cursor = folderById.get(cursor)?.parentId ?? null
    }
    chain.push(null, ...stack)
    return chain
  }, [selectedFolderId, folderById])

  const selectedFile = useMemo(
    () => (selectedFileId ? files.find((f) => f.id === selectedFileId) ?? null : null),
    [files, selectedFileId],
  )

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft' && pathChain.length > 1) {
      e.preventDefault()
      const parentId = pathChain[pathChain.length - 2]
      onSelectFolder(parentId)
      setSelectedFileId(null)
    } else if (e.key === 'ArrowRight') {
      const lastFolderId = pathChain[pathChain.length - 1]
      const kids = childrenByParent.get(lastFolderId) ?? []
      if (kids.length > 0) {
        e.preventDefault()
        onSelectFolder(kids[0].id)
      }
    }
  }

  return (
    <div
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="flex min-h-[380px] max-h-[68vh] overflow-x-auto divide-x divide-line outline-none"
    >
      {pathChain.map((colFolderId, colIdx) => {
        const colFolders = childrenByParent.get(colFolderId) ?? []
        const colFiles = filesByFolder.get(colFolderId) ?? []
        const nextActiveId = pathChain[colIdx + 1] ?? null
        const colLabel =
          colFolderId === null
            ? 'Kho của tôi'
            : folderById.get(colFolderId)?.name ?? 'Thư mục'

        return (
          <div
            key={colFolderId ?? 'root'}
            className="flex w-60 shrink-0 flex-col bg-rail"
          >
            <div className="border-b border-line bg-ground px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              <span className="truncate block">{colLabel}</span>
            </div>
            <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
              {colFolders.length === 0 && colFiles.length === 0 ? (
                <div className="px-2 py-6 text-center text-xs text-ink-muted">
                  Trống
                </div>
              ) : (
                <>
                  {colFolders.map((folder) => {
                    const isActive = nextActiveId === folder.id
                    const st = folderStats.get(folder.id)
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          onSelectFolder(folder.id)
                          setSelectedFileId(null)
                        }}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition',
                          isActive
                            ? 'bg-accent/15 font-semibold text-accent-text'
                            : 'text-ink hover:bg-ground',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {isActive ? (
                            <FolderOpen size={14} className="shrink-0 text-accent-text" />
                          ) : (
                            <Folder size={14} className="shrink-0 text-ink-muted" />
                          )}
                          <span className="truncate">{folder.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-0.5 text-[10px] text-ink-muted">
                          {st ? st.fileCount : 0}
                          <ChevronRight size={12} />
                        </span>
                      </button>
                    )
                  })}

                  {colFiles.map((file) => {
                    const isActive = selectedFileId === file.id
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => {
                          setSelectedFileId(file.id)
                          onFocusFile(file)
                        }}
                        onDoubleClick={() => onQuickLook(file)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition',
                          isActive
                            ? 'bg-accent/15 font-semibold text-accent-text'
                            : 'text-ink-body hover:bg-ground',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {getStorageFileMimeIcon(file, 14)}
                          <span className="truncate">{file.fileName}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-muted">
                          {formatBytes(file.sizeBytes)}
                        </span>
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          </div>
        )
      })}

      {/* Trailing file preview info column */}
      {selectedFile && (
        <div className="flex w-72 shrink-0 flex-col gap-3 bg-ground p-3.5">
          <div className="flex h-36 items-center justify-center overflow-hidden rounded-xl border border-line bg-rail">
            {isPreviewableStorageFile(selectedFile) === 'image' &&
            !failedThumbs.has(selectedFile.id) &&
            selectedFile.fileKey ? (
              <AuthStorageImage
                file={selectedFile}
                alt={selectedFile.fileName}
                onError={() => onThumbError(selectedFile.id)}
                className="h-full w-full object-contain"
                fallback={getStorageFileMimeIcon(selectedFile, 40)}
              />
            ) : (
              getStorageFileMimeIcon(selectedFile, 40)
            )}
          </div>
          <div className="space-y-1">
            <div className="break-words text-sm font-semibold text-ink">
              {selectedFile.fileName}
            </div>
            <div className="font-mono text-[11px] tabular-nums text-ink-muted">
              {formatBytes(selectedFile.sizeBytes)} · {formatDateTime(selectedFile.updatedAt)}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {isPreviewableStorageFile(selectedFile) && (
              <button
                type="button"
                onClick={() => onQuickLook(selectedFile)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink hover:bg-panel"
              >
                <Eye size={13} />
                <span>Xem</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownload(selectedFile)}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent-hover"
            >
              <Download size={13} />
              <span>Tải</span>
            </button>
            {canUpload && (
              <button
                type="button"
                onClick={() => onToggleStar(selectedFile)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-rail px-2.5 text-xs font-medium text-ink hover:bg-panel"
              >
                <Star
                  size={13}
                  className={selectedFile.isStarred ? 'text-status-warn' : ''}
                  fill={selectedFile.isStarred ? 'currentColor' : 'none'}
                />
                <span>{selectedFile.isStarred ? 'Bỏ sao' : 'Sao'}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
