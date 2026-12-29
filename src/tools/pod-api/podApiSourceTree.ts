export type PodApiTreeMode = 'source' | 'caller'
export type PodApiSourceSection = 'cdt-src' | 'shared-src' | 'custom-src'

export interface PodApiTreeLeaf<TCmd> {
  command: TCmd
  cleanTitle: string
}

export interface PodApiTreeSubFolder<TCmd> {
  id: string
  label: string
  items: Array<PodApiTreeLeaf<TCmd>>
}

export interface PodApiTreeSourceNode<TCmd> {
  id: string
  label: string
  subtitle: string
  section: PodApiSourceSection
  badgeKind: 'be' | 'fe' | 'service'
  defaultGroupTag: string
  totalCount: number
  subFolders: Array<PodApiTreeSubFolder<TCmd>>
}

export interface AuthPresetTreeSourceNode<TPreset> {
  id: string
  label: string
  subtitle: string
  presets: TPreset[]
}

export interface TreeCommandLike {
  id: string
  name: string
  command: string
  groupTag?: string
  group?: string
  meta?: {
    tokenPresetId?: string
    podTarget?: {
      workload?: string
      envId?: string
    }
  }
  tokenPresetId?: string
  podTarget?: {
    workload?: string
    envId?: string
  }
}

export interface TreePresetLike {
  id: string
  name: string
  senderApp?: string
}

interface SourceMetaDef {
  id: string
  label: string
  subtitle: string
  section: PodApiSourceSection
  badgeKind: 'be' | 'fe' | 'service'
  defaultGroupTag: string
  order: number
}

const SOURCE_DEFS: Record<string, SourceMetaDef> = {
  qldmtc: {
    id: 'qldmtc',
    label: 'qldmtc',
    subtitle: 'Định mức tiêu chuẩn',
    section: 'cdt-src',
    badgeKind: 'be',
    defaultGroupTag: 'QLDMTC',
    order: 1,
  },
  'qldmtc-fe': {
    id: 'qldmtc-fe',
    label: 'qldmtc-fe',
    subtitle: 'FE Định mức TC',
    section: 'cdt-src',
    badgeKind: 'fe',
    defaultGroupTag: 'HEALTH-FE',
    order: 2,
  },
  qldtxdcb: {
    id: 'qldtxdcb',
    label: 'qldtxdcb',
    subtitle: 'Đầu tư XDCB',
    section: 'cdt-src',
    badgeKind: 'be',
    defaultGroupTag: 'QLDTXDCB',
    order: 3,
  },
  'qldtxdcb-fe': {
    id: 'qldtxdcb-fe',
    label: 'qldtxdcb-fe',
    subtitle: 'FE Đầu tư XDCB',
    section: 'cdt-src',
    badgeKind: 'fe',
    defaultGroupTag: 'HEALTH-FE',
    order: 4,
  },
  qlksgtc: {
    id: 'qlksgtc',
    label: 'qlksgtc',
    subtitle: 'Khảo sát & Giám sát TC',
    section: 'cdt-src',
    badgeKind: 'be',
    defaultGroupTag: 'QLKSGTC',
    order: 5,
  },
  'qlksgtc-fe': {
    id: 'qlksgtc-fe',
    label: 'qlksgtc-fe',
    subtitle: 'FE Khảo sát GSTC',
    section: 'cdt-src',
    badgeKind: 'fe',
    defaultGroupTag: 'HEALTH-FE',
    order: 6,
  },
  qlnvkhsk: {
    id: 'qlnvkhsk',
    label: 'qlnvkhsk',
    subtitle: 'Kế hoạch & Sáng kiến',
    section: 'cdt-src',
    badgeKind: 'be',
    defaultGroupTag: 'QLNVKHSK',
    order: 7,
  },
  'qlnvkhsk-fe': {
    id: 'qlnvkhsk-fe',
    label: 'qlnvkhsk-fe',
    subtitle: 'FE KH & Sáng kiến',
    section: 'cdt-src',
    badgeKind: 'fe',
    defaultGroupTag: 'HEALTH-FE',
    order: 8,
  },
  'iam-be': {
    id: 'iam-be',
    label: 'iam-be',
    subtitle: 'IAM SSO & Phân quyền',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'IAM',
    order: 20,
  },
  fis: {
    id: 'fis',
    label: 'fis',
    subtitle: 'Quản lý hàng dự trữ',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'FIS',
    order: 21,
  },
  qlvb: {
    id: 'qlvb',
    label: 'qlvb-be',
    subtitle: 'Quản lý văn bản',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'QLVB',
    order: 22,
  },
  qldthd: {
    id: 'qldthd',
    label: 'qldthd',
    subtitle: 'Đấu thầu & Hợp đồng',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'QLDTHD',
    order: 23,
  },
  qlcb: {
    id: 'qlcb',
    label: 'qlcb',
    subtitle: 'Tổ chức & Cán bộ',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'QLCB',
    order: 24,
  },
  qlts: {
    id: 'qlts',
    label: 'qlts',
    subtitle: 'Quản lý tài sản',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'QLTS',
    order: 25,
  },
  'dmdc-khv': {
    id: 'dmdc-khv',
    label: 'dmdc-khv',
    subtitle: 'Danh mục chung & KHV',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'DMDC-KHV',
    order: 26,
  },
  platform: {
    id: 'platform',
    label: 'platform',
    subtitle: 'Storage · Workflow · Notify · Sign',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'PLATFORM',
    order: 27,
  },
}

