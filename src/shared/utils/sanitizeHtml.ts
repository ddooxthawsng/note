import DOMPurify from 'dompurify'

const ALLOWED_TAGS = [
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'del',
  'mark',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'a',
  'img',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'div',
  'span',
  'label',
  'input',
  'sub',
  'sup',
]

const ALLOWED_ATTR = [
  'href',
  'target',
  'rel',
  'src',
  'alt',
  'title',
  'class',
  'data-type',
  'data-checked',
  'data-attachment-id',
  'data-file-key',
  'data-file-name',
  'data-file-size',
  'data-mime-type',
  'type',
  'checked',
  'disabled',
  'colspan',
  'rowspan',
]

const FORBID_TAGS = [
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'svg',
  'math',
  'style',
  'link',
  'meta',
  'base',
  'textarea',
  'button',
  'select',
]

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i

export function isSafeAnchorHref(raw: string): boolean {
  const value = raw.trim()
  if (!value) return false
  if (value.startsWith('//')) return false
  if (value.startsWith('#') || value.startsWith('/')) {
    return true
  }
  try {
    const parsed = new URL(value, 'https://example.invalid')
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:'
  } catch {
    return false
  }
}

export function isSafeImageSrc(raw: string): boolean {
  const value = raw.trim()
  if (!value) return false
  if (value.startsWith('blob:') || (value.startsWith('/') && !value.startsWith('//'))) {
    return true
  }
  if (value.toLowerCase().startsWith('data:')) {
    return SAFE_DATA_IMAGE_RE.test(value)
  }
  try {
    const parsed = new URL(value, 'https://example.invalid')
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

let hooksRegistered = false

function ensureHooks(): void {
  if (hooksRegistered || typeof window === 'undefined') return
  hooksRegistered = true

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    const tag = node.tagName ? node.tagName.toLowerCase() : ''

    if (tag === 'input') {
      const inputType = (node.getAttribute('type') || '').toLowerCase()
      if (inputType !== 'checkbox') {
        node.remove()
      }
      return
    }

    if (tag === 'a') {
      const href = node.getAttribute('href')
      if (href !== null && !isSafeAnchorHref(href)) {
        node.removeAttribute('href')
      }
      if (node.getAttribute('target') === '_blank') {
        node.setAttribute('rel', 'noopener noreferrer')
      }
      return
    }

    if (tag === 'img') {
      const src = node.getAttribute('src')
      if (src !== null && !isSafeImageSrc(src)) {
        node.removeAttribute('src')
      }
    }
  })
}

export function sanitizeRichHtml(dirty: string): string {
  if (!dirty) return ''
  if (typeof window === 'undefined') {
    return dirty
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }
  ensureHooks()
  return DOMPurify.sanitize(dirty, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOW_DATA_ATTR: false,
  })
}
