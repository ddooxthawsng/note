/**
 * Pure domain logic for Notes & Folders (zero DOM/Firebase/alias dependencies).
 * Designed as the canonical TS source unit for `rust-anything` parity verification.
 */

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function canEditRole(role: string): boolean {
  return role === 'owner' || role === 'edit'
}

export function canDeleteRole(role: string): boolean {
  return role === 'owner'
}

export function canManageShareRole(role: string): boolean {
  return role === 'owner'
}

function parseJsonArray<T>(raw: string): T[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function parseJsonRecord(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function lookupPermission(perms: Record<string, unknown>, targetEmail: string): 'view' | 'edit' {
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

export function resolveAccessRoleJson(
  ownerId: string,
  sharedWithJson: string,
  sharedPermissionsJson: string,
  userId: string,
  userEmail: string,
): string {
  if (userId && ownerId && userId === ownerId) {
    return 'owner'
  }
  const normalizedUser = normalizeEmail(userEmail)
  if (!normalizedUser) {
    return 'none'
  }
  const sharedWith = parseJsonArray<unknown>(sharedWithJson)
    .filter((item): item is string => typeof item === 'string')
    .map(normalizeEmail)
    .filter(Boolean)

  if (!sharedWith.includes(normalizedUser)) {
    return 'none'
  }
  const perms = parseJsonRecord(sharedPermissionsJson)
  return lookupPermission(perms, normalizedUser)
}

export function normalizeSharePayloadJson(
  sharedWithJson: string,
  sharedPermissionsJson: string,
  ownerEmail: string,
): string {
  const owner = normalizeEmail(ownerEmail)
  const rawList = parseJsonArray<unknown>(sharedWithJson)
  const permsIn = parseJsonRecord(sharedPermissionsJson)

  const seen = new Set<string>()
  const sharedWith: string[] = []
  const sharedPermissions: Record<string, 'view' | 'edit'> = {}

  for (const item of rawList) {
    if (typeof item !== 'string') continue
    const clean = normalizeEmail(item)
    if (!clean || clean === owner || seen.has(clean)) continue
    seen.add(clean)
    sharedWith.push(clean)
    sharedPermissions[clean] = lookupPermission(permsIn, clean)
  }

  return JSON.stringify({ sharedWith, sharedPermissions })
}

export function buildInheritedFolderShareJson(
  folderOwnerEmail: string,
  folderSharedWithJson: string,
  folderSharedPermissionsJson: string,
  creatorEmail: string,
): string {
  const owner = normalizeEmail(folderOwnerEmail)
  const creator = normalizeEmail(creatorEmail)
  const rawList = parseJsonArray<unknown>(folderSharedWithJson)
  const permsIn = parseJsonRecord(folderSharedPermissionsJson)

  const seen = new Set<string>()
  const sharedWith: string[] = []
  const sharedPermissions: Record<string, 'view' | 'edit'> = {}

  const addEntry = (rawEmail: string, forceEdit: boolean) => {
    const clean = normalizeEmail(rawEmail)
    if (!clean || clean === creator || seen.has(clean)) return
    seen.add(clean)
    sharedWith.push(clean)
    sharedPermissions[clean] = forceEdit ? 'edit' : lookupPermission(permsIn, clean)
  }

  if (owner) {
    addEntry(owner, true)
  }
  for (const item of rawList) {
    if (typeof item === 'string') {
      addEntry(item, false)
    }
  }

  return JSON.stringify({ sharedWith, sharedPermissions })
}

export function extractHtmlPreview(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function countWordsPure(html: string): number {
  const text = extractHtmlPreview(html)
  if (!text) return 0
  return text.split(' ').length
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

interface FilterableNote {
  id: string
  title?: string
  content?: string
  tags?: string[]
  isPinned?: boolean
  order?: number | null
  updatedAt?: number | null
  createdAt?: number | null
}

export function filterAndSortNoteIdsJson(
  notesJson: string,
  search: string,
  sortBy: string,
  nowMs: number,
): string {
  const rawNotes = parseJsonArray<FilterableNote>(notesJson)
  const q = search.trim().toLowerCase()

  let filtered = rawNotes.filter((n) => typeof n?.id === 'string')
  if (q) {
    filtered = filtered.filter((n) => {
      const title = typeof n.title === 'string' ? n.title.toLowerCase() : ''
      const content = typeof n.content === 'string' ? n.content.toLowerCase() : ''
      const tags = Array.isArray(n.tags) ? n.tags : []
      return (
        title.includes(q) ||
        content.includes(q) ||
        tags.some((t) => typeof t === 'string' && t.toLowerCase().includes(q))
      )
    })
  }

  const indexed = filtered.map((note, idx) => ({ note, idx }))
  indexed.sort((ea, eb) => {
    const a = ea.note
    const b = eb.note
    const pinDiff = (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0)
    if (pinDiff !== 0) return pinDiff

    let cmp = 0
    if (sortBy === 'title') {
      cmp = compareText(typeof a.title === 'string' ? a.title : '', typeof b.title === 'string' ? b.title : '')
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

  return JSON.stringify(indexed.map((entry) => entry.note.id))
}

interface SortableFolder {
  id: string
  name?: string
  order?: number | null
  createdAt?: number | null
}

export function sortFolderIdsJson(foldersJson: string): string {
  const rawFolders = parseJsonArray<SortableFolder>(foldersJson).filter((f) => typeof f?.id === 'string')
  const indexed = rawFolders.map((folder, idx) => ({ folder, idx }))
  indexed.sort((ea, eb) => {
    const a = ea.folder
    const b = eb.folder
    const ordA = a.order ?? a.createdAt ?? 0
    const ordB = b.order ?? b.createdAt ?? 0
    const diff = ordA - ordB
    if (diff !== 0) return diff
    const nameDiff = compareText(typeof a.name === 'string' ? a.name : '', typeof b.name === 'string' ? b.name : '')
    return nameDiff !== 0 ? nameDiff : ea.idx - eb.idx
  })
  return JSON.stringify(indexed.map((entry) => entry.folder.id))
}

export function computeFolderInsertOrder(
  siblingOrdersJson: string,
  targetIndex: number,
  after: boolean,
  fallbackNow: number,
): number {
  const orders = parseJsonArray<unknown>(siblingOrdersJson).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v),
  )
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