const CALLER_DEFS: Record<string, SourceMetaDef> = {
  qldmtc: { ...SOURCE_DEFS.qldmtc, order: 1 },
  qldtxdcb: { ...SOURCE_DEFS.qldtxdcb, order: 2 },
  qlksgtc: { ...SOURCE_DEFS.qlksgtc, order: 3 },
  qlnvkhsk: { ...SOURCE_DEFS.qlnvkhsk, order: 4 },
  qlts: { ...SOURCE_DEFS.qlts, section: 'shared-src', order: 5 },
  qldthd: { ...SOURCE_DEFS.qldthd, section: 'shared-src', order: 6 },
  'shared-platform': {
    id: 'shared-platform',
    label: 'system-public',
    subtitle: 'Hệ thống chung & Public API',
    section: 'shared-src',
    badgeKind: 'service',
    defaultGroupTag: 'API',
    order: 30,
  },
}

const GROUP_TO_SOURCE_ID: Record<string, string> = {
  QLDMTC: 'qldmtc',
  QLDTXDCB: 'qldtxdcb',
  QLKSGTC: 'qlksgtc',
  QLNVKHSK: 'qlnvkhsk',
  IAM: 'iam-be',
  FIS: 'fis',
  QLVB: 'qlvb',
  QLDTHD: 'qldthd',
  QLCB: 'qlcb',
  QLTS: 'qlts',
  'DMDC-KHV': 'dmdc-khv',
  PLATFORM: 'platform',
}

const TARGET_LABEL_MAP: Record<string, string> = {
  qldmtc: 'QLDMTC',
  'qldmtc-fe': 'QLDMTC-FE',
  qldtxdcb: 'QLDTXDCB',
  'qldtxdcb-fe': 'QLDTXDCB-FE',
  qlksgtc: 'QLKSGTC',
  'qlksgtc-fe': 'QLKSGTC-FE',
  qlnvkhsk: 'QLNVKHSK',
  'qlnvkhsk-fe': 'QLNVKHSK-FE',
  'iam-be': 'IAM',
  fis: 'FIS',
  qlvb: 'QLVB',
  qldthd: 'QLĐT-HĐ',
  qlcb: 'QLCB',
  qlts: 'QLTS',
  'dmdc-khv': 'DMDC-KHV',
  platform: 'PLATFORM',
}

