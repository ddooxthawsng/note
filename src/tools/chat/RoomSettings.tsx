import {
  Check, Save, Settings,
  Trash2, UserMinus,
  UserPlus, X
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle
} from '@/shared/ui'
import { type ApprovedUser } from '@/shared/services/authService'
import { cn } from '@/shared/utils/cn'
import type {
  ChatRoom
} from './types'


interface Props {
  isAdmin: boolean
  manageRoomOpen: boolean
  activeRoom: ChatRoom | null
  roomActionBusy: boolean
  setManageRoomOpen: React.Dispatch<React.SetStateAction<boolean>>
  handleRenameActiveRoom: (e: React.FormEvent) => Promise<void>
  manageRoomName: string
  setManageRoomName: React.Dispatch<React.SetStateAction<string>>
  handleRemoveMember: (memberUid: string) => Promise<void>
  selectedAddUids: Set<string>
  handleAddSelectedMembers: () => Promise<void>
  approvedUsers: ApprovedUser[]
  setSelectedAddUids: React.Dispatch<React.SetStateAction<Set<string>>>
  handleDeleteActiveRoom: () => Promise<void>
}

export function RoomSettings({
  isAdmin,
  manageRoomOpen,
  activeRoom,
  roomActionBusy,
  setManageRoomOpen,
  handleRenameActiveRoom,
  manageRoomName,
  setManageRoomName,
  handleRemoveMember,
  selectedAddUids,
  handleAddSelectedMembers,
  approvedUsers,
  setSelectedAddUids,
  handleDeleteActiveRoom,
}: Props) {
  return (
    <Dialog
      open={Boolean(isAdmin && manageRoomOpen && activeRoom && activeRoom.type === 'group')}
      onOpenChange={(open) => {
        if (!open && !roomActionBusy) setManageRoomOpen(false)
      }}
    >
      <DialogContent size="lg" hideCloseButton className="max-h-[88vh]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings size={18} className="text-accent-text" />
            <DialogTitle className="text-xl text-ink">
              Quản lý phòng chat (Admin)
            </DialogTitle>
          </div>
          <button
            type="button"
            onClick={() => setManageRoomOpen(false)}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-panel"
          >
            <X size={18} />
          </button>
        </div>

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            {activeRoom && (
              <>
            {/* Rename Room */}
            <form onSubmit={(e) => void handleRenameActiveRoom(e)} className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Tên phòng
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manageRoomName}
                  onChange={(e) => setManageRoomName(e.target.value)}
                  className="flex-1 rounded-xl border border-line bg-rail px-3 py-2 text-sm text-ink outline-none focus:border-accent"
                />
                <button
                  type="submit"
                  disabled={roomActionBusy || !manageRoomName.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  <Save size={14} />
                  <span>Đổi tên</span>
                </button>
              </div>
            </form>

            {/* Current Members */}
            <div className="space-y-2 border-t border-line pt-4">
              <div className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Thành viên hiện tại ({activeRoom.members.length})
              </div>
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {activeRoom.members.map((m) => (
                  <div
                    key={m.uid}
                    className="flex items-center justify-between gap-2 rounded-xl border border-line bg-rail px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-ink">
                        {m.displayName || m.email || m.uid}
                      </div>
                      {m.email && (
                        <div className="truncate text-[11px] text-ink-muted">{m.email}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={roomActionBusy}
                      onClick={() => void handleRemoveMember(m.uid)}
                      title="Xóa khỏi phòng"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-status-err/30 bg-status-err/10 px-2 py-1 text-[11px] font-medium text-status-err hover:bg-status-err/20 disabled:opacity-50"
                    >
                      <UserMinus size={12} />
                      <span>Xóa</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Add Members */}
            <div className="space-y-2 border-t border-line pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Thêm thành viên vào phòng
                </span>
                <button
                  type="button"
                  disabled={roomActionBusy || selectedAddUids.size === 0}
                  onClick={() => void handleAddSelectedMembers()}
                  className="inline-flex items-center gap-1 rounded-lg bg-status-ok px-2.5 py-1 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  <UserPlus size={12} />
                  <span>Thêm ({selectedAddUids.size})</span>
                </button>
              </div>

              {(() => {
                const memberIds = new Set(activeRoom.members.map((m) => m.uid))
                const addable = approvedUsers.filter((u) => !memberIds.has(u.uid))
                if (addable.length === 0) {
                  return (
                    <p className="text-xs text-ink-muted">
                      Tất cả thành viên đã duyệt đều đang ở trong phòng này.
                    </p>
                  )
                }
                return (
                  <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                    {addable.map((u) => {
                      const checked = selectedAddUids.has(u.uid)
                      return (
                        <button
                          key={u.uid}
                          type="button"
                          onClick={() =>
                            setSelectedAddUids((prev) => {
                              const next = new Set(prev)
                              if (next.has(u.uid)) next.delete(u.uid)
                              else next.add(u.uid)
                              return next
                            })
                          }
                          className={cn(
                            'flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition',
                            checked
                              ? 'border-accent bg-accent/10'
                              : 'border-line bg-rail hover:border-accent/40',
                          )}
                        >
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink">
                              {u.displayName}
                            </div>
                            <div className="truncate text-[11px] text-ink-muted">{u.email}</div>
                          </div>
                          <div
                            className={cn(
                              'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                              checked
                                ? 'border-accent bg-accent text-white'
                                : 'border-line',
                            )}
                          >
                            {checked && <Check size={10} />}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )
              })()}
            </div>

            {/* Danger Zone */}
            <div className="flex items-center justify-between border-t border-line pt-4">
              <span className="text-xs text-ink-muted">Xóa vĩnh viễn phòng và lịch sử tin nhắn</span>
              <button
                type="button"
                disabled={roomActionBusy}
                onClick={() => void handleDeleteActiveRoom()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-status-err/40 bg-status-err/10 px-3 py-2 text-xs font-semibold text-status-err hover:bg-status-err/20 disabled:opacity-50"
              >
                <Trash2 size={13} />
                <span>Xóa phòng chat</span>
              </button>
            </div>
              </>
            )}
          </div>
      </DialogContent>
    </Dialog>
  )
}
