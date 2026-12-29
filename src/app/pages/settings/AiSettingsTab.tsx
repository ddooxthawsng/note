import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  FlaskConical,
  KeyRound,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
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
  saveAiRetentionConfig,
  testAiModel,
  type AiModality,
  type AiModelInfo,
  type AiProvider,
  type AiQuotaStatus,
  type AiRetentionConfig,
  type TestAiModelResult,
} from '@/shared/utils/ai'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { cn } from '@/shared/utils/cn'

const MODALITY_LABELS: Record<string, string> = {
  chat: 'Chat',
  image: 'Ảnh',
  video: 'Video',
  audio: 'Audio',
}

const PROVIDER_DEFAULT_MODELS: Record<AiProvider, string[]> = {
  cloudflare: [...FREE_AI_MODELS],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash', 'gemini-2.5-flash-lite'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant', 'qwen/qwen3-32b'],
  openrouter: [
    'openrouter/free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'google/gemma-3-27b-it:free',
    'qwen/qwen3-coder:free',
  ],
  cerebras: ['llama3.1-8b', 'llama-3.3-70b', 'qwen-3-32b'],
  mistral: ['mistral-small-latest', 'codestral-latest', 'pixtral-12b-2409'],
  nvidia: [
    'deepseek-ai/deepseek-r1',
    'meta/llama-3.3-70b-instruct',
    'qwen/qwen2.5-coder-32b-instruct',
  ],
}

function isModelLikelyForProvider(provider: AiProvider, modelId: string): boolean {
  const m = modelId.trim().toLowerCase()
  if (!m) return false
  if (provider === 'cloudflare') return m.startsWith('@cf/')
  if (m.startsWith('@cf/')) return false
  if (provider === 'gemini') return m.startsWith('gemini-') || m.startsWith('gemma-')
  if (provider === 'openrouter') return m.includes('/') || m === 'openrouter/free'
  return PROVIDER_DEFAULT_MODELS[provider].some((d) => d.toLowerCase() === m)
}

const AUTO_DELETE_OPTIONS = [
  { value: 0, label: 'Không tự xóa' },
  { value: 6, label: 'Sau 6 giờ' },
  { value: 12, label: 'Sau 12 giờ' },
  { value: 24, label: 'Sau 24 giờ' },
  { value: 72, label: 'Sau 3 ngày' },
  { value: 168, label: 'Sau 7 ngày' },
]

const TRASH_RETENTION_OPTIONS = [7, 14, 30]


