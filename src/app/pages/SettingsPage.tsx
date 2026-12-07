import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  Check,
  Eye,
  EyeOff,
  FlaskConical,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Sparkles,
  Square,
  Sun,
  Trash2,
  User,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuthStore } from '@/shared/store/authStore'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import {
  changeEmailPassword,
  getAuthProviderInfo,
  updateDisplayName,
} from '@/shared/services/authService'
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
import {
  ALL_PERMISSIONS_TRUE,
  FEATURE_PERMISSION_META,
  VIEW_ONLY_PERMISSIONS,
  hasFeaturePermission,
  resolveUserPermissions,
  type FeaturePermissionKey,
  type UserPermissions,
} from '@/shared/utils/permissions'
import { cn } from '@/shared/utils/cn'

type SettingsTab = 'profile' | 'ai' | 'storage' | 'permissions'
type StorageFormat = 'auto' | 'jpeg' | 'png' | 'webp'

interface StorageCompressionConfig {
  autoCompress: boolean
  quality: number
  maxDimension: 1280 | 1920 | 2560 | 3840
  format: StorageFormat
  telegramThresholdMb: number
}

interface AdminUserRow {
  uid: string
  email: string | null
  displayName: string | null
  role: 'admin' | 'user'
  status: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
}

const DEFAULT_STORAGE_CONFIG: StorageCompressionConfig = {
  autoCompress: true,
  quality: 82,
  maxDimension: 1920,
  format: 'webp',
  telegramThresholdMb: 5,
}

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

