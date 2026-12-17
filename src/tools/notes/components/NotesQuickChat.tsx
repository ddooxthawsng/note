import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  Check,
  Clock,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FilePlus2,
  Loader2,
  MessageSquareText,
  Paperclip,
  Plus,
  Send,
  UploadCloud,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { useAuth } from '@/shared/hooks/useAuth'
import { onDataChanged } from '@/shared/lib/localCache'
import { onChatRemoteEvent } from '@/shared/lib/realtimeEvents'
import { cn } from '@/shared/utils/cn'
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
  downloadChatAttachment,
  fetchAttachmentBlob,
  fetchStorageQuota,
  formatChatBytes,
  getCachedStorageQuota,
  isPreviewableAttachment,
  routeFileTarget,
  uploadChatAttachment,
  type StorageQuota,
} from '@/tools/chat/fileTransferService'
import type {
  ChatAttachment,
  ChatMessage,
  ChatRoom,
  ChatRoomType,
  UploadProgressItem,
} from '@/tools/chat/types'
import { createNote } from '@/tools/notes/services/noteService'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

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

interface AttachmentCardProps {
  attachment: ChatAttachment
  downloadProgress?: number
  onDownload: (attachment: ChatAttachment) => void
}

function QuickChatAttachmentCard({
  attachment,
  downloadProgress,
  onDownload,
}: AttachmentCardProps) {
  const isImage = isPreviewableAttachment(attachment) === 'image'
  const [thumbUrl, setThumbUrl] = useState<string | null>(null)
  const [thumbLoading, setThumbLoading] = useState(false)

  useEffect(() => {
    if (!isImage) return
    let active = true
    let objectUrl: string | null = null
    setThumbLoading(true)

    void fetchAttachmentBlob(attachment)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setThumbUrl(objectUrl)
      })
      .catch(() => {
        // Fallback to standard file card when preview cannot be fetched
      })
      .finally(() => {
        if (active) setThumbLoading(false)
      })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [attachment, isImage])

  const isCloud = attachment.storageType === 'r2'

  return (
    <div className="rounded-xl border border-hairline/80 bg-canvas/90 p-2 dark:border-gray-700 dark:bg-dark-elevated/90">
      {isImage && (thumbUrl || thumbLoading) && (
        <div className="mb-1.5 overflow-hidden rounded-lg border border-hairline/60 bg-canvas-soft/60 dark:border-gray-700 dark:bg-dark/60">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={attachment.fileName}
              className="max-h-36 w-full object-cover"
            />
          ) : (
            <div className="flex h-20 items-center justify-center text-[11px] text-ink-muted">
              <Loader2 size={14} className="mr-1.5 animate-spin text-primary" />
              Đang tải ảnh...
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <FileIcon size={14} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-ink dark:text-gray-100">
              {attachment.fileName}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
              <span>{formatChatBytes(attachment.sizeBytes)}</span>
              <span>·</span>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium',
                  isCloud
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
                )}
              >
                <Cloud size={10} />
                <span>
                  {attachment.storageType === 'r2'
                    ? 'Cloudflare R2'
                    : attachment.storageType === 'd1'
                      ? 'Cloudflare D1'
                      : 'Cloudflare'}
                </span>
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={downloadProgress !== undefined}
          onClick={() => onDownload(attachment)}
          title="Tải xuống"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary/15 px-2 py-1 text-[11px] font-medium text-primary transition hover:bg-primary/25 disabled:opacity-60"
        >
          {downloadProgress !== undefined ? (
            <>
              <Loader2 size={12} className="animate-spin" />
              <span>{downloadProgress}%</span>
            </>
          ) : (
            <>
              <Download size={12} />
              <span>Tải</span>
            </>
          )}
        </button>
      </div>
    </div>
  )
}

