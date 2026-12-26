import { useState } from 'react'
import { AlertTriangle, HardDrive, Shield, Sparkles, User } from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { cn } from '@/shared/utils/cn'
import ProfileSettingsTab from './settings/ProfileSettingsTab'
import AiSettingsTab from './settings/AiSettingsTab'
import StorageTelegramSettingsTab from './settings/StorageTelegramSettingsTab'
import PermissionsSettingsTab from './settings/PermissionsSettingsTab'

type SettingsTab = 'profile' | 'ai' | 'storage' | 'permissions'

export default function SettingsPage() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile')

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof User; adminOnly?: boolean }> = [
    { id: 'profile', label: 'Hồ sơ & Giao diện', icon: User },
    { id: 'ai', label: 'AI & Nhà cung cấp', icon: Sparkles },
    { id: 'storage', label: 'Kho, Nén ảnh & Telegram', icon: HardDrive },
    { id: 'permissions', label: 'Phân quyền chức năng', icon: Shield, adminOnly: true },
  ]
  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin)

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

      {activeTab === 'profile' && <ProfileSettingsTab />}
      {activeTab === 'ai' && <AiSettingsTab />}
      {activeTab === 'storage' && <StorageTelegramSettingsTab />}
      {activeTab === 'permissions' && isAdmin && <PermissionsSettingsTab />}
    </div>
  )
}
