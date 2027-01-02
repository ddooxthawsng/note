import {
  Plus, Trash2
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  makeParamRowId, parseJsonObjectRows, type HttpBodyEditorMode,
  type JsonKeyValueRow,
  type JsonValueType,
  type KeyValueParamRow
} from '../httpParamsCodec'
import { JSON_TYPE_OPTIONS } from './httpEditorSnapshot'
import type { EditorSnapshot } from './httpEditorSnapshot'


interface Props {
  hideLabel: boolean
  activeBodyCount: number
  handleSwitchBodyMode: (nextMode: HttpBodyEditorMode) => void
  snap: EditorSnapshot
  commit: (updater: (prev: EditorSnapshot) => EditorSnapshot) => void
  openRowContextMenu: (e: React.MouseEvent, section: "query" | "form" | "json" | "header", row: { id: string; key: string; value: string; enabled: boolean; }) => void
  trackFocus: (el: HTMLInputElement | HTMLTextAreaElement | null, setter: (nextVal: string) => void) => void
  handleDeleteRow: (section: "query" | "form" | "json" | "header", rowId: string) => void
}

export function HttpBodyEditor({
  hideLabel,
  activeBodyCount,
  handleSwitchBodyMode,
  snap,
  commit,
  openRowContextMenu,
  trackFocus,
  handleDeleteRow,
}: Props) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {!hideLabel && (
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
              Body Params
            </span>
          )}
          {!hideLabel && activeBodyCount > 0 && (
            <span className="rounded bg-sky-500/15 px-1.5 py-0 font-mono text-[10px] font-bold text-sky-700 dark:text-sky-300">
              {activeBodyCount}
            </span>
          )}
          <div className="inline-flex rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
            {(
              [
                { id: 'none', label: 'Không' },
                { id: 'form', label: 'Form KV' },
                { id: 'json-kv', label: 'JSON KV' },
                { id: 'raw', label: 'Raw' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSwitchBodyMode(m.id)}
                className={cn(
                  'rounded-md px-2 py-0.5 font-semibold transition',
                  snap.bodyMode === m.id
                    ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {snap.bodyMode === 'form' && (
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                formBodyRows: [
                  ...prev.formBodyRows,
                  { id: makeParamRowId(), key: '', value: '', enabled: true },
                ],
              }))
            }
            className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body hover:border-accent/50 hover:text-accent-text"
          >
            <Plus size={11} /> Thêm Body Param
          </button>
        )}
        {snap.bodyMode === 'json-kv' && (
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                jsonBodyRows: [
                  ...prev.jsonBodyRows,
                  { id: makeParamRowId(), key: '', value: '', valueType: 'string', enabled: true },
                ],
              }))
            }
            className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body hover:border-accent/50 hover:text-accent-text"
          >
            <Plus size={11} /> Thêm trường JSON
          </button>
        )}
        {snap.bodyMode === 'raw' && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const parsed = parseJsonObjectRows(snap.rawBodyText)
                if (!parsed.ok) {
                  toast.error('Body Raw không phải JSON Object ({...}) hợp lệ.')
                  return
                }
                commit((prev) => ({
                  ...prev,
                  bodyMode: 'json-kv',
                  jsonBodyRows: parsed.rows,
                }))
              }}
              className="rounded-md border border-line bg-ground px-2 py-0.5 text-[10px] font-semibold text-ink-body hover:border-accent/50 hover:text-accent-text"
            >
              → JSON KV
            </button>
            <button
              type="button"
              onClick={() => {
                const raw = snap.rawBodyText.trim()
                if (!raw) return
                try {
                  commit((prev) => ({
                    ...prev,
                    rawBodyText: JSON.stringify(JSON.parse(raw), null, 2),
                  }))
                  toast.success('Đã format JSON!')
                } catch {
                  toast.error('Body không phải JSON hợp lệ.')
                }
              }}
              className="rounded-md border border-line bg-ground px-2 py-0.5 text-[10px] font-semibold text-ink-muted hover:text-accent-text"
            >
              Format JSON
            </button>
          </div>
        )}
      </div>

      {snap.bodyMode === 'none' && !hideLabel && (
        <p className="px-0.5 text-[11px] text-ink-muted">
          Request không gửi Body. Chọn <strong>Form KV</strong> hoặc <strong>JSON KV</strong> nếu cần truyền param trong body.
        </p>
      )}

      {snap.bodyMode === 'form' && (
        <div className="space-y-1">
          {snap.formBodyRows.map((row) => {
            const updateRow = (patch: Partial<KeyValueParamRow>) =>
              commit((prev) => ({
                ...prev,
                formBodyRows: prev.formBodyRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              }))
            return (
              <div
                key={row.id}
                onContextMenu={(e) => openRowContextMenu(e, 'form', row)}
                className="grid grid-cols-12 items-center gap-1.5"
              >
                <div className="col-span-5 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-sky-600"
                  />
                  <input
                    type="text"
                    value={row.key}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                    onChange={(e) => updateRow({ key: e.target.value })}
                    placeholder="Key (vd: grant_type, audience)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500',
                      !row.enabled && 'opacity-50 line-through',
                    )}
                  />
                </div>
                <div className="col-span-7 flex items-center gap-1">
                  <input
                    type="text"
                    value={row.value}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ value: v }))}
                    onChange={(e) => updateRow({ value: e.target.value })}
                    placeholder="Value (vd: client_credentials, GDTCK)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500',
                      !row.enabled && 'opacity-50',
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteRow('form', row.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-status-err/10 hover:text-status-err"
                    title="Xoá body param"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {snap.bodyMode === 'json-kv' && (
        <div className="space-y-1">
          {snap.jsonBodyRows.map((row) => {
            const updateRow = (patch: Partial<JsonKeyValueRow>) =>
              commit((prev) => ({
                ...prev,
                jsonBodyRows: prev.jsonBodyRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              }))
            return (
              <div
                key={row.id}
                onContextMenu={(e) => openRowContextMenu(e, 'json', row)}
                className="grid grid-cols-12 items-center gap-1.5"
              >
                <div className="col-span-4 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-sky-600"
                  />
                  <input
                    type="text"
                    value={row.key}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                    onChange={(e) => updateRow({ key: e.target.value })}
                    placeholder="Field key"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500',
                      !row.enabled && 'opacity-50 line-through',
                    )}
                  />
                </div>
                <div className="col-span-3">
                  <CustomSelect
                    size="sm"
                    ariaLabel="Kiểu dữ liệu JSON"
                    value={row.valueType}
                    onChange={(v) => {
                      const nextType = v as JsonValueType
                      updateRow({
                        valueType: nextType,
                        value:
                          nextType === 'boolean'
                            ? 'true'
                            : nextType === 'null'
                              ? 'null'
                              : row.value === 'null'
                                ? ''
                                : row.value,
                      })
                    }}
                    options={JSON_TYPE_OPTIONS}
                    className="w-full"
                  />
                </div>
                <div className="col-span-5 flex items-center gap-1">
                  {row.valueType === 'boolean' ? (
                    <div className="min-w-0 flex-1">
                      <CustomSelect
                        size="sm"
                        ariaLabel="Giá trị boolean"
                        value={row.value.toLowerCase() === 'false' ? 'false' : 'true'}
                        onChange={(v) => updateRow({ value: v })}
                        options={[
                          { value: 'true', label: 'true' },
                          { value: 'false', label: 'false' },
                        ]}
                        className="w-full"
                      />
                    </div>
                  ) : row.valueType === 'null' ? (
                    <span className="flex-1 rounded-lg border border-dashed border-line bg-ground px-2 py-1 font-mono text-[11px] italic text-ink-muted">
                      null
                    </span>
                  ) : (
                    <input
                      type="text"
                      value={row.value}
                      onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ value: v }))}
                      onChange={(e) => updateRow({ value: e.target.value })}
                      placeholder={
                        row.valueType === 'number'
                          ? '2026'
                          : row.valueType === 'json'
                            ? '[1,2] hoặc {"a":1}'
                            : 'Giá trị'
                      }
                      className={cn(
                        'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500',
                        !row.enabled && 'opacity-50',
                      )}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteRow('json', row.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-status-err/10 hover:text-status-err"
                    title="Xoá trường JSON"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {snap.bodyMode === 'raw' && (
        <textarea
          rows={5}
          value={snap.rawBodyText}
          onFocus={(e) =>
            trackFocus(e.currentTarget, (v) => commit((prev) => ({ ...prev, rawBodyText: v })))
          }
          onChange={(e) => commit((prev) => ({ ...prev, rawBodyText: e.target.value }))}
          placeholder='{"key": "value"}'
          className="w-full rounded-lg border border-line bg-[#0d1117] p-2.5 font-mono text-xs text-gray-100 placeholder:text-gray-500 outline-none focus:border-accent"
        />
      )}
    </div>
  )
}
