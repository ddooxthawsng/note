import toast from 'react-hot-toast'
import {
  Clock,
  Cloud,
  Copy, Edit3, Menu, MoreHorizontal, Settings,
  Trash2,
  UploadCloud
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  resolveRoomDisplayName
} from './chatHelpers'
import {
  type WsConnectionStatus
} from './chatService'
import {
  formatChatBytes, type StorageQuota
} from './fileTransferService'
import type {
  ChatMessage,
  ChatRoom
} from './types'


interface Props {
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  activeRoom: ChatRoom | null
  user: import("src/shared/types/user").AppUser | null
  isDmPeerOnline: boolean
  onlineCount: number
  wsStatus: WsConnectionStatus
  fileInputRef: React.RefObject<HTMLInputElement>
  stageFiles: (files: FileList | File[]) => void
  canUploadFiles: boolean
  quota: StorageQuota | null
  hasMoreHistory: boolean
  messages: ChatMessage[]
  loadingOlder: boolean
  handleLoadOlder: () => Promise<void>
  isAdmin: boolean
  setManageRoomOpen: React.Dispatch<React.SetStateAction<boolean>>
  roomActionBusy: boolean
  handleRenameRoomById: (room: ChatRoom) => Promise<void>
  handleDeleteRoomById: (room: ChatRoom) => Promise<void>
}

export function RoomHeader({
  setDrawerOpen,
  activeRoom,
  user,
  isDmPeerOnline,
  onlineCount,
  wsStatus,
  fileInputRef,
  stageFiles,
  canUploadFiles,
  quota,
  hasMoreHistory,
  messages,
  loadingOlder,
  handleLoadOlder,
  isAdmin,
  setManageRoomOpen,
  roomActionBusy,
  handleRenameRoomById,
  handleDeleteRoomById,
}: Props) {
  return (
    <header className="flex min-h-[50px] shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-line bg-ground px-3 py-2 sm:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open rooms"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body hover:bg-panel md:hidden"
        >
          <Menu size={16} />
        </button>
        <h1 className="truncate text-lg font-normal text-ink sm:text-xl">
          {activeRoom ? resolveRoomDisplayName(activeRoom, user?.uid) : 'Select a Room'}
        </h1>
        {activeRoom && (
          <span
            title={
              activeRoom.type === 'dm'
                ? `${isDmPeerOnline ? 'Đang online' : 'Offline'} · Lưu ${activeRoom.retentionDays ?? 7} ngày`
                : activeRoom.type === 'group'
                  ? `${onlineCount} đang online / ${activeRoom.members.length} thành viên`
                  : wsStatus === 'connected'
                    ? `Connected · ${onlineCount} online`
                    : wsStatus === 'reconnecting'
                      ? 'Reconnecting...'
                      : 'Connecting...'
            }
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-muted"
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                activeRoom.type === 'dm'
                  ? wsStatus !== 'connected'
                    ? 'bg-amber-500 animate-pulse'
                    : isDmPeerOnline
                      ? 'bg-emerald-500'
                      : 'bg-gray-400'
                  : wsStatus === 'connected'
                    ? 'bg-emerald-500'
                    : wsStatus === 'reconnecting' || wsStatus === 'connecting'
                      ? 'bg-amber-500 animate-pulse'
                      : 'bg-gray-400',
              )}
            />
            <span>
              {wsStatus !== 'connected'
                ? wsStatus === 'reconnecting'
                  ? 'Nối lại...'
                  : 'Kết nối...'
                : activeRoom.type === 'dm'
                  ? isDmPeerOnline
                    ? 'Online'
                    : 'Offline'
                  : activeRoom.type === 'group'
                    ? `${onlineCount}/${activeRoom.members.length}`
                    : `${onlineCount} online`}
            </span>
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) stageFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          disabled={!activeRoom || !canUploadFiles}
          title={
            canUploadFiles
              ? 'Upload File'
              : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
          }
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text disabled:cursor-not-allowed disabled:opacity-50"
        >
          <UploadCloud size={14} />
          <span className="hidden sm:inline">Upload</span>
        </button>

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Tùy chọn phòng chat"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body transition hover:border-accent/40 hover:text-accent-text"
            >
              <MoreHorizontal size={15} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[220px]">
            {(quota || activeRoom?.type === 'dm') && (
              <>
                <DropdownMenuLabel className="flex flex-col gap-0.5 normal-case tracking-normal text-[11px] font-normal text-ink-muted">
                  {quota && (
                    <span className="flex items-center gap-1.5">
                      <Cloud size={12} className="text-accent-text" />
                      <span>
                        Còn {formatChatBytes(quota.remainingBytes)} / {formatChatBytes(quota.limitBytes)} ({(quota.backend || 'd1').toUpperCase()})
                      </span>
                    </span>
                  )}
                  {activeRoom?.type === 'dm' && (
                    <span className="flex items-center gap-1.5">
                      <Clock size={12} className="text-amber-500" />
                      <span>Tin nhắn 1-1 tự lưu {activeRoom.retentionDays ?? 7} ngày</span>
                    </span>
                  )}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              disabled={!activeRoom || !canUploadFiles}
              onSelect={() => fileInputRef.current?.click()}
            >
              <UploadCloud size={14} className="text-ink-muted" />
              <span>Tải file lên</span>
            </DropdownMenuItem>
            {activeRoom && (
              <DropdownMenuItem
                onSelect={() => {
                  const roomName = resolveRoomDisplayName(activeRoom, user?.uid)
                  void navigator.clipboard
                    .writeText(roomName)
                    .then(() => toast.success('Đã copy tên phòng'))
                    .catch(() => toast.error('Không thể copy'))
                }}
              >
                <Copy size={14} className="text-ink-muted" />
                <span>Copy tên phòng</span>
              </DropdownMenuItem>
            )}
            {hasMoreHistory && messages.length >= 30 && (
              <DropdownMenuItem
                disabled={loadingOlder}
                onSelect={() => void handleLoadOlder()}
              >
                <Clock size={14} className="text-ink-muted" />
                <span>Tải tin nhắn cũ hơn</span>
              </DropdownMenuItem>
            )}
            {isAdmin && activeRoom && activeRoom.type === 'group' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setManageRoomOpen(true)}>
                  <Settings size={14} className="text-ink-muted" />
                  <span>Quản lý phòng &amp; thành viên</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={roomActionBusy}
                  onSelect={() => void handleRenameRoomById(activeRoom)}
                >
                  <Edit3 size={14} className="text-ink-muted" />
                  <span>Đổi tên phòng...</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={roomActionBusy}
                  className="text-status-err data-[highlighted]:bg-status-err/10 data-[highlighted]:text-status-err"
                  onSelect={() => void handleDeleteRoomById(activeRoom)}
                >
                  <Trash2 size={14} />
                  <span>Xóa phòng chat...</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
