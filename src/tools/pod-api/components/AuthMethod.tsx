import { type Dispatch, type SetStateAction } from 'react'
import {
  Trash2
} from 'lucide-react'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'


interface Props {
  canModifySelected: boolean
  setDraft: Dispatch<SetStateAction<TokenPresetDraft>>
  draft: TokenPresetDraft
}

export function AuthMethod({
  canModifySelected,
  setDraft,
  draft,
}: Props) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          Headers
        </span>
        {canModifySelected && (
          <button
            type="button"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                config: {
                  ...prev.config,
                  headers: [...(prev.config.headers || []), { key: '', value: '' }],
                },
              }))
            }
            className="text-[10.5px] font-semibold text-accent-text hover:underline"
          >
            + Thêm Header
          </button>
        )}
      </div>
      {(draft.config.headers || []).map((h, idx) => (
        <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
          <input
            type="text"
            disabled={!canModifySelected}
            value={h.key}
            onChange={(e) => {
              const next = [...(draft.config.headers || [])]
              next[idx] = { ...next[idx], key: e.target.value }
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, headers: next },
              }))
            }}
            placeholder="Authorization"
            className="rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent sm:col-span-4"
          />
          <div className="flex items-center gap-1 sm:col-span-8">
            <input
              type="text"
              disabled={!canModifySelected}
              value={h.value}
              onChange={(e) => {
                const next = [...(draft.config.headers || [])]
                next[idx] = { ...next[idx], value: e.target.value }
                setDraft((prev) => ({
                  ...prev,
                  config: { ...prev.config, headers: next },
                }))
              }}
              placeholder="Basic {{BASIC_AUTH}}"
              className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent"
            />
            {canModifySelected && (
              <button
                type="button"
                onClick={() => {
                  const next = (draft.config.headers || []).filter((_, i) => i !== idx)
                  setDraft((prev) => ({
                    ...prev,
                    config: { ...prev.config, headers: next },
                  }))
                }}
                className="rounded p-1 text-ink-muted hover:text-status-err"
                title="Xoá header"
                aria-label="Xoá header"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
