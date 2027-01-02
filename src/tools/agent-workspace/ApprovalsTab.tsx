import { useEffect, useRef, useState } from 'react'
import { Check, Clock, Laptop, RotateCcw, ShieldAlert, X } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Badge,
  Button,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Textarea,
} from '@/shared/ui'
import { ApiError } from '@/shared/lib/apiClient'
import { LocalRunReportDialog } from './LocalRunReportDialog'
import { workspaceApi, type ApprovalItem, type Snapshot } from './workspaceApi'
import { resolveWorkspaceMode } from './workspaceModes'
import { runOrQueueWorkspaceMutation } from './workspaceOffline'

interface Props {
  data: Snapshot
  disabled: boolean
  initialApprovalId?: string
  submit: (fn: () => Promise<void>) => Promise<void>
}

const statusLabels: Record<ApprovalItem['status'], string> = {
  pending: 'Chờ quyết định',
  approved: 'Đã ghi nhận · Đang chờ máy',
  changes_requested: 'Yêu cầu sửa lại',
  rejected: 'Đã từ chối',
  claimed: 'Máy đang thực hiện',
  completed: 'Đã hoàn tất',
  expired: 'Đã hết hạn',
  superseded: 'Cần duyệt lại (mốc đổi)',
  cancelled: 'Đã hủy',
}

const statusVariant = (s: ApprovalItem['status']) => {
  if (s === 'completed') return 'success' as const
  if (s === 'pending') return 'warning' as const
  if (s === 'approved' || s === 'claimed') return 'info' as const
  if (s === 'rejected' || s === 'expired' || s === 'superseded') return 'danger' as const
  return 'default' as const
}

function formatRemaining(expiresAt: number, now: number) {
  const sec = Math.max(0, Math.floor((expiresAt - now) / 1000))
  const m = String(Math.floor(sec / 60)).padStart(2, '0')
  const s = String(sec % 60).padStart(2, '0')
  return `${m}:${s}`
}

const REASON_PRESETS = [
  { value: 'scope_too_broad', label: 'Phạm vi sửa quá rộng' },
  { value: 'need_more_tests', label: 'Cần bổ sung kịch bản kiểm thử' },
  { value: 'clarify_plan', label: 'Cần làm rõ kế hoạch tại máy' },
  { value: 'other', label: 'Lý do khác' },
]

