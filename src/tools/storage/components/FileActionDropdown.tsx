import {
  Download,
  Edit3,
  Eye,
  FolderInput,
  Info,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react'
import { FloatingPopover } from '@/shared/ui'
import type { StorageFile } from '../types'

interface FileActionDropdownProps {
  file: StorageFile
  anchorEl: HTMLElement
  inTrash: boolean
  canUpload: boolean
  previewable: boolean
  onClose: () => void
  onPreview: () => void
  onDownload: () => void
  onDetails: () => void
  onToggleStar: () => void
  onRename: () => void
  onMove: () => void
  onTrashOrDelete: (permanent: boolean) => void
  onRestore: () => void
}

export default function FileActionDropdown({
  file,
  anchorEl,
  inTrash,
  canUpload,
  previewable,
  onClose,
  onPreview,
  onDownload,
  onDetails,
  onToggleStar,
  onRename,
  onMove,
  onTrashOrDelete,
  onRestore,
}: FileActionDropdownProps) {
  return (
    <FloatingPopover
      open
      anchorEl={anchorEl}
      side="bottom"
      align="end"
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      className="w-48 max-h-[min(340px,calc(100dvh-24px))] overflow-y-auto p-1"
    >
      {previewable && (
        <button
          type="button"
          onClick={() => {
            onClose()
            onPreview()
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
        >
          <Eye size={14} className="text-primary" />
          <span>Xem trước</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onClose()
          onDownload()
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
      >
        <Download size={14} className="text-accent-teal" />
        <span>Tải xuống</span>
      </button>
      <button
        type="button"
        onClick={() => {
          onClose()
          onDetails()
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
      >
        <Info size={14} />
        <span>Chi tiết tệp</span>
      </button>

      {canUpload && !inTrash && (
        <>
          <button
            type="button"
            onClick={() => {
              onClose()
              onToggleStar()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
          >
            <Star size={14} className="text-warning" />
            <span>{file.isStarred ? 'Bỏ gắn sao' : 'Gắn sao'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose()
              onRename()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
          >
            <Edit3 size={14} />
            <span>Đổi tên</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose()
              onMove()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-canvas-card dark:text-gray-100 dark:hover:bg-dark"
          >
            <FolderInput size={14} />
            <span>Di chuyển</span>
          </button>
          <div className="my-1 border-t border-hairline dark:border-gray-800" />
          <button
            type="button"
            onClick={() => {
              onClose()
              onTrashOrDelete(false)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-error hover:bg-error/10"
          >
            <Trash2 size={14} />
            <span>Chuyển vào thùng rác</span>
          </button>
        </>
      )}

      {canUpload && inTrash && (
        <>
          <div className="my-1 border-t border-hairline dark:border-gray-800" />
          <button
            type="button"
            onClick={() => {
              onClose()
              onRestore()
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-accent-teal hover:bg-accent-teal/10"
          >
            <RotateCcw size={14} />
            <span>Khôi phục</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose()
              onTrashOrDelete(true)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-error hover:bg-error/10"
          >
            <Trash2 size={14} />
            <span>Xóa vĩnh viễn</span>
          </button>
        </>
      )}
    </FloatingPopover>
  )
}
