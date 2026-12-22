/**
 * Pure 3-way HTML block merge engine with zero `@/` imports so both Vite
 * bundles and bare `node --test` execute it directly.
 */

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

export interface MergeHtmlResult {
  mergedHtml: string
  keepBothHtml: string
  hadConflict: boolean
  changed: boolean
  conflictCount: number
}

export interface MergeTitleResult {
  mergedTitle: string
  hadConflict: boolean
  changed: boolean
}

interface ParsedTag {
  name: string
  isClosing: boolean
  selfClosing: boolean
  endIndex: number
}

function parseTagAt(html: string, start: number): ParsedTag | null {
  const len = html.length
  if (start >= len || html[start] !== '<') return null

  // HTML comment
  if (html.startsWith('<!--', start)) {
    const closeIdx = html.indexOf('-->', start + 4)
    return {
      name: '!comment',
      isClosing: false,
      selfClosing: true,
      endIndex: closeIdx === -1 ? len : closeIdx + 3,
    }
  }

  let i = start + 1
  let isClosing = false
  if (i < len && html[i] === '/') {
    isClosing = true
    i += 1
  }

  const nameStart = i
  while (i < len && /[a-zA-Z0-9:-]/.test(html[i])) {
    i += 1
  }
  if (i === nameStart) return null
  const name = html.slice(nameStart, i).toLowerCase()

  let quote: '"' | "'" | null = null
  let lastNonWsChar = ''
  while (i < len) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return {
        name,
        isClosing,
        selfClosing: !isClosing && (VOID_TAGS.has(name) || lastNonWsChar === '/'),
        endIndex: i + 1,
      }
    } else if (!/\s/.test(ch)) {
      lastNonWsChar = ch
    }
    i += 1
  }

  return null
}

/**
 * Splits Tiptap HTML into top-level blocks while preserving nested structures
 * (lists, checklists, copy blocks, media nodes, void tags, and bare text).
 */
export function splitHtmlBlocks(html: string): string[] {
  if (!html) return []
  const blocks: string[] = []
  const len = html.length
  let pos = 0

  while (pos < len) {
    while (pos < len && /\s/.test(html[pos])) pos += 1
    if (pos >= len) break

    if (html[pos] !== '<') {
      const nextTag = html.indexOf('<', pos)
      const end = nextTag === -1 ? len : nextTag
      const text = html.slice(pos, end).trim()
      if (text) blocks.push(text)
      pos = end
      continue
    }

    const openTag = parseTagAt(html, pos)
    if (!openTag) {
      const nextLt = html.indexOf('<', pos + 1)
      const end = nextLt === -1 ? len : nextLt
      const raw = html.slice(pos, end).trim()
      if (raw) blocks.push(raw)
      pos = end
      continue
    }

    if (openTag.isClosing || openTag.selfClosing) {
      const raw = html.slice(pos, openTag.endIndex).trim()
      if (raw) blocks.push(raw)
      pos = openTag.endIndex
      continue
    }

    const stack: string[] = [openTag.name]
    let cursor = openTag.endIndex

    while (cursor < len && stack.length > 0) {
      const nextLt = html.indexOf('<', cursor)
      if (nextLt === -1) {
        cursor = len
        break
      }
      const tag = parseTagAt(html, nextLt)
      if (!tag) {
        cursor = nextLt + 1
        continue
      }
      if (!tag.selfClosing) {
        if (tag.isClosing) {
          for (let s = stack.length - 1; s >= 0; s -= 1) {
            if (stack[s] === tag.name) {
              stack.length = s
              break
            }
          }
        } else {
          stack.push(tag.name)
        }
      }
      cursor = tag.endIndex
    }

    const block = html.slice(pos, cursor).trim()
    if (block) blocks.push(block)
    pos = cursor
  }

  return blocks
}

interface DiffHunk {
  start: number // inclusive base index
  end: number // exclusive base index (start === end => pure insert)
  replacement: string[]
}

function sameBlockArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function dedupeKeepOrder(blocks: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (let i = 0; i < blocks.length; i += 1) {
    const b = blocks[i]
    if (!seen.has(b)) {
      seen.add(b)
      out.push(b)
    }
  }
  return out
}

