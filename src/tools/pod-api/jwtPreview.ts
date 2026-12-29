export interface JwtClaimSummary {
  clientId: string | null
  subject: string | null
  audiences: string[]
  issuer: string | null
  scope: string | null
  issuedAtMs: number | null
  expiresAtMs: number | null
}

export type DecodedJwtResult =
  | {
      isJwt: true
      header: Record<string, unknown>
      payload: Record<string, unknown>
      summary: JwtClaimSummary
    }
  | { isJwt: false }

function decodeBase64UrlToUtf8(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
    const padLen = (4 - (normalized.length % 4)) % 4
    const padded = normalized + '='.repeat(padLen)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  } catch {
    return null
  }
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
  }
  return null
}

function extractAudiences(aud: unknown): string[] {
  if (typeof aud === 'string' && aud.trim().length > 0) return [aud.trim()]
  if (Array.isArray(aud)) {
    return aud.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  }
  return []
}

function extractScope(payload: Record<string, unknown>): string | null {
  const raw = payload.scope ?? payload.scp
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim()
  if (Array.isArray(raw)) {
    const items = raw.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    return items.length > 0 ? items.join(' ') : null
  }
  return null
}

function parseEpochMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return Math.round(value * 1000)
}

export function decodeJwtPayloadSafe(rawToken: string): DecodedJwtResult {
  const stripped = (rawToken || '').trim().replace(/^Bearer\s+/i, '').trim()
  if (!stripped) return { isJwt: false }

  const parts = stripped.split('.')
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    return { isJwt: false }
  }

  const headerText = decodeBase64UrlToUtf8(parts[0])
  const payloadText = decodeBase64UrlToUtf8(parts[1])
  if (!headerText || !payloadText) return { isJwt: false }

  try {
    const header = asPlainObject(JSON.parse(headerText))
    const payload = asPlainObject(JSON.parse(payloadText))
    if (!header || !payload) return { isJwt: false }

    return {
      isJwt: true,
      header,
      payload,
      summary: {
        clientId: firstNonEmptyString(payload.client_id, payload.clientId, payload.azp),
        subject: firstNonEmptyString(payload.sub),
        audiences: extractAudiences(payload.aud),
        issuer: firstNonEmptyString(payload.iss),
        scope: extractScope(payload),
        issuedAtMs: parseEpochMs(payload.iat),
        expiresAtMs: parseEpochMs(payload.exp),
      },
    }
  } catch {
    return { isJwt: false }
  }
}

export function maskTokenMiddle(rawToken: string): string {
  const token = (rawToken || '').trim()
  if (token.length <= 16) return '••••••••'
  return `${token.slice(0, 8)}…${token.slice(-6)}`
}
