import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUpRight,
  Bot,
  Check,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import { cn } from '@/shared/utils/cn'

type StorageFormat = 'auto' | 'jpeg' | 'png' | 'webp'

interface StorageCompressionConfig {
  autoCompress: boolean
  quality: number
  maxDimension: 1280 | 1920 | 2560 | 3840
  format: StorageFormat
  telegramThresholdMb: number
}

const DEFAULT_STORAGE_CONFIG: StorageCompressionConfig = {
  autoCompress: true,
  quality: 82,
  maxDimension: 1920,
  format: 'webp',
  telegramThresholdMb: 5,
}

const MAX_DIMENSION_OPTIONS: Array<1280 | 1920 | 2560 | 3840> = [1280, 1920, 2560, 3840]
const FORMAT_OPTIONS: Array<{ value: StorageFormat; label: string }> = [
  { value: 'auto', label: 'Tự động (Auto)' },
  { value: 'webp', label: 'WebP (Nhẹ nhất)' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG (Không mất nét)' },
]

export default function StorageTelegramSettingsTab() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'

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

  useEffect(() => {
    void loadStorageConfig()
  }, [loadStorageConfig])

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

  return (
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
  )
}
