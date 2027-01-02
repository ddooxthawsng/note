import { editorClipboard } from './editorClipboard'
import { EditorContextMenu } from './EditorContextMenu'
import { useEditorAi } from './useEditorAi'
import { useFindReplace } from './useFindReplace'
import { useEditorLinks } from './useEditorLinks'
import { EditorFindReplace } from './EditorFindReplace'
import { EditorLinkMenu } from './EditorLinkMenu'
import { EditorComparisonDialog } from './EditorComparisonDialog'
import { useEditor, EditorContent } from '@tiptap/react'
import { useEffect, useRef, useState } from 'react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import {
  Bold,
  Italic,
  Strikethrough,
  Heading1,
  Heading2,
  List,
  ListOrdered,
  Quote,
  Code2,
  Undo2,
  Redo2,
  Search, X, Sparkles,
  Wand2,
  Loader2,
  History,
  Highlighter,
  ListChecks,
  Paperclip,
  ClipboardCopy,
  Bot,
  Send,
  Link2, Unlink,
  Check
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { useUiStore } from '@/shared/store/uiStore'
import {
  autoLinkifyHtml,
  normalizeLinkUrl
} from '@/tools/notes/utils/noteLinks'
import type { NoteAttachment } from '@/tools/notes/types/note'
import { highlightColors, toChecklistHtml, EDITOR_EXTENSIONS, BUILD_EDITOR_EXTENSIONS, findLinkMarkRange } from './editorExtensions'

export { toChecklistHtml } from './editorExtensions'

interface Props {
  content: string
  contentVersion?: number
  onDocChange: () => void
  getHtmlRef?: React.MutableRefObject<(() => string) | null>
  editable?: boolean
  onUploadFiles?: (files: File[]) => Promise<NoteAttachment[] | void> | void
  uploading?: boolean
  enableBuildEnvTools?: boolean
}

function ToolbarButton({
  onClick,
  active,
  disabled,
  label,
  children,
}: {
  onClick?: () => void
  active?: boolean
  disabled?: boolean
  label: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        'rounded-md p-1.5 text-ink-body transition hover:bg-panel',
        active && 'bg-accent/10 text-accent-text',
        disabled && 'cursor-not-allowed opacity-40',
      )}
    >
      {children}
    </button>
  )
}

function extractClipboardFiles(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return []
  const seen = new Set<string>()
  const collected: File[] = []
  const addFile = (f: File | null) => {
    if (!f) return
    const key = `${f.name}:${f.size}:${f.type}`
    if (seen.has(key)) return
    seen.add(key)
    // Ensure pasted screenshots/images have a clean filename
    if (!f.name || f.name === 'image.png') {
      const ext = f.type.split('/')[1] || 'png'
      const named = new File([f], `pasted-${Date.now()}.${ext}`, { type: f.type || 'image/png' })
      collected.push(named)
    } else {
      collected.push(f)
    }
  }
  Array.from(clipboardData.files ?? []).forEach(addFile)
  Array.from(clipboardData.items ?? []).forEach((item) => {
    if (item.kind === 'file') addFile(item.getAsFile())
  })
  return collected
}

