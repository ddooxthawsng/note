import type { RowContextMenuState } from './StructuredHttpParamsEditor'
import {
  Copy,
  CopyPlus, ToggleLeft,
  Trash2
} from 'lucide-react'
import toast from 'react-hot-toast'
import { FloatingPopover } from '@/shared/ui'


interface Props {
  rowCtxMenu: RowContextMenuState
  setRowCtxMenu: React.Dispatch<React.SetStateAction<RowContextMenuState>>
  handleToggleRowEnabled: (section: "query" | "form" | "json" | "header", rowId: string) => void
  handleDuplicateRow: (section: "query" | "form" | "json" | "header", rowId: string) => void
  handleDeleteRow: (section: "query" | "form" | "json" | "header", rowId: string) => void
}

export function HttpRowMenu({
  rowCtxMenu,
  setRowCtxMenu,
  handleToggleRowEnabled,
  handleDuplicateRow,
  handleDeleteRow,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(rowCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setRowCtxMenu(null)
      }}
      point={rowCtxMenu ? { x: rowCtxMenu.x, y: rowCtxMenu.y } : null}
      className="w-48 select-none p-1.5"
      modal={false}
    >
      {rowCtxMenu && (
        <div className="flex flex-col gap-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              const { section, rowId } = rowCtxMenu
              setRowCtxMenu(null)
              handleToggleRowEnabled(section, rowId)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <ToggleLeft size={13} className="text-ink-muted" />
            <span>{rowCtxMenu.enabled ? 'Tắt dòng này' : 'Bật dòng này'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { section, rowId } = rowCtxMenu
              setRowCtxMenu(null)
              handleDuplicateRow(section, rowId)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <CopyPlus size={13} className="text-ink-muted" />
            <span>Nhân bản dòng</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const text = rowCtxMenu.section === 'header'
                ? `${rowCtxMenu.key}: ${rowCtxMenu.value}`
                : `${rowCtxMenu.key}=${rowCtxMenu.value}`
              setRowCtxMenu(null)
              void navigator.clipboard
                .writeText(text)
                .then(() => toast.success(`Đã copy "${text}"`))
                .catch(() => toast.error('Không copy được'))
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>
              Copy &quot;{rowCtxMenu.section === 'header' ? 'key: value' : 'key=value'}&quot;
            </span>
          </button>
          <div className="my-1 h-px bg-line dark:bg-gray-800" />
          <button
            type="button"
            onClick={() => {
              const { section, rowId } = rowCtxMenu
              setRowCtxMenu(null)
              handleDeleteRow(section, rowId)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
          >
            <Trash2 size={13} />
            <span>Xoá dòng</span>
          </button>
        </div>
      )}
    </FloatingPopover>
  )
}
