import { useState } from 'react'
import { Plus, Tag, X } from 'lucide-react'

interface FileTagsEditorProps {
  tags: string[]
  canEdit: boolean
  saving?: boolean
  onSaveTags: (nextTags: string[]) => Promise<void> | void
}

export default function FileTagsEditor({
  tags,
  canEdit,
  saving = false,
  onSaveTags,
}: FileTagsEditorProps) {
  const [draft, setDraft] = useState('')

  function handleAdd() {
    const clean = draft.trim().slice(0, 32)
    if (!clean) return
    if (tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setDraft('')
      return
    }
    if (tags.length >= 15) return
    setDraft('')
    void onSaveTags([...tags, clean])
  }

  function handleRemove(target: string) {
    void onSaveTags(tags.filter((t) => t !== target))
  }

  return (
    <div className="space-y-2 rounded-xl border border-line bg-rail p-3">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-ink">
        <span className="inline-flex items-center gap-1.5">
          <Tag size={12} className="text-accent-text" />
          <span>Nhãn ({tags.length}/15)</span>
        </span>
      </div>

      {tags.length === 0 ? (
        <p className="text-[11px] text-ink-muted">Chưa có nhãn nào.</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent-text"
            >
              <span>#{tag}</span>
              {canEdit && (
                <button
                  type="button"
                  disabled={saving}
                  aria-label={`Xóa nhãn ${tag}`}
                  onClick={() => handleRemove(tag)}
                  className="rounded-full p-0.5 hover:bg-accent/20 disabled:opacity-40"
                >
                  <X size={10} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {canEdit && tags.length < 15 && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            handleAdd()
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            value={draft}
            maxLength={32}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Thêm nhãn (Enter)..."
            className="min-h-[32px] flex-1 rounded-lg border border-line bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={!draft.trim() || saving}
            aria-label="Thêm nhãn"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body transition hover:border-accent/50 hover:text-accent-text disabled:opacity-40"
          >
            <Plus size={14} />
          </button>
        </form>
      )}
    </div>
  )
}
