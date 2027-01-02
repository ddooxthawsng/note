import toast from 'react-hot-toast'
import type { Editor } from '@tiptap/react'
import type { ContextMenuConfig } from '@/shared/store/uiStore'

interface Options {
  editor: Editor | null
  editable: boolean
  setEditorMenuCoords: React.Dispatch<React.SetStateAction<{ x: number; y: number; } | null>>
  setContextMenu: (menu: ContextMenuConfig | null) => void
}

export function editorClipboard({ editor, editable, setEditorMenuCoords, setContextMenu }: Options) {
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

  return { handleEditorContextMenu, handleCut, handleCopy, handlePaste }
}
