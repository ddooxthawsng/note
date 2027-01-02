import {
  Loader2, Paperclip, Send, X
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  formatChatBytes
} from './fileTransferService'
import type {
  ChatMessage,
  ChatRoom, UploadProgressItem
} from './types'


interface Props {
  typingUser: string | null
  replyTo: ChatMessage | null
  setReplyTo: React.Dispatch<React.SetStateAction<ChatMessage | null>>
  uploadQueue: UploadProgressItem[]
  setUploadQueue: React.Dispatch<React.SetStateAction<UploadProgressItem[]>>
  activeRoom: ChatRoom | null
  sending: boolean
  canUploadFiles: boolean
  fileInputRef: React.RefObject<HTMLInputElement>
  draftText: string
  setDraftText: React.Dispatch<React.SetStateAction<string>>
  lastTypingSentRef: React.MutableRefObject<number>
  socketRef: React.MutableRefObject<{ close: () => void; sendTyping: () => void; } | null>
  handleSend: () => Promise<void>
}

export function RoomComposer({
  typingUser,
  replyTo,
  setReplyTo,
  uploadQueue,
  setUploadQueue,
  activeRoom,
  sending,
  canUploadFiles,
  fileInputRef,
  draftText,
  setDraftText,
  lastTypingSentRef,
  socketRef,
  handleSend,
}: Props) {
  return (
    <div className="shrink-0 border-t border-line bg-ground p-3 sm:px-5">
      {typingUser && (
        <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] italic text-ink-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
          <span>{typingUser} đang nhập...</span>
        </div>
      )}
      {replyTo && (
        <div className="mb-2 flex items-center justify-between rounded-xl border border-accent/30 bg-accent/5 px-3 py-1.5 text-xs">
          <div className="min-w-0 truncate text-ink-body">
            Replying to <span className="font-semibold">{replyTo.senderName}</span>:{' '}
            {replyTo.text || replyTo.attachments[0]?.fileName || 'Attachment'}
          </div>
          <button
            type="button"
            onClick={() => setReplyTo(null)}
            className="ml-2 rounded p-0.5 text-ink-muted hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {uploadQueue.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-2">
          {uploadQueue.map((item) => (
            <div
              key={item.id}
              className="flex min-w-[210px] max-w-xs flex-1 flex-col gap-1 rounded-xl border border-line bg-ground p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-ink">
                  {item.file.name}
                </span>
                <button
                  type="button"
                  disabled={item.status === 'uploading'}
                  onClick={() =>
                    setUploadQueue((prev) => prev.filter((q) => q.id !== item.id))
                  }
                  className="rounded p-0.5 text-ink-muted hover:text-status-err disabled:opacity-40"
                >
                  <X size={13} />
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-ink-muted">
                <span>{formatChatBytes(item.file.size)}</span>
                <span className="font-medium text-accent-text">
                  {item.target === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'} ·{' '}
                  {item.status === 'uploading'
                    ? `${item.progress}%`
                    : item.status === 'done'
                      ? 'Ready'
                      : item.status === 'error'
                        ? 'Failed'
                        : 'Queued'}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-active">
                <div
                  className={cn(
                    'h-full transition-all duration-200',
                    item.status === 'error' ? 'bg-status-err' : 'bg-accent',
                  )}
                  style={{
                    width: `${item.status === 'staged' ? 0 : item.progress}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2">
        <button
          type="button"
          disabled={!activeRoom || sending || !canUploadFiles}
          onClick={() => fileInputRef.current?.click()}
          title={
            canUploadFiles
              ? 'Attach files'
              : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
          }
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-ground text-ink-body transition hover:border-accent/50 hover:text-accent-text disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Paperclip size={17} />
        </button>

        <textarea
          rows={1}
          value={draftText}
          disabled={!activeRoom}
          onChange={(e) => {
            const val = e.target.value
            setDraftText(val)
            if (val.trim().length > 0 && Date.now() - lastTypingSentRef.current > 2000) {
              lastTypingSentRef.current = Date.now()
              socketRef.current?.sendTyping()
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSend()
            }
          }}
          placeholder={
            activeRoom
              ? 'Nhập tin nhắn, kéo thả file hoặc Ctrl+V để dán ảnh...'
              : 'Chọn phòng chat để bắt đầu...'
          }
          className="max-h-32 min-h-[40px] flex-1 resize-none rounded-xl border border-line bg-ground px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-accent"
        />

        <button
          type="button"
          disabled={
            !activeRoom ||
            sending ||
            (!draftText.trim() && uploadQueue.length === 0)
          }
          onClick={() => void handleSend()}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-medium text-white shadow-sm transition hover:bg-accent-hover active:scale-95 disabled:opacity-50"
        >
          {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          <span className="hidden sm:inline">Send</span>
        </button>
      </div>
    </div>
  )
}
