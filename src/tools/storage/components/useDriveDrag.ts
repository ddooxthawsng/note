import { dragIds, workspaceMoveIds } from '../selectionUtils'
import {
  useRef,
  useState,
  type DragEvent
} from 'react'
import type {
  StorageDriveViewMode,
  StorageFile
} from '../types'

interface Options {
  canUpload: boolean
  activeView: StorageDriveViewMode
  selectedFolderId: string | null
  files: StorageFile[]
  onMoveFiles: (ids: string[], targetFolderId: string | null) => Promise<void>
  onUploadFiles: (files: FileList | File[]) => void
  selectedKeys: Set<string>
  selectedFileIds: string[]
}

export function useDriveDrag({
  canUpload, activeView, selectedFolderId, files, onMoveFiles, onUploadFiles, selectedKeys,
  selectedFileIds,
}: Options) {
  const [draggingExternal, setDraggingExternal] = useState(false)
  const [draggingInternalOverPane, setDraggingInternalOverPane] = useState(false)
  const [dragTargetFolderId, setDragTargetFolderId] = useState<string | null>(null)

  const dragCounterRef = useRef(0)

  function handleWorkspaceDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!canUpload || activeView === 'trash') return
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragCounterRef.current += 1
    setDraggingExternal(true)
  }

  function handleWorkspaceDragOver(e: DragEvent<HTMLDivElement>) {
    if (!canUpload || activeView === 'trash') return
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (!draggingInternalOverPane) setDraggingInternalOverPane(true)
      return
    }
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  function handleWorkspaceDragLeave(e: DragEvent<HTMLDivElement>) {
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDraggingInternalOverPane(false)
      }
      return
    }
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setDraggingExternal(false)
    }
  }

  function handleWorkspaceDrop(e: DragEvent<HTMLDivElement>) {
    dragCounterRef.current = 0
    setDraggingExternal(false)
    setDraggingInternalOverPane(false)
    if (e.dataTransfer.types.includes('application/x-storage-file-ids')) {
      if (!canUpload || activeView === 'trash') return
      const rawIds = e.dataTransfer.getData('application/x-storage-file-ids')
      if (!rawIds) return
      e.preventDefault()
      try {
        const ids = JSON.parse(rawIds) as string[]
        if (Array.isArray(ids) && ids.length > 0) {
          const targetFolder = activeView === 'all' ? selectedFolderId : null
          const needsMove = workspaceMoveIds(ids, files, targetFolder)
          if (needsMove.length > 0) {
            void onMoveFiles(needsMove, targetFolder)
          }
        }
      } catch {
        // Ignore invalid payload
      }
      return
    }
    if (!canUpload || activeView === 'trash') return
    if (e.dataTransfer.files?.length) {
      e.preventDefault()
      onUploadFiles(e.dataTransfer.files)
    }
  }

  function handleFileDragStart(e: DragEvent<HTMLElement>, file: StorageFile) {
    if (!canUpload || activeView === 'trash') return
    const idsToMove = dragIds(file.id, selectedKeys, selectedFileIds)
    e.dataTransfer.setData('application/x-storage-file-ids', JSON.stringify(idsToMove))
    e.dataTransfer.effectAllowed = 'move'
  }

  function handleFolderCardDragOver(e: DragEvent<HTMLElement>, folderId: string) {
    if (!canUpload) return
    if (!e.dataTransfer.types.includes('application/x-storage-file-ids')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDragTargetFolderId(folderId)
  }

  function handleFolderCardDrop(e: DragEvent<HTMLElement>, folderId: string) {
    setDragTargetFolderId(null)
    if (!canUpload) return
    const rawIds = e.dataTransfer.getData('application/x-storage-file-ids')
    if (!rawIds) return
    e.preventDefault()
    e.stopPropagation()
    try {
      const ids = JSON.parse(rawIds) as string[]
      if (Array.isArray(ids) && ids.length > 0) {
        void onMoveFiles(ids, folderId)
      }
    } catch {
      // Ignore invalid payload
    }
  }

  return {
    draggingInternalOverPane, handleWorkspaceDragEnter, handleWorkspaceDragOver,
    handleWorkspaceDragLeave, handleWorkspaceDrop, draggingExternal, dragTargetFolderId,
    handleFolderCardDragOver, setDragTargetFolderId, handleFolderCardDrop,
    handleFileDragStart,
  }
}
