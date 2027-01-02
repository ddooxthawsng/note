import {
  RefreshCw,
  X
} from 'lucide-react'


interface Props {
  handleReplaceAll: (e: React.FormEvent) => void
  findText: string
  setFindText: React.Dispatch<React.SetStateAction<string>>
  handleFindNext: (e?: React.FormEvent) => void
  replaceText: string
  setReplaceText: React.Dispatch<React.SetStateAction<string>>
  handleReplace: (e?: React.FormEvent) => void
  currentIdx: number
  matches: { from: number; to: number; }[]
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>
}

export function EditorFindReplace({
  handleReplaceAll,
  findText,
  setFindText,
  handleFindNext,
  replaceText,
  setReplaceText,
  handleReplace,
  currentIdx,
  matches,
  setSearchOpen,
}: Props) {
  return (
    <form onSubmit={handleReplaceAll} className="flex flex-wrap items-center gap-3 border-t border-line py-2.5 animate-slide-down">
      <div className="flex flex-1 min-w-[200px] items-center gap-2">
        <input
          id="editor-find-input"
          type="text"
          value={findText}
          onChange={(e) => setFindText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleFindNext()
            }
          }}
          placeholder="Find text..."
          className="w-full rounded-md border border-line bg-ground px-2.5 py-1 text-sm outline-none focus:border-accent"
        />
      </div>
      <div className="flex flex-1 min-w-[200px] items-center gap-2">
        <input
          id="editor-replace-input"
          type="text"
          value={replaceText}
          onChange={(e) => setReplaceText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              handleReplace()
            }
          }}
          placeholder="Replace with..."
          className="w-full rounded-md border border-line bg-ground px-2.5 py-1 text-sm outline-none focus:border-accent"
        />
      </div>
      <div className="flex items-center gap-2">
        {findText && (
          <span className="text-xs text-ink-muted font-medium mr-1 select-none">
            {currentIdx >= 0 ? `${currentIdx + 1} of ${matches.length}` : `${matches.length} matches`}
          </span>
        )}
        <button
          type="button"
          onClick={() => handleFindNext()}
          disabled={!findText || matches.length === 0}
          className="flex items-center gap-1 rounded-md border border-line bg-ground px-2.5 py-1 text-xs font-semibold text-ink-body transition hover:bg-panel active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
        >
          Find Next
        </button>
        <button
          type="button"
          onClick={() => handleReplace()}
          disabled={!findText || matches.length === 0}
          className="flex items-center gap-1 rounded-md border border-line bg-ground px-2.5 py-1 text-xs font-semibold text-ink-body transition hover:bg-panel active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
        >
          Replace
        </button>
        <button
          type="submit"
          disabled={!findText || matches.length === 0}
          className="flex items-center gap-1 rounded-md bg-accent px-3 py-1 text-xs font-semibold text-white transition hover:bg-accent-hover active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
        >
          <RefreshCw size={12} /> Replace All
        </button>
        <button
          type="button"
          onClick={() => {
            setSearchOpen(false)
            setFindText('')
            setReplaceText('')
          }}
          className="rounded-md p-1 text-ink-muted hover:bg-panel hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>
    </form>
  )
}
