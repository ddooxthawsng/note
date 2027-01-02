import { Fragment, useCallback, useEffect, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
  User,
  Users,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import CustomSelect, { type SelectOption } from '@/shared/components/CustomSelect'
import { Switch } from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import { PRIMARY_ADMIN_EMAIL } from '@/shared/services/authService'
import {
  ALL_PERMISSIONS_TRUE,
  FEATURE_PERMISSION_META,
  VIEW_ONLY_PERMISSIONS,
  canAssignRoles,
  canManageTargetUser,
  isStaffAdmin,
  canEditPermission,
  permissionPatch,
  resolveUserPermissions,
  type FeaturePermissionKey,
  type UserPermissions,
  type UserRole,
} from '@/shared/utils/permissions'
import { cn } from '@/shared/utils/cn'

interface UserProfileDoc {
  uid: string
  email: string | null
  displayName: string | null
  role: UserRole
  status: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
  mustChangePassword?: boolean
  createdAt: number
}

const ROLE_OPTIONS: SelectOption[] = [
  { value: 'user', label: 'User' },
  { value: 'sub_admin', label: 'Sub Admin' },
  { value: 'admin', label: 'Admin' },
]

function renderRoleBadge(role: UserRole) {
  if (role === 'admin') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-2.5 py-1 text-xs font-semibold text-accent-text">
        <Shield size={12} />
        Admin
      </span>
    )
  }
  if (role === 'sub_admin') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-brass-soft px-2.5 py-1 text-xs font-semibold text-brass">
        <Shield size={12} />
        Sub Admin
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-2.5 py-1 text-xs font-medium text-ink-body">
      <User size={12} className="text-ink-muted" />
      User
    </span>
  )
}