function buildDiffHunks(base: string[], target: string[]): DiffHunk[] {
  let prefix = 0
  while (prefix < base.length && prefix < target.length && base[prefix] === target[prefix]) {
    prefix += 1
  }

  let baseEnd = base.length
  let targetEnd = target.length
  while (baseEnd > prefix && targetEnd > prefix && base[baseEnd - 1] === target[targetEnd - 1]) {
    baseEnd -= 1
    targetEnd -= 1
  }

  if (prefix === baseEnd && prefix === targetEnd) return []

  const midBase = base.slice(prefix, baseEnd)
  const midTarget = target.slice(prefix, targetEnd)
  const m = midBase.length
  const n = midTarget.length

  if (m === 0 || n === 0) {
    return [{ start: prefix, end: baseEnd, replacement: midTarget }]
  }

  // Classic LCS DP on trimmed middle slice; fallback to single replacement hunk if huge.
  if (m * n > 250_000) {
    return [{ start: prefix, end: baseEnd, replacement: midTarget }]
  }

  const cols = n + 1
  const dp = new Int32Array((m + 1) * cols)
  for (let i = m - 1; i >= 0; i -= 1) {
    const rowOff = i * cols
    const nextRowOff = (i + 1) * cols
    for (let j = n - 1; j >= 0; j -= 1) {
      if (midBase[i] === midTarget[j]) {
        dp[rowOff + j] = dp[nextRowOff + j + 1] + 1
      } else {
        const down = dp[nextRowOff + j]
        const right = dp[rowOff + j + 1]
        dp[rowOff + j] = down >= right ? down : right
      }
    }
  }

  const hunks: DiffHunk[] = []
  let i = 0
  let j = 0
  let hunkBaseStart = -1
  let hunkTargetStart = -1

  const flush = (bEnd: number, tEnd: number) => {
    if (hunkBaseStart !== -1) {
      hunks.push({
        start: prefix + hunkBaseStart,
        end: prefix + bEnd,
        replacement: midTarget.slice(hunkTargetStart, tEnd),
      })
      hunkBaseStart = -1
      hunkTargetStart = -1
    }
  }

  while (i < m || j < n) {
    if (i < m && j < n && midBase[i] === midTarget[j]) {
      flush(i, j)
      i += 1
      j += 1
    } else if (i < m && (j === n || dp[(i + 1) * cols + j] >= dp[i * cols + j + 1])) {
      if (hunkBaseStart === -1) {
        hunkBaseStart = i
        hunkTargetStart = j
      }
      i += 1
    } else {
      if (hunkBaseStart === -1) {
        hunkBaseStart = i
        hunkTargetStart = j
      }
      j += 1
    }
  }
  flush(i, j)

  return hunks
}

