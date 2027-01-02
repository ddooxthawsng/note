import { useMemo, useState } from 'react'
import { FileCode2, RefreshCw } from 'lucide-react'
import { Badge, Button } from '@/shared/ui'
import type { LocalRunDiffResponse } from './localWorkspaceClient'

interface LocalDiffPanelProps {
  diff: LocalRunDiffResponse | null
  loading: boolean
  onRefresh: () => void
}

const opBadgeVariant = (op: 'add' | 'modify' | 'delete') => {
  if (op === 'add') return 'success' as const
  if (op === 'delete') return 'danger' as const
  return 'info' as const
}

function diffLineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---')) return 'text-ink-muted'
  if (line.startsWith('@@')) return 'bg-subtle text-accent-text font-semibold'
  if (line.startsWith('+')) return 'bg-status-ok-soft text-status-ok'
  if (line.startsWith('-')) return 'bg-status-err-soft text-status-err'
  return 'text-ink-body'
}

export function LocalDiffPanel({ diff, loading, onRefresh }: LocalDiffPanelProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null)

  const visibleFiles = useMemo(() => {
    if (!diff?.files) return []
    if (!selectedPath) return diff.files
    return diff.files.filter((f) => f.path === selectedPath)
  }, [diff?.files, selectedPath])

  if (!diff || diff.files.length === 0) {
    return (
      <div className="space-y-3 rounded-lg border border-line bg-ground p-4 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-ink-muted">Chưa có diff nào cho phiên chạy này (chưa qua bước sửa C1 hoặc là phiên chỉ đọc).</span>
          <Button size="sm" variant="outline" disabled={loading} onClick={onRefresh}>
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Làm mới
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="default">{diff.stats.changedFiles} file</Badge>
          <span className="font-mono text-status-ok tabular-nums">+{diff.stats.additions}</span>
          <span className="font-mono text-status-err tabular-nums">-{diff.stats.deletions}</span>
          {diff.baseCommit && (
            <span className="font-mono text-[11px] text-ink-muted">base {diff.baseCommit.slice(0, 8)}</span>
          )}
          {diff.truncated && <Badge variant="warning">Đã rút gọn (&gt;40 file / 256 KiB)</Badge>}
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={onRefresh}>
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Làm mới
        </Button>
      </div>

      {diff.files.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedPath(null)}
            className={`rounded-full border px-2.5 py-1 font-mono text-[11px] transition ${
              selectedPath === null
                ? 'border-accent bg-accent/15 text-accent-text'
                : 'border-line bg-panel text-ink-body hover:bg-rail'
            }`}
          >
            Tất cả ({diff.files.length})
          </button>
          {diff.files.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => setSelectedPath(f.path)}
              className={`rounded-full border px-2.5 py-1 font-mono text-[11px] transition ${
                selectedPath === f.path
                  ? 'border-accent bg-accent/15 text-accent-text'
                  : 'border-line bg-panel text-ink-body hover:bg-rail'
              }`}
            >
              {f.path} <span className="text-status-ok">+{f.additions}</span>{' '}
              <span className="text-status-err">-{f.deletions}</span>
            </button>
          ))}
        </div>
      )}

      <div className="space-y-3">
        {visibleFiles.map((file) => (
          <div key={file.path} className="overflow-hidden rounded-lg border border-line bg-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-ground px-3 py-2">
              <span className="inline-flex items-center gap-1.5 font-mono font-medium text-ink">
                <FileCode2 size={13} className="text-ink-muted" />
                {file.path}
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] tabular-nums">
                  <span className="text-status-ok">+{file.additions}</span>{' '}
                  <span className="text-status-err">-{file.deletions}</span>
                </span>
                <Badge variant={opBadgeVariant(file.op)}>{file.op}</Badge>
              </div>
            </div>
            <pre className="max-h-72 overflow-auto p-0 font-mono text-[11px] leading-5">
              {file.diff.split('\n').map((line, idx) => (
                <div key={idx} className={`whitespace-pre px-3 ${diffLineClass(line)}`}>
                  {line || ' '}
                </div>
              ))}
            </pre>
          </div>
        ))}
      </div>
    </div>
  )
}
