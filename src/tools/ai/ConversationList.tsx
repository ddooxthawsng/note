import {
  Loader2, MessageSquarePlus, Sparkles,
  Trash2
} from 'lucide-react'
import {
  type AiRetentionConfig, type AiSessionSummary
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import type { WorkspaceTab, AiConversation } from './aiConversation'

interface Props {
  createNewChat: () => void
  loadingSessions: boolean
  sessions: AiConversation[]
  activeSession: AiConversation | null
  tab: WorkspaceTab
  setSessionCtxMenu: React.Dispatch<React.SetStateAction<{ session: AiConversation; x: number; y: number; } | null>>
  setActiveId: React.Dispatch<React.SetStateAction<string>>
  setTab: React.Dispatch<React.SetStateAction<WorkspaceTab>>
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>
  confirmTrashSession: (session: AiConversation) => Promise<void>
  retention: AiRetentionConfig | null
  trashedSessions: AiSessionSummary[]
}

export function ConversationList({
  createNewChat, loadingSessions, sessions, activeSession, tab, setSessionCtxMenu,
  setActiveId, setTab, setMobileSidebarOpen, confirmTrashSession, retention,
  trashedSessions,
}: Props) {
  return (
    <>
      <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-accent-text" />
          <span className="text-base text-ink">AI Workspace</span>
        </div>
        <button
          type="button"
          onClick={createNewChat}
          title="Cuộc trò chuyện mới"
          className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/15"
        >
          <MessageSquarePlus size={13} />
          <span>Mới</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {loadingSessions ? (
          <div className="flex items-center justify-center py-6 text-xs text-ink-muted">
            <Loader2 size={14} className="mr-1.5 animate-spin" /> Đang tải...
          </div>
        ) : sessions.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-ink-muted">
            Chưa có lịch sử chat. Nhập câu hỏi để bắt đầu ngay.
          </p>
        ) : (
          sessions.map((s) => {
            const isActive = s.id === activeSession?.id && tab === 'chat'
            return (
              <div
                key={s.id}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setSessionCtxMenu({ session: s, x: e.clientX, y: e.clientY })
                }}
                className={cn(
                  'group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition',
                  isActive
                    ? 'bg-accent/10 font-semibold text-accent-text'
                    : 'text-ink-body hover:bg-panel',
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(s.id)
                    setTab('chat')
                    setMobileSidebarOpen(false)
                  }}
                  className="min-w-0 flex-1 truncate text-left"
                >
                  {s.title}
                </button>
                <button
                  type="button"
                  aria-label="Chuyển vào thùng rác"
                  onClick={() => void confirmTrashSession(s)}
                  className={cn(
                    'rounded p-1 opacity-0 transition group-hover:opacity-70 focus:opacity-100 hover:!opacity-100',
                    isActive ? 'text-accent-text/80 hover:text-status-err' : 'text-ink-muted hover:text-status-err',
                    'max-md:opacity-70',
                  )}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )
          })
        )}
      </div>

      <div className="border-t border-line p-2.5 text-[11px] text-ink-muted">
        {retention && (
          <div className="mb-1.5 flex items-center justify-between">
            <span>Tự dọn chat:</span>
            <span className="font-medium text-ink">
              {retention.autoDeleteHours > 0 ? `${retention.autoDeleteHours}h` : 'Tắt'} · Giữ rác{' '}
              {retention.trashRetentionDays}d
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setTab('trash')
            setMobileSidebarOpen(false)
          }}
          className={cn(
            'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 transition',
            tab === 'trash'
              ? 'bg-status-err/15 text-status-err font-semibold'
              : 'hover:bg-panel',
          )}
        >
          <span className="flex items-center gap-1.5">
            <Trash2 size={13} /> Thùng rác AI (Text)
          </span>
          <span className="rounded-full bg-ground px-1.5 py-0.5 text-[10px]">
            {trashedSessions.length}
          </span>
        </button>
      </div>
    </>
  )
}
