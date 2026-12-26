import type { RedactionResult } from './types.ts'

const RULES: Array<{
  type: string
  re: RegExp
  replace: (...args: string[]) => string
}> = [
  {
    type: 'private_key',
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: () => '[REDACTED_PRIVATE_KEY]',
  },
  {
    type: 'jwt',
    re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replace: () => '[REDACTED_JWT]',
  },
  {
    type: 'auth_header',
    re: /(Authorization\s*[:=]\s*(?:Bearer|Basic)\s+)(?!\[REDACTED_)[^\s"',;}\]]+/gi,
    replace: (_m, prefix) => `${prefix}[REDACTED_AUTH]`,
  },
  {
    type: 'oracle_jdbc',
    re: /(jdbc:oracle:thin:[^/\s@:]+\/)(?!\[REDACTED_)([^@\s"';,]+)(@)/gi,
    replace: (_m, prefix, _pass, at) => `${prefix}[REDACTED_DB_PASS]${at}`,
  },
  {
    type: 'db_url',
    re: /((?:jdbc:[a-z0-9:]+|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^/\s:@]+:)(?!\[REDACTED_)([^@\s"';,]+)(@)/gi,
    replace: (_m, prefix, _pass, at) => `${prefix}[REDACTED_DB_PASS]${at}`,
  },
  {
    type: 'cookie',
    re: /((?:Set-)?Cookie\s*[:=]\s*)(?!\[REDACTED_)[^\r\n]+/gi,
    replace: (_m, prefix) => `${prefix}[REDACTED_COOKIE]`,
  },
  {
    type: 'machine_token',
    re: /\btnm_[a-f0-9]{16,}\b/gi,
    replace: () => '[REDACTED_MACHINE_TOKEN]',
  },
  {
    type: 'secret_kv',
    re: /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|x-api-key)\s*[:=]\s*["']?)(?!\[REDACTED_)([^"'\s,;}\]]{4,})/gi,
    replace: (_m, prefix) => `${prefix}[REDACTED_SECRET]`,
  },
]

export function redactSensitiveLogText(input: string): RedactionResult {
  if (!input || typeof input !== 'string') {
    return { redactedText: '', redactedCount: 0, countsByType: {} }
  }
  let text = input
  const countsByType: Record<string, number> = {}
  let total = 0

  for (const rule of RULES) {
    rule.re.lastIndex = 0
    let count = 0
    text = text.replace(rule.re, (...args) => {
      count += 1
      return rule.replace(...(args as string[]))
    })
    if (count > 0) {
      countsByType[rule.type] = count
      total += count
    }
  }

  return {
    redactedText: text,
    redactedCount: total,
    countsByType,
  }
}