export function mergeHtmlThreeWay(
  baseHtml: string,
  localHtml: string,
  remoteHtml: string,
): MergeHtmlResult {
  if (localHtml === remoteHtml) {
    return {
      mergedHtml: remoteHtml,
      keepBothHtml: remoteHtml,
      hadConflict: false,
      changed: false,
      conflictCount: 0,
    }
  }
  if (localHtml === baseHtml) {
    return {
      mergedHtml: remoteHtml,
      keepBothHtml: remoteHtml,
      hadConflict: false,
      changed: true,
      conflictCount: 0,
    }
  }
  if (remoteHtml === baseHtml) {
    return {
      mergedHtml: localHtml,
      keepBothHtml: localHtml,
      hadConflict: false,
      changed: false,
      conflictCount: 0,
    }
  }

  const base = splitHtmlBlocks(baseHtml)
  const local = splitHtmlBlocks(localHtml)
  const remote = splitHtmlBlocks(remoteHtml)

  const localHunks = buildDiffHunks(base, local)
  const remoteHunks = buildDiffHunks(base, remote)

  const mergedBlocks: string[] = []
  const keepBothBlocks: string[] = []
  let hadConflict = false
  let conflictCount = 0

  let basePos = 0
  let li = 0
  let ri = 0

  const emitUnchanged = (toBaseIdx: number) => {
    for (let k = basePos; k < toBaseIdx; k += 1) {
      mergedBlocks.push(base[k])
      keepBothBlocks.push(base[k])
    }
    basePos = toBaseIdx
  }

  const hunksOverlap = (a: DiffHunk, b: DiffHunk): boolean => {
    // Two pure inserts at the exact same boundary are handled together
    if (a.start === a.end && b.start === b.end) return a.start === b.start
    // Insert strictly inside the other hunk's replaced range overlaps
    if (a.start === a.end) return a.start >= b.start && a.start <= b.end
    if (b.start === b.end) return b.start >= a.start && b.start <= a.end
    return a.start < b.end && b.start < a.end
  }

  while (li < localHunks.length || ri < remoteHunks.length) {
    const lh = li < localHunks.length ? localHunks[li] : null
    const rh = ri < remoteHunks.length ? remoteHunks[ri] : null

    if (lh && (!rh || (lh.end <= rh.start && !hunksOverlap(lh, rh)))) {
      emitUnchanged(lh.start)
      mergedBlocks.push(...lh.replacement)
      keepBothBlocks.push(...lh.replacement)
      basePos = Math.max(basePos, lh.end)
      li += 1
      continue
    }

    if (rh && (!lh || (rh.end <= lh.start && !hunksOverlap(lh, rh)))) {
      emitUnchanged(rh.start)
      mergedBlocks.push(...rh.replacement)
      keepBothBlocks.push(...rh.replacement)
      basePos = Math.max(basePos, rh.end)
      ri += 1
      continue
    }

    // Overlapping hunks: coalesce any chained overlaps from both sides
    const regionStart = Math.min(lh!.start, rh!.start)
    let regionEnd = Math.max(lh!.end, rh!.end)
    const lStart = li
    const rStart = ri
    li += 1
    ri += 1

    let expanded = true
    while (expanded) {
      expanded = false
      if (li < localHunks.length && localHunks[li].start <= regionEnd) {
        regionEnd = Math.max(regionEnd, localHunks[li].end)
        li += 1
        expanded = true
      }
      if (ri < remoteHunks.length && remoteHunks[ri].start <= regionEnd) {
        regionEnd = Math.max(regionEnd, remoteHunks[ri].end)
        ri += 1
        expanded = true
      }
    }

    emitUnchanged(regionStart)

    const buildRegionOutput = (hunks: DiffHunk[], from: number, to: number): string[] => {
      const out: string[] = []
      let p = regionStart
      for (let h = from; h < to; h += 1) {
        const hk = hunks[h]
        for (let k = p; k < hk.start; k += 1) out.push(base[k])
        out.push(...hk.replacement)
        p = Math.max(p, hk.end)
      }
      for (let k = p; k < regionEnd; k += 1) out.push(base[k])
      return out
    }

    const isPureInsertBoth =
      regionStart === regionEnd &&
      localHunks.slice(lStart, li).every((h) => h.start === h.end) &&
      remoteHunks.slice(rStart, ri).every((h) => h.start === h.end)

    const localOut = buildRegionOutput(localHunks, lStart, li)
    const remoteOut = buildRegionOutput(remoteHunks, rStart, ri)

    if (sameBlockArray(localOut, remoteOut)) {
      mergedBlocks.push(...localOut)
      keepBothBlocks.push(...localOut)
    } else if (isPureInsertBoth) {
      const combined = [...remoteOut, ...localOut]
      mergedBlocks.push(...combined)
      keepBothBlocks.push(...combined)
    } else {
      hadConflict = true
      conflictCount += 1
      mergedBlocks.push(...localOut)
      keepBothBlocks.push(...dedupeKeepOrder([...remoteOut, ...localOut]))
    }

    basePos = regionEnd
  }

  emitUnchanged(base.length)

  const mergedHtml = mergedBlocks.join('')
  const keepBothHtml = keepBothBlocks.join('')
  return {
    mergedHtml,
    keepBothHtml,
    hadConflict,
    changed: mergedHtml !== localHtml,
    conflictCount,
  }
}

export function mergeTitleThreeWay(
  baseTitle: string,
  localTitle: string,
  remoteTitle: string,
): MergeTitleResult {
  if (localTitle === remoteTitle) {
    return { mergedTitle: remoteTitle, hadConflict: false, changed: false }
  }
  if (localTitle === baseTitle) {
    return { mergedTitle: remoteTitle, hadConflict: false, changed: true }
  }
  if (remoteTitle === baseTitle) {
    return { mergedTitle: localTitle, hadConflict: false, changed: false }
  }
  return { mergedTitle: localTitle, hadConflict: true, changed: false }
}
