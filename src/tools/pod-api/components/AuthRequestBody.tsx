import { type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import {
  Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import {
  detectHttpBodyMode,
  makeParamRowId,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  type KeyValueParamRow,
} from '@/tools/build/httpParamsCodec'


interface Props {
  draft: TokenPresetDraft
  setBodyKvRows: Dispatch<SetStateAction<KeyValueParamRow[]>>
  setBodyEditMode: (mode: "kv" | "raw") => void
  bodyEditMode: "raw" | "kv"
  canModifySelected: boolean
  commitBodyKvRows: (rows: KeyValueParamRow[]) => void
  bodyKvRows: KeyValueParamRow[]
  lastBodyTplEmittedRef: MutableRefObject<string | null>
  setDraft: Dispatch<SetStateAction<TokenPresetDraft>>
}

export function AuthRequestBody({
  draft,
  setBodyKvRows,
  setBodyEditMode,
  bodyEditMode,
  canModifySelected,
  commitBodyKvRows,
  bodyKvRows,
  lastBodyTplEmittedRef,
  setDraft,
}: Props) {
  return (
    <div className="space-y-1.5 rounded-lg border border-line bg-ground p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Body Params
          </span>
          <div className="inline-flex rounded-md border border-line bg-panel p-0.5 text-[9.5px]">
            {(['kv', 'raw'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  if (m === 'kv') {
                    const raw = draft.config.bodyTemplate || ''
                    const detected = detectHttpBodyMode(raw, draft.config.headers)
                    if (detected === 'json-kv') {
                      const parsed = parseJsonObjectRows(raw)
                      if (parsed.ok) {
                        setBodyKvRows(
                          parsed.rows.map((r) => ({
                            id: r.id,
                            key: r.key,
                            value: r.value,
                            enabled: r.enabled,
                          })),
                        )
                      }
                    } else {
                      setBodyKvRows(parseFormUrlencodedRows(raw))
                    }
                  }
                  setBodyEditMode(m)
                }}
                className={cn(
                  'rounded px-1.5 py-0.5 font-semibold transition',
                  bodyEditMode === m
                    ? 'bg-ground text-ink shadow-sm ring-1 ring-line'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {m === 'kv' ? 'Key-Value' : 'Raw'}
              </button>
            ))}
          </div>
        </div>
        {canModifySelected && bodyEditMode === 'kv' && (
          <button
            type="button"
            onClick={() =>
              commitBodyKvRows([
                ...bodyKvRows,
                { id: makeParamRowId(), key: '', value: '', enabled: true },
              ])
            }
            className="text-[10.5px] font-semibold text-accent-text hover:underline"
          >
            + Thêm Param
          </button>
        )}
      </div>

      {bodyEditMode === 'kv' ? (
        bodyKvRows.length === 0 ? (
          <p className="text-[11px] text-ink-muted">
            Chưa có body param — bấm <strong>+ Thêm Param</strong> (vd:{' '}
            <code className="font-mono">grant_type=client_credentials</code>,{' '}
            <code className="font-mono">audience={'{{APP_RECV}}'}</code>).
          </p>
        ) : (
          <div className="space-y-1">
            {bodyKvRows.map((row) => (
              <div key={row.id} className="grid grid-cols-12 items-center gap-1.5">
                <div className="col-span-5 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    disabled={!canModifySelected}
                    checked={row.enabled}
                    onChange={(e) =>
                      commitBodyKvRows(
                        bodyKvRows.map((r) =>
                          r.id === row.id ? { ...r, enabled: e.target.checked } : r,
                        ),
                      )
                    }
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
                  />
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={row.key}
                    onChange={(e) =>
                      commitBodyKvRows(
                        bodyKvRows.map((r) =>
                          r.id === row.id ? { ...r, key: e.target.value } : r,
                        ),
                      )
                    }
                    placeholder="Key (vd: audience)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11px] outline-none focus:border-accent disabled:opacity-60',
                      !row.enabled && 'opacity-50 line-through',
                    )}
                  />
                </div>
                <div className="col-span-7 flex items-center gap-1">
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={row.value}
                    onChange={(e) =>
                      commitBodyKvRows(
                        bodyKvRows.map((r) =>
                          r.id === row.id ? { ...r, value: e.target.value } : r,
                        ),
                      )
                    }
                    placeholder="Value (vd: {{APP_RECV}})"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11px] outline-none focus:border-accent disabled:opacity-60',
                      !row.enabled && 'opacity-50',
                    )}
                  />
                  {canModifySelected && (
                    <button
                      type="button"
                      onClick={() =>
                        commitBodyKvRows(bodyKvRows.filter((r) => r.id !== row.id))
                      }
                      className="rounded p-1 text-ink-muted hover:text-status-err"
                      title="Xoá param"
                      aria-label="Xoá param"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <textarea
          rows={3}
          disabled={!canModifySelected}
          value={draft.config.bodyTemplate || ''}
          onChange={(e) => {
            const val = e.target.value
            lastBodyTplEmittedRef.current = val
            setDraft((prev) => ({
              ...prev,
              config: { ...prev.config, bodyTemplate: val, placement: 'custom' },
            }))
          }}
          placeholder="grant_type=client_credentials&audience={{APP_RECV}}"
          className="w-full rounded-lg border border-line bg-[#0d1117] p-2 font-mono text-[11px] text-gray-100 outline-none focus:border-accent"
        />
      )}
    </div>
  )
}
