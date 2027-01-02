import type { Editor } from '@tiptap/react'
import { useState } from 'react'
import toast from 'react-hot-toast'
import { askAiCustomNote, askGeminiToFormat, askGeminiToSummarize } from '@/shared/utils/ai'

interface Options {
  editor: Editor | null
  editable: boolean
  setEditorMenuCoords: React.Dispatch<React.SetStateAction<{ x: number; y: number; } | null>>
}

export function useEditorAi({ editor, editable, setEditorMenuCoords }: Options) {
  const [aiLoading, setAiLoading] = useState(false)
  const [aiPromptOpen, setAiPromptOpen] = useState(false)
  const [aiPromptText, setAiPromptText] = useState('')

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

  return {
    historyOpen, setHistoryOpen, aiLoading, handleAiAssist, aiPromptOpen, setAiPromptOpen,
    aiHistory, setAiHistory, handleCompareHistory, handleAiCustomPrompt, aiPromptText,
    setAiPromptText, comparisonData, setComparisonData, handleApplyAiEditor,
  }
}
