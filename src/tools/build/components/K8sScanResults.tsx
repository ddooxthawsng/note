import type { K8sEnvScanStatus } from './K8sCheckPanel'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Copy, FileSearch, HelpCircle,
  History,
  Loader2, Rocket, ShieldAlert
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { ENV_COLOR_STYLES } from '../buildEnvColors'
import type { BuildTemplateSchema } from '../buildTemplateSchema'
import {
  type K8sDriftItem
} from '../k8sVersionCheck'
import { makeItemKey, formatTime } from './k8sCheckUtils'
import type { TemplateEnvironment } from '@/tools/build/buildTemplateSchema'
import type { StatusFilter } from './K8sCheckPanel'

interface Props {
  activeEnvMeta: TemplateEnvironment | null
  scanStatuses: Record<string, K8sEnvScanStatus>
  tabDriftItems: K8sDriftItem[]
  onScanEnv: (envId: string) => void
  counts: { match: number; 'k8s-ahead': number; 'pending-deploy': number; 'template-ahead': number; diff: number; 'not-found': number; }
  setStatusFilter: React.Dispatch<React.SetStateAction<StatusFilter>>
  statusFilter: StatusFilter
  canEdit: boolean
  savingOverwrite: boolean
  selectedItems: K8sDriftItem[]
  handleOverwriteBatch: () => Promise<void>
  filteredItems: K8sDriftItem[]
  selectedKeys: Set<string>
  schema: BuildTemplateSchema
  toggleItemKey: (item: K8sDriftItem) => void
  deployingKeys: Set<string>
  onDeployK8sImage: (item: K8sDriftItem) => Promise<void>
  onCopyKubectlCommand: (item: K8sDriftItem) => void
  onViewPodLogs: ((item: K8sDriftItem) => void) | undefined
  onOverwriteItems: (items: K8sDriftItem[]) => Promise<boolean>
  anyScanning: boolean
}

