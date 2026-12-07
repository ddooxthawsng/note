import initWasm, {
  append_note_history_json,
  build_inherited_folder_share_json,
  build_zip_bytes,
  compress_image_json,
  compute_folder_insert_order,
  convert_document_to_markdown_json,
  count_words,
  extract_html_preview,
  filter_and_sort_note_ids_json,
  format_bytes,
  generate_agent_stack_json,
  infer_mime_type,
  normalize_email,
  normalize_share_payload_json,
  parse_github_skill_url_json,
  part_count,
  password_strength,
  plan_chat_upload_target,
  plan_telegram_parts_json,
  preview_office_json,
  resolve_access_role,
  sanitize_file_name,
  sanitize_relative_path,
  sha256_hex,
  sort_folder_ids_json,
  validate_manifest_json,
} from '@/shared/wasm/tool_core/tool_core'
import type { NoteHistoryEntry } from '@/tools/notes/types/note'

export interface TelegramPart {
  index: number
  fileId: string
  uniqueId?: string
  fileName: string
  size: number
  messageId?: number
  chatId?: string
}

export interface TelegramManifest {
  version: 1
  tool: 'telegram-drive'
  fileName: string
  mimeType: string
  size: number
  partSize: number
  createdAt: string
  parts: TelegramPart[]
}

export interface TelegramPartRange {
  index: number
  start: number
  end: number
}

export interface ParsedGithubSkillUrl {
  owner: string
  repo: string
  branch: string
  subpath: string
  slug: string
  rawSkillMdUrl: string
  repoUrl: string
}

export type ParsedGithubSkillResult = ParsedGithubSkillUrl | { error: string }

export interface GeneratedStackFile {
  path: string
  content: string
}

export interface ChatUploadTargetPlan {
  target: 'r2' | 'telegram'
  sizeBytes: number
  thresholdBytes: number
}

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

export interface RustMarkdownConvertData {
  markdown: string
  format: string
  engine: 'wasm-local'
  engineLabel: string
  warnings: string[]
  truncated: boolean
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

let ready = false
let initPromise: Promise<boolean> | null = null

/** Initialize the Rust/WASM core once on app startup. Never rejects. */
export function initRustCore(): Promise<boolean> {
  if (ready) return Promise.resolve(true)
  if (!initPromise) {
    initPromise = initWasm()
      .then(() => {
        ready = true
        return true
      })
      .catch((err) => {
        console.warn('Rust/WASM core unavailable, using TypeScript fallback:', err)
        return false
      })
  }
  return initPromise
}

export function isRustCoreReady(): boolean {
  return ready
}

export function rustFormatBytes(bytes: number): string | null {
  if (!ready) return null
  return format_bytes(bytes)
}

export function rustPartCount(size: number, partSize?: number): number | null {
  if (!ready) return null
  return part_count(size, partSize ?? null)
}

export function rustPlanTelegramParts(size: number, partSize?: number): TelegramPartRange[] | null {
  if (!ready) return null
  return JSON.parse(plan_telegram_parts_json(size, partSize ?? null)) as TelegramPartRange[]
}

export function rustInferMimeType(fileName: string, provided?: string): string | null {
  if (!ready) return null
  return infer_mime_type(fileName, provided ?? '')
}

export function rustValidateManifest(raw: string): TelegramManifest | null {
  if (!ready) return null
  return JSON.parse(validate_manifest_json(raw)) as TelegramManifest
}

export function rustCountWords(html: string): number | null {
  if (!ready) return null
  return count_words(html)
}

export function rustPasswordStrength(pw: string): number | null {
  if (!ready) return null
  return password_strength(pw)
}

export function rustSha256Hex(input: string): string | null {
  if (!ready) return null
  return sha256_hex(input)
}

export function rustNormalizeEmail(email: string): string | null {
  if (!ready) return null
  return normalize_email(email)
}

export function rustResolveAccessRole(
  ownerId: string,
  sharedWithJson: string,
  sharedPermissionsJson: string,
  userId: string,
  userEmail: string,
): string | null {
  if (!ready) return null
  return resolve_access_role(ownerId, sharedWithJson, sharedPermissionsJson, userId, userEmail)
}

export function rustNormalizeSharePayloadJson(
  sharedWithJson: string,
  sharedPermissionsJson: string,
  ownerEmail: string,
): string | null {
  if (!ready) return null
  return normalize_share_payload_json(sharedWithJson, sharedPermissionsJson, ownerEmail)
}

export function rustBuildInheritedFolderShareJson(
  folderOwnerEmail: string,
  folderSharedWithJson: string,
  folderSharedPermissionsJson: string,
  creatorEmail: string,
): string | null {
  if (!ready) return null
  return build_inherited_folder_share_json(
    folderOwnerEmail,
    folderSharedWithJson,
    folderSharedPermissionsJson,
    creatorEmail,
  )
}

export function rustExtractHtmlPreview(html: string): string | null {
  if (!ready) return null
  return extract_html_preview(html)
}

export function rustFilterAndSortNoteIdsJson(
  notesJson: string,
  search: string,
  sortBy: string,
  nowMs: number,
): string | null {
  if (!ready) return null
  return filter_and_sort_note_ids_json(notesJson, search, sortBy, nowMs)
}

export function rustSortFolderIdsJson(foldersJson: string): string | null {
  if (!ready) return null
  return sort_folder_ids_json(foldersJson)
}

export function rustComputeFolderInsertOrder(
  siblingOrdersJson: string,
  targetIndex: number,
  after: boolean,
  fallbackNow: number,
): number | null {
  if (!ready) return null
  return compute_folder_insert_order(siblingOrdersJson, targetIndex, after, fallbackNow)
}

export function rustParseGithubSkillUrl(url: string): ParsedGithubSkillResult | null {
  if (!ready) return null
  return JSON.parse(parse_github_skill_url_json(url)) as ParsedGithubSkillResult
}

export function rustSanitizeRelativePath(path: string): string | null {
  if (!ready) return null
  return sanitize_relative_path(path)
}

export function rustGenerateAgentStack(optionsJson: string): GeneratedStackFile[] | null {
  if (!ready) return null
  return JSON.parse(generate_agent_stack_json(optionsJson)) as GeneratedStackFile[]
}

export function rustBuildZipBytes(filesJson: string): Uint8Array | null {
  if (!ready) return null
  return build_zip_bytes(filesJson)
}

export function rustPlanChatUploadTarget(
  sizeBytes: number,
  thresholdBytes?: number,
): ChatUploadTargetPlan | null {
  if (!ready) return null
  return JSON.parse(
    plan_chat_upload_target(sizeBytes, thresholdBytes ?? null),
  ) as ChatUploadTargetPlan
}

export function rustSanitizeFileName(name: string): string | null {
  if (!ready) return null
  return sanitize_file_name(name)
}

export function rustAppendNoteHistory(
  currentJson: string,
  patchJson: string,
  maxEntries = 30,
  nowMs = Date.now(),
): NoteHistoryEntry[] | null {
  if (!ready) return null
  return JSON.parse(
    append_note_history_json(currentJson, patchJson, maxEntries, nowMs),
  ) as NoteHistoryEntry[]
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
