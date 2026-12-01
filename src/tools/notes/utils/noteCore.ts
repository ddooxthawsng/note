import {
  rustBuildInheritedFolderShareJson,
  rustComputeFolderInsertOrder,
  rustExtractHtmlPreview,
  rustFilterAndSortNoteIdsJson,
  rustNormalizeEmail,
  rustNormalizeSharePayloadJson,
  rustResolveAccessRole,
  rustSortFolderIdsJson,
} from '@/shared/wasm/rustCore'
import type { AccessRole, Note, SharePermission } from '@/tools/notes/types/note'
import type { Folder } from '@/tools/notes/types/folder'
import {
  buildInheritedFolderShareJson,
  canDeleteRole as pureCanDeleteRole,
  canEditRole as pureCanEditRole,
  canManageShareRole as pureCanManageShareRole,
  computeFolderInsertOrder as pureComputeFolderInsertOrder,
  extractHtmlPreview as pureExtractHtmlPreview,
  filterAndSortNoteIdsJson,
  normalizeEmail as pureNormalizeEmail,
  normalizeSharePayloadJson,
  resolveAccessRoleJson,
  sortFolderIdsJson,
} from '@/tools/notes/utils/noteCorePure'

export interface NormalizedSharePayload {
  sharedWith: string[]
  sharedPermissions: Record<string, SharePermission>
}

export function normalizeEmail(email: string | null | undefined): string {
  const input = email ?? ''
  return rustNormalizeEmail(input) ?? pureNormalizeEmail(input)
}

export function resolveAccessRole(
  ownerId: string,
  sharedWith: string[] | undefined,
  sharedPermissions: Record<string, SharePermission> | undefined,
  userId: string | null | undefined,
  userEmail: string | null | undefined,
): AccessRole {
  if (userId && ownerId && userId === ownerId) return 'owner'
  if (!sharedWith || sharedWith.length === 0) return 'none'
  const swJson = JSON.stringify(sharedWith)
  const spJson = JSON.stringify(sharedPermissions ?? {})
  const uid = userId ?? ''
  const email = userEmail ?? ''
  const raw =
    rustResolveAccessRole(ownerId, swJson, spJson, uid, email) ??
    resolveAccessRoleJson(ownerId, swJson, spJson, uid, email)
  if (raw === 'owner' || raw === 'edit' || raw === 'view') return raw
  return 'none'
}

export function canEditRole(role: AccessRole): boolean {
  return pureCanEditRole(role)
}

export function canDeleteRole(role: AccessRole): boolean {
  return pureCanDeleteRole(role)
}

export function canManageShareRole(role: AccessRole): boolean {
  return pureCanManageShareRole(role)
}

export function normalizeSharePayload(
  sharedWith: string[],
  sharedPermissions: Record<string, SharePermission> | undefined,
  ownerEmail?: string | null,
): NormalizedSharePayload {
  const swJson = JSON.stringify(sharedWith)
  const spJson = JSON.stringify(sharedPermissions ?? {})
  const owner = ownerEmail ?? ''
  const raw =
    rustNormalizeSharePayloadJson(swJson, spJson, owner) ??
    normalizeSharePayloadJson(swJson, spJson, owner)
  return JSON.parse(raw) as NormalizedSharePayload
}

export function buildInheritedFolderShare(
  folderOwnerEmail: string | null | undefined,
  folderSharedWith: string[] | undefined,
  folderSharedPermissions: Record<string, SharePermission> | undefined,
  creatorEmail: string | null | undefined,
): NormalizedSharePayload {
  const owner = folderOwnerEmail ?? ''
  const swJson = JSON.stringify(folderSharedWith ?? [])
  const spJson = JSON.stringify(folderSharedPermissions ?? {})
  const creator = creatorEmail ?? ''
  const raw =
    rustBuildInheritedFolderShareJson(owner, swJson, spJson, creator) ??
    buildInheritedFolderShareJson(owner, swJson, spJson, creator)
  return JSON.parse(raw) as NormalizedSharePayload
}

export function extractHtmlPreview(html: string): string {
  return rustExtractHtmlPreview(html) ?? pureExtractHtmlPreview(html)
}

export function filterAndSortNotes(
  notes: Note[],
  search: string,
  sortBy: 'updatedAt' | 'createdAt' | 'title' | 'custom',
  nowMs: number = Date.now(),
): Note[] {
  if (notes.length === 0) return []
  const hasSearch = Boolean(search.trim())
  const payload = JSON.stringify(
    notes.map((n) => ({
      id: n.id,
      title: n.title,
      content: hasSearch ? n.content : '',
      tags: hasSearch ? n.tags : [],
      isPinned: n.isPinned,
      order: n.order ?? null,
      updatedAt: n.updatedAt ?? null,
      createdAt: n.createdAt ?? null,
    })),
  )
  const idsJson =
    rustFilterAndSortNoteIdsJson(payload, search, sortBy, nowMs) ??
    filterAndSortNoteIdsJson(payload, search, sortBy, nowMs)
  const ids = JSON.parse(idsJson) as string[]
  const byId = new Map(notes.map((n) => [n.id, n]))
  return ids.map((id) => byId.get(id)).filter((n): n is Note => Boolean(n))
}

export function sortFoldersList(folders: Folder[]): Folder[] {
  if (folders.length === 0) return []
  const payload = JSON.stringify(
    folders.map((f) => ({
      id: f.id,
      name: f.name,
      order: f.order ?? null,
      createdAt: f.createdAt ?? null,
    })),
  )
  const idsJson = rustSortFolderIdsJson(payload) ?? sortFolderIdsJson(payload)
  const ids = JSON.parse(idsJson) as string[]
  const byId = new Map(folders.map((f) => [f.id, f]))
  return ids.map((id) => byId.get(id)).filter((f): f is Folder => Boolean(f))
}

export function computeFolderInsertOrder(
  siblingOrders: number[],
  targetIndex: number,
  after: boolean,
  fallbackNow: number = Date.now(),
): number {
  const payload = JSON.stringify(siblingOrders)
  return (
    rustComputeFolderInsertOrder(payload, targetIndex, after, fallbackNow) ??
    pureComputeFolderInsertOrder(payload, targetIndex, after, fallbackNow)
  )
}
