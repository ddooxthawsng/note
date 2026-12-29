import { useCallback, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { escapeHtml } from '@/shared/utils/format'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCode2,
  FileText,
  Info,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { sanitizeRichHtml } from '@/shared/utils/sanitizeHtml'
import { formatStorageBytes, saveStorageBlob } from '@/tools/storage/storageService'
import {
  MAX_MARKDOWN_CONCURRENCY,
  SUPPORTED_MARKDOWN_EXTENSIONS,
  convertFileToMarkdown,
  getExtension,
  runWithConcurrency,
  validateMarkdownInputFile,
  type MarkdownConversionResult,
} from './markdownService'

type QueueStatus = 'waiting' | 'processing' | 'completed' | 'failed'

interface MarkdownQueueItem {
  id: string
  file: File
  format: string
  status: QueueStatus
  progress: number
  error?: string
  result?: MarkdownConversionResult
}

/** Lightweight safe Markdown-to-HTML preview for UI inspection only. */
function renderSimpleMarkdownPreview(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let inCode = false
  let inList = false

  const closeList = () => {
    if (inList) {
      html.push('</ul>')
      inList = false
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeList()
      if (!inCode) {
        inCode = true
        html.push('<pre class="rounded-xl bg-dark/90 p-3 text-xs text-gray-100 overflow-x-auto my-2"><code>')
      } else {
        inCode = false
        html.push('</code></pre>')
      }
      continue
    }
    if (inCode) {
      html.push(`${escapeHtml(line)}\n`)
      continue
    }

    const trimmed = line.trim()
    if (!trimmed) {
      closeList()
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      closeList()
      const lvl = headingMatch[1].length
      const cls =
        lvl === 1
          ? 'text-xl font-semibold mt-4 mb-2'
          : lvl === 2
            ? 'text-lg font-semibold mt-3 mb-1.5'
            : 'text-base font-semibold mt-2.5 mb-1'
      html.push(`<h${lvl} class="${cls}">${formatInlineMd(headingMatch[2])}</h${lvl}>`)
      continue
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      if (!inList) {
        inList = true
        html.push('<ul class="list-disc pl-5 my-1.5 space-y-1">')
      }
      html.push(`<li>${formatInlineMd(trimmed.slice(2))}</li>`)
      continue
    }

    closeList()
    if (trimmed.startsWith('> ')) {
      html.push(
        `<blockquote class="border-l-2 border-primary/60 pl-3 italic text-ink-muted my-2">${formatInlineMd(trimmed.slice(2))}</blockquote>`,
      )
      continue
    }

    html.push(`<p class="my-1.5 leading-relaxed">${formatInlineMd(trimmed)}</p>`)
  }
  closeList()
  if (inCode) html.push('</code></pre>')
  return html.join('')
}

function formatInlineMd(raw: string): string {
  return escapeHtml(raw)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="text-primary underline">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="rounded bg-canvas-soft px-1 py-0.5 text-xs dark:bg-dark">$1</code>')
}

export default function DocumentToMarkdownPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [queue, setQueue] = useState<MarkdownQueueItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isConverting, setIsConverting] = useState(false)
  const [previewMode, setPreviewMode] = useState<'rendered' | 'raw'>('rendered')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const selectedItem = useMemo(
    () => queue.find((q) => q.id === selectedId) ?? queue[0] ?? null,
    [queue, selectedId],
  )
  const renderedPreviewHtml = useMemo(
    () =>
      selectedItem?.result?.markdown
        ? sanitizeRichHtml(renderSimpleMarkdownPreview(selectedItem.result.markdown))
        : '',
    [selectedItem?.result?.markdown],
  )

  const addFiles = useCallback((files: FileList | File[]) => {
    const incoming = Array.from(files)
    if (incoming.length === 0) return

    const created: MarkdownQueueItem[] = incoming.map((file) => {
      const validationError = validateMarkdownInputFile(file)
      return {
        id: crypto.randomUUID(),
        file,
        format: getExtension(file.name) || '?',
        status: validationError ? 'failed' : 'waiting',
        progress: 0,
        error: validationError || undefined,
      }
    })

    setQueue((prev) => [...prev, ...created])
    setSelectedId((prev) => prev ?? created[0].id)
  }, [])

  const updateItem = useCallback((id: string, patch: Partial<MarkdownQueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }, [])

  const handleConvertAll = useCallback(async () => {
    const pending = queue.filter((q) => q.status === 'waiting')
    if (pending.length === 0) {
      toast('Không có tệp nào ở trạng thái Waiting để chuyển đổi.')
      return
    }
    setIsConverting(true)
    try {
      await runWithConcurrency(pending, MAX_MARKDOWN_CONCURRENCY, async (item) => {
        updateItem(item.id, { status: 'processing', progress: 10, error: undefined })
        try {
          const result = await convertFileToMarkdown(item.file, (pct) => {
            updateItem(item.id, { progress: pct })
          })
          updateItem(item.id, {
            status: 'completed',
            progress: 100,
            result,
            error: undefined,
          })
          setSelectedId((cur) => cur ?? item.id)
        } catch (err) {
          updateItem(item.id, {
            status: 'failed',
            progress: 0,
            error: (err as Error)?.message || 'Chuyển đổi thất bại.',
          })
        }
      })
      toast.success('Đã xử lý xong hàng đợi chuyển đổi.')
    } finally {
      setIsConverting(false)
    }
  }, [queue, updateItem])

  const handleCopyMarkdown = useCallback(async (item: MarkdownQueueItem) => {
    if (!item.result?.markdown) return
    await navigator.clipboard.writeText(item.result.markdown)
    setCopiedId(item.id)
    toast.success('Đã copy nội dung Markdown.')
    setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1800)
  }, [])

  const handleDownloadMarkdown = useCallback((item: MarkdownQueueItem) => {
    if (!item.result?.markdown) return
    const stem = item.file.name.replace(/\.[^.]+$/, '') || 'document'
    const blob = new Blob([item.result.markdown], { type: 'text/markdown;charset=utf-8' })
    saveStorageBlob(blob, `${stem}.md`)
  }, [])

  const handleReset = useCallback(() => {
    if (isConverting) return
    setQueue([])
    setSelectedId(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [isConverting])

  const completedCount = queue.filter((q) => q.status === 'completed').length
  const waitingCount = queue.filter((q) => q.status === 'waiting').length

  return (
    <div className="w-full flex-1 overflow-y-auto px-4 py-5 sm:px-6 animate-fade-in-up">
      <div className="flex w-full flex-col gap-5">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-hairline bg-canvas-card p-5 shadow-sm dark:border-gray-800 dark:bg-dark-elevated">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                <FileCode2 size={12} />
                Cloudflare Free Tier
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                Cloudflare Workers AI toMarkdown + Rust WASM Local
              </span>
            </div>
            <h1 className="mt-2 font-serif text-2xl sm:text-3xl font-normal text-ink dark:text-gray-100">
              Document to Markdown
            </h1>
            <p className="mt-1 text-sm text-ink-muted">
              Chuyển đổi PDF, DOCX, PPTX, XLSX, XLS, CSV, HTML, XML, JSON, TXT, Markdown và ZIP sang Markdown sạch chuẩn Unicode tiếng Việt.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              disabled={isConverting || queue.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-ink-body transition hover:bg-canvas-soft disabled:opacity-40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <RotateCcw size={14} />
              Convert Another File
            </button>
          </div>
        </div>

        {/* Engine Honesty Notice */}
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <Info size={16} className="mt-0.5 shrink-0" />
          <div>
            <strong>Minh bạch Engine xử lý:</strong> Thư viện <code>microsoft/markitdown</code> chính thức yêu cầu <code>magika</code> (<code>onnxruntime</code> C++) nên <strong>không chạy được</strong> trên Cloudflare Python Workers (Pyodide) Free Tier (và Cloudflare Containers yêu cầu gói trả phí $5/tháng). Hệ thống dùng công khai 2 engine 0đ: <strong>Cloudflare Workers AI toMarkdown</strong> (<code>.pdf, .docx, .xlsx, .xls, .csv, .html, .xml, .ods, .odt</code>) và <strong>Rust WASM Local</strong> (<code>.pptx, .json, .txt, .md, .zip</code> + fallback cục bộ).
          </div>
        </div>

        {/* Main Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Upload + Queue */}
          <div className="flex flex-col gap-4 lg:col-span-5">
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setIsDragging(false)
                if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files)
              }}
              className={cn(
                'flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition',
                isDragging
                  ? 'border-primary bg-primary/10'
                  : 'border-hairline bg-canvas-card hover:border-primary/50 dark:border-gray-700 dark:bg-dark-elevated',
              )}
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                <UploadCloud size={24} />
              </div>
              <p className="mt-3 text-sm font-medium text-ink dark:text-gray-100">
                Kéo thả nhiều tài liệu vào đây
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Hỗ trợ: {SUPPORTED_MARKDOWN_EXTENSIONS.map((e) => `.${e}`).join(', ')} (tối đa 10 MB trên Worker / 15 MB WASM)
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={SUPPORTED_MARKDOWN_EXTENSIONS.map((e) => `.${e}`).join(',')}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.length) addFiles(e.target.files)
                  e.target.value = ''
                }}
              />
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-medium text-ink transition hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                >
                  <Plus size={14} />
                  Chọn file từ máy tính
                </button>
                <button
                  type="button"
                  onClick={() => void handleConvertAll()}
                  disabled={isConverting || waitingCount === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
                >
                  {isConverting ? <Loader2 size={14} className="animate-spin" /> : <FileCode2 size={14} />}
                  Convert to Markdown {waitingCount > 0 ? `(${waitingCount})` : ''}
                </button>
              </div>
            </div>

            {/* File Queue */}
            <div className="rounded-2xl border border-hairline bg-canvas-card p-4 dark:border-gray-800 dark:bg-dark-elevated">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink dark:text-gray-100">
                  Danh sách tệp ({queue.length})
                </h2>
                <span className="text-xs text-ink-muted">
                  Hoàn tất {completedCount}/{queue.length}
                </span>
              </div>

              {queue.length === 0 ? (
                <p className="py-8 text-center text-xs text-ink-muted">
                  Chưa có tệp nào trong hàng đợi. Hãy chọn hoặc kéo thả tài liệu vào khung phía trên.
                </p>
              ) : (
                <div className="flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-1">
                  {queue.map((item) => {
                    const isSelected = selectedItem?.id === item.id
                    return (
                      <div
                        key={item.id}
                        onClick={() => setSelectedId(item.id)}
                        className={cn(
                          'cursor-pointer rounded-xl border p-3 transition',
                          isSelected
                            ? 'border-primary bg-primary/5 dark:bg-primary/10'
                            : 'border-hairline bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <FileText size={14} className="shrink-0 text-primary" />
                              <span className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                                {item.file.name}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                              <span>{formatStorageBytes(item.file.size)}</span>
                              <span className="uppercase rounded bg-canvas-soft px-1.5 py-0.5 dark:bg-dark-elevated">
                                .{item.format}
                              </span>
                              {item.result && (
                                <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">
                                  {item.result.engineLabel}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <StatusBadge status={item.status} />
                            <button
                              type="button"
                              aria-label="Xóa tệp khỏi hàng đợi"
                              onClick={(e) => {
                                e.stopPropagation()
                                setQueue((prev) => prev.filter((q) => q.id !== item.id))
                              }}
                              className="rounded p-1 text-ink-muted hover:bg-canvas-soft hover:text-error dark:hover:bg-dark-elevated"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        {(item.status === 'processing' || item.status === 'completed') && (
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-canvas-soft dark:bg-dark-elevated">
                            <div
                              className={cn(
                                'h-full transition-all duration-300',
                                item.status === 'completed' ? 'bg-emerald-500' : 'bg-primary',
                              )}
                              style={{ width: `${item.progress}%` }}
                            />
                          </div>
                        )}

                        {item.error && (
                          <p className="mt-1.5 text-[11px] text-error">{item.error}</p>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right: Markdown Preview */}
          <div className="flex flex-col rounded-2xl border border-hairline bg-canvas-card p-4 dark:border-gray-800 dark:bg-dark-elevated lg:col-span-7 min-h-[520px]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3 dark:border-gray-800">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="truncate text-sm font-semibold text-ink dark:text-gray-100">
                  {selectedItem ? `Xem trước: ${selectedItem.file.name}` : 'Xem trước Markdown'}
                </h2>
                {selectedItem?.result && (
                  <span className="text-[11px] text-ink-muted">
                    {selectedItem.result.charCount.toLocaleString()} ký tự
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 text-xs dark:border-gray-700 dark:bg-dark">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('rendered')}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-medium transition',
                      previewMode === 'rendered' ? 'bg-primary text-white' : 'text-ink-muted',
                    )}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('raw')}
                    className={cn(
                      'rounded-md px-2.5 py-1 font-medium transition',
                      previewMode === 'raw' ? 'bg-primary text-white' : 'text-ink-muted',
                    )}
                  >
                    Raw .md
                  </button>
                </div>

                {selectedItem?.result && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopyMarkdown(selectedItem)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-primary/50 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    >
                      {copiedId === selectedItem.id ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                      Copy Markdown
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadMarkdown(selectedItem)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-primary-hover"
                    >
                      <Download size={13} />
                      Download .md
                    </button>
                  </>
                )}
              </div>
            </div>

            {selectedItem?.result?.warnings && selectedItem.result.warnings.length > 0 && (
              <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                {selectedItem.result.warnings.map((w, idx) => (
                  <div key={idx}>• {w}</div>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-y-auto rounded-xl border border-hairline bg-canvas p-4 text-sm text-ink dark:border-gray-800 dark:bg-dark dark:text-gray-100">
              {!selectedItem ? (
                <div className="flex h-full min-h-[380px] items-center justify-center text-xs text-ink-muted">
                  Chọn hoặc chuyển đổi một tài liệu để xem trước nội dung Markdown tại đây.
                </div>
              ) : selectedItem.status === 'waiting' ? (
                <div className="flex h-full min-h-[380px] items-center justify-center text-xs text-ink-muted">
                  Nhấn <strong>Convert to Markdown</strong> để bắt đầu chuyển đổi tệp này.
                </div>
              ) : selectedItem.status === 'processing' ? (
                <div className="flex h-full min-h-[380px] flex-col items-center justify-center gap-2 text-xs text-ink-muted">
                  <Loader2 size={24} className="animate-spin text-primary" />
                  <span>Đang chuyển đổi tài liệu ({selectedItem.progress}%)...</span>
                </div>
              ) : selectedItem.status === 'failed' ? (
                <div className="flex h-full min-h-[380px] flex-col items-center justify-center gap-2 text-xs text-error">
                  <AlertCircle size={24} />
                  <span>{selectedItem.error || 'Không thể chuyển đổi tệp này.'}</span>
                </div>
              ) : previewMode === 'raw' ? (
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                  {selectedItem.result?.markdown}
                </pre>
              ) : (
                <div
                  className="prose prose-sm max-w-none dark:prose-invert"
                  dangerouslySetInnerHTML={{
                    __html: renderedPreviewHtml,
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: QueueStatus }) {
  switch (status) {
    case 'waiting':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-canvas-soft px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:bg-dark-elevated">
          <Clock size={11} />
          Waiting
        </span>
      )
    case 'processing':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
          <Loader2 size={11} className="animate-spin" />
          Processing
        </span>
      )
    case 'completed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 size={11} />
          Completed
        </span>
      )
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-error/15 px-2 py-0.5 text-[11px] font-medium text-error">
          <AlertCircle size={11} />
          Failed
        </span>
      )
  }
}
