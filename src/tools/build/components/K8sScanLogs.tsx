import {
  AlertTriangle, RotateCcw, Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type K8sVersionLogEntry
} from '../k8sVersionCheck'
import { formatTime } from './k8sCheckUtils'


interface Props {
  logs: K8sVersionLogEntry[]
  handleClearLogsClick: () => Promise<void>
  canEdit: boolean
  savingOverwrite: boolean
  onRestoreLog: (entry: K8sVersionLogEntry) => Promise<void>
}

export function K8sScanLogs({
  logs,
  handleClearLogsClick,
  canEdit,
  savingOverwrite,
  onRestoreLog,
}: Props) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          Snapshot tự động lưu vào localStorage trước mọi thao tác ghi đè (tối đa 80 bản ghi).
        </p>
        {logs.length > 0 && (
          <button
            type="button"
            onClick={() => void handleClearLogsClick()}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-rail px-2.5 py-1 text-[11px] font-semibold text-ink-muted hover:text-status-err"
          >
            <Trash2 size={12} /> Xoá log
          </button>
        )}
      </div>

      {logs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-xs text-ink-muted">
          Chưa có bản ghi snapshot nào.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {logs.map((entry) => {
            const hasRevert = entry.changes.some((c) => c.wasRevertRisk)
            return (
              <div
                key={entry.id}
                className={cn(
                  'rounded-xl border bg-ground p-3 text-xs',
                  hasRevert ? 'border-amber-500/40' : 'border-line',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                        entry.action === 'rollback-restore'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : entry.action === 'k8s-deploy'
                            ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                            : entry.action === 'build-cancel-revert'
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                              : 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                      )}
                    >
                      {entry.action === 'rollback-restore'
                        ? 'Khôi phục'
                        : entry.action === 'k8s-deploy'
                          ? 'Deploy K8s'
                          : entry.action === 'build-cancel-revert'
                            ? 'Hoàn tác build'
                            : 'Ghi đè K8s'}
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted">
                      {formatTime(entry.createdAt)}
                    </span>
                    <span className="text-[11px] text-ink-muted">· {entry.profileName}</span>
                    {hasRevert && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200">
                        <AlertTriangle size={10} /> Revert risk
                      </span>
                    )}
                  </div>
                  {entry.action !== 'k8s-deploy' && entry.action !== 'build-cancel-revert' && (
                    <button
                      type="button"
                      disabled={!canEdit || savingOverwrite}
                      onClick={() => void onRestoreLog(entry)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-600 hover:text-white disabled:opacity-45 dark:text-emerald-300"
                    >
                      <RotateCcw size={11} /> Khôi phục ver trước
                    </button>
                  )}
                </div>

                {entry.sources.length > 0 && (
                  <p className="mt-1 truncate font-mono text-[10px] text-ink-muted" title={entry.sources.join('\n')}>
                    Nguồn: {entry.sources.join(' | ')}
                  </p>
                )}

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {entry.changes.map((ch, idx) => (
                    <span
                      key={`${entry.id}-${ch.varKey}-${idx}`}
                      className={cn(
                        'inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px]',
                        ch.wasRevertRisk
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                          : 'border-line bg-panel text-ink-body',
                      )}
                    >
                      <strong>{ch.varKey}</strong>: {ch.previousValue} → {ch.nextValue}
                    </span>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
