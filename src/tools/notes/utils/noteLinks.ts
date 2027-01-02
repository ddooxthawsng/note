import { isSafeAnchorHref } from '../../../shared/utils/sanitizeHtml.ts'

export interface UrlMatch {
  start: number
  end: number
  raw: string
  href: string
}

export interface ExtractedNoteLink {
  href: string
  label: string
}

const SKIP_AUTO_LINK_TAGS = new Set(['a', 'code', 'pre', 'script', 'style'])

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])

const COPY_BLOCK_ATTR_RE = /\bdata-type\s*=\s*(?:"copy-block"|'copy-block'|copy-block(?:\s|>|\/|$))/i
const URL_CANDIDATE_RE = /(?:https?:\/\/|www\.)[^\s<>"'`]+|mailto:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi
const HTML_TOKEN_RE = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+|</g
const HTML_ENTITY_SPLIT_RE = /(&(lt|gt|quot|#39|#x27);)/gi
const HREF_ATTR_RE = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i

const WWW_DOMAIN_RE = /^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#:]\S*)?$/i
const BARE_DOMAIN_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i
const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const DANGEROUS_SCHEME_RE = /^(?:javascript|data|vbscript):/i
const TRAILING_PUNCT_SET = new Set(['.', ',', ';', ':', '!', '?', "'", '"'])
const CLOSING_BRACKET_PAIRS: Record<string, string> = {
  ')': '(',
  ']': '[',
  '}': '{',
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
}

function countChar(text: string, target: string): number {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === target) count += 1
  }
  return count
}

function stripTrailingPunctuation(raw: string): string {
  let end = raw.length
  while (end > 0) {
    const ch = raw[end - 1]
    if (TRAILING_PUNCT_SET.has(ch)) {
      end -= 1
      continue
    }
    const opener = CLOSING_BRACKET_PAIRS[ch]
    if (opener) {
      const slice = raw.slice(0, end)
      if (countChar(slice, ch) > countChar(slice, opener)) {
        end -= 1
        continue
      }
    }
    break
  }
  return raw.slice(0, end)
}

export const isSafeLinkHref = isSafeAnchorHref

export function normalizeLinkUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value || /\s/.test(value)) return null
  if (DANGEROUS_SCHEME_RE.test(value)) return null
  if (value.startsWith('#')) return value
  if (value.startsWith('/')) {
    return value.startsWith('//') ? null : value
  }

  if (/^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value)
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
        return null
      }
      return value
    } catch {
      return null
    }
  }

  if (/^mailto:/i.test(value)) {
    const address = value.slice('mailto:'.length).split('?')[0].trim()
    if (!address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return null
    try {
      const parsed = new URL(value)
      return parsed.protocol === 'mailto:' ? value : null
    } catch {
      return null
    }
  }

  if (EXPLICIT_SCHEME_RE.test(value)) {
    return null
  }

  if (WWW_DOMAIN_RE.test(value) || BARE_DOMAIN_RE.test(value)) {
    const candidate = `https://${value}`
    try {
      const parsed = new URL(candidate)
      if (!parsed.hostname || !parsed.hostname.includes('.') || parsed.hostname.startsWith('.') || parsed.hostname.endsWith('.')) {
        return null
      }
      return candidate
    } catch {
      return null
    }
  }

  return null
}

function isValidMatchPrefix(text: string, start: number, raw: string): boolean {
  if (start === 0) return true
  const prev = text[start - 1]
  if (/^www\./i.test(raw)) {
    return !/[A-Za-z0-9@._/-]/.test(prev)
  }
  return !/[A-Za-z0-9]/.test(prev)
}

export function findUrlMatchesInText(text: string): UrlMatch[] {
  if (!text) return []
  const matches: UrlMatch[] = []
  URL_CANDIDATE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = URL_CANDIDATE_RE.exec(text)) !== null) {
    const start = match.index
    const rawCandidate = match[0]
    if (!isValidMatchPrefix(text, start, rawCandidate)) continue
    const cleaned = stripTrailingPunctuation(rawCandidate)
    if (!cleaned) continue
    const href = normalizeLinkUrl(cleaned)
    if (!href) continue
    matches.push({
      start,
      end: start + cleaned.length,
      raw: cleaned,
      href,
    })
  }
  return matches
}

export function isSingleAutoPasteUrl(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const matches = findUrlMatchesInText(trimmed)
  if (matches.length !== 1) return null
  if (matches[0].start !== 0 || matches[0].end !== trimmed.length) return null
  return matches[0].href
}

function linkifyPlainTextSegment(segment: string): string {
  if (!segment) return segment
  const parts = segment.split(HTML_ENTITY_SPLIT_RE)
  let output = ''
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (!part) continue
    // Split captures group 1 (full entity) and group 2 (entity name)
    if (i % 3 === 2) continue
    if (i % 3 === 1) {
      output += part
      continue
    }
    URL_CANDIDATE_RE.lastIndex = 0
    let cursor = 0
    let match: RegExpExecArray | null
    let changed = false
    while ((match = URL_CANDIDATE_RE.exec(part)) !== null) {
      const start = match.index
      const rawCandidate = match[0]
      if (!isValidMatchPrefix(part, start, rawCandidate)) continue
      const cleaned = stripTrailingPunctuation(rawCandidate)
      if (!cleaned) continue
      const decoded = decodeBasicHtmlEntities(cleaned)
      const href = normalizeLinkUrl(decoded)
      if (!href) continue
      changed = true
      output += part.slice(cursor, start)
      const isExternal = /^https?:\/\//i.test(href)
      const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : ''
      output += `<a href="${escapeHtmlAttr(href)}"${attrs}>${cleaned}</a>`
      cursor = start + cleaned.length
    }
    if (changed) {
      output += part.slice(cursor)
    } else {
      output += part
    }
  }
  return output
}

