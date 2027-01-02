import {
  Check,
  FlaskConical,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw, Sparkles, Trash2
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/shared/ui'
import {
  AI_PROVIDER_LIST, type AiModelInfo,
  type AiProvider, type TestAiModelResult
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'

interface Props {
  aiProvider: AiProvider
  hasKeyByProvider: Partial<Record<AiProvider, boolean>>
  aiProviderKeys: Partial<Record<AiProvider, string>>
  resolveProviderTargetModel: (providerId: AiProvider) => string
  modelCompositeKey: (provider: AiProvider, modelId: string) => string
  modelTestResults: Record<string, TestAiModelResult>
  testingModelKey: string | null
  isModelEnabled: (provider: AiProvider, modelId: string) => boolean
  setProviderCtxMenu: React.Dispatch<React.SetStateAction<{ info: (typeof AI_PROVIDER_LIST)[number]; x: number; y: number; } | null>>
  selectProvider: (providerId: AiProvider) => void
  loadingModels: boolean
  handleLoadProviderModelsFor: (targetProvider: AiProvider) => Promise<void>
  isAdmin: boolean
  setLoadedModels: React.Dispatch<React.SetStateAction<AiModelInfo[]>>
  setAiProvider: React.Dispatch<React.SetStateAction<AiProvider>>
  setAiModel: React.Dispatch<React.SetStateAction<string>>
  handleTestSingleModel: (provider: AiProvider, modelId: string) => Promise<void>
  buildQuickModelInfo: (provider: AiProvider, modelId: string) => AiModelInfo
  handleRemoveEnabledModelWithConfirm: (item: AiModelInfo) => Promise<void>
  toggleEnabledModel: (item: AiModelInfo) => void
  handleClearProviderKey: (providerId: AiProvider, title: string) => Promise<void>
}

export function ProviderList({
  aiProvider, hasKeyByProvider, aiProviderKeys, resolveProviderTargetModel,
  modelCompositeKey, modelTestResults, testingModelKey, isModelEnabled, setProviderCtxMenu,
  selectProvider, loadingModels, handleLoadProviderModelsFor, isAdmin, setLoadedModels,
  setAiProvider, setAiModel, handleTestSingleModel, buildQuickModelInfo,
  handleRemoveEnabledModelWithConfirm, toggleEnabledModel, handleClearProviderKey,
}: Props) {
  return (
    <div>
      <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
        Chọn Nhà cung cấp AI (Provider)
      </label>
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {AI_PROVIDER_LIST.map((info) => {
          const selected = aiProvider === info.id
          const hasSavedKey = Boolean(hasKeyByProvider[info.id] || aiProviderKeys[info.id]?.trim())
          const targetModel = resolveProviderTargetModel(info.id)
          const providerTestKey = modelCompositeKey(info.id, targetModel)
          const providerTestRes = modelTestResults[providerTestKey]
          const isTestingProvider = testingModelKey === providerTestKey
          const isConfigured = !info.needsKey || hasSavedKey
          const targetEnabled = isModelEnabled(info.id, targetModel)
          return (
            <div
              key={info.id}
              role="group"
              onContextMenu={(e) => {
                e.preventDefault()
                setProviderCtxMenu({ info, x: e.clientX, y: e.clientY })
              }}
              className={cn(
                'group relative rounded-xl border p-3 text-left transition',
                selected
                  ? 'border-accent/60 bg-accent/5 ring-1 ring-accent/20'
                  : 'border-line bg-ground hover:border-accent/35',
              )}
            >
              <div className="flex items-start justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => selectProvider(info.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        providerTestRes
                          ? providerTestRes.ok
                            ? 'bg-emerald-500'
                            : 'bg-status-err'
                          : isConfigured
                            ? 'bg-emerald-500'
                            : 'bg-gray-300 dark:bg-gray-600',
                      )}
                    />
                    <span className="truncate text-xs font-semibold text-ink">
                      {info.title}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full border border-line bg-rail px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                      {info.badge}
                    </span>
                    {info.needsKey && hasSavedKey && (
                      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        Có Key
                      </span>
                    )}
                    {providerTestRes && (
                      <span
                        className={cn(
                          'text-[10px] font-medium',
                          providerTestRes.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-status-err',
                        )}
                      >
                        {providerTestRes.ok ? `${providerTestRes.latencyMs}ms` : 'Lỗi'}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-ink-muted">{info.desc}</p>
                </button>

                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Tùy chọn nhà cung cấp ${info.title}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink"
                    >
                      {isTestingProvider ? (
                        <Loader2 size={13} className="animate-spin text-accent-text" />
                      ) : (
                        <MoreHorizontal size={14} />
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[204px]">
                    <DropdownMenuLabel className="truncate">{info.title}</DropdownMenuLabel>
                    <DropdownMenuItem onSelect={() => selectProvider(info.id)}>
                      <Sparkles size={13} className="text-ink-muted" />
                      <span>Chọn &amp; cấu hình</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={loadingModels}
                      onSelect={() => void handleLoadProviderModelsFor(info.id)}
                    >
                      <RefreshCw size={13} className="text-ink-muted" />
                      <span>Tải danh sách model</span>
                    </DropdownMenuItem>
                    {isAdmin && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={() => {
                            if (info.id !== aiProvider) setLoadedModels([])
                            setAiProvider(info.id)
                            setAiModel(targetModel)
                            toast.success(
                              `Đã chọn mặc định: ${info.title} (bấm Lưu để áp dụng)`,
                            )
                          }}
                        >
                          <Check size={13} className={selected ? 'text-accent-text' : 'text-ink-muted'} />
                          <span>Đặt làm mặc định</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={isTestingProvider}
                          onSelect={() => void handleTestSingleModel(info.id, targetModel)}
                        >
                          <FlaskConical size={13} className="text-ink-muted" />
                          <span>Test kết nối</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => {
                            const modelInfo = buildQuickModelInfo(info.id, targetModel)
                            if (targetEnabled) {
                              void handleRemoveEnabledModelWithConfirm(modelInfo)
                            } else {
                              toggleEnabledModel(modelInfo)
                            }
                          }}
                        >
                          {targetEnabled ? (
                            <>
                              <Trash2 size={13} className="text-ink-muted" />
                              <span>Tắt model khỏi Chat</span>
                            </>
                          ) : (
                            <>
                              <Plus size={13} className="text-ink-muted" />
                              <span>Bật model trong Chat</span>
                            </>
                          )}
                        </DropdownMenuItem>
                        {info.needsKey && hasSavedKey && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-status-err data-[highlighted]:bg-status-err/10 data-[highlighted]:text-status-err"
                              onSelect={() => void handleClearProviderKey(info.id, info.title)}
                            >
                              <KeyRound size={13} />
                              <span>Xóa API Key...</span>
                            </DropdownMenuItem>
                          </>
                        )}
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
