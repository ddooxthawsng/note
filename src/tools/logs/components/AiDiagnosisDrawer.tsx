import { useState } from 'react'
import {
  CheckCircle2,
  ClipboardCopy,
  Eye,
  History,
  Loader2,
  MessageSquareText,
  NotebookPen,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { AiModelInfo, AiProvider } from '@/shared/utils/ai'
import type { ChatRoom } from '@/tools/chat/types'
import type { FollowUpMessage } from '../logAiService'
import type { AiLogDiagnosis, RedactionResult } from '../types'

interface AiDiagnosisDrawerProps {
  hasAiPerm: boolean
  modelOptions: AiModelInfo[]
  selectedModelKey: string
  onSelectModelKey: (key: string) => void
  redaction: RedactionResult
  previewPrompt: string
  analyzing: boolean
  focusLabel?: string | null
  onClearFocus: () => void
  userQuestion: string
  onChangeUserQuestion: (v: string) => void
  onRunAnalysis: () => void
  diagnosis: AiLogDiagnosis | null
  followUpHistory: FollowUpMessage[]
  askingFollowUp: boolean
  onAskFollowUp: (q: string) => void
  recentAnalyses: AiLogDiagnosis[]
  onSelectRecent: (d: AiLogDiagnosis) => void
  onSaveToNote: () => void
  savingNote: boolean
  chatRooms: ChatRoom[]
  onLoadChatRooms: () => void
  onSendToChat: (roomId: string) => void
  sendingChat: boolean
  onCopyJiraMarkdown: () => void
  canAnalyze: boolean
  onClose?: () => void
}

const SEVERITY_STYLES: Record<AiLogDiagnosis['severity'], string> = {
  critical: 'bg-rose-600 text-white',
  high: 'bg-red-500/20 text-red-700 dark:text-red-300 border border-red-500/30',
  medium: 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30',
  low: 'bg-sky-500/20 text-sky-700 dark:text-sky-300 border border-sky-500/30',
}

export function makeModelKey(provider: AiProvider, id: string): string {
  return `${provider}::${id}`
}

export default function AiDiagnosisDrawer({
  hasAiPerm,
  modelOptions,
  selectedModelKey,
  onSelectModelKey,
  redaction,
  previewPrompt,
  analyzing,
  focusLabel,
  onClearFocus,
  userQuestion,
  onChangeUserQuestion,
  onRunAnalysis,
  diagnosis,
  followUpHistory,
  askingFollowUp,
  onAskFollowUp,
  recentAnalyses,
  onSelectRecent,
  onSaveToNote,
  savingNote,
  chatRooms,
  onLoadChatRooms,
  onSendToChat,
  sendingChat,
  onCopyJiraMarkdown,
  canAnalyze,
  onClose,
}: AiDiagnosisDrawerProps) {
  const [showPreview, setShowPreview] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [showChatPicker, setShowChatPicker] = useState(false)
  const [followUpInput, setFollowUpInput] = useState('')

  function handleFollowUpSubmit(e: React.FormEvent) {
    e.preventDefault()
    const q = followUpInput.trim()
    if (!q || askingFollowUp) return
    setFollowUpInput('')
    onAskFollowUp(q)
  }

  function handleCopyCmd(cmd: string) {
    void navigator.clipboard.writeText(cmd).then(
      () => toast.success('Đã copy lệnh'),
      () => toast.error('Không thể copy'),
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles size={15} className="text-primary" />
          <h2 className="text-sm font-semibold text-ink dark:text-gray-100">Chẩn đoán AI</h2>
        </div>
        <div className="flex items-center gap-1">
          <Popover open={historyOpen} onOpenChange={setHistoryOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:text-ink dark:border-gray-700 dark:bg-dark"
              >
                <History size={12} /> Gần đây ({recentAnalyses.length})
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="w-72 p-2 shadow-2xl">
              <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Lịch sử phân tích ({recentAnalyses.length})
              </div>
              {recentAnalyses.length === 0 ? (
                <p className="py-3 text-center text-[11px] text-ink-muted">
                  Chưa có lịch sử phân tích.
                </p>
              ) : (
                <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin]">
                  {recentAnalyses.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectRecent(item)
                        setHistoryOpen(false)
                      }}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-canvas-card dark:hover:bg-dark"
                    >
                      <span className="truncate font-medium text-ink dark:text-gray-200">
                        {item.title}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 rounded px-1 py-0.5 text-[9px] font-bold uppercase',
                          SEVERITY_STYLES[item.severity],
                        )}
                      >
                        {item.severity}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng bảng AI"
              title="Đóng bảng AI"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:text-ink dark:border-gray-700 dark:bg-dark"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Compact Privacy & Redaction Caption */}
      <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] text-ink-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ShieldCheck size={13} className="shrink-0 text-emerald-500" />
          <span className="truncate">
            Đã ẩn {redaction.redactedCount} secret trước khi gửi AI
          </span>
        </span>
        <button
          type="button"
          onClick={() => setShowPreview((p) => !p)}
          className="inline-flex shrink-0 items-center gap-1 font-medium text-ink-muted transition hover:text-ink"
        >
          <Eye size={12} /> {showPreview ? 'Ẩn payload' : 'Xem payload'}
        </button>
      </div>

      {showPreview && (
        <pre className="max-h-48 overflow-auto rounded-lg border border-hairline bg-gray-950 p-2 font-mono text-[10.5px] text-gray-200 dark:border-gray-700">
          {previewPrompt || '(Trống)'}
        </pre>
      )}

      {/* Model & Question */}
      {!hasAiPerm ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          Bạn chưa được Admin cấp quyền <strong>Trợ lý AI</strong>. Các tính năng lọc log &amp; gom cụm lỗi cục bộ vẫn dùng bình thường.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <CustomSelect
            value={selectedModelKey}
            onChange={onSelectModelKey}
            options={modelOptions.map((m) => ({
              label: `${m.label} (${m.provider})`,
              value: makeModelKey(m.provider, m.id),
            }))}
          />

          {focusLabel && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] text-primary">
              <span className="truncate font-medium">Đang chọn: {focusLabel}</span>
              <button type="button" onClick={onClearFocus} className="shrink-0 hover:opacity-70">
                <X size={13} />
              </button>
            </div>
          )}

          <textarea
            value={userQuestion}
            onChange={(e) => onChangeUserQuestion(e.target.value)}
            rows={2}
            placeholder="Câu hỏi trọng tâm (tuỳ chọn): vd 'Tại sao ORA-00060 xảy ra lúc 10:12?'"
            className="w-full resize-none rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />

          <button
            type="button"
            onClick={onRunAnalysis}
            disabled={analyzing || !canAnalyze}
            className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:opacity-50"
          >
            {analyzing ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {analyzing ? 'Đang phân tích log...' : 'Phân tích nguyên nhân bằng AI'}
          </button>
        </div>
      )}

      {/* Diagnosis Output */}
      {diagnosis && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-hairline bg-canvas/80 p-3 text-xs dark:border-gray-700 dark:bg-dark/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', SEVERITY_STYLES[diagnosis.severity])}>
              {diagnosis.severity}
            </span>
            <span className="rounded bg-canvas-soft px-1.5 py-0.5 text-[10px] font-medium text-ink-muted dark:bg-dark-elevated">
              {diagnosis.category}
            </span>
            <span className="ml-auto text-[10px] text-ink-muted">
              {diagnosis.provider} / {diagnosis.model.split('/').pop()}
            </span>
          </div>

          <h3 className="text-sm font-semibold text-ink dark:text-gray-100">{diagnosis.title}</h3>

          {diagnosis.rawMarkdown ? (
            <pre className="whitespace-pre-wrap rounded-lg bg-canvas-card p-2.5 font-sans text-xs text-ink-body dark:bg-dark-elevated dark:text-gray-200">
              {diagnosis.rawMarkdown}
            </pre>
          ) : (
            <>
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                  Nguyên nhân gốc (Root Cause)
                </div>
                <p className="leading-relaxed text-ink-body dark:text-gray-200">{diagnosis.rootCause}</p>
              </div>

              {diagnosis.evidence.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Bằng chứng
                  </div>
                  <ul className="list-disc space-y-1 pl-4 text-ink-body dark:text-gray-200">
                    {diagnosis.evidence.map((ev, i) => (
                      <li key={i}>{ev}</li>
                    ))}
                  </ul>
                </div>
              )}

              {diagnosis.fixSteps.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Các bước khắc phục
                  </div>
                  <ol className="space-y-1 text-ink-body dark:text-gray-200">
                    {diagnosis.fixSteps.map((step, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-500" />
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {diagnosis.verifyCommands.length > 0 && (
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Lệnh kiểm chứng
                  </div>
                  <div className="flex flex-col gap-1">
                    {diagnosis.verifyCommands.map((cmd, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between gap-2 rounded-lg bg-gray-950 px-2.5 py-1.5 font-mono text-[11px] text-emerald-300"
                      >
                        <code className="min-w-0 flex-1 overflow-x-auto">{cmd}</code>
                        <button
                          type="button"
                          onClick={() => handleCopyCmd(cmd)}
                          className="shrink-0 text-gray-400 hover:text-white"
                          title="Copy lệnh"
                        >
                          <ClipboardCopy size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {diagnosis.codePatch && (
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Gợi ý patch / config
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-gray-950 p-2.5 font-mono text-[11px] text-gray-100">
                    {diagnosis.codePatch}
                  </pre>
                </div>
              )}
            </>
          )}

          {/* 3 One-Click Action Buttons */}
          <div className="flex flex-wrap items-center gap-1.5 border-t border-hairline pt-2.5 dark:border-gray-700">
            <button
              type="button"
              onClick={onSaveToNote}
              disabled={savingNote}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-primary/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            >
              {savingNote ? <Loader2 size={12} className="animate-spin" /> : <NotebookPen size={12} />}
              Lưu vào Notes
            </button>

            <button
              type="button"
              onClick={() => {
                if (!showChatPicker && chatRooms.length === 0) onLoadChatRooms()
                setShowChatPicker((p) => !p)
              }}
              disabled={sendingChat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-primary/50 disabled:opacity-50 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            >
              {sendingChat ? <Loader2 size={12} className="animate-spin" /> : <MessageSquareText size={12} />}
              Gửi vào Chat
            </button>

            <button
              type="button"
              onClick={onCopyJiraMarkdown}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-primary/50 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            >
              <ClipboardCopy size={12} /> Copy Jira MD
            </button>
          </div>

          {showChatPicker && (
            <div className="flex flex-col gap-1 rounded-lg border border-hairline bg-canvas-card p-2 dark:border-gray-700 dark:bg-dark-elevated">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Chọn phòng Chat để gửi cảnh báo:
              </div>
              {chatRooms.length === 0 ? (
                <p className="text-[11px] text-ink-muted">Đang tải danh sách phòng...</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {chatRooms.map((room) => (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => {
                        setShowChatPicker(false)
                        onSendToChat(room.id)
                      }}
                      className="rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink hover:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                    >
                      {room.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Follow-up Q&A */}
          {hasAiPerm && (
            <div className="border-t border-hairline pt-2.5 dark:border-gray-700">
              {followUpHistory.length > 0 && (
                <div className="mb-2 flex flex-col gap-1.5">
                  {followUpHistory.map((m, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        'rounded-lg px-2.5 py-1.5 text-[11.5px] whitespace-pre-wrap',
                        m.role === 'user'
                          ? 'ml-6 bg-primary/15 text-ink dark:text-gray-100'
                          : 'mr-4 bg-canvas-card text-ink-body dark:bg-dark-elevated dark:text-gray-200',
                      )}
                    >
                      {m.content}
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleFollowUpSubmit} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={followUpInput}
                  onChange={(e) => setFollowUpInput(e.target.value)}
                  placeholder="Hỏi tiếp về lỗi này..."
                  className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                />
                <button
                  type="submit"
                  disabled={askingFollowUp || !followUpInput.trim()}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-white transition hover:bg-primary-hover disabled:opacity-40"
                >
                  {askingFollowUp ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                </button>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
