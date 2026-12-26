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
import { apiRequest } from '@/shared/lib/apiClient'
import { notifyDataChanged } from '@/shared/lib/localCache'
import { confirmDialog } from '@/shared/utils/dialog'
import { PRIMARY_ADMIN_EMAIL } from '@/shared/services/authService'
import {
  ALL_PERMISSIONS_TRUE,
  FEATURE_PERMISSION_META,
  VIEW_ONLY_PERMISSIONS,
  resolveUserPermissions,
  type FeaturePermissionKey,
  type UserPermissions,
} from '@/shared/utils/permissions'
import { cn } from '@/shared/utils/cn'

interface UserProfileDoc {
  uid: string
  email: string | null
  displayName: string | null
  role: 'admin' | 'user'
  status: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
  mustChangePassword?: boolean
  createdAt: number
}

export default function UserManagementPage() {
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

  async function handleToggleRole(uid: string, currentRole: 'admin' | 'user') {
    const newRole = currentRole === 'admin' ? 'user' : 'admin'
    const confirm = await confirmDialog(
      'Change Role',
      `Are you sure you want to change this user's role to ${newRole}?`,
      'Change',
    )
    if (!confirm) return

    try {
      const res = await apiRequest<{ user: UserProfileDoc }>(`/api/admin/users/${encodeURIComponent(uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: newRole }),
      })
      if (res.user) {
        setUsers((prev) => prev.map((u) => (u.uid === uid ? res.user : u)))
      }
      notifyDataChanged('users:approved')
      toast.success(`User role updated to ${newRole}`)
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
    nextPermissions: UserPermissions,
    successMessage: string,
  ) {
    if (targetUser.role === 'admin' || savingUid === targetUser.uid) return
    setSavingUid(targetUser.uid)
    const nextCanUpload = nextPermissions.storageUpload
    try {
      const res = await apiRequest<{ user?: UserProfileDoc }>(
        `/api/admin/users/${encodeURIComponent(targetUser.uid)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            permissions: nextPermissions,
            canUpload: nextCanUpload,
          }),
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
    if (targetUser.role === 'admin') return
    const current = resolveUserPermissions(targetUser)
    const nextValue = !current[key]
    const nextPermissions: UserPermissions = {
      ...current,
      [key]: nextValue,
    }
    const meta = FEATURE_PERMISSION_META.find((item) => item.key === key)
    const targetName = targetUser.displayName || targetUser.email || targetUser.uid
    await patchUserPermissions(
      targetUser,
      nextPermissions,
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
    <div className="w-full p-3 sm:p-6 flex flex-col min-h-0 flex-1 overflow-hidden animate-fade-in-up">
      <div className="mb-6 flex shrink-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-3xl font-serif font-normal text-ink dark:text-gray-100 tracking-tight">
            <Users size={28} className="text-primary" /> User Management
          </h1>
          <p className="text-sm text-ink-muted">
            Phê duyệt tài khoản, đặt lại mật khẩu và phân quyền chi tiết từng chức năng cho người dùng.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadUsers(true)}
          className="inline-flex items-center justify-center gap-2 rounded-md border border-hairline bg-canvas px-3 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-800 dark:bg-dark-soft dark:text-gray-200 dark:hover:bg-dark-elevated"
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-hairline bg-canvas-card dark:border-gray-800 dark:bg-dark-elevated shadow-sm">
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <Loader2 className="animate-spin text-primary" size={32} />
          </div>
        ) : users.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center text-ink-muted">
            <Users size={48} className="mb-2 opacity-30" />
            <p>No users registered yet.</p>
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-sm text-ink-body dark:text-gray-300">
              <thead>
                <tr className="border-b border-hairline bg-canvas-soft/50 dark:border-gray-800 dark:bg-dark/20 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  <th className="px-4 sm:px-6 py-4">User</th>
                  <th className="px-4 sm:px-6 py-4">Email</th>
                  <th className="px-4 sm:px-6 py-4">Role</th>
                  <th className="px-4 sm:px-6 py-4">Status</th>
                  <th className="px-4 sm:px-6 py-4">Quyền chức năng</th>
                  <th className="px-4 sm:px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline dark:divide-gray-800">
                {users.map((u) => {
                  const isPrimaryAdmin = u.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL
                  const resolved = resolveUserPermissions(u)
                  const enabledCount = FEATURE_PERMISSION_META.filter((m) => resolved[m.key]).length
                  const isExpanded = expandedUid === u.uid
                  const isSaving = savingUid === u.uid

                  return (
                    <Fragment key={u.uid}>
                      <tr className="hover:bg-canvas-soft/30 dark:hover:bg-dark/10 transition-colors">
                        <td className="px-4 sm:px-6 py-4 font-semibold text-ink dark:text-gray-100">
                          {u.displayName || 'Unnamed User'}
                          {isPrimaryAdmin && (
                            <span className="ml-2 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              Root Admin
                            </span>
                          )}
                          {u.mustChangePassword && (
                            <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              Default PW
                            </span>
                          )}
                        </td>
                        <td className="px-4 sm:px-6 py-4 font-mono text-xs">{u.email}</td>
                        <td className="px-4 sm:px-6 py-4">
                          <button
                            disabled={isPrimaryAdmin}
                            onClick={() => void handleToggleRole(u.uid, u.role)}
                            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium border border-hairline transition hover:border-primary/50 hover:bg-primary/5 disabled:opacity-60 disabled:cursor-not-allowed dark:border-gray-800"
                          >
                            {u.role === 'admin' ? (
                              <>
                                <Shield size={12} className="text-primary" />
                                <span className="text-primary font-semibold">Admin</span>
                              </>
                            ) : (
                              <>
                                <User size={12} className="text-ink-muted" />
                                <span>User</span>
                              </>
                            )}
                          </button>
                        </td>
                        <td className="px-4 sm:px-6 py-4">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                              u.status === 'approved'
                                ? 'bg-success/15 text-success'
                                : u.status === 'rejected'
                                  ? 'bg-error/15 text-error'
                                  : 'bg-primary/10 text-primary animate-pulse'
                            }`}
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="px-4 sm:px-6 py-4">
                          {u.role === 'admin' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">
                              <Shield size={12} /> Toàn quyền ({FEATURE_PERMISSION_META.length}/{FEATURE_PERMISSION_META.length})
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleTogglePermission(u, 'storageUpload')}
                                title="Bấm nhanh để bật/tắt quyền Upload Kho"
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold transition',
                                  resolved.storageUpload
                                    ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-400'
                                    : 'bg-canvas-soft text-ink-muted hover:bg-canvas-soft/80 dark:bg-dark dark:text-gray-400',
                                )}
                              >
                                <UploadCloud size={12} />
                                {resolved.storageUpload ? 'Upload' : 'Chỉ xem'}
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleTogglePermission(u, 'windowsSync')}
                                title="Bấm nhanh để bật/tắt Đồng bộ Windows"
                                className={cn(
                                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium transition',
                                  resolved.windowsSync
                                    ? 'bg-sky-500/15 text-sky-700 hover:bg-sky-500/25 dark:text-sky-400'
                                    : 'bg-canvas-soft text-ink-muted/70 hover:text-ink-muted dark:bg-dark dark:text-gray-500',
                                )}
                              >
                                WinSync
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleTogglePermission(u, 'ai')}
                                title="Bấm nhanh để bật/tắt Trợ lý AI"
                                className={cn(
                                  'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium transition',
                                  resolved.ai
                                    ? 'bg-violet-500/15 text-violet-700 hover:bg-violet-500/25 dark:text-violet-400'
                                    : 'bg-canvas-soft text-ink-muted/70 hover:text-ink-muted dark:bg-dark dark:text-gray-500',
                                )}
                              >
                                AI
                              </button>
                              <button
                                type="button"
                                onClick={() => setExpandedUid(isExpanded ? null : u.uid)}
                                className="inline-flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-[11px] font-medium text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-800 dark:text-gray-300"
                              >
                                {enabledCount}/{FEATURE_PERMISSION_META.length}
                                {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="px-4 sm:px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            {u.status !== 'approved' && (
                              <button
                                onClick={() => void handleUpdateStatus(u.uid, 'approved')}
                                title="Approve"
                                className="rounded p-1.5 text-success hover:bg-success/10 transition active:scale-90"
                              >
                                <Check size={16} />
                              </button>
                            )}
                            {!isPrimaryAdmin && u.status !== 'rejected' && (
                              <button
                                onClick={() => void handleUpdateStatus(u.uid, 'rejected')}
                                title="Reject"
                                className="rounded p-1.5 text-error hover:bg-error/10 transition active:scale-90"
                              >
                                <X size={16} />
                              </button>
                            )}
                            {u.role !== 'admin' && (
                              <button
                                type="button"
                                onClick={() => setExpandedUid(isExpanded ? null : u.uid)}
                                title="Phân quyền chi tiết 8 tính năng"
                                className={cn(
                                  'inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition',
                                  isExpanded
                                    ? 'border-primary bg-primary/10 text-primary'
                                    : 'border-hairline text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-800 dark:text-gray-300',
                                )}
                              >
                                <SlidersHorizontal size={13} />
                                Quyền
                              </button>
                            )}
                            {!isPrimaryAdmin && (
                              <button
                                onClick={() => void handleResetPassword(u.uid, u.email)}
                                title="Reset password (random temporary password)"
                                className="inline-flex items-center gap-1 rounded border border-hairline px-2 py-1 text-xs font-medium text-ink-body transition hover:border-amber-500/50 hover:bg-amber-500/10 hover:text-amber-600 dark:border-gray-800 dark:text-gray-300 dark:hover:text-amber-400"
                              >
                                <KeyRound size={13} />
                                Reset PW
                              </button>
                            )}
                            {!isPrimaryAdmin && (
                              <>
                                <span className="h-4 w-px bg-hairline dark:bg-gray-800" />
                                <button
                                  onClick={() => void handleDeleteUser(u.uid, u.email)}
                                  title="Delete Profile"
                                  className="rounded p-1.5 text-ink-muted hover:bg-error/10 hover:text-error transition active:scale-90"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>

                      {u.role !== 'admin' && isExpanded && (
                        <tr className="bg-canvas-soft/45 dark:bg-dark/35">
                          <td colSpan={6} className="px-4 sm:px-6 py-4">
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs font-semibold text-ink dark:text-gray-200">
                                Phân quyền chi tiết cho {u.displayName || u.email}
                                {isSaving && (
                                  <span className="ml-2 inline-flex items-center gap-1 text-primary">
                                    <Loader2 size={12} className="animate-spin" /> Đang lưu...
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2">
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
                                  className="rounded-md border border-hairline bg-canvas px-2.5 py-1 text-xs font-medium text-ink-body transition hover:bg-canvas-card disabled:opacity-50 dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-300"
                                >
                                  Chỉ xem
                                </button>
                              </div>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                              {FEATURE_PERMISSION_META.map((item) => {
                                const enabled = resolved[item.key]
                                return (
                                  <button
                                    key={item.key}
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => void handleTogglePermission(u, item.key)}
                                    className={cn(
                                      'flex items-start justify-between gap-2 rounded-lg border p-2.5 text-left transition disabled:opacity-60',
                                      enabled
                                        ? 'border-primary/40 bg-primary/5 dark:bg-primary/10'
                                        : 'border-hairline bg-canvas/70 opacity-75 hover:opacity-100 dark:border-gray-800 dark:bg-dark-elevated/60',
                                    )}
                                  >
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-ink dark:text-gray-100">
                                        {item.label}
                                      </div>
                                      <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                                        {item.description}
                                      </div>
                                    </div>
                                    <span
                                      className={cn(
                                        'mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors',
                                        enabled ? 'bg-primary justify-end' : 'bg-gray-300 dark:bg-gray-700 justify-start',
                                      )}
                                    >
                                      <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                                    </span>
                                  </button>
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
