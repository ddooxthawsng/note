import { useEditor, EditorContent } from '@tiptap/react'
import { Mark, Node, mergeAttributes } from '@tiptap/react'
import type { EditorState } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { useEffect, useRef, useState } from 'react'
import { escapeHtml } from '@/shared/utils/format'
import { sanitizeRichHtml } from '@/shared/utils/sanitizeHtml'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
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
  Search,
  RefreshCw,
  X,
  Scissors,
  Copy,
  Clipboard,
  Sparkles,
  Wand2,
  Loader2,
  History,
  Highlighter,
  ListChecks,
  Paperclip,
  ClipboardCopy,
  Bot,
  Send,
  Link2,
  ExternalLink,
  Edit3,
  Unlink,
  Check,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import toast from 'react-hot-toast'
import { useUiStore } from '@/shared/store/uiStore'
import { askAiCustomNote, askGeminiToFormat, askGeminiToSummarize } from '@/shared/utils/ai'
import { CopyBlockNode, CopyNumberMark, TelegramMediaNode } from '@/tools/notes/components/Editor/EditorNodes'
import { LinkMark } from '@/tools/notes/components/Editor/LinkMark'
import {
  autoLinkifyHtml,
  normalizeLinkUrl,
  truncateLinkLabel,
} from '@/tools/notes/utils/noteLinks'
import type { NoteAttachment } from '@/tools/notes/types/note'

const highlightColors = ['red', 'amber', 'teal', 'blue', 'purple'] as const

const HighlightMark = Mark.create({
  name: 'highlightMark',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => {
          const className = element.getAttribute('class') || ''
          return highlightColors.find((c) => className.split(/\s+/).includes(c)) || null
        },
        renderHTML: (attributes) => attributes.color ? { class: attributes.color } : {},
      },
    }
  },
  parseHTML() {
    return [{ tag: 'mark' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes(HTMLAttributes), 0]
  },
})

const ChecklistItem = Node.create({
  name: 'checklistItem',
  group: 'block',
  content: 'inline*',
  defining: true,
  addAttributes() {
    return {
      checked: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-checked') === 'true',
        renderHTML: (attributes) => ({ 'data-checked': attributes.checked ? 'true' : 'false' }),
      },
    }
  },
  parseHTML() {
    return [{ tag: '[data-type="check-item"]' }]
  },
  renderHTML({ node, HTMLAttributes }) {
    const inputAttrs: Record<string, string> = { type: 'checkbox' }
    if (node.attrs.checked) inputAttrs.checked = 'checked'
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': 'check-item', class: 'check-item' }),
      ['label', { class: 'check-item-label' }, ['input', inputAttrs], ['span', 0]],
    ]
  },
})

