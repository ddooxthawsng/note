import type { K8sEnvScanStatus } from './K8sCheckPanel'
import {
  History,
  Loader2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { ENV_COLOR_STYLES } from '../buildEnvColors'
import type { BuildTemplateSchema } from '../buildTemplateSchema'
import {
  type K8sDriftItem, type K8sVersionLogEntry
} from '../k8sVersionCheck'


interface Props {
  onSelectModalTab: (tab: string) => void
  modalActiveTab: string
  driftItems: K8sDriftItem[]
  schema: BuildTemplateSchema
  scanStatuses: Record<string, K8sEnvScanStatus>
  envStatsById: Record<string, { total: number; match: number; pending: number; ahead: number; revert: number; diffs: number; }>
  logs: K8sVersionLogEntry[]
}

export function K8sScanTabs({
  onSelectModalTab,
  modalActiveTab,
  driftItems,
  schema,
  scanStatuses,
  envStatsById,
  logs,
}: Props) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-rail px-4 py-2">
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => onSelectModalTab('all')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
            modalActiveTab === 'all'
              ? 'bg-accent text-white shadow-sm'
              : 'bg-ground text-ink-body hover:text-accent-text',
          )}
        >
          <span>Tất cả</span>
          <span className={cn('text-[10px]', modalActiveTab === 'all' ? 'opacity-90' : 'text-ink-muted')}>
            ({driftItems.length})
          </span>
        </button>

        {schema.environments.map((env) => {
          const active = modalActiveTab === env.id
          const envStatus = scanStatuses[env.id]
          const es = envStatsById[env.id]
          const envItemCount = es?.total ?? 0
          const envDiffs = es?.diffs ?? 0
          const styles = ENV_COLOR_STYLES[env.color] ?? ENV_COLOR_STYLES.sky

          return (
            <button
              key={env.id}
              type="button"
              onClick={() => onSelectModalTab(env.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                active
                  ? 'bg-accent text-white shadow-sm'
                  : 'bg-ground text-ink-body hover:text-accent-text',
              )}
            >
              {envStatus?.loading ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-white' : styles.dot)} />
              )}
              <span>{env.label}</span>
              {envStatus?.error ? (
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" title={envStatus.error} />
              ) : envDiffs > 0 ? (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0 text-[9px] font-bold',
                    active ? 'bg-white/25 text-white' : 'bg-amber-500/20 text-amber-800 dark:text-amber-200',
                  )}
                >
                  {envDiffs}
                </span>
              ) : envItemCount > 0 ? (
                <span className={cn('text-[10px]', active ? 'opacity-90' : 'text-ink-muted')}>
                  ({envItemCount})
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      <button
        type="button"
        onClick={() => onSelectModalTab('logs')}
        className={cn(
          'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
          modalActiveTab === 'logs'
            ? 'bg-accent text-white shadow-sm'
            : 'bg-ground text-ink-body hover:text-accent-text',
        )}
      >
        <History size={11} />
        <span>Lịch sử Log ({logs.length})</span>
      </button>
    </div>
  )
}
