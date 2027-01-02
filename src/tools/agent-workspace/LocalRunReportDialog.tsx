import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Copy, GitBranch, Laptop, Loader2, ShieldCheck, XCircle } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Skeleton,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/shared/ui'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import { LocalDiffPanel } from './LocalDiffPanel'
import { LocalGitActionsBar } from './LocalGitActionsBar'
import {
  connectLocalWorkspace,
  getLocalRunArtifacts,
  getLocalRunDiff,
  getLocalRunLive,
  isMobileOrTauriAndroid,
  pingLocalWorkspace,
  type LocalLiveChunk,
  type LocalRunArtifactsResponse,
  type LocalRunDiffResponse,
  type LocalRunLiveResponse,
} from './localWorkspaceClient'
import { active, type Run } from './workspaceApi'
import { resolveWorkspaceMode } from './workspaceModes'

interface LocalRunReportDialogProps {
  runId: string | null
  run?: Run | null
  defaultTab?: 'live' | 'diff' | 'artifacts'
  onClose: () => void
  footerSlot?: (ctx: { localToken: string; refreshDiff: () => void; refreshArtifacts: () => void }) => React.ReactNode
}

export function LocalRunReportDialog({
  runId,
  run,
  defaultTab,
  onClose,
  footerSlot,
}: LocalRunReportDialogProps) {
  const { user } = useAuth()
  const [loading, setLoading] = useState(false)
  const [localToken, setLocalToken] = useState('')
  const [report, setReport] = useState<LocalRunArtifactsResponse | null>(null)
  const [diff, setDiff] = useState<LocalRunDiffResponse | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [liveMeta, setLiveMeta] = useState<Omit<LocalRunLiveResponse, 'chunks'> | null>(null)
  const [liveChunks, setLiveChunks] = useState<LocalLiveChunk[]>([])
  const [autoScroll, setAutoScroll] = useState(true)
  const [nowSec, setNowSec] = useState(() => Date.now())
  const [fallbackReason, setFallbackReason] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'live' | 'diff' | 'artifacts'>('artifacts')

  const liveSeqRef = useRef(0)
  const logEndRef = useRef<HTMLDivElement | null>(null)
  const isRunLive = Boolean(run && active(run) && (run.phase === 'running' || run.phase === 'preflight'))

  const loadDiff = useCallback(async (token: string, id: string) => {
    setDiffLoading(true)
    try {
      const data = await getLocalRunDiff(token, id)
      setDiff(data)
    } catch {
      setDiff(null)
    } finally {
      setDiffLoading(false)
    }
  }, [])

  const loadArtifacts = useCallback(async (token: string, id: string) => {
    try {
      const data = await getLocalRunArtifacts(token, id)
      setReport(data)
    } catch {
      /* ignore transient refresh failure */
    }
  }, [])

  useEffect(() => {
    if (!runId) {
      setReport(null)
      setDiff(null)
      setLocalToken('')
      setLiveMeta(null)
      setLiveChunks([])
      setFallbackReason(null)
      liveSeqRef.current = 0
      return
    }
    const initialTab: 'live' | 'diff' | 'artifacts' =
      defaultTab ??
      (isRunLive
        ? 'live'
        : run?.phase === 'waiting_approval' || run?.phase === 'succeeded'
          ? 'diff'
          : 'artifacts')
    setActiveTab(initialTab)

    if (typeof window === 'undefined' || isMobileOrTauriAndroid()) {
      setReport(null)
      setDiff(null)
      setLocalToken('')
      setFallbackReason('Trên thiết bị di động không kết nối trực tiếp tới loopback 127.0.0.1 của máy trạm.')
      return
    }

    let cancelled = false
    setLoading(true)
    setReport(null)
    setDiff(null)
    setLiveMeta(null)
    setLiveChunks([])
    liveSeqRef.current = 0
    setFallbackReason(null)

    void (async () => {
      try {
        const ping = await pingLocalWorkspace(1600)
        if (!ping) {
          if (!cancelled) setFallbackReason('Chưa phát hiện Local Workspace Agent đang chạy tại 127.0.0.1:17421.')
          return
        }
        const apiOrigin = new URL(getApiBaseUrl() || window.location.origin).origin
        const jwt = getAuthToken() || ''
        if (!jwt) {
          if (!cancelled) setFallbackReason('Chưa có phiên đăng nhập để mở cầu loopback an toàn.')
          return
        }
        const { localToken: tok } = await connectLocalWorkspace(user?.uid, apiOrigin, jwt)
        if (cancelled) return
        setLocalToken(tok)
        const [artRes, diffRes, liveRes] = await Promise.all([
          getLocalRunArtifacts(tok, runId),
          getLocalRunDiff(tok, runId).catch(() => null),
          getLocalRunLive(tok, runId, 0).catch(() => null),
        ])
        if (cancelled) return
        setReport(artRes)
        setDiff(diffRes)
        if (liveRes) {
          setLiveMeta({
            runId: liveRes.runId,
            active: liveRes.active,
            stepId: liveRes.stepId,
            role: liveRes.role,
            mode: liveRes.mode,
            provider: liveRes.provider,
            attempt: liveRes.attempt,
            startedAt: liveRes.startedAt,
            nextSeq: liveRes.nextSeq,
            reset: liveRes.reset,
            truncated: liveRes.truncated,
          })
          setLiveChunks(liveRes.chunks)
          liveSeqRef.current = liveRes.nextSeq
        }
      } catch (err) {
        if (!cancelled) {
          setFallbackReason(
            err instanceof Error ? err.message : 'Không đọc được báo cáo từ máy local (hãy cập nhật agent lên m6.0).',
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [runId, user?.uid, defaultTab, isRunLive, run?.phase])

  // Poll live log stream while dialog is open on Live tab or while step is active.
  useEffect(() => {
    if (!runId || !localToken) return
    if (!isRunLive && !liveMeta?.active && activeTab !== 'live') return
    let stopped = false
    const timer = window.setInterval(() => {
      setNowSec(Date.now())
      if (stopped) return
      void getLocalRunLive(localToken, runId, liveSeqRef.current)
        .then((res) => {
          if (stopped) return
          setLiveMeta({
            runId: res.runId,
            active: res.active,
            stepId: res.stepId,
            role: res.role,
            mode: res.mode,
            provider: res.provider,
            attempt: res.attempt,
            startedAt: res.startedAt,
            nextSeq: res.nextSeq,
            reset: res.reset,
            truncated: res.truncated,
          })
          if (res.reset) {
            setLiveChunks(res.chunks.slice(-400))
          } else if (res.chunks.length > 0) {
            setLiveChunks((prev) => [...prev, ...res.chunks].slice(-400))
          }
          liveSeqRef.current = res.nextSeq
        })
        .catch(() => {
          /* ignore transient poll failure */
        })
    }, 1200)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [runId, localToken, isRunLive, liveMeta?.active, activeTab])

  useEffect(() => {
    if (autoScroll && activeTab === 'live') {
      logEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' })
    }
  }, [liveChunks.length, autoScroll, activeTab])

  const inspectCmd = runId ? `node workspace-agent.mjs inspect ${runId}` : ''
  const elapsedSec = liveMeta?.startedAt ? Math.max(0, Math.floor((nowSec - liveMeta.startedAt) / 1000)) : 0

  return (
    <Dialog open={!!runId} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>Báo cáo cục bộ</span>
            {runId && <span className="font-mono text-xs text-ink-muted">{runId.slice(0, 8)}</span>}
            {liveMeta?.active && <Badge variant="info">Đang chạy · {elapsedSec}s</Badge>}
          </DialogTitle>
          <DialogDescription>
            {run?.goal || 'Kế hoạch, live log, unified diff và patch chỉ nằm trên ổ đĩa máy local.'}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success">
              <ShieldCheck size={12} className="mr-1 inline" />
              Đọc trực tiếp từ 127.0.0.1 · Không gửi lên Cloud
            </Badge>
            {report?.worktree?.branch && (
              <Badge variant="info">
                <GitBranch size={12} className="mr-1 inline" />
                Worktree: {report.worktree.branch}
              </Badge>
            )}
          </div>

          {loading && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-ink-muted">
                <Loader2 size={14} className="animate-spin" /> Đang kết nối máy local...
              </div>
              <Skeleton className="h-28 w-full" />
            </div>
          )}

          {!loading && localToken && (
            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'live' | 'diff' | 'artifacts')} className="space-y-3">
              <TabsList>
                <TabsTrigger value="live">
                  Live & Log {liveMeta?.active && <Badge variant="info" className="ml-1.5">Live</Badge>}
                </TabsTrigger>
                <TabsTrigger value="diff">
                  Diff thay đổi ({diff?.stats.changedFiles ?? 0})
                </TabsTrigger>
                <TabsTrigger value="artifacts">
                  Artifacts & Patch ({report?.artifacts.length ?? 0})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="live" className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {liveMeta?.stepId ? (
                      <>
                        <strong className="font-mono text-ink">{liveMeta.stepId}</strong>
                        <Badge variant="default">{liveMeta.role}</Badge>
                        {liveMeta.provider && <Badge variant="info">{liveMeta.provider}</Badge>}
                        <Badge variant={liveMeta.active ? 'info' : 'default'}>
                          {liveMeta.active ? `Đang stream (${elapsedSec}s)` : 'Đã kết thúc'}
                        </Badge>
                        {liveMeta.truncated && <Badge variant="warning">Buffer đã cắt cũ (&gt;128 KiB)</Badge>}
                      </>
                    ) : (
                      <span className="text-ink-muted">Chưa có luồng stdout/stderr trực tiếp nào đang lưu trong bộ nhớ đệm.</span>
                    )}
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
                    Cuộn tự động
                    <Switch checked={autoScroll} onCheckedChange={setAutoScroll} aria-label="Cuộn tự động" />
                  </label>
                </div>

                <div className="max-h-72 overflow-auto rounded-lg border border-line bg-panel p-3 font-mono text-[11px] leading-5">
                  {liveChunks.length === 0 ? (
                    <p className="text-ink-muted">Đang đợi đầu ra từ CLI hoặc chuyển sang tab Artifacts để xem các bước đã hoàn tất.</p>
                  ) : (
                    liveChunks.map((c) => (
                      <span
                        key={c.seq}
                        className={
                          c.stream === 'stderr'
                            ? 'whitespace-pre-wrap break-words text-status-err'
                            : c.stream === 'system'
                              ? 'block whitespace-pre-wrap break-words text-accent-text'
                              : 'whitespace-pre-wrap break-words text-ink-body'
                        }
                      >
                        {c.text}
                      </span>
                    ))
                  )}
                  <div ref={logEndRef} />
                </div>
              </TabsContent>

              <TabsContent value="diff">
                <LocalDiffPanel
                  diff={diff}
                  loading={diffLoading}
                  onRefresh={() => { if (runId) void loadDiff(localToken, runId) }}
                />
              </TabsContent>

              <TabsContent value="artifacts" className="space-y-3">
                {report && report.patches.length > 0 && (
                  <div className="rounded-lg border border-line bg-ground p-3">
                    <p className="mb-1 font-semibold text-ink">Tệp patch đã xuất cục bộ</p>
                    <ul className="space-y-1 font-mono text-[11px] text-ink-body">
                      {report.patches.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {!report || report.artifacts.length === 0 ? (
                  <p className="rounded-lg border border-line bg-ground p-4 text-ink-muted">
                    Chưa có artifact nào cho phiên chạy này trên máy local.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {report.artifacts.map((art) => (
                      <li key={art.file} className="space-y-2 rounded-lg border border-line bg-ground p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {art.ok ? (
                              <CheckCircle2 size={14} className="text-status-ok" />
                            ) : (
                              <XCircle size={14} className="text-status-err" />
                            )}
                            <strong className="font-mono text-ink">{art.stepId}</strong>
                            <Badge variant="default">{art.role}</Badge>
                            <Badge variant="info">lần {art.attempt}</Badge>
                            {art.provider && <Badge variant="default">{art.provider}</Badge>}
                            {art.exitCode !== null && (
                              <Badge variant={art.exitCode === 0 ? 'success' : 'danger'}>
                                exit {art.exitCode}
                              </Badge>
                            )}
                          </div>
                          {art.finishedAt > 0 && (
                            <span className="font-mono text-[11px] text-ink-muted">
                              {new Date(art.finishedAt).toLocaleTimeString('vi-VN')}
                            </span>
                          )}
                        </div>

                        {art.content && (
                          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-panel p-2.5 font-mono text-[11px] leading-relaxed text-ink-body">
                            {art.content}
                          </pre>
                        )}

                        {art.stderr && (
                          <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md border border-status-err/30 bg-status-err-soft p-2.5 font-mono text-[11px] text-status-err">
                            {art.stderr}
                          </pre>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
            </Tabs>
          )}

          {!loading && localToken && runId && (footerSlot || (run && !active(run))) && (
            <div className="border-t border-line pt-3">
              {footerSlot ? (
                footerSlot({
                  localToken,
                  refreshDiff: () => { void loadDiff(localToken, runId) },
                  refreshArtifacts: () => { void loadArtifacts(localToken, runId) },
                })
              ) : run ? (
                <LocalGitActionsBar
                  localToken={localToken}
                  runId={runId}
                  workspaceMode={resolveWorkspaceMode(run.workspaceMode || diff?.workspaceMode)}
                  defaultMessage={run.goal}
                  hasWorktree={Boolean(report?.worktree?.exists)}
                  hasPatch={Boolean((report?.patches.length ?? 0) > 0 || diff?.checkpointId)}
                  onDone={() => {
                    void loadDiff(localToken, runId)
                    void loadArtifacts(localToken, runId)
                  }}
                />
              ) : null}
            </div>
          )}

          {!loading && fallbackReason && (
            <div className="space-y-3 rounded-lg border border-line bg-ground p-4">
              <p className="flex items-start gap-2 text-ink-body">
                <Laptop size={15} className="mt-0.5 shrink-0 text-ink-muted" />
                <span>{fallbackReason}</span>
              </p>
              <p className="text-ink-muted">Bạn có thể xem trực tiếp trên terminal tại máy đích:</p>
              <div className="flex items-center gap-2 rounded-md border border-line bg-subtle py-1 pl-3 pr-1">
                <code className="flex-1 break-all font-mono text-ink">{inspectCmd}</code>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Sao chép lệnh xem chi tiết"
                  onClick={async () => {
                    if (await copyTextToClipboard(inspectCmd)) {
                      toast.success('Đã sao chép lệnh')
                    }
                  }}
                >
                  <Copy size={14} />
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
