import { getSquooshBadge } from './getSquooshBadge'
import {
  type DragEvent
} from 'react'
import { formatBytes, formatDateTime } from '@/shared/utils/format'
import {
  CheckSquare,
  ChevronDown,
  ChevronRight, Folder, Square
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  isPreviewableStorageFile
} from '../storageService'
import { getStorageFileMimeIcon } from '../utils/fileVisuals'
import type {
  StorageDriveViewMode,
  StorageFile
} from '../types'
import type { useDriveFolders } from './useDriveFolders'

interface Props {
  toggleSelectAll: () => void
  allVisibleSelected: boolean
  expandedListFolderIds: Set<string>
  files: StorageFile[]
  setExpandedListFolderIds: React.Dispatch<React.SetStateAction<Set<string>>>
  onSelectFolder: (folderId: string | null) => void
  onPreviewFile: (file: StorageFile) => void
  visibleFiles: StorageFile[]
  selectedKeys: Set<string>
  downloadingIds: Set<string>
  suppressNextClickRef: React.MutableRefObject<boolean>
  selectByKey: (key: string, e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; }) => void
  canUpload: boolean
  activeView: StorageDriveViewMode
  handleFileDragStart: (e: DragEvent<HTMLElement>, file: StorageFile) => void
  onFocusFile: ((file: StorageFile | null) => void) | undefined
  setDetailsFile: React.Dispatch<React.SetStateAction<StorageFile | null>>
  renderFileActions: (file: StorageFile, previewKind: boolean, isDownloading: boolean, compact: boolean) => React.JSX.Element
  folderList: ReturnType<typeof useDriveFolders>
}

