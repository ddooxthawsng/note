import { useMemo, useState } from 'react'
import { Check, Minus, Pencil, Plus, Variable, X } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  incrementNumericString,
  sanitizeEnvKey,
  type NoteEnvVar,
} from '@/tools/build/buildNoteParser'
import { cn } from '@/shared/utils/cn'

interface BuildEnvSidebarProps {
  envVars: NoteEnvVar[]
  canEdit: boolean
  onUpdateValue: (key: string, nextValue: string) => void
  onRenameKey: (oldKey: string, newKey: string) => void
  onClose?: () => void
}

function EnvRow({
  item,
  canEdit,
  onUpdateValue,
  onRenameKey,
}: {
  item: NoteEnvVar
  canEdit: boolean
  onUpdateValue: (key: string, nextValue: string) => void
  onRenameKey: (oldKey: string, newKey: string) => void
}) {
  const [draftValue, setDraftValue] = useState(item.value)
  const [prevValue, setPrevValue] = useState(item.value)
  const [editingKey, setEditingKey] = useState(false)
  const [draftKey, setDraftKey] = useState(item.key)

  if (prevValue !== item.value) {
    setPrevValue(item.value)
    setDraftValue(item.value)
  }

  function commitValue(nextRaw: string) {
    if (nextRaw === item.value) return
    onUpdateValue(item.key, nextRaw)
  }

  function stepValue(delta: number) {
    if (!canEdit) return
    const next = incrementNumericString(item.value, delta)
    if (next === null) return
    setDraftValue(next)
    onUpdateValue(item.key, next)
  }

  function commitKey() {
    const sanitized = sanitizeEnvKey(draftKey)
    setEditingKey(false)
    if (!sanitized) {
      setDraftKey(item.key)
      toast.error('Tên biến không hợp lệ')
      return
    }
    if (sanitized !== item.key) {
      onRenameKey(item.key, sanitized)
    }
    setDraftKey(sanitized)
  }

  return (
    <div className="rounded-lg border border-hairline/80 bg-canvas p-2.5 shadow-sm dark:border-gray-800 dark:bg-dark">
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        {editingKey ? (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <input
              type="text"
              autoFocus
              value={draftKey}
              onChange={(e) => setDraftKey(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitKey()
                if (e.key === 'Escape') {
                  setDraftKey(item.key)
                  setEditingKey(false)
                }
              }}
              onBlur={commitKey}
              className="min-w-0 flex-1 rounded border border-primary/50 bg-canvas-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink outline-none dark:bg-dark-elevated dark:text-gray-100"
            />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={commitKey}
              className="rounded p-0.5 text-success hover:bg-success/10"
              title="Lưu tên biến"
            >
              <Check size={12} />
            </button>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            {item.env && (
              <span
                className={cn(
                  'shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide',
                  item.env === 'sit'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
                )}
              >
                {item.env}
              </span>
            )}
            <span className="truncate font-mono text-[11px] font-semibold text-ink dark:text-gray-100" title={item.key}>
              {item.key}
            </span>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setDraftKey(item.key)
                  setEditingKey(true)
                }}
                className="shrink-0 rounded p-0.5 text-ink-muted hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
                title="Đổi tên biến (data-env-key)"
              >
                <Pencil size={10} />
              </button>
            )}
          </div>
        )}
        <span
          className="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary"
          title={`Xuất hiện ${item.occurrences} vị trí trong template — sửa 1 lần tự đồng bộ tất cả`}
        >
          ×{item.occurrences}
        </span>
      </div>

      <div className="flex items-center gap-1">
        {item.prefix && (
          <span className="max-w-[72px] shrink-0 truncate font-mono text-[11px] text-ink-muted" title={item.prefix}>
            {item.prefix}
          </span>
        )}
        <input
          type="text"
          value={draftValue}
          readOnly={!canEdit}
          onChange={(e) => setDraftValue(e.target.value)}
          onBlur={() => commitValue(draftValue)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              setDraftValue(item.value)
              e.currentTarget.blur()
            }
          }}
          className={cn(
            'min-w-0 flex-1 rounded-md border border-hairline bg-canvas-soft px-2 py-1 font-mono text-xs font-semibold text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
            !canEdit && 'cursor-default opacity-80',
          )}
        />
        {canEdit && item.isNumeric && (
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => stepValue(-1)}
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-hairline bg-canvas-soft text-ink-muted transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated"
              title="Giảm 1"
            >
              <Minus size={11} />
            </button>
            <button
              type="button"
              onClick={() => stepValue(1)}
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-primary/30 bg-primary/10 text-primary transition hover:bg-primary hover:text-white"
              title="Tăng 1"
            >
              <Plus size={11} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function BuildEnvSidebar({
  envVars,
  canEdit,
  onUpdateValue,
  onRenameKey,
  onClose,
}: BuildEnvSidebarProps) {
  const groups = useMemo(() => {
    const map = new Map<string, NoteEnvVar[]>()
    for (const item of envVars) {
      const title = item.blockTitle || `Block ${item.blockIndex + 1}`
      const list = map.get(title) ?? []
      list.push(item)
      map.set(title, list)
    }
    return Array.from(map.entries())
  }, [envVars])

  return (
    <aside className="flex w-full max-h-64 shrink-0 flex-col border-t border-hairline bg-canvas-soft/60 dark:border-gray-800 dark:bg-dark-elevated/60 lg:max-h-none lg:w-80 lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between gap-2 border-b border-hairline px-3.5 py-2.5 dark:border-gray-800">
        <div className="flex min-w-0 items-center gap-1.5">
          <Variable size={15} className="shrink-0 text-primary" />
          <h3 className="truncate text-xs font-semibold uppercase tracking-wider text-ink dark:text-gray-100">
            Env / Biến ({envVars.length})
          </h3>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
            title="Ẩn bảng Env"
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        <p className="text-[11px] leading-snug text-ink-muted">
          Tự động lấy từ các ô bôi đen <code className="rounded bg-primary/10 px-1 text-primary">#</code> trong template. Sửa tại đây sẽ cập nhật đồng bộ tất cả vị trí trùng biến.
        </p>

        {groups.map(([groupTitle, items]) => (
          <div key={groupTitle} className="space-y-1.5">
            <p className="truncate px-0.5 text-[10px] font-bold uppercase tracking-wider text-ink-muted" title={groupTitle}>
              {groupTitle}
            </p>
            {items.map((item) => (
              <EnvRow
                key={item.key}
                item={item}
                canEdit={canEdit}
                onUpdateValue={onUpdateValue}
                onRenameKey={onRenameKey}
              />
            ))}
          </div>
        ))}
      </div>
    </aside>
  )
}
