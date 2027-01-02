import { useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { primeNoteAttachmentPreview } from '@/tools/notes/components/Editor/NoteAttachments'
import { updateNote } from '@/tools/notes/services/noteService'
import type { NoteAttachment } from '@/tools/notes/types/note'
import { confirmDialog } from '@/shared/utils/dialog'
import { ApiError, apiRequest, apiUpload } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import type { useNoteDocument } from './useNoteDocument'

interface Options {
  noteId: string
  documentState: ReturnType<typeof useNoteDocument>
}

export function useNoteAttachments({ noteId, documentState }: Options) {
  const {
    user, canEdit, canUploadFiles, attachments, coordinatorRef, mountedRef,
    setAttachments, setNote, syncSavedNote
  } = documentState
  const [attachmentBusy, setAttachmentBusy] = useState(false)
  const [attachmentProgress, setAttachmentProgress] = useState('')
  const attachmentInputRef = useRef<HTMLInputElement>(null)

  async function handleUploadFiles(files: File[]): Promise<NoteAttachment[]> {
    if (!user || attachmentBusy || !canEdit) return []
    if (!canUploadFiles) {
      toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
      return []
    }

    setAttachmentBusy(true)
    let next = [...attachments]
    const uploaded: NoteAttachment[] = []
    try {
      for (let fileIndex = 0; fileIndex < files.length; fileIndex += 1) {
        const file = files[fileIndex]
        const formData = new FormData()
        formData.append('file', file, file.name)
        formData.append('sourceType', 'note')
        formData.append('noteId', noteId)

        const res = await apiUpload<{
          key?: string
          r2Key?: string
          fileName?: string
          mimeType?: string
          sizeBytes?: number
          url?: string
        }>('/api/files/upload', formData, (pct) =>
          setAttachmentProgress(`Uploading ${fileIndex + 1}/${files.length}: ${pct}%`),
        )

        const fileKey = res.key ?? res.r2Key
        if (!fileKey) {
          throw new Error('Upload failed: missing file key.')
        }

        const attachment: NoteAttachment = {
          id: crypto.randomUUID(),
          fileKey,
          fileName: res.fileName || file.name,
          mimeType: res.mimeType || file.type || 'application/octet-stream',
          size: res.sizeBytes ?? file.size,
          url: res.url,
        }
        primeNoteAttachmentPreview(attachment, file)
        uploaded.push(attachment)
        next = [...next, attachment]
        const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
          const res = await updateNote(noteId, { attachments: next })
          return { result: res, updatedAt: res?.updatedAt ?? null }
        })
        if (!mountedRef.current) return uploaded
        setAttachments(next)
        if (saved) {
          setNote(saved)
        } else {
          syncSavedNote({ attachments: next })
        }
        notifyDataChanged('storage')
      }
      toast.success(`${files.length} attachment(s) uploaded to Cloudflare`)
      return uploaded
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
      } else {
        toast.error((error as Error).message)
      }
      return uploaded
    } finally {
      if (mountedRef.current) {
        setAttachmentBusy(false)
        setAttachmentProgress('')
      }
    }
  }

  async function handleDeleteAttachment(attachment: NoteAttachment) {
    if (attachmentBusy || !canEdit) return
    const confirmed = await confirmDialog(
      'Remove attachment',
      'Remove this attachment from the note?',
      'Remove',
    )
    if (!confirmed) return
    setAttachmentBusy(true)
    try {
      const next = attachments.filter((item) => item.id !== attachment.id)
      const saved = await coordinatorRef.current!.runSerializedMutation(async () => {
        const res = await updateNote(noteId, { attachments: next })
        return { result: res, updatedAt: res?.updatedAt ?? null }
      })
      if (!mountedRef.current) return
      setAttachments(next)
      if (saved) {
        setNote(saved)
      } else {
        syncSavedNote({ attachments: next })
      }
      if (attachment.fileKey) {
        await apiRequest(`/api/files/${encodeURIComponent(attachment.fileKey)}`, {
          method: 'DELETE',
        }).catch(() => undefined)
        notifyDataChanged('storage')
      }
      toast.success('Attachment removed')
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      if (mountedRef.current) setAttachmentBusy(false)
    }
  }

  return {
    attachmentBusy, attachmentProgress, attachmentInputRef, handleUploadFiles,
    handleDeleteAttachment,
  }
}
