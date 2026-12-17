import {
  rustBuildInheritedFolderShareJson,
  rustComputeFolderInsertOrder,
  rustNormalizeEmail,
  rustNormalizeSharePayloadJson,
} from '@/shared/wasm/rustCore'
import type { AccessRole, Note, SharePermission } from '@/tools/notes/types/note'
import type { Folder } from '@/tools/notes/types/folder'
import {
  extractHtmlPreviewFast,
  filterAndSortNotesFast,
  resolveAccessRoleFast,
  sortFoldersListFast,
} from '@/tools/notes/utils/noteCoreFast'
import {
  buildInheritedFolderShareJson,
  canDeleteRole as pureCanDeleteRole,
  canEditRole as pureCanEditRole,
  canManageShareRole as pureCanManageShareRole,
  computeFolderInsertOrder as pureComputeFolderInsertOrder,
  normalizeEmail as pureNormalizeEmail,
  normalizeSharePayloadJson,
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
  return resolveAccessRoleFast(ownerId, sharedWith, sharedPermissions, userId, userEmail)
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
  return extractHtmlPreviewFast(html)
}

export function filterAndSortNotes(
  notes: Note[],
  search: string,
  sortBy: 'updatedAt' | 'createdAt' | 'title' | 'custom',
  nowMs: number = Date.now(),
): Note[] {
  return filterAndSortNotesFast(notes, search, sortBy, nowMs)
}

export function sortFoldersList(folders: Folder[]): Folder[] {
  return sortFoldersListFast(folders)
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
