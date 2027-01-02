import {
  type CloudShellCommand
} from '../buildApiClient'


export interface VarMeta {
  key: string
  value: string
  source: 'shared' | 'template' | 'path' | 'profile'
  isSecret: boolean
}

export interface QuickTemplate {
  label: string
  name: string
  groupTag: string
  kind: 'curl' | 'shell'
  command: string
}

export const SECRET_KEY_RE = /TOKEN|SECRET|PASSWORD|PASS/i

export const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
  HEAD: 'bg-subtle text-ink-muted',
}

export const DEFAULT_GROUP_SUGGESTIONS = [
  'IAM',
  'FIS',
  'QLVB',
  'QLCB',
  'QLTS',
  'QLDTHD',
  'DMDC-KHV',
  'QLDMTC',
  'QLDTXDCB',
  'QLKSGTC',
  'QLNVKHSK',
  'PLATFORM',
  'HEALTH-FE',
  'API',
  'AUTH',
  'K8S',
  'DOCKER',
  'GIT',
  'DB',
  'HEALTH',
]

export function detectCommandEnv(cmd: CloudShellCommand): 'sit' | 'uat' | null {
  const envId = cmd.meta?.podTarget?.envId?.trim().toLowerCase()
  if (envId === 'sit') return 'sit'
  if (envId === 'uat') return 'uat'
  const trimmedName = cmd.name.trim()
  if (/^\[SIT\]/i.test(trimmedName)) return 'sit'
  if (/^\[UAT\]/i.test(trimmedName)) return 'uat'
  return null
}

export const QUICK_TEMPLATES: QuickTemplate[] = [
  {
    label: 'GET Kiểm tra IP/Echo',
    name: 'GET Echo',
    groupTag: 'API',
    kind: 'curl',
    command: 'curl https://httpbin.org/get',
  },
  {
    label: 'POST JSON mẫu',
    name: 'POST JSON mẫu',
    groupTag: 'API',
    kind: 'curl',
    command:
      'curl -X POST "https://httpbin.org/post" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"app":"tool-note"}\'',
  },
  {
    label: 'Git Status',
    name: 'Git Status',
    groupTag: 'GIT',
    kind: 'shell',
    command: 'git status -sb',
  },
  {
    label: 'Docker PS',
    name: 'Docker PS',
    groupTag: 'DOCKER',
    kind: 'shell',
    command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"',
  },
]

export function parseHistoryExitCode(status: string): number | null {
  const s = (status || '').trim()
  const exitMatch = s.match(/^exit\s+(-?\d+)$/i)
  if (exitMatch) return Number.parseInt(exitMatch[1], 10)
  const httpMatch = s.match(/^(\d{3})$/)
  if (httpMatch) return 0
  return null
}
