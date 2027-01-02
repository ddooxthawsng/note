import {
  Check,
  FlaskConical, Loader2, Plus
} from 'lucide-react'
import {
  type AiModelInfo,
  type AiProvider, type TestAiModelResult
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'


const MODALITY_LABELS: Record<string, string> = {
  chat: 'Chat',
  image: 'Ảnh',
  video: 'Video',
  audio: 'Audio',
}

interface Props {
  filteredLoadedModels: AiModelInfo[]
  modelCompositeKey: (provider: AiProvider, modelId: string) => string
  modelTestResults: Record<string, TestAiModelResult>
  testingModelKey: string | null
  isModelEnabled: (provider: AiProvider, modelId: string) => boolean
  aiModel: string
  setAiModel: React.Dispatch<React.SetStateAction<string>>
  isAdmin: boolean
  handleTestSingleModel: (provider: AiProvider, modelId: string) => Promise<void>
  toggleEnabledModel: (item: AiModelInfo) => void
}

export function LoadedModelList({
  filteredLoadedModels,
  modelCompositeKey,
  modelTestResults,
  testingModelKey,
  isModelEnabled,
  aiModel,
  setAiModel,
  isAdmin,
  handleTestSingleModel,
  toggleEnabledModel,
}: Props) {
  return (
    <div className="grid max-h-80 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
      {filteredLoadedModels.map((m) => {
        const key = modelCompositeKey(m.provider, m.id)
        const testRes = modelTestResults[key]
        const isTesting = testingModelKey === key
        const inChat = isModelEnabled(m.provider, m.id)
        return (
          <div
            key={m.id}
            role="group"
            className={cn(
              'flex flex-col justify-between rounded-xl border p-2.5 text-left transition',
              aiModel === m.id
                ? 'border-accent bg-accent/15 shadow-xs'
                : 'border-line bg-ground hover:border-accent/40',
            )}
          >
            <button
              type="button"
              onClick={() => setAiModel(m.id)}
              className="w-full text-left"
            >
              <div className="flex items-start justify-between gap-1.5">
                <span className="break-all font-mono text-[11px] font-semibold text-ink">
                  {m.id}
                </span>
                {m.free && (
                  <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-500">
                    FREE
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {m.modalities.map((mod) => (
                  <span
                    key={mod}
                    className="rounded bg-rail px-1.5 py-0.5 text-[10px] font-medium text-ink-muted"
                  >
                    {MODALITY_LABELS[mod] ?? mod}
                  </span>
                ))}
              </div>
            </button>

            {isAdmin && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-line pt-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleTestSingleModel(m.provider, m.id)}
                    disabled={isTesting}
                    className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[10px] font-medium text-ink-body hover:border-accent hover:text-accent-text disabled:opacity-50"
                    title="Kiểm tra nhanh kết nối model trước khi thêm"
                  >
                    {isTesting ? <Loader2 size={10} className="animate-spin" /> : <FlaskConical size={10} />}
                    <span>Test</span>
                  </button>
                  {testRes && (
                    <span
                      title={testRes.error || testRes.reply || ''}
                      className={cn(
                        'max-w-[110px] truncate rounded px-1.5 py-0.5 text-[10px] font-semibold',
                        testRes.ok
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-status-err/15 text-status-err',
                      )}
                    >
                      {testRes.ok ? `✓ ${testRes.latencyMs}ms` : `✕ ${testRes.error || 'Lỗi'}`}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => toggleEnabledModel(m)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition',
                    inChat
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400'
                      : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-accent-text',
                  )}
                >
                  {inChat ? <Check size={10} /> : <Plus size={10} />}
                  <span>{inChat ? 'Trong Chat' : 'Thêm Chat'}</span>
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
