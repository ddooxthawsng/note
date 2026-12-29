/**
 * Pure TypeScript domain logic for Notes & Folders (zero `@/` alias or WASM
 * dependencies so both Vite bundles and bare `node --test` execute it directly).
 */

import type { AccessRole, SharePermission } from '../types/note.ts'

export interface NormalizedSharePayload {
  sharedWith: string[]
  sharedPermissions: Record<string, SharePermission>
}

export interface FilterableNoteLike {
  id: string
  title?: string
  content?: string
  tags?: string[]
  isPinned?: boolean
  order?: number | null
  updatedAt?: number | null
  createdAt?: number | null
}

export interface SortableFolderLike {
  id: string
  name?: string
  order?: number | null
  createdAt?: number | null
}

export function normalizeEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase()
}

export function canEditRole(role: AccessRole): boolean {
  return role === 'owner' || role === 'edit'
}

export function canDeleteRole(role: AccessRole): boolean {
  return role === 'owner'
}

export function canManageShareRole(role: AccessRole): boolean {
  return role === 'owner'
}

function compareText(a: string, b: string): number {
  const al = a.toLowerCase()
  const bl = b.toLowerCase()
  if (al < bl) return -1
  if (al > bl) return 1
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function lookupPermission(
  perms: Record<string, SharePermission> | undefined,
  targetEmail: string,
): SharePermission {
  if (!perms) return 'view'
  const direct = perms[targetEmail]
  if (direct === 'edit') return 'edit'
  if (direct === 'view') return 'view'
  for (const [k, v] of Object.entries(perms)) {
    if (normalizeEmail(k) === targetEmail) {
      return v === 'edit' ? 'edit' : 'view'
    }
  }
  return 'view'
}

export function resolveAccessRole(
  ownerId: string,
  sharedWith: string[] | undefined,
  sharedPermissions: Record<string, SharePermission> | undefined,
  userId: string | null | undefined,
  userEmail: string | null | undefined,
): AccessRole {
  if (userId && ownerId && userId === ownerId) {
    return 'owner'
  }
  if (!sharedWith || sharedWith.length === 0) {
    return 'none'
  }
  const normalizedUser = normalizeEmail(userEmail)
  if (!normalizedUser) {
    return 'none'
  }

  let matched = false
  for (let i = 0; i < sharedWith.length; i += 1) {
    const entry = sharedWith[i]
    if (typeof entry === 'string' && normalizeEmail(entry) === normalizedUser) {
      matched = true
      break
    }
  }
  if (!matched) {
    return 'none'
  }

  return lookupPermission(sharedPermissions, normalizedUser)
}

export function normalizeSharePayload(
  sharedWithInput: string[],
  sharedPermissionsInput: Record<string, SharePermission> | undefined,
  ownerEmail?: string | null,
): NormalizedSharePayload {
  const owner = normalizeEmail(ownerEmail)
  const seen = new Set<string>()
  const sharedWith: string[] = []
  const sharedPermissions: Record<string, SharePermission> = {}

  for (const item of sharedWithInput) {
    if (typeof item !== 'string') continue
    const clean = normalizeEmail(item)
    if (!clean || clean === owner || seen.has(clean)) continue
    seen.add(clean)
    sharedWith.push(clean)
    sharedPermissions[clean] = lookupPermission(sharedPermissionsInput, clean)
  }

  return { sharedWith, sharedPermissions }
}

export function buildInheritedFolderShare(
  folderOwnerEmail: string | null | undefined,
  folderSharedWith: string[] | undefined,
  folderSharedPermissions: Record<string, SharePermission> | undefined,
  creatorEmail: string | null | undefined,
): NormalizedSharePayload {
  const owner = normalizeEmail(folderOwnerEmail)
  const creator = normalizeEmail(creatorEmail)
  const seen = new Set<string>()
  const sharedWith: string[] = []
  const sharedPermissions: Record<string, SharePermission> = {}

  const addEntry = (rawEmail: string, forceEdit: boolean) => {
    const clean = normalizeEmail(rawEmail)
    if (!clean || clean === creator || seen.has(clean)) return
    seen.add(clean)
    sharedWith.push(clean)
    sharedPermissions[clean] = forceEdit ? 'edit' : lookupPermission(folderSharedPermissions, clean)
  }

  if (owner) {
    addEntry(owner, true)
  }
  for (const item of folderSharedWith ?? []) {
    if (typeof item === 'string') {
      addEntry(item, false)
    }
  }

  return { sharedWith, sharedPermissions }
}

export function extractHtmlPreview(html: string, maxInputChars = 2500): string {
  if (!html) return ''
  let source = html
  if (source.length > maxInputChars) {
    source = source.slice(0, maxInputChars)
    const lastOpen = source.lastIndexOf('<')
    if (lastOpen !== -1 && source.indexOf('>', lastOpen) === -1) {
      source = source.slice(0, lastOpen)
    }
  }
  return source
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

export function countWords(html: string): number {
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim()
  if (!text) return 0
  return text.split(/\s+/).length
}

export function filterAndSortNotes<T extends FilterableNoteLike>(
  notes: T[],
  search: string,
  sortBy: 'updatedAt' | 'createdAt' | 'title' | 'custom',
  nowMs: number = Date.now(),
): T[] {
  if (notes.length === 0) return []

  const q = search.trim().toLowerCase()
  const indexed: Array<{ note: T; idx: number }> = []

  for (let i = 0; i < notes.length; i += 1) {
    const n = notes[i]
    if (typeof n?.id !== 'string') continue
    if (q) {
      let matched = typeof n.title === 'string' && n.title.toLowerCase().includes(q)
      if (!matched && typeof n.content === 'string') {
        matched = n.content.toLowerCase().includes(q)
      }
      if (!matched && Array.isArray(n.tags)) {
        for (let t = 0; t < n.tags.length; t += 1) {
          const tag = n.tags[t]
          if (typeof tag === 'string' && tag.toLowerCase().includes(q)) {
            matched = true
            break
          }
        }
      }
      if (!matched) continue
    }
    indexed.push({ note: n, idx: indexed.length })
  }

  indexed.sort((ea, eb) => {
    const a = ea.note
    const b = eb.note
    const pinDiff = (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0)
    if (pinDiff !== 0) return pinDiff

    let cmp = 0
    if (sortBy === 'title') {
      cmp = compareText(
        typeof a.title === 'string' ? a.title : '',
        typeof b.title === 'string' ? b.title : '',
      )
    } else if (sortBy === 'custom') {
      const valA = a.order ?? a.updatedAt ?? a.createdAt ?? 0
      const valB = b.order ?? b.updatedAt ?? b.createdAt ?? 0
      cmp = valB - valA
    } else if (sortBy === 'createdAt') {
      const valA = a.createdAt ?? nowMs
      const valB = b.createdAt ?? nowMs
      cmp = valB - valA
    } else {
      const valA = a.updatedAt ?? nowMs
      const valB = b.updatedAt ?? nowMs
      cmp = valB - valA
    }
    return cmp !== 0 ? cmp : ea.idx - eb.idx
  })

  return indexed.map((entry) => entry.note)
}

export function sortFoldersList<T extends SortableFolderLike>(folders: T[]): T[] {
  if (folders.length === 0) return []

  const indexed: Array<{ folder: T; idx: number }> = []
  for (let i = 0; i < folders.length; i += 1) {
    const folder = folders[i]
    if (typeof folder?.id !== 'string') continue
    indexed.push({ folder, idx: indexed.length })
  }

  indexed.sort((ea, eb) => {
    const a = ea.folder
    const b = eb.folder
    const ordA = a.order ?? a.createdAt ?? 0
    const ordB = b.order ?? b.createdAt ?? 0
    const diff = ordA - ordB
    if (diff !== 0) return diff
    const nameDiff = compareText(
      typeof a.name === 'string' ? a.name : '',
      typeof b.name === 'string' ? b.name : '',
    )
    return nameDiff !== 0 ? nameDiff : ea.idx - eb.idx
  })

  return indexed.map((entry) => entry.folder)
}

export function computeFolderInsertOrder(
  siblingOrders: number[],
  targetIndex: number,
  after: boolean,
  fallbackNow: number = Date.now(),
): number {
  const orders = siblingOrders.filter((v) => typeof v === 'number' && Number.isFinite(v))
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= orders.length) {
    return fallbackNow
  }
  const insertAt = targetIndex + (after ? 1 : 0)
  const hasPrev = insertAt - 1 >= 0 && insertAt - 1 < orders.length
  const hasNext = insertAt >= 0 && insertAt < orders.length
  if (hasPrev && hasNext) {
    return (orders[insertAt - 1] + orders[insertAt]) / 2
  }
  if (hasPrev) {
    return orders[insertAt - 1] + 1
  }
  if (hasNext) {
    return orders[insertAt] - 1
  }
  return fallbackNow
}