export default function UserManagementPage() {
  const { user: currentUser } = useAuth()
  const allowRoleChanges = canAssignRoles(currentUser)
  const [users, setUsers] = useState<UserProfileDoc[]>([])
  const [loading, setLoading] = useState(true)
  const [expandedUid, setExpandedUid] = useState<string | null>(null)
  const [savingUid, setSavingUid] = useState<string | null>(null)

  const loadUsers = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true)
    try {
      const res = await apiRequest<{ users: UserProfileDoc[] }>('/api/admin/users')
      setUsers(res.users ?? [])
    } catch (error) {
      console.error('Error fetching users:', error)
      toast.error((error as Error).message || 'Failed to load users list.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadUsers(true)
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadUsers(false)
      }
    }, 300_000)
    return () => clearInterval(timer)
  }, [loadUsers])

  async function handleUpdateStatus(uid: string, status: 'approved' | 'rejected') {
    try {
      const res = await apiRequest<{ user: UserProfileDoc }>(`/api/admin/users/${encodeURIComponent(uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      if (res.user) {
        setUsers((prev) => prev.map((u) => (u.uid === uid ? res.user : u)))
      }
      notifyDataChanged('users:approved')
      toast.success(`User status updated to ${status}`)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function handleChangeRole(targetUser: UserProfileDoc, newRole: UserRole) {
    if (!allowRoleChanges || targetUser.role === newRole) return
    const label = newRole === 'admin' ? 'Admin' : newRole === 'sub_admin' ? 'Sub Admin' : 'User'
    const confirm = await confirmDialog(
      'Change Role',
      `Are you sure you want to change ${targetUser.displayName || targetUser.email || targetUser.uid}'s role to ${label}?`,
      'Change',
    )
    if (!confirm) return

    try {
      const res = await apiRequest<{ user: UserProfileDoc }>(`/api/admin/users/${encodeURIComponent(targetUser.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: newRole }),
      })
      if (res.user) {
        setUsers((prev) => prev.map((u) => (u.uid === targetUser.uid ? res.user : u)))
      }
      notifyDataChanged('users:approved')
      toast.success(`User role updated to ${label}`)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function handleResetPassword(uid: string, email: string | null) {
    const confirm = await confirmDialog(
      'Reset Password',
      `Generate a new random temporary password for ${email || 'this user'} and revoke their active sessions?`,
      'Reset PW',
    )
    if (!confirm) return

    try {
      const res = await apiRequest<{ user: UserProfileDoc; temporaryPassword?: string }>(
        `/api/admin/users/${encodeURIComponent(uid)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ resetPassword: true }),
        },
      )
      if (res.user) {
        setUsers((prev) => prev.map((u) => (u.uid === uid ? res.user : u)))
      }
      if (res.temporaryPassword) {
        try {
          await navigator.clipboard.writeText(res.temporaryPassword)
          toast.success(
            `Mật khẩu tạm của ${email || uid}: ${res.temporaryPassword} (đã copy vào clipboard)`,
            { duration: 15000 },
          )
        } catch {
          toast.success(`Mật khẩu tạm của ${email || uid}: ${res.temporaryPassword}`, {
            duration: 15000,
          })
        }
      } else {
        toast.success(`Password reset for ${email || uid}`)
      }
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function patchUserPermissions(
    targetUser: UserProfileDoc,
    changes: Partial<UserPermissions>,
    successMessage: string,
  ) {
    const permissions = permissionPatch(currentUser, targetUser, changes)
    if (!Object.keys(permissions).length || savingUid === targetUser.uid) return
    const nextPermissions = { ...resolveUserPermissions(targetUser), ...permissions }
    setSavingUid(targetUser.uid)
    const nextCanUpload = nextPermissions.storageUpload
    try {
      const res = await apiRequest<{ user?: UserProfileDoc }>(
        `/api/admin/users/${encodeURIComponent(targetUser.uid)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ permissions }),
        },
      )
      setUsers((prev) =>
        prev.map((u) =>
          u.uid === targetUser.uid
            ? (res.user ?? { ...u, permissions: nextPermissions, canUpload: nextCanUpload })
            : u,
        ),
      )
      notifyDataChanged('users:approved')
      toast.success(successMessage)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSavingUid(null)
    }
  }

  async function handleTogglePermission(targetUser: UserProfileDoc, key: FeaturePermissionKey) {
    const nextValue = !resolveUserPermissions(targetUser)[key]
    const meta = FEATURE_PERMISSION_META.find((item) => item.key === key)
    const targetName = targetUser.displayName || targetUser.email || targetUser.uid
    await patchUserPermissions(
      targetUser,
      { [key]: nextValue },
      `${nextValue ? 'Đã bật' : 'Đã tắt'} quyền ${meta?.label ?? key} cho ${targetName}`,
    )
  }

  async function handleDeleteUser(uid: string, email: string | null) {
    const confirm = await confirmDialog(
      'Delete User Profile',
      `Are you sure you want to delete profile for ${email || 'this user'}? This will remove their account from the database.`,
      'Delete',
    )
    if (!confirm) return

    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(uid)}`, {
        method: 'DELETE',
      })
      setUsers((prev) => prev.filter((u) => u.uid !== uid))
      notifyDataChanged('users:approved')
      toast.success('User deleted successfully')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-[19px] font-medium text-ink">
            <Users size={18} className="text-accent-text" /> Quản lý Users
          </h2>
          <p className="text-xs text-ink-muted">
            Phê duyệt tài khoản, đặt lại mật khẩu và phân quyền chi tiết từng chức năng cho người dùng.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadUsers(true)}
          className="inline-flex items-center justify-center gap-2 rounded-md border border-line bg-ground px-3 py-2 text-sm font-medium text-ink-body transition hover:bg-panel"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-line bg-panel shadow-sm">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="animate-spin text-accent-text" size={32} />
          </div>
        ) : users.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center text-ink-muted">
            <Users size={48} className="mb-2 opacity-30" />
            <p>No users registered yet.</p>
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm text-ink-body">
              <thead>
                <tr className="border-b border-line bg-rail text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  <th className="sticky left-0 z-10 bg-rail px-4 py-4 sm:px-6">User</th>
                  <th className="px-4 sm:px-6 py-4">Email</th>
                  <th className="px-4 sm:px-6 py-4">Role</th>
                  <th className="px-4 sm:px-6 py-4">Status</th>
                  <th className="px-4 sm:px-6 py-4">Quyền chức năng</th>
                  <th className="px-4 sm:px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line ">
                {users.map((u) => {
                  const isPrimaryAdmin = u.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL
                  const isTargetStaff = isStaffAdmin(u)
                  const canEditPermissions = !isTargetStaff || canEditPermission(currentUser, u, 'agentWorkspace')
                  const canManageTarget = !isPrimaryAdmin && canManageTargetUser(currentUser, u)
                  const resolved = resolveUserPermissions(u)
                  const enabledCount = FEATURE_PERMISSION_META.filter((m) => resolved[m.key]).length
                  const isExpanded = expandedUid === u.uid
                  const isSaving = savingUid === u.uid

                  return (
                    <Fragment key={u.uid}>
                      <tr className="hover:bg-rail transition-colors">
                        <td className="sticky left-0 z-10 bg-panel px-4 py-4 font-semibold text-ink sm:px-6">
                          {u.displayName || 'Unnamed User'}
                          {isPrimaryAdmin && (
                            <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
                              Root Admin
                            </span>
                          )}
                          {u.mustChangePassword && (
                            <span className="ml-2 inline-block whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              Default PW
                            </span>
                          )}
                        </td>
                        <td className="px-4 sm:px-6 py-4 font-mono text-xs">{u.email}</td>
                        <td className="px-4 sm:px-6 py-4">
                          {allowRoleChanges && !isPrimaryAdmin ? (
                            <div className="w-32">
                              <CustomSelect
                                value={u.role}
                                options={ROLE_OPTIONS}
                                size="sm"
                                ariaLabel={`Role for ${u.displayName || u.email || u.uid}`}
                                onChange={(next) => void handleChangeRole(u, next as UserRole)}
                              />
                            </div>
                          ) : (
                            renderRoleBadge(u.role)
                          )}
                        </td>
                        <td className="px-4 sm:px-6 py-4">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                              u.status === 'approved'
                                ? 'bg-status-ok/15 text-status-ok'
                                : u.status === 'rejected'
                                  ? 'bg-status-err/15 text-status-err'
                                  : 'bg-accent/10 text-accent-text animate-pulse'
                            }`}
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 sm:px-6 py-4">
                          {isTargetStaff ? (
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold',
                                u.role === 'sub_admin'
                                  ? 'bg-brass-soft text-brass'
                                  : 'bg-accent/15 text-accent-text',
                              )}
                            >
                              <Shield size={12} /> {Object.values(resolved).filter(Boolean).length}/{FEATURE_PERMISSION_META.length} quyền
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSaving || !canManageTarget}
                                onClick={() => void handleTogglePermission(u, 'storageUpload')}
                                title="Bấm nhanh để bật/tắt quyền Upload Kho"
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold transition disabled:opacity-60',
                                  resolved.storageUpload
                                    ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-400'
                                    : 'bg-rail text-ink-muted hover:bg-rail',
                                )}
                              >
                                <UploadCloud size={12} />
                                {resolved.storageUpload ? 'Upload' : 'Chỉ xem'}
                              </button>
                              <button
                                type="button"
                                disabled={isSaving || !canManageTarget}
                                onClick={() => void handleTogglePermission(u, 'windowsSync')}
                                title="Bấm nhanh để bật/tắt Đồng bộ Windows"
                                className={cn(
                                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-60',
                                  resolved.windowsSync
                                    ? 'bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-400'
                                    : 'bg-rail text-ink-muted/70 hover:text-ink-muted dark:text-gray-500',
                                )}
                              >
                                WinSync
                              </button>
                              <button
                                type="button"
                                disabled={isSaving || !canManageTarget}
                                onClick={() => void handleTogglePermission(u, 'ai')}
                                title="Bấm nhanh để bật/tắt Trợ lý AI"
                                className={cn(
                                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-60',
                                  resolved.ai
                                    ? 'bg-violet-500/15 text-violet-700 hover:bg-violet-500/25 dark:text-violet-400'
                                    : 'bg-rail text-ink-muted/70 hover:text-ink-muted dark:text-gray-500',
                                )}
                              >
                                AI
                              </button>
                              <button
                                type="button"
                                disabled={!canManageTarget}
                                onClick={() => setExpandedUid(isExpanded ? null : u.uid)}
                                className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[11px] font-medium text-ink-body transition hover:border-accent/50 hover:text-accent-text disabled:opacity-60"
                              >
                                {enabledCount}/{FEATURE_PERMISSION_META.length}
                                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-4 sm:px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {canManageTarget && u.status !== 'approved' && (
                              <button
                                onClick={() => void handleUpdateStatus(u.uid, 'approved')}
                                title="Approve"
                                className="rounded p-1.5 text-status-ok hover:bg-status-ok/10 transition active:scale-90"
                              >
                                <Check size={16} />
                              </button>
                            )}
                            {canManageTarget && u.status !== 'rejected' && (
                              <button
                                onClick={() => void handleUpdateStatus(u.uid, 'rejected')}
                                title="Reject"
                                className="rounded p-1.5 text-status-err hover:bg-status-err/10 transition active:scale-90"
                              >
                                <X size={16} />
                              </button>
                            )}
                            {canManageTarget && canEditPermissions && (
                              <button
                                type="button"
                                onClick={() => setExpandedUid(isExpanded ? null : u.uid)}
                                title={`Phân quyền chi tiết ${FEATURE_PERMISSION_META.length} tính năng`}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition',
                                  isExpanded
                                    ? 'border-accent bg-accent/10 text-accent-text'
                                    : 'border-line text-ink-body hover:border-accent/50 hover:text-accent-text',
                                )}
                              >
                                <SlidersHorizontal size={13} />
                                Quyền
                              </button>
                            )}
                            {canManageTarget && (
                              <button
                                onClick={() => void handleResetPassword(u.uid, u.email)}
                                title="Reset password (random temporary password)"
                                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border border-line px-2 py-1 text-xs font-medium text-ink-body transition hover:border-amber-500/50 hover:bg-amber-500/10 hover:text-amber-600 dark:hover:text-amber-400"
                              >
                                <KeyRound size={13} />
                                Reset PW
                              </button>
                            )}
                            {canManageTarget && (
                              <>
                                <span className="h-4 w-px bg-line dark:bg-gray-800" />
                                <button
                                  onClick={() => void handleDeleteUser(u.uid, u.email)}
                                  title="Delete Profile"
                                  className="rounded p-1.5 text-ink-muted hover:bg-status-err/10 hover:text-status-err transition active:scale-90"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </>
                            )}
                            {!canManageTarget && !isPrimaryAdmin && (
                              <span className="text-[11px] text-ink-muted">Chỉ xem</span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {canManageTarget && canEditPermissions && isExpanded && (
                        <tr className="bg-rail">
                          <td colSpan={6} className="px-4 sm:px-6 py-4">
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs font-semibold text-ink">
                                Phân quyền chi tiết cho {u.displayName || u.email}
                                {isSaving && (
                                  <span className="ml-2 inline-flex items-center gap-1 text-accent-text">
                                    <Loader2 size={12} className="animate-spin" /> Đang lưu...
                                  </span>
                                )}
                              </div>
                              {!isTargetStaff && <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() =>
                                    void patchUserPermissions(
                                      u,
                                      { ...ALL_PERMISSIONS_TRUE },
                                      `Đã bật toàn bộ quyền cho ${u.displayName || u.email || u.uid}`,
                                    )
                                  }
                                  className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-400"
                                >
                                  Bật tất cả
                                </button>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() =>
                                    void patchUserPermissions(
                                      u,
                                      { ...VIEW_ONLY_PERMISSIONS },
                                      `Đã chuyển ${u.displayName || u.email || u.uid} sang chế độ Chỉ xem`,
                                    )
                                  }
                                  className="rounded-md border border-line bg-ground px-2.5 py-1 text-xs font-medium text-ink-body transition hover:bg-panel disabled:opacity-50"
                                >
                                  Chỉ xem
                                </button>
                              </div>}
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                              {FEATURE_PERMISSION_META.map((item) => {
                                const enabled = resolved[item.key]
                                return (
                                  <div
                                    key={item.key}
                                    className={cn(
                                      'flex items-start justify-between gap-2 rounded-lg border p-2.5 text-left transition',
                                      isSaving && 'opacity-60',
                                      enabled
                                        ? 'border-accent/40 bg-accent/5'
                                        : 'border-line bg-ground opacity-75 hover:opacity-100',
                                    )}
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-ink">
                                        {item.label}
                                      </div>
                                      <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                                        {item.description}
                                      </div>
                                    </div>
                                    <Switch
                                      checked={enabled}
                                      disabled={isSaving || !canEditPermission(currentUser, u, item.key)}
                                      onCheckedChange={() => void handleTogglePermission(u, item.key)}
                                      aria-label={`${item.label} cho ${u.displayName || u.email || u.uid}`}
                                      className="mt-0.5 shrink-0"
                                    />
                                  </div>
                                )
                              })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
