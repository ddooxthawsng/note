import { PROVIDER_DEFAULT_MODELS } from './providerModels'
import {
  Check,
  FlaskConical, Loader2, Plus
} from 'lucide-react'
import {
  type AiModelInfo,
  type AiProvider, type TestAiModelResult
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'


interface Props {
  aiProvider: AiProvider
  setAiModel: React.Dispatch<React.SetStateAction<string>>
  aiModel: string
  isAdmin: boolean
  handleTestSingleModel: (provider: AiProvider, modelId: string) => Promise<void>
  testingModelKey: string | null
  modelCompositeKey: (provider: AiProvider, modelId: string) => string
  toggleEnabledModel: (item: AiModelInfo) => void
  buildQuickModelInfo: (provider: AiProvider, modelId: string) => AiModelInfo
  isModelEnabled: (provider: AiProvider, modelId: string) => boolean
  modelTestResults: Record<string, TestAiModelResult>
}

export function ProviderModelPicker({
  aiProvider,
  setAiModel,
  aiModel,
  isAdmin,
  handleTestSingleModel,
  testingModelKey,
  modelCompositeKey,
  toggleEnabledModel,
  buildQuickModelInfo,
  isModelEnabled,
  modelTestResults,
}: Props) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
        Model mặc định đang chọn
      </label>
      <div className="mb-2 flex flex-wrap gap-1.5">
        {PROVIDER_DEFAULT_MODELS[aiProvider].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setAiModel(m)}
            className={cn(
              'rounded-lg border px-2.5 py-1 text-xs font-mono transition',
              aiModel === m
                ? 'border-accent/60 bg-accent/10 font-semibold text-accent-text'
                : 'border-line bg-ground text-ink-body hover:border-accent/40',
            )}
          >
            {m}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          value={aiModel}
          onChange={(e) => setAiModel(e.target.value)}
          disabled={!isAdmin}
          placeholder="Nhập model ID (VD: gemini-2.5-flash hoặc @cf/meta/llama-3.1-8b-instruct-fast)"
          className="min-w-0 flex-1 rounded-md border border-line bg-ground px-3 py-2 font-mono text-xs outline-none focus:border-accent disabled:opacity-60 text-ink"
        />
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestSingleModel(aiProvider, aiModel)}
              disabled={!aiModel.trim() || testingModelKey === modelCompositeKey(aiProvider, aiModel)}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-ground px-3 py-2 text-xs font-medium text-ink-body transition hover:border-accent hover:text-accent-text disabled:opacity-50"
            >
              {testingModelKey === modelCompositeKey(aiProvider, aiModel) ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <FlaskConical size={13} />
              )}
              <span>Test model này</span>
            </button>
            <button
              type="button"
              disabled={!aiModel.trim()}
              onClick={() => toggleEnabledModel(buildQuickModelInfo(aiProvider, aiModel))}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium transition disabled:opacity-50',
                isModelEnabled(aiProvider, aiModel)
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400'
                  : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-accent-text',
              )}
            >
              {isModelEnabled(aiProvider, aiModel) ? <Check size={13} /> : <Plus size={13} />}
              <span>{isModelEnabled(aiProvider, aiModel) ? 'Đang hiện trong Chat' : 'Hiện trong Chat'}</span>
            </button>
          </div>
        )}
      </div>
      {(() => {
        const activeResult = modelTestResults[modelCompositeKey(aiProvider, aiModel)]
        if (!activeResult) return null
        return (
          <div
            className={cn(
              'mt-2 rounded-lg border px-3 py-2 text-xs',
              activeResult.ok
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-status-err/40 bg-status-err/10 text-status-err',
            )}
          >
            {activeResult.ok ? (
              <span>
                <strong>✓ Test thành công ({activeResult.latencyMs}ms):</strong>{' '}
                {activeResult.reply || 'OK'}
              </span>
            ) : (
              <span>
                <strong>✕ Test thất bại:</strong> {activeResult.error}
              </span>
            )}
          </div>
        )
      })()}
    </div>
  )
}
