import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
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
  const menuRef = useRef<HTMLDivElement>(null)
  const computePos = (menuHeight = 260) => {
    const rect = anchorEl.getBoundingClientRect()
    const menuWidth = 192
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))
    const spaceBelow = window.innerHeight - rect.bottom - 12
    const spaceAbove = rect.top - 12
    const openUp = spaceBelow < menuHeight && spaceAbove > spaceBelow
    return {
      left,
      openUp,
      top: rect.bottom + 4,
      bottom: window.innerHeight - rect.top + 4,
    }
  }
  const [pos, setPos] = useState(() => computePos())

  useLayoutEffect(() => {
    const measuredH = menuRef.current?.offsetHeight || 260
    setPos(computePos(measuredH))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorEl])

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (menuRef.current?.contains(target) || anchorEl.contains(target)) return
      onClose()
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const handleViewportChange = () => onClose()

    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange, true)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange, true)
    }
  }, [anchorEl, onClose])

  return createPortal(
    <div
      ref={menuRef}
      style={{
        left: pos.left,
        ...(pos.openUp ? { bottom: pos.bottom } : { top: pos.top }),
      }}
      className="fixed z-[80] w-48 max-h-[min(340px,calc(100dvh-24px))] overflow-y-auto rounded-xl border border-hairline bg-canvas p-1 shadow-xl dark:border-gray-700 dark:bg-dark-elevated animate-scale-in"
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
    </div>,
    document.body,
  )
}