export default function TiptapEditor({
  content,
  contentVersion = 0,
  onDocChange,
  getHtmlRef,
  editable = true,
  onUploadFiles,
  uploading = false,
  enableBuildEnvTools = false,
}: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const uploadFiles = useRef(onUploadFiles)
  uploadFiles.current = onUploadFiles
  const onDocChangeRef = useRef(onDocChange)
  onDocChangeRef.current = onDocChange
  const editableRef = useRef(editable)
  editableRef.current = editable

  const setContextMenu = useUiStore((s) => s.setContextMenu)
  const [editorMenuCoords, setEditorMenuCoords] = useState<{ x: number; y: number } | null>(null)
  const [activeLink, setActiveLink] = useState<{
    href: string
    from: number
    to: number
    anchorEl: HTMLElement
  } | null>(null)
  const [activeLinkEditing, setActiveLinkEditing] = useState(false)
  const [activeLinkUrlInput, setActiveLinkUrlInput] = useState('')
  const initialHtmlRef = useRef<string | null>(null)
  if (initialHtmlRef.current === null) {
    initialHtmlRef.current = autoLinkifyHtml(content)
  }

  const editor = useEditor({
    extensions: enableBuildEnvTools ? BUILD_EDITOR_EXTENSIONS : EDITOR_EXTENSIONS,
    content: initialHtmlRef.current,
    editable,
    onUpdate: ({ transaction }) => {
      if (!transaction.docChanged) return
      setActiveLink(null)
      setActiveLinkEditing(false)
      onDocChangeRef.current()
    },
    editorProps: {
      attributes: {
        class: 'prose max-w-none focus:outline-none',
      },
      handleClick: (view, pos, event) => {
        const target = event.target as HTMLElement | null
        const anchor = target?.closest('a[href]') as HTMLAnchorElement | null
        if (!anchor || !view.dom.contains(anchor)) {
          setActiveLink(null)
          setActiveLinkEditing(false)
          return false
        }
        const href = normalizeLinkUrl(anchor.getAttribute('href') || '')
        if (!href) return false
        if (!editableRef.current || event.ctrlKey || event.metaKey) {
          if (/^https?:\/\//i.test(href)) {
            event.preventDefault()
            window.open(href, '_blank', 'noopener,noreferrer')
            return true
          }
          return false
        }
        event.preventDefault()
        const range = findLinkMarkRange(view.state, pos, href)
        setActiveLinkEditing(false)
        setActiveLinkUrlInput(href)
        setActiveLink({
          href,
          from: range?.from ?? pos,
          to: range?.to ?? pos,
          anchorEl: anchor,
        })
        return true
      },
      handleDrop: (view, event) => {
        if (!editableRef.current) return false
        const files = Array.from(event.dataTransfer?.files ?? [])
        if (!files.length || !uploadFiles.current) return false
        event.preventDefault()
        const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
        void insertUploadedMediaAt(files, coords?.pos ?? view.state.selection.from)
        return true
      },
      handlePaste: (view, event) => {
        if (!editableRef.current) return false
        const files = extractClipboardFiles(event.clipboardData)
        if (!files.length || !uploadFiles.current) return false
        event.preventDefault()
        void insertUploadedMediaAt(files, view.state.selection.from)
        return true
      },
    },
  })

  async function insertUploadedMediaAt(files: File[], pos?: number) {
    if (!uploadFiles.current) return
    const result = await uploadFiles.current(files)
    if (!editor || !Array.isArray(result) || result.length === 0) return
    const nodes = result.map((att) => ({
      type: 'telegramMedia',
      attrs: {
        attachmentId: att.id,
        fileKey: att.fileKey ?? '',
        fileName: att.fileName || att.manifest?.fileName || 'attachment',
        mimeType: att.mimeType || att.manifest?.mimeType || 'application/octet-stream',
        size: att.size ?? att.manifest?.size ?? 0,
        manifestJson: JSON.stringify({ fileKey: att.fileKey ?? '', url: att.url ?? '' }),
      },
    }))
    const targetPos = typeof pos === 'number' ? Math.min(pos, editor.state.doc.content.size) : editor.state.selection.from
    editor.chain().focus().insertContentAt(targetPos, nodes).run()
  }

  const {
    historyOpen, setHistoryOpen, aiLoading, handleAiAssist, aiPromptOpen, setAiPromptOpen,
    aiHistory, setAiHistory, handleCompareHistory, handleAiCustomPrompt, aiPromptText,
    setAiPromptText, comparisonData, setComparisonData, handleApplyAiEditor,
  } = useEditorAi({ editor, editable, setEditorMenuCoords })

  useEffect(() => {
    if (!getHtmlRef) return
    getHtmlRef.current = editor && !editor.isDestroyed ? () => editor.getHTML() : null
    return () => {
      getHtmlRef.current = null
    }
  }, [editor, getHtmlRef])

  // Sync editable state dynamically without emitting a synthetic update event
  const {
    setLinkPopoverOpen, openLinkEditor, linkPopoverOpen, applyToolbarLink, linkUrlInput,
    setLinkUrlInput, linkTextInput, setLinkTextInput, linkEditRange, removeToolbarLink,
    saveActiveLinkUrl, handleCopyActiveLink, removeActiveLink,
  } = useEditorLinks({
    editor, editable, setActiveLink, setActiveLinkEditing, setEditorMenuCoords, activeLink,
    activeLinkUrlInput,
  })

  const {
    setSearchOpen, searchOpen, setFindText, handleReplaceAll, findText, handleFindNext,
    replaceText, setReplaceText, handleReplace, currentIdx, matches,
  } = useFindReplace({ editor, editable })

  useEffect(() => {
    if (!editor) return
    if (editor.isEditable !== editable) {
      editor.setEditable(editable, false)
    }
    if (!editable) {
      setSearchOpen(false)
      setEditorMenuCoords(null)
      setLinkPopoverOpen(false)
      setActiveLink(null)
      setActiveLinkEditing(false)
    }
  }, [editor, editable])

  // Sync external content changes only when contentVersion explicitly increments
  useEffect(() => {
    if (!editor || contentVersion === 0) return
    const nextHtml = autoLinkifyHtml(content)
    const currentHtml = editor.getHTML()
    if (content !== currentHtml && nextHtml !== currentHtml) {
      const wasFocused = editor.isFocused
      const prevSel = wasFocused ? { from: editor.state.selection.from, to: editor.state.selection.to } : null
      editor.commands.setContent(nextHtml, false)
      setActiveLink(null)
      setActiveLinkEditing(false)
      if (prevSel) {
        try {
          const maxPos = editor.state.doc.content.size
          const from = Math.max(0, Math.min(prevSel.from, maxPos))
          const to = Math.max(from, Math.min(prevSel.to, maxPos))
          editor.commands.setTextSelection({ from, to })
        } catch {
          // Ignore selection restore errors if document shape changed drastically
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, contentVersion, editor])

  // Close editor context menu on click away
  useEffect(() => {
    if (!editorMenuCoords) return

    function handleClose() {
      setEditorMenuCoords(null)
    }

    document.addEventListener('click', handleClose)
    document.addEventListener('contextmenu', handleClose)
    return () => {
      document.removeEventListener('click', handleClose)
      document.removeEventListener('contextmenu', handleClose)
    }
  }, [editorMenuCoords])

  // Close history dropdown on click away
  useEffect(() => {
    if (!historyOpen) return
    function handleClose() {
      setHistoryOpen(false)
    }
    document.addEventListener('click', handleClose)
    return () => {
      document.removeEventListener('click', handleClose)
    }
  }, [historyOpen])

  if (!editor) return null

  const { handleEditorContextMenu, handleCut, handleCopy, handlePaste } = editorClipboard({ editor, editable, setEditorMenuCoords, setContextMenu })

  function handleHighlight(color: typeof highlightColors[number]) {
    if (!editor || !editable) return
    editor.chain().focus().toggleMark('highlightMark', { color }).run()
  }

  function handleChecklist() {
    if (!editor || !editable) return
    const { from, to } = editor.state.selection
    const selectedText = editor.state.doc.textBetween(from, to, '\n').trim()
    const lines = selectedText
      ? selectedText.split(/\n+/).map((line) => line.trim()).filter(Boolean)
      : ['Task item']
    const html = toChecklistHtml(lines)
    if (from !== to) {
      editor.chain().focus().insertContentAt({ from, to }, html).run()
    } else {
      editor.chain().focus().insertContent(html).run()
    }
  }

  function handleCopyBlock() {
    if (!editor || !editable) return
    const { from, to } = editor.state.selection
    const selectedText = editor.state.doc.textBetween(from, to, '\n').replace(/^\n+|\n+$/g, '')
    const contentNode = selectedText
      ? { type: 'copyBlock', content: [{ type: 'text', text: selectedText }] }
      : { type: 'copyBlock' }
    if (from !== to) {
      editor.chain().focus().insertContentAt({ from, to }, contentNode).run()
    } else {
      editor.chain().focus().insertContent(contentNode).run()
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!editor) return
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
      if (!editable) return
      e.preventDefault()
      openLinkEditor()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      if (searchOpen) {
        const findInput = document.getElementById('editor-find-input')
        if (findInput && document.activeElement === findInput) {
          setSearchOpen(false)
        } else if (findInput) {
          findInput.focus()
        }
      } else {
        const { from, to } = editor.state.selection
        const selectedText = editor.state.doc.textBetween(from, to, ' ')
        if (selectedText && selectedText.trim()) {
          setFindText(selectedText)
        }
        setSearchOpen(true)
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
      e.preventDefault()
      if (searchOpen) {
        const replaceInput = document.getElementById('editor-replace-input')
        if (replaceInput && document.activeElement === replaceInput) {
          setSearchOpen(false)
        } else if (replaceInput) {
          replaceInput.focus()
        }
      } else {
        const { from, to } = editor.state.selection
        const selectedText = editor.state.doc.textBetween(from, to, ' ')
        if (selectedText && selectedText.trim()) {
          setFindText(selectedText)
        }
        setSearchOpen(true)
      }
    }
  }

  return (
    <div className="flex flex-col" onKeyDown={handleKeyDown}>
      {editable && (
        <div className="sticky top-0 z-20 mb-3 flex flex-col border-b border-line bg-ground">
          <div className="flex flex-nowrap overflow-x-auto [scrollbar-width:none] sm:flex-wrap items-center gap-0.5 py-2">
            <ToolbarButton label="Bold" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
              <Bold size={18} />
            </ToolbarButton>
            <ToolbarButton label="Italic" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
              <Italic size={18} />
            </ToolbarButton>
            <ToolbarButton label="Strikethrough" active={editor.isActive('strike')} onClick={() => editor.chain().focus().toggleStrike().run()}>
              <Strikethrough size={18} />
            </ToolbarButton>
            <ToolbarButton label="Checklist" active={editor.isActive('checklistItem')} onClick={handleChecklist}>
              <ListChecks size={18} />
            </ToolbarButton>
            <ToolbarButton label="Khối Copy Nhanh" active={editor.isActive('copyBlock')} onClick={handleCopyBlock}>
              <ClipboardCopy size={18} />
            </ToolbarButton>
            <Popover
              modal={false}
              open={linkPopoverOpen}
              onOpenChange={(open) => {
                if (open) {
                  openLinkEditor()
                } else {
                  setLinkPopoverOpen(false)
                }
              }}
            >
              <PopoverTrigger asChild>
                <span className="inline-flex">
                  <ToolbarButton
                    label="Chèn / Sửa liên kết (Ctrl+Shift+K)"
                    active={linkPopoverOpen || editor.isActive('link')}
                    disabled={editor.isActive('copyBlock') || editor.isActive('codeBlock')}
                  >
                    <Link2 size={18} />
                  </ToolbarButton>
                </span>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 p-3 text-ink">
                <form onSubmit={applyToolbarLink} className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">Chèn / Sửa liên kết</span>
                    <span className="text-[10px] text-ink-muted">Ctrl+Shift+K</span>
                  </div>
                  <input
                    type="text"
                    autoFocus
                    value={linkUrlInput}
                    onChange={(e) => setLinkUrlInput(e.target.value)}
                    placeholder="https://example.com"
                    className="w-full rounded-md border border-line bg-ground px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent"
                  />
                  <input
                    type="text"
                    value={linkTextInput}
                    onChange={(e) => setLinkTextInput(e.target.value)}
                    placeholder="Văn bản hiển thị (tùy chọn)"
                    className="w-full rounded-md border border-line bg-ground px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent"
                  />
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    {Boolean(linkEditRange) || editor.isActive('link') ? (
                      <button
                        type="button"
                        onClick={removeToolbarLink}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-status-err transition hover:bg-status-err/10"
                      >
                        <Unlink size={13} /> Bỏ link
                      </button>
                    ) : (
                      <span />
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLinkPopoverOpen(false)}
                        className="rounded-md px-2.5 py-1 text-xs font-medium text-ink-muted transition hover:bg-rail hover:text-ink"
                      >
                        Hủy
                      </button>
                      <button
                        type="submit"
                        disabled={!linkUrlInput.trim()}
                        className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1 text-xs font-semibold text-white transition hover:bg-accent-hover disabled:opacity-40"
                      >
                        <Check size={13} /> Áp dụng
                      </button>
                    </div>
                  </div>
                </form>
              </PopoverContent>
            </Popover>
            {onUploadFiles && (
              <>
                <ToolbarButton
                  label="Upload attachment to Telegram"
                  active={uploading}
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  {uploading ? <Loader2 size={18} className="animate-spin" /> : <Paperclip size={18} />}
                </ToolbarButton>
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  className="sr-only"
                  onChange={(event) => {
                    const files = Array.from(event.currentTarget.files ?? [])
                    if (files.length) void insertUploadedMediaAt(files)
                    event.currentTarget.value = ''
                  }}
                />
              </>
            )}
            <span className="mx-1 h-5 w-px bg-line dark:bg-gray-850" />
            <div className="flex items-center gap-1 px-1" title="Highlight">
              <Highlighter size={16} className="text-ink-muted" />
              {highlightColors.map((colorKey) => (
                <button
                  key={colorKey}
                  type="button"
                  onClick={() => handleHighlight(colorKey)}
                  aria-label={`Highlight ${colorKey}`}
                  className={cn(
                    'h-4 w-4 rounded-full border border-white/70 transition hover:scale-110',
                    editor.isActive('highlightMark', { color: colorKey }) && 'ring-2 ring-accent ring-offset-1 dark:ring-offset-dark',
                  )}
                  data-highlight-swatch={colorKey}
                />
              ))}
            </div>
            <span className="mx-1 h-5 w-px bg-line dark:bg-gray-850" />
            <ToolbarButton label="Heading 1" active={editor.isActive('heading', { level: 1 })} onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>
              <Heading1 size={18} />
            </ToolbarButton>
            <ToolbarButton label="Heading 2" active={editor.isActive('heading', { level: 2 })} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
              <Heading2 size={18} />
            </ToolbarButton>
            <span className="mx-1 h-5 w-px bg-line dark:bg-gray-850" />
            <ToolbarButton label="Bullet list" active={editor.isActive('bulletList')} onClick={() => editor.chain().focus().toggleBulletList().run()}>
              <List size={18} />
            </ToolbarButton>
            <ToolbarButton label="Ordered list" active={editor.isActive('orderedList')} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
              <ListOrdered size={18} />
            </ToolbarButton>
            <ToolbarButton label="Quote" active={editor.isActive('blockquote')} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
              <Quote size={18} />
            </ToolbarButton>
            <ToolbarButton label="Code block" active={editor.isActive('codeBlock')} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
              <Code2 size={18} />
            </ToolbarButton>
            <span className="mx-1 h-5 w-px bg-line dark:bg-gray-850" />
            <ToolbarButton label="Undo" onClick={() => editor.chain().focus().undo().run()}>
              <Undo2 size={18} />
            </ToolbarButton>
            <ToolbarButton label="Redo" onClick={() => editor.chain().focus().redo().run()}>
              <Redo2 size={18} />
            </ToolbarButton>
            <span className="mx-1 h-5 w-px bg-line dark:bg-gray-850" />
            <ToolbarButton
              label="Find & Replace"
              active={searchOpen}
              onClick={() => {
                if (!searchOpen) {
                  const { from, to } = editor.state.selection
                  const selectedText = editor.state.doc.textBetween(from, to, ' ')
                  if (selectedText && selectedText.trim()) {
                    setFindText(selectedText)
                  }
                }
                setSearchOpen(!searchOpen)
              }}
            >
              <Search size={18} />
            </ToolbarButton>

            {/* AI features */}
            <span className="mx-1 h-5 w-px bg-line dark:bg-gray-850" />
            <ToolbarButton
              label="AI Assist (Clean & Format)"
              active={aiLoading}
              onClick={() => handleAiAssist('format')}
            >
              {aiLoading ? <Loader2 size={18} className="animate-spin text-accent-text" /> : <Sparkles size={18} className="text-accent-text" />}
            </ToolbarButton>
            <ToolbarButton
              label="AI Summarize"
              active={aiLoading}
              onClick={() => handleAiAssist('summarize')}
            >
              <Wand2 size={18} className="text-status-ok" />
            </ToolbarButton>
            <ToolbarButton
              label="Hỏi AI viết / sửa ghi chú"
              active={aiPromptOpen}
              onClick={() => setAiPromptOpen((prev) => !prev)}
            >
              <Bot size={18} className="text-accent-text" />
            </ToolbarButton>

            {/* AI History Popover */}
            {aiHistory.length > 0 && (
              <Popover modal={false} open={historyOpen} onOpenChange={setHistoryOpen}>
                <PopoverTrigger asChild>
                  <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
                    <ToolbarButton
                      label="AI History"
                      active={historyOpen}
                      onClick={() => setHistoryOpen((prev) => !prev)}
                    >
                      <History size={18} className="text-accent-text" />
                    </ToolbarButton>
                  </span>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-2 select-none text-ink">
                  <div className="mb-1.5 flex items-center justify-between px-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">AI History ({aiHistory.length}/10)</span>
                    <button
                      type="button"
                      onClick={() => { setAiHistory([]); setHistoryOpen(false) }}
                      className="text-[10px] font-semibold text-status-err hover:underline"
                    >
                      Clear All
                    </button>
                  </div>
                  <div className="flex max-h-48 flex-col gap-1 overflow-y-auto pr-0.5">
                    {aiHistory.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded border border-line bg-rail p-1.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-[9px] font-semibold text-ink-muted">
                            {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                          </div>
                          <div className="truncate font-mono text-[10px] text-ink-body">
                            {item.content.replace(/<[^>]*>/g, '')}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              handleCompareHistory(item.content)
                              setHistoryOpen(false)
                            }}
                            className="rounded bg-accent/10 px-1.5 py-0.5 text-[9px] font-semibold text-accent-text hover:bg-accent/20"
                          >
                            Compare
                          </button>
                          <button
                            type="button"
                            onClick={() => setAiHistory((prev) => prev.filter((h) => h.id !== item.id))}
                            className="rounded p-0.5 text-ink-muted transition hover:bg-status-err/15 hover:text-status-err"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}
          </div>

          {/* Inline AI Custom Prompt Panel */}
          {aiPromptOpen && (
            <form
              onSubmit={(e) => void handleAiCustomPrompt(e)}
              className="flex flex-wrap items-center gap-2 border-t border-line py-2 animate-slide-down"
            >
              <Bot size={16} className="shrink-0 text-accent-text" />
              <input
                type="text"
                autoFocus
                value={aiPromptText}
                disabled={aiLoading}
                onChange={(e) => setAiPromptText(e.target.value)}
                placeholder="Hỏi AI (VD: Viết tiếp, Dịch tiếng Anh, Tạo checklist công việc...)"
                className="min-w-[200px] flex-1 rounded-md border border-line bg-ground px-2.5 py-1.5 text-sm outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={aiLoading || !aiPromptText.trim()}
                className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
              >
                {aiLoading ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                <span>Chạy AI</span>
              </button>
              <button
                type="button"
                onClick={() => setAiPromptOpen(false)}
                className="rounded-md p-1 text-ink-muted hover:bg-panel hover:text-ink"
              >
                <X size={14} />
              </button>
            </form>
          )}

          {/* Find & Replace Panel */}
          {searchOpen && (
            <EditorFindReplace
              handleReplaceAll={handleReplaceAll}
              findText={findText}
              setFindText={setFindText}
              handleFindNext={handleFindNext}
              replaceText={replaceText}
              setReplaceText={setReplaceText}
              handleReplace={handleReplace}
              currentIdx={currentIdx}
              matches={matches}
              setSearchOpen={setSearchOpen}
            />
          )}
        </div>
      )}
      <div onContextMenu={handleEditorContextMenu} className="relative min-h-[300px]">
        <EditorContent editor={editor} />
      </div>

      <EditorContextMenu
        editorMenuCoords={editorMenuCoords}
        setEditorMenuCoords={setEditorMenuCoords}
        handleCut={handleCut}
        editor={editor}
        handleCopy={handleCopy}
        handlePaste={handlePaste}
        openLinkEditor={openLinkEditor}
        setFindText={setFindText}
        setSearchOpen={setSearchOpen}
        handleAiAssist={handleAiAssist}
        aiLoading={aiLoading}
      />

      <EditorLinkMenu
        activeLink={activeLink}
        editable={editable}
        setActiveLink={setActiveLink}
        setActiveLinkEditing={setActiveLinkEditing}
        activeLinkEditing={activeLinkEditing}
        saveActiveLinkUrl={saveActiveLinkUrl}
        activeLinkUrlInput={activeLinkUrlInput}
        setActiveLinkUrlInput={setActiveLinkUrlInput}
        handleCopyActiveLink={handleCopyActiveLink}
        removeActiveLink={removeActiveLink}
      />

      {/* Comparison Modal Overlay */}
      <EditorComparisonDialog
        comparisonData={comparisonData}
        setComparisonData={setComparisonData}
        handleApplyAiEditor={handleApplyAiEditor}
      />
    </div>
  )
}