function parseTagInfo(token: string): { isClosing: boolean; tagName: string; isSelfClosing: boolean; attrs: string } | null {
  const match = token.match(/^<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([\s\S]*?)(\/?)>$/)
  if (!match) return null
  return {
    isClosing: match[1] === '/',
    tagName: match[2].toLowerCase(),
    attrs: match[3] || '',
    isSelfClosing: match[4] === '/',
  }
}

export function autoLinkifyHtml(html: string): string {
  if (!html) return ''
  const stack: Array<{ tag: string; skip: boolean }> = []
  let skipDepth = 0
  let result = ''

  HTML_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = HTML_TOKEN_RE.exec(html)) !== null) {
    const token = match[0]
    if (token.startsWith('<!--')) {
      result += token
      continue
    }
    if (token.startsWith('<') && token.endsWith('>') && token.length > 1) {
      const info = parseTagInfo(token)
      if (info) {
        if (info.isClosing) {
          for (let i = stack.length - 1; i >= 0; i -= 1) {
            if (stack[i].tag === info.tagName) {
              while (stack.length > i) {
                const popped = stack.pop()
                if (popped?.skip) skipDepth = Math.max(0, skipDepth - 1)
              }
              break
            }
          }
        } else if (!info.isSelfClosing && !VOID_HTML_TAGS.has(info.tagName)) {
          const shouldSkip =
            SKIP_AUTO_LINK_TAGS.has(info.tagName) || COPY_BLOCK_ATTR_RE.test(info.attrs)
          stack.push({ tag: info.tagName, skip: shouldSkip })
          if (shouldSkip) skipDepth += 1
        }
      }
      result += token
      continue
    }

    result += skipDepth === 0 ? linkifyPlainTextSegment(token) : token
  }

  return result
}

function toExternalLinkEntry(rawHref: string): ExtractedNoteLink | null {
  const decoded = decodeBasicHtmlEntities(rawHref)
  const normalized = normalizeLinkUrl(decoded)
  if (!normalized || !/^https?:\/\//i.test(normalized)) return null
  try {
    const parsed = new URL(normalized)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const label = parsed.hostname.replace(/^www\./i, '')
    if (!label) return null
    return { href: normalized, label }
  } catch {
    return null
  }
}

export function extractNoteLinks(html: string, limit = 3): ExtractedNoteLink[] {
  if (!html || limit <= 0) return []
  const results: ExtractedNoteLink[] = []
  const seen = new Set<string>()
  const stack: Array<{ tag: string; skip: boolean }> = []
  let skipDepth = 0

  const addCandidate = (rawHref: string) => {
    if (results.length >= limit) return
    const entry = toExternalLinkEntry(rawHref)
    if (!entry) return
    let dedupeKey = entry.href
    try {
      dedupeKey = new URL(entry.href).href
    } catch {
      dedupeKey = entry.href
    }
    if (seen.has(dedupeKey)) return
    seen.add(dedupeKey)
    results.push(entry)
  }

  HTML_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = HTML_TOKEN_RE.exec(html)) !== null && results.length < limit) {
    const token = match[0]
    if (token.startsWith('<!--')) continue
    if (token.startsWith('<') && token.endsWith('>') && token.length > 1) {
      const info = parseTagInfo(token)
      if (!info) continue
      if (info.isClosing) {
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          if (stack[i].tag === info.tagName) {
            while (stack.length > i) {
              const popped = stack.pop()
              if (popped?.skip) skipDepth = Math.max(0, skipDepth - 1)
            }
            break
          }
        }
        continue
      }
      if (info.tagName === 'a' && skipDepth === 0) {
        const hrefMatch = info.attrs.match(HREF_ATTR_RE)
        const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? '') : ''
        if (rawHref) addCandidate(rawHref)
      }
      if (!info.isSelfClosing && !VOID_HTML_TAGS.has(info.tagName)) {
        const shouldSkip =
          (info.tagName !== 'a' && SKIP_AUTO_LINK_TAGS.has(info.tagName)) ||
          COPY_BLOCK_ATTR_RE.test(info.attrs)
        stack.push({ tag: info.tagName, skip: shouldSkip })
        if (shouldSkip) skipDepth += 1
      }
      continue
    }

    if (skipDepth === 0) {
      const parts = token.split(HTML_ENTITY_SPLIT_RE)
      for (let i = 0; i < parts.length && results.length < limit; i += 1) {
        if (i % 3 !== 0 || !parts[i]) continue
        const matches = findUrlMatchesInText(parts[i])
        for (const m of matches) {
          addCandidate(m.href)
          if (results.length >= limit) break
        }
      }
    }
  }

  return results
}

export function truncateLinkLabel(rawUrl: string, maxLen = 44): string {
  const clean = rawUrl.trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`
}
