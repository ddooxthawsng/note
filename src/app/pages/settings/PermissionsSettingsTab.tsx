import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import {
  ALL_PERMISSIONS_TRUE,
  FEATURE_PERMISSION_META,
  VIEW_ONLY_PERMISSIONS,
  resolveUserPermissions,
  type FeaturePermissionKey,
  type UserPermissions,
} from '@/shared/utils/permissions'
import { cn } from '@/shared/utils/cn'

interface AdminUserRow {
  uid: string
  email: string | null
  displayName: string | null
  role: 'admin' | 'user'
  status: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
}

export default function PermissionsSettingsTab() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'

  // Tab 4: Granular Permissions (Admin only)
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [savingUid, setSavingUid] = useState<string | null>(null)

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
    void loadAdminUsers()
  }, [loadAdminUsers])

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


  return (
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
  )
}
