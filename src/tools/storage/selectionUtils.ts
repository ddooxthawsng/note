export function dragIds(id: string, keys: ReadonlySet<string>, selected: string[]) {
  return keys.has(`file:${id}`) ? selected : [id]
}

export function workspaceMoveIds(
  ids: string[],
  files: readonly { id: string; folderId?: string | null }[],
  destination: string | null,
) {
  const folders = new Map(files.map(file => [file.id, file.folderId ?? null]))
  return ids.filter(id => folders.has(id) && folders.get(id) !== (destination ?? null))
}

export interface RectBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface NormalizedRect extends RectBox {
  width: number
  height: number
}

/** Collect `rootIds` and all descendant folder IDs via cycle-safe BFS. */
export function collectDescendantFolderIds(
  rootIds: string[],
  folders: ReadonlyArray<{ id: string; parentId: string | null | undefined }>,
): Set<string> {
  const existing = new Set<string>()
  const childrenByParent = new Map<string, string[]>()

  for (const folder of folders) {
    existing.add(folder.id)
    if (folder.parentId) {
      const list = childrenByParent.get(folder.parentId) ?? []
      list.push(folder.id)
      childrenByParent.set(folder.parentId, list)
    }
  }

  const visited = new Set<string>()
  const queue: string[] = []

  for (const rootId of rootIds) {
    if (existing.has(rootId) && !visited.has(rootId)) {
      visited.add(rootId)
      queue.push(rootId)
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift()!
    const children = childrenByParent.get(cur)
    if (!children) continue
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId)
        queue.push(childId)
      }
    }
  }

  return visited
}

/** Compute Shift+Click range selection across an ordered list of item keys. */
export function computeRangeSelection(
  orderedKeys: ReadonlyArray<string>,
  anchorKey: string | null,
  targetKey: string,
  baseSelection: ReadonlySet<string>,
  additive: boolean,
): Set<string> {
  const targetIdx = orderedKeys.indexOf(targetKey)
  if (targetIdx < 0) return new Set(baseSelection)

  const anchorIdx = anchorKey ? orderedKeys.indexOf(anchorKey) : -1
  if (anchorIdx < 0) {
    const next = additive ? new Set(baseSelection) : new Set<string>()
    next.add(targetKey)
    return next
  }

  const start = Math.min(anchorIdx, targetIdx)
  const end = Math.max(anchorIdx, targetIdx)
  const next = additive ? new Set(baseSelection) : new Set<string>()
  for (let i = start; i <= end; i++) {
    next.add(orderedKeys[i])
  }
  return next
}

/** Normalize drag coordinates (any direction) into an axis-aligned rectangle. */
export function normalizeSelectionRect(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
): NormalizedRect {
  const left = Math.min(startX, currentX)
  const right = Math.max(startX, currentX)
  const top = Math.min(startY, currentY)
  const bottom = Math.max(startY, currentY)
  return {
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  }
}

/** Return true when two screen-space rectangles overlap. */
export function rectsIntersect(a: RectBox, b: RectBox): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

export const STORAGE_BATCH_CHUNK_SIZE = 200

/** Trim, drop empties, deduplicate preserving first-seen order, and split into fixed-size chunks. */
export function chunkUniqueIds(
  ids: ReadonlyArray<string>,
  chunkSize = STORAGE_BATCH_CHUNK_SIZE,
): string[][] {
  const size = Math.max(1, Math.floor(chunkSize))
  const seen = new Set<string>()
  const unique: string[] = []
  for (const raw of ids) {
    const id = raw.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    unique.push(id)
  }
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size))
  }
  return chunks
}
