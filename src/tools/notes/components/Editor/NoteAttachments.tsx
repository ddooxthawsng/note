import { useEffect, useRef, useState } from 'react'
import { Download, FileArchive, Image as ImageIcon, Loader2, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { getAuthToken, getFileDownloadUrl } from '@/shared/lib/apiClient'
import type { NoteAttachment } from '@/tools/notes/types/note'

const previewCache = new Map<string, Promise<string>>()

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function saveBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

function getAttachmentName(attachment: NoteAttachment): string {
  return attachment.fileName || attachment.manifest?.fileName || 'attachment'
}

function getAttachmentMime(attachment: NoteAttachment): string {
  return attachment.mimeType || attachment.manifest?.mimeType || 'application/octet-stream'
}

function getAttachmentSize(attachment: NoteAttachment): number {
  return attachment.size ?? attachment.manifest?.size ?? 0
}

function getAttachmentDownloadTarget(attachment: NoteAttachment): string | null {
  if (attachment.fileKey) return getFileDownloadUrl(attachment.fileKey)
  if (attachment.url) return attachment.url
  return null
}

function previewKey(attachment: NoteAttachment): string {
  return attachment.fileKey || attachment.url || attachment.id
}

async function fetchAttachmentBlob(attachment: NoteAttachment): Promise<Blob> {
  const targetUrl = getAttachmentDownloadTarget(attachment)
  if (!targetUrl) {
    throw new Error('Tệp đính kèm cũ không còn khả dụng.')
  }
  const token = getAuthToken()
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {}
  const response = await fetch(targetUrl, { headers })
  if (!response.ok) {
    throw new Error(`Không thể tải tệp (${response.status})`)
  }
  return await response.blob()
}

export function primeNoteAttachmentPreview(attachment: NoteAttachment, file: File): void {
  if (file.type.startsWith('image/')) {
    previewCache.set(previewKey(attachment), Promise.resolve(URL.createObjectURL(file)))
  }
}

export function getAttachmentPreviewUrl(attachment: NoteAttachment): Promise<string>
export function getAttachmentPreviewUrl(
  botTokenOrAttachment: string | NoteAttachment,
  maybeAttachment?: NoteAttachment,
): Promise<string>
export function getAttachmentPreviewUrl(
  botTokenOrAttachment: string | NoteAttachment,
  maybeAttachment?: NoteAttachment,
): Promise<string> {
  const attachment = typeof botTokenOrAttachment === 'string' ? maybeAttachment : botTokenOrAttachment
  if (!attachment) {
    return Promise.reject(new Error('Missing attachment'))
  }
  return previewUrl(attachment)
}

function previewUrl(attachment: NoteAttachment): Promise<string> {
  const key = previewKey(attachment)
  const cached = previewCache.get(key)
  if (cached) return cached

  const request = fetchAttachmentBlob(attachment)
    .then((blob) => URL.createObjectURL(blob))
    .catch((error) => {
      previewCache.delete(key)
      throw error
    })
  previewCache.set(key, request)
  return request
}

export default function NoteAttachments({
  attachments,
  busy,
  canDelete = true,
  onDelete,
}: {
  attachments: NoteAttachment[]
  busy: boolean
  canDelete?: boolean
  onDelete: (attachment: NoteAttachment) => void
}) {
  if (!attachments.length) return null
  const images = attachments.filter((item) => getAttachmentMime(item).startsWith('image/'))
  const files = attachments.filter((item) => !getAttachmentMime(item).startsWith('image/'))

  async function download(attachment: NoteAttachment) {
    try {
      const blob = await fetchAttachmentBlob(attachment)
      saveBlob(blob, getAttachmentName(attachment))
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  return (
    <section className="mb-4 space-y-4 rounded-md border border-hairline bg-canvas-soft p-3 dark:border-gray-800 dark:bg-dark">
      {images.length > 0 && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
              <ImageIcon size={16} className="text-primary" /> Images ({images.length})
            </h3>
            <span className="text-xs text-ink-muted">
              {formatBytes(images.reduce((sum, item) => sum + getAttachmentSize(item), 0))}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {images.map((attachment) => (
              <AttachmentCard
                key={attachment.id}
                attachment={attachment}
                busy={busy}
                canDelete={canDelete}
                onDelete={() => onDelete(attachment)}
                onDownload={() => void download(attachment)}
              />
            ))}
          </div>
        </div>
      )}
      {files.length > 0 && (
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
              <FileArchive size={16} className="text-primary" /> Attachments ({files.length})
            </h3>
            <span className="text-xs text-ink-muted">
              {formatBytes(files.reduce((sum, item) => sum + getAttachmentSize(item), 0))}
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {files.map((attachment) => (
              <AttachmentCard
                key={attachment.id}
                attachment={attachment}
                busy={busy}
                canDelete={canDelete}
                onDelete={() => onDelete(attachment)}
                onDownload={() => void download(attachment)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}

function AttachmentCard({
  attachment,
  busy,
  canDelete,
  onDelete,
  onDownload,
}: {
  attachment: NoteAttachment
  busy: boolean
  canDelete: boolean
  onDelete: () => void
  onDownload: () => void
}) {
  const fileName = getAttachmentName(attachment)
  const mimeType = getAttachmentMime(attachment)
  const size = getAttachmentSize(attachment)
  const hasRemoteTarget = Boolean(attachment.fileKey || attachment.url)
  const isImage = mimeType.startsWith('image/')
  const cardRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [imageUrl, setImageUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!isImage || !cardRef.current) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '160px' },
    )
    observer.observe(cardRef.current)
    return () => observer.disconnect()
  }, [isImage])

  useEffect(() => {
    if (!isImage || !hasRemoteTarget || !visible) return
    let active = true
    void previewUrl(attachment)
      .then((url) => {
        if (active) setImageUrl(url)
      })
      .catch((reason: Error) => {
        if (active) setError(reason.message)
      })
    return () => {
      active = false
    }
  }, [attachment, hasRemoteTarget, isImage, visible])

  return (
    <div
      ref={cardRef}
      className="overflow-hidden rounded-md border border-hairline bg-canvas-card dark:border-gray-800 dark:bg-dark-elevated"
    >
      {isImage && (
        <div className="flex min-h-36 items-center justify-center bg-black/5 dark:bg-black/20">
          {imageUrl ? (
            <img src={imageUrl} alt={fileName} className="max-h-72 w-full object-contain" />
          ) : error || !hasRemoteTarget ? (
            <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-ink-muted">
              <ImageIcon size={28} />
              {error || 'Tệp đính kèm cũ không còn khả dụng.'}
            </div>
          ) : (
            <Loader2 size={22} className="animate-spin text-primary" />
          )}
        </div>
      )}
      <div className="flex items-center gap-3 p-3">
        {!isImage && <FileArchive size={20} className="shrink-0 text-primary" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink dark:text-gray-100">{fileName}</p>
          <p className="text-xs text-ink-muted">
            {formatBytes(size)} · {hasRemoteTarget ? 'Cloudflare' : 'Legacy'}
          </p>
        </div>
        <button
          type="button"
          disabled={!hasRemoteTarget || busy}
          onClick={onDownload}
          title="Download"
          className="rounded-md p-2 text-ink-muted hover:bg-canvas hover:text-primary disabled:opacity-40 dark:hover:bg-dark"
        >
          <Download size={16} />
        </button>
        {canDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={onDelete}
            title="Remove attachment"
            className="rounded-md p-2 text-ink-muted hover:bg-canvas hover:text-error disabled:opacity-40 dark:hover:bg-dark"
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
    </div>
  )
}
