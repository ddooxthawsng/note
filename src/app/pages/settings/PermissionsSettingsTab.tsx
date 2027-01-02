import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import { Switch } from '@/shared/ui'
import {
  ALL_PERMISSIONS_TRUE,
  FEATURE_PERMISSION_META,
  VIEW_ONLY_PERMISSIONS,
  isStaffAdmin,
  isSuperAdmin,
  canEditPermission,
  permissionPatch,
  resolveUserPermissions,
  type FeaturePermissionKey,
  type UserPermissions,
  type UserRole,
} from '@/shared/utils/permissions'

interface AdminUserRow {
  uid: string
  email: string | null
  displayName: string | null
  role: UserRole
  status: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
}

export default function PermissionsSettingsTab() {
  const { user } = useAuth()
  const isStaff = isStaffAdmin(user)

  // Tab 4: Granular Permissions (Staff: Admin & Sub Admin)
  const [adminUsers, setAdminUsers] = useState<AdminUserRow[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [savingUid, setSavingUid] = useState<string | null>(null)

  const loadAdminUsers = useCallback(async () => {
    if (!isStaff) return
    setLoadingUsers(true)
    try {
      const res = await apiRequest<{ users: AdminUserRow[] }>('/api/admin/users')
      setAdminUsers(res.users ?? [])
    } catch (err) {
      toast.error((err as Error).message || 'Không tải được danh sách người dùng')
    } finally {
      setLoadingUsers(false)
    }
  }, [isStaff])

  useEffect(() => {
    void loadAdminUsers()
  }, [loadAdminUsers])

  async function patchUserPermissions(
    targetUser: AdminUserRow,
    changes: Partial<UserPermissions>,
    label: string,
  ) {
    const permissions = permissionPatch(user, targetUser, changes)
    if (!Object.keys(permissions).length || savingUid === targetUser.uid) return
    const nextPermissions = { ...resolveUserPermissions(targetUser), ...permissions }
    setSavingUid(targetUser.uid)
    try {
      const res = await apiRequest<{ user?: AdminUserRow }>(
        `/api/admin/users/${encodeURIComponent(targetUser.uid)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ permissions }),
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
    const nextValue = !resolveUserPermissions(targetUser)[key]
    const meta = FEATURE_PERMISSION_META.find((m) => m.key === key)
    await patchUserPermissions(
      targetUser,
      { [key]: nextValue },
      `${nextValue ? 'Đã bật' : 'Đã tắt'} ${meta?.label ?? key} cho ${targetUser.displayName || targetUser.email || targetUser.uid}`,
    )
  }


  return (
        <section className="min-w-0 overflow-hidden rounded-xl border border-line bg-panel p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[19px] font-medium text-ink">
                Ma trận phân quyền chức năng
              </h2>
              <p className="text-xs text-ink-muted">
                Chỉ Admin được cấp hoặc thu hồi Agent Workspace. Sub Admin có sẵn {FEATURE_PERMISSION_META.length - 1} quyền còn lại.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAdminUsers()}
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-ground px-3 py-1.5 text-xs font-medium text-ink-body transition hover:bg-rail"
            >
              <RefreshCw size={13} className={loadingUsers ? 'animate-spin' : ''} />
              Làm mới
            </button>
          </div>

          {loadingUsers ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="animate-spin text-accent-text" size={26} />
            </div>
          ) : adminUsers.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-muted">Chưa có người dùng nào.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table className="w-full min-w-[1080px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line bg-rail text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    <th className="sticky left-0 z-10 whitespace-nowrap bg-rail px-3 py-3">Tài khoản</th>
                    {FEATURE_PERMISSION_META.map((meta) => (
                      <th key={meta.key} className="whitespace-nowrap px-2.5 py-3 text-center" title={meta.description}>
                        {meta.label}
                      </th>
                    ))}
                    <th className="whitespace-nowrap px-3 py-3 text-right">Nhanh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line ">
                  {adminUsers.map((u) => {
                    const resolved = resolveUserPermissions(u)
                    const isUserStaff = isStaffAdmin(u)
                    const isSaving = savingUid === u.uid
                    return (
                      <tr key={u.uid} className="hover:bg-rail">
                        <td className="sticky left-0 z-10 bg-panel px-3 py-3">
                          <div className="font-semibold text-ink">
                            {u.displayName || 'Unnamed'}
                            {u.role === 'admin' && (
                              <span className="ml-1.5 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-text">
                                Admin
                              </span>
                            )}
                            {u.role === 'sub_admin' && (
                              <span className="ml-1.5 rounded-full bg-brass-soft px-1.5 py-0.5 text-[10px] font-semibold text-brass">
                                Sub Admin
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-ink-muted">{u.email}</div>
                        </td>
                        {FEATURE_PERMISSION_META.map((meta) => {
                          const enabled = resolved[meta.key]
                          return (
                            <td key={meta.key} className="px-2 py-3 text-center">
                              <Switch
                                checked={enabled}
                                disabled={isSaving || !canEditPermission(user, u, meta.key)}
                                onCheckedChange={() => void handleToggleMatrixPermission(u, meta.key)}
                                aria-label={`${meta.label}: ${enabled ? 'Đang bật' : 'Đang tắt'}`}
                                title={`${meta.label}: ${enabled ? 'Đang bật' : 'Đang tắt'}`}
                              />
                            </td>
                          )
                        })}
                        <td className="px-3 py-3 text-right">
                          {isUserStaff ? (
                            <span className="text-[11px] text-ink-muted">{isSuperAdmin(u) ? 'Toàn quyền' : 'Theo vai trò'}</span>
                          ) : isSaving ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-accent-text">
                              <Loader2 size={12} className="animate-spin" /> Lưu...
                            </span>
                          ) : (
                            <div className="inline-flex items-center gap-1 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  void patchUserPermissions(
                                    u,
                                    { ...ALL_PERMISSIONS_TRUE },
                                    `Đã bật tất cả quyền cho ${u.displayName || u.email || u.uid}`,
                                  )
                                }
                                className="whitespace-nowrap rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-400"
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
                                className="whitespace-nowrap rounded border border-line bg-ground px-2 py-1 text-[11px] font-medium text-ink-body transition hover:bg-panel"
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
