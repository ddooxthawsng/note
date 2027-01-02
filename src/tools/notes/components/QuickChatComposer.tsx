import {
  Loader2, Paperclip, Send, X
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  formatChatBytes
} from '@/tools/chat/fileTransferService'
import type {
  UploadProgressItem
} from '@/tools/chat/types'


interface Props {
  uploadQueue: UploadProgressItem[]
  setUploadQueue: React.Dispatch<React.SetStateAction<UploadProgressItem[]>>
  fileInputRef: React.RefObject<HTMLInputElement>
  stageFiles: (files: FileList | File[]) => void
  activeRoomId: string
  sending: boolean
  canUploadFiles: boolean
  draftText: string
  setDraftText: React.Dispatch<React.SetStateAction<string>>
  handleSend: () => Promise<void>
}

export function QuickChatComposer({
  uploadQueue,
  setUploadQueue,
  fileInputRef,
  stageFiles,
  activeRoomId,
  sending,
  canUploadFiles,
  draftText,
  setDraftText,
  handleSend,
}: Props) {
  return (
    <div className="shrink-0 border-t border-line bg-rail p-2.5">
      {uploadQueue.length > 0 && (
        <div className="mb-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
          {uploadQueue.map((item) => (
            <div
              key={item.id}
              className="flex min-w-[165px] flex-1 flex-col gap-1 rounded-xl border border-line bg-ground p-1.5"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[11px] font-medium text-ink">
                  {item.file.name}
                </span>
                <button
                  type="button"
                  disabled={item.status === 'uploading'}
                  onClick={() =>
                    setUploadQueue((prev) => prev.filter((q) => q.id !== item.id))
                  }
                  aria-label={`Bỏ ${item.file.name}`}
                  className="rounded p-0.5 text-ink-muted hover:text-status-err disabled:opacity-40"
                >
                  <X size={12} />
                </button>
              </div>
              <div className="flex items-center justify-between text-[10px] text-ink-muted">
                <span>{formatChatBytes(item.file.size)}</span>
                <span className="font-medium text-accent-text">
                  {item.target === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'} ·{' '}
                  {item.status === 'uploading'
                    ? `${item.progress}%`
                    : item.status === 'done'
                      ? 'Sẵn sàng'
                      : item.status === 'error'
                        ? 'Lỗi'
                        : 'Chờ gửi'}
                </span>
              </div>
              <div className="h-1 w-full overflow-hidden rounded-full bg-active">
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

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) stageFiles(e.target.files)
          e.target.value = ''
        }}
      />

      <div className="flex items-end gap-1.5">
        <button
          type="button"
          disabled={!activeRoomId || sending || !canUploadFiles}
          onClick={() => fileInputRef.current?.click()}
          title={
            canUploadFiles
              ? 'Đính kèm file'
              : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
          }
          aria-label="Đính kèm file"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-ground text-ink-body transition hover:border-accent/50 hover:text-accent-text disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Paperclip size={16} />
        </button>

        <textarea
          rows={1}
          value={draftText}
          disabled={!activeRoomId}
          onChange={(e) => setDraftText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSend()
            }
          }}
          placeholder={
            activeRoomId
              ? 'Nhắn nhanh, thả file hoặc Ctrl+V...'
              : 'Chưa có phòng chat...'
          }
          className="max-h-24 min-h-[36px] flex-1 resize-none rounded-xl border border-line bg-ground px-3 py-2 text-xs sm:text-sm text-ink outline-none transition focus:border-accent"
        />

        <button
          type="button"
          disabled={
            !activeRoomId ||
            sending ||
            (!draftText.trim() && uploadQueue.length === 0)
          }
          onClick={() => void handleSend()}
          aria-label="Gửi tin nhắn"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-white shadow-sm transition hover:bg-accent-hover active:scale-95 disabled:opacity-50"
        >
          {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </div>
    </div>
  )
}
