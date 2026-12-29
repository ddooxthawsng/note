import type { CloudApiTokenPreset, CloudShellCommand } from './buildApiClient'

export function isTokenEndpointCommand(cmd: { id?: string; name?: string; command: string }): boolean {
  if (/_iam_token(?:_|$)/i.test((cmd.id || '').trim())) return true
  return /\/oauth2\/token\b/i.test(cmd.command || '')
}

export function detectPresetEnv(preset: CloudApiTokenPreset): 'sit' | 'uat' | null {
  const id = (preset.id || '').toLowerCase()
  const name = (preset.name || '').trim()
  const url = preset.config?.url || ''
  if (/^\[sit\]/i.test(name) || /_sit_/i.test(id) || /_SIT\b/.test(url)) return 'sit'
  if (/^\[uat\]/i.test(name) || /_uat_/i.test(id) || /_UAT\b/.test(url)) return 'uat'
  return null
}

function compactSideLabel(side: string): string {
  const trimmed = side.trim()
  if (!trimmed) return ''
  const firstWord = trimmed.split(/\s+/)[0] || trimmed
  return firstWord
}

export function formatShortTokenPresetLabel(
  preset: Pick<CloudApiTokenPreset, 'name' | 'senderApp' | 'receiverApp'>,
  stripEnvPrefix = true,
): string {
  let clean = (preset.name || '').trim()
  if (stripEnvPrefix) {
    clean = clean.replace(/^\[(SIT|UAT)\]\s*/i, '')
  }
  if (!clean) {
    return `${preset.senderApp || '?'} → ${preset.receiverApp || '?'}`
  }
  if (clean.includes('→')) {
    const [left, right] = clean.split('→')
    const shortLeft = compactSideLabel(left || '')
    const shortRight = compactSideLabel(right || '')
    if (shortLeft && shortRight) return `${shortLeft} → ${shortRight}`
  }
  return clean.length > 26 ? `${clean.slice(0, 24)}…` : clean
}

export function extractShortEndpointPath(command: string): string {
  const normalized = String(command || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\\^]\s*\n\s*/g, ' ')
    .trim()
  const m = normalized.match(/['"]?((?:https?:\/\/|\{\{[A-Za-z0-9_.-]+\}\})[^\s'"]+)['"]?/)
  const url = m ? m[1] : ''
  if (!url) return ''
  const trimmed = url.trim()
  if (/^\{\{[A-Za-z0-9_.-]+\}\}/.test(trimmed)) {
    const stripped = trimmed.replace(/^\{\{[A-Za-z0-9_.-]+\}\}/, '')
    return stripped || trimmed
  }
  try {
    const parsed = new URL(trimmed)
    return `${parsed.pathname}${parsed.search}` || parsed.host
  } catch {
    return trimmed
  }
}

export function findMatchingTokenEndpointCommand(opts: {
  preset?: CloudApiTokenPreset | null
  envId?: string
  commands: CloudShellCommand[]
}): CloudShellCommand | null {
  const tokenCmds = opts.commands.filter((c) => isTokenEndpointCommand(c))
  if (tokenCmds.length === 0) return null
  const targetEnv = (
    (opts.preset ? detectPresetEnv(opts.preset) : null) ||
    opts.envId ||
    ''
  )
    .trim()
    .toLowerCase()
  if (targetEnv === 'sit' || targetEnv === 'uat') {
    const matched = tokenCmds.find((c) => {
      const cmdEnv = (c.meta?.podTarget?.envId || '').trim().toLowerCase()
      if (cmdEnv === targetEnv) return true
      if (new RegExp(`^\\[${targetEnv}\\]`, 'i').test(c.name.trim())) return true
      return new RegExp(`^cdt_${targetEnv}_`, 'i').test(c.id || '')
    })
    if (matched) return matched
  }
  return tokenCmds[0] ?? null
}

const HEALTH_OR_PUBLIC_RE = /\/actuator\/health\b|\/runtime-config\.json\b|\/\.well-known\//i

export function suggestTokenPresetsForCommand(opts: {
  command: string
  groupTag: string
  envId?: string
  presets: CloudApiTokenPreset[]
}): CloudApiTokenPreset[] {
  const cmd = (opts.command || '').trim()
  if (!cmd) return []
  if (isTokenEndpointCommand({ command: cmd })) return []
  if (HEALTH_OR_PUBLIC_RE.test(cmd)) return []

  const envLower = (opts.envId || '').trim().toLowerCase()
  const pool =
    envLower === 'sit' || envLower === 'uat'
      ? opts.presets.filter((p) => detectPresetEnv(p) === envLower)
      : opts.presets
  if (pool.length === 0) return []

  const group = (opts.groupTag || '').trim().toUpperCase()
  const cmdUpper = cmd.toUpperCase()

  const preferredSlugs: string[] = []
  if (cmdUpper.includes('FIS_CATEGORY')) {
    preferredSlugs.push('qlts_fis')
  } else if (group === 'FIS' || cmdUpper.includes('FIS_PARTNER') || cmdUpper.includes('FIS_DATA_API')) {
    preferredSlugs.push('dmtc_fis', 'ksgtc_fis')
  } else if (group === 'QLVB' || cmdUpper.includes('QLVB_K8S_URL')) {
    preferredSlugs.push('nvkhsk_qlvb', 'dmtc_qlvb')
  } else if (group === 'QLTS' || cmdUpper.includes('QLTS_K8S_URL')) {
    preferredSlugs.push('dmtc_qlts')
  } else if (group === 'QLDTHD' || cmdUpper.includes('QLDTHD_K8S_URL')) {
    preferredSlugs.push('dmtc_qldthd')
  } else if (cmdUpper.includes('KHV_K8S_URL')) {
    preferredSlugs.push('qlts_khv')
  } else if (group === 'QLDMTC' || cmdUpper.includes('QLDMTC_K8S_URL')) {
    if (/\/external\//i.test(cmd)) preferredSlugs.push('ksgtc_dmtc', 'dmtc_self')
    else preferredSlugs.push('dmtc_self', 'ksgtc_dmtc')
  } else if (group === 'QLDTXDCB' || cmdUpper.includes('QLDTXDCB_K8S_URL')) {
    if (/\/external\//i.test(cmd)) preferredSlugs.push('ksgtc_dtxdcb', 'dtxdcb_self')
    else preferredSlugs.push('dtxdcb_self', 'ksgtc_dtxdcb')
  } else if (group === 'QLKSGTC' || cmdUpper.includes('QLKSGTC_K8S_URL')) {
    preferredSlugs.push('ksgtc_self')
  } else if (group === 'QLNVKHSK' || cmdUpper.includes('QLNVKHSK_K8S_URL')) {
    preferredSlugs.push('nvkhsk_self')
  } else if (group === 'IAM' || cmdUpper.includes('IAM_K8S_URL')) {
    preferredSlugs.push('dmtc_iam', 'ksgtc_iam')
  } else if (/STORAGE|NOTIFY|SIGN/i.test(group) || /STORAGE_K8S_URL|NOTIFY_K8S_URL|SIGN_URL/.test(cmdUpper)) {
    preferredSlugs.push('dmtc_self')
  }

  const scored: Array<{ preset: CloudApiTokenPreset; score: number }> = []
  for (const preset of pool) {
    const idLower = (preset.id || '').toLowerCase()
    const slugIdx = preferredSlugs.findIndex((slug) => idLower.endsWith(`_${slug}`))
    if (slugIdx >= 0) {
      scored.push({ preset, score: 100 - slugIdx * 10 })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, 3).map((s) => s.preset)
}
