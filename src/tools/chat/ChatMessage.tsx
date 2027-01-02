import {
  Check, Cloud,
  Copy,
  Download,
  Edit3,
  Eye,
  File as FileIcon,
  Loader2, Reply,
  Save, Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  canEditOrDeleteChatMessage,
  formatRetentionRemaining
} from './chatHelpers'
import {
  formatChatBytes, isPreviewableAttachment
} from './fileTransferService'
import type {
  ChatAttachment,
  ChatMessage,
  ChatRoom
} from './types'

function formatTime(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

interface Props {
  msg: ChatMessage
  isMine: boolean
  activeRoom: ChatRoom | null
  setMsgCtxMenu: React.Dispatch<React.SetStateAction<{ msg: ChatMessage; x: number; y: number; } | null>>
  setReplyTo: React.Dispatch<React.SetStateAction<ChatMessage | null>>
  handleCopyMessage: (msg: ChatMessage) => Promise<void>
  copiedMsgId: string | null
  user: import("src/shared/types/user").AppUser | null
  setEditingMsgId: React.Dispatch<React.SetStateAction<string | null>>
  setEditingMsgText: React.Dispatch<React.SetStateAction<string>>
  handleDeleteMessage: (msg: ChatMessage) => Promise<void>
  repliedMsg: ChatMessage | null
  editingMsgId: string | null
  editingMsgText: string
  savingMsgEdit: boolean
  handleSaveMessageEdit: (msg: ChatMessage) => Promise<void>
  downloadingIds: Record<string, number>
  handlePreview: (attachment: ChatAttachment) => Promise<void>
  handleDownload: (attachment: ChatAttachment) => Promise<void>
}

export function ChatMessage({
  msg, isMine, activeRoom, setMsgCtxMenu, setReplyTo, handleCopyMessage, copiedMsgId, user,
  setEditingMsgId, setEditingMsgText, handleDeleteMessage, repliedMsg, editingMsgId,
  editingMsgText, savingMsgEdit, handleSaveMessageEdit, downloadingIds, handlePreview,
  handleDownload,
}: Props) {
  return (
    <div
      key={msg.id}
      className={cn('group flex flex-col', isMine ? 'items-end' : 'items-start')}
    >
      <div className="mb-1 flex items-center gap-2 px-1 text-[11px] text-ink-muted">
        <span className="font-medium text-ink-body">
          {isMine ? 'You' : msg.senderName}
        </span>
        <span
          title={
            activeRoom?.type === 'dm'
              ? formatRetentionRemaining(
                  msg.createdAt,
                  Date.now(),
                  activeRoom.retentionDays ?? 7,
                )
              : undefined
          }
        >
          {formatTime(msg.createdAt)}
        </span>
      </div>

      <div
        onContextMenu={(e) => {
          e.preventDefault()
          setMsgCtxMenu({ msg, x: e.clientX, y: e.clientY })
        }}
        className={cn(
          'relative max-w-[88%] sm:max-w-[75%] rounded-2xl border px-3.5 py-2.5 shadow-sm',
          isMine
            ? 'border-accent/30 bg-accent/10 text-ink'
            : 'border-line bg-ground text-ink',
        )}
      >
        {/* Hover Actions */}
        <div
          className={cn(
            'absolute -top-3 z-10 flex items-center gap-1 rounded-lg border border-line bg-ground px-1 py-0.5 opacity-100 shadow-sm transition md:opacity-0 md:group-hover:opacity-100',
            isMine ? 'right-1' : 'left-1',
          )}
        >
          <button
            type="button"
            title="Reply"
            onClick={() => setReplyTo(msg)}
            className="rounded p-1 text-ink-muted hover:text-accent-text"
          >
            <Reply size={13} />
          </button>
          {msg.text && (
            <button
              type="button"
              title="Copy text"
              onClick={() => void handleCopyMessage(msg)}
              className="rounded p-1 text-ink-muted hover:text-accent-text"
            >
              {copiedMsgId === msg.id ? <Check size={13} /> : <Copy size={13} />}
            </button>
          )}
          {canEditOrDeleteChatMessage(msg, activeRoom?.type, user) && (
            <>
              <button
                type="button"
                title="Sửa tin nhắn"
                onClick={() => {
                  setEditingMsgId(msg.id)
                  setEditingMsgText(msg.text)
                }}
                className="rounded p-1 text-ink-muted hover:text-accent-text"
              >
                <Edit3 size={13} />
              </button>
              <button
                type="button"
                title="Xóa tin nhắn"
                onClick={() => void handleDeleteMessage(msg)}
                className="rounded p-1 text-ink-muted hover:text-status-err"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
        </div>

        {repliedMsg && (
          <div className="mb-2 rounded-lg border-l-2 border-accent bg-panel px-2.5 py-1 text-xs text-ink-muted">
            <span className="font-semibold">{repliedMsg.senderName}: </span>
            <span className="line-clamp-1">
              {repliedMsg.text || repliedMsg.attachments[0]?.fileName || 'Attachment'}
            </span>
          </div>
        )}

        {editingMsgId === msg.id ? (
          <div className="space-y-2 min-w-[220px]">
            <textarea
              rows={2}
              value={editingMsgText}
              onChange={(e) => setEditingMsgText(e.target.value)}
              className="w-full rounded-lg border border-accent/50 bg-ground px-2.5 py-1.5 text-sm text-ink outline-none"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                disabled={savingMsgEdit}
                onClick={() => {
                  setEditingMsgId(null)
                  setEditingMsgText('')
                }}
                className="rounded-lg border border-line px-2 py-1 text-xs text-ink-muted hover:bg-panel"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingMsgEdit || !editingMsgText.trim()}
                onClick={() => void handleSaveMessageEdit(msg)}
                className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                {savingMsgEdit ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                <span>Lưu</span>
              </button>
            </div>
          </div>
        ) : (
          msg.text && (
            <p className="select-text whitespace-pre-wrap break-words text-sm leading-relaxed">
              {msg.text}
            </p>
          )
        )}

        {msg.attachments.length > 0 && (
          <div className={cn('space-y-2', msg.text && 'mt-2.5')}>
            {msg.attachments.map((att) => {
              const previewKind = isPreviewableAttachment(att)
              const dlProgress = downloadingIds[att.id]
              return (
                <div
                  key={att.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line bg-ground p-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
                      <FileIcon size={17} />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-ink">
                        {att.fileName}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
                        <span>{formatChatBytes(att.sizeBytes)}</span>
                        <span>·</span>
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-1.5 py-0.2 font-medium',
                            att.storageType === 'r2'
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                              : 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
                          )}
                        >
                          <Cloud size={10} />
                          <span>
                            {att.storageType === 'r2'
                              ? 'Cloudflare R2'
                              : att.storageType === 'd1'
                                ? 'Cloudflare D1'
                                : 'Cloudflare'}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {previewKind && (
                      <button
                        type="button"
                        disabled={dlProgress !== undefined}
                        onClick={() => void handlePreview(att)}
                        title="Preview"
                        className="rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
                      >
                        <Eye size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={dlProgress !== undefined}
                      onClick={() => void handleDownload(att)}
                      title="Download"
                      className="inline-flex items-center gap-1 rounded-lg bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/25 disabled:opacity-60"
                    >
                      {dlProgress !== undefined ? (
                        <>
                          <Loader2 size={12} className="animate-spin" />
                          <span>{dlProgress}%</span>
                        </>
                      ) : (
                        <>
                          <Download size={13} />
                          <span className="hidden sm:inline">Tải</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
