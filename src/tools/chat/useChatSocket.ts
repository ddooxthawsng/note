import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  connectRoomWebSocket, listMessages, type WsConnectionStatus
} from './chatService'
import type {
  ChatMessage,
  ChatRoom
} from './types'

interface Options {
  activeRoomId: string
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>
  setMessagesLoading: React.Dispatch<React.SetStateAction<boolean>>
  setHasMoreHistory: React.Dispatch<React.SetStateAction<boolean>>
  setReplyTo: React.Dispatch<React.SetStateAction<ChatMessage | null>>
  setUnreadByRoom: React.Dispatch<React.SetStateAction<Record<string, number>>>
  messageEndRef: React.RefObject<HTMLDivElement>
  user: import("src/shared/types/user").AppUser | null
  setRooms: React.Dispatch<React.SetStateAction<ChatRoom[]>>
  setActiveRoomId: React.Dispatch<React.SetStateAction<string>>
}

export function useChatSocket({
  activeRoomId, setMessages, setMessagesLoading, setHasMoreHistory, setReplyTo,
  setUnreadByRoom, messageEndRef, user, setRooms, setActiveRoomId,
}: Options) {
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting')
  const [onlineCount, setOnlineCount] = useState(1)
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([])
  const [typingUser, setTypingUser] = useState<string | null>(null)
  const socketRef = useRef<{ close: () => void; sendTyping: () => void } | null>(null)
  const typingTimerRef = useRef<number | null>(null)
  const lastTypingSentRef = useRef(0)

  useEffect(() => {
    if (!activeRoomId) {
      setMessages([])
      return
    }

    let cancelled = false
    setMessagesLoading(true)
    setHasMoreHistory(true)
    setReplyTo(null)
    setOnlineUserIds([])
    setTypingUser(null)
    setUnreadByRoom((prev) => {
      if (!prev[activeRoomId]) return prev
      const next = { ...prev }
      delete next[activeRoomId]
      return next
    })

    void listMessages(activeRoomId)
      .then((list) => {
        if (cancelled) return
        setMessages(list)
        setHasMoreHistory(list.length >= 30)
        window.setTimeout(() => {
          messageEndRef.current?.scrollIntoView({ behavior: 'auto' })
        }, 40)
      })
      .catch((err: Error) => {
        if (!cancelled) toast.error(err.message || 'Không thể tải tin nhắn')
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false)
      })

    const socket = connectRoomWebSocket(activeRoomId, {
      onStatusChange: (status) => {
        if (!cancelled) setWsStatus(status)
      },
      onPresence: (count, userIds) => {
        if (!cancelled) {
          setOnlineCount(count)
          setOnlineUserIds(userIds)
        }
      },
      onTyping: ({ userId, displayName }) => {
        if (cancelled || userId === user?.uid) return
        setTypingUser(displayName || 'Ai đó')
        if (typingTimerRef.current !== null) {
          window.clearTimeout(typingTimerRef.current)
        }
        typingTimerRef.current = window.setTimeout(() => {
          setTypingUser(null)
          typingTimerRef.current = null
        }, 3000)
      },
      onError: (msg) => {
        if (!cancelled) toast.error(msg)
      },
      onMessage: (incoming) => {
        if (cancelled) return
        setTypingUser(null)
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev
          return [...prev, incoming]
        })
        setRooms((prev) =>
          prev.map((r) =>
            r.id === incoming.roomId
              ? {
                  ...r,
                  updatedAt: incoming.createdAt,
                  lastMessage: {
                    id: incoming.id,
                    text:
                      incoming.text ||
                      (incoming.attachments[0]
                        ? `[File] ${incoming.attachments[0].fileName}`
                        : ''),
                    senderName: incoming.senderName,
                    createdAt: incoming.createdAt,
                  },
                }
              : r,
          ),
        )
        window.setTimeout(() => {
          messageEndRef.current?.scrollIntoView({ behavior: 'smooth' })
        }, 50)
      },
      onMessageUpdated: (updated) => {
        if (cancelled) return
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)))
        setRooms((prev) =>
          prev.map((r) =>
            r.id === updated.roomId && r.lastMessage?.id === updated.id
              ? { ...r, lastMessage: { ...r.lastMessage, text: updated.text } }
              : r,
          ),
        )
      },
      onMessageDeleted: (messageId) => {
        if (cancelled) return
        setMessages((prev) => prev.filter((m) => m.id !== messageId))
      },
      onRoomDeleted: (deletedRoomId) => {
        if (cancelled) return
        setRooms((prev) => prev.filter((r) => r.id !== deletedRoomId))
        setActiveRoomId((prev) => (prev === deletedRoomId ? '' : prev))
      },
    })
    socketRef.current = socket

    return () => {
      cancelled = true
      if (typingTimerRef.current !== null) {
        window.clearTimeout(typingTimerRef.current)
        typingTimerRef.current = null
      }
      socketRef.current = null
      socket.close()
    }
  }, [activeRoomId, user?.uid])

  return { onlineUserIds, onlineCount, wsStatus, typingUser, lastTypingSentRef, socketRef }
}
