import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { subscribeToApprovedUsers, type ApprovedUser } from '@/shared/services/authService'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'
import {
  resolveRoomDisplayName
} from './chatHelpers'
import {
  addRoomMembers, createRoom, deleteRoom, removeRoomMember, updateRoom
} from './chatService'
import type {
  ChatRoom,
  ChatRoomType
} from './types'

interface Options {
  isAdmin: boolean
  activeRoom: ChatRoom | null
  setRooms: React.Dispatch<React.SetStateAction<ChatRoom[]>>
  setUnreadByRoom: React.Dispatch<React.SetStateAction<Record<string, number>>>
  activeRoomIdRef: React.MutableRefObject<string>
  user: import("src/shared/types/user").AppUser | null
  roomsRef: React.MutableRefObject<ChatRoom[]>
  setActiveRoomId: React.Dispatch<React.SetStateAction<string>>
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
}

export function useRoomManagement({
  isAdmin, activeRoom, setRooms, setUnreadByRoom, activeRoomIdRef, user, roomsRef,
  setActiveRoomId, setDrawerOpen,
}: Options) {
  // Admin room CRUD & member management state
  const [manageRoomOpen, setManageRoomOpen] = useState(false)
  const [manageRoomName, setManageRoomName] = useState('')
  const [approvedUsers, setApprovedUsers] = useState<ApprovedUser[]>([])
  const [selectedAddUids, setSelectedAddUids] = useState<Set<string>>(new Set())
  const [roomActionBusy, setRoomActionBusy] = useState(false)

  useEffect(() => {
    if (!manageRoomOpen || !isAdmin || !activeRoom) return
    setManageRoomName(activeRoom.name)
    setSelectedAddUids(new Set())
    return subscribeToApprovedUsers((list) => {
      setApprovedUsers(list)
    })
  }, [manageRoomOpen, isAdmin, activeRoom])

  async function handleRenameActiveRoom(e: React.FormEvent) {
    e.preventDefault()
    if (!isAdmin || !activeRoom || activeRoom.type !== 'group' || roomActionBusy) return
    const trimmed = manageRoomName.trim()
    if (!trimmed) {
      toast.error('Tên phòng không được trống')
      return
    }
    setRoomActionBusy(true)
    try {
      const updated = await updateRoom(activeRoom.id, trimmed)
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      toast.success('Đã đổi tên phòng chat')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đổi tên phòng')
    } finally {
      setRoomActionBusy(false)
    }
  }

  async function handleAddSelectedMembers() {
    if (!isAdmin || !activeRoom || activeRoom.type !== 'group' || selectedAddUids.size === 0 || roomActionBusy) return
    setRoomActionBusy(true)
    try {
      const updated = await addRoomMembers(activeRoom.id, Array.from(selectedAddUids))
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      setSelectedAddUids(new Set())
      toast.success('Đã thêm thành viên vào phòng')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể thêm thành viên')
    } finally {
      setRoomActionBusy(false)
    }
  }

  async function handleRemoveMember(memberUid: string) {
    if (!isAdmin || !activeRoom || activeRoom.type !== 'group' || roomActionBusy) return
    setRoomActionBusy(true)
    try {
      const updated = await removeRoomMember(activeRoom.id, memberUid)
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      toast.success('Đã xóa thành viên khỏi phòng')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa thành viên')
    } finally {
      setRoomActionBusy(false)
    }
  }

  function markRoomRead(roomId: string) {
    setUnreadByRoom((prev) => {
      if (!prev[roomId]) return prev
      const next = { ...prev }
      delete next[roomId]
      return next
    })
  }

  async function handleRenameRoomById(room: ChatRoom) {
    if (!isAdmin || room.type !== 'group' || roomActionBusy) return
    const nextName = await promptDialog(
      'Đổi tên phòng chat',
      'Nhập tên mới cho phòng...',
      room.name,
    )
    if (nextName === null) return
    const trimmed = nextName.trim()
    if (!trimmed || trimmed === room.name) return
    setRoomActionBusy(true)
    try {
      const updated = await updateRoom(room.id, trimmed)
      setRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
      if (room.id === activeRoomIdRef.current) setManageRoomName(updated.name)
      toast.success('Đã đổi tên phòng chat')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đổi tên phòng')
    } finally {
      setRoomActionBusy(false)
    }
  }

  async function handleDeleteRoomById(room: ChatRoom) {
    if (!isAdmin || room.type !== 'group' || roomActionBusy) return
    const confirmed = await confirmDialog(
      `Xóa phòng "${resolveRoomDisplayName(room, user?.uid)}"?`,
      'Toàn bộ tin nhắn và thành viên của phòng sẽ bị xóa vĩnh viễn.',
      'Delete',
    )
    if (!confirmed) return
    setRoomActionBusy(true)
    try {
      await deleteRoom(room.id)
      const nextRooms = roomsRef.current.filter((r) => r.id !== room.id)
      roomsRef.current = nextRooms
      setRooms((prev) => prev.filter((r) => r.id !== room.id))
      if (activeRoomIdRef.current === room.id) {
        const fallbackRoom =
          nextRooms.find((r) => r.type === 'quick_drop') ?? nextRooms[0] ?? null
        const fallbackId = fallbackRoom?.id ?? ''
        activeRoomIdRef.current = fallbackId
        setActiveRoomId(fallbackId)
        setManageRoomOpen(false)
      }
      toast.success('Đã xóa phòng chat')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa phòng')
    } finally {
      setRoomActionBusy(false)
    }
  }

  async function handleDeleteActiveRoom() {
    if (!activeRoom) return
    await handleDeleteRoomById(activeRoom)
  }

  async function handleCreateRoom(input: {
    type: ChatRoomType
    name?: string
    memberUids: string[]
  }) {
    const room = await createRoom(input)
    setRooms((prev) => [room, ...prev.filter((r) => r.id !== room.id)])
    setActiveRoomId(room.id)
    setUnreadByRoom((prev) => {
      if (!prev[room.id]) return prev
      const next = { ...prev }
      delete next[room.id]
      return next
    })
    setDrawerOpen(false)
    toast.success(`Đã mở ${resolveRoomDisplayName(room, user?.uid)}`)
  }

  return {
    markRoomRead, setManageRoomOpen, roomActionBusy, handleRenameRoomById,
    handleDeleteRoomById, handleCreateRoom, manageRoomOpen, handleRenameActiveRoom,
    manageRoomName, setManageRoomName, handleRemoveMember, selectedAddUids,
    handleAddSelectedMembers, approvedUsers, setSelectedAddUids, handleDeleteActiveRoom,
  }
}
