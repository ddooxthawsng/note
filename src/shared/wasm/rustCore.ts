import initWasm, {
  build_inherited_folder_share_json,
  compute_folder_insert_order,
  count_words,
  extract_html_preview,
  filter_and_sort_note_ids_json,
  format_bytes,
  infer_mime_type,
  normalize_email,
  normalize_share_payload_json,
  part_count,
  password_strength,
  plan_telegram_parts_json,
  resolve_access_role,
  sha256_hex,
  sort_folder_ids_json,
  validate_manifest_json,
} from '@/shared/wasm/tool_core/tool_core'
import type { TelegramManifest, TelegramPartRange } from '@/tools/telegram/telegramCore'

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
