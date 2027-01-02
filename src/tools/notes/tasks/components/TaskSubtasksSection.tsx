import { useState } from 'react'
import { Check, CheckSquare, Plus, X } from 'lucide-react'
import { Button, Input } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { TaskSubtask } from '@/tools/notes/tasks/types/task'
import { getSubtaskProgress } from '@/tools/notes/tasks/utils/taskHelpers'

interface TaskSubtasksSectionProps {
  subtasks: TaskSubtask[]
  onChange: (next: TaskSubtask[]) => void
}

export default function TaskSubtasksSection({ subtasks, onChange }: TaskSubtasksSectionProps) {
  const [newTitle, setNewTitle] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')

  const progress = getSubtaskProgress(subtasks)

  function handleAdd() {
    const clean = newTitle.trim().slice(0, 300)
    if (!clean || subtasks.length >= 50) return
    onChange([...subtasks, { id: crypto.randomUUID(), title: clean, done: false }])
    setNewTitle('')
  }

  function handleSaveEdit(id: string) {
    const clean = editingTitle.trim().slice(0, 300)
    if (clean) {
      onChange(subtasks.map((s) => (s.id === id ? { ...s, title: clean } : s)))
    }
    setEditingId(null)
    setEditingTitle('')
  }

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label className="flex items-center gap-1 text-[11px] font-semibold uppercase text-ink-muted">
          <CheckSquare size={11} /> Checklist con
        </label>
        {progress.total > 0 && (
          <span className="font-mono text-[11px] tabular-nums text-ink-muted">
            {progress.done}/{progress.total} ({progress.pct}%)
          </span>
        )}
      </div>

      {progress.total > 0 && (
        <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{ width: `${progress.pct}%` }}
          />
        </div>
      )}

      <div className="space-y-1.5">
        {subtasks.map((st) => (
          <div
            key={st.id}
            className="flex items-center gap-2 rounded-lg border border-line bg-ground px-2.5 py-1.5"
          >
            <input
              type="checkbox"
              checked={st.done}
              onChange={() =>
                onChange(
                  subtasks.map((item) =>
                    item.id === st.id ? { ...item, done: !item.done } : item,
                  ),
                )
              }
              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[oklch(var(--accent-lch))]"
            />
            {editingId === st.id ? (
              <div className="flex flex-1 items-center gap-1">
                <input
                  autoFocus
                  value={editingTitle}
                  onChange={(e) => setEditingTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveEdit(st.id)
                    if (e.key === 'Escape') setEditingId(null)
                  }}
                  className="flex-1 rounded border border-accent bg-panel px-2 py-0.5 text-xs text-ink outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleSaveEdit(st.id)}
                  className="rounded p-1 text-accent-text hover:bg-accent-soft"
                  aria-label="Lưu mục con"
                >
                  <Check size={12} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setEditingId(st.id)
                  setEditingTitle(st.title)
                }}
                className={cn(
                  'flex-1 truncate text-left text-xs',
                  st.done ? 'text-ink-muted line-through' : 'text-ink',
                )}
              >
                {st.title}
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange(subtasks.filter((item) => item.id !== st.id))}
              className="rounded p-0.5 text-ink-muted hover:text-status-err"
              aria-label="Xóa mục con"
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <Input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleAdd()
            }
          }}
          placeholder="Thêm bước nhỏ (Enter)..."
          className="h-8 flex-1 bg-ground text-xs"
        />
        <Button type="button" variant="outline" size="sm" onClick={handleAdd} disabled={!newTitle.trim()}>
          <Plus size={13} />
        </Button>
      </div>
    </div>
  )
}
