import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui'
import type { TemplateProject } from '../buildTemplateSchema'
import type { K8sDriftItem } from '../k8sVersionCheck'

export interface PendingGuardState {
  project: TemplateProject
  envId: string
  varKey: string
  previousValue?: string
  builtValue: string
  k8sTag?: string
}

interface BuildPendingGuardModalProps {
  pendingGuard: PendingGuardState | null
  drift: K8sDriftItem | undefined
  onClose: () => void
  onDeployBuilt: (drift: K8sDriftItem) => void
  onBuildNext: (guard: PendingGuardState) => void
  onRevertAndRebuild: (guard: PendingGuardState) => void
}

export default function BuildPendingGuardModal({
  pendingGuard,
  drift,
  onClose,
  onDeployBuilt,
  onBuildNext,
  onRevertAndRebuild,
}: BuildPendingGuardModalProps) {
  return (
    <Dialog
      open={Boolean(pendingGuard)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        size="md"
        hideCloseButton
        className="space-y-4 border-amber-500/40 bg-canvas-card p-5 dark:bg-dark-elevated"
      >
        {pendingGuard && (
          <>
            <div>
              <DialogTitle className="font-sans text-base font-semibold text-ink dark:text-gray-100">
                Bản vừa build chưa được đẩy lên K8s!
              </DialogTitle>
              <DialogDescription className="mt-1 text-xs text-ink-muted">
                <strong>{pendingGuard.project.name}</strong> ({pendingGuard.envId.toUpperCase()}) đang có version{' '}
                <code className="rounded bg-primary/10 px-1 font-bold text-primary">
                  {pendingGuard.builtValue}
                </code>{' '}
                chưa deploy (K8s hiện ở <code>{pendingGuard.k8sTag || '?'}</code>). Bạn muốn xử lý thế nào?
              </DialogDescription>
            </div>
            <div className="flex flex-col gap-2">
              {drift?.workload && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onDeployBuilt(drift)
                  }}
                  className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  1. Đẩy K8s bản đã build ({pendingGuard.builtValue})
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const g = pendingGuard
                  onClose()
                  onBuildNext(g)
                }}
                className="w-full rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-white hover:bg-primary-hover"
              >
                2. Vẫn build version mới tiếp theo
              </button>
              {pendingGuard.previousValue && (
                <button
                  type="button"
                  onClick={() => {
                    const g = pendingGuard
                    onClose()
                    onRevertAndRebuild(g)
                  }}
                  className="w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
                >
                  3. Hoàn tác về {pendingGuard.previousValue} rồi build lại {pendingGuard.builtValue}
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-full rounded-xl border border-hairline px-4 py-2 text-xs font-medium text-ink-muted hover:text-ink dark:border-gray-700"
              >
                Hủy
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
