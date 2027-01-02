import { escapeHtml as escapeHtmlText } from '../../shared/utils/format.ts'


export type BuildEnvName = 'sit' | 'uat'

interface RawSpanOccurrence {
  /** Start offset of the entire <span ...>...</span> in the source HTML. */
  spanStart: number
  /** End offset of the entire <span ...>...</span> in the source HTML. */
  spanEnd: number
  /** Exact opening tag string (<span ...>). */
  openTag: string
  /** Start offset of inner text inside the source HTML. */
  innerStart: number
  /** End offset of inner text inside the source HTML. */
  innerEnd: number
  /** Raw inner HTML text (single text node inside copy-number span). */
  rawValue: string
  /** Decoded plain text value. */
  value: string
  /** Resolved env key (explicit data-env-key or inferred). */
  key: string
  /** Whether data-env-key was explicitly set in HTML. */
  explicitKey: boolean
  /** Detected env (sit/uat) if applicable. */
  env: BuildEnvName | null
  /** Short context prefix immediately preceding the span (e.g. "1.0."). */
  prefix: string
  /** Owning copy-block index. */
  blockIndex: number
  /** Cleaned heading text above the block. */
  blockTitle: string
}

export interface RawCopyBlock {
  blockIndex: number
  contentStart: number
  contentEnd: number
  rawInnerHtml: string
  blockTitle: string
  name: string
  relativePath: string
  kind: 'fe' | 'be' | 'other'
  moduleGroup: string
  spans: RawSpanOccurrence[]
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&amp;/g, '&')
}

export function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''))
}

export function toEnvSlug(input: string): string {
  const slug = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  return slug || 'VAR'
}

export function detectEnvFromText(text: string): BuildEnvName | null {
  const lower = text.toLowerCase()
  const hasSit =
    lower.includes('build_env=sit') ||
    lower.includes('docker-sit') ||
    lower.includes('dtnn-sit') ||
    /(^|[\s/:_-])sit($|[\s/:_.-])/.test(lower)
  const hasUat =
    lower.includes('build_env=uat') ||
    lower.includes('docker-uat') ||
    lower.includes('dtnn-uat') ||
    /(^|[\s/:_-])uat($|[\s/:_.-])/.test(lower)
  if (hasSit && !hasUat) return 'sit'
  if (hasUat && !hasSit) return 'uat'
  return null
}

function extractHeadingMeta(blockTitle: string): {
  name: string
  relativePath: string
  kind: 'fe' | 'be' | 'other'
  moduleGroup: string
} {
  const cleaned = blockTitle.replace(/^#+\s*/, '').replace(/^=+|=+$/g, '').trim()
  const parenMatch = cleaned.match(/^(.*?)\s*\(([^)]+)\)\s*$/)
  const name = (parenMatch ? parenMatch[1] : cleaned).trim()
  const relativePath = parenMatch ? parenMatch[2].trim() : ''

  let kind: 'fe' | 'be' | 'other' = 'other'
  if (/^FE\b/i.test(name) || /-fe$/i.test(relativePath)) {
    kind = 'fe'
  } else if (/^BE\b/i.test(name) || /^BE\//i.test(relativePath)) {
    kind = 'be'
  }

  const groupMatch = name.match(/^(?:FE|BE)\s+(.+)$/i)
  const moduleGroup = (groupMatch ? groupMatch[1] : name).trim() || 'OTHER'
  return { name, relativePath, kind, moduleGroup }
}

