import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import toast from 'react-hot-toast'
import {
  Bookmark,
  Check,
  CheckCheck,
  Clock,
  Cloud,
  Copy,
  Download,
  Edit3,
  Eye,
  File as FileIcon,
  Loader2,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  Plus,
  Reply,
  Save,
  Send,
  Settings,
  Trash2,
  UploadCloud,
  User,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { isStaffAdmin } from '@/shared/utils/permissions'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/shared/ui'
import { onDataChanged } from '@/shared/lib/localCache'
import { onChatRemoteEvent } from '@/shared/lib/realtimeEvents'
import { subscribeToApprovedUsers, type ApprovedUser } from '@/shared/services/authService'
import { cn } from '@/shared/utils/cn'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'
import { ensureSafePdfBlob, ensureSafeRasterImageBlob } from '@/shared/utils/download'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import AttachmentPreviewModal from './AttachmentPreviewModal'
import {
  canEditOrDeleteChatMessage,
  formatRetentionRemaining,
  resolveRoomDisplayName,
} from './chatHelpers'
import {
  addRoomMembers,
  connectRoomWebSocket,
  createRoom,
  deleteMessage,
  deleteRoom,
  listMessages,
  listRooms,
  removeRoomMember,
  sendMessage,
  updateMessage,
  updateRoom,
  type WsConnectionStatus,
} from './chatService'
import {
  downloadChatAttachment,
  fetchAttachmentBlob,
  fetchStorageQuota,
  formatChatBytes,
  getCachedStorageQuota,
  isPreviewableAttachment,
  routeFileTarget,
  uploadChatAttachment,
  type StorageQuota,
} from './fileTransferService'
import NewChatModal from './NewChatModal'
import type {
  ChatAttachment,
  ChatMessage,
  ChatRoom,
  ChatRoomType,
  UploadProgressItem,
} from './types'

export default function ChatToolPage() {
  const { user } = useAuth()
  const isAdmin = isStaffAdmin(user)
  const canUploadFiles = hasFeaturePermission(user, 'storageUpload')
  const [quota, setQuota] = useState<StorageQuota | null>(null)
  const [rooms, setRooms] = useState<ChatRoom[]>([])
  const [roomsLoading, setRoomsLoading] = useState(true)
  const [activeRoomId, setActiveRoomId] = useState<string>('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(false)

  // Admin room CRUD & member management state
  const [manageRoomOpen, setManageRoomOpen] = useState(false)
  const [manageRoomName, setManageRoomName] = useState('')
  const [approvedUsers, setApprovedUsers] = useState<ApprovedUser[]>([])
  const [selectedAddUids, setSelectedAddUids] = useState<Set<string>>(new Set())
  const [roomActionBusy, setRoomActionBusy] = useState(false)

  // Admin message CRUD state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingMsgText, setEditingMsgText] = useState('')
  const [savingMsgEdit, setSavingMsgEdit] = useState(false)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [hasMoreHistory, setHasMoreHistory] = useState(true)

  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting')
  const [onlineCount, setOnlineCount] = useState(1)
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([])
  const [typingUser, setTypingUser] = useState<string | null>(null)
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({})

  const [draftText, setDraftText] = useState('')
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const [uploadQueue, setUploadQueue] = useState<UploadProgressItem[]>([])
  const [sending, setSending] = useState(false)
  const [draggingOver, setDraggingOver] = useState(false)

  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [downloadingIds, setDownloadingIds] = useState<Record<string, number>>({})
  const [roomCtxMenu, setRoomCtxMenu] = useState<{
    room: ChatRoom
    x: number
    y: number
  } | null>(null)
  const [msgCtxMenu, setMsgCtxMenu] = useState<{
    msg: ChatMessage
    x: number
    y: number
  } | null>(null)

  const [previewState, setPreviewState] = useState<{
    attachment: ChatAttachment | null
    url: string | null
    kind: 'image' | 'pdf' | null
  }>({ attachment: null, url: null, kind: null })

  const fileInputRef = useRef<HTMLInputElement>(null)
  const messageEndRef = useRef<HTMLDivElement>(null)
  const dragDepthRef = useRef(0)
  const socketRef = useRef<{ close: () => void; sendTyping: () => void } | null>(null)
  const typingTimerRef = useRef<number | null>(null)
  const lastTypingSentRef = useRef(0)
  const roomsRef = useRef(rooms)
  roomsRef.current = rooms
  const activeRoomIdRef = useRef(activeRoomId)
  activeRoomIdRef.current = activeRoomId

  const messageById = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages],
  )
  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId],
  )

  const dmPeer = useMemo(() => {
    if (activeRoom?.type !== 'dm') return null
    return activeRoom.members.find((m) => m.uid && m.uid !== user?.uid) ?? null
  }, [activeRoom, user?.uid])

  const isDmPeerOnline = useMemo(
    () => Boolean(dmPeer && onlineUserIds.includes(dmPeer.uid)),
    [dmPeer, onlineUserIds],
  )

  const sortedRooms = useMemo(() => {
    const seen = new Set<string>()
    const deduped = rooms.filter((r) => {
      if (!r.id || seen.has(r.id)) return false
      seen.add(r.id)
      return true
    })
    const quick = deduped.filter((r) => r.type === 'quick_drop')
    quick.sort((a, b) => {
      const aOwn = a.ownerId === user?.uid || a.id === `qd-${user?.uid}` ? 0 : 1
      const bOwn = b.ownerId === user?.uid || b.id === `qd-${user?.uid}` ? 0 : 1
      if (aOwn !== bOwn) return aOwn - bOwn
      return b.updatedAt - a.updatedAt
    })
    const others = deduped
      .filter((r) => r.type !== 'quick_drop')
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return [...quick, ...others]
  }, [rooms, user?.uid])

  const quickDropCount = useMemo(
    () => sortedRooms.filter((r) => r.type === 'quick_drop').length,
    [sortedRooms],
  )

  const loadRooms = useCallback(async (silent = false) => {
    if (!silent) setRoomsLoading(true)
    try {
      const list = await listRooms()
      setRooms(list)
      setActiveRoomId((prev) => {
        if (prev && list.some((r) => r.id === prev)) return prev
        const quick = list.find((r) => r.type === 'quick_drop')
        return quick?.id ?? list[0]?.id ?? ''
      })
    } catch (err) {
      if (!silent) {
        toast.error((err as Error).message || 'Không thể tải danh sách phòng chat')
      }
    } finally {
      if (!silent) setRoomsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRooms()
  }, [loadRooms])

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

  useEffect(() => {
    let active = true
    void getCachedStorageQuota().then((cached) => {
      if (active && cached) setQuota(cached)
    })
    const refreshQuota = () => {
      void fetchStorageQuota()
        .then((q) => {
          if (active) setQuota(q)
        })
        .catch(() => undefined)
    }
    refreshQuota()
    const unsub = onDataChanged('storage', refreshQuota)
    return () => {
      active = false
      unsub()
    }
  }, [])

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

  const stageFiles = useCallback(
    (files: FileList | File[]) => {
      if (!canUploadFiles) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
        return
      }
      const incoming = Array.from(files).filter((f) => f.size > 0)
      if (incoming.length === 0) return

      const items: UploadProgressItem[] = incoming.map((file) => ({
        id: crypto.randomUUID(),
        file,
        target: routeFileTarget(file.size, quota?.backend),
        progress: 0,
        status: 'staged',
      }))
      setUploadQueue((prev) => [...prev, ...items])
    },
    [canUploadFiles, quota?.backend],
  )

  // Global window Ctrl+V paste handler for instant screenshots / files
  useEffect(() => {
    function handleWindowPaste(e: ClipboardEvent) {
      const files = e.clipboardData?.files
      if (!files || files.length === 0) return
      e.preventDefault()
      if (!canUploadFiles) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
        return
      }
      stageFiles(files)
      toast.success(`Đã thêm ${files.length} file từ clipboard`)
    }
    window.addEventListener('paste', handleWindowPaste)
    return () => window.removeEventListener('paste', handleWindowPaste)
  }, [canUploadFiles, stageFiles])

  // Revoke preview object URL on unmount/change
  useEffect(() => {
    const currentUrl = previewState.url
    return () => {
      if (currentUrl) URL.revokeObjectURL(currentUrl)
    }
  }, [previewState.url])

  async function handleLoadOlder() {
    if (!activeRoomId || messages.length === 0 || loadingOlder) return
    setLoadingOlder(true)
    try {
      const oldestTs = messages[0].createdAt
      const older = await listMessages(activeRoomId, oldestTs)
      if (older.length === 0) {
        setHasMoreHistory(false)
      } else {
        setMessages((prev) => {
          const existing = new Set(prev.map((m) => m.id))
          const uniqueOlder = older.filter((m) => !existing.has(m.id))
          return [...uniqueOlder, ...prev]
        })
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải thêm lịch sử')
    } finally {
      setLoadingOlder(false)
    }
  }

  async function handleSend() {
    if (!activeRoomId || sending) return
    const trimmed = draftText.trim()
    const pendingFiles = uploadQueue.filter((item) => item.status !== 'done')
    const readyAttachments = uploadQueue
      .filter((item) => item.status === 'done' && item.attachment)
      .map((item) => item.attachment as ChatAttachment)

    if (!trimmed && pendingFiles.length === 0 && readyAttachments.length === 0) {
      return
    }

    setSending(true)
    try {
      const uploadedAttachments: ChatAttachment[] = [...readyAttachments]

      for (const item of pendingFiles) {
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading', error: undefined } : q)),
        )
        try {
          const attachment = await uploadChatAttachment(item.file, activeRoomId, (pct) => {
            setUploadQueue((prev) =>
              prev.map((q) => (q.id === item.id ? { ...q, progress: pct } : q)),
            )
          })
          uploadedAttachments.push(attachment)
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === item.id ? { ...q, status: 'done', progress: 100, attachment } : q,
            ),
          )
        } catch (err) {
          const errMsg = (err as Error).message || 'Upload failed'
          setUploadQueue((prev) =>
            prev.map((q) => (q.id === item.id ? { ...q, status: 'error', error: errMsg } : q)),
          )
          toast.error(`${item.file.name}: ${errMsg}`)
          setSending(false)
          return
        }
      }

      const created = await sendMessage(activeRoomId, {
        text: trimmed,
        replyToId: replyTo?.id ?? null,
        attachments: uploadedAttachments,
      })

      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]))
      setDraftText('')
      setReplyTo(null)
      setUploadQueue([])
      window.setTimeout(() => {
        messageEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 50)
    } catch (err) {
      toast.error((err as Error).message || 'Gửi tin nhắn thất bại')
    } finally {
      setSending(false)
    }
  }

  useEffect(() => {
    if (!manageRoomOpen || !isAdmin || !activeRoom) return
    setManageRoomName(activeRoom.name)
    setSelectedAddUids(new Set())
    return subscribeToApprovedUsers((list) => {
      setApprovedUsers(list)
    })
  }, [manageRoomOpen, isAdmin, activeRoom])

  async function handleSaveMessageEdit(msg: ChatMessage) {
    if (!canEditOrDeleteChatMessage(msg, activeRoom?.type, user) || !activeRoomId || savingMsgEdit) {
      return
    }
    const trimmed = editingMsgText.trim()
    if (!trimmed) {
      toast.error('Nội dung tin nhắn không được trống')
      return
    }
    setSavingMsgEdit(true)
    try {
      const updated = await updateMessage(activeRoomId, msg.id, trimmed)
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? updated : m)))
      setEditingMsgId(null)
      setEditingMsgText('')
      toast.success('Đã cập nhật tin nhắn')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể sửa tin nhắn')
    } finally {
      setSavingMsgEdit(false)
    }
  }

  async function handleDeleteMessage(msg: ChatMessage) {
    if (!canEditOrDeleteChatMessage(msg, activeRoom?.type, user) || !activeRoomId) return
    const confirmed = await confirmDialog(
      'Xóa tin nhắn này?',
      'Hành động này sẽ xóa vĩnh viễn tin nhắn khỏi phòng chat.',
      'Delete',
    )
    if (!confirmed) return
    try {
      await deleteMessage(activeRoomId, msg.id)
      setMessages((prev) => prev.filter((m) => m.id !== msg.id))
      toast.success('Đã xóa tin nhắn')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa tin nhắn')
    }
  }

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

  async function handleCopyMessage(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.text)
      setCopiedMsgId(msg.id)
      window.setTimeout(() => setCopiedMsgId(null), 1500)
    } catch {
      toast.error('Không thể copy')
    }
  }

  async function handleDownload(attachment: ChatAttachment) {
    setDownloadingIds((prev) => ({ ...prev, [attachment.id]: 1 }))
    try {
      await downloadChatAttachment(attachment, (pct) => {
        setDownloadingIds((prev) => ({ ...prev, [attachment.id]: pct }))
      })
      toast.success(`Đã tải ${attachment.fileName}`)
    } catch (err) {
      toast.error((err as Error).message || 'Tải file thất bại')
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev }
        delete next[attachment.id]
        return next
      })
    }
  }

  async function handlePreview(attachment: ChatAttachment) {
    const kind = isPreviewableAttachment(attachment)
    if (!kind) return
    setDownloadingIds((prev) => ({ ...prev, [attachment.id]: 1 }))
    try {
      const blob = await fetchAttachmentBlob(attachment, (pct) => {
        setDownloadingIds((prev) => ({ ...prev, [attachment.id]: pct }))
      })
      const safeBlob =
        kind === 'pdf'
          ? await ensureSafePdfBlob(blob)
          : await ensureSafeRasterImageBlob(blob, attachment.mimeType)
      const url = URL.createObjectURL(safeBlob)
      setPreviewState({ attachment, url, kind })
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xem trước file')
    } finally {
      setDownloadingIds((prev) => {
        const next = { ...prev }
        delete next[attachment.id]
        return next
      })
    }
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    if (!e.dataTransfer.types.includes('Files')) return
    dragDepthRef.current += 1
    setDraggingOver(true)
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDraggingOver(false)
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    dragDepthRef.current = 0
    setDraggingOver(false)
    if (e.dataTransfer.files?.length) {
      if (!canUploadFiles) {
        toast.error('Bạn chưa được Admin cấp quyền upload tài liệu.')
        return
      }
      stageFiles(e.dataTransfer.files)
    }
  }

  const sidebarContent = (
    <>
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent-text">
            Realtime Chat
          </p>
          <h2 className="text-xl font-normal text-ink">
            Quick Drop & Rooms
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false)
            setNewChatOpen(true)
          }}
          title={isAdmin ? 'Tạo cuộc trò chuyện hoặc nhóm mới' : 'Nhắn tin 1-1 mới'}
          className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-xs font-medium text-accent-text transition hover:bg-accent/15"
        >
          <Plus size={14} />
          <span>{isAdmin ? 'Mới' : 'Nhắn tin'}</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2.5">
        {roomsLoading ? (
          <div className="flex items-center justify-center py-8 text-xs text-ink-muted">
            <Loader2 size={16} className="mr-2 animate-spin text-accent-text" />
            Đang tải phòng...
          </div>
        ) : sortedRooms.length === 0 ? (
          <div className="p-4 text-center text-xs text-ink-muted">
            Chưa có phòng chat nào.
          </div>
        ) : (
          sortedRooms.map((room) => {
            const isActive = room.id === activeRoomId
            const unreadCount = unreadByRoom[room.id] ?? 0
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => {
                  setActiveRoomId(room.id)
                  markRoomRead(room.id)
                  setDrawerOpen(false)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setRoomCtxMenu({ room, x: e.clientX, y: e.clientY })
                }}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition',
                  isActive
                    ? 'bg-accent/10 text-accent-text'
                    : 'text-ink-body hover:bg-panel',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                    isActive
                      ? 'bg-accent/15 text-accent-text'
                      : 'bg-panel text-ink-muted',
                  )}
                >
                  {room.type === 'quick_drop' ? (
                    <Bookmark size={16} />
                  ) : room.type === 'group' ? (
                    <Users size={16} />
                  ) : (
                    <User size={16} />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <span className={cn('truncate text-sm', isActive ? 'font-semibold' : 'font-medium text-ink')}>
                      {room.type === 'quick_drop' && quickDropCount > 1 && room.id !== `qd-${user?.uid}`
                        ? `${room.name || 'Quick Drop'} · ${room.id.slice(-4)}`
                        : resolveRoomDisplayName(room, user?.uid)}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {unreadCount > 0 && !isActive && (
                        <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-status-err px-1.5 py-0.5 text-[10px] font-bold text-white">
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                      {room.type === 'quick_drop' && (
                        <span className="rounded bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent-text">
                          Pinned
                        </span>
                      )}
                    </div>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-ink-muted">
                    {room.lastMessage?.text ||
                      (room.type === 'dm'
                        ? 'Bắt đầu nhắn tin 1-1 (lưu 7 ngày)'
                        : 'Drop files, links, or notes here')}
                  </p>
                </div>
              </button>
            )
          })
        )}
      </div>
    </>
  )

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden p-1.5 sm:p-2.5 animate-fade-in-up">
      <div className="flex min-h-0 w-full flex-1 overflow-hidden rounded-2xl border border-line bg-panel shadow-sm">
        {/* Desktop Sidebar */}
        <aside className="hidden md:flex w-72 shrink-0 flex-col border-r border-line bg-ground">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer Sheet */}
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent side="left" hideCloseButton className="flex w-72 max-w-[85vw] flex-col p-0 md:hidden">
            <SheetTitle className="sr-only">Danh sách phòng chat</SheetTitle>
            {sidebarContent}
          </SheetContent>
        </Sheet>

        {/* Main Chat Pane */}
        <section
          className="relative flex min-h-0 flex-1 flex-col"
          onDragEnter={handleDragEnter}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {/* Drag & Drop Full-Area Overlay */}
          {draggingOver && (
            <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-accent/15 border-2 border-dashed border-accent rounded-2xl m-2 animate-fade-in">
              <UploadCloud size={44} className="text-accent-text" />
              <p className="mt-2 text-2xl text-ink">
                {canUploadFiles ? 'Thả file để gửi ngay' : 'Chưa được cấp quyền upload'}
              </p>
              <p className="text-xs text-ink-muted">
                {canUploadFiles
                  ? `Upload lên Cloudflare (${quota ? `tối đa ${formatChatBytes(quota.maxFileBytes)} / file` : 'R2 / D1'})`
                  : 'Bạn chưa được Admin cấp quyền upload tài liệu.'}
              </p>
            </div>
          )}

          {/* Calm Single-Line Room Header */}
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

          {/* Message Stream */}
          <div className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto p-3 sm:p-5">
            {hasMoreHistory && messages.length >= 30 && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => void handleLoadOlder()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-3 py-1 text-xs font-medium text-ink-muted transition hover:text-ink"
                >
                  {loadingOlder && <Loader2 size={12} className="animate-spin" />}
                  <span>Load earlier messages</span>
                </button>
              </div>
            )}

            {messagesLoading ? (
              <div className="flex h-full items-center justify-center text-sm text-ink-muted">
                <Loader2 size={20} className="mr-2 animate-spin text-accent-text" />
                Đang tải tin nhắn...
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center text-ink-muted">
                <MessageSquare size={36} className="mb-2 text-accent-text/50" />
                <p className="text-xl text-ink">
                  Chưa có tin nhắn nào
                </p>
                <p className="mt-1 max-w-sm text-xs">
                  Kéo thả file vào đây, nhấn <kbd className="rounded border px-1">Ctrl+V</kbd> để dán ảnh chụp màn hình, hoặc nhập tin nhắn bên dưới.
                </p>
                {activeRoom?.type === 'dm' && (
                  <p className="mt-2 inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-200">
                    <Clock size={11} />
                    <span>Tin nhắn trò chuyện 1-1 được lưu trữ tự động trong 7 ngày.</span>
                  </p>
                )}
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = msg.senderId === user?.uid
                const repliedMsg = msg.replyToId
                  ? messageById.get(msg.replyToId) ?? null
                  : null
                return (
                  <div
                    key={msg.id}
                    className={cn('group flex flex-col', isMine ? 'items-end' : 'items-start')}
                  >
                    <div className="mb-1 flex items-center gap-2 px-1 text-[11px] text-ink-muted">
                      <span className="font-medium text-ink-body">
                        {isMine ? 'You' : msg.senderName}
                      </span>
                      <span
                        title={
                          activeRoom?.type === 'dm'
                            ? formatRetentionRemaining(
                                msg.createdAt,
                                Date.now(),
                                activeRoom.retentionDays ?? 7,
                              )
                            : undefined
                        }
                      >
                        {formatTime(msg.createdAt)}
                      </span>
                    </div>

                    <div
                      onContextMenu={(e) => {
                        e.preventDefault()
                        setMsgCtxMenu({ msg, x: e.clientX, y: e.clientY })
                      }}
                      className={cn(
                        'relative max-w-[88%] sm:max-w-[75%] rounded-2xl border px-3.5 py-2.5 shadow-sm',
                        isMine
                          ? 'border-accent/30 bg-accent/10 text-ink'
                          : 'border-line bg-ground text-ink',
                      )}
                    >
                      {/* Hover Actions */}
                      <div
                        className={cn(
                          'absolute -top-3 z-10 flex items-center gap-1 rounded-lg border border-line bg-ground px-1 py-0.5 opacity-100 shadow-sm transition md:opacity-0 md:group-hover:opacity-100',
                          isMine ? 'right-1' : 'left-1',
                        )}
                      >
                        <button
                          type="button"
                          title="Reply"
                          onClick={() => setReplyTo(msg)}
                          className="rounded p-1 text-ink-muted hover:text-accent-text"
                        >
                          <Reply size={13} />
                        </button>
                        {msg.text && (
                          <button
                            type="button"
                            title="Copy text"
                            onClick={() => void handleCopyMessage(msg)}
                            className="rounded p-1 text-ink-muted hover:text-accent-text"
                          >
                            {copiedMsgId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                        )}
                        {canEditOrDeleteChatMessage(msg, activeRoom?.type, user) && (
                          <>
                            <button
                              type="button"
                              title="Sửa tin nhắn"
                              onClick={() => {
                                setEditingMsgId(msg.id)
                                setEditingMsgText(msg.text)
                              }}
                              className="rounded p-1 text-ink-muted hover:text-accent-text"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              title="Xóa tin nhắn"
                              onClick={() => void handleDeleteMessage(msg)}
                              className="rounded p-1 text-ink-muted hover:text-status-err"
                            >
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>

                      {repliedMsg && (
                        <div className="mb-2 rounded-lg border-l-2 border-accent bg-panel px-2.5 py-1 text-xs text-ink-muted">
                          <span className="font-semibold">{repliedMsg.senderName}: </span>
                          <span className="line-clamp-1">
                            {repliedMsg.text || repliedMsg.attachments[0]?.fileName || 'Attachment'}
                          </span>
                        </div>
                      )}

                      {editingMsgId === msg.id ? (
                        <div className="space-y-2 min-w-[220px]">
                          <textarea
                            rows={2}
                            value={editingMsgText}
                            onChange={(e) => setEditingMsgText(e.target.value)}
                            className="w-full rounded-lg border border-accent/50 bg-ground px-2.5 py-1.5 text-sm text-ink outline-none"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={savingMsgEdit}
                              onClick={() => {
                                setEditingMsgId(null)
                                setEditingMsgText('')
                              }}
                              className="rounded-lg border border-line px-2 py-1 text-xs text-ink-muted hover:bg-panel"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              disabled={savingMsgEdit || !editingMsgText.trim()}
                              onClick={() => void handleSaveMessageEdit(msg)}
                              className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                            >
                              {savingMsgEdit ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                              <span>Lưu</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        msg.text && (
                          <p className="select-text whitespace-pre-wrap break-words text-sm leading-relaxed">
                            {msg.text}
                          </p>
                        )
                      )}

                      {msg.attachments.length > 0 && (
                        <div className={cn('space-y-2', msg.text && 'mt-2.5')}>
                          {msg.attachments.map((att) => {
                            const previewKind = isPreviewableAttachment(att)
                            const dlProgress = downloadingIds[att.id]
                            return (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-ground p-2.5"
                              >
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent-text">
                                    <FileIcon size={17} />
                                  </span>
                                  <div className="min-w-0">
                                    <div className="truncate text-xs font-semibold text-ink">
                                      {att.fileName}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
                                      <span>{formatChatBytes(att.sizeBytes)}</span>
                                      <span>·</span>
                                      <span
                                        className={cn(
                                          'inline-flex items-center gap-1 rounded-full px-1.5 py-0.2 font-medium',
                                          att.storageType === 'r2'
                                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                            : 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
                                        )}
                                      >
                                        <Cloud size={10} />
                                        <span>
                                          {att.storageType === 'r2'
                                            ? 'Cloudflare R2'
                                            : att.storageType === 'd1'
                                              ? 'Cloudflare D1'
                                              : 'Cloudflare'}
                                        </span>
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  {previewKind && (
                                    <button
                                      type="button"
                                      disabled={dlProgress !== undefined}
                                      onClick={() => void handlePreview(att)}
                                      title="Preview"
                                      className="rounded-lg border border-line px-2 py-1 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
                                    >
                                      <Eye size={13} />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={dlProgress !== undefined}
                                    onClick={() => void handleDownload(att)}
                                    title="Download"
                                    className="inline-flex items-center gap-1 rounded-lg bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/25 disabled:opacity-60"
                                  >
                                    {dlProgress !== undefined ? (
                                      <>
                                        <Loader2 size={12} className="animate-spin" />
                                        <span>{dlProgress}%</span>
                                      </>
                                    ) : (
                                      <>
                                        <Download size={13} />
                                        <span className="hidden sm:inline">Tải</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })
            )}
            <div ref={messageEndRef} />
          </div>

          {/* Composer & Staging Queue */}
          <div className="shrink-0 border-t border-line bg-ground p-3 sm:px-5">
            {typingUser && (
              <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] italic text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
                <span>{typingUser} đang nhập...</span>
              </div>
            )}
            {replyTo && (
              <div className="mb-2 flex items-center justify-between rounded-xl border border-accent/30 bg-accent/5 px-3 py-1.5 text-xs">
                <div className="min-w-0 truncate text-ink-body">
                  Replying to <span className="font-semibold">{replyTo.senderName}</span>:{' '}
                  {replyTo.text || replyTo.attachments[0]?.fileName || 'Attachment'}
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTo(null)}
                  className="ml-2 rounded p-0.5 text-ink-muted hover:text-ink"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {uploadQueue.length > 0 && (
              <div className="mb-2.5 flex flex-wrap gap-2">
                {uploadQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-w-[210px] max-w-xs flex-1 flex-col gap-1 rounded-xl border border-line bg-ground p-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-ink">
                        {item.file.name}
                      </span>
                      <button
                        type="button"
                        disabled={item.status === 'uploading'}
                        onClick={() =>
                          setUploadQueue((prev) => prev.filter((q) => q.id !== item.id))
                        }
                        className="rounded p-0.5 text-ink-muted hover:text-status-err disabled:opacity-40"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-ink-muted">
                      <span>{formatChatBytes(item.file.size)}</span>
                      <span className="font-medium text-accent-text">
                        {item.target === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'} ·{' '}
                        {item.status === 'uploading'
                          ? `${item.progress}%`
                          : item.status === 'done'
                            ? 'Ready'
                            : item.status === 'error'
                              ? 'Failed'
                              : 'Queued'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-active">
                      <div
                        className={cn(
                          'h-full transition-all duration-200',
                          item.status === 'error' ? 'bg-status-err' : 'bg-accent',
                        )}
                        style={{
                          width: `${item.status === 'staged' ? 0 : item.progress}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2">
              <button
                type="button"
                disabled={!activeRoom || sending || !canUploadFiles}
                onClick={() => fileInputRef.current?.click()}
                title={
                  canUploadFiles
                    ? 'Attach files'
                    : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
                }
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-ground text-ink-body transition hover:border-accent/50 hover:text-accent-text disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Paperclip size={17} />
              </button>

              <textarea
                rows={1}
                value={draftText}
                disabled={!activeRoom}
                onChange={(e) => {
                  const val = e.target.value
                  setDraftText(val)
                  if (val.trim().length > 0 && Date.now() - lastTypingSentRef.current > 2000) {
                    lastTypingSentRef.current = Date.now()
                    socketRef.current?.sendTyping()
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
                placeholder={
                  activeRoom
                    ? 'Nhập tin nhắn, kéo thả file hoặc Ctrl+V để dán ảnh...'
                    : 'Chọn phòng chat để bắt đầu...'
                }
                className="max-h-32 min-h-[40px] flex-1 resize-none rounded-xl border border-line bg-ground px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-accent"
              />

              <button
                type="button"
                disabled={
                  !activeRoom ||
                  sending ||
                  (!draftText.trim() && uploadQueue.length === 0)
                }
                onClick={() => void handleSend()}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-medium text-white shadow-sm transition hover:bg-accent-hover active:scale-95 disabled:opacity-50"
              >
                {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
          </div>
        </section>
      </div>

      <NewChatModal
        open={newChatOpen}
        currentUid={user?.uid ?? ''}
        allowGroup={isAdmin}
        onClose={() => setNewChatOpen(false)}
        onCreate={handleCreateRoom}
      />

      {/* Admin Room & Member Management Modal */}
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

      <AttachmentPreviewModal
        attachment={previewState.attachment}
        previewUrl={previewState.url}
        kind={previewState.kind}
        onClose={() => setPreviewState({ attachment: null, url: null, kind: null })}
        onDownload={(att) => void handleDownload(att)}
      />

      {/* Right-click context menu for chat rooms */}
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

      {/* Right-click context menu for message bubbles */}
      <FloatingPopover
        open={Boolean(msgCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setMsgCtxMenu(null)
        }}
        point={msgCtxMenu ? { x: msgCtxMenu.x, y: msgCtxMenu.y } : null}
        modal={false}
        className="min-w-[184px] p-1"
      >
        {msgCtxMenu && (
          <div className="flex flex-col text-xs">
            <button
              type="button"
              onClick={() => {
                const target = msgCtxMenu.msg
                setMsgCtxMenu(null)
                setReplyTo(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Reply size={13} className="text-ink-muted" />
              <span>Trả lời / Quote</span>
            </button>
            {msgCtxMenu.msg.text && (
              <button
                type="button"
                onClick={() => {
                  const target = msgCtxMenu.msg
                  setMsgCtxMenu(null)
                  void handleCopyMessage(target)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Copy tin nhắn</span>
              </button>
            )}
            {canEditOrDeleteChatMessage(msgCtxMenu.msg, activeRoom?.type, user) && (
              <>
                <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    const target = msgCtxMenu.msg
                    setMsgCtxMenu(null)
                    setEditingMsgId(target.id)
                    setEditingMsgText(target.text)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <Edit3 size={13} className="text-ink-muted" />
                  <span>Sửa tin nhắn</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = msgCtxMenu.msg
                    setMsgCtxMenu(null)
                    void handleDeleteMessage(target)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-status-err transition hover:bg-status-err/10"
                >
                  <Trash2 size={13} />
                  <span>Xóa tin nhắn...</span>
                </button>
              </>
            )}
          </div>
        )}
      </FloatingPopover>
    </div>
  )
}

function formatTime(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}
