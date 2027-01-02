import {
  Check,
  FlaskConical, Loader2,
  MoreHorizontal, Square,
  Trash2,
  Zap
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/shared/ui'
import {
  type AiModelInfo,
  type AiProvider, type TestAiModelResult
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'

interface Props {
  isAdmin: boolean
  enabledModels: AiModelInfo[]
  quickPingRunning: boolean
  quickPingTarget: "loaded" | "enabled" | null
  pingAbortRef: React.MutableRefObject<boolean>
  handleQuickPingEnabled: () => Promise<void>
  failedEnabledCount: number
  handleRemoveFailedEnabled: () => Promise<void>
  quickPingStats: { done: number; total: number; ok: number; added: number; failed: number; } | null
  modelCompositeKey: (provider: AiProvider, modelId: string) => string
  modelTestResults: Record<string, TestAiModelResult>
  testingModelKey: string | null
  aiProvider: AiProvider
  aiModel: string
  handleTestSingleModel: (provider: AiProvider, modelId: string) => Promise<void>
  setAiProvider: React.Dispatch<React.SetStateAction<AiProvider>>
  setAiModel: React.Dispatch<React.SetStateAction<string>>
  handleRemoveEnabledModelWithConfirm: (item: AiModelInfo) => Promise<void>
}

export function EnabledModels({
  isAdmin, enabledModels, quickPingRunning, quickPingTarget, pingAbortRef,
  handleQuickPingEnabled, failedEnabledCount, handleRemoveFailedEnabled, quickPingStats,
  modelCompositeKey, modelTestResults, testingModelKey, aiProvider, aiModel,
  handleTestSingleModel, setAiProvider, setAiModel, handleRemoveEnabledModelWithConfirm,
}: Props) {
  return (
    <div className="rounded-xl border border-line bg-ground p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-ink">
            Model hiển thị trong Chat AI (Đa nguồn)
          </h4>
          <p className="mt-0.5 text-[11px] text-ink-muted">
            Kết hợp đồng thời nhiều model từ Cloudflare, Gemini, OpenRouter, Groq, Cerebras, Mistral, NVIDIA NIM. Test trước khi lưu để chắc chắn không lỗi / rate-limit.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {isAdmin && enabledModels.length > 0 && (
            <>
              {quickPingRunning && quickPingTarget === 'enabled' ? (
                <button
                  type="button"
                  onClick={() => {
                    pingAbortRef.current = true
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-status-err px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  <Square size={11} />
                  <span>Dừng ping</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={quickPingRunning}
                  onClick={() => void handleQuickPingEnabled()}
                  className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white disabled:opacity-50"
                >
                  <Zap size={11} />
                  <span>Ping nhanh tất cả</span>
                </button>
              )}
              {failedEnabledCount > 0 && (
                <button
                  type="button"
                  disabled={quickPingRunning}
                  onClick={() => void handleRemoveFailedEnabled()}
                  className="inline-flex items-center gap-1 rounded-lg border border-status-err/40 bg-status-err/10 px-2.5 py-1 text-[11px] font-semibold text-status-err hover:bg-status-err/20 disabled:opacity-50"
                >
                  <Trash2 size={11} />
                  <span>Gỡ {failedEnabledCount} model lỗi</span>
                </button>
              )}
            </>
          )}
          <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-text">
            {enabledModels.length} model đã bật
          </span>
        </div>
      </div>
      {quickPingStats && quickPingTarget === 'enabled' && (
        <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs font-medium text-ink">
          {quickPingRunning && <Loader2 size={12} className="animate-spin text-accent-text" />}
          <span>
            Đang ping danh sách đã bật {quickPingStats.done}/{quickPingStats.total} · ✓ OK: {quickPingStats.ok} · ✕ Lỗi: {quickPingStats.failed}
          </span>
        </div>
      )}

      {enabledModels.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line px-3 py-3 text-xs text-ink-muted">
          Chưa chọn model riêng — Chat AI sẽ dùng danh sách Cloudflare mặc định + model mặc định đang chọn. Bấm <strong>+ Thêm Chat</strong> hoặc <strong>Hiện trong Chat</strong> ở trên để ghim model đa nguồn.
        </div>
      ) : (
        <div className="space-y-2">
          {enabledModels.map((em) => {
            const key = modelCompositeKey(em.provider, em.id)
            const res = modelTestResults[key]
            const isTesting = testingModelKey === key
            const isDefault = aiProvider === em.provider && aiModel.trim() === em.id
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        res
                          ? res.ok
                            ? 'bg-emerald-500'
                            : 'bg-status-err'
                          : isDefault
                            ? 'bg-amber-500'
                            : 'bg-gray-300 dark:bg-gray-600',
                      )}
                    />
                    <span className="rounded border border-line bg-rail px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted">
                      {em.provider}
                    </span>
                    <span className="break-all font-mono text-xs font-medium text-ink">
                      {em.id}
                    </span>
                    {em.free && (
                      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        Free
                      </span>
                    )}
                    {isDefault && (
                      <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        Mặc định
                      </span>
                    )}
                    {res && (
                      <span
                        title={res.error || res.reply || ''}
                        className={cn(
                          'max-w-[200px] truncate text-[10px] font-medium',
                          res.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-status-err',
                        )}
                      >
                        {res.ok ? `${res.latencyMs}ms` : res.error || 'Lỗi'}
                      </span>
                    )}
                  </div>
                </div>

                {isAdmin && (
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`Tùy chọn model ${em.id}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-ground text-ink-muted transition hover:border-accent/40 hover:text-ink"
                      >
                        {isTesting ? (
                          <Loader2 size={13} className="animate-spin text-accent-text" />
                        ) : (
                          <MoreHorizontal size={14} />
                        )}
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[180px]">
                      <DropdownMenuItem
                        disabled={isTesting}
                        onSelect={() => void handleTestSingleModel(em.provider, em.id)}
                      >
                        <FlaskConical size={13} className="text-ink-muted" />
                        <span>Test kết nối</span>
                      </DropdownMenuItem>
                      {!isDefault && (
                        <DropdownMenuItem
                          onSelect={() => {
                            setAiProvider(em.provider)
                            setAiModel(em.id)
                          }}
                        >
                          <Check size={13} className="text-ink-muted" />
                          <span>Đặt mặc định</span>
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-status-err data-[highlighted]:bg-status-err/10 data-[highlighted]:text-status-err"
                        onSelect={() => void handleRemoveEnabledModelWithConfirm(em)}
                      >
                        <Trash2 size={13} />
                        <span>Gỡ khỏi Chat...</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
