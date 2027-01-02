import {
  Blocks, Check, Copy, FilePlus2,
  HardDrive, Loader2, NotebookPen, Sparkles
} from 'lucide-react'
import {
  type AiSearchSource
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { STARTER_PROMPTS, formatKb } from './aiConversation'
import type { StoredMessage, AiConversation } from './aiConversation'


interface Props {
  activeSession: AiConversation | null
  handleSend: (overrideText?: string) => Promise<void>
  setMsgCtxMenu: React.Dispatch<React.SetStateAction<{ msg: StoredMessage; x: number; y: number; } | null>>
  handleOpenSource: (src: AiSearchSource) => void
  handleCopy: (msg: StoredMessage) => Promise<void>
  copiedId: string | null
  savingNoteId: string | null
  handleSaveNote: (msg: StoredMessage) => Promise<void>
  sending: boolean
  endRef: React.RefObject<HTMLDivElement>
}

export function AiMessages({
  activeSession,
  handleSend,
  setMsgCtxMenu,
  handleOpenSource,
  handleCopy,
  copiedId,
  savingNoteId,
  handleSaveNote,
  sending,
  endRef,
}: Props) {
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-3 sm:p-5">
      {!activeSession || activeSession.messages.length === 0 ? (
        <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-accent/30 bg-accent/10 text-accent-text">
            <Sparkles size={26} />
          </div>
          <h2 className="text-2xl text-ink">
            Trợ lý AI &amp; Tìm kiếm thông minh
          </h2>
          <p className="mt-1.5 max-w-md text-xs sm:text-sm text-ink-muted">
            Hỏi đáp đa nhà cung cấp, dán ảnh trực tiếp bằng{' '}
            <kbd className="rounded border px-1">Ctrl+V</kbd> hoặc bật{' '}
            <strong>Tìm kiếm AI</strong> để tra cứu Notes, Skills và File của bạn.
          </p>

          <div className="mt-5 grid w-full gap-2 sm:grid-cols-2">
            {STARTER_PROMPTS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => void handleSend(item)}
                className="rounded-xl border border-line bg-ground px-3.5 py-2.5 text-left text-xs font-medium text-ink-body transition hover:border-accent/50 hover:text-accent-text"
              >
                {item}
              </button>
            ))}
          </div>
        </div>
      ) : (
        activeSession.messages.map((msg) => {
          const isUser = msg.role === 'user'
          return (
            <div
              key={msg.id}
              className={cn('flex flex-col', isUser ? 'items-end' : 'items-start')}
            >
              <div className="mb-1 flex items-center gap-2 px-1 text-[11px] text-ink-muted">
                <span className="font-medium text-ink-body">
                  {isUser ? 'Bạn' : 'AI'}
                </span>
                {msg.model && <span className="font-mono text-[10px]">{msg.model}</span>}
              </div>

              <div
                onContextMenu={
                  !isUser
                    ? (e) => {
                        e.preventDefault()
                        setMsgCtxMenu({ msg, x: e.clientX, y: e.clientY })
                      }
                    : undefined
                }
                className={cn(
                  'max-w-[92%] sm:max-w-[82%] rounded-2xl border px-4 py-3 shadow-sm',
                  isUser
                    ? 'border-accent/30 bg-accent/10 text-ink'
                    : 'border-line bg-ground text-ink',
                )}
              >
                {msg.images && msg.images.length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-2">
                    {msg.images.map((img, idx) =>
                      img.dataBase64 ? (
                        <img
                          key={idx}
                          src={`data:${img.mimeType};base64,${img.dataBase64}`}
                          alt={`Ảnh đính kèm ${idx + 1}`}
                          className="max-h-48 max-w-[240px] rounded-xl border border-line object-cover shadow-xs"
                        />
                      ) : (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 rounded-lg border border-line bg-rail px-2 py-1 text-[11px] text-ink-muted"
                        >
                          Ảnh đính kèm{img.compressedBytes ? ` (${formatKb(img.compressedBytes)})` : ''}
                        </span>
                      ),
                    )}
                  </div>
                ) : msg.hasImages ? (
                  <div className="mb-1.5 inline-flex items-center rounded-md bg-rail px-2 py-0.5 text-[10px] text-ink-muted">
                    [Tin nhắn có ảnh đính kèm — đã tối ưu bộ nhớ]
                  </div>
                ) : null}

                {msg.content && (
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                    {msg.content}
                  </p>
                )}

                {!isUser && msg.sources && msg.sources.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-line pt-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      Nguồn tham khảo ({msg.sources.length})
                    </p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {msg.sources.map((src) => (
                        <button
                          key={`${src.kind}-${src.id}`}
                          type="button"
                          onClick={() => handleOpenSource(src)}
                          className="flex items-start gap-2 rounded-xl border border-line bg-rail p-2 text-left transition hover:border-accent/50"
                        >
                          <span className="mt-0.5 shrink-0 text-accent-text">
                            {src.kind === 'note' ? (
                              <NotebookPen size={13} />
                            ) : src.kind === 'skill' ? (
                              <Blocks size={13} />
                            ) : (
                              <HardDrive size={13} />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-ink">
                              {src.title}
                            </div>
                            {src.snippet && (
                              <div className="line-clamp-1 text-[11px] text-ink-muted">
                                {src.snippet}
                              </div>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!isUser && (
                  <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-line pt-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopy(msg)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-panel hover:text-accent-text"
                    >
                      {copiedId === msg.id ? <Check size={12} className="text-status-ok" /> : <Copy size={12} />}
                      <span>{copiedId === msg.id ? 'Đã chép' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={savingNoteId === msg.id}
                      onClick={() => void handleSaveNote(msg)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-accent-text hover:bg-accent/10 disabled:opacity-50"
                    >
                      {savingNoteId === msg.id ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <FilePlus2 size={12} />
                      )}
                      <span>Lưu vào Note</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )
        })
      )}
      {sending && (
        <div className="flex items-center gap-2 text-xs text-ink-muted">
          <Loader2 size={14} className="animate-spin text-accent-text" />
          <span>AI đang suy nghĩ...</span>
        </div>
      )}
      <div ref={endRef} />
    </div>
  )
}
