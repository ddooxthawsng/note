import type { PersonalCtxMenuState } from './PodEnvManagerTab'
import {
  Check,
  Copy, MoreHorizontal, Plus, Search, X
} from 'lucide-react'
import toast from 'react-hot-toast'

interface Props {
  search: string
  setSearch: React.Dispatch<React.SetStateAction<string>>
  personalKeyDraft: string
  setPersonalKeyDraft: React.Dispatch<React.SetStateAction<string>>
  personalValDraft: string
  setPersonalValDraft: React.Dispatch<React.SetStateAction<string>>
  handleAddPersonalVar: () => void
  visiblePersonalEntries: [string, string][]
  setPersonalCtxMenu: React.Dispatch<React.SetStateAction<PersonalCtxMenuState | null>>
  editingPersonalKey: string | null
  editingPersonalVal: string
  setEditingPersonalVal: React.Dispatch<React.SetStateAction<string>>
  onPersonalEnvVarsChange: (next: Record<string, string>) => void
  personalEnvVars: Record<string, string>
  setEditingPersonalKey: React.Dispatch<React.SetStateAction<string | null>>
  handleCopy: (text: string, id: string, label: string) => Promise<void>
  copiedKey: string | null
}

export function PersonalVariables({
  search, setSearch, personalKeyDraft, setPersonalKeyDraft, personalValDraft,
  setPersonalValDraft, handleAddPersonalVar, visiblePersonalEntries, setPersonalCtxMenu,
  editingPersonalKey, editingPersonalVal, setEditingPersonalVal, onPersonalEnvVarsChange,
  personalEnvVars, setEditingPersonalKey, handleCopy, copiedKey,
}: Props) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-2xl border border-line bg-panel p-3 shadow-sm">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            Biến cá nhân (Lưu cục bộ trên trình duyệt)
          </h3>
          <p className="text-[11px] text-ink-muted">
            Ưu tiên cao hơn biến dùng chung. Chuột phải vào biến để sửa, copy hoặc xoá.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm biến cá nhân..."
            className="h-8 w-full rounded-lg border border-line bg-ground pl-8 pr-7 text-xs outline-none focus:border-accent"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
              aria-label="Xoá tìm kiếm"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-1 gap-2 rounded-xl border border-line bg-ground p-2.5 sm:grid-cols-12">
        <input
          type="text"
          value={personalKeyDraft}
          onChange={(e) => setPersonalKeyDraft(e.target.value.toUpperCase())}
          placeholder="TEN_BIEN (VD: PROJECT_ID)"
          className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent sm:col-span-4"
        />
        <input
          type="text"
          value={personalValDraft}
          onChange={(e) => setPersonalValDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleAddPersonalVar()
          }}
          placeholder="Giá trị biến..."
          className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent sm:col-span-6"
        />
        <button
          type="button"
          onClick={handleAddPersonalVar}
          className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-white hover:bg-accent-hover sm:col-span-2"
        >
          <Plus size={13} /> Lưu biến
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {visiblePersonalEntries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-8 text-center text-xs text-ink-muted">
            Chưa có biến cá nhân nào. Thêm nhanh ở ô phía trên để chèn bằng{' '}
            <code className="font-mono">{'{{TEN_BIEN}}'}</code>.
          </div>
        ) : (
          visiblePersonalEntries.map(([k, v]) => (
            <div
              key={k}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setPersonalCtxMenu({
                  envKey: k,
                  value: v,
                  x: e.clientX,
                  y: e.clientY,
                  align: 'start',
                })
              }}
              className="group/row flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-ground p-2.5 text-xs transition hover:border-accent/40"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-ink">
                    {`{{${k}}}`}
                  </span>
                </div>
                {editingPersonalKey === k ? (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={editingPersonalVal}
                      onChange={(e) => setEditingPersonalVal(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          onPersonalEnvVarsChange({ ...personalEnvVars, [k]: editingPersonalVal })
                          setEditingPersonalKey(null)
                          toast.success(`Đã cập nhật {{${k}}}`)
                        }
                        if (e.key === 'Escape') setEditingPersonalKey(null)
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-accent bg-panel px-2 py-1 font-mono text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        onPersonalEnvVarsChange({ ...personalEnvVars, [k]: editingPersonalVal })
                        setEditingPersonalKey(null)
                        toast.success(`Đã cập nhật {{${k}}}`)
                      }}
                      className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      Lưu
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPersonalKey(null)}
                      className="rounded-lg border border-line px-2 py-1 text-[11px] text-ink-muted"
                    >
                      Huỷ
                    </button>
                  </div>
                ) : (
                  <p className="mt-0.5 truncate font-mono text-[11.5px] text-ink-muted">
                    {v || '(rỗng)'}
                  </p>
                )}
              </div>
              {editingPersonalKey !== k && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleCopy(`{{${k}}}`, `pk-${k}`, `{{${k}}}`)}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-panel px-2 font-mono text-[10.5px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
                    title={`Copy {{${k}}}`}
                  >
                    {copiedKey === `pk-${k}` ? (
                      <Check size={11} className="text-emerald-500" />
                    ) : (
                      <Copy size={11} />
                    )}
                    <span>{`{{KEY}}`}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      const rect = e.currentTarget.getBoundingClientRect()
                      setPersonalCtxMenu({
                        envKey: k,
                        value: v,
                        x: rect.right,
                        y: rect.bottom + 4,
                        align: 'end',
                      })
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted opacity-100 transition hover:border-line hover:bg-panel hover:text-ink lg:opacity-0 lg:group-hover/row:opacity-100 lg:focus-visible:opacity-100"
                    title="Tuỳ chọn biến"
                    aria-label="Tuỳ chọn biến"
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}