export function ApprovalsTab({ data, disabled, initialApprovalId, submit }: Props) {
  const approvals = data.approvals ?? []
  const clockOffset = (data.serverNow ?? 0) > 0 ? (data.serverNow ?? 0) - Date.now() : 0
  const [now, setNow] = useState(() => (data.serverNow ?? 0) || Date.now())
  const [activeItem, setActiveItem] = useState<ApprovalItem | null>(() =>
    initialApprovalId ? approvals.find((a) => a.id === initialApprovalId) ?? null : null,
  )
  const [decision, setDecision] = useState<'approve' | 'request_changes' | 'reject'>('approve')
  const [reasonCode, setReasonCode] = useState('scope_too_broad')
  const [note, setNote] = useState('')
  const [password, setPassword] = useState('')
  const [needsReauthPrompt, setNeedsReauthPrompt] = useState(false)
  const [inspectTarget, setInspectTarget] = useState<ApprovalItem | null>(null)
  const reqRef = useRef<{ key: string; id: string }>({ key: '', id: '' })

  useEffect(() => {
    const hasPending = approvals.some((a) => a.status === 'pending')
    if (!hasPending) return
    const timer = window.setInterval(() => setNow(Date.now() + clockOffset), 1000)
    return () => window.clearInterval(timer)
  }, [approvals, clockOffset])

  useEffect(() => {
    if (!initialApprovalId) return
    const found = approvals.find((a) => a.id === initialApprovalId)
    if (found) setActiveItem(found)
  }, [initialApprovalId, approvals])

  const openDecision = (item: ApprovalItem, kind: 'approve' | 'request_changes' | 'reject') => {
    setActiveItem(item)
    setDecision(kind)
    setPassword('')
    setNeedsReauthPrompt(Boolean(kind === 'approve' && item.requiresReauth))
    setNote('')
  }

  const handleConfirm = () => {
    if (!activeItem) return
    const finalReason =
      decision === 'request_changes'
        ? (note.trim() ? `${reasonCode}: ${note.trim()}` : reasonCode)
        : undefined
    const key = `${activeItem.id}:${activeItem.version}:${decision}:${finalReason ?? ''}`
    if (reqRef.current.key !== key) reqRef.current = { key, id: crypto.randomUUID() }

    const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false
    if (isBrowserOffline && decision === 'approve' && needsReauthPrompt) {
      toast.error('Cần kết nối mạng để xác nhận lại mật khẩu cấp quyền ghi A1.')
      return
    }
    const payload = {
      decision,
      expectedVersion: activeItem.version,
      actionId: activeItem.actionId,
      clientRequestId: reqRef.current.id,
      ...(finalReason ? { reasonCode: finalReason } : {}),
    }

    void submit(async () => {
      try {
        if (needsReauthPrompt || password) {
          await workspaceApi.decideApproval(activeItem.id, {
            ...payload,
            ...(password ? { password } : {}),
          })
          toast.success(
            decision === 'approve'
              ? 'Đã ghi nhận quyết định. Đang chờ máy nhận.'
              : decision === 'request_changes'
                ? 'Đã gửi yêu cầu sửa lại kế hoạch.'
                : 'Đã từ chối và yêu cầu dừng Run.',
          )
        } else {
          const outcome = await runOrQueueWorkspaceMutation({
            online: !isBrowserOffline,
            action: () => workspaceApi.decideApproval(activeItem.id, payload),
            fallbackOp: {
              method: 'POST',
              path: `/api/workspace/approvals/${encodeURIComponent(activeItem.id)}/decision`,
              body: payload,
            },
          })
          toast.success(
            outcome.queued
              ? 'Đã lưu quyết định offline — sẽ tự đồng bộ khi có mạng.'
              : decision === 'approve'
                ? 'Đã ghi nhận quyết định. Đang chờ máy nhận.'
                : decision === 'request_changes'
                  ? 'Đã gửi yêu cầu sửa lại kế hoạch.'
                  : 'Đã từ chối và yêu cầu dừng Run.',
          )
        }
        reqRef.current.key = ''
        setActiveItem(null)
        setPassword('')
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && err.message.includes('REAUTH_REQUIRED')) {
          setNeedsReauthPrompt(true)
          toast.error('Cần xác nhận lại mật khẩu để cấp quyền ghi.')
          return
        }
        if (err instanceof ApiError && (err.status === 409 || err.status === 410)) {
          setActiveItem(null)
        }
        throw err
      }
    })
  }

  return (
    <div className="space-y-4">
      {approvals.length === 0 && (
        <div className="rounded-xl border border-line bg-panel p-6 text-center text-sm text-ink-muted">
          Chưa có yêu cầu duyệt nào. Khi một Run chạm cổng A1 (cho phép sửa) hoặc A2 (xuất patch), yêu cầu sẽ hiện ở đây.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {approvals.map((item) => {
          const machineOnline = data.online.includes(item.machineId)
          const expired = item.status === 'pending' && now >= item.expiresAt
          const isWrite = item.actionKind === 'edit_workspace'
          const wsMode = resolveWorkspaceMode(item.scope.workspaceMode)
          const branchLabel = item.scope.branch || 'HEAD'
          const actionTitle = isWrite
            ? wsMode === 'direct'
              ? `Cho phép sửa trực tiếp trên nhánh ${branchLabel}`
              : wsMode === 'worktree'
                ? `Cho phép sửa trên nhánh Worktree riêng`
                : `Cho phép sửa trong bản sao cô lập`
            : wsMode === 'direct'
              ? `Hoàn tất thay đổi trên nhánh ${branchLabel}`
              : wsMode === 'worktree'
                ? `Giữ nhánh Worktree ${branchLabel}`
                : `Nhận bản sửa (xuất patch trên ${item.machine})`
          const approveLabel = isWrite
            ? 'Cho phép sửa'
            : wsMode === 'direct'
              ? 'Chốt trên nhánh'
              : wsMode === 'worktree'
                ? 'Giữ nhánh Worktree'
                : `Tạo patch trên ${item.machine}`
          const explainText = isWrite
            ? wsMode === 'direct'
              ? `AI sẽ sửa trực tiếp trên nhánh ${branchLabel} tại repo gốc (có chụp mốc đối chiếu C0/C1/C2).`
              : wsMode === 'worktree'
                ? 'Chỉ mở quyền ghi trên nhánh Git Worktree riêng. Code đang mở ở thư mục chính được giữ nguyên.'
                : 'Chỉ mở quyền ghi trong bản sao riêng. Checkout gốc trên máy được giữ nguyên.'
            : wsMode === 'direct'
              ? `Xác nhận giữ thay đổi đã kiểm thử trên nhánh ${branchLabel}. Mở IDE để xem diff & commit.`
              : wsMode === 'worktree'
                ? `Giữ nhánh ${branchLabel} sẵn sàng để merge/PR trên máy ${item.machine}.`
                : 'Tạo một tệp .patch đã kiểm chứng trên máy. Nội dung code chỉ xem được tại máy.'
          return (
            <article key={item.id} className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs text-ink-muted">{item.project} · {item.machine}</p>
                  <h3 className="text-sm font-semibold text-ink">{actionTitle}</h3>
                </div>
                <Badge variant={statusVariant(expired ? 'expired' : item.status)}>
                  {item.pendingOfflineDecision
                    ? 'Chờ đồng bộ quyết định'
                    : expired
                      ? 'Đã hết hạn'
                      : statusLabels[item.status]}
                </Badge>
              </div>

              <p className="break-words text-xs text-ink-body">{item.runGoal}</p>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border border-line bg-ground p-3 text-xs">
                <dt className="text-ink-muted">Loại cổng</dt>
                <dd className="font-mono font-medium text-ink">{isWrite ? 'A1 · edit_workspace' : 'A2 · export_patch'}</dd>
                <dt className="text-ink-muted">Phiên bản / Mốc</dt>
                <dd className="font-mono text-ink">lần {item.attempt} · {item.checkpointDigest.slice(0, 8)}</dd>
                {isWrite ? (
                  <>
                    <dt className="text-ink-muted">Vùng ghi</dt>
                    <dd className="text-ink">{(item.scope.allowedAreas ?? ['src']).join(', ')}</dd>
                    <dt className="text-ink-muted">Giới hạn</dt>
                    <dd className="text-ink">{item.scope.maxReworks ?? 2} sửa lại · {item.scope.maxActiveMinutes ?? 60} phút</dd>
                  </>
                ) : (
                  <>
                    <dt className="text-ink-muted">Thay đổi</dt>
                    <dd className="font-mono text-ink">
                      {item.scope.changedFiles ?? 0} file · +{item.scope.additions ?? 0} −{item.scope.deletions ?? 0}
                    </dd>
                    <dt className="text-ink-muted">Kiểm thử & Review</dt>
                    <dd className="text-ink">
                      {item.scope.testsPassed ?? 0}/{item.scope.testsTotal ?? 0} đạt · {item.scope.reviewVerdict === 'pass' ? 'Đồng ý' : 'Chờ'}
                    </dd>
                  </>
                )}
                <dt className="text-ink-muted">Máy đích</dt>
                <dd className={machineOnline ? 'text-status-ok' : 'text-status-warn'}>
                  {machineOnline ? 'Trực tuyến' : 'Ngoại tuyến'}
                </dd>
                {item.status === 'pending' && (
                  <>
                    <dt className="text-ink-muted">Còn lại</dt>
                    <dd className="inline-flex items-center gap-1 font-mono font-semibold text-status-warn">
                      <Clock size={12} /> {formatRemaining(item.expiresAt, now)}
                    </dd>
                  </>
                )}
              </dl>

              <p className="text-[11px] leading-5 text-ink-muted">{explainText}</p>

              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" variant="outline" className="min-h-11" onClick={() => setInspectTarget(item)}>
                  <Laptop size={14} /> Xem tại máy
                </Button>
                {item.status === 'pending' && !expired && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-11"
                      disabled={disabled}
                      onClick={() => openDecision(item, 'request_changes')}
                    >
                      <RotateCcw size={14} /> Yêu cầu sửa
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="min-h-11"
                      disabled={disabled}
                      onClick={() => openDecision(item, 'reject')}
                    >
                      <X size={14} /> Từ chối
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      className="ml-auto min-h-11"
                      disabled={disabled || (!machineOnline && (typeof navigator === 'undefined' || navigator.onLine !== false))}
                      onClick={() => openDecision(item, 'approve')}
                    >
                      <Check size={14} /> {approveLabel}
                    </Button>
                  </>
                )}
              </div>
              {item.status === 'pending' && !machineOnline && (
                <p className="text-[11px] text-status-warn">Máy đang ngoại tuyến: khóa nút cấp quyền, vẫn cho phép từ chối.</p>
              )}
            </article>
          )
        })}
      </div>

      {/* Mobile-friendly Confirmation Sheet */}
      <Sheet open={!!activeItem} onOpenChange={(open) => { if (!open) setActiveItem(null) }}>
        <SheetContent responsiveBottom>
          <div className="space-y-4 p-5 text-sm">
            <div>
              <SheetTitle>
                {decision === 'approve'
                  ? activeItem?.actionKind === 'edit_workspace'
                    ? 'Xác nhận cho phép sửa'
                    : `Xác nhận tạo patch trên ${activeItem?.machine}`
                  : decision === 'request_changes'
                    ? 'Yêu cầu lập lại kế hoạch'
                    : 'Xác nhận từ chối và dừng Run'}
              </SheetTitle>
              <SheetDescription className="mt-1">
                {activeItem?.project} · {activeItem?.machine} · mã hành động {activeItem?.actionId.slice(0, 12)}
              </SheetDescription>
            </div>

            {decision === 'request_changes' && (
              <div className="space-y-3 text-xs">
                <div className="space-y-1">
                  <p className="font-medium text-ink">Lý do có sẵn</p>
                  <CustomSelect ariaLabel="Lý do" value={reasonCode} options={REASON_PRESETS} onChange={setReasonCode} className="w-full" />
                </div>
                <label className="block space-y-1 font-medium text-ink">
                  Ghi chú thêm (lưu qua FARO cloud)
                  <Textarea rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Không dán source code hoặc secret." />
                </label>
              </div>
            )}

            {decision === 'approve' && needsReauthPrompt && (
              <label className="block space-y-1 rounded-lg border border-line bg-status-warn-soft p-3 text-xs font-medium text-status-warn">
                <span className="inline-flex items-center gap-1"><ShieldAlert size={14} /> Phiên đăng nhập quá 5 phút — xác nhận mật khẩu để cấp quyền ghi A1 (yêu cầu kết nối mạng):</span>
                <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Nhập mật khẩu tài khoản FARO" className="mt-2 bg-panel text-ink" />
              </label>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="outline" className="min-h-11" onClick={() => setActiveItem(null)}>Hủy</Button>
              <Button
                variant="primary"
                className="min-h-11"
                disabled={disabled || (decision === 'approve' && needsReauthPrompt && !password)}
                onClick={handleConfirm}
              >
                Xác nhận
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <LocalRunReportDialog
        runId={inspectTarget?.runId ?? null}
        run={inspectTarget ? (data.runs.find((r) => r.id === inspectTarget.runId) ?? null) : null}
        defaultTab={inspectTarget?.actionKind === 'export_patch' ? 'diff' : 'artifacts'}
        onClose={() => setInspectTarget(null)}
      />
    </div>
  )
}
