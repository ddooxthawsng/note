import type { Editor } from '@tiptap/react'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'

interface Options {
  editor: Editor | null
  editable: boolean
}

export function useFindReplace({ editor, editable }: Options) {
  const [searchOpen, setSearchOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')

  // Auto-focus find input when search bar opens
  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => {
        const findInput = document.getElementById('editor-find-input')
        if (findInput) (findInput as HTMLInputElement).focus()
      }, 50)
    }
  }, [searchOpen])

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

  return {
    setSearchOpen, searchOpen, setFindText, handleReplaceAll, findText, handleFindNext,
    replaceText, setReplaceText, handleReplace, currentIdx, matches,
  }
}
