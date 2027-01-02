import { QuickChatComposer } from './QuickChatComposer'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { escapeHtml } from '@/shared/utils/format'
import {
  Check,
  Clock,
  Cloud,
  Copy, ExternalLink, FilePlus2,
  Loader2,
  MessageSquareText, Plus, UploadCloud,
  X
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { useAuth } from '@/shared/hooks/useAuth'
import { onDataChanged } from '@/shared/lib/localCache'
import { onChatRemoteEvent } from '@/shared/lib/realtimeEvents'
import { cn } from '@/shared/utils/cn'
import { isStaffAdmin } from '@/shared/utils/permissions'
import { resolveRoomDisplayName } from '@/tools/chat/chatHelpers'
import {
  connectRoomWebSocket,
  createRoom,
  listMessages,
  listRooms,
  sendMessage,
  type WsConnectionStatus,
} from '@/tools/chat/chatService'
import NewChatModal from '@/tools/chat/NewChatModal'
import {
  downloadChatAttachment, fetchStorageQuota,
  formatChatBytes,
  getCachedStorageQuota, routeFileTarget,
  uploadChatAttachment,
  type StorageQuota
} from '@/tools/chat/fileTransferService'
import type {
  ChatAttachment,
  ChatMessage,
  ChatRoom,
  ChatRoomType,
  UploadProgressItem,
} from '@/tools/chat/types'
import { createNote } from '@/tools/notes/services/noteService'
import { QuickChatAttachmentCard } from './QuickChatAttachmentCard'


function buildNoteFromMessage(msg: ChatMessage): { title: string; content: string } {
  const trimmed = msg.text.trim()
  const firstLine = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)

  const title = firstLine
    ? firstLine.length > 60
      ? `${firstLine.slice(0, 57)}...`
      : firstLine
    : msg.attachments[0]?.fileName || 'Quick Chat Note'

  const parts: string[] = []
  if (trimmed) {
    parts.push(`<p>${escapeHtml(trimmed).replace(/\r?\n/g, '<br>')}</p>`)
  }
  if (msg.attachments.length > 0) {
    const attachmentNames = msg.attachments.map((att) => escapeHtml(att.fileName)).join(', ')
    parts.push(`<p><strong>Tệp đính kèm:</strong> ${attachmentNames}</p>`)
  }

  return {
    title,
    content: parts.join('') || '<p></p>',
  }
}

