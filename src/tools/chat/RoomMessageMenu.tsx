import {
  Copy, Edit3, Reply, Trash2
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import {
  canEditOrDeleteChatMessage
} from './chatHelpers'
import type {
  ChatMessage,
  ChatRoom
} from './types'


interface Props {
  msgCtxMenu: { msg: ChatMessage; x: number; y: number; } | null
  setMsgCtxMenu: React.Dispatch<React.SetStateAction<{ msg: ChatMessage; x: number; y: number; } | null>>
  setReplyTo: React.Dispatch<React.SetStateAction<ChatMessage | null>>
  handleCopyMessage: (msg: ChatMessage) => Promise<void>
  activeRoom: ChatRoom | null
  user: import("src/shared/types/user").AppUser | null
  setEditingMsgId: React.Dispatch<React.SetStateAction<string | null>>
  setEditingMsgText: React.Dispatch<React.SetStateAction<string>>
  handleDeleteMessage: (msg: ChatMessage) => Promise<void>
}

export function RoomMessageMenu({
  msgCtxMenu,
  setMsgCtxMenu,
  setReplyTo,
  handleCopyMessage,
  activeRoom,
  user,
  setEditingMsgId,
  setEditingMsgText,
  handleDeleteMessage,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(msgCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setMsgCtxMenu(null)
      }}
      point={msgCtxMenu ? { x: msgCtxMenu.x, y: msgCtxMenu.y } : null}
      modal={false}
      className="min-w-[184px] p-1"
    >
      {msgCtxMenu && (
        <div className="flex flex-col text-xs">
          <button
            type="button"
            onClick={() => {
              const target = msgCtxMenu.msg
              setMsgCtxMenu(null)
              setReplyTo(target)
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Reply size={13} className="text-ink-muted" />
            <span>Trả lời / Quote</span>
          </button>
          {msgCtxMenu.msg.text && (
            <button
              type="button"
              onClick={() => {
                const target = msgCtxMenu.msg
                setMsgCtxMenu(null)
                void handleCopyMessage(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy tin nhắn</span>
            </button>
          )}
          {canEditOrDeleteChatMessage(msgCtxMenu.msg, activeRoom?.type, user) && (
            <>
              <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
              <button
                type="button"
                onClick={() => {
                  const target = msgCtxMenu.msg
                  setMsgCtxMenu(null)
                  setEditingMsgId(target.id)
                  setEditingMsgText(target.text)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Edit3 size={13} className="text-ink-muted" />
                <span>Sửa tin nhắn</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = msgCtxMenu.msg
                  setMsgCtxMenu(null)
                  void handleDeleteMessage(target)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-status-err transition hover:bg-status-err/10"
              >
                <Trash2 size={13} />
                <span>Xóa tin nhắn...</span>
              </button>
            </>
          )}
        </div>
      )}
    </FloatingPopover>
  )
}