const AUTH_SOURCE_META: Record<string, { label: string; subtitle: string; order: number }> = {
  qldmtc: { label: 'qldmtc', subtitle: 'Định mức tiêu chuẩn (gsgdck)', order: 1 },
  qlksgtc: { label: 'qlksgtc', subtitle: 'Khảo sát & Giám sát TC (APP_012)', order: 2 },
  qldtxdcb: { label: 'qldtxdcb', subtitle: 'Đầu tư XDCB (GDTCK)', order: 3 },
  qlnvkhsk: { label: 'qlnvkhsk', subtitle: 'Kế hoạch & Sáng kiến (app_019)', order: 4 },
  qlts: { label: 'qlts', subtitle: 'Quản lý tài sản', order: 5 },
  qldthd: { label: 'qldthd', subtitle: 'Đấu thầu & Hợp đồng', order: 6 },
  custom: { label: 'custom', subtitle: 'Khác / Cá nhân', order: 99 },
}

function getGroupTag(cmd: TreeCommandLike): string {
  return (cmd.groupTag || cmd.group || '').trim().toUpperCase()
}

function getWorkload(cmd: TreeCommandLike): string {
  return (cmd.meta?.podTarget?.workload || cmd.podTarget?.workload || '').trim().toLowerCase()
}

function getTokenPresetId(cmd: TreeCommandLike): string {
  return (cmd.meta?.tokenPresetId || cmd.tokenPresetId || '').trim()
}

function stripEnvPrefix(name: string): string {
  return name.trim().replace(/^\[(SIT|UAT)\]\s*/i, '')
}

function stripLeadingBracketTag(name: string): { tag: string | null; rest: string } {
  const m = name.trim().match(/^\[([^\]]+)\]\s*(.+)$/)
  if (!m) return { tag: null, rest: name.trim() }
  return { tag: m[1].trim(), rest: m[2].trim() }
}

