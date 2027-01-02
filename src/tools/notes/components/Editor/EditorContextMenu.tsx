import type { Editor } from '@tiptap/react'
import {
  FloatingPopover
} from '@/shared/ui'
import {
  Bold,
  Italic,
  Strikethrough, Search, Scissors,
  Copy,
  Clipboard,
  Sparkles,
  Wand2, Link2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'

interface Props {
  editorMenuCoords: { x: number; y: number; } | null
  setEditorMenuCoords: React.Dispatch<React.SetStateAction<{ x: number; y: number; } | null>>
  handleCut: () => Promise<void>
  editor: Editor
  handleCopy: () => Promise<void>
  handlePaste: () => Promise<void>
  openLinkEditor: () => void
  setFindText: React.Dispatch<React.SetStateAction<string>>
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>
  handleAiAssist: (action: "format" | "summarize") => Promise<void>
  aiLoading: boolean
}

export function EditorContextMenu({
  editorMenuCoords, setEditorMenuCoords, handleCut, editor, handleCopy, handlePaste,
  openLinkEditor, setFindText, setSearchOpen, handleAiAssist, aiLoading,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(editorMenuCoords)}
      point={editorMenuCoords ? { x: editorMenuCoords.x, y: editorMenuCoords.y } : null}
      onOpenChange={(open) => {
        if (!open) setEditorMenuCoords(null)
      }}
      className="w-52 select-none text-ink"
    >
      <div className="flex flex-col gap-0.5">
          <button
            onClick={handleCut}
            disabled={editor.state.selection.empty}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel disabled:opacity-40 disabled:pointer-events-none"
          >
            <div className="flex items-center gap-2">
              <Scissors size={15} />
              <span>Cut</span>
            </div>
            <span className="text-xs text-ink-muted">Ctrl+X</span>
          </button>
          <button
            onClick={handleCopy}
            disabled={editor.state.selection.empty}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel disabled:opacity-40 disabled:pointer-events-none"
          >
            <div className="flex items-center gap-2">
              <Copy size={15} />
              <span>Copy</span>
            </div>
            <span className="text-xs text-ink-muted">Ctrl+C</span>
          </button>
          <button
            onClick={handlePaste}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel"
          >
            <div className="flex items-center gap-2">
              <Clipboard size={15} />
              <span>Paste</span>
            </div>
            <span className="text-xs text-ink-muted">Ctrl+V</span>
          </button>

          <div className="my-1 border-t border-line" />

          <button
            onClick={() => {
              editor.chain().focus().toggleBold().run()
              setEditorMenuCoords(null)
            }}
            className={cn(
              "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel",
              editor.isActive('bold') && "bg-accent/10 text-accent-text hover:bg-accent/15"
            )}
          >
            <div className="flex items-center gap-2">
              <Bold size={15} />
              <span>Bold</span>
            </div>
            <span className="text-xs text-ink-muted">Ctrl+B</span>
          </button>
          <button
            onClick={() => {
              editor.chain().focus().toggleItalic().run()
              setEditorMenuCoords(null)
            }}
            className={cn(
              "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel",
              editor.isActive('italic') && "bg-accent/10 text-accent-text hover:bg-accent/15"
            )}
          >
            <div className="flex items-center gap-2">
              <Italic size={15} />
              <span>Italic</span>
            </div>
            <span className="text-xs text-ink-muted">Ctrl+I</span>
          </button>
          <button
            onClick={() => {
              editor.chain().focus().toggleStrike().run()
              setEditorMenuCoords(null)
            }}
            className={cn(
              "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel",
              editor.isActive('strike') && "bg-accent/10 text-accent-text hover:bg-accent/15"
            )}
          >
            <div className="flex items-center gap-2">
              <Strikethrough size={15} />
              <span>Strikethrough</span>
            </div>
            <span className="text-xs text-ink-muted"></span>
          </button>
          <button
            onClick={openLinkEditor}
            disabled={editor.isActive('copyBlock') || editor.isActive('codeBlock')}
            className={cn(
              "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel disabled:pointer-events-none disabled:opacity-40",
              editor.isActive('link') && "bg-accent/10 text-accent-text hover:bg-accent/15"
            )}
          >
            <div className="flex items-center gap-2">
              <Link2 size={15} />
              <span>Chèn / Sửa liên kết</span>
            </div>
            <span className="text-[10px] text-ink-muted">Ctrl+Shift+K</span>
          </button>

          <div className="my-1 border-t border-line" />

          <button
            onClick={() => {
              const { from, to } = editor.state.selection
              const selectedText = editor.state.doc.textBetween(from, to, ' ')
              if (selectedText && selectedText.trim()) {
                setFindText(selectedText)
              }
              setSearchOpen(true)
              setEditorMenuCoords(null)
            }}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel"
          >
            <div className="flex items-center gap-2">
              <Search size={15} />
              <span>Find & Replace</span>
            </div>
            <span className="text-xs text-ink-muted">Ctrl+F</span>
          </button>

          <div className="my-1 border-t border-line" />

          <button
            onClick={() => handleAiAssist('format')}
            disabled={aiLoading}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel"
          >
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="text-accent-text animate-pulse" />
              <span>AI Clean & Format</span>
            </div>
          </button>
          <button
            onClick={() => handleAiAssist('summarize')}
            disabled={aiLoading}
            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-body hover:bg-panel"
          >
            <div className="flex items-center gap-2">
              <Wand2 size={15} className="text-status-ok" />
              <span>AI Summarize</span>
            </div>
          </button>
      </div>
    </FloatingPopover>
  )
}