export function toChecklistHtml(lines: string[]) {
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<div data-type="check-item" data-checked="false"><label class="check-item-label"><input type="checkbox"><span>${escapeHtml(line)}</span></label></div>`)
    .join('')
}

const EDITOR_EXTENSIONS = [
  StarterKit,
  LinkMark,
  HighlightMark,
  ChecklistItem,
  TelegramMediaNode,
  CopyBlockNode.configure({ enableEnvTools: false }),
  CopyNumberMark,
  Placeholder.configure({ placeholder: 'Start writing…' }),
]

const BUILD_EDITOR_EXTENSIONS = [
  StarterKit,
  LinkMark,
  HighlightMark,
  ChecklistItem,
  TelegramMediaNode,
  CopyBlockNode.configure({ enableEnvTools: true }),
  CopyNumberMark,
  Placeholder.configure({ placeholder: 'Nhập template build hoặc dán lệnh…' }),
]

function findLinkMarkRange(
  state: EditorState,
  pos: number,
  href?: string,
): { from: number; to: number; href: string } | null {
  const linkType = state.schema.marks.link
  if (!linkType) return null
  const safePos = Math.max(0, Math.min(pos, state.doc.content.size))
  const $pos = state.doc.resolve(safePos)
  const parent = $pos.parent
  const parentStart = $pos.start()

  const runs: Array<{ from: number; to: number; href: string }> = []
  let cursor = parentStart
  parent.forEach((child) => {
    const childFrom = cursor
    const childTo = cursor + child.nodeSize
    cursor = childTo
    if (!child.isText) return
    const mark = child.marks.find(
      (m) => m.type === linkType && (!href || m.attrs.href === href),
    )
    if (!mark) return
    const markHref = typeof mark.attrs.href === 'string' ? mark.attrs.href : ''
    const prev = runs[runs.length - 1]
    if (prev && prev.to === childFrom && prev.href === markHref) {
      prev.to = childTo
    } else {
      runs.push({ from: childFrom, to: childTo, href: markHref })
    }
  })

  return (
    runs.find((r) => safePos >= r.from && safePos <= r.to) ??
    runs.find((r) => safePos + 1 >= r.from && safePos <= r.to + 1) ??
    null
  )
}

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
  const [searchOpen, setSearchOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiPromptOpen, setAiPromptOpen] = useState(false)
  const [aiPromptText, setAiPromptText] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const uploadFiles = useRef(onUploadFiles)
  uploadFiles.current = onUploadFiles
  const onDocChangeRef = useRef(onDocChange)
  onDocChangeRef.current = onDocChange
  const editableRef = useRef(editable)
  editableRef.current = editable

  interface HistoryItem {
    id: string
    content: string
    timestamp: number
  }
  const [aiHistory, setAiHistory] = useState<HistoryItem[]>([])
  const [comparisonData, setComparisonData] = useState<{
    oldText: string
    newText: string
    isSelectionOnly: boolean
    from?: number
    to?: number
  } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)

  const setContextMenu = useUiStore((s) => s.setContextMenu)
  const [editorMenuCoords, setEditorMenuCoords] = useState<{ x: number; y: number } | null>(null)
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false)
  const [linkUrlInput, setLinkUrlInput] = useState('')
  const [linkTextInput, setLinkTextInput] = useState('')
  const [linkEditRange, setLinkEditRange] = useState<{ from: number; to: number } | null>(null)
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

  useEffect(() => {
    if (!getHtmlRef) return
    getHtmlRef.current = editor && !editor.isDestroyed ? () => editor.getHTML() : null
    return () => {
      getHtmlRef.current = null
    }
  }, [editor, getHtmlRef])

  // Sync editable state dynamically without emitting a synthetic update event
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

  // Auto-focus find input when search bar opens
  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => {
        const findInput = document.getElementById('editor-find-input')
        if (findInput) (findInput as HTMLInputElement).focus()
      }, 50)
    }
  }, [searchOpen])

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

  const findMatches = (find: string): { from: number; to: number }[] => {
    if (!find || !editor) return []
    const matches: { from: number; to: number }[] = []
    try {
      const regex = new RegExp(find.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'g')
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text) {
          let match
          while ((match = regex.exec(node.text)) !== null) {
            const start = pos + match.index
            const end = start + match[0].length
            matches.push({ from: start, to: end })
          }
        }
      })
    } catch {
      // ignore invalid regex
    }
    return matches
  }

  const matches = searchOpen && findText ? findMatches(findText) : []
  const currentIdx = editor
    ? matches.findIndex((m) => m.from === editor.state.selection.from && m.to === editor.state.selection.to)
    : -1

  async function handleCut() {
    if (!editor || !editable) return
    const { from, to } = editor.state.selection
    const text = editor.state.doc.textBetween(from, to, ' ')
    if (text) {
      try {
        await navigator.clipboard.writeText(text)
        editor.chain().focus().deleteSelection().run()
        toast.success('Cut selection')
      } catch {
        toast.error('Cut failed')
      }
    }
    setEditorMenuCoords(null)
  }

  async function handleCopy() {
    if (!editor) return
    const { from, to } = editor.state.selection
    const text = editor.state.doc.textBetween(from, to, ' ')
    if (text) {
      try {
        await navigator.clipboard.writeText(text)
        toast.success('Copied selection')
      } catch {
        toast.error('Copy failed')
      }
    }
    setEditorMenuCoords(null)
  }

  async function handlePaste() {
    if (!editor || !editable) return
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        editor.chain().focus().insertContent(text).run()
      }
    } catch {
      toast.error('Clipboard permission denied')
    }
    setEditorMenuCoords(null)
  }

  function handleEditorContextMenu(e: React.MouseEvent) {
    if (!editable) return
    e.preventDefault()
    e.stopPropagation()
    
    // Close global context menu
    setContextMenu(null)

    // Position menu at cursor
    const menuWidth = 200
    const menuHeight = 280
    let posX = e.clientX
    let posY = e.clientY

    if (posX + menuWidth > window.innerWidth) {
      posX = window.innerWidth - menuWidth - 10
    }
    if (posY + menuHeight > window.innerHeight) {
      posY = window.innerHeight - menuHeight - 10
    }

    setEditorMenuCoords({ x: Math.max(10, posX), y: Math.max(10, posY) })
  }

  function handleReplace(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!editor || !editable || !findText) return

    const { state, view } = editor
    const { selection } = state
    const currentMatches = findMatches(findText)

    if (currentMatches.length === 0) {
      toast.error('No matches found')
      return
    }

    const selectedText = state.doc.textBetween(selection.from, selection.to, ' ')
    const isCurrentMatch = selectedText === findText

    if (isCurrentMatch) {
      const tr = state.tr
      tr.replaceWith(selection.from, selection.to, state.schema.text(replaceText))
      view.dispatch(tr)

      const newMatches = findMatches(findText)
      if (newMatches.length > 0) {
        const nextPos = selection.from + replaceText.length
        const nextMatch = newMatches.find((m) => m.from >= nextPos) || newMatches[0]
        editor.commands.setTextSelection({ from: nextMatch.from, to: nextMatch.to })
      } else {
        toast.success('Replaced! No more matches found.')
      }
    } else {
      const nextMatch = currentMatches.find((m) => m.from >= selection.from) || currentMatches[0]
      editor.commands.setTextSelection({ from: nextMatch.from, to: nextMatch.to })
    }
  }

  function handleFindNext(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!editor || !findText) return
    const currentMatches = findMatches(findText)
    if (currentMatches.length === 0) {
      toast.error('No matches found')
      return
    }
    const { selection } = editor.state
    const nextMatch = currentMatches.find((m) => m.from > selection.from) || currentMatches[0]
    editor.commands.setTextSelection({ from: nextMatch.from, to: nextMatch.to })
  }

  function handleReplaceAll(e: React.FormEvent) {
    e.preventDefault()
    if (!editor || !editable || !findText) return
    const { state, view } = editor
    const { tr } = state
    const currentMatches = findMatches(findText)

    if (currentMatches.length === 0) {
      toast.error('No matches found')
      return
    }

    for (let i = currentMatches.length - 1; i >= 0; i--) {
      const { from, to } = currentMatches[i]
      tr.replaceWith(from, to, state.schema.text(replaceText))
    }

    if (tr.docChanged) {
      view.dispatch(tr)
      toast.success(`Successfully replaced ${currentMatches.length} occurrences!`)
      setFindText('')
      setReplaceText('')
      setSearchOpen(false)
    }
  }

  async function handleAiAssist(action: 'format' | 'summarize') {
    if (!editor || !editable) return
    const { from, to } = editor.state.selection
    const hasSelection = from !== to
    const contentToProcess = hasSelection
      ? editor.state.doc.textBetween(from, to, ' ')
      : editor.getHTML()
    const plain = editor.state.doc.textBetween(
      hasSelection ? from : 0,
      hasSelection ? to : editor.state.doc.content.size,
      ' ',
    ).trim()
    if (!plain) {
      toast.error('Ghi chú đang trống. Hãy nhập nội dung hoặc dùng "Hỏi AI" để tạo mới.')
      return
    }

    setAiLoading(true)
    setEditorMenuCoords(null)
    const toastId = toast.loading('AI is processing your request...')
    try {
      let result = ''
      if (action === 'format') {
        result = await askGeminiToFormat(contentToProcess)
      } else {
        result = await askGeminiToSummarize(contentToProcess)
      }

      setComparisonData({
        oldText: contentToProcess,
        newText: result,
        isSelectionOnly: hasSelection,
        from: hasSelection ? from : undefined,
        to: hasSelection ? to : undefined,
      })
      toast.success('AI generation complete. Review changes to apply.', { id: toastId })
    } catch (err) {
      toast.error((err as Error).message, { id: toastId })
    } finally {
      setAiLoading(false)
    }
  }

  async function handleAiCustomPrompt(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!editor || !editable) return
    const instruction = aiPromptText.trim()
    if (!instruction) {
      toast.error('Nhập yêu cầu cho AI (VD: Viết tiếp, Dịch sang tiếng Anh, Tạo checklist...)')
      return
    }
    setAiLoading(true)
    setEditorMenuCoords(null)
    const toastId = toast.loading('AI đang xử lý ghi chú...')
    try {
      const { from, to } = editor.state.selection
      const hasSelection = from !== to
      const contentToProcess = hasSelection
        ? editor.state.doc.textBetween(from, to, ' ')
        : editor.getHTML()
      const plainFull = editor.getText().trim()
      const result = await askAiCustomNote(instruction, plainFull || hasSelection ? contentToProcess : '')

      setComparisonData({
        oldText: plainFull || hasSelection ? contentToProcess : '(Ghi chú trống)',
        newText: result,
        isSelectionOnly: hasSelection,
        from: hasSelection ? from : undefined,
        to: hasSelection ? to : undefined,
      })
      setAiPromptOpen(false)
      setAiPromptText('')
      toast.success('AI hoàn tất. Kiểm tra và nhấn Apply để áp dụng.', { id: toastId })
    } catch (err) {
      toast.error((err as Error).message, { id: toastId })
    } finally {
      setAiLoading(false)
    }
  }

  function handleApplyAiEditor(newText: string, isSelectionOnly: boolean, from?: number, to?: number) {
    if (!editor) return
    const currentFullContent = editor.getHTML()
    const newItem: HistoryItem = {
      id: Math.random().toString(36).substring(2) + Date.now().toString(),
      content: currentFullContent,
      timestamp: Date.now(),
    }
    setAiHistory((prev) => [newItem, ...prev].slice(0, 10))

    if (isSelectionOnly && typeof from === 'number' && typeof to === 'number') {
      editor.chain().focus().insertContentAt({ from, to }, newText).run()
    } else {
      editor.commands.setContent(newText, true)
    }
    setComparisonData(null)
    toast.success('Applied AI changes!')
  }

  function handleCompareHistory(historyContent: string) {
    if (!editor) return
    setComparisonData({
      oldText: editor.getHTML(),
      newText: historyContent,
      isSelectionOnly: false,
    })
  }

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

  function openLinkEditor() {
    if (!editor || !editable || editor.isActive('copyBlock') || editor.isActive('codeBlock')) return
    const { from, to, empty } = editor.state.selection
    const existing = findLinkMarkRange(editor.state, from)
    if (existing && (empty || (from >= existing.from && to <= existing.to))) {
      setLinkUrlInput(existing.href)
      setLinkTextInput(editor.state.doc.textBetween(existing.from, existing.to, ' '))
      setLinkEditRange({ from: existing.from, to: existing.to })
    } else {
      setLinkUrlInput('')
      setLinkTextInput(empty ? '' : editor.state.doc.textBetween(from, to, ' '))
      setLinkEditRange(empty ? null : { from, to })
    }
    setActiveLink(null)
    setActiveLinkEditing(false)
    setEditorMenuCoords(null)
    setLinkPopoverOpen(true)
  }

  function applyToolbarLink(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!editor || !editable) return
    const normalized = normalizeLinkUrl(linkUrlInput)
    if (!normalized) {
      toast.error('URL không hợp lệ (hỗ trợ http, https, mailto)')
      return
    }
    const linkType = editor.state.schema.marks.link
    if (!linkType) return
    const isExternal = /^https?:\/\//i.test(normalized)
    const attrs = {
      href: normalized,
      target: isExternal ? '_blank' : null,
      rel: isExternal ? 'noopener noreferrer' : null,
    }
    const displayText = linkTextInput.trim()

    if (linkEditRange && linkEditRange.to > linkEditRange.from) {
      const currentText = editor.state.doc.textBetween(linkEditRange.from, linkEditRange.to, ' ')
      if (!displayText || displayText === currentText) {
        editor.chain().focus().setTextSelection(linkEditRange).setNoteLink(normalized).run()
      } else {
        const node = editor.state.schema.text(displayText, [linkType.create(attrs)])
        editor.view.dispatch(editor.state.tr.replaceWith(linkEditRange.from, linkEditRange.to, node))
        editor.commands.focus()
      }
    } else {
      const label = displayText || normalized
      const node = editor.state.schema.text(label, [linkType.create(attrs)])
      editor.view.dispatch(editor.state.tr.replaceSelectionWith(node, false))
      editor.commands.focus()
    }

    setLinkPopoverOpen(false)
    setLinkUrlInput('')
    setLinkTextInput('')
    setLinkEditRange(null)
  }

  function removeToolbarLink() {
    if (!editor || !editable) return
    if (linkEditRange && linkEditRange.to > linkEditRange.from) {
      editor.chain().focus().setTextSelection(linkEditRange).unsetNoteLink().run()
    } else {
      editor.chain().focus().unsetNoteLink().run()
    }
    setLinkPopoverOpen(false)
    setLinkUrlInput('')
    setLinkTextInput('')
    setLinkEditRange(null)
  }

  function saveActiveLinkUrl(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!editor || !editable || !activeLink) return
    const normalized = normalizeLinkUrl(activeLinkUrlInput)
    if (!normalized) {
      toast.error('URL không hợp lệ (hỗ trợ http, https, mailto)')
      return
    }
    if (activeLink.to > activeLink.from) {
      editor.chain().focus().setTextSelection({ from: activeLink.from, to: activeLink.to }).setNoteLink(normalized).run()
    } else {
      editor.chain().focus().setNoteLink(normalized).run()
    }
    setActiveLinkEditing(false)
    setActiveLink(null)
  }

  function removeActiveLink() {
    if (!editor || !editable || !activeLink) return
    if (activeLink.to > activeLink.from) {
      editor.chain().focus().setTextSelection({ from: activeLink.from, to: activeLink.to }).unsetNoteLink().run()
    } else {
      editor.chain().focus().unsetNoteLink().run()
    }
    setActiveLinkEditing(false)
    setActiveLink(null)
  }

  async function handleCopyActiveLink() {
    if (!activeLink) return
    try {
      await navigator.clipboard.writeText(activeLink.href)
      toast.success('Đã copy liên kết')
    } catch {
      toast.error('Không thể copy liên kết')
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
          )}
        </div>
      )}
      <div onContextMenu={handleEditorContextMenu} className="relative min-h-[300px]">
        <EditorContent editor={editor} />
      </div>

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

      <FloatingPopover
        modal={false}
        open={Boolean(activeLink && editable)}
        anchorEl={activeLink?.anchorEl ?? null}
        onOpenChange={(open) => {
          if (!open) {
            setActiveLink(null)
            setActiveLinkEditing(false)
          }
        }}
        sideOffset={6}
        className="max-w-[340px] p-2 text-ink"
      >
        {activeLink && (
          activeLinkEditing ? (
            <form onSubmit={saveActiveLinkUrl} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={activeLinkUrlInput}
                onChange={(e) => setActiveLinkUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setActiveLinkEditing(false)
                  }
                }}
                placeholder="https://example.com"
                className="min-w-[180px] flex-1 rounded-md border border-line bg-ground px-2 py-1 text-xs text-ink outline-none focus:border-accent"
              />
              <button
                type="submit"
                aria-label="Lưu liên kết"
                className="rounded-md bg-accent p-1.5 text-white transition hover:bg-accent-hover"
              >
                <Check size={13} />
              </button>
              <button
                type="button"
                aria-label="Hủy"
                onClick={() => setActiveLinkEditing(false)}
                className="rounded-md p-1.5 text-ink-muted transition hover:bg-rail hover:text-ink"
              >
                <X size={13} />
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-1">
              <span
                title={activeLink.href}
                className="max-w-[180px] truncate px-1.5 font-mono text-[11px] text-ink-muted"
              >
                {truncateLinkLabel(activeLink.href, 40)}
              </span>
              <span className="mx-0.5 h-4 w-px bg-line" />
              <button
                type="button"
                onClick={() => {
                  window.open(activeLink.href, '_blank', 'noopener,noreferrer')
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/10"
              >
                <ExternalLink size={12} /> Mở
              </button>
              <button
                type="button"
                onClick={() => void handleCopyActiveLink()}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-body transition hover:bg-rail"
              >
                <Copy size={12} /> Copy
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveLinkUrlInput(activeLink.href)
                  setActiveLinkEditing(true)
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-body transition hover:bg-rail"
              >
                <Edit3 size={12} /> Sửa
              </button>
              <button
                type="button"
                onClick={removeActiveLink}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-status-err transition hover:bg-status-err/10"
              >
                <Unlink size={12} /> Bỏ link
              </button>
            </div>
          )
        )}
      </FloatingPopover>

      {/* Comparison Modal Overlay */}
      <Dialog
        open={Boolean(comparisonData)}
        onOpenChange={(open) => {
          if (!open) setComparisonData(null)
        }}
      >
        <DialogContent size="4xl" hideCloseButton className="h-[80dvh] max-h-[85dvh] p-4 sm:p-6">
          <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
            <DialogTitle className="flex items-center gap-1.5 text-lg font-medium text-ink">
              <Sparkles size={20} className="text-accent-text" /> Compare AI Changes
            </DialogTitle>
            <button
              type="button"
              onClick={() => setComparisonData(null)}
              className="rounded-full p-1 text-ink-muted hover:bg-panel"
            >
              <X size={20} />
            </button>
          </div>

          {comparisonData && (
            <>
              <div className="mb-5 flex min-h-0 flex-1 flex-col gap-4 overflow-hidden sm:flex-row">
                {/* Before Column */}
                <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-line bg-rail p-4">
                  <span className="mb-2 select-none text-[10px] font-bold uppercase tracking-wider text-ink-muted">Before (Original)</span>
                  <div className="flex-1 overflow-y-auto pr-1">
                    {comparisonData.isSelectionOnly ? (
                      <div className="whitespace-pre-wrap break-all font-mono text-sm text-ink-body">
                        {comparisonData.oldText}
                      </div>
                    ) : (
                      <div
                        className="prose max-w-none break-words pr-1 text-xs text-ink-body dark:prose-invert"
                        dangerouslySetInnerHTML={{
                          __html: sanitizeRichHtml(comparisonData.oldText || '<p class="italic text-ink-muted/50">Empty document</p>'),
                        }}
                      />
                    )}
                  </div>
                </div>

                {/* After Column */}
                <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-accent/20 bg-accent/5 p-4">
                  <span className="mb-2 select-none text-[10px] font-bold uppercase tracking-wider text-accent-text">After (AI Proposal)</span>
                  <div className="flex-1 overflow-y-auto pr-1">
                    {comparisonData.isSelectionOnly ? (
                      <div className="whitespace-pre-wrap break-all font-mono text-sm font-semibold text-ink-body">
                        {comparisonData.newText}
                      </div>
                    ) : (
                      <div
                        className="prose max-w-none break-words pr-1 text-xs font-semibold text-ink-body dark:prose-invert"
                        dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(comparisonData.newText) }}
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3 border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setComparisonData(null)}
                  className="rounded-lg bg-panel px-4 py-2 text-sm font-semibold text-ink-body transition hover:bg-active"
                >
                  Discard Suggestion
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyAiEditor(comparisonData.newText, comparisonData.isSelectionOnly, comparisonData.from, comparisonData.to)}
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white shadow-md transition hover:bg-accent-hover active:scale-95"
                >
                  Apply Changes
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
