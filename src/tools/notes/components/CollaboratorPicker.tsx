import { useEffect, useMemo, useState } from 'react'
import { Check, Edit3, Eye, Info, Search, Shield, UserPlus, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { subscribeToApprovedUsers, type ApprovedUser } from '@/shared/services/authService'
import { useAuth } from '@/shared/hooks/useAuth'
import { cn } from '@/shared/utils/cn'
import type { SharePermission } from '@/tools/notes/types/note'

export interface ShareSelectionChange {
  sharedWith: string[]
  sharedPermissions: Record<string, SharePermission>
}

interface CollaboratorPickerProps {
  sharedWith: string[]
  sharedPermissions?: Record<string, SharePermission>
  canEdit: boolean
  onChange: (next: ShareSelectionChange) => Promise<void> | void
  emptyText?: string
}

function buildNormalizedSelection(
  emails: string[],
  perms: Record<string, SharePermission>,
  myEmail: string,
): ShareSelectionChange {
  const seen = new Set<string>()
  const nextEmails: string[] = []
  const nextPerms: Record<string, SharePermission> = {}

  for (const raw of emails) {
    const clean = raw.trim().toLowerCase()
    if (!clean || clean === myEmail || seen.has(clean)) continue
    seen.add(clean)
    nextEmails.push(clean)
    nextPerms[clean] = perms[clean] === 'edit' ? 'edit' : 'view'
  }

  return { sharedWith: nextEmails, sharedPermissions: nextPerms }
}

export default function CollaboratorPicker({
  sharedWith,
  sharedPermissions = {},
  canEdit,
  onChange,
  emptyText = 'Chưa chia sẻ với tài khoản nào.',
}: CollaboratorPickerProps) {
  const { user } = useAuth()
  const [approvedUsers, setApprovedUsers] = useState<ApprovedUser[]>([])
  const [search, setSearch] = useState('')
  const [manualEmail, setManualEmail] = useState('')
  const [defaultRole, setDefaultRole] = useState<SharePermission>('view')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    return subscribeToApprovedUsers(setApprovedUsers)
  }, [])

  const myEmail = user?.email?.trim().toLowerCase() ?? ''

  const normalizedSharedWith = useMemo(
    () => Array.from(new Set(sharedWith.map((e) => e.trim().toLowerCase()).filter(Boolean))),
    [sharedWith],
  )

  const resolvedPermissions = useMemo(() => {
    const map: Record<string, SharePermission> = {}
    for (const email of normalizedSharedWith) {
      map[email] = sharedPermissions[email] === 'edit' ? 'edit' : 'view'
    }
    return map
  }, [normalizedSharedWith, sharedPermissions])

  const usersByEmail = useMemo(() => {
    const map = new Map<string, ApprovedUser>()
    for (const u of approvedUsers) {
      map.set(u.email.trim().toLowerCase(), u)
    }
    return map
  }, [approvedUsers])

  const selectableUsers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return approvedUsers.filter((u) => {
      if (u.email.trim().toLowerCase() === myEmail) return false
      if (!q) return true
      return u.email.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)
    })
  }, [approvedUsers, myEmail, search])

  async function applyNext(nextEmails: string[], nextPerms: Record<string, SharePermission>) {
    if (!canEdit || busy) return
    setBusy(true)
    try {
      await onChange(buildNormalizedSelection(nextEmails, nextPerms, myEmail))
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleUser(email: string) {
    const normalized = email.trim().toLowerCase()
    const exists = normalizedSharedWith.includes(normalized)
    if (exists) {
      const nextEmails = normalizedSharedWith.filter((e) => e !== normalized)
      const nextPerms = { ...resolvedPermissions }
      delete nextPerms[normalized]
      await applyNext(nextEmails, nextPerms)
    } else {
      const nextEmails = [...normalizedSharedWith, normalized]
      const nextPerms = { ...resolvedPermissions, [normalized]: defaultRole }
      await applyNext(nextEmails, nextPerms)
    }
  }

  async function handleSetPermission(email: string, permission: SharePermission) {
    const normalized = email.trim().toLowerCase()
    if (!normalizedSharedWith.includes(normalized) || resolvedPermissions[normalized] === permission) {
      return
    }
    await applyNext(normalizedSharedWith, { ...resolvedPermissions, [normalized]: permission })
  }

  async function handleManualAdd(e: React.FormEvent) {
    e.preventDefault()
    const email = manualEmail.trim().toLowerCase()
    if (!email || !email.includes('@')) {
      toast.error('Nhập email hợp lệ để chia sẻ.')
      return
    }
    if (email === myEmail) {
      toast.error('Không thể tự chia sẻ với chính mình.')
      return
    }
    if (normalizedSharedWith.includes(email)) {
      toast.error('Email này đã được chia sẻ.')
      return
    }
    await applyNext([...normalizedSharedWith, email], { ...resolvedPermissions, [email]: defaultRole })
    setManualEmail('')
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-[11px] text-ink-body dark:text-gray-300">
        <Info size={14} className="mt-0.5 shrink-0 text-primary" />
        <span>
          Người được chia sẻ (kể cả quyền <strong>Chỉnh sửa</strong>) chỉ có thể xem hoặc sửa nội dung, không thể xoá bản ghi hay thay đổi quyền chia sẻ.
        </span>
      </div>

      {canEdit && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Quyền mặc định khi thêm
            </span>
            <div className="inline-flex rounded-lg border border-hairline bg-canvas-soft p-0.5 dark:border-gray-800 dark:bg-dark">
              <button
                type="button"
                onClick={() => setDefaultRole('view')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                  defaultRole === 'view'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                )}
              >
                <Eye size={12} /> Chỉ xem
              </button>
              <button
                type="button"
                onClick={() => setDefaultRole('edit')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                  defaultRole === 'edit'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                )}
              >
                <Edit3 size={12} /> Chỉnh sửa
              </button>
            </div>
          </div>

          <form onSubmit={handleManualAdd} className="flex gap-2">
            <input
              type="email"
              value={manualEmail}
              onChange={(e) => setManualEmail(e.target.value)}
              placeholder="Nhập Gmail hoặc chọn bên dưới..."
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs outline-none focus:border-primary dark:border-gray-800 dark:bg-dark dark:text-gray-200"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-primary-hover disabled:opacity-50"
            >
              <UserPlus size={14} /> Thêm
            </button>
          </form>
        </div>
      )}

      {/* Approved users directory */}
      {canEdit && (
        <div className="rounded-xl border border-hairline bg-canvas-soft/60 p-3 dark:border-gray-800 dark:bg-dark/40">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <Users size={12} className="text-primary" /> Tài khoản đã duyệt ({selectableUsers.length})
            </span>
          </div>
          <div className="relative mb-2">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên hoặc email..."
              className="w-full rounded-lg border border-hairline bg-canvas py-1.5 pl-7 pr-2.5 text-xs outline-none focus:border-primary dark:border-gray-800 dark:bg-dark dark:text-gray-200"
            />
          </div>
          <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
            {selectableUsers.length === 0 ? (
              <p className="py-3 text-center text-[11px] text-ink-muted">Không có tài khoản đã duyệt nào khác.</p>
            ) : (
              selectableUsers.map((u) => {
                const emailKey = u.email.trim().toLowerCase()
                const selected = normalizedSharedWith.includes(emailKey)
                const role = resolvedPermissions[emailKey] ?? 'view'
                return (
                  <div
                    key={u.uid}
                    onClick={() => !busy && void handleToggleUser(emailKey)}
                    className={cn(
                      'flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition',
                      selected
                        ? 'border-primary/50 bg-primary/10 text-ink dark:text-gray-100'
                        : 'border-transparent bg-canvas/80 text-ink-body hover:border-hairline dark:bg-dark-elevated/80 dark:text-gray-300',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold">{u.displayName}</span>
                        {u.role === 'admin' && <Shield size={11} className="shrink-0 text-primary" />}
                      </div>
                      <p className="truncate font-mono text-[11px] text-ink-muted">{u.email}</p>
                    </div>
                    {selected && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleSetPermission(emailKey, role === 'edit' ? 'view' : 'edit')
                        }}
                        title="Bấm để đổi quyền Chỉ xem / Chỉnh sửa"
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition',
                          role === 'edit'
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'border-primary/30 bg-canvas text-primary dark:bg-dark',
                        )}
                      >
                        {role === 'edit' ? <Edit3 size={10} /> : <Eye size={10} />}
                        {role === 'edit' ? 'Chỉnh sửa' : 'Chỉ xem'}
                      </button>
                    )}
                    <span
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition',
                        selected
                          ? 'border-primary bg-primary text-white'
                          : 'border-hairline bg-canvas dark:border-gray-700 dark:bg-dark',
                      )}
                    >
                      {selected && <Check size={12} />}
                    </span>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* Selected collaborators with per-user permission controls */}
      {normalizedSharedWith.length > 0 ? (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Đang chia sẻ với ({normalizedSharedWith.length})
          </p>
          <div className="max-h-48 space-y-1.5 overflow-y-auto pr-0.5">
            {normalizedSharedWith.map((email) => {
              const role = resolvedPermissions[email] ?? 'view'
              const userInfo = usersByEmail.get(email)
              return (
                <div
                  key={email}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas-soft/60 px-3 py-2 dark:border-gray-800 dark:bg-dark/40"
                >
                  <div className="min-w-0 flex-1">
                    {userInfo?.displayName && (
                      <p className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                        {userInfo.displayName}
                      </p>
                    )}
                    <p className="truncate font-mono text-[11px] text-ink-muted">{email}</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {canEdit ? (
                      <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-800 dark:bg-dark">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSetPermission(email, 'view')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition',
                            role === 'view'
                              ? 'bg-primary text-white shadow-sm'
                              : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                          )}
                        >
                          <Eye size={11} /> Xem
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSetPermission(email, 'edit')}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition',
                            role === 'edit'
                              ? 'bg-amber-500 text-white shadow-sm'
                              : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
                          )}
                        >
                          <Edit3 size={11} /> Sửa
                        </button>
                      </div>
                    ) : (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                          role === 'edit'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : 'bg-primary/10 text-primary',
                        )}
                      >
                        {role === 'edit' ? <Edit3 size={11} /> : <Eye size={11} />}
                        {role === 'edit' ? 'Chỉnh sửa' : 'Chỉ xem'}
                      </span>
                    )}

                    {canEdit && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleUser(email)}
                        className="rounded-md p-1 text-ink-muted transition hover:bg-error/10 hover:text-error"
                        title="Thu hồi quyền"
                        aria-label={`Thu hồi quyền của ${email}`}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <p className="text-xs text-ink-muted">{emptyText}</p>
      )}
    </div>
  )
}