function classifySourceIdAndSubFolder(cmd: TreeCommandLike): {
  sourceId: string
  subFolder: string
  cleanTitle: string
  isHealthOrFe: boolean
} {
  const group = getGroupTag(cmd)
  const workload = getWorkload(cmd)
  const urlAndCmd = (cmd.command || '').toLowerCase()
  const rawName = stripEnvPrefix(cmd.name || '')
  const { tag: leadingTag, rest: nameWithoutTag } = stripLeadingBracketTag(rawName)
  const nameLower = rawName.toLowerCase()

  // 1. Check HEALTH-FE / FE runtime-config / BE actuator health first
  if (
    group === 'HEALTH-FE' ||
    /(?:^|\/)(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-fe\b/.test(workload) ||
    /\b(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-fe\b/.test(nameLower)
  ) {
    const feMatch =
      workload.match(/(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-fe/) ||
      nameLower.match(/(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-fe/)
    if (feMatch) {
      return {
        sourceId: `${feMatch[1]}-fe`,
        subFolder: 'FE Health',
        cleanTitle: nameWithoutTag || rawName,
        isHealthOrFe: true,
      }
    }

    const beMatch =
      workload.match(/(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-service/) ||
      urlAndCmd.match(/\/(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-be\/actuator/) ||
      nameLower.match(/(qldmtc|qldtxdcb|qlksgtc|qlnvkhsk)-(?:service|be)/)
    if (beMatch) {
      return {
        sourceId: beMatch[1],
        subFolder: 'Health & Actuator',
        cleanTitle: nameWithoutTag || rawName,
        isHealthOrFe: true,
      }
    }
  }

  // 2. Map standard groupTag to canonical source node
  const mappedId = GROUP_TO_SOURCE_ID[group]
  const sourceId = mappedId || `custom:${group || 'KHAC'}`

  // 3. Sub-folder & cleanTitle rules per source
  if (
    sourceId === 'qldmtc' ||
    sourceId === 'qldtxdcb' ||
    sourceId === 'qlksgtc' ||
    sourceId === 'qlnvkhsk' ||
    sourceId.startsWith('custom:')
  ) {
    const colonMatch = nameWithoutTag.match(/^([^:]{2,24}):\s*(.+)$/)
    if (colonMatch) {
      return {
        sourceId,
        subFolder: colonMatch[1].trim(),
        cleanTitle: colonMatch[2].trim(),
        isHealthOrFe: false,
      }
    }
    return {
      sourceId,
      subFolder: 'Chung',
      cleanTitle: nameWithoutTag || rawName,
      isHealthOrFe: false,
    }
  }

  if (sourceId === 'platform') {
    const tagLower = (leadingTag || '').toLowerCase()
    if (tagLower.includes('storage')) {
      return { sourceId, subFolder: 'Storage Service', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    if (tagLower.includes('workflow')) {
      return { sourceId, subFolder: 'Workflow Engine', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    return { sourceId, subFolder: 'Notify & Sign CA', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }

  if (sourceId === 'iam-be') {
    if (urlAndCmd.includes('/oauth2/token') || urlAndCmd.includes('/.well-known/')) {
      return { sourceId, subFolder: 'OAuth2 Token & OIDC', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    if (urlAndCmd.includes('/authz/')) {
      return { sourceId, subFolder: 'Authz Permissions', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    if (urlAndCmd.includes('/actuator/')) {
      return { sourceId, subFolder: 'Health', cleanTitle: nameWithoutTag, isHealthOrFe: true }
    }
    return { sourceId, subFolder: 'User & Module Directory', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }

  if (sourceId === 'fis') {
    if (urlAndCmd.includes('stock') || urlAndCmd.includes('preservation')) {
      return { sourceId, subFolder: 'Tồn kho & Bảo quản', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    if (
      urlAndCmd.includes('decision') ||
      urlAndCmd.includes('voucher') ||
      urlAndCmd.includes('handover')
    ) {
      return { sourceId, subFolder: 'Quyết định & Phiếu kho', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    return { sourceId, subFolder: 'Danh mục & Kho', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }

  if (sourceId === 'qlvb') {
    if (urlAndCmd.includes('ext-doc')) {
      return { sourceId, subFolder: 'Văn bản đến (SSO/Org)', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    if (urlAndCmd.includes('ext-sign-result') || urlAndCmd.includes('/actuator/')) {
      return { sourceId, subFolder: 'Kết quả ký & Health', cleanTitle: nameWithoutTag, isHealthOrFe: urlAndCmd.includes('/actuator/') }
    }
    if (
      urlAndCmd.includes('documentservice') ||
      urlAndCmd.includes('textbook') ||
      urlAndCmd.includes('getlistgroup')
    ) {
      return { sourceId, subFolder: 'Danh mục & Sổ VB', cleanTitle: nameWithoutTag, isHealthOrFe: false }
    }
    return { sourceId, subFolder: 'Văn bản đi & Trình ký', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }

  if (sourceId === 'qldthd') {
    return { sourceId, subFolder: 'Tích hợp & Hợp đồng', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }
  if (sourceId === 'qlcb') {
    return { sourceId, subFolder: 'Tổ chức & Đơn vị', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }
  if (sourceId === 'qlts') {
    return { sourceId, subFolder: 'Sửa chữa TBĐB & Health', cleanTitle: nameWithoutTag, isHealthOrFe: false }
  }
  return { sourceId, subFolder: 'Chung', cleanTitle: nameWithoutTag || rawName, isHealthOrFe: false }
}

function resolveCallerFromPreset(
  presetId: string,
  preset?: TreePresetLike | null,
): string | null {
  const idLower = presetId.toLowerCase()
  const m = idLower.match(/^preset_(?:sit|uat)_(dmtc|dtxdcb|ksgtc|nvkhsk|qlts|qldthd)_/)
  if (m) {
    const slug = m[1]
    if (slug === 'dmtc') return 'qldmtc'
    if (slug === 'dtxdcb') return 'qldtxdcb'
    if (slug === 'ksgtc') return 'qlksgtc'
    if (slug === 'nvkhsk') return 'qlnvkhsk'
    if (slug === 'qlts') return 'qlts'
    if (slug === 'qldthd') return 'qldthd'
  }
  const sender = (preset?.senderApp || '').trim().toLowerCase()
  if (sender === 'gsgdck') return 'qldmtc'
  if (sender === 'gdtck') return 'qldtxdcb'
  if (sender === 'app_012') return 'qlksgtc'
  if (sender === 'app_019') return 'qlnvkhsk'
  if (sender.startsWith('qlts')) return 'qlts'
  if (sender === 'qldthd') return 'qldthd'
  return null
}

function resolveCallerFromSecretVars(commandText: string): string | null {
  const upper = (commandText || '').toUpperCase()
  if (/(?:IAM_BASIC_KSG_|QLVB_PASS_KSGTC_|WF_BASIC_KSGTC_)/.test(upper)) return 'qlksgtc'
  if (/(?:IAM_BASIC_DMTC_|QLVB_PASS_DMTC_|WF_BASIC_DMTC_)/.test(upper)) return 'qldmtc'
  if (/(?:QLVB_PASS_DTXDCB_|WF_BASIC_DTXDCB_)/.test(upper)) return 'qldtxdcb'
  if (/(?:QLVB_PASS_NVKHSK_|WF_BASIC_NVKHSK_)/.test(upper)) return 'qlnvkhsk'
  return null
}

export function buildPodApiSourceTree<TCmd extends TreeCommandLike>(
  commands: TCmd[],
  mode: PodApiTreeMode = 'source',
  presetsMap?: Map<string, TreePresetLike>,
): Array<PodApiTreeSourceNode<TCmd>> {
  const nodeMap = new Map<
    string,
    {
      meta: SourceMetaDef
      subMap: Map<string, Array<PodApiTreeLeaf<TCmd>>>
    }
  >()

  const getOrCreateNode = (meta: SourceMetaDef) => {
    let entry = nodeMap.get(meta.id)
    if (!entry) {
      entry = { meta, subMap: new Map() }
      nodeMap.set(meta.id, entry)
    }
    return entry
  }

  for (const cmd of commands) {
    const classified = classifySourceIdAndSubFolder(cmd)

    if (mode === 'source') {
      let meta = SOURCE_DEFS[classified.sourceId]
      if (!meta) {
        const groupLabel = classified.sourceId.replace(/^custom:/, '') || 'KHAC'
        meta = {
          id: classified.sourceId,
          label: groupLabel.toLowerCase(),
          subtitle: 'Nhóm tuỳ chỉnh',
          section: 'custom-src',
          badgeKind: 'service',
          defaultGroupTag: groupLabel,
          order: 50,
        }
      }
      const entry = getOrCreateNode(meta)
      let list = entry.subMap.get(classified.subFolder)
      if (!list) {
        list = []
        entry.subMap.set(classified.subFolder, list)
      }
      list.push({ command: cmd, cleanTitle: classified.cleanTitle })
      continue
    }

    // mode === 'caller'
    const presetId = getTokenPresetId(cmd)
    const preset = presetId && presetsMap ? presetsMap.get(presetId) ?? null : null
    let callerId =
      (presetId ? resolveCallerFromPreset(presetId, preset) : null) ||
      resolveCallerFromSecretVars(cmd.command)

    if (!callerId) {
      const baseSrc = classified.sourceId.replace(/-fe$/, '')
      if (baseSrc === 'qldmtc' || baseSrc === 'qldtxdcb' || baseSrc === 'qlksgtc' || baseSrc === 'qlnvkhsk') {
        callerId = baseSrc
      } else {
        callerId = 'shared-platform'
      }
    }

    const meta = CALLER_DEFS[callerId] || CALLER_DEFS['shared-platform']
    const entry = getOrCreateNode(meta)

    const targetBase = classified.sourceId.replace(/-fe$/, '')
    let subFolderLabel: string
    if (callerId === 'shared-platform') {
      subFolderLabel = TARGET_LABEL_MAP[classified.sourceId] || classified.sourceId.replace(/^custom:/, '')
    } else if (classified.isHealthOrFe) {
      subFolderLabel = 'FE & Health'
    } else if (targetBase === callerId) {
      subFolderLabel = `API nội bộ ${callerId}`
    } else {
      const targetDisplay = TARGET_LABEL_MAP[classified.sourceId] || classified.sourceId.replace(/^custom:/, '').toUpperCase()
      subFolderLabel = `Gọi sang ${targetDisplay}`
    }

    let list = entry.subMap.get(subFolderLabel)
    if (!list) {
      list = []
      entry.subMap.set(subFolderLabel, list)
    }
    list.push({ command: cmd, cleanTitle: classified.cleanTitle })
  }

  return Array.from(nodeMap.values())
    .sort((a, b) => a.meta.order - b.meta.order || a.meta.label.localeCompare(b.meta.label))
    .map(({ meta, subMap }) => {
      const subFolders = Array.from(subMap.entries())
        .map(([label, items]) => ({
          id: `${meta.id}::${label}`,
          label,
          items,
        }))
        .sort((a, b) => {
          // Put internal / health at the end for tidy scanning
          const rank = (lbl: string) => {
            if (lbl.startsWith('Gọi sang ')) return 1
            if (lbl.startsWith('API nội bộ ')) return 2
            if (lbl.includes('Health')) return 3
            return 0
          }
          const ra = rank(a.label)
          const rb = rank(b.label)
          if (ra !== rb) return ra - rb
          return a.label.localeCompare(b.label, 'vi')
        })

      const totalCount = subFolders.reduce((acc, s) => acc + s.items.length, 0)
      return {
        id: meta.id,
        label: meta.label,
        subtitle: meta.subtitle,
        section: meta.section,
        badgeKind: meta.badgeKind,
        defaultGroupTag: meta.defaultGroupTag,
        totalCount,
        subFolders,
      }
    })
}

export function classifyAuthPresetSource(preset: TreePresetLike): string {
  const fromPreset = resolveCallerFromPreset(preset.id, preset)
  if (fromPreset) return fromPreset

  const nameBeforeArrow = stripEnvPrefix(preset.name || '').split(/→|->/)[0]?.trim().toLowerCase() || ''
  if (nameBeforeArrow.includes('qldmtc') || nameBeforeArrow.includes('gsgdck')) return 'qldmtc'
  if (nameBeforeArrow.includes('qlksgtc') || nameBeforeArrow.includes('ksg')) return 'qlksgtc'
  if (nameBeforeArrow.includes('qldtxdcb') || nameBeforeArrow.includes('gdtck')) return 'qldtxdcb'
  if (nameBeforeArrow.includes('qlnvkhsk') || nameBeforeArrow.includes('nvkhsk')) return 'qlnvkhsk'
  if (nameBeforeArrow.includes('qlts')) return 'qlts'
  if (nameBeforeArrow.includes('qlđt') || nameBeforeArrow.includes('qldthd')) return 'qldthd'
  return 'custom'
}

export function buildAuthPresetSourceTree<TPreset extends TreePresetLike>(
  presets: TPreset[],
): Array<AuthPresetTreeSourceNode<TPreset>> {
  const map = new Map<string, TPreset[]>()
  for (const preset of presets) {
    const key = classifyAuthPresetSource(preset)
    const list = map.get(key)
    if (list) list.push(preset)
    else map.set(key, [preset])
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => (AUTH_SOURCE_META[a]?.order ?? 99) - (AUTH_SOURCE_META[b]?.order ?? 99))
    .map(([id, list]) => {
      const meta = AUTH_SOURCE_META[id] || AUTH_SOURCE_META.custom
      return {
        id,
        label: meta.label,
        subtitle: meta.subtitle,
        presets: list.sort((a, b) => a.name.localeCompare(b.name)),
      }
    })
}
