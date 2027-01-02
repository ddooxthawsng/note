import { useModelTesting } from './useModelTesting'
import { EnabledModels } from './EnabledModels'
import { ProviderList } from './ProviderList'
import { LoadedModelList } from './LoadedModelList'
import { ProviderModelPicker } from './ProviderModelPicker'
import { AiRetentionSettings } from './AiRetentionSettings'
import { useCallback, useEffect, useState } from 'react'
import {
  Check,
  FlaskConical,
  KeyRound,
  Loader2, Plus,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Zap
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import {
  FloatingPopover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  AI_PROVIDER_LIST,
  FREE_AI_MODELS,
  callGemini,
  fetchAiQuota,
  fetchProviderModels,
  getAiConfig,
  getAiRetentionConfig,
  saveAiConfig,
  saveAiRetentionConfig, type AiModelInfo,
  type AiProvider,
  type AiQuotaStatus,
  type AiRetentionConfig
} from '@/shared/utils/ai'
import { hasFeaturePermission, isSuperAdmin } from '@/shared/utils/permissions'
import { cn } from '@/shared/utils/cn'

import { PROVIDER_DEFAULT_MODELS } from './providerModels'

function isModelLikelyForProvider(provider: AiProvider, modelId: string): boolean {
  const m = modelId.trim().toLowerCase()
  if (!m) return false
  if (provider === 'cloudflare') return m.startsWith('@cf/')
  if (m.startsWith('@cf/')) return false
  if (provider === 'gemini') return m.startsWith('gemini-') || m.startsWith('gemma-')
  if (provider === 'openrouter') return m.includes('/') || m === 'openrouter/free'
  return PROVIDER_DEFAULT_MODELS[provider].some((d) => d.toLowerCase() === m)
}

export default function AiSettingsTab() {
  const { user } = useAuth()
  const isAdmin = isSuperAdmin(user)
  const canUseAi = hasFeaturePermission(user, 'ai')

  // Tab 2: AI Providers & Retention
  const [aiProvider, setAiProvider] = useState<AiProvider>('cloudflare')
  const [aiModel, setAiModel] = useState<string>(FREE_AI_MODELS[0])
  const [aiProviderKeys, setAiProviderKeys] = useState<Partial<Record<AiProvider, string>>>({})
  const [hasKeyByProvider, setHasKeyByProvider] = useState<Partial<Record<AiProvider, boolean>>>({})
  const [loadedModels, setLoadedModels] = useState<AiModelInfo[]>([])
  const [enabledModels, setEnabledModels] = useState<AiModelInfo[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [aiQuota, setAiQuota] = useState<AiQuotaStatus | null>(null)
  const [aiRetention, setAiRetention] = useState<AiRetentionConfig>({
    autoDeleteHours: 0,
    trashRetentionDays: 7,
    archiveToTelegram: true,
  })
  const [savingRetention, setSavingRetention] = useState(false)
  const [loadingAiConfig, setLoadingAiConfig] = useState(false)
  const [savingAiConfig, setSavingAiConfig] = useState(false)
  const [testPrompt, setTestPrompt] = useState('Tóm tắt ngắn gọn: Hệ thống hỗ trợ nhiều nhà cung cấp AI & Telegram fallback.')
  const [testOutput, setTestOutput] = useState('')
  const [testingAi, setTestingAi] = useState(false)
  const [providerCtxMenu, setProviderCtxMenu] = useState<{
    info: (typeof AI_PROVIDER_LIST)[number]
    x: number
    y: number
  } | null>(null)

  const loadAiConfig = useCallback(async () => {
    if (!user) return
    setLoadingAiConfig(true)
    try {
      const [cfg, quota, retention] = await Promise.all([
        getAiConfig(),
        fetchAiQuota().catch(() => null),
        getAiRetentionConfig().catch(() => null),
      ])
      setAiProvider(cfg.provider)
      setAiModel(cfg.model)
      const nextKeys: Partial<Record<AiProvider, string>> = { ...(cfg.providerKeys ?? {}) }
      if (cfg.apiKey && !nextKeys[cfg.provider]) {
        nextKeys[cfg.provider] = cfg.apiKey
      }
      setAiProviderKeys(nextKeys)
      setHasKeyByProvider(cfg.hasKeyByProvider ?? {})
      setEnabledModels(cfg.enabledModels ?? [])
      if (quota) setAiQuota(quota)
      if (retention) setAiRetention(retention)
    } catch {
      // Fall back silently to defaults if config endpoint isn't initialized yet
    } finally {
      setLoadingAiConfig(false)
    }
  }, [user])

  useEffect(() => {
    void loadAiConfig()
  }, [loadAiConfig])

  const {
    toggleEnabledModel, modelCompositeKey, modelTestResults, testingModelKey, isModelEnabled,
    handleTestSingleModel, buildQuickModelInfo, filteredLoadedModels, modelSearch,
    setModelSearch, setModelFreeOnly, modelFreeOnly, quickPingLimit, quickPingRunning,
    setQuickPingLimit, quickPingTarget, pingAbortRef, handleQuickPingLoadedAndAdd,
    quickPingStats, handleQuickPingEnabled, failedEnabledCount, handleRemoveFailedEnabled,
  } = useModelTesting({
    enabledModels, loadedModels, setEnabledModels, isAdmin, aiProviderKeys, aiProvider,
    aiModel,
  })

  function selectProvider(providerId: AiProvider) {
    setAiProvider(providerId)
    setLoadedModels([])
    if (!isModelLikelyForProvider(providerId, aiModel)) {
      setAiModel(PROVIDER_DEFAULT_MODELS[providerId][0])
    }
  }

  function resolveProviderTargetModel(providerId: AiProvider): string {
    if (aiProvider === providerId && aiModel.trim()) return aiModel.trim()
    const enabledForProvider = enabledModels.find((m) => m.provider === providerId)
    return enabledForProvider?.id || PROVIDER_DEFAULT_MODELS[providerId][0]
  }

  async function handleRemoveEnabledModelWithConfirm(item: AiModelInfo) {
    const confirmed = await confirmDialog(
      'Gỡ model khỏi Chat AI?',
      `Model "${item.id}" (${item.provider.toUpperCase()}) sẽ bị gỡ khỏi danh sách hiển thị trong Chat AI.`,
      'Gỡ',
    )
    if (!confirmed) return
    toggleEnabledModel(item)
  }

  async function handleClearProviderKey(providerId: AiProvider, title: string) {
    if (!isAdmin) return
    const hasServerKey = Boolean(hasKeyByProvider[providerId])
    const confirmed = await confirmDialog(
      `Xóa API Key của ${title}?`,
      hasServerKey
        ? 'API Key đã lưu trên máy chủ sẽ bị gỡ khỏi cấu hình AI.'
        : 'API Key đang nhập nháp sẽ bị xóa.',
      'Xóa Key',
    )
    if (!confirmed) return
    try {
      if (hasServerKey) {
        await apiRequest('/api/config/ai', {
          method: 'PATCH',
          body: JSON.stringify({ clearProviders: [providerId] }),
        })
        notifyDataChanged('config:ai')
      }
      setAiProviderKeys((prev) => {
        const next = { ...prev }
        delete next[providerId]
        return next
      })
      setHasKeyByProvider((prev) => ({ ...prev, [providerId]: false }))
      toast.success(`Đã xóa API Key của ${title}.`)
    } catch (err) {
      toast.error((err as Error).message || `Không thể xóa API Key của ${title}.`)
    }
  }

  async function handleSaveAiConfig() {
    if (!isAdmin) return
    setSavingAiConfig(true)
    try {
      const activeKey = aiProviderKeys[aiProvider]?.trim() || null
      const saved = await saveAiConfig({
        provider: aiProvider,
        model: aiModel.trim() || FREE_AI_MODELS[0],
        apiKey: aiProvider === 'cloudflare' ? null : activeKey,
        providerKeys: aiProviderKeys,
        enabledModels,
      })
      setAiProvider(saved.provider)
      setAiModel(saved.model)
      if (saved.enabledModels) {
        setEnabledModels(saved.enabledModels)
      }
      if (activeKey && aiProvider !== 'cloudflare') {
        setHasKeyByProvider((prev) => ({ ...prev, [aiProvider]: true }))
      }
      notifyDataChanged('config:ai')
      toast.success('Đã lưu cấu hình AI, API Keys & danh sách model Chat!')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingAiConfig(false)
    }
  }

  async function handleLoadProviderModelsFor(targetProvider: AiProvider) {
    if (targetProvider !== aiProvider) {
      setAiProvider(targetProvider)
      setLoadedModels([])
      if (!isModelLikelyForProvider(targetProvider, aiModel)) {
        setAiModel(PROVIDER_DEFAULT_MODELS[targetProvider][0])
      }
    }
    setLoadingModels(true)
    try {
      const rawKey = aiProviderKeys[targetProvider]?.trim()
      const list = await fetchProviderModels(targetProvider, rawKey)
      setLoadedModels(list)
      toast.success(`Đã tải ${list.length} model từ ${targetProvider.toUpperCase()}`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải danh sách model.')
    } finally {
      setLoadingModels(false)
    }
  }

  async function handleLoadAllProviderModels() {
    await handleLoadProviderModelsFor(aiProvider)
  }

  async function handleSaveRetention() {
    if (!isAdmin) return
    setSavingRetention(true)
    try {
      const saved = await saveAiRetentionConfig(aiRetention)
      setAiRetention(saved)
      toast.success('Đã lưu cấu hình tự động xóa Chat AI & Thùng rác Telegram!')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể lưu cấu hình Retention.')
    } finally {
      setSavingRetention(false)
    }
  }

  async function handleTestAi() {
    if (!canUseAi) {
      toast.error('Bạn chưa được cấp quyền sử dụng Trợ lý AI.')
      return
    }
    if (!testPrompt.trim()) {
      toast.error('Vui lòng nhập nội dung thử nghiệm.')
      return
    }
    setTestingAi(true)
    setTestOutput('')
    try {
      const targetModel = aiModel.trim() || PROVIDER_DEFAULT_MODELS[aiProvider][0] || FREE_AI_MODELS[0]
      if (isAdmin && aiProvider !== 'cloudflare' && aiProviderKeys[aiProvider]?.trim()) {
        await saveAiConfig({
          provider: aiProvider,
          model: targetModel,
          apiKey: aiProviderKeys[aiProvider]?.trim() || null,
          providerKeys: aiProviderKeys,
          enabledModels,
        })
        setHasKeyByProvider((prev) => ({ ...prev, [aiProvider]: true }))
      }
      const reply = await callGemini(
        'Bạn là trợ lý AI hữu ích. Hãy trả lời ngắn gọn, rõ ràng bằng tiếng Việt.',
        testPrompt.trim(),
        isAdmin ? { provider: aiProvider, model: targetModel } : undefined,
      )
      setTestOutput(reply)
      toast.success('AI phản hồi thành công!')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setTestingAi(false)
    }
  }

  const activeProviderMeta =
    AI_PROVIDER_LIST.find((p) => p.id === aiProvider) ?? AI_PROVIDER_LIST[0]

  return (
        <div className="space-y-6">
          <section className="rounded-xl border border-line bg-panel p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={19} className="text-accent-text" />
                <h2 className="text-[19px] font-medium text-ink">
                  Nhà cung cấp AI &amp; Tải danh sách Model tự động
                </h2>
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                Hỗ trợ 7 Providers · Free Tier &amp; BYOK
              </span>
            </div>

            {aiQuota && (
              <div
                className={cn(
                  'mb-4 rounded-xl border px-4 py-2.5 text-xs',
                  aiQuota.status === 'blocked'
                    ? 'border-status-err/50 bg-status-err/10 text-status-err'
                    : aiQuota.status === 'warn'
                      ? 'border-amber-400/50 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                      : 'border-line bg-ground text-ink-muted',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span>
                    Cloudflare Workers AI hôm nay ({aiQuota.dayKey}):{' '}
                    <strong>
                      {aiQuota.usedNeurons.toLocaleString()} / {aiQuota.limitNeurons.toLocaleString()} neurons ({aiQuota.usedPercent}%)
                    </strong>
                  </span>
                  <span>
                    {aiQuota.status === 'blocked'
                      ? 'Đã đạt >=95% — Chặn Cloudflare AI (dùng API Key nhà cung cấp khác bên dưới)'
                      : aiQuota.status === 'warn'
                        ? 'Cảnh báo vượt 80% giới hạn Free hôm nay'
                        : 'An toàn (<80%)'}
                  </span>
                </div>
              </div>
            )}

            {loadingAiConfig ? (
              <div className="flex items-center gap-2 py-4 text-xs text-ink-muted">
                <Loader2 size={14} className="animate-spin" /> Đang tải cấu hình AI...
              </div>
            ) : (
              <div className="space-y-5">
                <ProviderList
                  aiProvider={aiProvider}
                  hasKeyByProvider={hasKeyByProvider}
                  aiProviderKeys={aiProviderKeys}
                  resolveProviderTargetModel={resolveProviderTargetModel}
                  modelCompositeKey={modelCompositeKey}
                  modelTestResults={modelTestResults}
                  testingModelKey={testingModelKey}
                  isModelEnabled={isModelEnabled}
                  setProviderCtxMenu={setProviderCtxMenu}
                  selectProvider={selectProvider}
                  loadingModels={loadingModels}
                  handleLoadProviderModelsFor={handleLoadProviderModelsFor}
                  isAdmin={isAdmin}
                  setLoadedModels={setLoadedModels}
                  setAiProvider={setAiProvider}
                  setAiModel={setAiModel}
                  handleTestSingleModel={handleTestSingleModel}
                  buildQuickModelInfo={buildQuickModelInfo}
                  handleRemoveEnabledModelWithConfirm={handleRemoveEnabledModelWithConfirm}
                  toggleEnabledModel={toggleEnabledModel}
                  handleClearProviderKey={handleClearProviderKey}
                />

                {aiProvider !== 'cloudflare' && (
                  <div className="rounded-xl border border-line bg-ground p-4">
                    <label className="mb-1.5 block text-xs font-medium text-ink-body">
                      API Key cho {activeProviderMeta.title} ({activeProviderMeta.freeNote})
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="password"
                        value={aiProviderKeys[aiProvider] ?? ''}
                        onChange={(e) =>
                          setAiProviderKeys((prev) => ({ ...prev, [aiProvider]: e.target.value }))
                        }
                        placeholder={
                          hasKeyByProvider[aiProvider]
                            ? 'Đã lưu key trên server (nhập mới để thay thế hoặc bấm Tải toàn bộ model)'
                            : `Dán ${activeProviderMeta.title} API Key tại đây...`
                        }
                        className="flex-1 rounded-md border border-line bg-ground px-3 py-2 text-sm outline-none focus:border-accent text-ink"
                      />
                      <button
                        type="button"
                        onClick={() => void handleLoadAllProviderModels()}
                        disabled={loadingModels}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md border border-accent bg-accent/10 px-4 py-2 text-xs font-semibold text-accent-text transition hover:bg-accent-hover hover:text-white disabled:opacity-50"
                      >
                        {loadingModels ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                        <span>Tải toàn bộ model</span>
                      </button>
                    </div>
                  </div>
                )}

                {aiProvider === 'cloudflare' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-ground px-4 py-2.5 text-xs">
                    <span className="text-ink-muted">
                      Cloudflare Workers AI chạy miễn phí không cần API key.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleLoadAllProviderModels()}
                      disabled={loadingModels}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 px-3 py-1.5 font-medium text-accent-text hover:bg-accent/10"
                    >
                      {loadingModels ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                      <span>Tải model Cloudflare</span>
                    </button>
                  </div>
                )}

                {loadedModels.length > 0 && (
                  <div className="space-y-2.5 rounded-xl border border-line bg-ground p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        Đã tải {filteredLoadedModels.length}/{loadedModels.length} model từ {aiProvider.toUpperCase()}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={modelSearch}
                          onChange={(e) => setModelSearch(e.target.value)}
                          placeholder="Tìm tên model..."
                          className="rounded-lg border border-line bg-ground px-2.5 py-1 text-xs outline-none focus:border-accent text-ink"
                        />
                        <button
                          type="button"
                          onClick={() => setModelFreeOnly((v) => !v)}
                          className={cn(
                            'rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                            modelFreeOnly
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-500'
                              : 'border-line text-ink-muted',
                          )}
                        >
                          Chỉ hiện Free
                        </button>
                        {isAdmin && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Select
                              value={String(quickPingLimit)}
                              disabled={quickPingRunning}
                              onValueChange={(v) => setQuickPingLimit(Number(v))}
                            >
                              <SelectTrigger
                                size="xs"
                                aria-label="Số model tối đa mỗi lượt ping"
                                className="min-w-[96px]"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="10">Ping 10</SelectItem>
                                <SelectItem value="20">Ping 20</SelectItem>
                                <SelectItem value="40">Ping 40</SelectItem>
                                <SelectItem value="0">Ping tất cả</SelectItem>
                              </SelectContent>
                            </Select>
                            {quickPingRunning && quickPingTarget === 'loaded' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  pingAbortRef.current = true
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-status-err px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90"
                              >
                                <Square size={11} />
                                <span>Dừng</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={quickPingRunning || filteredLoadedModels.length === 0}
                                onClick={() => void handleQuickPingLoadedAndAdd()}
                                className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent-text transition hover:bg-accent/15 disabled:opacity-50"
                                title="Ping lần lượt model chưa bật và tự thêm + lưu model phản hồi OK vào Chat AI"
                              >
                                <Zap size={12} />
                                <span>Ping nhanh &amp; Add Chat</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {quickPingStats && quickPingTarget === 'loaded' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs">
                        <span className="flex items-center gap-1.5 font-medium text-ink">
                          {quickPingRunning && <Loader2 size={12} className="animate-spin text-accent-text" />}
                          Đang ping {quickPingStats.done}/{quickPingStats.total} · ✓ OK: {quickPingStats.ok} (đã thêm +{quickPingStats.added}) · ✕ Lỗi: {quickPingStats.failed}
                        </span>
                      </div>
                    )}

                    <LoadedModelList
                      filteredLoadedModels={filteredLoadedModels}
                      modelCompositeKey={modelCompositeKey}
                      modelTestResults={modelTestResults}
                      testingModelKey={testingModelKey}
                      isModelEnabled={isModelEnabled}
                      aiModel={aiModel}
                      setAiModel={setAiModel}
                      isAdmin={isAdmin}
                      handleTestSingleModel={handleTestSingleModel}
                      toggleEnabledModel={toggleEnabledModel}
                    />
                  </div>
                )}

                <ProviderModelPicker
                  aiProvider={aiProvider}
                  setAiModel={setAiModel}
                  aiModel={aiModel}
                  isAdmin={isAdmin}
                  handleTestSingleModel={handleTestSingleModel}
                  testingModelKey={testingModelKey}
                  modelCompositeKey={modelCompositeKey}
                  toggleEnabledModel={toggleEnabledModel}
                  buildQuickModelInfo={buildQuickModelInfo}
                  isModelEnabled={isModelEnabled}
                  modelTestResults={modelTestResults}
                />

                {/* Multi-provider enabled Chat AI models */}
                <EnabledModels
                  isAdmin={isAdmin}
                  enabledModels={enabledModels}
                  quickPingRunning={quickPingRunning}
                  quickPingTarget={quickPingTarget}
                  pingAbortRef={pingAbortRef}
                  handleQuickPingEnabled={handleQuickPingEnabled}
                  failedEnabledCount={failedEnabledCount}
                  handleRemoveFailedEnabled={handleRemoveFailedEnabled}
                  quickPingStats={quickPingStats}
                  modelCompositeKey={modelCompositeKey}
                  modelTestResults={modelTestResults}
                  testingModelKey={testingModelKey}
                  aiProvider={aiProvider}
                  aiModel={aiModel}
                  handleTestSingleModel={handleTestSingleModel}
                  setAiProvider={setAiProvider}
                  setAiModel={setAiModel}
                  handleRemoveEnabledModelWithConfirm={handleRemoveEnabledModelWithConfirm}
                />

                {isAdmin && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveAiConfig()}
                      disabled={savingAiConfig}
                      className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-hover active:scale-95 disabled:opacity-60"
                    >
                      {savingAiConfig && <Loader2 size={14} className="animate-spin" />}
                      Lưu cấu hình AI &amp; API Keys
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Admin Chat AI Retention & Telegram Trash Policy */}
          <AiRetentionSettings
            isAdmin={isAdmin}
            setAiRetention={setAiRetention}
            aiRetention={aiRetention}
            handleSaveRetention={handleSaveRetention}
            savingRetention={savingRetention}
          />

          {/* Test AI prompt */}
          <section className="rounded-xl border border-line bg-panel p-5">
            <h3 className="mb-2 text-[17px] font-medium text-ink">
              Thử nghiệm AI trực tiếp
            </h3>
            <p className="mb-3 text-xs text-ink-muted">
              Kiểm tra phản hồi trực tiếp từ <code className="font-mono">/api/ai/generate</code> với Provider &amp; Model đang chọn.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={testPrompt}
                onChange={(e) => setTestPrompt(e.target.value)}
                placeholder="Nhập prompt kiểm tra..."
                className="flex-1 rounded-md border border-line bg-ground px-3 py-2 text-sm outline-none focus:border-accent text-ink"
              />
              <button
                type="button"
                onClick={() => void handleTestAi()}
                disabled={testingAi || !canUseAi}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-hover active:scale-95 disabled:opacity-60"
              >
                {testingAi ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                Thử AI
              </button>
            </div>
            {testOutput && (
              <div className="mt-3 whitespace-pre-wrap rounded-lg border border-line bg-ground p-3 text-xs leading-relaxed text-ink">
                {testOutput}
              </div>
            )}
          </section>

          {/* Right-click context menu for provider cards */}
          <FloatingPopover
            open={Boolean(providerCtxMenu)}
            onOpenChange={(open) => {
              if (!open) setProviderCtxMenu(null)
            }}
            point={providerCtxMenu ? { x: providerCtxMenu.x, y: providerCtxMenu.y } : null}
            modal={false}
            className="min-w-[208px] p-1"
          >
            {providerCtxMenu && (() => {
              const info = providerCtxMenu.info
              const hasSavedKey = Boolean(
                hasKeyByProvider[info.id] || aiProviderKeys[info.id]?.trim(),
              )
              const targetModel = resolveProviderTargetModel(info.id)
              const targetEnabled = isModelEnabled(info.id, targetModel)
              const isTestingProvider =
                testingModelKey === modelCompositeKey(info.id, targetModel)
              return (
                <div className="flex flex-col text-xs">
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    {info.title}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProviderCtxMenu(null)
                      selectProvider(info.id)
                    }}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                  >
                    <Sparkles size={13} className="text-ink-muted" />
                    <span>Chọn &amp; cấu hình</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingModels}
                    onClick={() => {
                      setProviderCtxMenu(null)
                      void handleLoadProviderModelsFor(info.id)
                    }}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-50"
                  >
                    <RefreshCw size={13} className="text-ink-muted" />
                    <span>Tải danh sách model</span>
                  </button>
                  {isAdmin && (
                    <>
                      <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
                      <button
                        type="button"
                        onClick={() => {
                          setProviderCtxMenu(null)
                          if (info.id !== aiProvider) setLoadedModels([])
                          setAiProvider(info.id)
                          setAiModel(targetModel)
                          toast.success(`Đã chọn mặc định: ${info.title} (bấm Lưu để áp dụng)`)
                        }}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                      >
                        <Check size={13} className="text-ink-muted" />
                        <span>Đặt làm mặc định</span>
                      </button>
                      <button
                        type="button"
                        disabled={isTestingProvider}
                        onClick={() => {
                          setProviderCtxMenu(null)
                          void handleTestSingleModel(info.id, targetModel)
                        }}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-50"
                      >
                        <FlaskConical size={13} className="text-ink-muted" />
                        <span>Test kết nối</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProviderCtxMenu(null)
                          const modelInfo = buildQuickModelInfo(info.id, targetModel)
                          if (targetEnabled) {
                            void handleRemoveEnabledModelWithConfirm(modelInfo)
                          } else {
                            toggleEnabledModel(modelInfo)
                          }
                        }}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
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
                      </button>
                      {info.needsKey && hasSavedKey && (
                        <>
                          <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
                          <button
                            type="button"
                            onClick={() => {
                              setProviderCtxMenu(null)
                              void handleClearProviderKey(info.id, info.title)
                            }}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-status-err transition hover:bg-status-err/10"
                          >
                            <KeyRound size={13} />
                            <span>Xóa API Key...</span>
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )
            })()}
          </FloatingPopover>
        </div>
  )
}
