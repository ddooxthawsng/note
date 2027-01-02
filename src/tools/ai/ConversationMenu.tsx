import toast from 'react-hot-toast'
import {
  Bot, Copy,
  Download, Trash2
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import type { WorkspaceTab, AiConversation } from './aiConversation'


interface Props {
  sessionCtxMenu: { session: AiConversation; x: number; y: number; } | null
  setSessionCtxMenu: React.Dispatch<React.SetStateAction<{ session: AiConversation; x: number; y: number; } | null>>
  setActiveId: React.Dispatch<React.SetStateAction<string>>
  setTab: React.Dispatch<React.SetStateAction<WorkspaceTab>>
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>
  handleCopyConversationMarkdown: (session: AiConversation) => Promise<void>
  confirmTrashSession: (session: AiConversation) => Promise<void>
}

export function ConversationMenu({
  sessionCtxMenu,
  setSessionCtxMenu,
  setActiveId,
  setTab,
  setMobileSidebarOpen,
  handleCopyConversationMarkdown,
  confirmTrashSession,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(sessionCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setSessionCtxMenu(null)
      }}
      point={sessionCtxMenu ? { x: sessionCtxMenu.x, y: sessionCtxMenu.y } : null}
      modal={false}
      className="min-w-[196px] p-1"
    >
      {sessionCtxMenu && (
        <div className="flex flex-col text-xs">
          <button
            type="button"
            onClick={() => {
              const target = sessionCtxMenu.session
              setSessionCtxMenu(null)
              setActiveId(target.id)
              setTab('chat')
              setMobileSidebarOpen(false)
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Bot size={13} className="text-ink-muted" />
            <span>Mở cuộc trò chuyện</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const title = sessionCtxMenu.session.title
              setSessionCtxMenu(null)
              void navigator.clipboard
                .writeText(title)
                .then(() => toast.success('Đã copy tiêu đề'))
                .catch(() => toast.error('Không thể copy'))
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>Copy tiêu đề</span>
          </button>
          {sessionCtxMenu.session.messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const target = sessionCtxMenu.session
                setSessionCtxMenu(null)
                void handleCopyConversationMarkdown(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Download size={13} className="text-ink-muted" />
              <span>Copy Markdown</span>
            </button>
          )}
          <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
          <button
            type="button"
            onClick={() => {
              const target = sessionCtxMenu.session
              setSessionCtxMenu(null)
              void confirmTrashSession(target)
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-status-err transition hover:bg-status-err/10"
          >
            <Trash2 size={13} />
            <span>Xóa cuộc trò chuyện...</span>
          </button>
        </div>
      )}
    </FloatingPopover>
  )
}
