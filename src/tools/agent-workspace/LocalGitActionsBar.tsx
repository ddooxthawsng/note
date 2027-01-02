import { useState } from 'react'
import { AlertTriangle, GitCommit, GitMerge, Loader2, RotateCcw, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import { Badge, Button, Input, Switch } from '@/shared/ui'
import {
  runLocalGitAction,
  type LocalGitActionKind,
  type LocalGitActionResponse,
} from './localWorkspaceClient'
import type { WorkspaceMode } from './workspaceModes'

interface LocalGitActionsBarProps {
  localToken: string
  runId: string
  workspaceMode: WorkspaceMode
  defaultMessage: string
  hasWorktree: boolean
  hasPatch: boolean
  onDone: () => void
}

const ACTION_LABELS: Record<LocalGitActionKind, string> = {
  'rollback-c0': 'Hoàn tác về C0',
  'apply-patch': 'Áp .patch vào repo gốc',
  'merge-worktree': 'Gộp nhánh Worktree',
  'commit-scoped': 'Commit file của phiên',
}

export function LocalGitActionsBar({
  localToken,
  runId,
  workspaceMode,
  defaultMessage,
  hasWorktree,
  hasPatch,
  onDone,
}: LocalGitActionsBarProps) {
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<LocalGitActionResponse | null>(null)
  const [strategy, setStrategy] = useState<'squash' | 'merge'>('squash')
  const [cleanupWorktree, setCleanupWorktree] = useState(false)
  const [commitMsg, setCommitMsg] = useState(defaultMessage.slice(0, 120))
  const [forceOverwrite, setForceOverwrite] = useState(false)

  const requestPreview = async (action: LocalGitActionKind) => {
    setBusy(true)
    setForceOverwrite(false)
    try {
      const res = await runLocalGitAction(localToken, {
        runId,
        action,
        dryRun: true,
        strategy,
      })
      setPreview(res)
      if (!commitMsg.trim()) setCommitMsg(defaultMessage.slice(0, 120))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không kiểm tra được thao tác Git.')
    } finally {
      setBusy(false)
    }
  }

  const execute = async () => {
    if (!preview) return
    setBusy(true)
    try {
      const res = await runLocalGitAction(localToken, {
        runId,
        action: preview.action,
        dryRun: false,
        force: forceOverwrite,
        strategy,
        cleanupWorktree,
        message: commitMsg.trim(),
      })
      if (!res.ok) {
        if (res.needsForce) {
          setPreview(res)
        }
        toast.error(res.error || 'Thao tác Git bị chặn.')
        return
      }
      toast.success(res.message || 'Đã thực hiện thao tác Git cục bộ.')
      setPreview(null)
      onDone()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể thực hiện thao tác Git.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-ink">Thao tác Git 1-Click tại máy (không tự push):</span>

        {workspaceMode === 'direct' && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void requestPreview('rollback-c0')}
            >
              <RotateCcw size={13} /> Hoàn tác về C0
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void requestPreview('commit-scoped')}
            >
              <GitCommit size={13} /> Commit file của phiên
            </Button>
          </>
        )}

        {workspaceMode === 'worktree' && hasWorktree && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void requestPreview('merge-worktree')}
          >
            <GitMerge size={13} /> Gộp Worktree (Squash / Merge)
          </Button>
        )}

        {workspaceMode === 'isolated-clone' && (
          <>
            {hasPatch && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void requestPreview('apply-patch')}
              >
                <Upload size={13} /> Áp .patch vào repo gốc
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void requestPreview('commit-scoped')}
            >
              <GitCommit size={13} /> Commit file đã áp
            </Button>
          </>
        )}

        {busy && <Loader2 size={14} className="animate-spin text-ink-muted" />}
      </div>

      {preview && (
        <div className="space-y-3 rounded-lg border border-line bg-ground p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-ink">Xác nhận: {ACTION_LABELS[preview.action]}</strong>
            <div className="flex flex-wrap items-center gap-1.5">
              {preview.sourceBranch && <Badge variant="info">{preview.sourceBranch}</Badge>}
              {(preview.targetBranch || preview.branch) && (
                <Badge variant="default">→ {preview.targetBranch || preview.branch}</Badge>
              )}
              {preview.patchFile && <Badge variant="default">{preview.patchFile}</Badge>}
            </div>
          </div>

          {preview.files && preview.files.length > 0 && (
            <ul className="max-h-28 space-y-0.5 overflow-auto rounded-md border border-line bg-panel p-2 font-mono text-[11px] text-ink-body">
              {preview.files.map((f) => (
                <li key={f.path}>
                  {f.op ? `[${f.op}] ` : ''}{f.path}
                </li>
              ))}
            </ul>
          )}

          {preview.modifiedExternally && preview.modifiedExternally.length > 0 && (
            <div className="space-y-2 rounded-md border border-status-warn/40 bg-status-warn-soft p-2.5 text-status-warn">
              <p className="flex items-start gap-1.5 font-medium">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                <span>
                  Tệp đã bị sửa thêm bên ngoài sau mốc C1: {preview.modifiedExternally.join(', ')}
                </span>
              </p>
              <label className="flex items-center justify-between gap-2 text-ink">
                <span>Ghi đè các chỉnh sửa ngoài và vẫn hoàn tác về C0</span>
                <Switch
                  checked={forceOverwrite}
                  onCheckedChange={setForceOverwrite}
                  aria-label="Xác nhận ghi đè"
                />
              </label>
            </div>
          )}

          {preview.action === 'merge-worktree' && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStrategy('squash')}
                  className={`rounded-full border px-2.5 py-1 text-[11px] ${strategy === 'squash' ? 'border-accent bg-accent/15 text-accent-text' : 'border-line bg-panel text-ink-body'}`}
                >
                  Squash (gọn 1 commit)
                </button>
                <button
                  type="button"
                  onClick={() => setStrategy('merge')}
                  className={`rounded-full border px-2.5 py-1 text-[11px] ${strategy === 'merge' ? 'border-accent bg-accent/15 text-accent-text' : 'border-line bg-panel text-ink-body'}`}
                >
                  Merge (--no-ff)
                </button>
              </div>
              <label className="flex items-center gap-1.5 text-ink">
                Dọn thư mục worktree sau khi gộp
                <Switch checked={cleanupWorktree} onCheckedChange={setCleanupWorktree} aria-label="Dọn worktree" />
              </label>
            </div>
          )}

          {(preview.action === 'commit-scoped' || (preview.action === 'merge-worktree' && strategy === 'merge')) && (
            <label className="block space-y-1 font-medium text-ink">
              Commit message
              <Input
                value={commitMsg}
                maxLength={200}
                onChange={(e) => setCommitMsg(e.target.value)}
                placeholder="feat(faro): ..."
              />
            </label>
          )}

          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setPreview(null)}>
              Hủy
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={
                busy ||
                (Boolean(preview.modifiedExternally?.length) && !forceOverwrite) ||
                ((preview.action === 'commit-scoped' || (preview.action === 'merge-worktree' && strategy === 'merge')) && !commitMsg.trim())
              }
              onClick={() => void execute()}
            >
              Thực thi tại máy
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
