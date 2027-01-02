import {
  Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type KeyValueParamRow
} from '../httpParamsCodec'
import type { EditorSnapshot } from './httpEditorSnapshot'


interface Props {
  snap: EditorSnapshot
  commit: (updater: (prev: EditorSnapshot) => EditorSnapshot) => void
  openRowContextMenu: (e: React.MouseEvent, section: "query" | "form" | "json" | "header", row: { id: string; key: string; value: string; enabled: boolean; }) => void
  trackFocus: (el: HTMLInputElement | HTMLTextAreaElement | null, setter: (nextVal: string) => void) => void
  handleDeleteRow: (section: "query" | "form" | "json" | "header", rowId: string) => void
}

export function HttpHeadersEditor({
  snap,
  commit,
  openRowContextMenu,
  trackFocus,
  handleDeleteRow,
}: Props) {
  return (
    <div className="space-y-1">
      {snap.headerRows.map((row) => {
        const updateRow = (patch: Partial<KeyValueParamRow>) =>
          commit((prev) => ({
            ...prev,
            headerRows: prev.headerRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
          }))
        return (
          <div
            key={row.id}
            onContextMenu={(e) => openRowContextMenu(e, 'header', row)}
            className="grid grid-cols-12 items-center gap-1.5"
          >
            <div className="col-span-5 flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={row.enabled}
                onChange={(e) => updateRow({ enabled: e.target.checked })}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
              />
              <input
                type="text"
                value={row.key}
                onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                onChange={(e) => updateRow({ key: e.target.value })}
                placeholder="Header Key"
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
                placeholder="Header Value"
                className={cn(
                  'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11.5px] outline-none focus:border-accent',
                  !row.enabled && 'opacity-50',
                )}
              />
              <button
                type="button"
                onClick={() => handleDeleteRow('header', row.id)}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-status-err/10 hover:text-status-err"
                title="Xoá header"
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
