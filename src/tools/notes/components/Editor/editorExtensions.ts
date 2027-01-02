import { Mark, Node, mergeAttributes } from '@tiptap/react'
import type { EditorState } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { escapeHtml } from '@/shared/utils/format'
import { CopyBlockNode, CopyNumberMark, TelegramMediaNode } from '@/tools/notes/components/Editor/EditorNodes'
import { LinkMark } from '@/tools/notes/components/Editor/LinkMark'


export const highlightColors = ['red', 'amber', 'teal', 'blue', 'purple'] as const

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

export const EDITOR_EXTENSIONS = [
  StarterKit,
  LinkMark,
  HighlightMark,
  ChecklistItem,
  TelegramMediaNode,
  CopyBlockNode.configure({ enableEnvTools: false }),
  CopyNumberMark,
  Placeholder.configure({ placeholder: 'Start writing…' }),
]

export const BUILD_EDITOR_EXTENSIONS = [
  StarterKit,
  LinkMark,
  HighlightMark,
  ChecklistItem,
  TelegramMediaNode,
  CopyBlockNode.configure({ enableEnvTools: true }),
  CopyNumberMark,
  Placeholder.configure({ placeholder: 'Nhập template build hoặc dán lệnh…' }),
]

export function findLinkMarkRange(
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
