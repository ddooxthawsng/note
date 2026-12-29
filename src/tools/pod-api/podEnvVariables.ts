export type ActivePodEnv = 'sit' | 'uat' | 'ALL'

export interface EnvItemLike {
  envKey?: string
  key?: string
  envValue?: string
  value?: string
  isSecret: boolean
  description?: string | null
  desc?: string | null
  updatedAt?: number | null
  updatedBy?: string | null
}

export interface LogicalEnvPair<TItem extends EnvItemLike = EnvItemLike> {
  baseKey: string
  sourceId: string
  sourceLabel: string
  friendlyTitle: string
  isSecret: boolean
  sitItem: TItem | null
  uatItem: TItem | null
  commonItem: TItem | null
  hasDiff: boolean
}

export interface EnvSourceMeta {
  id: string
  label: string
  order: number
}

export const ENV_SOURCE_ORDER: EnvSourceMeta[] = [
  { id: 'qldmtc', label: 'qldmtc', order: 1 },
  { id: 'qldtxdcb', label: 'qldtxdcb', order: 2 },
  { id: 'qlksgtc', label: 'qlksgtc', order: 3 },
  { id: 'qlnvkhsk', label: 'qlnvkhsk', order: 4 },
  { id: 'iam-be', label: 'iam-be & SSO', order: 10 },
  { id: 'fis', label: 'fis', order: 11 },
  { id: 'qlvb', label: 'qlvb', order: 12 },
  { id: 'qldthd', label: 'qldthd', order: 13 },
  { id: 'qlcb', label: 'qlcb', order: 14 },
  { id: 'qlts', label: 'qlts', order: 15 },
  { id: 'dmdc-khv', label: 'dmdc & khv', order: 16 },
  { id: 'platform', label: 'platform & Ingress', order: 17 },
  { id: 'custom', label: 'Tuỳ chỉnh', order: 99 },
]

const SOURCE_ORDER_MAP = new Map(ENV_SOURCE_ORDER.map((m) => [m.id, m]))

function getItemKey(item: EnvItemLike): string {
  return (item.envKey ?? item.key ?? '').trim().toUpperCase()
}

function getItemValue(item: EnvItemLike): string {
  return String(item.envValue ?? item.value ?? '')
}

export function parseEnvKeySuffix(envKey: string): {
  baseKey: string
  env: 'sit' | 'uat' | 'common'
} {
  const upper = String(envKey || '').trim().toUpperCase()
  const m = upper.match(/^(.+)_(SIT|UAT)$/)
  if (m) {
    return {
      baseKey: m[1],
      env: m[2] === 'SIT' ? 'sit' : 'uat',
    }
  }
  return { baseKey: upper, env: 'common' }
}

function buildFriendlyTitle(baseKey: string): string {
  if (baseKey === 'IAM_K8S_URL') return 'URL nội bộ K8s IAM'
  if (baseKey === 'IAM_INGRESS_URL') return 'URL Public Ingress IAM'
  if (baseKey === 'KEYCLOAK_K8S_URL') return 'URL nội bộ Keycloak SSO'
  if (baseKey === 'IAM_BASIC_DMTC') return 'Basic Auth IAM S2S (QLDMTC)'
  if (baseKey === 'IAM_BASIC_KSG') return 'Basic Auth IAM S2S (QLKSGTC)'
  if (baseKey === 'CDT_INGRESS') return 'URL Public Ingress CDT'
  if (baseKey === 'FIS_PARTNER_URL') return 'URL FIS Partner Open API'
  if (baseKey === 'FIS_DATA_API_URL') return 'URL FIS Data API Service'
  if (baseKey === 'FIS_CATEGORY_URL') return 'URL FIS Category Service'
  if (baseKey === 'STORAGE_K8S_URL') return 'URL Storage Service'
  if (baseKey === 'WORKFLOW_K8S_URL') return 'URL Workflow Engine'
  if (baseKey === 'NOTIFY_K8S_URL') return 'URL Notify Service'
  if (baseKey === 'SIGN_URL') return 'URL Sign CA Service'
  if (baseKey === 'DMDC_K8S_URL') return 'URL DMDC Gateway'
  if (baseKey === 'KHV_K8S_URL') return 'URL KHV Gateway'

  if (baseKey.endsWith('_K8S_URL')) {
    const mod = baseKey.replace(/_K8S_URL$/, '')
    return `URL nội bộ K8s (${mod})`
  }
  if (baseKey.endsWith('_API_KEY')) {
    const mod = baseKey.replace(/_API_KEY$/, '')
    return `API Key tích hợp (${mod})`
  }
  if (baseKey.startsWith('QLVB_PASS_')) {
    const mod = baseKey.replace(/^QLVB_PASS_/, '')
    return `Mật khẩu tích hợp QLVB (${mod})`
  }
  if (baseKey.startsWith('WF_BASIC_')) {
    const mod = baseKey.replace(/^WF_BASIC_/, '')
    return `Basic Auth Workflow (${mod})`
  }
  return baseKey
}

