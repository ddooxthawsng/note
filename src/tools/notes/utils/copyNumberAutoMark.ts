import type { MarkType, Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'

export interface NumericRange {
  startOffset: number
  endOffset: number
}

export interface PendingCopyNumberState {
  anchorFrom: number
  anchorTo: number
}

export const COPY_NUMBER_AUTO_MARK_META = 'copyNumberAutoMark'
export const COPY_NUMBER_MANUAL_TOGGLE_META = 'copyNumberManualToggle'

export const copyNumberAutoMarkKey = new PluginKey<PendingCopyNumberState | null>(
  'copyNumberAutoMark',
)

/**
 * If `text` is a single optional-signed integer (optionally padded with spaces),
 * returns the `[startOffset, endOffset)` span of the integer itself.
 */
export function trimNumericRange(text: string): NumericRange | null {
  const match = text.match(/^(\s*)(-?\d+)(\s*)$/)
  if (!match) return null
  const [, lead, num] = match
  return {
    startOffset: lead.length,
    endOffset: lead.length + num.length,
  }
}

export function isPureDigits(text: string): boolean {
  return /^\d+$/.test(text)
}

function isInsideNodeType(doc: ProseMirrorNode, from: number, to: number, nodeTypeName: string): boolean {
  if (from < 0 || to > doc.content.size || from > to) return false
  const $from = doc.resolve(from)
  const $to = doc.resolve(to)
  return $from.parent.type.name === nodeTypeName && $from.sameParent($to)
}

function posHasAdjacentMark(
  doc: ProseMirrorNode,
  pos: number,
  side: 'before' | 'after',
  markType: MarkType,
): boolean {
  const $pos = doc.resolve(pos)
  const blockStart = $pos.start()
  const blockEnd = $pos.end()
  if (side === 'before') {
    if (pos <= blockStart) return false
    return doc.rangeHasMark(pos - 1, pos, markType)
  }
  if (pos >= blockEnd) return false
  return doc.rangeHasMark(pos, pos + 1, markType)
}

function rangeNeedsMark(
  doc: ProseMirrorNode,
  from: number,
  to: number,
  markType: MarkType,
): boolean {
  let missing = false
  doc.nodesBetween(from, to, (node) => {
    if (missing) return false
    if (node.isText && !markType.isInSet(node.marks)) {
      missing = true
      return false
    }
    return true
  })
  return missing
}

/**
 * Keeps `copyNumber` highlight intact when users replace, clear-and-retype,
 * or type digits adjacent to a marked number inside a `copyBlock`.
 */
export function createCopyNumberAutoMarkPlugin(
  markTypeName = 'copyNumber',
  blockTypeName = 'copyBlock',
): Plugin<PendingCopyNumberState | null> {
  return new Plugin<PendingCopyNumberState | null>({
    key: copyNumberAutoMarkKey,

    state: {
      init: () => null,
      apply(tr, prev, oldState, newState) {
        if (tr.getMeta(COPY_NUMBER_MANUAL_TOGGLE_META)) {
          return null
        }
        if (tr.getMeta(COPY_NUMBER_AUTO_MARK_META)) {
          return null
        }
        const markType = newState.schema.marks[markTypeName]
        if (!markType) return null

        if (!tr.docChanged) {
          if (tr.selectionSet && prev) {
            const { from, to } = tr.selection
            if (from < prev.anchorFrom || to > prev.anchorTo) {
              return null
            }
          }
          return prev
        }

        let nextPending: PendingCopyNumberState | null = prev
          ? {
              anchorFrom: tr.mapping.map(prev.anchorFrom, -1),
              anchorTo: tr.mapping.map(prev.anchorTo, 1),
            }
          : null

        if (
          nextPending &&
          !isInsideNodeType(newState.doc, nextPending.anchorFrom, nextPending.anchorTo, blockTypeName)
        ) {
          nextPending = null
        }

        for (let s = 0; s < tr.steps.length; s += 1) {
          const step = tr.steps[s]
          if (!(step instanceof ReplaceStep)) continue
          const stepDoc = tr.docs[s] ?? oldState.doc
          const insertedSize = step.slice.size
          const tailMapping = tr.mapping.slice(s + 1)
          const mappedFrom = tailMapping.map(step.from, -1)
          const mappedTo = tailMapping.map(step.from + insertedSize, 1)

          if (!isInsideNodeType(newState.doc, mappedFrom, mappedTo, blockTypeName)) {
            continue
          }

          // Case 1: User cleared a marked number completely -> remember position for retyping
          if (
            insertedSize === 0 &&
            step.to > step.from &&
            stepDoc.rangeHasMark(step.from, step.to, markType)
          ) {
            const hasNeighbor =
              posHasAdjacentMark(newState.doc, mappedFrom, 'before', markType) ||
              posHasAdjacentMark(newState.doc, mappedTo, 'after', markType)
            if (!hasNeighbor) {
              nextPending = { anchorFrom: mappedFrom, anchorTo: mappedFrom }
            }
            continue
          }

          // Case 2: User typed "-" at a marked/pending spot -> remember span so next digit marks "-5"
          if (insertedSize > 0) {
            const insertedText = newState.doc.textBetween(mappedFrom, mappedTo, '')
            const replacedMarked =
              step.to > step.from && stepDoc.rangeHasMark(step.from, step.to, markType)
            const matchesPending =
              prev !== null &&
              step.from === prev.anchorFrom &&
              step.to === prev.anchorTo
            if (insertedText === '-' && (replacedMarked || matchesPending)) {
              nextPending = { anchorFrom: mappedFrom, anchorTo: mappedTo }
            } else if (nextPending && mappedFrom === nextPending.anchorFrom && mappedTo === nextPending.anchorTo && insertedText === '-') {
              // Keep pending "-" span
            } else if (prev && !matchesPending) {
              nextPending = null
            }
          }
        }

        return nextPending
      },
    },

    appendTransaction(transactions, oldState, newState) {
      if (!transactions.some((tr) => tr.docChanged)) return null
      if (
        transactions.some(
          (tr) =>
            tr.getMeta(COPY_NUMBER_AUTO_MARK_META) ||
            tr.getMeta(COPY_NUMBER_MANUAL_TOGGLE_META),
        )
      ) {
        return null
      }

      const markType = newState.schema.marks[markTypeName]
      if (!markType) return null

      const prevPending = copyNumberAutoMarkKey.getState(oldState)
      const pendingRanges: Array<{ from: number; to: number }> = []

      for (let ti = 0; ti < transactions.length; ti += 1) {
        const tr = transactions[ti]
        if (!tr.docChanged) continue

        for (let si = 0; si < tr.steps.length; si += 1) {
          const step = tr.steps[si]
          if (!(step instanceof ReplaceStep)) continue
          const insertedSize = step.slice.size
          if (insertedSize <= 0) continue

          const stepDoc = tr.docs[si] ?? oldState.doc
          const rawFrom = step.from
          const rawTo = step.from + insertedSize

          // Map [rawFrom, rawTo] through remaining steps in this tx and subsequent txs
          let mappedFrom = tr.mapping.slice(si + 1).map(rawFrom, -1)
          let mappedTo = tr.mapping.slice(si + 1).map(rawTo, 1)
          for (let tj = ti + 1; tj < transactions.length; tj += 1) {
            mappedFrom = transactions[tj].mapping.map(mappedFrom, -1)
            mappedTo = transactions[tj].mapping.map(mappedTo, 1)
          }

          if (mappedTo <= mappedFrom) continue
          if (!isInsideNodeType(newState.doc, mappedFrom, mappedTo, blockTypeName)) continue

          const insertedText = newState.doc.textBetween(mappedFrom, mappedTo, '')
          if (!insertedText) continue

          // Case 1: Direct replacement over a range that carried `copyNumber`
          if (step.to > step.from && stepDoc.rangeHasMark(step.from, step.to, markType)) {
            const numRange = trimNumericRange(insertedText)
            if (numRange) {
              pendingRanges.push({
                from: mappedFrom + numRange.startOffset,
                to: mappedFrom + numRange.endOffset,
              })
              continue
            }
          }

          // Case 2: Retyping immediately after deleting a marked number (supports optional leading "-")
          if (prevPending && ti === 0 && si === 0) {
            let mappedPendingFrom = prevPending.anchorFrom
            let mappedPendingTo = prevPending.anchorTo
            const isAtPending =
              step.from >= mappedPendingFrom && step.to <= mappedPendingTo
            if (isAtPending && isInsideNodeType(newState.doc, mappedPendingFrom, mappedTo, blockTypeName)) {
              const candidateStart = Math.min(mappedPendingFrom, mappedFrom)
              const candidateText = newState.doc.textBetween(candidateStart, mappedTo, '')
              const numRange = trimNumericRange(candidateText)
              if (numRange) {
                pendingRanges.push({
                  from: candidateStart + numRange.startOffset,
                  to: candidateStart + numRange.endOffset,
                })
                continue
              }
            }
          }

          // Case 3: Typing digits directly adjacent to an existing `copyNumber` mark
          if (isPureDigits(insertedText)) {
            const adjBefore = posHasAdjacentMark(newState.doc, mappedFrom, 'before', markType)
            const adjAfter = posHasAdjacentMark(newState.doc, mappedTo, 'after', markType)
            if (adjBefore || adjAfter) {
              pendingRanges.push({ from: mappedFrom, to: mappedTo })
            }
          }
        }
      }

      if (pendingRanges.length === 0) return null

      const outTr = newState.tr
      for (const range of pendingRanges) {
        if (range.to > range.from && rangeNeedsMark(newState.doc, range.from, range.to, markType)) {
          outTr.addMark(range.from, range.to, markType.create())
        }
      }

      if (outTr.steps.length === 0) return null
      outTr.setMeta(COPY_NUMBER_AUTO_MARK_META, true)
      return outTr
    },
  })
}