function formatMessageTime(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export default function NotesQuickChat() {
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const canUploadFiles = isStaffAdmin(user) || Boolean(user?.canUpload)
  const [quota, setQuota] = useState<StorageQuota | null>(null)
  const navigate = useNavigate()

  const [isOpen, setIsOpen] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [rooms, setRooms] = useState<ChatRoom[]>([])
  const [roomsLoading, setRoomsLoading] = useState(false)
  const [activeRoomId, setActiveRoomId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('closed')
  const [unreadCount, setUnreadCount] = useState(0)

  const [draftText, setDraftText] = useState('')
  const [uploadQueue, setUploadQueue] = useState<UploadProgressItem[]>([])
  const [sending, setSending] = useState(false)
  const [draggingOver, setDraggingOver] = useState(false)
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
  const [savingNoteMsgId, setSavingNoteMsgId] = useState<string | null>(null)
  const [downloadingIds, setDownloadingIds] = useState<Record<string, number>>({})

  const isOpenRef = useRef(isOpen)
  isOpenRef.current = isOpen
  const activeRoomIdRef = useRef(activeRoomId)
  activeRoomIdRef.current = activeRoomId
  const roomsRef = useRef(rooms)
  roomsRef.current = rooms
  const seenMessageIdsRef = useRef<Set<string>>(new Set())
  const hasLoadedRoomsRef = useRef(false)
  const hasLoadedQuotaRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const messageEndRef = useRef<HTMLDivElement>(null)
  const dragDepthRef = useRef(0)

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId],
  )

  const roomOptions = useMemo(() => {
    const quick = rooms.filter((r) => r.type === 'quick_drop')
    const others = rooms
      .filter((r) => r.type !== 'quick_drop')
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return [...quick, ...others].map((room) => ({
      value: room.id,
      label: resolveRoomDisplayName(room, user?.uid, { shortQuickDrop: true }),
    }))
  }, [rooms, user?.uid])

  const refreshRooms = useCallback(async (silent = false) => {
    if (!silent) setRoomsLoading(true)
    try {
      const list = await listRooms()
      hasLoadedRoomsRef.current = true
      setRooms(list)
      setActiveRoomId((prev) => {
        if (prev && list.some((r) => r.id === prev)) return prev
        const quick = list.find((r) => r.type === 'quick_drop')
        return quick?.id ?? list[0]?.id ?? ''
      })
    } catch {
      hasLoadedRoomsRef.current = false
      // Silently ignore background fetch failures when chat API is unavailable
    } finally {
      if (!silent) setRoomsLoading(false)
    }
  }, [])

  // Reset state on auth change; defer actual rooms fetch until popover opens
  useEffect(() => {
    hasLoadedRoomsRef.current = false
    hasLoadedQuotaRef.current = false
    if (!uid) {
      setRooms([])
      setActiveRoomId('')
      setMessages([])
      setUnreadCount(0)
      setQuota(null)
      setWsStatus('closed')
    }
  }, [uid])

  // Load chat rooms lazily only when the QuickChat popover is opened
  useEffect(() => {
    if (!uid || !isOpen) return
    if (hasLoadedRoomsRef.current) return
    hasLoadedRoomsRef.current = true
    void refreshRooms(false)
  }, [uid, isOpen, refreshRooms])

  // Keep lightweight remote chat listener active even when closed so unread badge stays live
  useEffect(() => {
    if (!uid) return
    return onChatRemoteEvent((event) => {
      const roomId = event.roomId
      if (!isOpenRef.current) {
        if (!roomId || event.reason === 'room_created' || !roomsRef.current.some((r) => r.id === roomId)) {
          hasLoadedRoomsRef.current = false
        }
        if (event.reason === 'message') {
          setUnreadCount((count) => count + 1)
        }
        return
      }

      const exists = Boolean(roomId && roomsRef.current.some((r) => r.id === roomId))
      if (!roomId || event.reason === 'room_created' || !exists) {
        void refreshRooms(true)
      } else if (event.reason === 'message' && roomId !== activeRoomIdRef.current) {
        const now = Date.now()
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
  }, [uid, refreshRooms])

  // Load messages & connect room WebSocket ONLY while popover is open
  useEffect(() => {
    if (!uid || !activeRoomId) {
      setMessages([])
      setWsStatus('closed')
      return
    }
    if (!isOpen) {
      setWsStatus('closed')
      return
    }

    let cancelled = false
    setMessagesLoading(true)

    void listMessages(activeRoomId)
      .then((list) => {
        if (cancelled) return
        list.forEach((m) => seenMessageIdsRef.current.add(m.id))
        setMessages(list)
        if (isOpenRef.current) {
          window.setTimeout(() => {
            messageEndRef.current?.scrollIntoView({ behavior: 'auto' })
          }, 40)
        }
      })
      .catch((err: Error) => {
        if (!cancelled && isOpenRef.current) {
          toast.error(err.message || 'Không thể tải tin nhắn')
        }
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false)
      })

    const socket = connectRoomWebSocket(activeRoomId, {
      onStatusChange: (status) => {
        if (!cancelled) setWsStatus(status)
      },
      onError: (msg) => {
        if (!cancelled && isOpenRef.current) toast.error(msg)
      },
      onMessage: (incoming) => {
        if (cancelled) return
        seenMessageIdsRef.current.add(incoming.id)

        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev
          return [...prev, incoming]
        })

        if (isOpenRef.current) {
          window.setTimeout(() => {
            messageEndRef.current?.scrollIntoView({ behavior: 'smooth' })
          }, 40)
        }
      },
    })

    return () => {
      cancelled = true
      socket.close()
    }
  }, [uid, isOpen, activeRoomId])

  // Reset unread counter and scroll to bottom when opening popover
  useEffect(() => {
    if (!isOpen) return
    setUnreadCount(0)
    window.setTimeout(() => {
      messageEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }, 40)
  }, [isOpen])

  // Defer storage quota fetch until popover is opened
  useEffect(() => {
    if (!uid || !isOpen) return
    let active = true
    void getCachedStorageQuota().then((cached) => {
      if (active && cached) setQuota(cached)
    })
    const refreshQuota = () => {
      void fetchStorageQuota()
        .then((q) => {
          if (active) {
            hasLoadedQuotaRef.current = true
            setQuota(q)
          }
        })
        .catch(() => {
          hasLoadedQuotaRef.current = false
        })
    }
    if (!hasLoadedQuotaRef.current) {
      hasLoadedQuotaRef.current = true
      refreshQuota()
    }
    const unsub = onDataChanged('storage', refreshQuota)
    return () => {
      active = false
      unsub()
    }
  }, [uid, isOpen])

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

  // Attach Ctrl+V paste handler ONLY when popover is open so TiptapEditor image paste is untouched when closed
  useEffect(() => {
    if (!isOpen) return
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
  }, [canUploadFiles, isOpen, stageFiles])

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
          const errMsg = (err as Error).message || 'Tải lên thất bại'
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
        attachments: uploadedAttachments,
      })

      seenMessageIdsRef.current.add(created.id)
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]))
      setDraftText('')
      setUploadQueue([])
      window.setTimeout(() => {
        messageEndRef.current?.scrollIntoView({ behavior: 'smooth' })
      }, 40)
    } catch (err) {
      toast.error((err as Error).message || 'Gửi tin nhắn thất bại')
    } finally {
      setSending(false)
    }
  }

  async function handleCopyMessage(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.text)
      setCopiedMsgId(msg.id)
      toast.success('Đã sao chép nội dung!')
      window.setTimeout(() => setCopiedMsgId(null), 1500)
    } catch {
      toast.error('Không thể sao chép')
    }
  }

  async function handleSaveAsNote(msg: ChatMessage) {
    if (!user || savingNoteMsgId) return
    setSavingNoteMsgId(msg.id)
    try {
      const { title, content } = buildNoteFromMessage(msg)
      await createNote(user.uid, { title, content })
      toast.success('Đã lưu thành Note!')
    } catch (err) {
      toast.error((err as Error).message || 'Lưu Note thất bại')
    } finally {
      setSavingNoteMsgId(null)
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

  async function handleCreateQuickChatRoom(input: {
    type: ChatRoomType
    name?: string
    memberUids: string[]
  }) {
    const room = await createRoom(input)
    setRooms((prev) => [room, ...prev.filter((r) => r.id !== room.id)])
    setActiveRoomId(room.id)
    toast.success(`Đã mở ${resolveRoomDisplayName(room, user?.uid, { shortQuickDrop: true })}`)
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

  if (!user) return null

  return (
    <>
      <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 md:bottom-6 md:right-6 z-40">
      {/* Floating Trigger Button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Mở khung chat nhanh"
          title="Mở khung chat nhanh"
          className="group relative flex min-h-[48px] min-w-[48px] h-12 w-12 md:h-14 md:w-14 items-center justify-center rounded-full bg-accent text-accent-ink shadow-popover transition-[background-color,transform] duration-150 hover:bg-accent-hover active:scale-95"
        >
          <span className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-tr from-white/0 via-white/15 to-white/0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
          <MessageSquareText size={22} className="relative z-10 transition-transform duration-200 group-hover:scale-105" />

          {/* Live WS connection indicator dot */}
          <span
            title={
              wsStatus === 'connected'
                ? 'Đã kết nối realtime'
                : wsStatus === 'closed'
                  ? 'Mở chat để kết nối realtime'
                  : 'Đang kết nối...'
            }
            className={cn(
              'absolute bottom-0.5 right-0.5 z-20 h-3 w-3 rounded-full border-2 border-line dark:border-dark',
              wsStatus === 'connected'
                ? 'bg-emerald-500'
                : wsStatus === 'connecting' || wsStatus === 'reconnecting'
                  ? 'bg-amber-500 animate-pulse'
                  : 'bg-gray-400',
            )}
          />

          {/* Unread badge count */}
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 z-20 flex min-h-[20px] min-w-[20px] items-center justify-center rounded-full bg-status-err px-1.5 text-[10px] font-bold text-white shadow-sm ring-2 ring-ground">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      )}

      {/* Popover Chat Panel */}
      {isOpen && (
        <div
          onDragEnter={handleDragEnter}
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="relative flex w-[calc(100vw-2rem)] sm:w-[420px] h-[540px] max-h-[78dvh] flex-col overflow-hidden rounded-2xl border border-line bg-ground shadow-2xl animate-scale-in"
        >
          {/* Drag & Drop Overlay */}
          {draggingOver && (
            <div className="pointer-events-none absolute inset-0 z-30 m-2 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent/15 animate-fade-in">
              <UploadCloud size={36} className="text-accent-text" />
              <p className="mt-2 text-xl text-ink">
                {canUploadFiles ? 'Thả file để gửi ngay' : 'Chưa được cấp quyền upload'}
              </p>
              <p className="text-[11px] text-ink-muted">
                {canUploadFiles
                  ? `Upload lên Cloudflare (${quota ? `tối đa ${formatChatBytes(quota.maxFileBytes)} / file` : 'R2 / D1'})`
                  : 'Bạn chưa được Admin cấp quyền upload tài liệu.'}
              </p>
            </div>
          )}

          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-rail px-3 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                title={wsStatus === 'connected' ? 'Realtime connected' : wsStatus}
                className={cn(
                  'h-2.5 w-2.5 shrink-0 rounded-full',
                  wsStatus === 'connected'
                    ? 'bg-emerald-500'
                    : wsStatus === 'connecting' || wsStatus === 'reconnecting'
                      ? 'bg-amber-500 animate-pulse'
                      : 'bg-gray-400',
                )}
              />
              {roomsLoading ? (
                <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                  <Loader2 size={13} className="animate-spin text-accent-text" />
                  Đang tải phòng...
                </span>
              ) : (
                <CustomSelect
                  size="sm"
                  value={activeRoomId}
                  options={roomOptions}
                  onChange={(val) => setActiveRoomId(val)}
                  placeholder="Chọn phòng..."
                  ariaLabel="Chọn phòng chat"
                  className="min-w-0 flex-1 max-w-[230px]"
                />
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {activeRoom?.type === 'dm' && (
                <span
                  title="Tin nhắn 1-1 tự động lưu trữ trong 7 ngày"
                  className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200"
                >
                  <Clock size={10} />
                  <span>Lưu {activeRoom.retentionDays ?? 7} ngày</span>
                </span>
              )}
              {quota && activeRoom?.type !== 'dm' && (
                <span
                  title={`Đã dùng ${formatChatBytes(quota.usedBytes)} / ${formatChatBytes(quota.limitBytes)}`}
                  className="hidden sm:inline-flex items-center gap-1 rounded-full border border-line bg-ground px-2 py-0.5 text-[10px] font-medium text-ink-muted"
                >
                  <Cloud size={10} className="text-accent-text" />
                  <span>Còn {formatChatBytes(quota.remainingBytes)}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                title={isStaffAdmin(user) ? 'Tạo cuộc trò chuyện mới' : 'Nhắn tin 1-1 mới'}
                aria-label="Tạo cuộc trò chuyện mới"
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-accent-text"
              >
                <Plus size={16} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false)
                  navigate('/tools/chat')
                }}
                title="Mở toàn màn hình Chat"
                aria-label="Mở toàn màn hình Chat"
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-accent-text"
              >
                <ExternalLink size={16} />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Đóng"
                aria-label="Đóng khung chat nhanh"
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* Message List */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {messagesLoading ? (
              <div className="flex h-full items-center justify-center text-xs text-ink-muted">
                <Loader2 size={18} className="mr-2 animate-spin text-accent-text" />
                Đang tải tin nhắn...
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center text-ink-muted">
                <MessageSquareText size={30} className="mb-2 text-accent-text/50" />
                <p className="text-lg text-ink">
                  Chưa có tin nhắn nào
                </p>
                <p className="mt-1 text-xs">
                  Kéo thả file hoặc nhấn <kbd className="rounded border px-1">Ctrl+V</kbd> để gửi ảnh nhanh.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isMine = msg.senderId === user.uid
                const canSaveNote = Boolean(msg.text.trim() || msg.attachments.length > 0)
                return (
                  <div
                    key={msg.id}
                    className={cn('flex flex-col', isMine ? 'items-end' : 'items-start')}
                  >
                    <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px] text-ink-muted">
                      <span className="font-medium text-ink-body">
                        {isMine ? 'Bạn' : msg.senderName}
                      </span>
                      <span>·</span>
                      <span>{formatMessageTime(msg.createdAt)}</span>
                    </div>

                    <div
                      className={cn(
                        'max-w-[90%] rounded-2xl border px-3 py-2 shadow-sm',
                        isMine
                          ? 'border-accent/30 bg-accent/10 text-ink'
                          : 'border-line bg-rail text-ink',
                      )}
                    >
                      {msg.text && (
                        <p className="select-text whitespace-pre-wrap break-words text-xs sm:text-sm leading-relaxed">
                          {msg.text}
                        </p>
                      )}

                      {msg.attachments.length > 0 && (
                        <div className={cn('space-y-1.5', msg.text && 'mt-2')}>
                          {msg.attachments.map((att) => (
                            <QuickChatAttachmentCard
                              key={att.id}
                              attachment={att}
                              downloadProgress={downloadingIds[att.id]}
                              onDownload={(a) => void handleDownload(a)}
                            />
                          ))}
                        </div>
                      )}

                      {/* Action bar per message */}
                      <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1 border-t border-line pt-1">
                        {msg.text && (
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-muted transition hover:bg-ground hover:text-accent-text"
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <Check size={11} className="text-emerald-500" />
                                <span>Đã chép</span>
                              </>
                            ) : (
                              <>
                                <Copy size={11} />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                        {canSaveNote && (
                          <button
                            type="button"
                            disabled={savingNoteMsgId === msg.id}
                            onClick={() => void handleSaveAsNote(msg)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-accent-text transition hover:bg-accent/10 disabled:opacity-50"
                          >
                            {savingNoteMsgId === msg.id ? (
                              <Loader2 size={11} className="animate-spin" />
                            ) : (
                              <FilePlus2 size={11} />
                            )}
                            <span>Lưu thành Note</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })
            )}
            <div ref={messageEndRef} />
          </div>

          {/* Composer & Staged Files */}
          <QuickChatComposer
            uploadQueue={uploadQueue}
            setUploadQueue={setUploadQueue}
            fileInputRef={fileInputRef}
            stageFiles={stageFiles}
            activeRoomId={activeRoomId}
            sending={sending}
            canUploadFiles={canUploadFiles}
            draftText={draftText}
            setDraftText={setDraftText}
            handleSend={handleSend}
          />
        </div>
      )}
      </div>

      <NewChatModal
        open={newChatOpen}
        currentUid={user.uid}
        allowGroup={isStaffAdmin(user)}
        onClose={() => setNewChatOpen(false)}
        onCreate={handleCreateQuickChatRoom}
      />
    </>
  )
}
