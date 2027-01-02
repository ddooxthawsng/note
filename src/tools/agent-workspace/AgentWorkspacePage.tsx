import { useState } from 'react'
import { CloudOff, Loader2, OctagonX, RefreshCw, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { Badge, Button, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import { ApprovalsTab } from './ApprovalsTab'
import { Projects } from './ProjectsTab'
import { RunsTab } from './RunsTab'
import { TeamsWorkflowsTab } from './TeamsWorkflowsTab'
import { active, workspaceApi } from './workspaceApi'
import { useWorkspace } from './useWorkspace'
import { describePendingWorkspaceOp } from './workspaceOffline'

const clock = (ms: number) => new Date(ms).toLocaleTimeString('vi-VN')

export { Projects, RunsTab as Runs, TeamsWorkflowsTab, ApprovalsTab }

function getDeepLinkApprovalId(): string | undefined {
  if (typeof window === 'undefined') return undefined
  const m = window.location.pathname.match(/\/tools\/agent-workspace\/approvals\/([a-zA-Z0-9-]+)/)
  return m?.[1]
}

export default function AgentWorkspacePage() {
  const {
    snapshot,
    updatedAt,
    cachedAt,
    isOffline,
    pendingOps,
    syncing,
    error,
    reload,
    syncOfflineNow,
    cancelQueuedOp,
  } = useWorkspace()
  const deepLinkId = getDeepLinkApprovalId()
  const [tab, setTab] = useState(deepLinkId ? 'approvals' : 'runs')
  const [focusApprovalId, setFocusApprovalId] = useState<string | undefined>(deepLinkId)
  const [busy, setBusy] = useState(false)

  const pendingApprovals = (snapshot?.approvals ?? []).filter((a) => a.status === 'pending').length
  const activeRunsCount = (snapshot?.runs ?? []).filter(active).length
  const hasEmergencyTarget = activeRunsCount > 0 || pendingApprovals > 0
  const metrics = snapshot?.metrics

  async function submit(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
        toast.error('Chưa nhận được phản hồi. Kiểm tra trạng thái Workspace trước khi thử lại.')
      } else {
        toast.error(e instanceof Error ? e.message : 'Không thực hiện được thao tác.')
      }
    } finally {
      await reload()
      setBusy(false)
    }
  }

  const disabled = busy
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="w-full space-y-4 px-3 py-4 pb-28 sm:px-5 lg:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-2xl font-medium text-ink">Agent Workspace</h1>
            <Badge variant="primary">M6.2 · Offline Sync</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            {hasEmergencyTarget && (
              <Button
                variant="outline"
                size="sm"
                disabled={disabled || isOffline}
                className="border-status-err/40 text-status-err hover:bg-status-err-soft"
                onClick={() =>
                  void submit(async () => {
                    if (
                      !(await confirmDialog(
                        'Dừng khẩn cấp toàn bộ Workspace?',
                        `Hủy ngay ${activeRunsCount} phiên đang chạy và ${pendingApprovals} yêu cầu chờ duyệt trên mọi máy.`,
                        'Dừng khẩn cấp',
                      ))
                    )
                      return
                    const res = await workspaceApi.emergencyStop()
                    toast.success(`Đã gửi lệnh dừng khẩn cấp (${res.cancelledRuns} phiên)`)
                  })
                }
              >
                <OctagonX size={14} /> Dừng khẩn cấp
              </Button>
            )}
            {!!updatedAt && <span>{snapshot?.online.length ?? 0} máy trực tuyến · {clock(updatedAt)}</span>}
            <Button variant="outline" size="icon" aria-label="Đồng bộ lại" onClick={() => void syncOfflineNow()}>
              <RefreshCw size={15} className={syncing ? 'animate-spin' : undefined} />
            </Button>
          </div>
        </header>

        {(isOffline || pendingOps.length > 0 || syncing) && (
          <div
            role="status"
            className="space-y-2 rounded-xl border border-status-warn/40 bg-status-warn-soft px-4 py-3 text-xs text-ink"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {syncing ? (
                  <Loader2 size={14} className="animate-spin text-accent-text" />
                ) : (
                  <CloudOff size={14} className="text-status-warn" />
                )}
                <span className="font-medium">
                  {isOffline
                    ? `Đang ở chế độ Offline${cachedAt ? ` · bản lưu ${clock(cachedAt)}` : ''}. Thao tác sẽ tự xếp hàng & đồng bộ lại khi có mạng.`
                    : syncing
                      ? 'Đang tự đồng bộ các thao tác offline lên Cloud...'
                      : `Có ${pendingOps.length} thao tác đang chờ đồng bộ lên Cloud.`}
                </span>
              </div>
              {!isOffline && pendingOps.length > 0 && (
                <Button size="sm" variant="primary" disabled={syncing} onClick={() => void syncOfflineNow()}>
                  <RefreshCw size={13} className={syncing ? 'animate-spin' : undefined} /> Đồng bộ ngay
                </Button>
              )}
            </div>
            {pendingOps.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {pendingOps.map((op) => (
                  <span
                    key={op.id ?? `${op.path}-${op.createdAt}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 text-[11px] text-ink-body"
                  >
                    <span className="max-w-[260px] truncate">{describePendingWorkspaceOp(op)}</span>
                    {op.id !== undefined && (
                      <button
                        type="button"
                        aria-label="Hủy thao tác khỏi hàng đợi"
                        className="text-ink-muted hover:text-status-err"
                        onClick={() => void cancelQueuedOp(op.id!)}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {metrics && (
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-panel p-3.5 text-xs sm:grid-cols-3 lg:grid-cols-5">
            <div>
              <p className="text-ink-muted">Phiên 30 ngày</p>
              <p className="font-mono text-sm font-semibold text-ink tabular-nums">{metrics.totals.runsCreated}</p>
            </div>
            <div>
              <p className="text-ink-muted">Hoàn tất</p>
              <p className="font-mono text-sm font-semibold text-status-ok tabular-nums">{metrics.totals.runsSucceeded}</p>
            </div>
            <div>
              <p className="text-ink-muted">Bị chặn / lỗi</p>
              <p className="font-mono text-sm font-semibold text-status-warn tabular-nums">
                {metrics.totals.runsBlocked + metrics.totals.runsFailed}
              </p>
            </div>
            <div>
              <p className="text-ink-muted">Quyết định duyệt</p>
              <p className="font-mono text-sm font-semibold text-ink tabular-nums">{metrics.totals.approvalsDecided}</p>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <p className="text-ink-muted">Sự kiện / mục tiêu ngày</p>
              <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                {metrics.totals.eventsProcessed} / {metrics.quotaBudget.workerDailyTarget}
              </p>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg bg-status-err-soft p-4 text-sm text-status-err">
            {error}{' '}
            <Button variant="outline" size="sm" onClick={() => void reload()}>
              Thử lại
            </Button>
          </div>
        )}
        {!snapshot && !error && <Skeleton className="h-56 w-full" />}

        {snapshot && (
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <TabsList aria-label="Agent Workspace" className="flex-wrap">
              <TabsTrigger value="runs" className="min-h-10">Phiên chạy</TabsTrigger>
              <TabsTrigger value="approvals" className="min-h-10">
                Chờ tôi {pendingApprovals > 0 && <Badge variant="warning" className="ml-1.5">{pendingApprovals}</Badge>}
              </TabsTrigger>
              <TabsTrigger value="teams" className="min-h-10">Đội & quy trình</TabsTrigger>
              <TabsTrigger value="projects" className="min-h-10">Máy & dự án</TabsTrigger>
            </TabsList>

            <TabsContent value="runs">
              <RunsTab
                data={snapshot}
                disabled={disabled}
                submit={submit}
                setup={() => setTab('projects')}
                onOpenApproval={(apId) => {
                  setFocusApprovalId(apId)
                  setTab('approvals')
                }}
              />
            </TabsContent>
            <TabsContent value="approvals">
              <ApprovalsTab
                data={snapshot}
                disabled={disabled}
                initialApprovalId={focusApprovalId}
                submit={submit}
              />
            </TabsContent>
            <TabsContent value="teams">
              <TeamsWorkflowsTab data={snapshot} disabled={disabled} submit={submit} />
            </TabsContent>
            <TabsContent value="projects">
              <Projects data={snapshot} disabled={disabled} submit={submit} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  )
}
