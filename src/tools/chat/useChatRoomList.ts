import { useEffect } from 'react'
import { onChatRemoteEvent } from '@/shared/lib/realtimeEvents'
import type {
ChatRoom
} from './types'

interface Options {
  loadRooms: (silent?: boolean) => Promise<void>
  roomsRef: React.MutableRefObject<ChatRoom[]>
  activeRoomIdRef: React.MutableRefObject<string>
  setUnreadByRoom: React.Dispatch<React.SetStateAction<Record<string, number>>>
  setRooms: React.Dispatch<React.SetStateAction<ChatRoom[]>>
}

export function useChatRoomList({
  loadRooms,
  roomsRef,
  activeRoomIdRef,
  setUnreadByRoom,
  setRooms,
}: Options) {
  useEffect(() => {
    return onChatRemoteEvent((event) => {
      const roomId = event.roomId
      if (!roomId) {
        void loadRooms(true)
        return
      }
      const exists = roomsRef.current.some((r) => r.id === roomId)
      if (event.reason === 'room_created' || !exists) {
        void loadRooms(true)
        if (event.reason === 'message' && roomId !== activeRoomIdRef.current) {
          setUnreadByRoom((prev) => ({
            ...prev,
            [roomId]: (prev[roomId] ?? 0) + 1,
          }))
        }
        return
      }
      if (event.reason === 'message' && roomId !== activeRoomIdRef.current) {
        const now = Date.now()
        setUnreadByRoom((prev) => ({
          ...prev,
          [roomId]: (prev[roomId] ?? 0) + 1,
        }))
        setRooms((prev) =>
          prev.map((r) =>
            r.id === roomId
              ? {
                  ...r,
                  updatedAt: now,
                  lastMessage: {
                    text: event.preview || r.lastMessage?.text || 'Tin nhắn mới',
                    senderName: event.senderName,
                    createdAt: now,
                  },
                }
              : r,
          ),
        )
      }
    })
  }, [loadRooms])
}
