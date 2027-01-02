import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import toast from 'react-hot-toast'
import { ensureSafePdfBlob, ensureSafeRasterImageBlob } from '@/shared/utils/download'
import {
  downloadChatAttachment,
  fetchAttachmentBlob, isPreviewableAttachment,
  routeFileTarget, type StorageQuota
} from './fileTransferService'
import type {
  ChatAttachment, UploadProgressItem
} from './types'

interface Options {
  canUploadFiles: boolean
  quota: StorageQuota | null
}

export function useChatFiles({ canUploadFiles, quota }: Options) {
  const [uploadQueue, setUploadQueue] = useState<UploadProgressItem[]>([])
  const [draggingOver, setDraggingOver] = useState(false)
  const [downloadingIds, setDownloadingIds] = useState<Record<string, number>>({})

  const [previewState, setPreviewState] = useState<{
    attachment: ChatAttachment | null
    url: string | null
    kind: 'image' | 'pdf' | null
  }>({ attachment: null, url: null, kind: null })

  const fileInputRef = useRef<HTMLInputElement>(null)
  const dragDepthRef = useRef(0)

  const stageFiles = useCallback(
    (files: FileList | File[]) => {
      if (!canUploadFiles) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
        return
      }
      const incoming = Array.from(files).filter((f) => f.size > 0)
      if (incoming.length === 0) return

      const items: UploadProgressItem[] = incoming.map((file) => ({
        id: crypto.randomUUID(),
        file,
        target: routeFileTarget(file.size, quota?.backend),
        progress: 0,
        status: 'staged',
      }))
      setUploadQueue((prev) => [...prev, ...items])
    },
    [canUploadFiles, quota?.backend],
  )

  // Global window Ctrl+V paste handler for instant screenshots / files
  useEffect(() => {
    function handleWindowPaste(e: ClipboardEvent) {
      const files = e.clipboardData?.files
      if (!files || files.length === 0) return
      e.preventDefault()
      if (!canUploadFiles) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
        return
      }
      stageFiles(files)
      toast.success(`Đã thêm ${files.length} file từ clipboard`)
    }
    window.addEventListener('paste', handleWindowPaste)
    return () => window.removeEventListener('paste', handleWindowPaste)
  }, [canUploadFiles, stageFiles])

  // Revoke preview object URL on unmount/change
  useEffect(() => {
    const currentUrl = previewState.url
    return () => {
      if (currentUrl) URL.revokeObjectURL(currentUrl)
    }
  }, [previewState.url])

  async function handleDownload(attachment: ChatAttachment) {
    setDownloadingIds((prev) => ({ ...prev, [attachment.id]: 1 }))
    try {
      await downloadChatAttachment(attachment, (pct) => {
        setDownloadingIds((prev) => ({ ...prev, [attachment.id]: pct }))
      })
      toast.success(`Đã tải ${attachment.fileName}`)
    } catch (err) {
      toast.error((err as Error).message || 'Tải file thất bại')
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev }
        delete next[attachment.id]
        return next
      })
    }
  }

  async function handlePreview(attachment: ChatAttachment) {
    const kind = isPreviewableAttachment(attachment)
    if (!kind) return
    setDownloadingIds((prev) => ({ ...prev, [attachment.id]: 1 }))
    try {
      const blob = await fetchAttachmentBlob(attachment, (pct) => {
        setDownloadingIds((prev) => ({ ...prev, [attachment.id]: pct }))
      })
      const safeBlob =
        kind === 'pdf'
          ? await ensureSafePdfBlob(blob)
          : await ensureSafeRasterImageBlob(blob, attachment.mimeType)
      const url = URL.createObjectURL(safeBlob)
      setPreviewState({ attachment, url, kind })
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xem trước file')
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev }
        delete next[attachment.id]
        return next
      })
    }
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    if (!e.dataTransfer.types.includes('Files')) return
    dragDepthRef.current += 1
    setDraggingOver(true)
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDraggingOver(false)
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    dragDepthRef.current = 0
    setDraggingOver(false)
    if (e.dataTransfer.files?.length) {
      if (!canUploadFiles) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
        return
      }
      stageFiles(e.dataTransfer.files)
    }
  }

  return {
    uploadQueue, setUploadQueue, handleDragEnter, handleDragLeave, handleDrop, draggingOver,
    fileInputRef, stageFiles, downloadingIds, handlePreview, handleDownload, previewState,
    setPreviewState,
  }
}
