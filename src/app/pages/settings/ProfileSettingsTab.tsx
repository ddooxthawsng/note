import { useEffect, useState } from 'react'
import { KeyRound, Lock, Moon, Sun } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuthStore } from '@/shared/store/authStore'
import {
  changeEmailPassword,
  getAuthProviderInfo,
  updateDisplayName,
} from '@/shared/services/authService'

export default function ProfileSettingsTab() {
  const { user } = useAuth()
  const setUser = useAuthStore((s) => s.setUser)
  const { theme, toggleTheme } = useUiStore()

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
  )
}
