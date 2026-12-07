import { apiRequest, apiUpload } from '@/shared/lib/apiClient'
import { rustConvertDocumentToMarkdown } from '@/shared/wasm/rustCore'

export const MAX_SERVER_MARKDOWN_BYTES = 10 * 1024 * 1024
export const MAX_LOCAL_MARKDOWN_BYTES = 15 * 1024 * 1024
export const MAX_MARKDOWN_CONCURRENCY = 2

export const SUPPORTED_MARKDOWN_EXTENSIONS = [
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'xls',
  'csv',
  'html',
  'htm',
  'xml',
  'json',
  'txt',
  'md',
  'zip',
  'ods',
  'odt',
] as const

const BLOCKED_EXTENSIONS = new Set([
  'xlsm',
  'docm',
  'pptm',
  'exe',
  'dll',
  'bat',
  'cmd',
  'ps1',
  'sh',
  'msi',
  'vbs',
  'js',
  'scr',
])

const LOCAL_PRIMARY_EXTENSIONS = new Set(['pptx', 'json', 'txt', 'md', 'zip'])
const SERVER_CONVERT_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'xlsx',
  'xls',
  'csv',
  'html',
  'htm',
  'xml',
  'ods',
  'odt',
])
const LOCAL_FALLBACK_EXTENSIONS = new Set(['docx', 'xlsx', 'csv', 'html', 'htm', 'xml'])

export interface MarkdownConversionResult {
  ok: boolean
  fileName: string
  format: string
  engine: 'cloudflare-ai-tomarkdown' | 'wasm-local'
  engineLabel: string
  markdown: string
  charCount: number
  warnings: string[]
  truncated?: boolean
}

export interface MarkdownCapabilities {
  ok: boolean
  maxServerFileBytes: number
  markitdownNotice: string
  engines: Array<{
    id: string
    label: string
    tier: string
    formats: string[]
    isOfficialMarkItDown: boolean
  }>
}

export function getExtension(fileName: string): string {
  return (fileName.split('.').pop() || '').trim().toLowerCase()
}

export function validateMarkdownInputFile(file: File): string | null {
  if (!file || file.size <= 0) {
    return 'Tệp rỗng (0 bytes).'
  }
  const ext = getExtension(file.name)
  if (!ext) {
    return 'Không xác định được phần mở rộng tệp.'
  }
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return `Từ chối tệp có nguy cơ chứa macro hoặc mã thực thi (.${ext}).`
  }
  if (!LOCAL_PRIMARY_EXTENSIONS.has(ext) && !SERVER_CONVERT_EXTENSIONS.has(ext)) {
    return `Định dạng .${ext} chưa được hỗ trợ chuyển đổi sang Markdown.`
  }
  if (LOCAL_PRIMARY_EXTENSIONS.has(ext)) {
    if (file.size > MAX_LOCAL_MARKDOWN_BYTES) {
      return `Tệp vượt quá giới hạn tối đa ${(MAX_LOCAL_MARKDOWN_BYTES / 1024 / 1024).toFixed(0)} MB cho bộ xử lý WASM.`
    }
  } else if (file.size > MAX_SERVER_MARKDOWN_BYTES) {
    return `Tệp vượt quá giới hạn tối đa ${(MAX_SERVER_MARKDOWN_BYTES / 1024 / 1024).toFixed(0)} MB trên Cloudflare Worker.`
  }
  return null
}

export async function getMarkdownCapabilities(): Promise<MarkdownCapabilities> {
  return apiRequest<MarkdownCapabilities>('/api/markdown/capabilities')
}

export async function convertFileToMarkdown(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<MarkdownConversionResult> {
  const validationError = validateMarkdownInputFile(file)
  if (validationError) {
    throw new Error(validationError)
  }

  const ext = getExtension(file.name)
  onProgress?.(10)

  if (LOCAL_PRIMARY_EXTENSIONS.has(ext)) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    onProgress?.(55)
    const res = await rustConvertDocumentToMarkdown(bytes, file.name, file.type || '')
    onProgress?.(100)
    return {
      ok: true,
      fileName: file.name,
      format: res.format,
      engine: 'wasm-local',
      engineLabel: res.engineLabel || 'Rust WASM Local',
      markdown: res.markdown,
      charCount: res.markdown.length,
      warnings: res.warnings || [],
      truncated: res.truncated,
    }
  }

  // Primary: Cloudflare Workers AI toMarkdown
  const formData = new FormData()
  formData.append('file', file)

  try {
    const serverRes = await apiUpload<MarkdownConversionResult>(
      '/api/markdown/convert',
      formData,
      (pct) => {
        onProgress?.(Math.max(15, Math.min(95, pct)))
      },
    )
    onProgress?.(100)
    return serverRes
  } catch (serverErr) {
    if (LOCAL_FALLBACK_EXTENSIONS.has(ext)) {
      onProgress?.(60)
      const bytes = new Uint8Array(await file.arrayBuffer())
      const localRes = await rustConvertDocumentToMarkdown(bytes, file.name, file.type || '')
      onProgress?.(100)
      const msg = (serverErr as Error)?.message || 'Cloudflare Workers AI không phản hồi'
      return {
        ok: true,
        fileName: file.name,
        format: localRes.format,
        engine: 'wasm-local',
        engineLabel: 'Rust WASM Local (Fallback)',
        markdown: localRes.markdown,
        charCount: localRes.markdown.length,
        warnings: [
          `Cloudflare AI toMarkdown gặp lỗi (${msg}); đã chuyển sang bộ xử lý Rust WASM cục bộ.`,
          ...(localRes.warnings || []),
        ],
        truncated: localRes.truncated,
      }
    }
    throw serverErr
  }
}

export async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  const safeLimit = Math.max(1, Math.min(limit, items.length || 1))
  let nextIndex = 0

  async function runWorker() {
    while (nextIndex < items.length) {
      const idx = nextIndex++
      await worker(items[idx], idx)
    }
  }

  await Promise.all(Array.from({ length: safeLimit }, () => runWorker()))
}
