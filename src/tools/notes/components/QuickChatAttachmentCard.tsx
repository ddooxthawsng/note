import { useEffect, useState } from 'react'
import {
  Cloud,Download,File as FileIcon,Loader2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  fetchAttachmentBlob,formatChatBytes,isPreviewableAttachment
} from '@/tools/chat/fileTransferService'
import type {
ChatAttachment
} from '@/tools/chat/types'


interface AttachmentCardProps {
  attachment: ChatAttachment
  downloadProgress?: number
  onDownload: (attachment: ChatAttachment) => void
}

export function QuickChatAttachmentCard({
  attachment,
  downloadProgress,
  onDownload,
}: AttachmentCardProps) {
  const isImage = isPreviewableAttachment(attachment) === 'image'
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [thumbLoading, setThumbLoading] = useState(false)

  useEffect(() => {
    if (!isImage) return
    let active = true
    let objectUrl: string | null = null
    setThumbLoading(true)

    void fetchAttachmentBlob(attachment)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setThumbUrl(objectUrl)
      })
      .catch(() => {
        // Fallback to standard file card when preview cannot be fetched
      })
      .finally(() => {
        if (active) setThumbLoading(false)
      })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [attachment, isImage])

  const isCloud = attachment.storageType === 'r2'

  return (
    <div className="rounded-xl border border-line bg-ground p-2">
      {isImage && (thumbUrl || thumbLoading) && (
        <div className="mb-1.5 overflow-hidden rounded-lg border border-line bg-rail">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={attachment.fileName}
              className="max-h-36 w-full object-cover"
            />
          ) : (
            <div className="flex h-20 items-center justify-center text-[11px] text-ink-muted">
              <Loader2 size={14} className="mr-1.5 animate-spin text-accent-text" />
              Đang tải ảnh...
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
            <FileIcon size={14} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-ink">
              {attachment.fileName}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
              <span>{formatChatBytes(attachment.sizeBytes)}</span>
              <span>·</span>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium',
                  isCloud
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
                )}
              >
                <Cloud size={10} />
                <span>
                  {attachment.storageType === 'r2'
                    ? 'Cloudflare R2'
                    : attachment.storageType === 'd1'
                      ? 'Cloudflare D1'
                      : 'Cloudflare'}
                </span>
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={downloadProgress !== undefined}
          onClick={() => onDownload(attachment)}
          title="Tải xuống"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-accent/15 px-2 py-1 text-[11px] font-medium text-accent-text transition hover:bg-accent/25 disabled:opacity-60"
        >
          {downloadProgress !== undefined ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              <span>{downloadProgress}%</span>
            </>
          ) : (
            <>
              <Download size={12} />
              <span>Tải</span>
            </>
          )}
        </button>
      </div>
    </div>
  )
}
