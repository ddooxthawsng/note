import toast from 'react-hot-toast'
import {
  CheckCheck, Copy, Edit3, Settings,
  Trash2
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import {
  resolveRoomDisplayName
} from './chatHelpers'
import type {
  ChatRoom
} from './types'


interface Props {
  roomCtxMenu: { room: ChatRoom; x: number; y: number; } | null
  setRoomCtxMenu: React.Dispatch<React.SetStateAction<{ room: ChatRoom; x: number; y: number; } | null>>
  unreadByRoom: Record<string, number>
  markRoomRead: (roomId: string) => void
  user: import("src/shared/types/user").AppUser | null
  isAdmin: boolean
  setActiveRoomId: React.Dispatch<React.SetStateAction<string>>
  setManageRoomOpen: React.Dispatch<React.SetStateAction<boolean>>
  roomActionBusy: boolean
  handleRenameRoomById: (room: ChatRoom) => Promise<void>
  handleDeleteRoomById: (room: ChatRoom) => Promise<void>
}

export function RoomMenu({
  roomCtxMenu,
  setRoomCtxMenu,
  unreadByRoom,
  markRoomRead,
  user,
  isAdmin,
  setActiveRoomId,
  setManageRoomOpen,
  roomActionBusy,
  handleRenameRoomById,
  handleDeleteRoomById,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(roomCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setRoomCtxMenu(null)
      }}
      point={roomCtxMenu ? { x: roomCtxMenu.x, y: roomCtxMenu.y } : null}
      modal={false}
      className="min-w-[196px] p-1"
    >
      {roomCtxMenu && (
        <div className="flex flex-col text-xs">
          {(unreadByRoom[roomCtxMenu.room.id] ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => {
                const roomId = roomCtxMenu.room.id
                setRoomCtxMenu(null)
                markRoomRead(roomId)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <CheckCheck size={13} className="text-ink-muted" />
              <span>Đánh dấu đã đọc</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const name = resolveRoomDisplayName(roomCtxMenu.room, user?.uid)
              setRoomCtxMenu(null)
              void navigator.clipboard
                .writeText(name)
                .then(() => toast.success('Đã copy tên phòng'))
                .catch(() => toast.error('Không thể copy'))
            }}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>Copy tên phòng</span>
          </button>
          {isAdmin && roomCtxMenu.room.type === 'group' && (
            <>
              <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
              <button
                type="button"
                onClick={() => {
                  const target = roomCtxMenu.room
                  setRoomCtxMenu(null)
                  setActiveRoomId(target.id)
                  markRoomRead(target.id)
                  setManageRoomOpen(true)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Settings size={13} className="text-ink-muted" />
                <span>Quản lý phòng &amp; thành viên</span>
              </button>
              <button
                type="button"
                disabled={roomActionBusy}
                onClick={() => {
                  const target = roomCtxMenu.room
                  setRoomCtxMenu(null)
                  void handleRenameRoomById(target)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-50"
              >
                <Edit3 size={13} className="text-ink-muted" />
                <span>Đổi tên phòng...</span>
              </button>
              <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
              <button
                type="button"
                disabled={roomActionBusy}
                onClick={() => {
                  const target = roomCtxMenu.room
                  setRoomCtxMenu(null)
                  void handleDeleteRoomById(target)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-status-err transition hover:bg-status-err/10 disabled:opacity-50"
              >
                <Trash2 size={13} />
                <span>Xóa phòng chat...</span>
              </button>
            </>
          )}
        </div>
      )}
    </FloatingPopover>
  )
}
