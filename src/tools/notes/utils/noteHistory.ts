/**
 * Pure 5-minute note history coalescing helpers (zero `@/` imports so both
 * browser bundles and bare `node --test` execute them directly).
 */

export const NOTE_HISTORY_MERGE_WINDOW_MS = 5 * 60 * 1000

export interface HistoryLikeEntry {
  savedAt: number
  editedBy?: string | null
}

function normalizeEditor(editor?: string | null): string {
  return (editor ?? '').trim().toLowerCase()
}

/**
 * Decides whether a new history checkpoint should be pushed or coalesced into
 * the most recent checkpoint created within the 5-minute merge window.
 *
 * Always creates a separate checkpoint when:
 * - `forceSnapshot` is true (e.g., restoring an older version)
 * - `existingHistory` is empty
 * - At least 5 minutes have elapsed since `existingHistory[0].savedAt`
 * - A different collaborator edited (when both editor identities are known)
 */
export function shouldPushNoteHistory(
  existingHistory: ReadonlyArray<HistoryLikeEntry> | undefined,
  previousEditor: string | null | undefined,
  currentEditor: string | null | undefined,
  nowMs: number,
  forceSnapshot = false,
): boolean {
  if (forceSnapshot || !existingHistory || existingHistory.length === 0) {
    return true
  }
  const latest = existingHistory[0]
  if (nowMs - latest.savedAt >= NOTE_HISTORY_MERGE_WINDOW_MS) {
    return true
  }
  const prevNorm = normalizeEditor(previousEditor)
  const currNorm = normalizeEditor(currentEditor)
  if (prevNorm && currNorm && prevNorm !== currNorm) {
    return true
  }
  return false
}

export function appendCoalescedNoteHistory<T extends HistoryLikeEntry>(
  existingHistory: ReadonlyArray<T> | undefined,
  entry: T,
  options: {
    previousEditor?: string | null
    currentEditor?: string | null
    nowMs: number
    maxEntries?: number
    forceSnapshot?: boolean
  },
): T[] {
  const current = existingHistory ?? []
  const maxEntries = options.maxEntries ?? 30
  if (
    !shouldPushNoteHistory(
      current,
      options.previousEditor,
      options.currentEditor,
      options.nowMs,
      Boolean(options.forceSnapshot),
    )
  ) {
    return current as T[]
  }
  return [entry, ...current].slice(0, maxEntries)
}
