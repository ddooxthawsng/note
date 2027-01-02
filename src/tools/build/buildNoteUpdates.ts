import { ApiError } from '@/shared/lib/apiClient'
import { getNote, updateNote } from '@/tools/notes/services/noteService'
import {
  extractNoteEnvVars,
  patchNoteEnvVars
} from './buildNoteParser'
import {
  parseStructuredTemplateJson,
  patchSchemaVariables,
  resolveTemplateVariablesMap,
  serializeBuildTemplateSchema,
} from './buildTemplateSchema'
import {
  computeMonotonicVersionPatch, runOptimisticEnvUpdateWithRetry
} from './buildSyncEngine'

export async function updateNoteEnvVarsSafely(
  noteId: string,
  updates: Record<string, string>,
  editorEmail: string | null,
  options?: { forceRevert?: boolean; monotonic?: boolean; reason?: string; maxAttempts?: number },
): Promise<{
  updatedAt: number | null
  changedCount: number
  content: string
  linkedSynced?: boolean
  skippedAlreadyAtOrAhead?: string[]
}> {
  const effectiveReason = options?.forceRevert ? 'revert' : (options?.reason ?? 'build-env-updated')
  const isConflictError = (err: unknown) => err instanceof ApiError && err.status === 409

  const extractHtmlVarsMap = (html: string): Record<string, string> => {
    const map: Record<string, string> = {}
    for (const v of extractNoteEnvVars(html)) {
      map[v.key] = v.value
    }
    return map
  }

  const attempt = async () => {
    const fresh = await getNote(noteId, { bypassCache: true })
    if (!fresh) {
      throw new Error('Không tìm thấy template để cập nhật version.')
    }
    const structured = parseStructuredTemplateJson(fresh.content || '')
    if (structured) {
      const serverVars = resolveTemplateVariablesMap(structured)
      const { patch, skippedAlreadyAtOrAhead } =
        options?.monotonic && !options?.forceRevert
          ? computeMonotonicVersionPatch({
              serverVars,
              plannedUpdates: updates,
              forceRevert: false,
            })
          : { patch: updates, skippedAlreadyAtOrAhead: [] }
      if (Object.keys(patch).length === 0) {
        return {
          updatedAt: fresh.updatedAt ?? null,
          changedCount: 0,
          content: fresh.content || '',
          linkedSynced: false,
          skippedAlreadyAtOrAhead,
        }
      }
      const patchedSchema = patchSchemaVariables(structured, patch)
      if (patchedSchema.changedCount === 0) {
        return {
          updatedAt: fresh.updatedAt ?? null,
          changedCount: 0,
          content: fresh.content || '',
          linkedSynced: false,
          skippedAlreadyAtOrAhead,
        }
      }
      const nextContent = serializeBuildTemplateSchema(patchedSchema.schema)
      const saved = await updateNote(
        noteId,
        {
          content: nextContent,
          lastEditedBy: editorEmail,
        },
        {
          expectedUpdatedAt: fresh.updatedAt ?? undefined,
          notifyBuildTemplate: true,
          reason: effectiveReason,
        },
      )

      // Best-effort sync back to linked manual Note so copy-paste Note stays up to date!
      let linkedSynced = false
      const linkedNoteId = patchedSchema.schema.linkedNoteId
      if (linkedNoteId && linkedNoteId !== noteId) {
        try {
          linkedSynced = await runOptimisticEnvUpdateWithRetry(
            async () => {
              const linkedNote = await getNote(linkedNoteId, { bypassCache: true })
              if (!linkedNote) return false
              const linkedContent = linkedNote.content || ''
              const linkedPatch =
                options?.monotonic && !options?.forceRevert
                  ? computeMonotonicVersionPatch({
                      serverVars: extractHtmlVarsMap(linkedContent),
                      plannedUpdates: patch,
                      forceRevert: false,
                    }).patch
                  : patch
              if (Object.keys(linkedPatch).length === 0) return false
              const linkedPatched = patchNoteEnvVars(linkedContent, linkedPatch)
              if (linkedPatched.changedCount === 0) return false
              await updateNote(
                linkedNoteId,
                { content: linkedPatched.html, lastEditedBy: editorEmail },
                {
                  expectedUpdatedAt: linkedNote.updatedAt ?? undefined,
                  notifyBuildTemplate: true,
                  reason: effectiveReason,
                },
              )
              return true
            },
            { maxAttempts: 3, isConflict: isConflictError },
          )
        } catch {
          // ignore linked note failure (e.g. read-only or removed)
        }
      }

      return {
        updatedAt: saved?.updatedAt ?? Date.now(),
        changedCount: patchedSchema.changedCount,
        content: saved?.content ?? nextContent,
        linkedSynced,
        skippedAlreadyAtOrAhead,
      }
    }

    // Legacy HTML note path
    const htmlContent = fresh.content || ''
    const { patch, skippedAlreadyAtOrAhead } =
      options?.monotonic && !options?.forceRevert
        ? computeMonotonicVersionPatch({
            serverVars: extractHtmlVarsMap(htmlContent),
            plannedUpdates: updates,
            forceRevert: false,
          })
        : { patch: updates, skippedAlreadyAtOrAhead: [] }
    if (Object.keys(patch).length === 0) {
      return {
        updatedAt: fresh.updatedAt ?? null,
        changedCount: 0,
        content: htmlContent,
        skippedAlreadyAtOrAhead,
      }
    }
    const patched = patchNoteEnvVars(htmlContent, patch)
    if (patched.changedCount === 0) {
      return {
        updatedAt: fresh.updatedAt ?? null,
        changedCount: 0,
        content: htmlContent,
        skippedAlreadyAtOrAhead,
      }
    }
    const saved = await updateNote(
      noteId,
      {
        content: patched.html,
        lastEditedBy: editorEmail,
      },
      {
        expectedUpdatedAt: fresh.updatedAt ?? undefined,
        notifyBuildTemplate: true,
        reason: effectiveReason,
      },
    )
    return {
      updatedAt: saved?.updatedAt ?? Date.now(),
      changedCount: patched.changedCount,
      content: saved?.content ?? patched.html,
      skippedAlreadyAtOrAhead,
    }
  }

  return await runOptimisticEnvUpdateWithRetry(attempt, {
    maxAttempts: options?.maxAttempts ?? 5,
    isConflict: isConflictError,
  })
}

export async function revertNoteEnvVarSafely(
  noteId: string,
  varKey: string,
  previousValue: string,
  editorEmail: string | null,
): Promise<{ updatedAt: number | null; changedCount: number; content: string; linkedSynced?: boolean }> {
  return updateNoteEnvVarsSafely(
    noteId,
    { [varKey]: previousValue },
    editorEmail,
    { forceRevert: true, monotonic: false },
  )
}