export default function NotesQuickChat() {
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const canUploadFiles = user?.role === 'admin' || Boolean(user?.canUpload)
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
      <div className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-40">
      {/* Floating Trigger Button */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Mở khung chat nhanh"
          title="Mở khung chat nhanh"
          className="group relative flex min-h-[48px] min-w-[48px] h-12 w-12 md:h-14 md:w-14 items-center justify-center rounded-full bg-gradient-to-tr from-primary via-primary to-accent-teal text-white shadow-lg transition-transform duration-200 hover:scale-105 hover:shadow-xl active:scale-95"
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
              'absolute bottom-0.5 right-0.5 z-20 h-3 w-3 rounded-full border-2 border-canvas dark:border-dark',
              wsStatus === 'connected'
                ? 'bg-emerald-500'
                : wsStatus === 'connecting' || wsStatus === 'reconnecting'
                  ? 'bg-amber-500 animate-pulse'
                  : 'bg-gray-400',
            )}
          />

          {/* Unread badge count */}
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 z-20 flex min-h-[20px] min-w-[20px] items-center justify-center rounded-full bg-error px-1.5 text-[10px] font-bold text-white shadow-sm ring-2 ring-canvas dark:ring-dark">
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
          className="relative flex w-[calc(100vw-2rem)] sm:w-[420px] h-[540px] max-h-[78vh] flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas/95 shadow-2xl backdrop-blur-xl dark:border-gray-800 dark:bg-dark-elevated/95 animate-scale-in"
        >
          {/* Drag & Drop Overlay */}
          {draggingOver && (
            <div className="pointer-events-none absolute inset-0 z-30 m-2 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-primary bg-primary/15 backdrop-blur-sm animate-fade-in">
              <UploadCloud size={36} className="text-primary" />
              <p className="mt-2 font-serif text-xl text-ink dark:text-gray-100">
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
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline/80 bg-canvas-soft/60 px-3 py-2.5 dark:border-gray-800 dark:bg-dark/60">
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
                  <Loader2 size={13} className="animate-spin text-primary" />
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
                  className="hidden sm:inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark-elevated"
                >
                  <Cloud size={10} className="text-primary" />
                  <span>Còn {formatChatBytes(quota.remainingBytes)}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                title={user.role === 'admin' ? 'Tạo cuộc trò chuyện mới' : 'Nhắn tin 1-1 mới'}
                aria-label="Tạo cuộc trò chuyện mới"
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-primary dark:hover:bg-dark"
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
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-primary dark:hover:bg-dark"
              >
                <ExternalLink size={16} />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Đóng"
                aria-label="Đóng khung chat nhanh"
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* Message List */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
            {messagesLoading ? (
              <div className="flex h-full items-center justify-center text-xs text-ink-muted">
                <Loader2 size={18} className="mr-2 animate-spin text-primary" />
                Đang tải tin nhắn...
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center text-ink-muted">
                <MessageSquareText size={30} className="mb-2 text-primary/50" />
                <p className="font-serif text-lg text-ink dark:text-gray-200">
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
                      <span className="font-medium text-ink-body dark:text-gray-300">
                        {isMine ? 'Bạn' : msg.senderName}
                      </span>
                      <span>·</span>
                      <span>{formatMessageTime(msg.createdAt)}</span>
                    </div>

                    <div
                      className={cn(
                        'max-w-[90%] rounded-2xl border px-3 py-2 shadow-sm',
                        isMine
                          ? 'border-primary/30 bg-primary/10 text-ink dark:bg-primary/20 dark:text-gray-100'
                          : 'border-hairline bg-canvas-soft/80 text-ink dark:border-gray-800 dark:bg-dark/80 dark:text-gray-100',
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
                      <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1 border-t border-hairline/50 pt-1 dark:border-gray-700/60">
                        {msg.text && (
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-muted transition hover:bg-canvas hover:text-primary dark:hover:bg-dark-elevated"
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
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary transition hover:bg-primary/10 disabled:opacity-50"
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
          <div className="shrink-0 border-t border-hairline/80 bg-canvas-soft/60 p-2.5 dark:border-gray-800 dark:bg-dark/60">
            {uploadQueue.length > 0 && (
              <div className="mb-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {uploadQueue.map((item) => (
                  <div
                    key={item.id}
                    className="flex min-w-[165px] flex-1 flex-col gap-1 rounded-xl border border-hairline bg-canvas p-1.5 dark:border-gray-700 dark:bg-dark-elevated"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[11px] font-medium text-ink dark:text-gray-100">
                        {item.file.name}
                      </span>
                      <button
                        type="button"
                        disabled={item.status === 'uploading'}
                        onClick={() =>
                          setUploadQueue((prev) => prev.filter((q) => q.id !== item.id))
                        }
                        aria-label={`Bỏ ${item.file.name}`}
                        className="rounded p-0.5 text-ink-muted hover:text-error disabled:opacity-40"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-ink-muted">
                      <span>{formatChatBytes(item.file.size)}</span>
                      <span className="font-medium text-primary">
                        {item.target === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'} ·{' '}
                        {item.status === 'uploading'
                          ? `${item.progress}%`
                          : item.status === 'done'
                            ? 'Sẵn sàng'
                            : item.status === 'error'
                              ? 'Lỗi'
                              : 'Chờ gửi'}
                      </span>
                    </div>
                    <div className="h-1 w-full overflow-hidden rounded-full bg-canvas-strong dark:bg-dark">
                      <div
                        className={cn(
                          'h-full transition-all duration-200',
                          item.status === 'error' ? 'bg-error' : 'bg-primary',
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

            <div className="flex items-end gap-1.5">
              <button
                type="button"
                disabled={!activeRoomId || sending || !canUploadFiles}
                onClick={() => fileInputRef.current?.click()}
                title={
                  canUploadFiles
                    ? 'Đính kèm file'
                    : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
                }
                aria-label="Đính kèm file"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-canvas text-ink-body transition hover:border-primary/50 hover:text-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-300"
              >
                <Paperclip size={16} />
              </button>

              <textarea
                rows={1}
                value={draftText}
                disabled={!activeRoomId}
                onChange={(e) => setDraftText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
                placeholder={
                  activeRoomId
                    ? 'Nhắn nhanh, thả file hoặc Ctrl+V...'
                    : 'Chưa có phòng chat...'
                }
                className="max-h-24 min-h-[36px] flex-1 resize-none rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs sm:text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />

              <button
                type="button"
                disabled={
                  !activeRoomId ||
                  sending ||
                  (!draftText.trim() && uploadQueue.length === 0)
                }
                onClick={() => void handleSend()}
                aria-label="Gửi tin nhắn"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary text-white shadow-sm transition hover:bg-primary-hover active:scale-95 disabled:opacity-50"
              >
                {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>

      <NewChatModal
        open={newChatOpen}
        currentUid={user.uid}
        allowGroup={user.role === 'admin'}
        onClose={() => setNewChatOpen(false)}
        onCreate={handleCreateQuickChatRoom}
      />
    </>
  )
}
