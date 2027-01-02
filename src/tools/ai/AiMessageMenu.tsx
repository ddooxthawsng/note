import {
  Copy, FilePlus2, RotateCcw
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import type { StoredMessage } from './aiConversation'


interface Props {
  msgCtxMenu: { msg: StoredMessage; x: number; y: number; } | null
  setMsgCtxMenu: React.Dispatch<React.SetStateAction<{ msg: StoredMessage; x: number; y: number; } | null>>
  handleCopy: (msg: StoredMessage) => Promise<void>
  savingNoteId: string | null
  handleSaveNote: (msg: StoredMessage) => Promise<void>
  canRegenerateAssistantMsg: (msgId: string) => boolean
  handleRegenerate: (assistantMsgId: string) => Promise<void>
}

export function AiMessageMenu({
  msgCtxMenu,
  setMsgCtxMenu,
  handleCopy,
  savingNoteId,
  handleSaveNote,
  canRegenerateAssistantMsg,
  handleRegenerate,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(msgCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setMsgCtxMenu(null)
      }}
      point={msgCtxMenu ? { x: msgCtxMenu.x, y: msgCtxMenu.y } : null}
      modal={false}
      className="min-w-[196px] p-1"
    >
      {msgCtxMenu && (
        <div className="flex flex-col text-xs">
          <button
            type="button"
            onClick={() => {
              const target = msgCtxMenu.msg
              setMsgCtxMenu(null)
              void handleCopy(target)
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>Copy nội dung</span>
          </button>
          <button
            type="button"
            disabled={savingNoteId === msgCtxMenu.msg.id}
            onClick={() => {
              const target = msgCtxMenu.msg
              setMsgCtxMenu(null)
              void handleSaveNote(target)
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-50"
          >
            <FilePlus2 size={13} className="text-ink-muted" />
            <span>Lưu vào Note</span>
          </button>
          {canRegenerateAssistantMsg(msgCtxMenu.msg.id) && (
            <>
              <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
              <button
                type="button"
                onClick={() => {
                  const targetId = msgCtxMenu.msg.id
                  setMsgCtxMenu(null)
                  void handleRegenerate(targetId)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-accent-text"
              >
                <RotateCcw size={13} className="text-ink-muted" />
                <span>Tạo lại câu trả lời</span>
              </button>
            </>
          )}
        </div>
      )}
    </FloatingPopover>
  )
}
