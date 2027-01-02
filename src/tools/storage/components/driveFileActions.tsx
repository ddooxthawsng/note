import FileActionDropdown from './FileActionDropdown'
import { Download, Eye, Info, Loader2, MoreVertical, Star } from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type {
  StorageDriveViewMode,
  StorageFile
} from '../types'

interface Options {
  activeView: StorageDriveViewMode
  canUpload: boolean
  onToggleStarFile: (file: StorageFile) => void
  onPreviewFile: (file: StorageFile) => void
  onDownloadFile: (file: StorageFile) => void
  setDetailsFile: React.Dispatch<React.SetStateAction<StorageFile | null>>
  setOpenMenu: React.Dispatch<React.SetStateAction<{ fileId: string; anchorEl: HTMLElement; } | null>>
  openMenu: { fileId: string; anchorEl: HTMLElement; } | null
  setRenameFileModal: React.Dispatch<React.SetStateAction<{ file: StorageFile | null; name: string; submitting: boolean; }>>
  setMoveModal: React.Dispatch<React.SetStateAction<{ ids: string[]; title: string; targetFolderId: string | null; submitting: boolean; }>>
  onAddFilesToShelf: ((fileIds: string[]) => void) | undefined
  onRequestBatchTag: ((fileIds: string[]) => void) | undefined
  onTrashOrDeleteFile: (file: StorageFile, permanent: boolean) => Promise<void>
  onRestoreFile: (file: StorageFile) => Promise<void>
}

export function driveFileActions({
  activeView, canUpload, onToggleStarFile, onPreviewFile, onDownloadFile, setDetailsFile,
  setOpenMenu, openMenu, setRenameFileModal, setMoveModal, onAddFilesToShelf,
  onRequestBatchTag, onTrashOrDeleteFile, onRestoreFile,
}: Options) {
  function renderFileMenu(file: StorageFile, previewKind: boolean) {
    return openMenu?.fileId === file.id && (
      <FileActionDropdown
        file={file}
        anchorEl={openMenu.anchorEl}
        inTrash={activeView === 'trash'}
        canUpload={canUpload}
        previewable={Boolean(previewKind)}
        onClose={() => setOpenMenu(null)}
        onPreview={() => onPreviewFile(file)}
        onDownload={() => onDownloadFile(file)}
        onDetails={() => setDetailsFile(file)}
        onToggleStar={() => onToggleStarFile(file)}
        onRename={() =>
          setRenameFileModal({
            file,
            name: file.fileName,
            submitting: false,
          })
        }
        onMove={() =>
          setMoveModal({
            ids: [file.id],
            title: `Di chuyển "${file.fileName}"`,
            targetFolderId: file.folderId,
            submitting: false,
          })
        }
        onAddToShelf={
          onAddFilesToShelf ? () => onAddFilesToShelf([file.id]) : undefined
        }
        onTag={
          onRequestBatchTag ? () => onRequestBatchTag([file.id]) : undefined
        }
        onTrashOrDelete={(permanent) =>
          void onTrashOrDeleteFile(file, permanent)
        }
        onRestore={() => void onRestoreFile(file)}
      />
    )
  }

  function renderFileActions(file: StorageFile, previewKind: boolean, isDownloading: boolean, compact: boolean) {
    const buttonSize = compact ? 'rounded p-1' : 'rounded-lg p-1.5'
    const iconSize = compact ? 13 : 15
    return (
      <div className={compact ? "flex shrink-0 items-center gap-0.5" : "flex items-center justify-end gap-0.5"}>
        {activeView !== 'trash' && (
          <button
            type="button"
            title={file.isStarred ? 'Bỏ gắn sao' : 'Gắn sao'}
            disabled={!canUpload}
            onClick={() => onToggleStarFile(file)}
            className={cn(
              buttonSize, 'hidden transition sm:inline-flex',
              file.isStarred
                ? 'text-status-warn'
                : compact ? 'text-ink-muted/70 hover:text-status-warn disabled:opacity-40' : 'text-ink-muted hover:text-status-warn disabled:opacity-40',
            )}
          >
            <Star
              size={iconSize}
              fill={file.isStarred ? 'currentColor' : 'none'}
            />
          </button>
        )}
        {previewKind && (
          <button
            type="button"
            title="Xem trước"
            onClick={() => onPreviewFile(file)}
            className={cn(buttonSize, 'hidden text-ink-muted hover:bg-panel hover:text-accent-text sm:inline-flex')}
          >
            <Eye size={iconSize} />
          </button>
        )}
        <button
          type="button"
          title="Tải xuống"
          disabled={isDownloading}
          onClick={() => onDownloadFile(file)}
          className={cn(buttonSize, 'hidden text-ink-muted hover:bg-panel hover:text-status-ok disabled:opacity-50 sm:inline-flex')}
        >
          {isDownloading ? (
            <Loader2 size={iconSize} className="animate-spin" />
          ) : (
            <Download size={iconSize} />
          )}
        </button>
        <button
          type="button"
          title="Chi tiết"
          onClick={() => setDetailsFile(file)}
          className={cn(buttonSize, 'hidden text-ink-muted hover:bg-panel hover:text-ink sm:inline-flex')}
        >
          <Info size={iconSize} />
        </button>
        <div className="relative">
          <button
            type="button"
            aria-label="Thao tác khác"
            onClick={(e) => {
              const anchorEl = e.currentTarget
              setOpenMenu((cur) =>
                cur?.fileId === file.id ? null : { fileId: file.id, anchorEl },
              )
            }}
            className={cn(buttonSize, 'text-ink-muted hover:bg-panel hover:text-ink')}
          >
            <MoreVertical size={iconSize} />
          </button>
          {renderFileMenu(file, Boolean(previewKind))}
        </div>
      </div>
    )
  }

  return { renderFileActions, renderFileMenu }
}