export default function AiSettingsTab() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const canUseAi = hasFeaturePermission(user, 'ai')

  // Tab 2: AI Providers & Retention
  const [aiProvider, setAiProvider] = useState<AiProvider>('cloudflare')
  const [aiModel, setAiModel] = useState<string>(FREE_AI_MODELS[0])
  const [aiProviderKeys, setAiProviderKeys] = useState<Partial<Record<AiProvider, string>>>({})
  const [hasKeyByProvider, setHasKeyByProvider] = useState<Partial<Record<AiProvider, boolean>>>({})
  const [loadedModels, setLoadedModels] = useState<AiModelInfo[]>([])
  const [enabledModels, setEnabledModels] = useState<AiModelInfo[]>([])
  const [testingModelKey, setTestingModelKey] = useState<string | null>(null)
  const [modelTestResults, setModelTestResults] = useState<Record<string, TestAiModelResult>>({})
  const [quickPingRunning, setQuickPingRunning] = useState(false)
  const [quickPingTarget, setQuickPingTarget] = useState<'loaded' | 'enabled' | null>(null)
  const [quickPingLimit, setQuickPingLimit] = useState<number>(20)
  const [quickPingStats, setQuickPingStats] = useState<{
    done: number
    total: number
    ok: number
    added: number
    failed: number
  } | null>(null)
  const pingAbortRef = useRef(false)
  const [modelSearch, setModelSearch] = useState('')
  const [modelFreeOnly, setModelFreeOnly] = useState(false)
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

  useEffect(() => {
    return () => {
      pingAbortRef.current = true
    }
  }, [])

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

  function modelCompositeKey(provider: AiProvider, modelId: string): string {
    return `${provider}::${modelId.trim()}`
  }

  function isModelEnabled(provider: AiProvider, modelId: string): boolean {
    const clean = modelId.trim()
    return enabledModels.some((m) => m.provider === provider && m.id === clean)
  }

  function buildQuickModelInfo(provider: AiProvider, modelId: string): AiModelInfo {
    const clean = modelId.trim()
    const fromLoaded = loadedModels.find((m) => m.provider === provider && m.id === clean)
    if (fromLoaded) return fromLoaded
    const lower = clean.toLowerCase()
    const mods: AiModality[] = ['chat']
    if (
      provider === 'gemini' ||
      lower.includes('vision') ||
      lower.includes('gemma-3') ||
      lower.includes('pixtral') ||
      lower.includes('vl')
    ) {
      mods.push('image')
    }
    if (provider === 'gemini' && lower.startsWith('gemini-')) {
      mods.push('video', 'audio')
    }
    return {
      id: clean,
      label: clean,
      provider,
      free: provider !== 'openrouter' || lower.includes(':free') || lower === 'openrouter/free',
      modalities: mods,
    }
  }

  function toggleEnabledModel(item: AiModelInfo) {
    const cleanId = item.id.trim()
    if (!cleanId) return
    setEnabledModels((prev) => {
      const exists = prev.some((m) => m.provider === item.provider && m.id === cleanId)
      if (exists) {
        return prev.filter((m) => !(m.provider === item.provider && m.id === cleanId))
      }
      return [...prev, { ...item, id: cleanId, label: item.label || cleanId }]
    })
  }

  async function handleTestSingleModel(provider: AiProvider, modelId: string) {
    if (!isAdmin) return
    const cleanId = modelId.trim()
    if (!cleanId) {
      toast.error('Chưa nhập model cần test.')
      return
    }
    const key = modelCompositeKey(provider, cleanId)
    setTestingModelKey(key)
    try {
      const res = await testAiModel({
        provider,
        model: cleanId,
        apiKey: aiProviderKeys[provider]?.trim() || undefined,
      })
      setModelTestResults((prev) => ({ ...prev, [key]: res }))
      if (res.ok) {
        toast.success(`OK (${res.latencyMs}ms): ${cleanId}`)
      } else {
        toast.error(res.error || `Model ${cleanId} test thất bại`)
      }
    } catch (err) {
      const msg = (err as Error).message || 'Không thể test model.'
      setModelTestResults((prev) => ({
        ...prev,
        [key]: { ok: false, provider, model: cleanId, latencyMs: 0, error: msg },
      }))
      toast.error(msg)
    } finally {
      setTestingModelKey((curr) => (curr === key ? null : curr))
    }
  }

  async function runQuickPingPool(
    items: AiModelInfo[],
    options: { autoAdd: boolean; target: 'loaded' | 'enabled' },
  ) {
    if (!isAdmin || quickPingRunning || items.length === 0) return
    pingAbortRef.current = false
    setQuickPingRunning(true)
    setQuickPingTarget(options.target)

    const workingEnabled = [...enabledModels]
    const enabledKeySet = new Set(workingEnabled.map((m) => modelCompositeKey(m.provider, m.id)))
    let cursor = 0
    let doneCount = 0
    let okCount = 0
    let addedCount = 0
    let failedCount = 0
    setQuickPingStats({ done: 0, total: items.length, ok: 0, added: 0, failed: 0 })

    const workers = Array.from({ length: Math.min(3, items.length) }, async () => {
      while (!pingAbortRef.current) {
        const idx = cursor++
        if (idx >= items.length) break
        const item = items[idx]
        const key = modelCompositeKey(item.provider, item.id)
        let outcome: TestAiModelResult
        try {
          outcome = await testAiModel({
            provider: item.provider,
            model: item.id,
            apiKey: aiProviderKeys[item.provider]?.trim() || undefined,
          })
        } catch (err) {
          outcome = {
            ok: false,
            provider: item.provider,
            model: item.id,
            latencyMs: 0,
            error: (err as Error).message || 'Ping thất bại',
          }
        }
        setModelTestResults((prev) => ({ ...prev, [key]: outcome }))
        doneCount++
        if (outcome.ok) {
          okCount++
          if (options.autoAdd && !enabledKeySet.has(key)) {
            enabledKeySet.add(key)
            workingEnabled.push({
              ...item,
              id: item.id.trim(),
              label: item.label || item.id.trim(),
            })
            addedCount++
            setEnabledModels([...workingEnabled])
          }
        } else {
          failedCount++
        }
        setQuickPingStats({
          done: doneCount,
          total: items.length,
          ok: okCount,
          added: addedCount,
          failed: failedCount,
        })
      }
    })

    try {
      await Promise.all(workers)
      if (options.autoAdd && addedCount > 0) {
        const activeKey = aiProviderKeys[aiProvider]?.trim() || null
        const saved = await saveAiConfig({
          provider: aiProvider,
          model: aiModel.trim() || FREE_AI_MODELS[0],
          apiKey: aiProvider === 'cloudflare' ? null : activeKey,
          providerKeys: aiProviderKeys,
          enabledModels: workingEnabled,
        })
        if (saved.enabledModels) setEnabledModels(saved.enabledModels)
        notifyDataChanged('config:ai')
        toast.success(`Ping nhanh xong: +${addedCount} model sống đã tự thêm & lưu vào Chat (${failedCount} lỗi).`)
      } else if (pingAbortRef.current) {
        toast(`Đã dừng ping (${doneCount}/${items.length}): ${okCount} OK · ${failedCount} lỗi.`)
      } else if (options.autoAdd) {
        toast(`Ping xong ${doneCount} model: ${okCount} OK (đã có trong Chat) · ${failedCount} lỗi.`)
      } else {
        toast.success(`Đã ping ${doneCount}/${items.length} model: ${okCount} hoạt động · ${failedCount} lỗi.`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Lỗi khi ping nhanh danh sách model.')
    } finally {
      setQuickPingRunning(false)
      setQuickPingTarget(null)
    }
  }

  async function handleQuickPingLoadedAndAdd() {
    const unadded = filteredLoadedModels.filter((m) => !isModelEnabled(m.provider, m.id))
    const basePool = unadded.length > 0 ? unadded : filteredLoadedModels
    if (basePool.length === 0) {
      toast.error('Không có model nào trong bộ lọc để ping.')
      return
    }
    const sliced = quickPingLimit > 0 ? basePool.slice(0, quickPingLimit) : basePool
    await runQuickPingPool(sliced, { autoAdd: true, target: 'loaded' })
  }

  async function handleQuickPingEnabled() {
    if (enabledModels.length === 0) {
      toast.error('Chưa có model nào được bật trong Chat.')
      return
    }
    await runQuickPingPool(enabledModels, { autoAdd: false, target: 'enabled' })
  }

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

  async function handleRemoveFailedEnabled() {
    if (!isAdmin || quickPingRunning) return
    const kept = enabledModels.filter(
      (em) => modelTestResults[modelCompositeKey(em.provider, em.id)]?.ok !== false,
    )
    const removedCount = enabledModels.length - kept.length
    if (removedCount === 0) return
    const confirmed = await confirmDialog(
      `Gỡ ${removedCount} model lỗi?`,
      'Các model kiểm tra thất bại sẽ bị gỡ khỏi danh sách Chat AI và lưu lại.',
      'Gỡ model lỗi',
    )
    if (!confirmed) return
    setEnabledModels(kept)
    try {
      const activeKey = aiProviderKeys[aiProvider]?.trim() || null
      await saveAiConfig({
        provider: aiProvider,
        model: aiModel.trim() || FREE_AI_MODELS[0],
        apiKey: aiProvider === 'cloudflare' ? null : activeKey,
        providerKeys: aiProviderKeys,
        enabledModels: kept,
      })
      notifyDataChanged('config:ai')
      toast.success(`Đã gỡ ${removedCount} model lỗi & lưu danh sách Chat!`)
    } catch (err) {
      toast.error((err as Error).message || 'Đã gỡ trên giao diện, hãy bấm Lưu cấu hình.')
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
  const filteredLoadedModels = loadedModels.filter((m) => {
    if (modelFreeOnly && !m.free) return false
    if (!modelSearch.trim()) return true
    const q = modelSearch.trim().toLowerCase()
    return m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q)
  })
  const failedEnabledCount = enabledModels.filter(
    (em) => modelTestResults[modelCompositeKey(em.provider, em.id)]?.ok === false,
  ).length

  return (
        <div className="space-y-6">
          <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={19} className="text-primary" />
                <h2 className="font-serif text-[19px] font-medium text-ink dark:text-gray-100">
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
                    ? 'border-error/50 bg-error/10 text-error'
                    : aiQuota.status === 'warn'
                      ? 'border-amber-400/50 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                      : 'border-hairline bg-canvas/60 text-ink-muted dark:border-gray-800 dark:bg-dark/40',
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
                              ? 'border-primary/60 bg-primary/5 ring-1 ring-primary/20'
                              : 'border-hairline bg-canvas/70 hover:border-primary/35 dark:border-gray-800 dark:bg-dark/60',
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
                                        : 'bg-error'
                                      : isConfigured
                                        ? 'bg-emerald-500'
                                        : 'bg-gray-300 dark:bg-gray-600',
                                  )}
                                />
                                <span className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                                  {info.title}
                                </span>
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <span className="rounded-full border border-hairline bg-canvas-soft px-2 py-0.5 text-[10px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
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
                                      providerTestRes.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-error',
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
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated"
                                >
                                  {isTestingProvider ? (
                                    <Loader2 size={13} className="animate-spin text-primary" />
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
                                      <Check size={13} className={selected ? 'text-primary' : 'text-ink-muted'} />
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
                                          className="text-error data-[highlighted]:bg-error/10 data-[highlighted]:text-error"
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

                {aiProvider !== 'cloudflare' && (
                  <div className="rounded-xl border border-hairline bg-canvas/60 p-4 dark:border-gray-800 dark:bg-dark/40">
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
                        className="flex-1 rounded-md border border-hairline bg-canvas px-3 py-2 text-sm outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
                      />
                      <button
                        type="button"
                        onClick={() => void handleLoadAllProviderModels()}
                        disabled={loadingModels}
                        className="inline-flex items-center justify-center gap-1.5 rounded-md border border-primary bg-primary/10 px-4 py-2 text-xs font-semibold text-primary transition hover:bg-primary hover:text-white disabled:opacity-50"
                      >
                        {loadingModels ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                        <span>Tải toàn bộ model</span>
                      </button>
                    </div>
                  </div>
                )}

                {aiProvider === 'cloudflare' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/60 px-4 py-2.5 text-xs dark:border-gray-800 dark:bg-dark/40">
                    <span className="text-ink-muted">
                      Cloudflare Workers AI chạy miễn phí không cần API key.
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleLoadAllProviderModels()}
                      disabled={loadingModels}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 px-3 py-1.5 font-medium text-primary hover:bg-primary/10"
                    >
                      {loadingModels ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                      <span>Tải model Cloudflare</span>
                    </button>
                  </div>
                )}

                {loadedModels.length > 0 && (
                  <div className="space-y-2.5 rounded-xl border border-hairline bg-canvas/50 p-4 dark:border-gray-800 dark:bg-dark/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink dark:text-gray-100">
                        Đã tải {filteredLoadedModels.length}/{loadedModels.length} model từ {aiProvider.toUpperCase()}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={modelSearch}
                          onChange={(e) => setModelSearch(e.target.value)}
                          placeholder="Tìm tên model..."
                          className="rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-xs outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
                        />
                        <button
                          type="button"
                          onClick={() => setModelFreeOnly((v) => !v)}
                          className={cn(
                            'rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                            modelFreeOnly
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-500'
                              : 'border-hairline text-ink-muted dark:border-gray-700',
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
                                className="inline-flex items-center gap-1 rounded-lg bg-error px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90"
                              >
                                <Square size={11} />
                                <span>Dừng</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={quickPingRunning || filteredLoadedModels.length === 0}
                                onClick={() => void handleQuickPingLoadedAndAdd()}
                                className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary transition hover:bg-primary/15 disabled:opacity-50"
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
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs">
                        <span className="flex items-center gap-1.5 font-medium text-ink dark:text-gray-100">
                          {quickPingRunning && <Loader2 size={12} className="animate-spin text-primary" />}
                          Đang ping {quickPingStats.done}/{quickPingStats.total} · ✓ OK: {quickPingStats.ok} (đã thêm +{quickPingStats.added}) · ✕ Lỗi: {quickPingStats.failed}
                        </span>
                      </div>
                    )}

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
                                ? 'border-primary bg-primary/15 shadow-xs'
                                : 'border-hairline bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark',
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => setAiModel(m.id)}
                              className="w-full text-left"
                            >
                              <div className="flex items-start justify-between gap-1.5">
                                <span className="break-all font-mono text-[11px] font-semibold text-ink dark:text-gray-100">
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
                                    className="rounded bg-canvas-soft px-1.5 py-0.5 text-[10px] font-medium text-ink-muted dark:bg-dark-elevated dark:text-gray-300"
                                  >
                                    {MODALITY_LABELS[mod] ?? mod}
                                  </span>
                                ))}
                              </div>
                            </button>

                            {isAdmin && (
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-hairline/70 pt-2 dark:border-gray-800">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => void handleTestSingleModel(m.provider, m.id)}
                                    disabled={isTesting}
                                    className="inline-flex items-center gap-1 rounded-md border border-hairline px-2 py-0.5 text-[10px] font-medium text-ink-body hover:border-primary hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:text-gray-300"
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
                                          : 'bg-error/15 text-error',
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
                                      : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300',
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
                  </div>
                )}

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
                            ? 'border-primary/60 bg-primary/10 font-semibold text-primary'
                            : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-800 dark:bg-dark dark:text-gray-300',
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
                      className="min-w-0 flex-1 rounded-md border border-hairline bg-canvas px-3 py-2 font-mono text-xs outline-none focus:border-primary disabled:opacity-60 dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
                    />
                    {isAdmin && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleTestSingleModel(aiProvider, aiModel)}
                          disabled={!aiModel.trim() || testingModelKey === modelCompositeKey(aiProvider, aiModel)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas px-3 py-2 text-xs font-medium text-ink-body transition hover:border-primary hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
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
                              : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200',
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
                            : 'border-error/40 bg-error/10 text-error',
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

                {/* Multi-provider enabled Chat AI models */}
                <div className="rounded-xl border border-hairline bg-canvas/50 p-4 dark:border-gray-800 dark:bg-dark/30">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-ink dark:text-gray-100">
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
                              className="inline-flex items-center gap-1 rounded-lg bg-error px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              <Square size={11} />
                              <span>Dừng ping</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={quickPingRunning}
                              onClick={() => void handleQuickPingEnabled()}
                              className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-50"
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
                              className="inline-flex items-center gap-1 rounded-lg border border-error/40 bg-error/10 px-2.5 py-1 text-[11px] font-semibold text-error hover:bg-error/20 disabled:opacity-50"
                            >
                              <Trash2 size={11} />
                              <span>Gỡ {failedEnabledCount} model lỗi</span>
                            </button>
                          )}
                        </>
                      )}
                      <span className="rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                        {enabledModels.length} model đã bật
                      </span>
                    </div>
                  </div>
                  {quickPingStats && quickPingTarget === 'enabled' && (
                    <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-medium text-ink dark:text-gray-100">
                      {quickPingRunning && <Loader2 size={12} className="animate-spin text-primary" />}
                      <span>
                        Đang ping danh sách đã bật {quickPingStats.done}/{quickPingStats.total} · ✓ OK: {quickPingStats.ok} · ✕ Lỗi: {quickPingStats.failed}
                      </span>
                    </div>
                  )}

                  {enabledModels.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-hairline px-3 py-3 text-xs text-ink-muted dark:border-gray-700">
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
                            className="flex items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2 dark:border-gray-800 dark:bg-dark"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 shrink-0 rounded-full',
                                    res
                                      ? res.ok
                                        ? 'bg-emerald-500'
                                        : 'bg-error'
                                      : isDefault
                                        ? 'bg-amber-500'
                                        : 'bg-gray-300 dark:bg-gray-600',
                                  )}
                                />
                                <span className="rounded border border-hairline bg-canvas-soft px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
                                  {em.provider}
                                </span>
                                <span className="break-all font-mono text-xs font-medium text-ink dark:text-gray-100">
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
                                      res.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-error',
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
                                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:hover:text-gray-100"
                                  >
                                    {isTesting ? (
                                      <Loader2 size={13} className="animate-spin text-primary" />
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
                                    className="text-error data-[highlighted]:bg-error/10 data-[highlighted]:text-error"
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

                {isAdmin && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveAiConfig()}
                      disabled={savingAiConfig}
                      className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-60"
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
          <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
            <h3 className="mb-1 font-serif text-[18px] font-medium text-ink dark:text-gray-100">
              Tự động dọn Chat AI &amp; Thùng rác (Chỉ giữ Text · Backup Telegram)
            </h3>
            <p className="mb-4 text-xs text-ink-muted">
              Chỉ Admin được cấu hình. Hội thoại quá hạn sẽ tự chuyển vào Thùng rác (loại bỏ ảnh/file, chỉ giữ text và đẩy bản sao text lên Telegram nếu bật), tự động xóa vĩnh viễn sau 7–30 ngày.
            </p>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-ink-body">
                  Tự động chuyển vào Thùng rác sau
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {AUTO_DELETE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() =>
                        setAiRetention((prev) => ({ ...prev, autoDeleteHours: opt.value }))
                      }
                      className={cn(
                        'rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60',
                        aiRetention.autoDeleteHours === opt.value
                          ? 'border-primary/60 bg-primary/10 font-semibold text-primary'
                          : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-800 dark:bg-dark dark:text-gray-300',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-ink-body">
                  Giữ trong Thùng rác trước khi xóa vĩnh viễn
                </label>
                <div className="flex flex-wrap gap-2">
                  {TRASH_RETENTION_OPTIONS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() =>
                        setAiRetention((prev) => ({ ...prev, trashRetentionDays: days }))
                      }
                      className={cn(
                        'rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-60',
                        aiRetention.trashRetentionDays === days
                          ? 'border-primary/60 bg-primary/10 font-semibold text-primary'
                          : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-800 dark:bg-dark dark:text-gray-300',
                      )}
                    >
                      {days} ngày
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-canvas/60 px-4 py-3 dark:border-gray-800 dark:bg-dark/40">
              <div>
                <div className="text-xs font-semibold text-ink dark:text-gray-100">
                  Lưu bản sao text sang Telegram khi vào Thùng rác
                </div>
                <div className="text-[11px] text-ink-muted">
                  Tạo file `.txt` trên kênh Telegram Private để lưu trữ nhẹ trước khi hết hạn D1.
                </div>
              </div>
              <Switch
                checked={aiRetention.archiveToTelegram}
                disabled={!isAdmin}
                onCheckedChange={(checked) =>
                  setAiRetention((prev) => ({ ...prev, archiveToTelegram: checked }))
                }
                aria-label="Lưu trữ Telegram trước khi hết hạn D1"
              />
            </div>

            {isAdmin && (
              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleSaveRetention()}
                  disabled={savingRetention}
                  className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover disabled:opacity-60"
                >
                  {savingRetention && <Loader2 size={14} className="animate-spin" />}
                  Lưu chính sách dọn Chat AI
                </button>
              </div>
            )}
          </section>

          {/* Test AI prompt */}
          <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
            <h3 className="mb-2 font-serif text-[17px] font-medium text-ink dark:text-gray-100">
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
                className="flex-1 rounded-md border border-hairline bg-canvas px-3 py-2 text-sm outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
              />
              <button
                type="button"
                onClick={() => void handleTestAi()}
                disabled={testingAi || !canUseAi}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-60"
              >
                {testingAi ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                Thử AI
              </button>
            </div>
            {testOutput && (
              <div className="mt-3 whitespace-pre-wrap rounded-lg border border-hairline bg-canvas p-3 text-xs leading-relaxed text-ink dark:border-gray-800 dark:bg-dark dark:text-gray-200">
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
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-50 dark:text-gray-200 dark:hover:bg-dark"
                  >
                    <RefreshCw size={13} className="text-ink-muted" />
                    <span>Tải danh sách model</span>
                  </button>
                  {isAdmin && (
                    <>
                      <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800/80" />
                      <button
                        type="button"
                        onClick={() => {
                          setProviderCtxMenu(null)
                          if (info.id !== aiProvider) setLoadedModels([])
                          setAiProvider(info.id)
                          setAiModel(targetModel)
                          toast.success(`Đã chọn mặc định: ${info.title} (bấm Lưu để áp dụng)`)
                        }}
                        className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
                        className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-50 dark:text-gray-200 dark:hover:bg-dark"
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
                        className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
                          <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800/80" />
                          <button
                            type="button"
                            onClick={() => {
                              setProviderCtxMenu(null)
                              void handleClearProviderKey(info.id, info.title)
                            }}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-error transition hover:bg-error/10"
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
