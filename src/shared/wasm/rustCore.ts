import initWasm, {
  compress_image_json,
  convert_document_to_markdown_json,
  preview_office_json,
} from '@/shared/wasm/tool_core/tool_core'

export interface RustCompressOptions {
  quality?: number
  maxDimension?: number
  format?: 'auto' | 'jpeg' | 'png' | 'webp'
}

export interface RustCompressResult {
  file: File
  originalBytes: number
  compressedBytes: number
  savedPercent: number
  width: number
  height: number
  compressed: boolean
}

export interface OfficeSheetPreview {
  name: string
  rows: string[][]
  totalRows: number
  truncated: boolean
}

export interface OfficePreviewData {
  kind: 'xlsx' | 'docx'
  sheets: OfficeSheetPreview[]
  paragraphs: string[]
  truncated: boolean
}

export interface RustMarkdownConvertData {
  markdown: string
  format: string
  engine: 'wasm-local'
  engineLabel: string
  warnings: string[]
  truncated: boolean
}

let ready = false
let initPromise: Promise<boolean> | null = null

/** Initialize the Rust/WASM binary core on demand. Never rejects. */
export function initRustCore(): Promise<boolean> {
  if (ready) return Promise.resolve(true)
  if (!initPromise) {
    initPromise = initWasm()
      .then(() => {
        ready = true
        return true
      })
      .catch((err) => {
        console.warn('Rust/WASM core unavailable:', err)
        return false
      })
  }
  return initPromise
}

export function isRustCoreReady(): boolean {
  return ready
}

export async function rustPreviewOffice(
  bytes: Uint8Array,
  kind: 'xlsx' | 'docx',
): Promise<OfficePreviewData> {
  if (!ready) {
    const loaded = await initRustCore()
    if (!loaded) {
      throw new Error('Không thể khởi tạo Rust WASM core để xem trước Office.')
    }
  }
  const raw = preview_office_json(bytes, kind)
  return JSON.parse(raw) as OfficePreviewData
}

export async function rustConvertDocumentToMarkdown(
  bytes: Uint8Array,
  fileName: string,
  mimeType = '',
): Promise<RustMarkdownConvertData> {
  if (!ready) {
    const loaded = await initRustCore()
    if (!loaded) {
      throw new Error('Không thể khởi tạo Rust WASM core để chuyển đổi tài liệu.')
    }
  }
  const raw = convert_document_to_markdown_json(bytes, fileName, mimeType)
  return JSON.parse(raw) as RustMarkdownConvertData
}

const MIN_COMPRESS_BYTES = 4096

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

function inferImageMimeFromName(fileName: string): string {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'png':
      return 'image/png'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    case 'svg':
      return 'image/svg+xml'
    case 'bmp':
      return 'image/bmp'
    case 'avif':
      return 'image/avif'
    default:
      return ''
  }
}

function updateImageExtension(fileName: string, prevMime: string, nextMime: string): string {
  if (prevMime === nextMime) return fileName
  const nextExt = MIME_EXTENSION_MAP[nextMime]
  if (!nextExt) return fileName
  const dotIdx = fileName.lastIndexOf('.')
  if (dotIdx > 0) {
    return `${fileName.slice(0, dotIdx)}.${nextExt}`
  }
  return `${fileName}.${nextExt}`
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const buf = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return buf
}

interface WasmCompressResponse {
  mimeType: string
  originalBytes: number
  compressedBytes: number
  width: number
  height: number
  compressed: boolean
  savedPercent: number
  dataBase64: string
}

export async function rustCompressImage(
  file: File,
  opts?: RustCompressOptions,
): Promise<RustCompressResult> {
  const passthrough = (): RustCompressResult => ({
    file,
    originalBytes: file.size,
    compressedBytes: file.size,
    savedPercent: 0,
    width: 0,
    height: 0,
    compressed: false,
  })

  if (file.size <= MIN_COMPRESS_BYTES) {
    return passthrough()
  }

  const rawMime = (file.type || '').split(';')[0].trim().toLowerCase()
  const effectiveMime = rawMime || inferImageMimeFromName(file.name)
  if (
    !effectiveMime.startsWith('image/') ||
    effectiveMime === 'image/svg+xml' ||
    effectiveMime === 'image/gif'
  ) {
    return passthrough()
  }

  try {
    if (!ready) {
      const loaded = await initRustCore()
      if (!loaded) return passthrough()
    }

    const inputBytes = new Uint8Array(await file.arrayBuffer())
    const qualityRaw = opts?.quality ?? 82
    const quality = Number.isFinite(qualityRaw)
      ? Math.min(100, Math.max(1, Math.round(qualityRaw)))
      : 82
    const maxDimRaw = opts?.maxDimension ?? 0
    const maxDimension = Number.isFinite(maxDimRaw)
      ? Math.max(0, Math.round(maxDimRaw))
      : 0
    const format = opts?.format ?? 'auto'

    const parsed = JSON.parse(
      compress_image_json(inputBytes, effectiveMime, quality, maxDimension, format),
    ) as WasmCompressResponse

    if (!parsed.compressed) {
      return {
        file,
        originalBytes: parsed.originalBytes,
        compressedBytes: parsed.compressedBytes,
        savedPercent: 0,
        width: parsed.width,
        height: parsed.height,
        compressed: false,
      }
    }

    const outBuffer = decodeBase64ToArrayBuffer(parsed.dataBase64)
    const nextName = updateImageExtension(file.name, effectiveMime, parsed.mimeType)
    const compressedFile = new File([outBuffer], nextName, {
      type: parsed.mimeType,
      lastModified: file.lastModified,
    })

    return {
      file: compressedFile,
      originalBytes: parsed.originalBytes,
      compressedBytes: parsed.compressedBytes,
      savedPercent: parsed.savedPercent,
      width: parsed.width,
      height: parsed.height,
      compressed: true,
    }
  } catch {
    return passthrough()
  }
}
