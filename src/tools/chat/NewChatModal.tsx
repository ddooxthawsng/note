import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { Check, Clock, Loader2, MessageSquarePlus, Search, Users, X } from 'lucide-react'
import { subscribeToApprovedUsers, type ApprovedUser } from '@/shared/services/authService'
import { cn } from '@/shared/utils/cn'
import type { ChatRoomType } from './types'

interface NewChatModalProps {
  open: boolean
  currentUid: string
  allowGroup?: boolean
  onClose: () => void
  onCreate: (input: { type: ChatRoomType; name?: string; memberUids: string[] }) => Promise<void>
}

export default function NewChatModal({
  open,
  currentUid,
  allowGroup = false,
  onClose,
  onCreate,
}: NewChatModalProps) {
  const [users, setUsers] = useState<ApprovedUser[]>([])
  const [mode, setMode] = useState<'dm' | 'group'>('dm')
  const effectiveMode: 'dm' | 'group' = allowGroup ? mode : 'dm'
  const [groupName, setGroupName] = useState('')
  const [search, setSearch] = useState('')
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    if (!open) return
    setMode('dm')
    setGroupName('')
    setSearch('')
    setSelectedUids(new Set())
    return subscribeToApprovedUsers((list) => {
      setUsers(list.filter((u) => u.uid !== currentUid))
    })
  }, [open, currentUid])

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q),
    )
  }, [users, search])

  if (!open) return null

  function toggleUser(uid: string) {
    if (effectiveMode === 'dm') {
      setSelectedUids(new Set([uid]))
      return
    }
    setSelectedUids((prev) => {
      const next = new Set(prev)
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return next
    })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const memberUids = Array.from(selectedUids)
    if (memberUids.length === 0) {
      toast.error('Chọn ít nhất 1 người dùng')
      return
    }
    if (effectiveMode === 'group' && !groupName.trim()) {
      toast.error('Nhập tên nhóm chat')
      return
    }

    setCreating(true)
    try {
      await onCreate({
        type: effectiveMode,
        name: effectiveMode === 'group' ? groupName.trim() : undefined,
        memberUids,
      })
      onClose()
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tạo cuộc trò chuyện')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <MessageSquarePlus size={18} className="text-primary" />
            <h2 className="font-serif text-xl font-normal text-ink dark:text-gray-100">
              {allowGroup ? 'New Chat' : 'Nhắn tin 1-1'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-3 p-4">
          {allowGroup && (
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-hairline bg-canvas-card/60 p-1 dark:border-gray-800 dark:bg-dark">
              <button
                type="button"
                onClick={() => {
                  setMode('dm')
                  setSelectedUids((prev) => {
                    const first = Array.from(prev)[0]
                    return first ? new Set([first]) : new Set()
                  })
                }}
                className={cn(
                  'rounded-lg py-1.5 text-xs font-medium transition',
                  effectiveMode === 'dm'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-muted hover:text-ink dark:text-gray-400',
                )}
              >
                Direct Message (1-1)
              </button>
              <button
                type="button"
                onClick={() => setMode('group')}
                className={cn(
                  'inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium transition',
                  effectiveMode === 'group'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-muted hover:text-ink dark:text-gray-400',
                )}
              >
                <Users size={13} />
                <span>Group Chat</span>
              </button>
            </div>
          )}

          {effectiveMode === 'dm' && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
              <Clock size={13} className="shrink-0" />
              <span>Tin nhắn trò chuyện giữa 2 người được lưu trữ trong 7 ngày.</span>
            </div>
          )}

          {effectiveMode === 'group' && (
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="Tên nhóm (VD: Design Team, Dev Ops...)"
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          )}

          <div className="relative">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm thành viên đã duyệt..."
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 py-2 pl-8 pr-3 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          </div>

          <div className="min-h-[180px] flex-1 space-y-1.5 overflow-y-auto pr-1">
            {filteredUsers.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Không có thành viên nào khả dụng.
              </p>
            ) : (
              filteredUsers.map((member) => {
                const selected = selectedUids.has(member.uid)
                return (
                  <button
                    key={member.uid}
                    type="button"
                    onClick={() => toggleUser(member.uid)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition',
                      selected
                        ? 'border-primary bg-primary/10'
                        : 'border-hairline/70 bg-canvas/60 hover:border-primary/40 dark:border-gray-800 dark:bg-dark/60',
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-ink dark:text-gray-100">
                        {member.displayName}
                      </div>
                      <div className="truncate text-xs text-ink-muted">{member.email}</div>
                    </div>
                    <div
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border',
                        selected
                          ? 'border-primary bg-primary text-white'
                          : 'border-hairline dark:border-gray-700',
                      )}
                    >
                      {selected && <Check size={12} />}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-hairline pt-3 dark:border-gray-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-hairline px-3.5 py-2 text-xs font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-700 dark:text-gray-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating || selectedUids.size === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-primary-hover disabled:opacity-50"
            >
              {creating && <Loader2 size={13} className="animate-spin" />}
              <span>Start Chat</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