export function classifyEnvBaseKeySource(baseKey: string): {
  sourceId: string
  sourceLabel: string
  friendlyTitle: string
} {
  const k = String(baseKey || '').trim().toUpperCase()
  let sourceId = 'custom'
  if (/^QLDMTC_|_DMTC$/.test(k)) sourceId = 'qldmtc'
  else if (/^QLDTXDCB_|_DTXDCB$/.test(k)) sourceId = 'qldtxdcb'
  else if (/^QLKSGTC_|_KSG(?:TC)?$/.test(k)) sourceId = 'qlksgtc'
  else if (/^QLNVKHSK_|_NVKHSK$/.test(k)) sourceId = 'qlnvkhsk'
  else if (/^IAM_|^KEYCLOAK_/.test(k)) sourceId = 'iam-be'
  else if (/^FIS_/.test(k)) sourceId = 'fis'
  else if (/^QLVB_/.test(k)) sourceId = 'qlvb'
  else if (/^QLCB_/.test(k)) sourceId = 'qlcb'
  else if (/^QLTS_/.test(k)) sourceId = 'qlts'
  else if (/^QLDTHD_|_DTHD$/.test(k)) sourceId = 'qldthd'
  else if (/^DMDC_|^KHV_/.test(k)) sourceId = 'dmdc-khv'
  else if (/^(?:STORAGE_|WORKFLOW_|WF_|NOTIFY_|SIGN_|CDT_INGRESS)/.test(k)) sourceId = 'platform'

  const meta = SOURCE_ORDER_MAP.get(sourceId) || SOURCE_ORDER_MAP.get('custom')!
  return {
    sourceId: meta.id,
    sourceLabel: meta.label,
    friendlyTitle: buildFriendlyTitle(k),
  }
}

export function buildLogicalEnvPairs<TItem extends EnvItemLike>(
  items: TItem[],
): Array<LogicalEnvPair<TItem>> {
  const map = new Map<string, LogicalEnvPair<TItem>>()

  for (const item of items) {
    const fullKey = getItemKey(item)
    if (!fullKey) continue
    const { baseKey, env } = parseEnvKeySuffix(fullKey)
    let entry = map.get(baseKey)
    if (!entry) {
      const cls = classifyEnvBaseKeySource(baseKey)
      entry = {
        baseKey,
        sourceId: cls.sourceId,
        sourceLabel: cls.sourceLabel,
        friendlyTitle: cls.friendlyTitle,
        isSecret: Boolean(item.isSecret),
        sitItem: null,
        uatItem: null,
        commonItem: null,
        hasDiff: false,
      }
      map.set(baseKey, entry)
    }
    if (item.isSecret) entry.isSecret = true
    if (env === 'sit') entry.sitItem = item
    else if (env === 'uat') entry.uatItem = item
    else entry.commonItem = item
  }

  const pairs = Array.from(map.values())
  for (const pair of pairs) {
    if (pair.sitItem && pair.uatItem && !pair.isSecret) {
      pair.hasDiff = getItemValue(pair.sitItem) !== getItemValue(pair.uatItem)
    } else if ((pair.sitItem && !pair.uatItem) || (!pair.sitItem && pair.uatItem)) {
      pair.hasDiff = true
    } else {
      pair.hasDiff = false
    }
  }

  pairs.sort((a, b) => {
    const oa = SOURCE_ORDER_MAP.get(a.sourceId)?.order ?? 99
    const ob = SOURCE_ORDER_MAP.get(b.sourceId)?.order ?? 99
    if (oa !== ob) return oa - ob
    return a.baseKey.localeCompare(b.baseKey)
  })

  return pairs
}

