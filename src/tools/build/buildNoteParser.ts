export const DEFAULT_BUILD_NOTE_ID = '4c65d753-b7ea-42e8-b12f-d3fa75eb5476'

export function isBuildTemplateNote(note: { id?: string | null; type?: string | null }): boolean {
  return note.type === 'build' || note.id === DEFAULT_BUILD_NOTE_ID
}

/** True only for dedicated Build Tool templates that should stay hidden from regular Notes. */
export function isHiddenBuildOnlyNote(note: { type?: string | null }): boolean {
  return note.type === 'build'
}

export type BuildEnvName = 'sit' | 'uat'
export type BuildMode = 'sit' | 'uat' | 'both'
export type VersionBumpStrategy = 'bump-then-build' | 'build-then-bump'

export interface NoteEnvVar {
  key: string
  value: string
  occurrences: number
  prefix: string
  env: BuildEnvName | null
  blockIndex: number
  blockTitle: string
  isNumeric: boolean
  explicitKey: boolean
}

export interface BuildEnvSpec {
  env: BuildEnvName
  envKey: string | null
  imageRepo: string
  tagPrefix: string
  currentVersion: string
  buildCmdTemplate: string
  pushCmdTemplate: string
}

export interface BuildTarget {
  id: string
  blockIndex: number
  title: string
  name: string
  moduleGroup: string
  kind: 'fe' | 'be' | 'other'
  targetKind: 'docker-dual' | 'custom'
  relativePath: string
  rawText: string
  sit: BuildEnvSpec | null
  uat: BuildEnvSpec | null
  /** Single multi-tag docker build command template when both SIT and UAT share one build step (BE pattern). */
  dualBuildCmdTemplate: string | null
  hasDualSingleBuild: boolean
  /** All marked env vars belonging to this block (used for both docker-dual and dynamic custom blocks). */
  envVars: NoteEnvVar[]
  /** Parameterized command lines for dynamic custom blocks using `{{ENV:<key>}}` placeholders. */
  customCommandLines: string[]
}

export interface BuildSetupBlock {
  id: string
  blockIndex: number
  title: string
  command: string
  isSecretLogin: boolean
}

export interface BuildCommandStep {
  id: string
  label: string
  command: string
  completesEnv?: string
}

export interface ParsedBuildNote {
  envVars: NoteEnvVar[]
  targets: BuildTarget[]
  setupBlocks: BuildSetupBlock[]
}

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

interface RawCopyBlock {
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

export function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ''))
}

export function extractNoteIdFromInput(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const shareMatch = trimmed.match(/\/share\/([a-zA-Z0-9_-]+)/)
  if (shareMatch) return shareMatch[1]
  const clean = trimmed.split('?')[0].split('#')[0].replace(/^\/+|\/+$/g, '')
  return clean
}

export function sanitizeEnvKey(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_.-]/g, '')
    .toUpperCase()
}

export function incrementNumericString(value: string, delta = 1): string | null {
  const match = value.trim().match(/^(-?)(\d+)$/)
  if (!match) return null
  const [, sign, digits] = match
  const cur = BigInt(`${sign}${digits}`)
  let next = cur + BigInt(delta)
  if (!sign && next < 0n) {
    next = 0n
  }
  const result = String(next)
  if (!sign && digits.startsWith('0') && next >= 0n) {
    return result.padStart(digits.length, '0')
  }
  return result
}

export function computeNextVersion(
  current: string,
  strategy: VersionBumpStrategy,
): { buildVersion: string; savedVersion: string } {
  const trimmed = current.trim()
  const bumped = incrementNumericString(trimmed, 1)
  if (bumped === null) {
    return { buildVersion: trimmed, savedVersion: trimmed }
  }
  if (strategy === 'bump-then-build') {
    return { buildVersion: bumped, savedVersion: bumped }
  }
  return { buildVersion: trimmed, savedVersion: bumped }
}

function toEnvSlug(input: string): string {
  const slug = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  return slug || 'VAR'
}

