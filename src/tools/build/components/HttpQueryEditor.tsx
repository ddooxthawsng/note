import {
  Plus, Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { makeParamRowId, type KeyValueParamRow } from '../httpParamsCodec'
import type { EditorSnapshot } from './httpEditorSnapshot'


interface Props {
  compactHeader: boolean
  commit: (updater: (prev: EditorSnapshot) => EditorSnapshot) => void
  snap: EditorSnapshot
  openRowContextMenu: (e: React.MouseEvent, section: "query" | "form" | "json" | "header", row: { id: string; key: string; value: string; enabled: boolean; }) => void
  trackFocus: (el: HTMLInputElement | HTMLTextAreaElement | null, setter: (nextVal: string) => void) => void
  handleDeleteRow: (section: "query" | "form" | "json" | "header", rowId: string) => void
}

export function HttpQueryEditor({
  compactHeader,
  commit,
  snap,
  openRowContextMenu,
  trackFocus,
  handleDeleteRow,
}: Props) {
  return (
    <div className="space-y-1.5">
      {!compactHeader ? null : (
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] text-ink-muted">Query Params trên URL (<code className="font-mono">?key=value</code>)</span>
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                queryRows: [
                  ...prev.queryRows,
                  { id: makeParamRowId(), key: '', value: '', enabled: true },
                ],
              }))
            }
            className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
          >
            <Plus size={11} /> Thêm Param
          </button>
        </div>
      )}
      {snap.queryRows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[11px] text-ink-muted">
          Chưa có query param — bấm <strong>+ Thêm Param</strong> để thêm <code className="font-mono">?key=value</code>.
        </p>
      ) : (
        <div className="space-y-1">
          {snap.queryRows.map((row) => {
            const updateRow = (patch: Partial<KeyValueParamRow>) =>
              commit((prev) => ({
                ...prev,
                queryRows: prev.queryRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              }))
            return (
              <div
                key={row.id}
                onContextMenu={(e) => openRowContextMenu(e, 'query', row)}
                className="grid grid-cols-12 items-center gap-1.5"
              >
                <div className="col-span-5 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-600"
                    title={row.enabled ? 'Bỏ tick để tạm tắt param này' : 'Tick để bật param này'}
                  />
                  <input
                    type="text"
                    value={row.key}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                    onChange={(e) => updateRow({ key: e.target.value })}
                    placeholder="Key (vd: year)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-accent',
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
                    placeholder="Value (vd: 2026, {{VAR}})"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-accent',
                      !row.enabled && 'opacity-50',
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteRow('query', row.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-status-err/10 hover:text-status-err"
                    title="Xoá param"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
