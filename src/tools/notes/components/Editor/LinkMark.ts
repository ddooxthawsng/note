import { Mark, mergeAttributes } from '@tiptap/react'
import { Fragment, Slice, type MarkType, type Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import {
  findUrlMatchesInText,
  isSingleAutoPasteUrl,
  normalizeLinkUrl,
} from '@/tools/notes/utils/noteLinks'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    link: {
      setNoteLink: (href: string) => ReturnType
      unsetNoteLink: () => ReturnType
    }
  }
}

const EXCLUDED_LINK_PARENTS = new Set(['copyBlock', 'codeBlock'])

function isInsideExcludedBlock($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth >= 1; depth -= 1) {
    if (EXCLUDED_LINK_PARENTS.has($pos.node(depth).type.name)) {
      return true
    }
  }
  return false
}

function getLinkAttrs(href: string): { href: string; target: string | null; rel: string | null } {
  const isExternal = /^https?:\/\//i.test(href)
  return {
    href,
    target: isExternal ? '_blank' : null,
    rel: isExternal ? 'noopener noreferrer' : null,
  }
}

function hasClipboardFiles(clipboardData: DataTransfer | null): boolean {
  if (!clipboardData) return false
  if (clipboardData.files && clipboardData.files.length > 0) return true
  const items = clipboardData.items
  if (!items) return false
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].kind === 'file') return true
  }
  return false
}

function buildLinkedInlineNodes(
  line: string,
  schema: ProseMirrorNode['type']['schema'],
  linkMarkType: MarkType,
): ProseMirrorNode[] {
  const nodes: ProseMirrorNode[] = []
  const matches = findUrlMatchesInText(line)
  let cursor = 0
  for (const m of matches) {
    if (m.start > cursor) {
      nodes.push(schema.text(line.slice(cursor, m.start)))
    }
    nodes.push(schema.text(m.raw, [linkMarkType.create(getLinkAttrs(m.href))]))
    cursor = m.end
  }
  if (cursor < line.length) {
    nodes.push(schema.text(line.slice(cursor)))
  }
  return nodes
}

