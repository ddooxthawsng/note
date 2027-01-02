import {
  ArrowUpCircle, Loader2, X
} from 'lucide-react'
import type { AgentHealthResponse } from '@/tools/build/localBuildAgentClient'

interface Props {
  latestAgentVersion: string
  agentHealth: AgentHealthResponse
  updatingAgent: boolean
  handleSelfUpdateAgent: () => Promise<void>
  setDismissedAgentUpdateVersion: React.Dispatch<React.SetStateAction<string | null>>
}

export function AgentUpdateAlert({
  latestAgentVersion, agentHealth, updatingAgent, handleSelfUpdateAgent,
  setDismissedAgentUpdateVersion,
}: Props) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-ink"
    >
      <div className="flex min-w-0 items-center gap-2">
        <ArrowUpCircle size={15} className="shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="leading-snug">
          Có bản cập nhật <strong>Local Terminal Agent v{latestAgentVersion}</strong> (máy bạn đang chạy{' '}
          <code className="rounded border border-line bg-ground px-1 font-mono text-[11px]">
            v{agentHealth.version || '?'}
          </code>
          ). Bấm nút để cập nhật ngay.
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={updatingAgent}
          onClick={() => void handleSelfUpdateAgent()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-55"
        >
          {updatingAgent ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <ArrowUpCircle size={12} />
          )}
          <span>{updatingAgent ? 'Đang cập nhật…' : `Cập nhật v${latestAgentVersion}`}</span>
        </button>
        <button
          type="button"
          onClick={() => setDismissedAgentUpdateVersion(latestAgentVersion)}
          aria-label="Ẩn thông báo cập nhật Agent"
          title="Ẩn tạm thời"
          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-panel text-ink-muted transition hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}