function findNearestHeading(htmlBeforeBlock: string): string {
  const headingRegex = /<(?:p|h[1-3])\b[^>]*>([\s\S]*?)<\/(?:p|h[1-3])>/gi
  let lastNonEmpty = ''
  let match: RegExpExecArray | null
  while ((match = headingRegex.exec(htmlBeforeBlock)) !== null) {
    const text = stripTags(match[1]).replace(/\s+/g, ' ').trim()
    if (!text) continue
    // Ignore paragraphs that appear after another copy-block boundary? Handled by slice caller.
    lastNonEmpty = text
      .replace(/^#+\s*/, '')
      .replace(/^=+\s*/, '')
      .replace(/\s*=+$/, '')
      .trim()
  }
  return lastNonEmpty
}

function getAttr(tag: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = tag.match(re)
  if (!match) return null
  return match[1] ?? match[2] ?? match[3] ?? null
}

export function setAttrOnSpanTag(openTag: string, attrName: string, attrValue: string): string {
  const escaped = escapeHtmlText(attrValue)
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i')
  if (re.test(openTag)) {
    return openTag.replace(re, `${attrName}="${escaped}"`)
  }
  return openTag.replace(/>$/, ` ${attrName}="${escaped}">`)
}

function extractSpanPrefix(plainBefore: string): string {
  const lineStart = plainBefore.lastIndexOf('\n') + 1
  const currentLineBefore = plainBefore.slice(lineStart)
  const tokenMatch = currentLineBefore.match(/(\S+)$/)
  const token = tokenMatch ? tokenMatch[1] : currentLineBefore.trim()
  const colonIdx = token.lastIndexOf(':')
  if (colonIdx >= 0) {
    return token.slice(colonIdx + 1)
  }
  const eqIdx = token.lastIndexOf('=')
  if (eqIdx >= 0) {
    return token.slice(eqIdx + 1)
  }
  return token.slice(-16)
}

export function parseCopyBlocksFromHtml(html: string): RawCopyBlock[] {
  const blocks: RawCopyBlock[] = []
  const blockRegex =
    /<div\b[^>]*\bdata-type=(?:"copy-block"|'copy-block'|copy-block)[^>]*>\s*<div\b[^>]*\bclass=(?:"[^"]*\bcopy-block-content\b[^"]*"|'[^']*\bcopy-block-content\b[^']*')[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi

  let prevBlockEnd = 0
  let match: RegExpExecArray | null
  let blockIndex = 0

  while ((match = blockRegex.exec(html)) !== null) {
    const blockStart = match.index
    const blockEnd = blockStart + match[0].length
    const rawInnerHtml = match[1]
    const innerOffsetInMatch = match[0].indexOf(rawInnerHtml)
    const contentStart = blockStart + innerOffsetInMatch
    const contentEnd = contentStart + rawInnerHtml.length

    const between = html.slice(prevBlockEnd, blockStart)
    const blockTitle = findNearestHeading(between) || `Block ${blockIndex + 1}`
    const { name, relativePath, kind, moduleGroup } = extractHeadingMeta(blockTitle)

    const spans: RawSpanOccurrence[] = []
    const spanRegex = /<span\b([^>]*\bdata-copy-number=(?:"true"|'true'|true)[^>]*)>([\s\S]*?)<\/span>/gi
    let spanMatch: RegExpExecArray | null
    const localKeyByToken = new Map<string, string>()
    let localVarCounter = 0

    while ((spanMatch = spanRegex.exec(rawInnerHtml)) !== null) {
      const openTag = `<span${spanMatch[1]}>`
      const rawValue = spanMatch[2]
      const value = stripTags(rawValue)
      const spanStart = contentStart + spanMatch.index
      const spanEnd = spanStart + spanMatch[0].length
      const innerStart = spanStart + openTag.length
      const innerEnd = innerStart + rawValue.length

      const plainBefore = stripTags(rawInnerHtml.slice(0, spanMatch.index))
      const lineStart = plainBefore.lastIndexOf('\n') + 1
      const currentLineBefore = plainBefore.slice(lineStart)
      const lastTokenMatch = currentLineBefore.match(/(\S+)$/)
      const lastToken = lastTokenMatch ? lastTokenMatch[1] : currentLineBefore
      const prefix = extractSpanPrefix(plainBefore)

      // Critical: check immediately preceding token first (handles BE single-line dual -t tags!)
      const env = detectEnvFromText(lastToken) ?? detectEnvFromText(currentLineBefore)

      const explicitRaw = getAttr(openTag, 'data-env-key')
      const explicitKey = Boolean(explicitRaw && explicitRaw.trim().length > 0)

      let key: string
      if (explicitKey && explicitRaw) {
        key = decodeHtmlEntities(explicitRaw).trim()
      } else if (env) {
        key = `${toEnvSlug(name)}_${env.toUpperCase()}`
      } else {
        const dedupSig = `${lastToken}::${value}`
        const existingKey = localKeyByToken.get(dedupSig)
        if (existingKey) {
          key = existingKey
        } else {
          localVarCounter += 1
          key = `${toEnvSlug(name || `BLOCK_${blockIndex + 1}`)}_VAR_${localVarCounter}`
          localKeyByToken.set(dedupSig, key)
        }
      }

      spans.push({
        spanStart,
        spanEnd,
        openTag,
        innerStart,
        innerEnd,
        rawValue,
        value,
        key,
        explicitKey,
        env,
        prefix,
        blockIndex,
        blockTitle,
      })
    }

    blocks.push({
      blockIndex,
      contentStart,
      contentEnd,
      rawInnerHtml,
      blockTitle,
      name,
      relativePath,
      kind,
      moduleGroup,
      spans,
    })

    prevBlockEnd = blockEnd
    blockIndex += 1
  }

  return blocks
}
