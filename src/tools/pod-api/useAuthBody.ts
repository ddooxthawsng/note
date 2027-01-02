import { useEffect, useRef, useState } from 'react'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import {
  buildFormUrlencodedBody,
  buildJsonObjectBody,
  detectHttpBodyMode,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  type KeyValueParamRow,
} from '@/tools/build/httpParamsCodec'

interface Options {
  draft: TokenPresetDraft
  setDraft: React.Dispatch<React.SetStateAction<TokenPresetDraft>>
}

export function useAuthBody({ draft, setDraft }: Options) {
  const [bodyEditMode, setBodyEditMode] = useState<'kv' | 'raw'>('kv')
  const [bodyKvRows, setBodyKvRows] = useState<KeyValueParamRow[]>([])
  const lastBodyTplEmittedRef = useRef<string | null>(null)

  // Keep Auth Body Template Key-Value rows synchronized with draft.config.bodyTemplate
  useEffect(() => {
    const raw = draft.config.bodyTemplate || ''
    if (lastBodyTplEmittedRef.current === raw) return
    lastBodyTplEmittedRef.current = raw
    const detected = detectHttpBodyMode(raw, draft.config.headers)
    if (detected === 'json-kv') {
      const parsed = parseJsonObjectRows(raw)
      if (parsed.ok) {
        setBodyKvRows(
          parsed.rows.map((r) => ({ id: r.id, key: r.key, value: r.value, enabled: r.enabled })),
        )
        setBodyEditMode('kv')
        return
      }
    }
    if (detected === 'form' || !raw.trim()) {
      setBodyKvRows(parseFormUrlencodedRows(raw))
      setBodyEditMode('kv')
      return
    }
    setBodyEditMode('raw')
  }, [draft.config.bodyTemplate, draft.config.headers])

  const commitBodyKvRows = (nextRows: KeyValueParamRow[]) => {
    setBodyKvRows(nextRows)
    const isJson =
      draft.config.placement === 'json' ||
      (draft.config.headers || []).some(
        (h) =>
          h.key.trim().toLowerCase() === 'content-type' &&
          h.value.toLowerCase().includes('application/json'),
      )
    const serialized = isJson
      ? buildJsonObjectBody(nextRows.map((r) => ({ ...r, valueType: 'string' as const })))
      : buildFormUrlencodedBody(nextRows)
    lastBodyTplEmittedRef.current = serialized
    setDraft((prev) => ({
      ...prev,
      config: { ...prev.config, bodyTemplate: serialized },
    }))
  }

  return {
    bodyEditMode, setBodyEditMode, bodyKvRows, setBodyKvRows, commitBodyKvRows,
    lastBodyTplEmittedRef,
  }
}
