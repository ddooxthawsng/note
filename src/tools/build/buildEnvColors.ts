import type { BuildConfigType, EnvBadgeColor, ProjectKind } from './buildTemplateSchema'

export const ENV_COLOR_STYLES: Record<
  EnvBadgeColor,
  { dot: string; badge: string; pill: string; button: string }
> = {
  amber: {
    dot: 'bg-amber-500',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    pill: 'border-amber-500/25 bg-amber-500/5 dark:bg-amber-500/10',
    button:
      'border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200',
  },
  teal: {
    dot: 'bg-teal-500',
    badge: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
    pill: 'border-teal-500/25 bg-teal-500/5 dark:bg-teal-500/10',
    button:
      'border-teal-500/40 bg-teal-500/15 text-teal-800 hover:bg-teal-600 hover:text-white dark:text-teal-200',
  },
  sky: {
    dot: 'bg-sky-500',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    pill: 'border-sky-500/25 bg-sky-500/5 dark:bg-sky-500/10',
    button:
      'border-sky-500/40 bg-sky-500/15 text-sky-800 hover:bg-sky-600 hover:text-white dark:text-sky-200',
  },
  purple: {
    dot: 'bg-purple-500',
    badge: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
    pill: 'border-purple-500/25 bg-purple-500/5 dark:bg-purple-500/10',
    button:
      'border-purple-500/40 bg-purple-500/15 text-purple-800 hover:bg-purple-600 hover:text-white dark:text-purple-200',
  },
  emerald: {
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    pill: 'border-emerald-500/25 bg-emerald-500/5 dark:bg-emerald-500/10',
    button:
      'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 hover:bg-emerald-600 hover:text-white dark:text-emerald-200',
  },
  rose: {
    dot: 'bg-rose-500',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
    pill: 'border-rose-500/25 bg-rose-500/5 dark:bg-rose-500/10',
    button:
      'border-rose-500/40 bg-rose-500/15 text-rose-800 hover:bg-rose-600 hover:text-white dark:text-rose-200',
  },
}

export const PROJECT_KIND_BADGE: Record<ProjectKind, string> = {
  fe: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  be: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  mobile: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  infra: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  custom: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
}

export const PROJECT_KIND_OPTIONS: Array<{ value: ProjectKind; label: string }> = [
  { value: 'fe', label: 'FE (Frontend)' },
  { value: 'be', label: 'BE (Backend)' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'infra', label: 'Infra / DevOps' },
  { value: 'custom', label: 'Custom Script' },
]

export const ENV_COLOR_OPTIONS: Array<{ value: EnvBadgeColor; label: string }> = [
  { value: 'amber', label: 'Vàng cam (SIT)' },
  { value: 'teal', label: 'Xanh ngọc (UAT)' },
  { value: 'sky', label: 'Xanh dương (DEV)' },
  { value: 'purple', label: 'Tím (STAGING)' },
  { value: 'emerald', label: 'Xanh lá (RUN)' },
  { value: 'rose', label: 'Đỏ hồng (PROD)' },
]

export const CONFIG_TYPE_META: Record<
  BuildConfigType,
  { label: string; shortLabel: string; badge: string }
> = {
  'docker-build': {
    label: 'Docker Build & Push',
    shortLabel: 'DOCKER',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  },
  'script-runner': {
    label: 'Chạy Script tuỳ biến',
    shortLabel: 'SCRIPT',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  'one-time-setup': {
    label: 'Chuẩn bị (Chạy 1 lần)',
    shortLabel: 'SETUP',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  'k8s-ops': {
    label: 'K8s Ops / Deploy',
    shortLabel: 'K8S',
    badge: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  },
}

export const CONFIG_TYPE_OPTIONS: Array<{ value: BuildConfigType; label: string }> = [
  { value: 'docker-build', label: 'Docker Build & Push (Env + Version + K8s)' },
  { value: 'script-runner', label: 'Script Runner (lệnh tuỳ biến)' },
  { value: 'k8s-ops', label: 'K8s Ops / Deploy' },
  { value: 'one-time-setup', label: 'Chuẩn bị (Chạy 1 lần)' },
]
