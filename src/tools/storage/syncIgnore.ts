export const DEFAULT_WIN_SYNC_IGNORE_PATTERNS: readonly string[] = [
  'node_modules',
  '.git',
  'dist',
  'target',
  'build',
  '.next',
  '.*',
  '$recycle.bin',
  'system volume information',
  'desktop.ini',
  'thumbs.db',
  '.ds_store',
  '~$*',
  '*.tmp',
  '*.crdownload',
]

function normalizeIgnoreEntry(rawLine: string): string {
  const trimmed = rawLine.trim()
  if (!trimmed || trimmed.startsWith('#')) return ''

  let normalized = trimmed.replace(/\\/g, '/')
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  normalized = normalized.replace(/^\/+/, '').replace(/\/{2,}/g, '/')
  if (!normalized || normalized === '/') return ''
  return normalized
}

/** Parse multiline ignore text into deduplicated normalized patterns. */
export function parseIgnorePatterns(raw: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const line of raw.split(/\r?\n/)) {
    const entry = normalizeIgnoreEntry(line)
    if (!entry) continue
    const key = entry.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(entry)
  }
  return out
}

/** Format ignore pattern list into multiline textarea text. */
export function formatIgnorePatterns(patterns: readonly string[]): string {
  return patterns.join('\n')
}

interface CompiledIgnoreRule {
  dirOnly: boolean
  hasSlash: boolean
  regex: RegExp
}

function globToRegex(glob: string): RegExp {
  let out = '^'
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*'
        i += 1
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  out += '$'
  return new RegExp(out)
}

function compileRule(rawPattern: string): CompiledIgnoreRule | null {
  const entry = normalizeIgnoreEntry(rawPattern)
  if (!entry) return null
  const dirOnly = entry.endsWith('/')
  const body = entry.replace(/\/+$/, '').toLowerCase()
  if (!body) return null
  return {
    dirOnly,
    hasSlash: body.includes('/'),
    regex: globToRegex(body),
  }
}

/** Compile ignore rules into a fast relative-path predicate. */
export function compileSyncIgnoreMatcher(
  patterns: readonly string[],
): (relPath: string, isDir: boolean) => boolean {
  const rules: CompiledIgnoreRule[] = []
  for (const pat of patterns) {
    const compiled = compileRule(pat)
    if (compiled) rules.push(compiled)
  }
  if (rules.length === 0) {
    return () => false
  }

  return (relPath: string, isDir: boolean): boolean => {
    const normalized = relPath
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/{2,}/g, '/')
      .toLowerCase()
    if (!normalized) return false

    const segments = normalized.split('/')
    const lastIdx = segments.length - 1
    const ancestorNames = segments.slice(0, lastIdx)
    const ancestorPrefixes: string[] = []
    for (let i = 1; i <= lastIdx; i += 1) {
      ancestorPrefixes.push(segments.slice(0, i).join('/'))
    }

    for (const rule of rules) {
      if (rule.hasSlash) {
        if (rule.dirOnly) {
          if ((isDir && rule.regex.test(normalized)) || ancestorPrefixes.some((p) => rule.regex.test(p))) {
            return true
          }
        } else if (rule.regex.test(normalized) || ancestorPrefixes.some((p) => rule.regex.test(p))) {
          return true
        }
      } else if (rule.dirOnly) {
        if ((isDir && rule.regex.test(segments[lastIdx])) || ancestorNames.some((s) => rule.regex.test(s))) {
          return true
        }
      } else if (segments.some((s) => rule.regex.test(s))) {
        return true
      }
    }

    return false
  }
}
