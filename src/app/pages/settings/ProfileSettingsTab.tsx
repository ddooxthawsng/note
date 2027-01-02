import { useEffect, useState } from 'react'
import { Download, KeyRound, Lock, Moon, PanelLeft, RefreshCw, SlidersHorizontal, Sun } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useAuth } from '@/shared/hooks/useAuth'
import { useAppUpdateStore } from '@/shared/store/appUpdateStore'
import { useUiStore } from '@/shared/store/uiStore'
import { useAuthStore } from '@/shared/store/authStore'
import { useWorkspaceNavStore } from '@/shared/store/workspaceNavStore'
import { Badge, Button, Input, Switch } from '@/shared/ui'
import { compareSemver } from '@/shared/utils/semver'
import {
  changeEmailPassword,
  getAuthProviderInfo,
  updateDisplayName,
} from '@/shared/services/authService'

export default function ProfileSettingsTab() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const setUser = useAuthStore((s) => s.setUser)
  const {
    installedVersion,
    isAndroidApk,
    release,
    updateStatus,
    updatePercent,
    checkForUpdate,
    quickUpdate,
  } = useAppUpdateStore(
    useShallow((s) => ({
      installedVersion: s.installedVersion,
      isAndroidApk: s.isAndroidApk,
      release: s.release,
      updateStatus: s.status,
      updatePercent: s.percent,
      checkForUpdate: s.checkForUpdate,
      quickUpdate: s.quickUpdate,
    })),
  )
  const hasNewerApk = Boolean(release && compareSemver(release.tagName, installedVersion) > 0)
  const { theme, setTheme, sidebarCollapsed, setSidebarCollapsed } = useUiStore(
    useShallow((s) => ({
      theme: s.theme,
      setTheme: s.setTheme,
      sidebarCollapsed: s.sidebarCollapsed,
      setSidebarCollapsed: s.setSidebarCollapsed,
    })),
  )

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
    <div className="space-y-5">
      {user?.mustChangePassword && (
        <div className="rounded-xl border border-status-warn/30 bg-status-warn-soft p-4 text-sm text-status-warn">
          <strong className="font-semibold">Bắt buộc đổi mật khẩu:</strong> Bạn đang đăng nhập bằng mật khẩu tạm thời. Vui lòng đổi sang mật khẩu mới ở mục <em>Đổi mật khẩu</em> bên dưới để tiếp tục sử dụng toàn bộ công cụ.
        </div>
      )}

      <section className="rounded-xl border border-line bg-panel p-5">
        <h2 className="mb-4 text-[15px] font-semibold text-ink">Hồ sơ cá nhân</h2>
        <div className="mb-4 flex items-center gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-accent text-lg font-semibold text-accent-ink">
            {(user?.displayName || user?.email || '?').charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-ink">
              {providerInfo.email || user?.email}
            </div>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <Badge variant="success">
                <KeyRound size={11} /> Email &amp; Password
              </Badge>
              <Badge variant="primary" className="capitalize">
                {user?.role || 'user'}
              </Badge>
            </div>
          </div>
        </div>
        <label className="mb-1.5 block text-xs font-medium text-ink-body">Tên hiển thị</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="flex-1"
          />
          <Button
            type="button"
            variant="primary"
            onClick={() => void handleSaveProfile()}
            loading={savingProfile}
            disabled={!name.trim()}
          >
            {savingProfile ? 'Đang lưu…' : 'Lưu tên'}
          </Button>
        </div>
      </section>

      <section className="rounded-xl border border-line bg-panel p-5">
        <div className="mb-1.5 flex items-center gap-2">
          <Lock size={16} className="text-accent-text" />
          <h2 className="text-[15px] font-semibold text-ink">Đổi mật khẩu</h2>
        </div>
        <p className="mb-4 text-xs text-ink-muted">
          Bạn đăng nhập bằng {user?.email}. Nhập mật khẩu hiện tại để đổi mật khẩu mới.
        </p>
        <form onSubmit={handlePasswordSubmit} className="space-y-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-body">Mật khẩu hiện tại</label>
            <Input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-ink-body">Mật khẩu mới</label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Ít nhất 8 ký tự"
                autoComplete="new-password"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-ink-body">Xác nhận mật khẩu</label>
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Nhập lại mật khẩu"
                autoComplete="new-password"
              />
            </div>
          </div>
          <Button
            type="submit"
            variant="secondary"
            loading={savingPassword}
            disabled={!currentPassword || !newPassword || !confirmPassword}
          >
            {savingPassword ? 'Đang xử lý…' : 'Đổi mật khẩu'}
          </Button>
        </form>
      </section>

      <section className="rounded-xl border border-line bg-panel p-5">
        <h2 className="mb-3 text-[15px] font-semibold text-ink">Giao diện &amp; Điều hướng</h2>
        <div className="divide-y divide-line">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
            <div>
              <div className="text-sm font-medium text-ink">Chế độ màu</div>
              <div className="text-xs text-ink-muted">
                Swiss Precision — Cool Alabaster (Sáng) / Obsidian Slate (Tối)
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-line bg-subtle p-0.5">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={
                  theme === 'light'
                    ? 'inline-flex items-center gap-1.5 rounded-md bg-panel px-2.5 py-1 text-xs font-medium text-ink shadow-sm'
                    : 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink'
                }
              >
                <Sun size={13} />
                Sáng
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={
                  theme === 'dark'
                    ? 'inline-flex items-center gap-1.5 rounded-md bg-panel px-2.5 py-1 text-xs font-medium text-ink shadow-sm'
                    : 'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-ink-muted hover:text-ink'
                }
              >
                <Moon size={13} />
                Tối
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex items-start gap-2.5">
              <PanelLeft size={16} className="mt-0.5 shrink-0 text-ink-muted" />
              <div>
                <div className="text-sm font-medium text-ink">Thu gọn thanh menu trái</div>
                <div className="text-xs text-ink-muted">
                  Chuyển sang chế độ chỉ icon 56px (phím tắt <kbd className="rounded border border-line bg-subtle px-1 py-0.5 font-mono text-[10px]">[</kbd> hoặc <kbd className="rounded border border-line bg-subtle px-1 py-0.5 font-mono text-[10px]">Ctrl+B</kbd>).
                </div>
              </div>
            </div>
            <Switch
              checked={sidebarCollapsed}
              onCheckedChange={setSidebarCollapsed}
              aria-label="Thu gọn thanh menu trái"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0">
            <div>
              <div className="text-sm font-medium text-ink">Nhóm &amp; Ghim công cụ</div>
              <div className="text-xs text-ink-muted">
                Sắp xếp nhóm, ẩn/hiện công cụ và chọn lối tắt ghim trên thanh menu trái.
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => useWorkspaceNavStore.getState().openConfigModal()}
            >
              <SlidersHorizontal size={14} />
              Tùy chỉnh điều hướng
            </Button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-line bg-panel p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-ink">Ứng dụng &amp; Cập nhật nhanh</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="default" className="font-mono">v{installedVersion}</Badge>
            {release && (
              <Badge variant={hasNewerApk ? 'success' : 'info'}>
                {hasNewerApk ? `Bản mới ${release.tagName}` : `Mới nhất (${release.tagName})`}
              </Badge>
            )}
          </div>
        </div>
        <p className="mb-3 text-xs text-ink-muted">
          {isAndroidApk
            ? 'Tải bản APK mới nhất trực tiếp từ GitHub Releases và mở trình cài đặt Android ngay trong app.'
            : 'Kiểm tra bản cập nhật web mới nhất (Service Worker) hoặc mở trang tải Android APK.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
            onClick={() => void checkForUpdate(true)}
          >
            <RefreshCw size={14} className={updateStatus === 'checking' ? 'animate-spin' : ''} />
            Kiểm tra bản mới
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={updateStatus === 'downloading'}
            onClick={() => void quickUpdate({ force: isAndroidApk && !hasNewerApk, onOpenDownload: () => navigate('/download') })}
          >
            <Download size={14} />
            {updateStatus === 'downloading'
              ? `Đang tải ${updatePercent}%`
              : hasNewerApk
                ? `Cập nhật nhanh ${release?.tagName}`
                : 'Cập nhật nhanh ngay'}
          </Button>
        </div>
      </section>
    </div>
  )
}