function autoLinkTrailingUrl(view: EditorView, pos: number, linkMarkType: MarkType): void {
  const { state } = view
  const $pos = state.doc.resolve(pos)
  if (!$pos.parent.isTextblock || isInsideExcludedBlock($pos)) return

  const blockStart = $pos.start()
  const textBefore = state.doc.textBetween(blockStart, pos, '', '\n')
  if (!textBefore) return

  const lastWs = Math.max(textBefore.lastIndexOf(' '), textBefore.lastIndexOf('\t'), textBefore.lastIndexOf('\n'))
  const segmentStart = lastWs + 1
  const segment = textBefore.slice(segmentStart)
  if (!segment) return

  const matches = findUrlMatchesInText(segment)
  if (matches.length === 0) return
  const candidate = matches[matches.length - 1]
  // Only trigger when the URL sits directly at the end (allowing trailing punctuation trimmed cleanly)
  const trailingText = segment.slice(candidate.end)
  if (!/^[.,;:!?)'"\]]*$/.test(trailingText)) return

  const from = blockStart + segmentStart + candidate.start
  const to = blockStart + segmentStart + candidate.end
  if (to <= from) return
  if (state.doc.rangeHasMark(from, to, linkMarkType)) return

  const tr = state.tr.addMark(from, to, linkMarkType.create(getLinkAttrs(candidate.href)))
  view.dispatch(tr)
}

const linkPluginKey = new PluginKey('noteLinkAutoBehavior')

export const LinkMark = Mark.create({
  name: 'link',
  inclusive: false,
  priority: 1000,

  addAttributes() {
    return {
      href: {
        default: null,
      },
      target: {
        default: '_blank',
      },
      rel: {
        default: 'noopener noreferrer',
      },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'a[href]',
        getAttrs: (element) => {
          if (!(element instanceof HTMLElement)) return false
          const rawHref = element.getAttribute('href') || ''
          const normalized = normalizeLinkUrl(rawHref)
          if (!normalized) return false
          const isExternal = /^https?:\/\//i.test(normalized)
          return {
            href: normalized,
            target: isExternal ? '_blank' : element.getAttribute('target') || null,
            rel: isExternal ? 'noopener noreferrer' : element.getAttribute('rel') || null,
          }
        },
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    const rawHref = typeof HTMLAttributes.href === 'string' ? HTMLAttributes.href : ''
    const normalized = normalizeLinkUrl(rawHref)
    if (!normalized) {
      return ['span', {}, 0]
    }
    const attrs = getLinkAttrs(normalized)
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        href: attrs.href,
        ...(attrs.target ? { target: attrs.target } : {}),
        ...(attrs.rel ? { rel: attrs.rel } : {}),
      }),
      0,
    ]
  },

  addCommands() {
    return {
      setNoteLink:
        (href: string) =>
        ({ commands }) => {
          const normalized = normalizeLinkUrl(href)
          if (!normalized) return false
          return commands.setMark(this.name, getLinkAttrs(normalized))
        },
      unsetNoteLink:
        () =>
        ({ commands }) => {
          return commands.unsetMark(this.name, { extendEmptyMarkRange: true })
        },
    }
  },

  addProseMirrorPlugins() {
    const markName = this.name
    return [
      new Plugin({
        key: linkPluginKey,

        props: {
          handlePaste(view, event) {
            if (!view.editable) return false
            if (hasClipboardFiles(event.clipboardData)) return false

            const text = event.clipboardData?.getData('text/plain') || ''
            if (!text) return false

            const { state } = view
            const { from, to, empty } = state.selection
            const $from = state.doc.resolve(from)
            const $to = state.doc.resolve(to)
            if (isInsideExcludedBlock($from) || isInsideExcludedBlock($to)) return false

            const linkMarkType = state.schema.marks[markName]
            if (!linkMarkType) return false

            if (!empty) {
              const singleUrl = isSingleAutoPasteUrl(text)
              if (!singleUrl) return false
              const tr = state.tr.addMark(from, to, linkMarkType.create(getLinkAttrs(singleUrl)))
              view.dispatch(tr.scrollIntoView())
              return true
            }

            if (event.clipboardData?.getData('text/html')) return false
            if (findUrlMatchesInText(text).length === 0) return false

            const lines = text.split(/\r?\n/)
            const paragraphType = state.schema.nodes.paragraph
            if (lines.length === 1 || !paragraphType) {
              const inlineNodes = buildLinkedInlineNodes(lines[0], state.schema, linkMarkType)
              if (inlineNodes.length === 0) return false
              const tr = state.tr.replaceSelection(new Slice(Fragment.from(inlineNodes), 0, 0))
              view.dispatch(tr.scrollIntoView())
              return true
            }

            const blocks = lines.map((line) => {
              const inlineNodes = line ? buildLinkedInlineNodes(line, state.schema, linkMarkType) : []
              return paragraphType.create(null, inlineNodes)
            })
            const tr = state.tr.replaceSelection(new Slice(Fragment.from(blocks), 1, 1))
            view.dispatch(tr.scrollIntoView())
            return true
          },

          handleTextInput(view, from, _to, text) {
            if (!view.editable || text !== ' ' || from !== _to) return false
            const linkMarkType = view.state.schema.marks[markName]
            if (!linkMarkType) return false
            autoLinkTrailingUrl(view, from, linkMarkType)
            return false
          },

          handleKeyDown(view, event) {
            if (!view.editable || event.key !== 'Enter' || event.isComposing) return false
            if (!view.state.selection.empty) return false
            const linkMarkType = view.state.schema.marks[markName]
            if (!linkMarkType) return false
            autoLinkTrailingUrl(view, view.state.selection.from, linkMarkType)
            return false
          },
        },
      }),
    ]
  },
})
