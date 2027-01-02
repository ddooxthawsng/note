import type { PlannedVarInfo } from './BuildTargetCard'
import {
  Minus, Plus
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { incrementNumericString } from '../buildNoteParser'
import {
  type TemplateProject
} from '../buildTemplateSchema'
import { ENV_COLOR_STYLES } from '../buildEnvColors'
import type { K8sDriftItem } from '../k8sVersionCheck'
import type { TemplateEnvironment } from '@/tools/build/buildTemplateSchema'

interface Props {
  compactColumns: boolean
  project: TemplateProject
  plannedVarsMap: Record<string, PlannedVarInfo>
  envMap: Map<string, TemplateEnvironment>
  k8sDriftByEnv: Record<string, K8sDriftItem> | undefined
  autoDeployK8s: boolean
  onChangeVarOverride: (key: string, nextValue: string) => void
}

export function BuildEnvironmentColumns({
  compactColumns,
  project,
  plannedVarsMap,
  envMap,
  k8sDriftByEnv,
  autoDeployK8s,
  onChangeVarOverride,
}: Props) {
  return (
    <div className={cn('grid gap-1.5', compactColumns ? 'grid-cols-1' : 'sm:grid-cols-2')}>
      {project.envs.map((pe) => {
        if (!pe.versionVarKey) return null
        const info = plannedVarsMap[pe.versionVarKey]
        if (!info) return null
        const envMeta = envMap.get(pe.envId)
        const dotClass = ENV_COLOR_STYLES[envMeta?.color ?? 'sky'].dot
        const drift = k8sDriftByEnv?.[pe.envId]
        return (
          <div
            key={pe.envId}
            className="flex min-w-0 items-center justify-between gap-1.5 overflow-hidden rounded-lg border border-line bg-ground px-2 py-1"
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <span className="inline-flex shrink-0 items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-ink-muted">
                <span className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
                {envMeta?.label || pe.envId}
              </span>
              <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden font-mono text-[11px] tabular-nums">
                <span className="truncate text-ink-muted">
                  {info.prefix}
                  {info.currentValue}
                </span>
                {info.isNumeric && info.buildValue !== info.currentValue && (
                  <>
                    <span className="text-ink-muted">→</span>
                    <span className="shrink-0 font-bold text-ink">
                      {info.prefix}
                      {info.buildValue}
                    </span>
                  </>
                )}
                {drift && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-line bg-rail px-1 py-0.5 text-[9px] font-medium text-ink-body"
                    title={
                      drift.status === 'match'
                        ? `K8s khớp: ${drift.k8sImage || drift.k8sTag || ''}`
                        : drift.status === 'k8s-ahead'
                          ? `K8s mới hơn template: ${drift.k8sImage || drift.k8sTag || ''}`
                          : drift.status === 'pending-deploy'
                            ? autoDeployK8s
                              ? `Vừa build ${drift.pendingDeployTag || drift.templateFullTag} — K8s đang chạy ${drift.k8sTag || '?'}. Mở menu ⋯ để Đẩy K8s.`
                              : `Vừa build ${drift.pendingDeployTag || drift.templateFullTag} — K8s đang chạy ${drift.k8sTag || '?'}. Bấm nút "Đẩy ${drift.envLabel}" bên dưới để đẩy lên K8s.`
                            : drift.status === 'template-ahead'
                              ? `Cảnh báo revert! Template cao hơn K8s: ${drift.k8sImage || drift.k8sTag || ''}`
                              : drift.status === 'diff'
                                ? `K8s khác định dạng: ${drift.k8sImage || drift.k8sTag || ''}`
                                : 'Không tìm thấy image khớp trên K8s/YAML đã quét'
                    }
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        drift.status === 'match'
                          ? 'bg-emerald-500'
                          : drift.status === 'k8s-ahead'
                            ? 'bg-sky-500'
                            : drift.status === 'pending-deploy' || drift.status === 'template-ahead'
                              ? 'bg-amber-500'
                              : drift.status === 'diff'
                                ? 'bg-purple-500'
                                : 'bg-ink-muted/50',
                      )}
                    />
                    {drift.status === 'match'
                      ? 'K8s ✓'
                      : drift.status === 'k8s-ahead'
                        ? `:${drift.k8sTag} ↑`
                        : drift.status === 'pending-deploy'
                          ? 'Chờ deploy'
                          : drift.status === 'template-ahead'
                            ? `:${drift.k8sTag} ⚠`
                            : drift.status === 'diff'
                              ? `:${drift.k8sTag || '?'}`
                              : 'K8s ?'}
                  </span>
                )}
              </div>
            </div>
            {info.isNumeric && (
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => {
                    const next = incrementNumericString(info.buildValue, -1)
                    if (next !== null) onChangeVarOverride(info.key, next)
                  }}
                  className="inline-flex h-5 w-5 items-center justify-center rounded border border-line bg-rail text-ink-muted hover:text-ink"
                  title="Giảm tag build"
                >
                  <Minus size={10} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = incrementNumericString(info.buildValue, 1)
                    if (next !== null) onChangeVarOverride(info.key, next)
                  }}
                  className="inline-flex h-5 w-5 items-center justify-center rounded border border-line bg-rail text-ink-muted hover:text-ink"
                  title="Tăng tag build"
                >
                  <Plus size={10} />
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
