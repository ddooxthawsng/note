import { useBuildNoteLoader } from './useBuildNoteLoader'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { onDataChanged } from '@/shared/lib/localCache'
import { getNote, updateNote } from '@/tools/notes/services/noteService'
import { canEditRole, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import type { Note } from '@/tools/notes/types/note'
import {
  renameNoteEnvVarKey,
  sanitizeEnvKey
} from './buildNoteParser'
import {
  loadTemplateSchemaFromContent, renameSchemaVariable, serializeBuildTemplateSchema
} from './buildTemplateSchema'
import { updateNoteEnvVarsSafely } from './localBuildAgentClient'
import {
  reconcileRemoteTemplateUpdate
} from './buildSyncEngine'
import type { AppUser } from '@/shared/types/user'

interface Options {
  activeNoteId: string
  user: AppUser | null
}

export function useBuildTemplate({ activeNoteId, user }: Options) {
  const [note, setNote] = useState<Note | null>(null)
  const [loadingNote, setLoadingNote] = useState(true)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteInput, setNoteInput] = useState(activeNoteId)
  const [isReadOnlyPublic, setIsReadOnlyPublic] = useState(false)
  const [varOverrides, setVarOverrides] = useState<Record<string, string>>({})
  const versionsEtagRef = useRef<string | null>(null)
  const lastVersionEventAtRef = useRef(0)
  const buildFinishFallbackTimerRef = useRef<number | null>(null)
  const activeNoteIdRef = useRef(activeNoteId)
  activeNoteIdRef.current = activeNoteId
  const noteRef = useRef<Note | null>(note)
  noteRef.current = note
  const varOverridesRef = useRef<Record<string, string>>(varOverrides)
  varOverridesRef.current = varOverrides
  const envDraftsRef = useRef<Record<string, string>>({})
  const templateCurrentVarsRef = useRef<Record<string, string>>({})

  const [envDrafts, setEnvDrafts] = useState<Record<string, string>>({})
  envDraftsRef.current = envDrafts
  const [savingEnv, setSavingEnv] = useState(false)

  useEffect(() => {
    setNoteInput(activeNoteId)
  }, [activeNoteId])

  const reconcileIncomingTemplateVars = useCallback((nextVars: Record<string, string>) => {
    const rec = reconcileRemoteTemplateUpdate({
      prevVars: templateCurrentVarsRef.current,
      nextVars,
      varOverrides: varOverridesRef.current,
      envDrafts: envDraftsRef.current,
    })
    if (rec.prunedOverrideKeys.length > 0) {
      setVarOverrides(rec.nextVarOverrides)
    }
    if (rec.prunedDraftKeys.length > 0) {
      setEnvDrafts(rec.nextEnvDrafts)
    }
    return rec.changedKeys
  }, [])

  const loadNote = useBuildNoteLoader({
    versionsEtagRef,
    setNote,
    setIsReadOnlyPublic,
    setLoadingNote,
    setNoteError,
    noteRef,
    activeNoteIdRef,
    reconcileIncomingTemplateVars,
  })

  useEffect(() => {
    void loadNote(activeNoteId)
  }, [activeNoteId, loadNote])

  useEffect(() => {
    const unsub1 = onDataChanged(`note-remote:${activeNoteId}`, () => void loadNote(activeNoteId, true, true))
    const unsub2 = onDataChanged(`note:${activeNoteId}`, () => void loadNote(activeNoteId, true, true))
    return () => {
      unsub1()
      unsub2()
    }
  }, [activeNoteId, loadNote])

  // Single source of truth: Structured Schema (auto-parsed from legacy HTML if needed)
  const { schema, isStructured } = useMemo(
    () => loadTemplateSchemaFromContent(note?.content ?? '', note?.id),
    [note?.content, note?.id],
  )

  const role = useMemo(() => {
    if (!note || isReadOnlyPublic) return 'view'
    return resolveAccessRole(note.userId, note.sharedWith, note.sharedPermissions, user?.uid, user?.email)
  }, [note, isReadOnlyPublic, user?.uid, user?.email])
  const isOwner = role === 'owner'
  const canEditNote = Boolean(note && !isReadOnlyPublic && canEditRole(role))

  async function handleSaveEnvUpdates(updates: Record<string, string>) {
    if (!canEditNote) {
      toast.error('Bạn chỉ có quyền xem template này.')
      return
    }
    if (Object.keys(updates).length === 0) return
    setSavingEnv(true)
    try {
      const res = await updateNoteEnvVarsSafely(
        activeNoteId,
        updates,
        user?.email ?? user?.displayName ?? null,
        { reason: 'manual-env-save' },
      )
      setEnvDrafts((prev) => {
        const next = { ...prev }
        for (const k of Object.keys(updates)) delete next[k]
        return next
      })
      versionsEtagRef.current = null
      await loadNote(activeNoteId, true, true)
      toast.success(`Đã cập nhật ${res.changedCount} biến${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật template')
    } finally {
      setSavingEnv(false)
    }
  }

  async function handleRenameEnvKey(oldKey: string, rawNewKey: string) {
    if (!canEditNote || !note) return
    const nextKey = sanitizeEnvKey(rawNewKey)
    if (!nextKey || nextKey === oldKey) return
    setSavingEnv(true)
    try {
      const fresh = await getNote(activeNoteId, { bypassCache: true })
      if (!fresh) throw new Error('Không tìm thấy template')
      if (isStructured) {
        const { schema: nextSchema, changedCount } = renameSchemaVariable(schema, oldKey, nextKey)
        if (changedCount === 0) return
        await updateNote(
          activeNoteId,
          { content: serializeBuildTemplateSchema(nextSchema), lastEditedBy: user?.email ?? user?.displayName ?? null },
          { expectedUpdatedAt: fresh.updatedAt ?? undefined, notifyBuildTemplate: true, reason: 'env-key-renamed' },
        )
      } else {
        const renamed = renameNoteEnvVarKey(fresh.content || '', oldKey, nextKey)
        if (renamed.changedCount === 0) return
        await updateNote(
          activeNoteId,
          { content: renamed.html, lastEditedBy: user?.email ?? user?.displayName ?? null },
          { expectedUpdatedAt: fresh.updatedAt ?? undefined, notifyBuildTemplate: true, reason: 'env-key-renamed' },
        )
      }
      versionsEtagRef.current = null
      await loadNote(activeNoteId, true, true)
      toast.success(`Đã đổi tên biến thành ${nextKey}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đổi tên biến')
    } finally {
      setSavingEnv(false)
    }
  }

  return {
    versionsEtagRef, loadNote, buildFinishFallbackTimerRef, lastVersionEventAtRef, noteRef,
    setNote, reconcileIncomingTemplateVars, schema, varOverrides, templateCurrentVarsRef,
    canEditNote, setVarOverrides, setEnvDrafts, isStructured, note, isOwner, noteInput,
    isReadOnlyPublic, loadingNote, setNoteInput, noteError, envDrafts, savingEnv,
    handleSaveEnvUpdates, handleRenameEnvKey,
  }
}