export function DriveTable({
  toggleSelectAll, allVisibleSelected, expandedListFolderIds, files,
  setExpandedListFolderIds, onSelectFolder, onPreviewFile, visibleFiles, selectedKeys,
  downloadingIds, suppressNextClickRef, selectByKey, canUpload, activeView,
  handleFileDragStart, onFocusFile, setDetailsFile, renderFileActions, folderList,
}: Props) {
  const {
    childFoldersHere, folderStats, folderById
  } = folderList

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-line bg-ground text-xs uppercase tracking-wider text-ink-muted">
            <th className="w-10 px-3 py-3">
              <button
                type="button"
                aria-label="Chọn tất cả"
                onClick={toggleSelectAll}
                className="text-ink-muted hover:text-accent-text"
              >
                {allVisibleSelected ? (
                  <CheckSquare size={15} className="text-accent-text" />
                ) : (
                  <Square size={15} />
                )}
              </button>
            </th>
            <th className="px-3 py-3 font-medium">Tên tệp</th>
            <th className="px-3 py-3 font-medium">Kích thước</th>
            <th className="hidden px-3 py-3 font-medium sm:table-cell">Cập nhật</th>
            <th className="px-3 py-3 text-right font-medium">Thao tác</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line ">
          {childFoldersHere.map((folder) => {
            const st = folderStats.get(folder.id)
            const isExpanded = expandedListFolderIds.has(folder.id)
            const allDirectFiles = isExpanded
              ? files.filter((f) => !f.isDeleted && f.folderId === folder.id)
              : []
            const nestedFiles = allDirectFiles.slice(0, 12)
            const remainingDirect = allDirectFiles.length - nestedFiles.length
            return (
              <tr key={`list-folder-${folder.id}`} className="bg-ground/40 hover:bg-ground">
                <td className="px-3 py-2">
                  <button
                    type="button"
                    aria-label={isExpanded ? 'Thu gọn' : 'Mở rộng'}
                    onClick={() =>
                      setExpandedListFolderIds((prev) => {
                        const next = new Set(prev)
                        if (next.has(folder.id)) next.delete(folder.id)
                        else next.add(folder.id)
                        return next
                      })
                    }
                    className="rounded p-0.5 text-ink-muted hover:bg-panel hover:text-ink"
                  >
                    {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>
                </td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onSelectFolder(folder.id)}
                    className="flex items-center gap-2 text-left font-medium text-ink hover:text-accent-text"
                  >
                    <Folder size={15} className="shrink-0 text-accent-text" />
                    <span className="truncate">{folder.name}</span>
                  </button>
                  {isExpanded && nestedFiles.length > 0 && (
                    <div className="mt-1.5 space-y-1 pl-6 text-[11px] text-ink-muted">
                      {nestedFiles.map((nf) => (
                        <button
                          key={nf.id}
                          type="button"
                          onClick={() => onPreviewFile(nf)}
                          className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left hover:bg-panel hover:text-ink"
                        >
                          <span className="truncate">{nf.fileName}</span>
                          <span className="shrink-0 font-mono tabular-nums">
                            {formatBytes(nf.sizeBytes)}
                          </span>
                        </button>
                      ))}
                      {remainingDirect > 0 && (
                        <button
                          type="button"
                          onClick={() => onSelectFolder(folder.id)}
                          className="px-1.5 py-0.5 text-left text-[11px] font-medium text-accent-text hover:underline"
                        >
                          +{remainingDirect} tệp khác — mở thư mục để xem hết
                        </button>
                      )}
                    </div>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 font-mono text-xs tabular-nums text-ink-muted">
                  {st ? `${st.fileCount} tệp · ${formatBytes(st.totalBytes)}` : '—'}
                </td>
                <td className="hidden whitespace-nowrap px-3 py-2 text-xs text-ink-muted sm:table-cell">
                  {formatDateTime(folder.updatedAt)}
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => onSelectFolder(folder.id)}
                    className="rounded-lg px-2 py-1 text-xs text-accent-text hover:bg-accent/10"
                  >
                    Mở
                  </button>
                </td>
              </tr>
            )
          })}
          {visibleFiles.map((file) => {
            const fileKey = `file:${file.id}`
            const isSelected = selectedKeys.has(fileKey)
            const previewKind = isPreviewableStorageFile(file)
            const squoosh = getSquooshBadge(file)
            const isDownloading = downloadingIds.has(file.id)
            const folderName = file.folderId ? folderById.get(file.folderId)?.name : null

            return (
              <tr
                key={file.id}
                data-select-key={fileKey}
                onClick={(e) => {
                  if (suppressNextClickRef.current) return
                  if (e.shiftKey || e.ctrlKey || e.metaKey) {
                    e.preventDefault()
                    selectByKey(fileKey, e)
                  }
                }}
                className={cn(
                  'transition hover:bg-ground',
                  isSelected && 'bg-accent/10',
                )}
              >
                <td className="px-3 py-2.5">
                  <button
                    type="button"
                    aria-label="Chọn tệp"
                    onClick={(e) => {
                      e.stopPropagation()
                      selectByKey(fileKey, e)
                    }}
                    className="text-ink-muted hover:text-accent-text"
                  >
                    {isSelected ? (
                      <CheckSquare size={15} className="text-accent-text" />
                    ) : (
                      <Square size={15} />
                    )}
                  </button>
                </td>
                <td className="max-w-[150px] sm:max-w-xs md:max-w-md px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    {getStorageFileMimeIcon(file)}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          draggable={canUpload && activeView !== 'trash'}
                          onDragStart={(e) => handleFileDragStart(e, file)}
                          onClick={(e) => {
                            if (suppressNextClickRef.current) return
                            if (e.shiftKey || e.ctrlKey || e.metaKey) {
                              e.preventDefault()
                              e.stopPropagation()
                              selectByKey(fileKey, e)
                              return
                            }
                            onFocusFile?.(file)
                            previewKind ? onPreviewFile(file) : setDetailsFile(file)
                          }}
                          className="truncate text-left font-medium text-ink transition hover:text-accent-text"
                        >
                          {file.fileName}
                        </button>
                        {squoosh && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-status-ok/15 px-1.5 py-0.5 text-[10px] font-semibold text-status-ok">
                            -{squoosh.savedPercent}%
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                        <span>{file.mimeType || 'application/octet-stream'}</span>
                        {folderName && activeView !== 'all' && (
                          <span className="inline-flex items-center gap-1 rounded bg-panel px-1.5 py-0.5">
                            <Folder size={10} />
                            {folderName}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-ink-body">
                  {formatBytes(file.sizeBytes)}
                </td>
                <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs text-ink-muted sm:table-cell">
                  {formatDateTime(file.updatedAt)}
                </td>
                <td className="px-3 py-2.5">
                  {renderFileActions(file, !!previewKind, isDownloading, false)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
