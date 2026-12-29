import { useEffect, useMemo, useState } from 'react'
import { CalendarDays, Check, KeyRound, Lock, Moon, SlidersHorizontal, Sparkles, Sun } from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuthStore } from '@/shared/store/authStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import {
  SEASONAL_THEMES,
  SEASONAL_THEME_ORDER,
  getNextSeasonTransition,
  resolveSeasonForDate,
  type SeasonalIntensity,
} from '@/shared/theme/seasonalTheme'
import { Switch } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  changeEmailPassword,
  getAuthProviderInfo,
  updateDisplayName,
} from '@/shared/services/authService'

export default function ProfileSettingsTab() {
  const { user } = useAuth()
  const setUser = useAuthStore((s) => s.setUser)
  const {
    theme,
    toggleTheme,
    seasonalConfig,
    seasonalMode,
    activeSeason,
    seasonalEffects,
    setSeasonalMode,
    setSeasonalEffects,
    setSeasonalIntensity,
    openSeasonalModal,
  } = useUiStore(
    useShallow((s) => ({
      theme: s.theme,
      toggleTheme: s.toggleTheme,
      seasonalConfig: s.seasonalConfig,
      seasonalMode: s.seasonalMode,
      activeSeason: s.activeSeason,
      seasonalEffects: s.seasonalEffects,
      setSeasonalMode: s.setSeasonalMode,
      setSeasonalEffects: s.setSeasonalEffects,
      setSeasonalIntensity: s.setSeasonalIntensity,
      openSeasonalModal: s.openSeasonalModal,
    })),
  )
  const activeSeasonMeta = SEASONAL_THEMES[activeSeason]
  const calendarSeasonId = useMemo(
    () => resolveSeasonForDate(undefined, seasonalConfig.customEvents),
    [seasonalConfig.customEvents],
  )
  const calendarSeasonMeta = SEASONAL_THEMES[calendarSeasonId]
  const nextTransition = useMemo(
    () => getNextSeasonTransition(undefined, seasonalConfig.customEvents),
    [seasonalConfig.customEvents],
  )

  // Tab 1: Profile & Appearance
  const [name, setName] = useState(user?.displayName ?? '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [providerInfo, setProviderInfo] = useState(() => getAuthProviderInfo())
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)

  useEffect(() => {
    setName(user?.displayName ?? '')
    setProviderInfo(getAuthProviderInfo())
  }, [user])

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
    if (newPassword.length < 8) {
      toast.error('Mật khẩu mới phải có ít nhất 8 ký tự.')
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

  return (
        <div className="space-y-6">
          {user?.mustChangePassword && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
              <strong className="font-semibold">Bắt buộc đổi mật khẩu:</strong> Bạn đang đăng nhập bằng mật khẩu tạm thời. Vui lòng đổi sang mật khẩu mới ở mục <em>Đổi mật khẩu Email</em> bên dưới để tiếp tục sử dụng toàn bộ công cụ.
            </div>
          )}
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
                    placeholder="Ít nhất 8 ký tự"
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
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={toggleTheme}
                className="flex items-center gap-3 rounded-md border border-hairline bg-canvas px-4 py-2.5 text-sm transition hover:bg-canvas-soft dark:border-gray-800 dark:bg-dark dark:hover:bg-dark-elevated text-ink-body dark:text-gray-300"
              >
                {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
                {theme === 'dark' ? 'Chuyển sang giao diện Sáng (Light)' : 'Chuyển sang giao diện Tối (Dark)'}
              </button>
              <button
                type="button"
                onClick={() => useWorkspaceNavStore.getState().openConfigModal()}
                className="flex items-center gap-2.5 rounded-md border border-primary/35 bg-primary/10 px-4 py-2.5 text-sm font-medium text-primary transition hover:bg-primary/20"
              >
                <SlidersHorizontal size={17} />
                Tùy chỉnh Dashboard &amp; Thanh menu
              </button>
            </div>

            <div className="mt-5 border-t border-hairline/80 pt-5 dark:border-gray-800">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Sparkles size={16} className="text-primary" />
                    <h3 className="font-sans text-sm font-semibold text-ink dark:text-gray-100">
                      Chủ đề theo lịch các mùa &amp; lễ hội
                    </h3>
                    <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: activeSeasonMeta.swatchHex }}
                      />
                      Đang bật: {activeSeasonMeta.label}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    Tự động đổi màu chủ đạo, ánh sáng nền 3D và hiệu ứng rơi theo ngày dương &amp; âm lịch Việt Nam.
                    Chuyển tiếp sắp tới: <strong>{SEASONAL_THEMES[nextTransition.season].label}</strong>{' '}
                    ({nextTransition.date.toLocaleDateString('vi-VN')} · còn {nextTransition.daysUntil} ngày).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openSeasonalModal}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20"
                  >
                    <SlidersHorizontal size={13} />
                    Mở Studio Chủ Đề
                  </button>
                  <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-300">
                    <Switch
                      checked={seasonalEffects}
                      onCheckedChange={setSeasonalEffects}
                      aria-label="Hiệu ứng rơi theo mùa"
                    />
                    <span>Hiệu ứng rơi</span>
                  </label>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSeasonalMode('auto')}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition',
                    seasonalMode === 'auto'
                      ? 'border-primary bg-primary text-white shadow-sm'
                      : 'border-hairline bg-canvas text-ink-body hover:border-primary/50 dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                  )}
                >
                  <CalendarDays size={14} />
                  <span>Tự động theo lịch ({calendarSeasonMeta.shortLabel})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSeasonalMode('default')}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition',
                    seasonalMode === 'default'
                      ? 'border-primary bg-primary text-white shadow-sm'
                      : 'border-hairline bg-canvas text-ink-body hover:border-primary/50 dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                  )}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: SEASONAL_THEMES.default.swatchHex }}
                  />
                  <span>Mặc định (Tắt mùa)</span>
                </button>
                <div className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas p-1 dark:border-gray-700 dark:bg-dark">
                  {(
                    [
                      ['off', 'Tắt'],
                      ['subtle', 'Nhẹ'],
                      ['balanced', 'Cân bằng'],
                      ['festive', 'Lễ hội'],
                    ] as Array<[SeasonalIntensity, string]>
                  ).map(([lvl, label]) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setSeasonalIntensity(lvl)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
                        seasonalConfig.intensity === lvl
                          ? 'bg-primary text-white'
                          : 'text-ink-muted hover:text-ink dark:text-gray-300',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {SEASONAL_THEME_ORDER.map((id) => {
                  const meta = SEASONAL_THEMES[id]
                  const isManual = seasonalMode === id
                  const isCurrentActive = activeSeason === id
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSeasonalMode(id)}
                      className={cn(
                        'flex flex-col gap-1.5 rounded-xl border p-3 text-left transition',
                        isManual || (seasonalMode === 'auto' && isCurrentActive)
                          ? 'border-primary bg-primary/10 shadow-sm'
                          : 'border-hairline bg-canvas/70 hover:border-primary/40 dark:border-gray-800 dark:bg-dark/70',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="h-3.5 w-3.5 rounded-full ring-1 ring-black/10"
                            style={{ backgroundColor: meta.swatchHex }}
                          />
                          <span
                            className="h-2.5 w-2.5 rounded-full ring-1 ring-black/10"
                            style={{ backgroundColor: meta.secondaryHex }}
                          />
                        </div>
                        {(isManual || (seasonalMode === 'auto' && isCurrentActive)) && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                            <Check size={10} />
                            {isManual ? 'Đang chọn' : 'Theo lịch'}
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-ink dark:text-gray-100">
                        {meta.label}
                      </div>
                      <div className="text-[11px] leading-snug text-ink-muted">
                        {meta.description}
                      </div>
                      <div className="text-[10px] font-mono text-ink-muted">
                        {meta.scheduleLabel}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </section>
        </div>
  )
}
