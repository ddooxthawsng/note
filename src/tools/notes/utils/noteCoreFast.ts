/**
 * Zero-serialization fast paths for hot Notes & Folders operations.
 * Pure TypeScript with zero `@/` alias imports so both browser bundles
 * and bare `node --test` execute it directly.
 */

export type FastSharePermission = 'view' | 'edit'
export type FastAccessRole = 'owner' | 'edit' | 'view' | 'none'
export type FastNoteSortBy = 'updatedAt' | 'createdAt' | 'title' | 'custom'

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

function normalizeEmailFast(email: string): string {
  return email.trim().toLowerCase()
}

function compareTextFast(a: string, b: string): number {
  const al = a.toLowerCase()
  const bl = b.toLowerCase()
  if (al < bl) return -1
  if (al > bl) return 1
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function lookupPermissionFast(
  perms: Record<string, FastSharePermission> | undefined,
  targetEmail: string,
): FastSharePermission {
  if (!perms) return 'view'
  const direct = perms[targetEmail]
  if (direct === 'edit') return 'edit'
  if (direct === 'view') return 'view'
  for (const [k, v] of Object.entries(perms)) {
    if (normalizeEmailFast(k) === targetEmail) {
      return v === 'edit' ? 'edit' : 'view'
    }
  }
  return 'view'
}

export function resolveAccessRoleFast(
  ownerId: string,
  sharedWith: string[] | undefined,
  sharedPermissions: Record<string, FastSharePermission> | undefined,
  userId: string | null | undefined,
  userEmail: string | null | undefined,
): FastAccessRole {
  if (userId && ownerId && userId === ownerId) {
    return 'owner'
  }
  if (!sharedWith || sharedWith.length === 0) {
    return 'none'
  }
  const normalizedUser = userEmail ? normalizeEmailFast(userEmail) : ''
  if (!normalizedUser) {
    return 'none'
  }

  let matched = false
  for (let i = 0; i < sharedWith.length; i += 1) {
    const entry = sharedWith[i]
    if (typeof entry === 'string' && normalizeEmailFast(entry) === normalizedUser) {
      matched = true
      break
    }
  }
  if (!matched) {
    return 'none'
  }

  return lookupPermissionFast(sharedPermissions, normalizedUser)
}

export function filterAndSortNotesFast<T extends FilterableNoteLike>(
  notes: T[],
  search: string,
  sortBy: FastNoteSortBy,
  nowMs: number = Date.now(),
): T[] {
  if (notes.length === 0) return []

  const q = search.trim().toLowerCase()
  const indexed: Array<{ note: T; idx: number }> = []

  for (let i = 0; i < notes.length; i += 1) {
    const n = notes[i]
    if (typeof n?.id !== 'string') continue
    if (q) {
      const titleMatch = typeof n.title === 'string' && n.title.toLowerCase().includes(q)
      let matched = titleMatch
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
      cmp = compareTextFast(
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

export function sortFoldersListFast<T extends SortableFolderLike>(folders: T[]): T[] {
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
    const nameDiff = compareTextFast(
      typeof a.name === 'string' ? a.name : '',
      typeof b.name === 'string' ? b.name : '',
    )
    return nameDiff !== 0 ? nameDiff : ea.idx - eb.idx
  })

  return indexed.map((entry) => entry.folder)
}

export function extractHtmlPreviewFast(html: string, maxInputChars = 2500): string {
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
    .replace(/\s+/g, ' ')
    .trim()
}
