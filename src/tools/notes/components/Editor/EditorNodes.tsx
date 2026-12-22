import { useEffect, useState } from 'react'
import { Mark, Node, mergeAttributes } from '@tiptap/react'
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Check, ClipboardCopy, CopyPlus, Download, FileArchive, Hash, Image as ImageIcon, Loader2, Plus, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { getAuthToken, getFileDownloadUrl } from '@/shared/lib/apiClient'
import { rustFormatBytes } from '@/shared/wasm/rustCore'
import { getAttachmentPreviewUrl } from '@/tools/notes/components/Editor/NoteAttachments'
import {
  COPY_NUMBER_MANUAL_TOGGLE_META,
  createCopyNumberAutoMarkPlugin,
} from '@/tools/notes/utils/copyNumberAutoMark'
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

export function incrementNumberText(text: string): string | null {
  const match = text.trim().match(/^(-?)(\d+)$/)
  if (!match) return null
  const [, sign, digits] = match
  const next = BigInt(`${sign}${digits}`) + 1n
  const result = String(next)
  if (!sign && digits.startsWith('0')) {
    return result.padStart(digits.length, '0')
  }
  return result
}

function getCopyText(node: ProseMirrorNode): string {
  let out = ''
  node.content.forEach((child) => {
    if (child.isText) {
      out += child.text ?? ''
    } else if (child.type.name === 'hardBreak') {
      out += '\n'
    } else {
      out += child.textContent
    }
  })
  return out
}

export const CopyNumberMark = Mark.create({
  name: 'copyNumber',
  inclusive: false,
  excludes: '_',

  addAttributes() {
    return {
      envKey: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-env-key') || null,
        renderHTML: (attrs) => (attrs.envKey ? { 'data-env-key': attrs.envKey } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-copy-number]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-copy-number': 'true', class: 'copy-number' }), 0]
  },

  addProseMirrorPlugins() {
    return [createCopyNumberAutoMarkPlugin(this.name, 'copyBlock')]
  },
})

function CopyBlockView({ node, editor, getPos, extension }: NodeViewProps) {
  const [copied, setCopied] = useState(false)
  const enableEnvTools = Boolean((extension.options as { enableEnvTools?: boolean } | undefined)?.enableEnvTools)

  function incrementNumbers() {
    if (!editor.isEditable || typeof getPos !== 'function') return
    const pos = getPos()
    if (typeof pos !== 'number') return
    const currentNode = editor.state.doc.nodeAt(pos) ?? node
    const start = pos + 1
    const targets: Array<{ from: number; to: number; text: string; marks: typeof currentNode.marks }> = []
    currentNode.forEach((child, offset) => {
      if (child.isText && child.marks.some((mark) => mark.type.name === 'copyNumber')) {
        const from = start + offset
        targets.push({ from, to: from + child.nodeSize, text: child.text ?? '', marks: child.marks })
      }
    })
    if (targets.length === 0) {
      toast.error('Chưa đánh dấu ô số nào (bôi đen số rồi bấm #)')
      return
    }
    const tr = editor.state.tr
    for (let i = targets.length - 1; i >= 0; i--) {
      const target = targets[i]
      const next = incrementNumberText(target.text)
      if (next === null) continue
      tr.replaceWith(target.from, target.to, editor.schema.text(next, target.marks))
    }
    if (tr.docChanged) {
      editor.view.dispatch(tr)
    }
  }

  function toggleNumberMark() {
    if (!editor.isEditable || typeof getPos !== 'function') return
    const { from, to, empty } = editor.state.selection
    if (empty) {
      toast.error('Bôi đen số cần đánh dấu')
      return
    }
    const pos = getPos()
    if (typeof pos !== 'number' || from <= pos || to >= pos + node.nodeSize) {
      toast.error('Bôi đen số bên trong khối copy này')
      return
    }
    if (editor.isActive('copyNumber')) {
      editor.chain().focus().setMeta(COPY_NUMBER_MANUAL_TOGGLE_META, true).unsetMark('copyNumber').run()
      return
    }
    const selectedText = editor.state.doc.textBetween(from, to)
    const trimmed = selectedText.trim()
    if (!trimmed || /[\r\n]/.test(selectedText) || trimmed.length > 64) {
      toast.error('Chọn số hoặc giá trị ngắn 1 dòng (≤ 64 ký tự)')
      return
    }
    editor.chain().focus().setMeta(COPY_NUMBER_MANUAL_TOGGLE_META, true).setMark('copyNumber').run()
  }

  async function handleCopy(andIncrement = false) {
    const text = getCopyText(node)
    if (!text.trim()) {
      toast.error('Khối copy đang trống')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast.success(andIncrement ? 'Đã copy & tăng số!' : 'Đã copy nhanh!')
      window.setTimeout(() => setCopied(false), 1800)
      if (andIncrement) {
        incrementNumbers()
      }
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  const btnClass =
    'inline-flex items-center justify-center gap-1 rounded-md border border-primary/30 bg-canvas/90 px-2 py-1 text-[11px] font-semibold leading-none text-primary shadow-sm transition hover:bg-primary hover:text-white active:scale-95 dark:bg-dark-elevated/90'

  return (
    <NodeViewWrapper className="my-2.5">
      <div className="group relative flex items-start gap-2.5 rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5 transition hover:border-primary/60 dark:bg-primary/10">
        <NodeViewContent className="copy-block-content min-h-[1.5rem] min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-sm text-ink dark:text-gray-100 outline-none" />
        <div contentEditable={false} className="flex shrink-0 flex-col gap-1 border-l border-primary/15 pl-2">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleCopy(false)}
            className={`${btnClass} w-full`}
            title="Copy nội dung khối này"
          >
            {copied ? <Check size={12} className="text-success" /> : <ClipboardCopy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {editor.isEditable && enableEnvTools && (
            <>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleCopy(true)}
                className={`${btnClass} w-full`}
                title="Copy nội dung rồi tăng tất cả ô số +1"
              >
                {copied ? <Check size={12} className="text-success" /> : <CopyPlus size={12} />}
                <span>Copy +1</span>
              </button>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={toggleNumberMark}
                  className={btnClass}
                  title="Đánh dấu/bỏ đánh dấu biến Env / ô số (bôi đen trước)"
                >
                  <Hash size={12} />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={incrementNumbers}
                  className={btnClass}
                  title="Tăng tất cả ô số +1"
                >
                  <Plus size={12} />
                  <span>1</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  )
}

export const CopyBlockNode = Node.create<{ enableEnvTools: boolean }>({
  name: 'copyBlock',
  group: 'block',
  content: 'inline*',
  marks: 'copyNumber',
  code: true,
  defining: true,
  whitespace: 'pre',

  addOptions() {
    return {
      enableEnvTools: false,
    }
  },

  parseHTML() {
    return [{ tag: '[data-type="copy-block"]', preserveWhitespace: 'full' }]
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
