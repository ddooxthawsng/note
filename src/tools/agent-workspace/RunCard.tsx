import { useMemo,useState } from 'react'
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  FileText,
  GitBranch,
  History,Pin,Square
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Badge,
  Button,Tabs,
  TabsContent,
  TabsList,
  TabsTrigger
} from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  active,
  phases,
  workspaceApi,
  type AgentSpec,
  type ApprovalItem,
  type CheckpointItem,
  type Run,
  type Snapshot,
  type TeamSpec
} from './workspaceApi'
import { cancelPendingOp } from '@/shared/lib/localCache'
import { resolveWorkspaceMode,WORKSPACE_MODE_MAP } from './workspaceModes'
import { runOrQueueWorkspaceMutation, WORKSPACE_CHANNEL } from './workspaceOffline'

const order = ['queued', 'preflight', 'planning', 'reviewing', 'succeeded'] as const
function Presence({ online }: { online: boolean }) {
  return <Badge variant={online ? 'success' : 'default'}>{online ? 'Trực tuyến' : 'Ngoại tuyến'}</Badge>
}

export function RunCard({
  run,
  data,
  online,
  disabled,
  submit,
  onRestore,
  onOpenApproval,
  onInspectLocal,
}: {
  run: Run
  data: Snapshot
  online: boolean
  disabled: boolean
  submit: (fn: () => Promise<void>) => Promise<void>
  onRestore: (run: Run, cp: CheckpointItem) => void
  onOpenApproval?: (approvalId: string) => void
  onInspectLocal: (runId: string) => void
}) {
  const live = active(run)
  const stopping = live && !!run.stop
  const failed = run.phase === 'failed' || run.phase === 'expired' || run.phase === 'blocked'
  const isV2 = Boolean(run.teamId && run.workflowId)
  const [expanded, setExpanded] = useState(live && isV2)
  const [compareA, setCompareA] = useState('')
  const [compareB, setCompareB] = useState('')

  const runCheckpoints = useMemo(
    () => (data.checkpoints ?? []).filter((c) => c.runId === run.id),
    [data.checkpoints, run.id],
  )
  const runApprovals = useMemo(
    () => (data.approvals ?? []).filter((a) => a.runId === run.id),
    [data.approvals, run.id],
  )
  const cpA = runCheckpoints.find((c) => c.id === compareA)
  const cpB = runCheckpoints.find((c) => c.id === compareB)

  const teamDef = (data.definitions ?? []).find(
    (d) => d.kind === 'team' && d.id === run.teamId && d.version === run.teamVersion,
  )
  const teamMembers = (teamDef?.spec as TeamSpec | undefined)?.members ?? []

  return (
    <li className="space-y-3 border-b border-line p-5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <span className="break-all font-medium text-ink">{run.project} · {run.machine}</span>
        <span className="font-mono">{run.id.slice(0, 8)}</span>
        {isV2 && (
          <Badge variant="default">
            {run.teamId} v{run.teamVersion} · {run.workflowId} v{run.workflowVersion}
          </Badge>
        )}
        {isV2 && (
          <Badge variant={WORKSPACE_MODE_MAP[resolveWorkspaceMode(run.workspaceMode)].badgeVariant}>
            {WORKSPACE_MODE_MAP[resolveWorkspaceMode(run.workspaceMode)].shortLabel}
          </Badge>
        )}
        {run.parentRunId && (
          <Badge variant="info">
            <GitBranch size={11} className="mr-1 inline" />Từ {run.parentRunId.slice(0, 8)}
          </Badge>
        )}
        {live && !online && !run.pendingOfflineOpId && <Presence online={false} />}
        {run.pendingOfflineOpId !== undefined && (
          <Badge variant="warning">Chờ mạng đồng bộ</Badge>
        )}
        <Badge
          className="ml-auto"
          variant={
            failed
              ? 'danger'
              : stopping || run.phase === 'waiting_approval'
                ? 'warning'
                : live
                  ? 'info'
                  : run.phase === 'succeeded'
                    ? 'success'
                    : 'default'
          }
        >
          {stopping ? 'Đã yêu cầu dừng' : phases[run.phase]}
        </Badge>
      </div>

      <p className="whitespace-pre-wrap break-words text-sm font-semibold text-ink">{run.goal}</p>

      {!isV2 && (live || run.phase === 'succeeded') && (
        <ol className="flex flex-wrap gap-x-4 gap-y-2 text-xs" aria-label="Tiến trình mô phỏng">
          {order.map((phase, i) => {
            const done = run.seq > i || run.phase === 'succeeded'
            const Icon = done ? Check : Circle
            return (
              <li
                key={phase}
                className={
                  'flex items-center gap-1 ' +
                  (done ? 'text-status-ok' : run.phase === phase ? 'font-semibold text-accent-text' : 'text-ink-muted')
                }
              >
                <Icon size={12} />
                {phases[phase]}
              </li>
            )
          })}
        </ol>
      )}

      {run.phase === 'failed' && (
        <p className="text-xs text-status-err">Kiểm tra Git, thư mục đã đăng ký và HEAD trên máy. Đăng ký lại nếu đã đổi commit.</p>
      )}

      {isV2 && expanded && (
        <Tabs defaultValue="timeline" className="rounded-lg border border-line bg-ground p-3">
          <TabsList className="mb-3">
            <TabsTrigger value="timeline">Timeline</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
            <TabsTrigger value="checkpoints">Checkpoints ({runCheckpoints.length})</TabsTrigger>
            <TabsTrigger value="review">Review ({runApprovals.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="timeline" className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-ink-muted">Bước hiện tại: <strong className="font-mono text-ink">{run.stepId ?? run.phase}</strong> (lần {run.attempt ?? 1})</span>
              {live && !run.pendingOfflineOpId && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled || Boolean(run.checkpointReqId)}
                  onClick={() => void submit(async () => {
                    const clientRequestId = crypto.randomUUID()
                    const outcome = await runOrQueueWorkspaceMutation({
                      online: typeof navigator === 'undefined' || navigator.onLine,
                      action: () => workspaceApi.requestCheckpoint(run.id, clientRequestId),
                      fallbackOp: {
                        method: 'POST',
                        path: `/api/workspace/runs/${encodeURIComponent(run.id)}/checkpoint-requests`,
                        body: { clientRequestId },
                      },
                    })
                    toast.success(
                      outcome.queued
                        ? 'Đã xếp hàng yêu cầu lưu mốc (chờ có mạng)'
                        : 'Đã yêu cầu lưu mốc tại ranh giới bước tiếp theo',
                    )
                  })}
                >
                  <BookmarkPlus size={13} /> {run.checkpointReqId ? 'Đang đợi bước kết thúc' : 'Lưu mốc'}
                </Button>
              )}
            </div>
            {(run.timeline ?? []).length === 0 ? (
              <p className="text-ink-muted">Chưa có sự kiện nào.</p>
            ) : (
              <ul className="space-y-1.5">
                {(run.timeline ?? []).slice().reverse().map((entry, idx) => (
                  <li key={`${entry.ts}-${idx}`} className="flex flex-wrap items-center gap-2 border-b border-line pb-1.5 last:border-b-0">
                    <span className="font-mono text-[11px] text-ink-muted">{new Date(entry.ts).toLocaleTimeString('vi-VN')}</span>
                    <Badge variant="default">{entry.role}</Badge>
                    <span className="text-ink-body">{entry.summary}</span>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>

          <TabsContent value="team" className="space-y-2 text-xs">
            <p className="text-ink-muted">Cấu hình đã chốt bất biến khi tạo Run. Sửa Team mới không ảnh hưởng Run này.</p>
            {teamMembers.length > 0 ? (
              <ul className="divide-y divide-line rounded-md border border-line bg-panel">
                {teamMembers.map((m) => {
                  const agentDef = (data.definitions ?? []).find(
                    (d) => d.kind === 'agent' && d.id === m.agentId && d.version === m.agentVersion,
                  )
                  const agentSpec = agentDef?.spec as AgentSpec | undefined
                  return (
                    <li key={m.role} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <strong>{m.role}</strong> · <span className="font-mono">{m.agentId}@v{m.agentVersion}</span>
                        {agentSpec?.cli && (
                          <Badge variant="info">
                            {agentSpec.cli}{agentSpec.model ? ` · ${agentSpec.model}` : ''}
                          </Badge>
                        )}
                      </span>
                      <Badge variant={m.maxAccess === 'workspace-write' ? 'warning' : 'default'}>
                        {m.maxAccess === 'workspace-write' ? 'Ghi workspace' : 'Chỉ đọc'}
                      </Badge>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="font-mono text-ink-body">{run.teamId} v{run.teamVersion} / {run.workflowId} v{run.workflowVersion}</p>
            )}
          </TabsContent>

          <TabsContent value="checkpoints" className="space-y-2 text-xs">
            {runCheckpoints.length === 0 ? (
              <p className="text-ink-muted">Chưa có mốc nào được đồng bộ.</p>
            ) : (
              <>
                {runCheckpoints.length >= 2 && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-panel p-2">
                    <span className="text-ink-muted">So sánh:</span>
                    <CustomSelect
                      ariaLabel="Mốc A"
                      value={compareA}
                      onChange={setCompareA}
                      options={runCheckpoints.map((c) => ({ value: c.id, label: `${c.kind} · lần ${c.attempt}` }))}
                      className="w-36"
                    />
                    <span className="text-ink-muted">vs</span>
                    <CustomSelect
                      ariaLabel="Mốc B"
                      value={compareB}
                      onChange={setCompareB}
                      options={runCheckpoints.map((c) => ({ value: c.id, label: `${c.kind} · lần ${c.attempt}` }))}
                      className="w-36"
                    />
                    {cpA && cpB && (
                      <span className="font-mono text-ink">
                        Δ {cpB.changedFiles - cpA.changedFiles} file · +{cpB.additions - cpA.additions} −{cpB.deletions - cpA.deletions}
                      </span>
                    )}
                  </div>
                )}
                <ul className="divide-y divide-line rounded-md border border-line bg-panel">
                  {runCheckpoints.map((cp) => (
                    <li key={cp.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <Badge variant={cp.kind === 'C2' ? 'success' : cp.kind === 'C1' ? 'info' : 'default'}>{cp.kind}</Badge>
                      <span className="font-medium text-ink">{cp.label || `Lần ${cp.attempt}`}</span>
                      {cp.pinned && <Pin size={12} className="text-accent-text" />}
                      <span className="font-mono text-ink-muted">{cp.changedFiles} file · +{cp.additions} −{cp.deletions}</span>
                      {typeof cp.testsTotal === 'number' && (
                        <Badge variant={cp.testsPassed === cp.testsTotal ? 'success' : 'danger'}>
                          {cp.testsPassed ?? 0}/{cp.testsTotal} test
                        </Badge>
                      )}
                      {cp.availability === 'ready' ? (
                        <Button size="sm" variant="outline" className="ml-auto" disabled={disabled} onClick={() => onRestore(run, cp)}>
                          <History size={12} /> Tạo Run từ đây
                        </Button>
                      ) : (
                        <Badge variant="danger" className="ml-auto">Không khả dụng</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </TabsContent>

          <TabsContent value="review" className="space-y-2 text-xs">
            {runApprovals.length === 0 ? (
              <p className="text-ink-muted">Chưa có yêu cầu duyệt nào cho Run này.</p>
            ) : (
              <ul className="divide-y divide-line rounded-md border border-line bg-panel">
                {runApprovals.map((ap: ApprovalItem) => (
                  <li key={ap.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div>
                      <strong className="text-ink">{ap.actionKind === 'edit_workspace' ? 'A1 · Cho phép sửa' : 'A2 · Nhận bản sửa'}</strong>
                      <p className="font-mono text-[11px] text-ink-muted">lần {ap.attempt} · {ap.status}</p>
                    </div>
                    <Button size="sm" variant={ap.status === 'pending' ? 'primary' : 'outline'} onClick={() => onOpenApproval?.(ap.id)}>
                      {ap.status === 'pending' ? 'Xem yêu cầu' : 'Chi tiết'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </TabsContent>
        </Tabs>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <time dateTime={new Date(run.updatedAt).toISOString()}>{new Date(run.updatedAt).toLocaleString('vi-VN')}</time>
        <div className="flex flex-wrap items-center gap-2">
          {isV2 && (
            <>
              <Button size="sm" variant="outline" onClick={() => onInspectLocal(run.id)}>
                <FileText size={13} /> Báo cáo local
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setExpanded((v) => !v)}>
                {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                {expanded ? 'Thu gọn' : 'Chi tiết 4 tab'}
              </Button>
            </>
          )}
          {run.pendingOfflineOpId !== undefined ? (
            <Button
              size="sm"
              className="min-h-10"
              variant="outline"
              onClick={() =>
                void submit(async () => {
                  await cancelPendingOp(run.pendingOfflineOpId!, WORKSPACE_CHANNEL)
                  toast.success('Đã hủy phiên khỏi hàng đợi offline')
                })
              }
            >
              <Square size={12} /> Hủy hàng đợi
            </Button>
          ) : live && (
            <Button
              size="sm"
              className="min-h-10"
              variant="outline"
              disabled={disabled || stopping}
              onClick={() =>
                void submit(async () => {
                  if (!(await confirmDialog('Dừng phiên chạy?', 'Máy sẽ xác nhận ở lần đồng bộ tiếp theo.', 'Dừng phiên'))) return
                  const outcome = await runOrQueueWorkspaceMutation({
                    online: typeof navigator === 'undefined' || navigator.onLine,
                    action: () => workspaceApi.stop(run.id),
                    fallbackOp: { method: 'POST', path: `/api/workspace/runs/${encodeURIComponent(run.id)}/stop`, body: {} },
                  })
                  if (outcome.queued) toast.success('Đã xếp hàng lệnh dừng (sẽ gửi ngay khi có mạng)')
                })
              }
            >
              <Square size={12} /> Dừng
            </Button>
          )}
        </div>
      </div>
    </li>
  )
}