export function expandSharedEnvWithActiveAliases<TItem extends EnvItemLike>(
  items: TItem[],
  activeEnv: ActivePodEnv,
): TItem[] {
  if (activeEnv === 'ALL') return items
  const existingKeys = new Set(items.map((it) => getItemKey(it)).filter(Boolean))
  const suffix = activeEnv === 'sit' ? '_SIT' : '_UAT'
  const out = [...items]

  for (const item of items) {
    const fullKey = getItemKey(item)
    if (!fullKey.endsWith(suffix)) continue
    const baseKey = fullKey.slice(0, -suffix.length)
    if (!baseKey || existingKeys.has(baseKey)) continue
    existingKeys.add(baseKey)
    const label = activeEnv.toUpperCase()
    const descText = `[Tự động theo ${label}] ${item.description ?? item.desc ?? fullKey}`
    out.push({
      ...item,
      ...(item.envKey !== undefined ? { envKey: baseKey } : {}),
      ...(item.key !== undefined ? { key: baseKey } : {}),
      ...(item.description !== undefined ? { description: descText } : {}),
      ...(item.desc !== undefined ? { desc: descText } : {}),
    })
  }

  return out
}

export function countEnvVarReferences<
  TCmd extends { id: string; name: string; command: string },
>(commands: TCmd[]): Map<string, TCmd[]> {
  const result = new Map<string, TCmd[]>()
  const seenPerKey = new Map<string, Set<string>>()
  const re = /\{\{([A-Za-z0-9_.-]+)\}\}/g

  for (const cmd of commands) {
    const text = cmd.command || ''
    re.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      const key = match[1].toUpperCase()
      let seen = seenPerKey.get(key)
      if (!seen) {
        seen = new Set()
        seenPerKey.set(key, seen)
      }
      if (seen.has(cmd.id)) continue
      seen.add(cmd.id)
      const list = result.get(key)
      if (list) list.push(cmd)
      else result.set(key, [cmd])
    }
  }

  return result
}

function stripEnvTag(name: string): string {
  return String(name || '').trim().replace(/^\[(SIT|UAT)\]\s*/i, '')
}

function isInEnv<T extends { id: string; name: string }>(item: T, env: 'sit' | 'uat'): boolean {
  const idLower = item.id.toLowerCase()
  if (idLower.includes(`_${env}_`)) return true
  const tagRe = new RegExp(`^\\[${env}\\]`, 'i')
  return tagRe.test(item.name.trim())
}

export function findEnvTwinCommand<TCmd extends { id: string; name: string }>(
  current: TCmd,
  targetEnv: 'sit' | 'uat',
  allCommands: TCmd[],
): TCmd | null {
  const idMatch = current.id.match(/^cdt_(sit|uat)_(.+)$/i)
  if (idMatch) {
    const targetId = `cdt_${targetEnv}_${idMatch[2]}`
    const exact = allCommands.find((c) => c.id === targetId)
    if (exact) return exact
  }
  const cleanName = stripEnvTag(current.name).toLowerCase()
  if (!cleanName) return null
  return (
    allCommands.find(
      (c) =>
        c.id !== current.id &&
        isInEnv(c, targetEnv) &&
        stripEnvTag(c.name).toLowerCase() === cleanName,
    ) ?? null
  )
}

export function findEnvTwinPreset<TPreset extends { id: string; name: string }>(
  current: TPreset,
  targetEnv: 'sit' | 'uat',
  allPresets: TPreset[],
): TPreset | null {
  const idMatch = current.id.match(/^preset_(sit|uat)_(.+)$/i)
  if (idMatch) {
    const targetId = `preset_${targetEnv}_${idMatch[2]}`
    const exact = allPresets.find((p) => p.id === targetId)
    if (exact) return exact
  }
  const cleanName = stripEnvTag(current.name).toLowerCase()
  if (!cleanName) return null
  return (
    allPresets.find(
      (p) =>
        p.id !== current.id &&
        isInEnv(p, targetEnv) &&
        stripEnvTag(p.name).toLowerCase() === cleanName,
    ) ?? null
  )
}
