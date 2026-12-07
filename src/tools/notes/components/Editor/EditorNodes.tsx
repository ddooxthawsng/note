import { useEffect, useState } from 'react'
import { Node, mergeAttributes } from '@tiptap/react'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { Check, ClipboardCopy, Download, FileArchive, Image as ImageIcon, Loader2, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { getAuthToken, getFileDownloadUrl } from '@/shared/lib/apiClient'
import { rustFormatBytes } from '@/shared/wasm/rustCore'
import { getAttachmentPreviewUrl } from '@/tools/notes/components/Editor/NoteAttachments'
import type { NoteAttachment } from '@/tools/notes/types/note'

function formatBytes(bytes: number): string {
  const wasm = rustFormatBytes(bytes)
  if (wasm !== null) return wasm
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function resolveNodeFileKey(attachmentId: string, fileKey?: string, manifestJson?: string): string {
  if (fileKey) return fileKey
  if (manifestJson) {
    try {
      const parsed = JSON.parse(manifestJson) as { fileKey?: string; key?: string }
      if (parsed.fileKey) return parsed.fileKey
      if (parsed.key) return parsed.key
    } catch {
      // ignore invalid legacy JSON
    }
  }
  return attachmentId
}

function TelegramMediaView({ node, deleteNode, editor }: NodeViewProps) {
  const { attachmentId, fileName, mimeType, size, manifestJson, fileKey } = node.attrs as {
    attachmentId: string
    fileName: string
    mimeType: string
    size: number
    manifestJson: string
    fileKey?: string
  }

  const isImage = (mimeType || '').startsWith('image/')
  const resolvedKey = resolveNodeFileKey(attachmentId, fileKey, manifestJson)
  const [imageUrl, setImageUrl] = useState('')
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    if (!isImage || !resolvedKey) return
    let active = true
    const attachment: NoteAttachment = {
      id: attachmentId || resolvedKey,
      fileKey: resolvedKey,
      fileName: fileName || 'image',
      mimeType: mimeType || 'image/png',
      size: Number(size) || 0,
    }
    void getAttachmentPreviewUrl(attachment)
      .then((url) => {
        if (active) setImageUrl(url)
      })
      .catch((err: Error) => {
        if (active) setError(err.message)
      })
    return () => {
      active = false
    }
  }, [attachmentId, fileName, isImage, mimeType, resolvedKey, size])

  async function handleDownload() {
    if (!resolvedKey || downloading) return
    setDownloading(true)
    try {
      const token = getAuthToken()
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {}
      const res = await fetch(getFileDownloadUrl(resolvedKey), { headers })
      if (!res.ok) throw new Error(`Không thể tải tệp (${res.status})`)
      const blob = await res.blob()
      saveBlob(blob, fileName || 'attachment')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setDownloading(false)
    }
  }

  return (
    <NodeViewWrapper className="my-3 select-none" contentEditable={false}>
      <div className="group relative overflow-hidden rounded-xl border border-hairline bg-canvas-soft/80 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/80">
        {isImage ? (
          <div className="relative flex min-h-32 items-center justify-center bg-black/5 dark:bg-black/25">
            {imageUrl ? (
              <img src={imageUrl} alt={fileName} className="max-h-[460px] w-auto max-w-full object-contain" />
            ) : error ? (
              <div className="flex flex-col items-center gap-1.5 p-6 text-center text-xs text-ink-muted">
                <ImageIcon size={24} />
                <span>{error}</span>
              </div>
            ) : (
              <div className="flex items-center gap-2 p-6 text-xs text-ink-muted">
                <Loader2 size={18} className="animate-spin text-primary" /> Đang tải ảnh từ Cloudflare...
              </div>
            )}
          </div>
        ) : null}

        <div className="flex items-center gap-3 px-3.5 py-2.5">
          {!isImage && <FileArchive size={18} className="shrink-0 text-primary" />}
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-ink dark:text-gray-100">{fileName}</p>
            <p className="text-[11px] text-ink-muted">{formatBytes(Number(size) || 0)} · Kho lưu trữ Cloudflare</p>
          </div>
          <button
            type="button"
            disabled={!resolvedKey || downloading}
            onClick={() => void handleDownload()}
            title="Download"
            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas hover:text-primary disabled:opacity-40 dark:hover:bg-dark"
          >
            {downloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          </button>
          {editor.isEditable && (
            <button
              type="button"
              onClick={deleteNode}
              title="Remove from note"
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-error/10 hover:text-error"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  )
}

export const TelegramMediaNode = Node.create({
  name: 'telegramMedia',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      attachmentId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-attachment-id') || '',
        renderHTML: (attrs) => ({ 'data-attachment-id': attrs.attachmentId }),
      },
      fileKey: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-file-key') || '',
        renderHTML: (attrs) => ({ 'data-file-key': attrs.fileKey }),
      },
      fileName: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-file-name') || '',
        renderHTML: (attrs) => ({ 'data-file-name': attrs.fileName }),
      },
      mimeType: {
        default: 'application/octet-stream',
        parseHTML: (el) => el.getAttribute('data-mime-type') || 'application/octet-stream',
        renderHTML: (attrs) => ({ 'data-mime-type': attrs.mimeType }),
      },
      size: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-size') || 0),
        renderHTML: (attrs) => ({ 'data-size': String(attrs.size ?? 0) }),
      },
      manifestJson: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-manifest') || '',
        renderHTML: (attrs) => ({ 'data-manifest': attrs.manifestJson }),
      },
    }
  },

  parseHTML() {
    return [{ tag: '[data-type="telegram-media"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'telegram-media', class: 'telegram-media-block' })]
  },

  addNodeView() {
    return ReactNodeViewRenderer(TelegramMediaView)
  },
})

function CopyBlockView({ node }: NodeViewProps) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    const text = node.textContent
    if (!text) {
      toast.error('Khối copy đang trống')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success('Đã copy nhanh!')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  return (
    <NodeViewWrapper className="my-2.5">
      <div className="group relative rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 pr-24 transition hover:border-primary/60 dark:bg-primary/10">
        <button
          type="button"
          contentEditable={false}
          onClick={() => void handleCopy()}
          className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-canvas/90 px-2.5 py-1 text-xs font-semibold text-primary shadow-sm transition hover:bg-primary hover:text-white active:scale-95 dark:bg-dark-elevated/90"
          title="Copy nội dung khối này"
        >
          {copied ? <Check size={13} className="text-success" /> : <ClipboardCopy size={13} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
        <NodeViewContent className="min-h-[1.5rem] whitespace-pre-wrap font-mono text-sm text-ink dark:text-gray-100 outline-none" />
      </div>
    </NodeViewWrapper>
  )
}

export const CopyBlockNode = Node.create({
  name: 'copyBlock',
  group: 'block',
  content: 'inline*',
  defining: true,

  parseHTML() {
    return [{ tag: '[data-type="copy-block"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'copy-block', class: 'copy-block' }),
      ['div', { class: 'copy-block-content' }, 0],
    ]
  },

  addNodeView() {
    return ReactNodeViewRenderer(CopyBlockView)
  },
})
