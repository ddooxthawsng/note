import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, BarChart3, HardDrive, Shield, Sparkles, Terminal, User, Users } from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { Skeleton, Tabs, TabsList, TabsTrigger } from '@/shared/ui'
import { hasFeaturePermission, isStaffAdmin, isSuperAdmin } from '@/shared/utils/permissions'
import {
  loadCloudflareMonitorPage,
  loadUserManagementPage,
} from '@/app/navigation/routePrefetch'
import ProfileSettingsTab from './settings/ProfileSettingsTab'
import AiSettingsTab from './settings/AiSettingsTab'
import StorageTelegramSettingsTab from './settings/StorageTelegramSettingsTab'
import PermissionsSettingsTab from './settings/PermissionsSettingsTab'

const LocalAgentSettingsTab = lazy(() => import('./settings/LocalAgentSettingsTab'))
const UserManagementTab = lazy(loadUserManagementPage)
const CloudflareMonitorTab = lazy(loadCloudflareMonitorPage)

type SettingsTab =
  | 'profile'
  | 'ai'
  | 'storage'
  | 'agent'
  | 'users'
  | 'permissions'
  | 'cloudflare'

function isSettingsTab(value: string | null): value is SettingsTab {
  return (
    value === 'profile' ||
    value === 'ai' ||
    value === 'storage' ||
    value === 'agent' ||
    value === 'users' ||
    value === 'permissions' ||
    value === 'cloudflare'
  )
}

export default function SettingsPage() {
  const { user } = useAuth()
  const isSuper = isSuperAdmin(user)
  const isStaff = isStaffAdmin(user)
  const canUseAgent =
    isStaff || hasFeaturePermission(user, 'buildTool') || hasFeaturePermission(user, 'ai')
  const [searchParams, setSearchParams] = useSearchParams()

  const visibleTabs = useMemo(() => {
    const tabs: Array<{
      id: SettingsTab
      label: string
      icon: typeof User
      visible: boolean
    }> = [
      { id: 'profile', label: 'Hồ sơ & Giao diện', icon: User, visible: true },
      { id: 'ai', label: 'AI & Nhà cung cấp', icon: Sparkles, visible: true },
      { id: 'storage', label: 'Kho, Nén ảnh & Telegram', icon: HardDrive, visible: true },
      { id: 'agent', label: 'Local Agent & PC', icon: Terminal, visible: canUseAgent },
      { id: 'users', label: 'Quản lý Users', icon: Users, visible: isStaff },
      { id: 'permissions', label: 'Phân quyền chức năng', icon: Shield, visible: isStaff },
      { id: 'cloudflare', label: 'Cloudflare Monitor', icon: BarChart3, visible: isSuper },
    ]
    return tabs.filter((t) => t.visible)
  }, [canUseAgent, isStaff, isSuper])

  const resolveTabFromParam = (raw: string | null): SettingsTab => {
    if (isSettingsTab(raw) && visibleTabs.some((t) => t.id === raw)) return raw
    return 'profile'
  }

  const [activeTab, setActiveTab] = useState<SettingsTab>(() =>
    resolveTabFromParam(searchParams.get('tab')),
  )

  useEffect(() => {
    const raw = searchParams.get('tab')
    if (!raw) {
      setActiveTab('profile')
      return
    }
    if (isSettingsTab(raw) && visibleTabs.some((t) => t.id === raw)) {
      setActiveTab(raw)
    } else {
      setActiveTab((prev) => (visibleTabs.some((t) => t.id === prev) ? prev : 'profile'))
    }
  }, [searchParams, visibleTabs])

  const handleSelectTab = (tab: SettingsTab) => {
    setActiveTab(tab)
    const next = new URLSearchParams(searchParams)
    if (tab === 'profile') next.delete('tab')
    else next.set('tab', tab)
    setSearchParams(next, { replace: true })
  }

  return (
    <div className="w-full min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-normal text-ink">Settings</h1>
          <p className="mt-1 text-[13px] text-ink-muted">
            {isSuper
              ? 'Quản lý tài khoản, nhà cung cấp AI đa nền tảng, cấu hình Telegram Fallback (>X MB), nén ảnh, Local Agent & PC, Quản lý Users, phân quyền và Cloudflare Monitor.'
              : isStaff
                ? 'Quản lý tài khoản, nhà cung cấp AI, cấu hình lưu trữ, Local Agent & PC, Quản lý Users và phân quyền.'
                : 'Quản lý tài khoản, giao diện, nhà cung cấp AI, lưu trữ và Local Agent & PC.'}
          </p>
        </div>
      </div>

      {user?.mustChangePassword && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-status-warn/30 bg-status-warn-soft px-4 py-3 text-sm text-status-warn">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Bạn đang dùng mật khẩu mặc định — hãy đổi mật khẩu mới</p>
            <p className="mt-0.5 text-xs opacity-90">
              Vui lòng nhập mật khẩu hiện tại và đặt mật khẩu mới trong mục Hồ sơ &amp; Giao diện để bảo vệ tài khoản.
            </p>
          </div>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={(v) => handleSelectTab(v as SettingsTab)} className="mb-6">
        <TabsList layoutId="settings-tabs" activeValue={activeTab} className="flex-wrap">
          {visibleTabs.map(({ id, label, icon: Icon }) => (
            <TabsTrigger key={id} value={id} className="px-3 py-1.5 text-xs sm:text-[13px]">
              <Icon size={14} />
              <span>{label}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {activeTab === 'profile' && <ProfileSettingsTab />}
      {activeTab === 'ai' && <AiSettingsTab />}
      {activeTab === 'storage' && <StorageTelegramSettingsTab />}
      {activeTab === 'agent' && canUseAgent && (
        <Suspense
          fallback={
            <div className="space-y-3 rounded-xl border border-line bg-panel p-6">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          }
        >
          <LocalAgentSettingsTab />
        </Suspense>
      )}
      {activeTab === 'users' && isStaff && (
        <Suspense
          fallback={
            <div className="space-y-3 rounded-xl border border-line bg-panel p-6">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          }
        >
          <UserManagementTab />
        </Suspense>
      )}
      {activeTab === 'permissions' && isStaff && <PermissionsSettingsTab />}
      {activeTab === 'cloudflare' && isSuper && (
        <Suspense
          fallback={
            <div className="space-y-3 rounded-xl border border-line bg-panel p-6">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          }
        >
          <CloudflareMonitorTab />
        </Suspense>
      )}
    </div>
  )
}
