import type { Editor } from '@tiptap/react'
import { useState } from 'react'
import toast from 'react-hot-toast'
import {
  normalizeLinkUrl
} from '@/tools/notes/utils/noteLinks'
import { findLinkMarkRange } from './editorExtensions'

interface Options {
  editor: Editor | null
  editable: boolean
  setActiveLink: React.Dispatch<React.SetStateAction<{ href: string; from: number; to: number; anchorEl: HTMLElement; } | null>>
  setActiveLinkEditing: React.Dispatch<React.SetStateAction<boolean>>
  setEditorMenuCoords: React.Dispatch<React.SetStateAction<{ x: number; y: number; } | null>>
  activeLink: { href: string; from: number; to: number; anchorEl: HTMLElement; } | null
  activeLinkUrlInput: string
}

export function useEditorLinks({
  editor, editable, setActiveLink, setActiveLinkEditing, setEditorMenuCoords, activeLink,
  activeLinkUrlInput,
}: Options) {
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false)
  const [linkUrlInput, setLinkUrlInput] = useState('')
  const [linkTextInput, setLinkTextInput] = useState('')
  const [linkEditRange, setLinkEditRange] = useState<{ from: number; to: number } | null>(null)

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

  return {
    setLinkPopoverOpen, openLinkEditor, linkPopoverOpen, applyToolbarLink, linkUrlInput,
    setLinkUrlInput, linkTextInput, setLinkTextInput, linkEditRange, removeToolbarLink,
    saveActiveLinkUrl, handleCopyActiveLink, removeActiveLink,
  }
}