export function K8sScanResults({
  activeEnvMeta,
  scanStatuses,
  tabDriftItems,
  onScanEnv,
  counts,
  setStatusFilter,
  statusFilter,
  canEdit,
  savingOverwrite,
  selectedItems,
  handleOverwriteBatch,
  filteredItems,
  selectedKeys,
  schema,
  toggleItemKey,
  deployingKeys,
  onDeployK8sImage,
  onCopyKubectlCommand,
  onViewPodLogs,
  onOverwriteItems,
  anyScanning,
}: Props) {
  return (
    <div className="flex flex-col gap-3">
      {/* Per-env metadata / loading / error */}
      {activeEnvMeta && scanStatuses[activeEnvMeta.id]?.loading && tabDriftItems.length === 0 && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-line bg-rail py-10 text-xs text-ink-muted">
          <Loader2 size={16} className="animate-spin text-accent-text" />
          <span>Đang quét K8s cho môi trường <strong>{activeEnvMeta.label}</strong>...</span>
        </div>
      )}

      {activeEnvMeta && scanStatuses[activeEnvMeta.id]?.loading && tabDriftItems.length > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent/5 px-3 py-1.5 text-[11px] text-accent-text">
          <Loader2 size={12} className="animate-spin" />
          <span>Đang làm mới dữ liệu K8s <strong>{activeEnvMeta.label}</strong>...</span>
        </div>
      )}

      {activeEnvMeta && !scanStatuses[activeEnvMeta.id]?.loading && scanStatuses[activeEnvMeta.id]?.error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span className="break-words">{scanStatuses[activeEnvMeta.id].error}</span>
          </div>
          <button
            type="button"
            onClick={() => onScanEnv(activeEnvMeta.id)}
            className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
          >
            Thử lại
          </button>
        </div>
      )}

      {activeEnvMeta && scanStatuses[activeEnvMeta.id]?.scannedAt && !scanStatuses[activeEnvMeta.id]?.loading && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-rail px-3 py-1.5 text-[11px] text-ink-muted">
          <span>
            Đã quét lúc <strong className="text-ink">{formatTime(scanStatuses[activeEnvMeta.id].scannedAt!)}</strong>
          </span>
          <span>·</span>
          <span>
            Nguồn: <code className="font-mono font-semibold text-ink">{scanStatuses[activeEnvMeta.id].resolvedPath || activeEnvMeta.label}</code>
          </span>
          {scanStatuses[activeEnvMeta.id].transport && (
            <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-text">
              {scanStatuses[activeEnvMeta.id].transport}
            </span>
          )}
          <span>·</span>
          <span>
            Tìm thấy <strong>{scanStatuses[activeEnvMeta.id].imageCount ?? 0}</strong> image
          </span>
        </div>
      )}

      {tabDriftItems.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `Tất cả (${tabDriftItems.length})`, cls: 'bg-rail text-ink-body' },
                  { id: 'match', label: `Khớp (${counts.match})`, cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
                  { id: 'k8s-ahead', label: `K8s mới hơn (${counts['k8s-ahead']})`, cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
                  ...(counts['pending-deploy'] > 0
                    ? [{ id: 'pending-deploy', label: `Chờ deploy (${counts['pending-deploy']})`, cls: 'bg-teal-500/15 text-teal-700 dark:text-teal-300' }]
                    : []),
                  { id: 'template-ahead', label: `Nghi revert (${counts['template-ahead']})`, cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
                  ...(counts.diff > 0
                    ? [{ id: 'diff', label: `Khác (${counts.diff})`, cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300' }]
                    : []),
                  { id: 'not-found', label: `Không thấy (${counts['not-found']})`, cls: 'bg-rail text-ink-muted' },
                ] as Array<{ id: StatusFilter; label: string; cls: string }>
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setStatusFilter(pill.id)}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition',
                    pill.cls,
                    statusFilter === pill.id ? 'ring-1 ring-accent' : 'opacity-80 hover:opacity-100',
                  )}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!canEdit || savingOverwrite || selectedItems.length === 0}
              onClick={() => void handleOverwriteBatch()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-45"
            >
              {savingOverwrite ? <Loader2 size={12} className="animate-spin" /> : <History size={12} />}
              <span>Ghi đè {selectedItems.length} mục đã chọn (tự lưu log ver trước)</span>
            </button>
          </div>

          {counts['pending-deploy'] > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-teal-500/35 bg-teal-500/10 px-3 py-2 text-[11px] text-teal-800 dark:text-teal-200">
              <Rocket size={14} className="mt-0.5 shrink-0 text-teal-600 dark:text-teal-400" />
              <span>
                Có <strong>{counts['pending-deploy']}</strong> mục vừa build xong, chưa đẩy lên K8s — bấm <strong>Update K8s</strong> để triển khai ngay.
              </span>
            </div>
          )}

          {counts['template-ahead'] > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
              <ShieldAlert size={14} className="mt-0.5 shrink-0 text-amber-500" />
              <span>
                Có <strong>{counts['template-ahead']}</strong> mục template cao hơn K8s (nghi bản cũ bị rollback/revert). Hệ thống <strong>không tự tick</strong> các mục này — kiểm tra kỹ trước khi ghi đè.
              </span>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead className="bg-rail text-[10px] uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="w-10 px-2.5 py-2 text-center">Chọn</th>
                  <th className="px-2.5 py-2">Dự án / Môi trường</th>
                  <th className="px-2.5 py-2">Biến</th>
                  <th className="px-2.5 py-2">Template → K8s</th>
                  <th className="px-2.5 py-2">Trạng thái</th>
                  <th className="px-2.5 py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line ">
                {filteredItems.map((item) => {
                  const key = makeItemKey(item)
                  const canOverwrite = Boolean(
                    item.k8sExtractedValue && item.status !== 'match' && item.status !== 'not-found',
                  )
                  const checked = selectedKeys.has(key)
                  const envMeta = schema.environments.find((e) => e.id === item.envId)
                  const styles = ENV_COLOR_STYLES[envMeta?.color ?? 'sky']
                  const tooltip = [
                    item.k8sImage ? `Image: ${item.k8sImage}` : '',
                    item.workload ? `Workload: ${item.workload}` : '',
                    item.namespace ? `NS: ${item.namespace}` : '',
                    item.sourceFile ? `File: ${item.sourceFile}` : '',
                  ]
                    .filter(Boolean)
                    .join('\n')

                  return (
                    <tr
                      key={key}
                      className={cn(
                        'hover:bg-rail',
                        item.isRevertRisk && 'bg-amber-500/5',
                        item.status === 'pending-deploy' && 'bg-teal-500/5',
                      )}
                    >
                      <td className="px-2.5 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!canOverwrite || !canEdit}
                          checked={checked}
                          onChange={() => toggleItemKey(item)}
                          className="rounded border-line text-accent-text disabled:opacity-30"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-ink">
                            {item.projectName}
                          </span>
                          <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-bold uppercase', styles.badge)}>
                            {item.envLabel}
                          </span>
                        </div>
                        {(item.workload || item.sourceFile) && (
                          <p className="truncate font-mono text-[10px] text-ink-muted" title={tooltip}>
                            {item.workload || item.sourceFile}
                            {item.namespace ? ` (${item.namespace})` : ''}
                          </p>
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-[11px] text-ink-muted">
                        {item.varKey}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-xs whitespace-nowrap" title={tooltip}>
                        <span
                          className={cn(
                            item.status === 'pending-deploy'
                              ? 'font-semibold text-teal-700 dark:text-teal-300'
                              : 'text-ink-muted',
                          )}
                        >
                          {item.status === 'pending-deploy'
                            ? item.pendingDeployTag || item.templateFullTag
                            : item.templateFullTag}
                        </span>
                        {item.k8sTag ? (
                          <>
                            <span className="mx-1 text-ink-muted">→</span>
                            <span
                              className={cn(
                                'font-semibold',
                                item.status === 'match'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : item.status === 'k8s-ahead'
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : item.status === 'pending-deploy'
                                      ? 'text-teal-600 dark:text-teal-300'
                                      : item.isRevertRisk
                                        ? 'text-amber-600 dark:text-amber-300'
                                        : 'text-ink',
                              )}
                            >
                              {item.k8sTag}
                            </span>
                          </>
                        ) : (
                          <span className="ml-1 text-ink-muted">—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {item.status === 'match' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 size={11} /> Khớp
                          </span>
                        ) : item.status === 'k8s-ahead' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                            <ArrowUpRight size={11} /> K8s mới hơn
                          </span>
                        ) : item.status === 'pending-deploy' ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-teal-500/20 px-2 py-0.5 text-[10px] font-semibold text-teal-800 dark:text-teal-200"
                            title={`Vừa build ${item.pendingDeployTag || item.templateFullTag} — K8s đang chạy ${item.k8sTag || '?'}`}
                          >
                            <Rocket size={11} /> Chờ deploy
                          </span>
                        ) : item.status === 'template-ahead' ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200"
                            title="Template cao hơn K8s — có thể K8s bị rollback/revert hoặc chưa deploy từ máy khác"
                          >
                            <AlertTriangle size={11} /> Nghi revert
                          </span>
                        ) : item.status === 'diff' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-700 dark:text-purple-300">
                            Khác định dạng
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rail px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                            <HelpCircle size={11} /> Không thấy
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {item.workload && item.targetImage && item.status !== 'match' && (
                            <>
                              <button
                                type="button"
                                disabled={deployingKeys.has(key)}
                                onClick={() => void onDeployK8sImage(item)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-45',
                                  item.status === 'pending-deploy' || item.status === 'template-ahead'
                                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                    : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300',
                                )}
                                title={`Cập nhật ${item.workload} → ${item.targetImage}`}
                              >
                                {deployingKeys.has(key) ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : (
                                  <Rocket size={10} />
                                )}
                                <span>{deployingKeys.has(key) ? 'Đang cập nhật...' : 'Update K8s'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onCopyKubectlCommand(item)}
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-line bg-rail text-ink-muted hover:border-accent/40 hover:text-accent-text"
                                title="Copy lệnh kubectl set image"
                              >
                                <Copy size={11} />
                              </button>
                              {onViewPodLogs && (
                                <button
                                  type="button"
                                  onClick={() => onViewPodLogs(item)}
                                  className="inline-flex h-6 items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 text-[10px] font-semibold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                                  title={`Xem live log pod & phân tích AI cho ${item.workload}`}
                                >
                                  <FileSearch size={11} /> Log Pod
                                </button>
                              )}
                            </>
                          )}
                          {canOverwrite && (
                            <button
                              type="button"
                              disabled={!canEdit || savingOverwrite}
                              onClick={() => void onOverwriteItems([item])}
                              className={cn(
                                'rounded-md border px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-45',
                                item.isRevertRisk
                                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 hover:bg-amber-600 hover:text-white dark:text-amber-200'
                                  : 'border-accent/40 bg-accent/10 text-accent-text hover:bg-accent-hover hover:text-white',
                              )}
                            >
                              Ghi đè
                            </button>
                          )}
                          {!canOverwrite && !(item.workload && item.targetImage && item.status !== 'match') && (
                            <span className="text-[10px] text-ink-muted">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : !activeEnvMeta || (!scanStatuses[activeEnvMeta.id]?.loading && !scanStatuses[activeEnvMeta.id]?.error) ? (
        <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-xs text-ink-muted">
          {anyScanning
            ? 'Đang quét K8s...'
            : 'Chưa có dữ liệu đối chiếu cho tab này. Nhập file .kubeconfig / .yml rồi bấm "Quét".'}
        </div>
      ) : null}
    </div>
  )
}