const MAX_DIMENSION_OPTIONS: Array<1280 | 1920 | 2560 | 3840> = [1280, 1920, 2560, 3840]
const FORMAT_OPTIONS: Array<{ value: StorageFormat; label: string }> = [
  { value: 'auto', label: 'Tự động (Auto)' },
  { value: 'webp', label: 'WebP (Nhẹ nhất)' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG (Không mất nét)' },
]

export default function SettingsPage() {
  const { user } = useAuth()
  const setUser = useAuthStore((s) => s.setUser)
  const { theme, toggleTheme } = useUiStore()
  const isAdmin = user?.role === 'admin'
  const canUseAi = hasFeaturePermission(user, 'ai')

  const [activeTab, setActiveTab] = useState<SettingsTab>('profile')

  // Tab 1: Profile & Appearance
  const [name, setName] = useState(user?.displayName ?? '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [providerInfo, setProviderInfo] = useState(() => getAuthProviderInfo())
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)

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

  // Tab 3: Storage & Squoosh & Telegram Bot Admin Config
  const [storageConfig, setStorageConfig] = useState<StorageCompressionConfig>(DEFAULT_STORAGE_CONFIG)
  const [loadingStorageConfig, setLoadingStorageConfig] = useState(false)
  const [savingStorageConfig, setSavingStorageConfig] = useState(false)
  const [tgConfig, setTgConfig] = useState<{
    configured: boolean
    source: 'secret' | 'db' | 'none'
    hasBotToken: boolean
    maskedToken: string
    chatId: string
    enabled: boolean
  }>({
    configured: false,
    source: 'none',
    hasBotToken: false,
    maskedToken: '',
    chatId: '',
    enabled: true,
  })
  const [tgBotTokenInput, setTgBotTokenInput] = useState('')
  const [tgShowToken, setTgShowToken] = useState(false)
  const [savingTg, setSavingTg] = useState(false)
  const [testingTg, setTestingTg] = useState(false)
  const [tgTestResult, setTgTestResult] = useState<string | null>(null)

  // Tab 4: Granular Permissions (Admin only)
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [savingUid, setSavingUid] = useState<string | null>(null)

  useEffect(() => {
    setName(user?.displayName ?? '')
    setProviderInfo(getAuthProviderInfo())
  }, [user])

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

  const loadStorageConfig = useCallback(async () => {
    if (!user) return
    setLoadingStorageConfig(true)
    try {
      const res = await apiRequest<{ data?: Partial<StorageCompressionConfig> | null }>('/api/config/storage')
      const d = res.data
      if (d) {
        const nextDim = MAX_DIMENSION_OPTIONS.includes(d.maxDimension as 1280 | 1920 | 2560 | 3840)
          ? (d.maxDimension as 1280 | 1920 | 2560 | 3840)
          : DEFAULT_STORAGE_CONFIG.maxDimension
        const nextFmt: StorageFormat =
          d.format === 'auto' || d.format === 'jpeg' || d.format === 'png' || d.format === 'webp'
            ? d.format
            : DEFAULT_STORAGE_CONFIG.format
        const rawQuality = typeof d.quality === 'number' ? d.quality : DEFAULT_STORAGE_CONFIG.quality
        const rawThreshold =
          typeof d.telegramThresholdMb === 'number' ? d.telegramThresholdMb : DEFAULT_STORAGE_CONFIG.telegramThresholdMb
        setStorageConfig({
          autoCompress: typeof d.autoCompress === 'boolean' ? d.autoCompress : DEFAULT_STORAGE_CONFIG.autoCompress,
          quality: Math.min(95, Math.max(30, Math.round(rawQuality))),
          maxDimension: nextDim,
          format: nextFmt,
          telegramThresholdMb: Math.min(25, Math.max(1, Math.round(rawThreshold))),
        })
      }
      if (isAdmin) {
        const tgRes = await apiRequest<{
          configured: boolean
          source: 'secret' | 'db' | 'none'
          hasBotToken: boolean
          maskedToken: string
          chatId: string
          enabled: boolean
        }>('/api/admin/telegram/config').catch(() => null)
        if (tgRes) {
          setTgConfig(tgRes)
        }
      }
    } catch {
      // Keep default Squoosh config
    } finally {
      setLoadingStorageConfig(false)
    }
  }, [isAdmin, user])

  const loadAdminUsers = useCallback(async () => {
    if (!isAdmin) return
    setLoadingUsers(true)
    try {
      const res = await apiRequest<{ users: AdminUserRow[] }>('/api/admin/users')
      setAdminUsers(res.users ?? [])
    } catch (err) {
      toast.error((err as Error).message || 'Không tải được danh sách người dùng')
    } finally {
      setLoadingUsers(false)
    }
  }, [isAdmin])

  useEffect(() => {
    void loadAiConfig()
    void loadStorageConfig()
  }, [loadAiConfig, loadStorageConfig])

  useEffect(() => {
    if (isAdmin && activeTab === 'permissions') {
      void loadAdminUsers()
    }
  }, [isAdmin, activeTab, loadAdminUsers])

  async function handleSaveProfile() {
    setSavingProfile(true)
    try {
      const updated = await updateDisplayName(name.trim())
      if (updated && user) setUser({ ...user, displayName: updated.displayName })
      toast.success('Đã cập nhật hồ sơ')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSavingProfile(false)
    }
  }

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!currentPassword) {
      toast.error('Vui lòng nhập mật khẩu hiện tại.')
      return
    }
    if (newPassword.length < 6) {
      toast.error('Mật khẩu mới phải có ít nhất 6 ký tự.')
      return
    }
    if (newPassword !== confirmPassword) {
      toast.error('Mật khẩu xác nhận không khớp.')
      return
    }
    setSavingPassword(true)
    try {
      await changeEmailPassword(currentPassword, newPassword)
      if (user) setUser({ ...user, mustChangePassword: false })
      toast.success('Đã đổi mật khẩu thành công!')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingPassword(false)
    }
  }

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

  async function handleRemoveFailedEnabled() {
    if (!isAdmin || quickPingRunning) return
    const kept = enabledModels.filter(
      (em) => modelTestResults[modelCompositeKey(em.provider, em.id)]?.ok !== false,
    )
    const removedCount = enabledModels.length - kept.length
    if (removedCount === 0) return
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

  async function handleLoadAllProviderModels() {
    setLoadingModels(true)
    try {
      const rawKey = aiProviderKeys[aiProvider]?.trim()
      const list = await fetchProviderModels(aiProvider, rawKey)
      setLoadedModels(list)
      toast.success(`Đã tải ${list.length} model từ ${aiProvider.toUpperCase()}`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải danh sách model.')
    } finally {
      setLoadingModels(false)
    }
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

  async function handleSaveStorageConfig() {
    if (!isAdmin) return
    setSavingStorageConfig(true)
    try {
      await apiRequest('/api/config/storage', {
        method: 'PUT',
        body: JSON.stringify(storageConfig),
      })
      notifyDataChanged('config:storage')
      toast.success('Đã lưu cấu hình nén ảnh Kho lưu trữ!')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingStorageConfig(false)
    }
  }

  async function handleSaveTelegramConfig() {
    if (!isAdmin) return
    setSavingTg(true)
    try {
      const saved = await apiRequest<{
        configured: boolean
        source: 'secret' | 'db' | 'none'
        hasBotToken: boolean
        maskedToken: string
        chatId: string
        enabled: boolean
      }>('/api/admin/telegram/config', {
        method: 'PUT',
        body: JSON.stringify({
          botToken: tgBotTokenInput.trim() || undefined,
          chatId: tgConfig.chatId.trim(),
          enabled: tgConfig.enabled,
        }),
      })
      setTgConfig(saved)
      setTgBotTokenInput('')
      notifyDataChanged('config:storage')
      toast.success('Đã lưu cấu hình Bot Telegram!')
    } catch (err) {
      toast.error((err as Error).message || 'Không lưu được cấu hình Bot Telegram.')
    } finally {
      setSavingTg(false)
    }
  }

  async function handleTestTelegramConfig() {
    if (!isAdmin) return
    setTestingTg(true)
    setTgTestResult(null)
    try {
      const res = await apiRequest<{
        ok: boolean
        botUsername: string
        botName: string
        chatTitle: string
        chatType: string
      }>('/api/admin/telegram/test', {
        method: 'POST',
        body: JSON.stringify({
          botToken: tgBotTokenInput.trim() || undefined,
          chatId: tgConfig.chatId.trim() || undefined,
        }),
      })
      const summary = `Kết nối thành công: Bot @${res.botUsername || res.botName} → ${res.chatType} "${res.chatTitle}".`
      setTgTestResult(summary)
      toast.success(summary)
    } catch (err) {
      const msg = (err as Error).message || 'Kiểm tra kết nối Bot Telegram thất bại.'
      setTgTestResult(`Lỗi: ${msg}`)
      toast.error(msg)
    } finally {
      setTestingTg(false)
    }
  }

  async function patchUserPermissions(
    targetUser: AdminUserRow,
    nextPermissions: UserPermissions,
    label: string,
  ) {
    if (targetUser.role === 'admin' || savingUid === targetUser.uid) return
    setSavingUid(targetUser.uid)
    try {
      const res = await apiRequest<{ user?: AdminUserRow }>(
        `/api/admin/users/${encodeURIComponent(targetUser.uid)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            permissions: nextPermissions,
            canUpload: nextPermissions.storageUpload,
          }),
        },
      )
      setAdminUsers((prev) =>
        prev.map((u) =>
          u.uid === targetUser.uid
            ? (res.user ?? { ...u, permissions: nextPermissions, canUpload: nextPermissions.storageUpload })
            : u,
        ),
      )
      notifyDataChanged('users:approved')
      toast.success(label)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingUid(null)
    }
  }

  async function handleToggleMatrixPermission(targetUser: AdminUserRow, key: FeaturePermissionKey) {
    if (targetUser.role === 'admin') return
    const current = resolveUserPermissions(targetUser)
    const nextValue = !current[key]
    const nextPermissions: UserPermissions = {
      ...current,
      [key]: nextValue,
    }
    const meta = FEATURE_PERMISSION_META.find((m) => m.key === key)
    await patchUserPermissions(
      targetUser,
      nextPermissions,
      `${nextValue ? 'Đã bật' : 'Đã tắt'} ${meta?.label ?? key} cho ${targetUser.displayName || targetUser.email || targetUser.uid}`,
    )
  }

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof User; adminOnly?: boolean }> = [
    { id: 'profile', label: 'Hồ sơ & Giao diện', icon: User },
    { id: 'ai', label: 'AI & Nhà cung cấp', icon: Sparkles },
    { id: 'storage', label: 'Kho, Nén ảnh & Telegram', icon: HardDrive },
    { id: 'permissions', label: 'Phân quyền chức năng', icon: Shield, adminOnly: true },
  ]
  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin)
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
    <div className="w-full min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8 animate-fade-in-up">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-serif font-normal text-ink dark:text-gray-100 tracking-tight">Settings</h1>
          <p className="mt-1 text-xs sm:text-sm text-ink-muted">
            Quản lý tài khoản, nhà cung cấp AI đa nền tảng, cấu hình Telegram Fallback (&gt;X MB), nén ảnh và phân quyền hệ thống.
          </p>
        </div>
      </div>

      {user?.mustChangePassword && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Bạn đang dùng mật khẩu mặc định — hãy đổi mật khẩu mới</p>
            <p className="mt-0.5 text-xs opacity-90">
              Vui lòng nhập mật khẩu hiện tại và đặt mật khẩu mới trong mục Hồ sơ &amp; Giao diện để bảo vệ tài khoản.
            </p>
          </div>
        </div>
      )}

      {/* Navigation Tabs — flex-wrap so labels never clip */}
      <div className="mb-6 flex flex-wrap gap-1.5 rounded-xl border border-hairline bg-canvas-card/70 p-1.5 backdrop-blur-md dark:border-gray-800 dark:bg-dark-elevated/70">
        {visibleTabs.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={cn(
                'inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition',
                active
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-ink-body hover:bg-canvas dark:text-gray-300 dark:hover:bg-dark',
              )}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          )
        })}
      </div>

      {/* Tab 1: Hồ sơ & Giao diện */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
            <h2 className="mb-4 font-serif text-[19px] font-medium text-ink dark:text-gray-100">Hồ sơ cá nhân</h2>
            <div className="mb-4 flex items-center gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary text-xl font-serif font-medium text-white shadow-sm">
                {(user?.displayName || user?.email || '?').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-ink dark:text-gray-200">
                  {providerInfo.email || user?.email}
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                    <KeyRound size={12} /> Email &amp; Password
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary capitalize">
                    {user?.role || 'user'}
                  </span>
                </div>
              </div>
            </div>
            <label className="mb-1 block text-sm font-medium text-ink-body">Tên hiển thị</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="flex-1 rounded-md border border-hairline bg-canvas px-3 py-2 outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
              />
              <button
                type="button"
                onClick={() => void handleSaveProfile()}
                disabled={savingProfile || !name.trim()}
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-60"
              >
                {savingProfile ? 'Đang lưu…' : 'Lưu tên'}
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
            <div className="mb-2 flex items-center gap-2">
              <Lock size={18} className="text-primary" />
              <h2 className="font-serif text-[19px] font-medium text-ink dark:text-gray-100">Đổi mật khẩu Email</h2>
            </div>
            <p className="mb-4 text-xs text-ink-muted">
              Bạn đăng nhập bằng {user?.email}. Nhập mật khẩu hiện tại để đổi mật khẩu mới.
            </p>
            <form onSubmit={handlePasswordSubmit} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-body">Mật khẩu hiện tại</label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="w-full rounded-md border border-hairline bg-canvas px-3 py-2 text-sm outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-body">Mật khẩu mới</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Ít nhất 6 ký tự"
                    autoComplete="new-password"
                    className="w-full rounded-md border border-hairline bg-canvas px-3 py-2 text-sm outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-body">Xác nhận mật khẩu</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu"
                    autoComplete="new-password"
                    className="w-full rounded-md border border-hairline bg-canvas px-3 py-2 text-sm outline-none focus:border-primary dark:border-gray-800 dark:bg-dark text-ink dark:text-gray-200"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingPassword || !currentPassword || !newPassword || !confirmPassword}
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-60"
              >
                {savingPassword ? 'Đang xử lý…' : 'Đổi mật khẩu'}
              </button>
            </form>
          </section>

          <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
            <h2 className="mb-3 font-serif text-[19px] font-medium text-ink dark:text-gray-100">Giao diện</h2>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex items-center gap-3 rounded-md border border-hairline bg-canvas px-4 py-2.5 text-sm transition hover:bg-canvas-soft dark:border-gray-800 dark:bg-dark dark:hover:bg-dark-elevated text-ink-body dark:text-gray-300"
            >
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
              {theme === 'dark' ? 'Chuyển sang giao diện Sáng (Light)' : 'Chuyển sang giao diện Tối (Dark)'}
            </button>
          </section>
        </div>
      )}

      {/* Tab 2: AI & Nhà cung cấp */}
      {activeTab === 'ai' && (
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
                      return (
                        <button
                          key={info.id}
                          type="button"
                          onClick={() => {
                            setAiProvider(info.id)
                            setLoadedModels([])
                            if (!isModelLikelyForProvider(info.id, aiModel)) {
                              setAiModel(PROVIDER_DEFAULT_MODELS[info.id][0])
                            }
                          }}
                          className={cn(
                            'rounded-xl border p-3 text-left transition',
                            selected
                              ? 'border-primary bg-primary/10 shadow-sm'
                              : 'border-hairline bg-canvas/70 hover:border-primary/40 dark:border-gray-800 dark:bg-dark/60',
                          )}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold text-ink dark:text-gray-100">{info.title}</span>
                            {info.needsKey && hasSavedKey && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-500">
                                Có Key
                              </span>
                            )}
                          </div>
                          <div className="mt-1 inline-block rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            {info.badge}
                          </div>
                          <p className="mt-1.5 text-[11px] leading-snug text-ink-muted">{info.desc}</p>
                        </button>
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
                            <select
                              aria-label="Số model tối đa mỗi lượt ping"
                              value={quickPingLimit}
                              disabled={quickPingRunning}
                              onChange={(e) => setQuickPingLimit(Number(e.target.value))}
                              className="rounded-lg border border-hairline bg-canvas px-2 py-1 text-xs text-ink outline-none focus:border-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                            >
                              <option value={10}>Ping 10</option>
                              <option value={20}>Ping 20</option>
                              <option value={40}>Ping 40</option>
                              <option value={0}>Ping tất cả</option>
                            </select>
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
                                className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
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
                                    'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                                    inChat
                                      ? 'bg-primary text-white hover:bg-primary-hover'
                                      : 'border border-primary/40 bg-primary/10 text-primary hover:bg-primary hover:text-white',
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
                            ? 'border-primary bg-primary text-white'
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
                            'inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold transition disabled:opacity-50',
                            isModelEnabled(aiProvider, aiModel)
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : 'border border-primary/50 bg-primary/10 text-primary hover:bg-primary hover:text-white',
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
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2 dark:border-gray-800 dark:bg-dark"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary">
                                  {em.provider}
                                </span>
                                <span className="break-all font-mono text-xs font-semibold text-ink dark:text-gray-100">
                                  {em.id}
                                </span>
                                {em.free && (
                                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-500">
                                    FREE
                                  </span>
                                )}
                                {isDefault && (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-300">
                                    Mặc định
                                  </span>
                                )}
                                {res && (
                                  <span
                                    title={res.error || res.reply || ''}
                                    className={cn(
                                      'max-w-[220px] truncate rounded px-1.5 py-0.5 text-[10px] font-semibold',
                                      res.ok
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-error/15 text-error',
                                    )}
                                  >
                                    {res.ok ? `✓ OK (${res.latencyMs}ms)` : `✕ ${res.error || 'Lỗi'}`}
                                  </span>
                                )}
                              </div>
                            </div>

                            {isAdmin && (
                              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleTestSingleModel(em.provider, em.id)}
                                  disabled={isTesting}
                                  className="inline-flex items-center gap-1 rounded-md border border-hairline px-2 py-1 text-[11px] font-medium text-ink-body hover:border-primary hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:text-gray-300"
                                >
                                  {isTesting ? <Loader2 size={11} className="animate-spin" /> : <FlaskConical size={11} />}
                                  <span>Test</span>
                                </button>
                                {!isDefault && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAiProvider(em.provider)
                                      setAiModel(em.id)
                                    }}
                                    className="rounded-md border border-hairline px-2 py-1 text-[11px] text-ink-muted hover:border-primary hover:text-primary dark:border-gray-700"
                                  >
                                    Đặt mặc định
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => toggleEnabledModel(em)}
                                  className="inline-flex items-center gap-1 rounded-md border border-error/30 px-2 py-1 text-[11px] text-error hover:bg-error/10"
                                  title="Bỏ khỏi Chat"
                                >
                                  <Trash2 size={11} />
                                  <span>Gỡ</span>
                                </button>
                              </div>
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
                          ? 'border-primary bg-primary text-white'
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
                          ? 'border-primary bg-primary text-white'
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
              <button
                type="button"
                disabled={!isAdmin}
                onClick={() =>
                  setAiRetention((prev) => ({ ...prev, archiveToTelegram: !prev.archiveToTelegram }))
                }
                className={cn(
                  'inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-60',
                  aiRetention.archiveToTelegram
                    ? 'bg-primary justify-end'
                    : 'bg-gray-300 dark:bg-gray-700 justify-start',
                )}
              >
                <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
              </button>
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
        </div>
      )}

      {/* Tab 3: Kho & Nén ảnh (Squoosh) */}
      {activeTab === 'storage' && (
        <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ImageIcon size={19} className="text-primary" />
              <h2 className="font-serif text-[19px] font-medium text-ink dark:text-gray-100">
                Nén ảnh Squoosh &amp; Kho lưu trữ
              </h2>
            </div>
            <Link
              to="/tools/storage?tab=settings"
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-800 dark:bg-dark dark:text-gray-300"
            >
              Mở cài đặt Kho
              <ArrowUpRight size={14} />
            </Link>
          </div>

          <p className="mb-5 text-xs text-ink-muted">
            Cấu hình tự động nén và giảm kích thước ảnh trước khi tải lên Kho lưu trữ để tiết kiệm dung lượng Cloudflare R2/D1.
          </p>

          {loadingStorageConfig ? (
            <div className="flex items-center gap-2 py-4 text-xs text-ink-muted">
              <Loader2 size={14} className="animate-spin" /> Đang tải cấu hình nén ảnh...
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-xl border border-hairline bg-canvas/70 px-4 py-3 dark:border-gray-800 dark:bg-dark/50">
                <div>
                  <div className="text-sm font-medium text-ink dark:text-gray-100">
                    Tự động nén ảnh khi Upload (autoCompress)
                  </div>
                  <div className="text-xs text-ink-muted">
                    Tự động tối ưu ảnh trên trình duyệt trước khi gửi lên server.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!isAdmin}
                  onClick={() =>
                    setStorageConfig((prev) => ({ ...prev, autoCompress: !prev.autoCompress }))
                  }
                  className={cn(
                    'inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-60',
                    storageConfig.autoCompress
                      ? 'bg-primary justify-end'
                      : 'bg-gray-300 dark:bg-gray-700 justify-start',
                  )}
                >
                  <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
                </button>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-ink-body">
                  <span>Chất lượng nén (Quality: 30 – 95)</span>
                  <span className="font-mono font-semibold text-primary">{storageConfig.quality}%</span>
                </div>
                <input
                  type="range"
                  min={30}
                  max={95}
                  step={1}
                  disabled={!isAdmin}
                  value={storageConfig.quality}
                  onChange={(e) =>
                    setStorageConfig((prev) => ({
                      ...prev,
                      quality: Math.min(95, Math.max(30, Number(e.target.value) || 82)),
                    }))
                  }
                  className="w-full accent-primary disabled:opacity-60"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-ink-body">
                    Chiều rộng/cao tối đa (maxDimension)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {MAX_DIMENSION_OPTIONS.map((dim) => (
                      <button
                        key={dim}
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => setStorageConfig((prev) => ({ ...prev, maxDimension: dim }))}
                        className={cn(
                          'rounded-lg border px-3 py-2 text-xs font-mono font-medium transition disabled:opacity-60',
                          storageConfig.maxDimension === dim
                            ? 'border-primary bg-primary text-white'
                            : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-800 dark:bg-dark dark:text-gray-300',
                        )}
                      >
                        {dim}px
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-ink-body">
                    Định dạng đầu ra (format)
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {FORMAT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={!isAdmin}
                        onClick={() => setStorageConfig((prev) => ({ ...prev, format: opt.value }))}
                        className={cn(
                          'rounded-lg border px-3 py-2 text-xs font-medium transition disabled:opacity-60',
                          storageConfig.format === opt.value
                            ? 'border-primary bg-primary text-white'
                            : 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-800 dark:bg-dark dark:text-gray-300',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Telegram >X MB Fallback Config */}
              <div className="rounded-xl border border-hairline bg-canvas/60 p-4 dark:border-gray-800 dark:bg-dark/40">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-ink dark:text-gray-100">
                      Ngưỡng chuyển lưu Telegram Private Channel (Fallback)
                    </div>
                    <div className="text-xs text-ink-muted">
                      Tệp &le; ngưỡng này lưu trực tiếp D1/R2; tệp lớn hơn tự động cắt chunk 15 MB lưu an toàn qua Telegram Worker proxy.
                    </div>
                  </div>
                  <span className="rounded-full bg-primary/15 px-3 py-1 font-mono text-xs font-bold text-primary">
                    &gt; {storageConfig.telegramThresholdMb} MB
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={25}
                  step={1}
                  disabled={!isAdmin}
                  value={storageConfig.telegramThresholdMb}
                  onChange={(e) =>
                    setStorageConfig((prev) => ({
                      ...prev,
                      telegramThresholdMb: Math.min(25, Math.max(1, Number(e.target.value) || 5)),
                    }))
                  }
                  className="w-full accent-primary disabled:opacity-60"
                />
                <div className="mt-1 flex justify-between text-[10px] text-ink-muted">
                  <span>1 MB</span>
                  <span>5 MB (Khuyến nghị)</span>
                  <span>15 MB</span>
                  <span>25 MB</span>
                </div>
              </div>

              {isAdmin ? (
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveStorageConfig()}
                    disabled={savingStorageConfig}
                    className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover active:scale-95 disabled:opacity-60"
                  >
                    {savingStorageConfig && <Loader2 size={14} className="animate-spin" />}
                    Lưu cấu hình Kho &amp; Telegram
                  </button>
                </div>
              ) : (
                <p className="text-xs text-ink-muted">
                  Chỉ Admin mới có thể thay đổi cấu hình nén ảnh mặc định của hệ thống.
                </p>
              )}

              {/* Admin Telegram Bot Token & Channel Config */}
              {isAdmin && (
                <div className="rounded-xl border border-hairline bg-canvas/70 p-4 dark:border-gray-800 dark:bg-dark/50">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                        <Bot size={16} />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-ink dark:text-gray-100">
                          Cấu hình Telegram Bot &amp; Private Channel (Admin)
                        </h3>
                        <p className="text-xs text-ink-muted">
                          Dùng để lưu file &gt; {storageConfig.telegramThresholdMb} MB và sao lưu bản text thùng rác Chat AI.
                        </p>
                      </div>
                    </div>
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                        tgConfig.configured
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                      )}
                    >
                      {tgConfig.configured
                        ? tgConfig.source === 'secret'
                          ? 'Đang dùng Worker Secret'
                          : 'Đã bật (Admin UI)'
                        : 'Chưa cấu hình'}
                    </span>
                  </div>

                  {tgConfig.source === 'secret' && (
                    <div className="mt-3 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-[11px] text-ink dark:text-gray-200">
                      Worker đang có biến môi trường secret <code>TELEGRAM_BOT_TOKEN</code> &amp; <code>TELEGRAM_CHAT_ID</code> (ưu tiên cao nhất). Bạn vẫn có thể lưu dự phòng tại đây hoặc test kết nối ngay.
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-between rounded-lg border border-hairline bg-canvas-card px-3 py-2 dark:border-gray-800 dark:bg-dark-elevated">
                    <span className="text-xs font-medium text-ink dark:text-gray-100">
                      Kích hoạt Telegram Bot fallback &amp; backup
                    </span>
                    <button
                      type="button"
                      onClick={() => setTgConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
                      className={cn(
                        'inline-flex h-5 w-10 items-center rounded-full p-0.5 transition-colors',
                        tgConfig.enabled ? 'bg-primary justify-end' : 'bg-gray-300 dark:bg-gray-700 justify-start',
                      )}
                    >
                      <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                    </button>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-ink-body dark:text-gray-300">
                        Telegram Bot Token (@BotFather)
                      </label>
                      <div className="relative">
                        <input
                          type={tgShowToken ? 'text' : 'password'}
                          value={tgBotTokenInput}
                          onChange={(e) => setTgBotTokenInput(e.target.value)}
                          placeholder={
                            tgConfig.hasBotToken
                              ? `Đã lưu (${tgConfig.maskedToken}) — để trống nếu giữ nguyên`
                              : '123456789:ABCdefGHI...'
                          }
                          className="w-full rounded-md border border-hairline bg-canvas py-2 pl-3 pr-9 text-xs font-mono text-ink outline-none focus:border-primary dark:border-gray-800 dark:bg-dark dark:text-gray-100"
                        />
                        <button
                          type="button"
                          onClick={() => setTgShowToken((v) => !v)}
                          className="absolute right-2 top-2 text-ink-muted hover:text-ink"
                          aria-label="Hiện hoặc ẩn Bot Token"
                        >
                          {tgShowToken ? <EyeOff size={15} /> : <Eye size={15} />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-ink-body dark:text-gray-300">
                        Telegram Private Channel / Chat ID
                      </label>
                      <input
                        type="text"
                        value={tgConfig.chatId}
                        onChange={(e) => setTgConfig((prev) => ({ ...prev, chatId: e.target.value }))}
                        placeholder="-100xxxxxxxxxx"
                        className="w-full rounded-md border border-hairline bg-canvas px-3 py-2 text-xs font-mono text-ink outline-none focus:border-primary dark:border-gray-800 dark:bg-dark dark:text-gray-100"
                      />
                    </div>
                  </div>

                  <p className="mt-2 text-[11px] text-ink-muted leading-relaxed">
                    Cách lấy nhanh: Tạo bot qua <strong>@BotFather</strong> → tạo Private Channel → thêm Bot làm <strong>Admin</strong> (quyền Post &amp; Delete Messages) → gửi 1 tin nhắn trong channel rồi forward cho <strong>@userinfobot</strong> để lấy ID dạng <code>-100...</code>.
                  </p>

                  {tgTestResult && (
                    <div
                      className={cn(
                        'mt-2.5 rounded-lg border px-3 py-2 text-xs',
                        tgTestResult.startsWith('Lỗi:')
                          ? 'border-error/40 bg-error/10 text-error'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                      )}
                    >
                      {tgTestResult}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={testingTg}
                      onClick={() => void handleTestTelegramConfig()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas px-3.5 py-2 text-xs font-medium text-ink transition hover:border-primary/50 disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    >
                      {testingTg ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                      Kiểm tra kết nối Bot
                    </button>
                    <button
                      type="button"
                      disabled={savingTg}
                      onClick={() => void handleSaveTelegramConfig()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-60"
                    >
                      {savingTg && <Loader2 size={13} className="animate-spin" />}
                      Lưu cấu hình Bot Telegram
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Tab 4: Phân quyền chức năng (Admin only) */}
      {activeTab === 'permissions' && isAdmin && (
        <section className="rounded-xl border border-hairline bg-canvas-card/85 backdrop-blur-md p-5 dark:border-gray-800 dark:bg-dark-elevated/85">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-[19px] font-medium text-ink dark:text-gray-100">
                Ma trận phân quyền chức năng
              </h2>
              <p className="text-xs text-ink-muted">
                Bật/tắt {FEATURE_PERMISSION_META.length} quyền chi tiết (bao gồm AI Code Editor, Ranking Model, Telegram Fallback &gt;X MB) cho từng tài khoản. Tài khoản Admin luôn có toàn quyền.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAdminUsers()}
              className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-ink-body transition hover:bg-canvas-soft dark:border-gray-800 dark:bg-dark dark:text-gray-300"
            >
              <RefreshCw size={13} className={loadingUsers ? 'animate-spin' : ''} />
              Làm mới
            </button>
          </div>

          {loadingUsers ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="animate-spin text-primary" size={26} />
            </div>
          ) : adminUsers.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-muted">Chưa có người dùng nào.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-hairline dark:border-gray-800">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-hairline bg-canvas-soft/60 text-[11px] font-semibold uppercase tracking-wider text-ink-muted dark:border-gray-800 dark:bg-dark/40">
                    <th className="px-3 py-3">Tài khoản</th>
                    {FEATURE_PERMISSION_META.map((meta) => (
                      <th key={meta.key} className="px-2 py-3 text-center" title={meta.description}>
                        {meta.label}
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right">Nhanh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline dark:divide-gray-800">
                  {adminUsers.map((u) => {
                    const resolved = resolveUserPermissions(u)
                    const isUserAdmin = u.role === 'admin'
                    const isSaving = savingUid === u.uid
                    return (
                      <tr key={u.uid} className="hover:bg-canvas-soft/30 dark:hover:bg-dark/20">
                        <td className="px-3 py-3">
                          <div className="font-semibold text-ink dark:text-gray-100">
                            {u.displayName || 'Unnamed'}
                            {isUserAdmin && (
                              <span className="ml-1.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                                Admin
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-ink-muted">{u.email}</div>
                        </td>
                        {FEATURE_PERMISSION_META.map((meta) => {
                          const enabled = resolved[meta.key]
                          return (
                            <td key={meta.key} className="px-2 py-3 text-center">
                              <button
                                type="button"
                                disabled={isUserAdmin || isSaving}
                                onClick={() => void handleToggleMatrixPermission(u, meta.key)}
                                title={`${meta.label}: ${enabled ? 'Đang bật' : 'Đang tắt'}`}
                                className={cn(
                                  'inline-flex h-5 w-9 items-center rounded-full p-0.5 transition-colors disabled:opacity-50',
                                  enabled
                                    ? 'bg-primary justify-end'
                                    : 'bg-gray-300 dark:bg-gray-700 justify-start',
                                )}
                              >
                                <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                              </button>
                            </td>
                          )
                        })}
                        <td className="px-3 py-3 text-right">
                          {isUserAdmin ? (
                            <span className="text-[11px] text-ink-muted">Full</span>
                          ) : isSaving ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-primary">
                              <Loader2 size={12} className="animate-spin" /> Lưu...
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  void patchUserPermissions(
                                    u,
                                    { ...ALL_PERMISSIONS_TRUE },
                                    `Đã bật tất cả quyền cho ${u.displayName || u.email || u.uid}`,
                                  )
                                }
                                className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-400"
                              >
                                Bật tất cả
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void patchUserPermissions(
                                    u,
                                    { ...VIEW_ONLY_PERMISSIONS },
                                    `Đã đặt chế độ Chỉ xem cho ${u.displayName || u.email || u.uid}`,
                                  )
                                }
                                className="rounded border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-800 dark:bg-dark dark:text-gray-300"
                              >
                                Chỉ xem
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