function detectEnvFromText(text: string): BuildEnvName | null {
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

function setAttrOnSpanTag(openTag: string, attrName: string, attrValue: string): string {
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

function parseCopyBlocksFromHtml(html: string): RawCopyBlock[] {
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

export function extractNoteEnvVars(html: string): NoteEnvVar[] {
  if (!html) return []
  const blocks = parseCopyBlocksFromHtml(html)
  const map = new Map<string, NoteEnvVar>()
  for (const block of blocks) {
    for (const span of block.spans) {
      const existing = map.get(span.key)
      if (existing) {
        existing.occurrences += 1
        if (existing.explicitKey || span.explicitKey) {
          existing.explicitKey = true
        }
      } else {
        map.set(span.key, {
          key: span.key,
          value: span.value,
          occurrences: 1,
          prefix: span.prefix,
          env: span.env,
          blockIndex: span.blockIndex,
          blockTitle: span.blockTitle,
          isNumeric: /^-?\d+$/.test(span.value.trim()),
          explicitKey: span.explicitKey,
        })
      }
    }
  }
  return Array.from(map.values())
}

export function patchNoteEnvVars(
  html: string,
  updates: Record<string, string>,
): { html: string; changedCount: number } {
  const entries = Object.entries(updates).filter(([k, v]) => k.length > 0 && typeof v === 'string')
  if (!html || entries.length === 0) return { html, changedCount: 0 }
  const updateMap = new Map(entries)
  const blocks = parseCopyBlocksFromHtml(html)
  const replacements: Array<{ start: number; end: number; text: string }> = []

  for (const block of blocks) {
    for (const span of block.spans) {
      if (!updateMap.has(span.key)) continue
      const nextValue = updateMap.get(span.key)!
      if (nextValue === span.value) continue
      replacements.push({
        start: span.innerStart,
        end: span.innerEnd,
        text: escapeHtmlText(nextValue),
      })
    }
  }

  if (replacements.length === 0) return { html, changedCount: 0 }
  replacements.sort((a, b) => b.start - a.start)
  let out = html
  for (const rep of replacements) {
    out = out.slice(0, rep.start) + rep.text + out.slice(rep.end)
  }
  return { html: out, changedCount: replacements.length }
}

export function renameNoteEnvVarKey(
  html: string,
  oldKey: string,
  newKey: string,
): { html: string; changedCount: number } {
  const sanitized = sanitizeEnvKey(newKey)
  if (!html || !oldKey || !sanitized || oldKey === sanitized) {
    return { html, changedCount: 0 }
  }
  const blocks = parseCopyBlocksFromHtml(html)
  const replacements: Array<{ start: number; end: number; text: string }> = []

  for (const block of blocks) {
    for (const span of block.spans) {
      if (span.key !== oldKey) continue
      const nextOpenTag = setAttrOnSpanTag(span.openTag, 'data-env-key', sanitized)
      replacements.push({
        start: span.spanStart,
        end: span.spanStart + span.openTag.length,
        text: nextOpenTag,
      })
    }
  }

  if (replacements.length === 0) return { html, changedCount: 0 }
  replacements.sort((a, b) => b.start - a.start)
  let out = html
  for (const rep of replacements) {
    out = out.slice(0, rep.start) + rep.text + out.slice(rep.end)
  }
  return { html: out, changedCount: replacements.length }
}

function renderBlockWithPlaceholders(block: RawCopyBlock): string {
  const rawInner = block.rawInnerHtml
  const replacements = block.spans
    .map((span) => ({
      start: span.spanStart - block.contentStart,
      end: span.spanEnd - block.contentStart,
      text: span.env === 'sit' ? '{{SIT_VERSION}}' : span.env === 'uat' ? '{{UAT_VERSION}}' : span.value,
    }))
    .sort((a, b) => b.start - a.start)

  let out = rawInner
  for (const rep of replacements) {
    out = out.slice(0, rep.start) + rep.text + out.slice(rep.end)
  }
  return stripTags(out)
}

function extractImageAndPrefix(line: string, env: BuildEnvName): { imageRepo: string; tagPrefix: string } {
  const tagRegex = /-t\s+(\S+?):([^\s]*?)\{\{(?:SIT|UAT)_VERSION\}\}/gi
  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(line)) !== null) {
    const repo = match[1]
    const prefix = match[2]
    const detected = detectEnvFromText(repo)
    if (!detected || detected === env) {
      return { imageRepo: repo, tagPrefix: prefix }
    }
  }
  const pushMatch = line.match(/push\s+(\S+?):([^\s]*?)\{\{(?:SIT|UAT)_VERSION\}\}/i)
  if (pushMatch) {
    return { imageRepo: pushMatch[1], tagPrefix: pushMatch[2] }
  }
  return { imageRepo: '', tagPrefix: '' }
}

function stripOtherEnvTagFlag(buildCmd: string, removeEnv: BuildEnvName): string {
  const placeholder = removeEnv === 'sit' ? '\\{\\{SIT_VERSION\\}\\}' : '\\{\\{UAT_VERSION\\}\\}'
  const flagRe = new RegExp(`\\s*-t\\s+\\S*${placeholder}\\S*`, 'gi')
  return buildCmd.replace(flagRe, '').replace(/\s{2,}/g, ' ').trim()
}

function findTagVersionFallback(line: string): string {
  const m = line.match(/:(\d+\.\d+\.)(\d+)/)
  return m ? m[2] : ''
}

function replaceLiteralAll(input: string, needle: string, replacement: string): string {
  return input.split(needle).join(replacement)
}

function renderBlockWithEnvKeyPlaceholders(block: RawCopyBlock): string {
  const rawInner = block.rawInnerHtml
  const replacements = block.spans
    .map((span) => ({
      start: span.spanStart - block.contentStart,
      end: span.spanEnd - block.contentStart,
      text: `{{ENV:${span.key}}}`,
    }))
    .sort((a, b) => b.start - a.start)

  let out = rawInner
  for (const rep of replacements) {
    out = out.slice(0, rep.start) + rep.text + out.slice(rep.end)
  }
  return stripTags(out)
}

function aggregateBlockEnvVars(block: RawCopyBlock): NoteEnvVar[] {
  const map = new Map<string, NoteEnvVar>()
  for (const span of block.spans) {
    const existing = map.get(span.key)
    if (existing) {
      existing.occurrences += 1
      if (existing.explicitKey || span.explicitKey) existing.explicitKey = true
    } else {
      map.set(span.key, {
        key: span.key,
        value: span.value,
        occurrences: 1,
        prefix: span.prefix,
        env: span.env,
        blockIndex: span.blockIndex,
        blockTitle: span.blockTitle,
        isNumeric: /^-?\d+$/.test(span.value.trim()),
        explicitKey: span.explicitKey,
      })
    }
  }
  return Array.from(map.values())
}

function parseCustomTargetFromBlock(block: RawCopyBlock): BuildTarget {
  const rawText = stripTags(block.rawInnerHtml).trim()
  const templated = renderBlockWithEnvKeyPlaceholders(block)
  const customCommandLines = templated
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  return {
    id: `${toEnvSlug(block.name || `CUSTOM_${block.blockIndex + 1}`).toLowerCase()}-${block.blockIndex}`,
    blockIndex: block.blockIndex,
    title: block.blockTitle,
    name: block.name || block.blockTitle,
    moduleGroup: block.moduleGroup,
    kind: block.kind,
    targetKind: 'custom',
    relativePath: block.relativePath,
    rawText,
    sit: null,
    uat: null,
    dualBuildCmdTemplate: null,
    hasDualSingleBuild: false,
    envVars: aggregateBlockEnvVars(block),
    customCommandLines,
  }
}

function parseBuildTargetFromBlock(block: RawCopyBlock): BuildTarget {
  const templatedText = renderBlockWithPlaceholders(block)
  const rawText = stripTags(block.rawInnerHtml).trim()
  const lines = templatedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const sitSpan = block.spans.find((s) => s.env === 'sit') || null
  const uatSpan = block.spans.find((s) => s.env === 'uat') || null

  const buildLines = lines.filter((l) => /^docker\s+build\b/i.test(l))
  const pushLines = lines.filter((l) => /\bdocker\b[\s\S]*\bpush\b/i.test(l))

  const hasSingleDualBuild =
    buildLines.length === 1 &&
    buildLines[0].includes('{{SIT_VERSION}}') &&
    buildLines[0].includes('{{UAT_VERSION}}')

  const dualBuildCmdTemplate = hasSingleDualBuild ? buildLines[0] : null

  const buildEnvSpec = (env: BuildEnvName): BuildEnvSpec | null => {
    const placeholder = env === 'sit' ? '{{SIT_VERSION}}' : '{{UAT_VERSION}}'
    const envSpan = env === 'sit' ? sitSpan : uatSpan

    let buildCmd = ''
    if (hasSingleDualBuild && dualBuildCmdTemplate) {
      const otherEnv: BuildEnvName = env === 'sit' ? 'uat' : 'sit'
      buildCmd = replaceLiteralAll(stripOtherEnvTagFlag(dualBuildCmdTemplate, otherEnv), placeholder, '{{VERSION}}')
    } else {
      const matchedBuild =
        buildLines.find((l) => l.includes(placeholder)) ||
        buildLines.find((l) => detectEnvFromText(l) === env)
      if (matchedBuild) {
        buildCmd = replaceLiteralAll(matchedBuild, placeholder, '{{VERSION}}')
      }
    }

    const matchedPush =
      pushLines.find((l) => l.includes(placeholder)) ||
      pushLines.find((l) => detectEnvFromText(l) === env) ||
      ''
    const pushCmd = matchedPush ? replaceLiteralAll(matchedPush, placeholder, '{{VERSION}}') : ''

    if (!buildCmd && !pushCmd) return null

    const metaSource = buildCmd ? `${matchedPush}\n${hasSingleDualBuild ? dualBuildCmdTemplate : buildLines.find((l) => l.includes(placeholder)) || ''}` : matchedPush
    const { imageRepo, tagPrefix } = extractImageAndPrefix(metaSource, env)
    const fallbackVer = findTagVersionFallback(rawText)

    return {
      env,
      envKey: envSpan?.key ?? null,
      imageRepo,
      tagPrefix,
      currentVersion: envSpan?.value ?? fallbackVer,
      buildCmdTemplate: buildCmd,
      pushCmdTemplate: pushCmd,
    }
  }

  const sit = buildEnvSpec('sit')
  const uat = buildEnvSpec('uat')

  return {
    id: `${toEnvSlug(block.name || `TARGET_${block.blockIndex + 1}`).toLowerCase()}-${block.blockIndex}`,
    blockIndex: block.blockIndex,
    title: block.blockTitle,
    name: block.name || block.blockTitle,
    moduleGroup: block.moduleGroup,
    kind: block.kind,
    targetKind: 'docker-dual',
    relativePath: block.relativePath,
    rawText,
    sit,
    uat,
    dualBuildCmdTemplate,
    hasDualSingleBuild: hasSingleDualBuild,
    envVars: aggregateBlockEnvVars(block),
    customCommandLines: [],
  }
}

export function parseBuildNote(html: string): ParsedBuildNote {
  if (!html) {
    return { envVars: [], targets: [], setupBlocks: [] }
  }
  const blocks = parseCopyBlocksFromHtml(html)
  const envVars = extractNoteEnvVars(html)
  const targets: BuildTarget[] = []
  const setupBlocks: BuildSetupBlock[] = []

  for (const block of blocks) {
    const rawText = stripTags(block.rawInnerHtml).trim()
    if (!rawText) continue
    if (/password-stdin|\bdocker\b[\s\S]*\blogin\b|git\s+submodule/i.test(rawText)) {
      setupBlocks.push({
        id: `setup-${block.blockIndex}`,
        blockIndex: block.blockIndex,
        title: block.blockTitle,
        command: rawText,
        isSecretLogin: /password-stdin|\blogin\b/i.test(rawText),
      })
      continue
    }
    if (/\bdocker\s+build\b/i.test(rawText)) {
      const dockerTarget = parseBuildTargetFromBlock(block)
      if (dockerTarget.sit || dockerTarget.uat) {
        targets.push(dockerTarget)
        continue
      }
    }
    targets.push(parseCustomTargetFromBlock(block))
  }

  return { envVars, targets, setupBlocks }
}

export function buildCustomStepsForTarget(
  target: BuildTarget,
  valuesByKey: Record<string, string>,
): BuildCommandStep[] {
  const mergedValues: Record<string, string> = {}
  for (const envVar of target.envVars) {
    mergedValues[envVar.key] = valuesByKey[envVar.key] !== undefined ? valuesByKey[envVar.key] : envVar.value
  }
  return target.customCommandLines
    .map((templateLine, index) => {
      let cmd = templateLine
      for (const [key, val] of Object.entries(mergedValues)) {
        cmd = replaceLiteralAll(cmd, `{{ENV:${key}}}`, val)
      }
      const trimmed = cmd.trim()
      if (!trimmed) return null
      return {
        id: `${target.id}-step-${index + 1}`,
        label: trimmed.length > 42 ? `${trimmed.slice(0, 42)}…` : trimmed,
        command: trimmed,
      }
    })
    .filter((step): step is BuildCommandStep => step !== null)
}

export function buildStepsForTarget(
  target: BuildTarget,
  mode: BuildMode,
  versions: { sit?: string; uat?: string },
): BuildCommandStep[] {
  const steps: BuildCommandStep[] = []
  const sitVer = (versions.sit ?? target.sit?.currentVersion ?? '').trim()
  const uatVer = (versions.uat ?? target.uat?.currentVersion ?? '').trim()

  if (mode === 'both' && target.hasDualSingleBuild && target.dualBuildCmdTemplate && target.sit && target.uat) {
    const buildCmd = replaceLiteralAll(
      replaceLiteralAll(target.dualBuildCmdTemplate, '{{SIT_VERSION}}', sitVer),
      '{{UAT_VERSION}}',
      uatVer,
    )
    steps.push({
      id: `${target.id}-build-dual`,
      label: `Build SIT+UAT (${target.name})`,
      command: buildCmd,
    })
    if (target.sit.pushCmdTemplate) {
      steps.push({
        id: `${target.id}-push-sit`,
        label: `Push SIT (:${target.sit.tagPrefix}${sitVer})`,
        command: replaceLiteralAll(target.sit.pushCmdTemplate, '{{VERSION}}', sitVer),
        completesEnv: 'sit',
      })
    }
    if (target.uat.pushCmdTemplate) {
      steps.push({
        id: `${target.id}-push-uat`,
        label: `Push UAT (:${target.uat.tagPrefix}${uatVer})`,
        command: replaceLiteralAll(target.uat.pushCmdTemplate, '{{VERSION}}', uatVer),
        completesEnv: 'uat',
      })
    }
    return steps
  }

  const envs: BuildEnvName[] = mode === 'both' ? ['sit', 'uat'] : [mode]
  for (const env of envs) {
    const spec = env === 'sit' ? target.sit : target.uat
    if (!spec) continue
    const ver = env === 'sit' ? sitVer : uatVer
    const upper = env.toUpperCase()
    if (spec.buildCmdTemplate) {
      steps.push({
        id: `${target.id}-build-${env}`,
        label: `Build ${upper} (:${spec.tagPrefix}${ver})`,
        command: replaceLiteralAll(spec.buildCmdTemplate, '{{VERSION}}', ver),
        completesEnv: spec.pushCmdTemplate ? undefined : env,
      })
    }
    if (spec.pushCmdTemplate) {
      steps.push({
        id: `${target.id}-push-${env}`,
        label: `Push ${upper} (:${spec.tagPrefix}${ver})`,
        command: replaceLiteralAll(spec.pushCmdTemplate, '{{VERSION}}', ver),
        completesEnv: env,
      })
    }
  }
  return steps
}

export function maskSecretCommand(command: string): string {
  return command.replace(/(echo\s+["']?)([^"'\s|]+)(["']?\s*\|\s*docker\b)/gi, '$1••••••••$3')
}
