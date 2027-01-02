import type { ChatMessage } from './types'
import { useRoomManagement } from './useRoomManagement'
import { useChatSocket } from './useChatSocket'
import { ChatMessage as RoomMessage } from './ChatMessage'
import { useChatFiles } from './useChatFiles'
import { RoomHeader } from './RoomHeader'
import { RoomComposer } from './RoomComposer'
import { RoomSettings } from './RoomSettings'
import { RoomMenu } from './RoomMenu'
import { RoomMessageMenu } from './RoomMessageMenu'
import { useChatRoomList } from './useChatRoomList'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  Bookmark, Clock, Loader2, MessageSquare, Plus, UploadCloud,
  User, Users
} from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { isStaffAdmin } from '@/shared/utils/permissions'
import {
  Sheet,
  SheetContent,
  SheetTitle
} from '@/shared/ui'
import { onDataChanged } from '@/shared/lib/localCache'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import AttachmentPreviewModal from './AttachmentPreviewModal'
import {
  canEditOrDeleteChatMessage, resolveRoomDisplayName
} from './chatHelpers'
import {
  deleteMessage, listMessages,
  listRooms, sendMessage,
  updateMessage
} from './chatService'
import {
  fetchStorageQuota,
  formatChatBytes,
  getCachedStorageQuota, uploadChatAttachment,
  type StorageQuota
} from './fileTransferService'
import NewChatModal from './NewChatModal'
import type {
  ChatAttachment, ChatRoom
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

  // Admin message CRUD state
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingMsgText, setEditingMsgText] = useState('')
  const [savingMsgEdit, setSavingMsgEdit] = useState(false)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [hasMoreHistory, setHasMoreHistory] = useState(true)
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({})

  const [draftText, setDraftText] = useState('')
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null)
  const {
    uploadQueue, setUploadQueue, handleDragEnter, handleDragLeave, handleDrop, draggingOver,
    fileInputRef, stageFiles, downloadingIds, handlePreview, handleDownload, previewState,
    setPreviewState,
  } = useChatFiles({ canUploadFiles, quota })
  const [sending, setSending] = useState(false)

  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)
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
  const messageEndRef = useRef<HTMLDivElement>(null)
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

  const { onlineUserIds, onlineCount, wsStatus, typingUser, lastTypingSentRef, socketRef } = useChatSocket({
    activeRoomId, setMessages, setMessagesLoading, setHasMoreHistory, setReplyTo,
    setUnreadByRoom, messageEndRef, user, setRooms, setActiveRoomId,
  })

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

  useChatRoomList({
    loadRooms,
    roomsRef,
    activeRoomIdRef,
    setUnreadByRoom,
    setRooms,
  })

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

  const {
    markRoomRead, setManageRoomOpen, roomActionBusy, handleRenameRoomById,
    handleDeleteRoomById, handleCreateRoom, manageRoomOpen, handleRenameActiveRoom,
    manageRoomName, setManageRoomName, handleRemoveMember, selectedAddUids,
    handleAddSelectedMembers, approvedUsers, setSelectedAddUids, handleDeleteActiveRoom,
  } = useRoomManagement({
    isAdmin, activeRoom, setRooms, setUnreadByRoom, activeRoomIdRef, user, roomsRef,
    setActiveRoomId, setDrawerOpen,
  })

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

  async function handleCopyMessage(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.text)
      setCopiedMsgId(msg.id)
      window.setTimeout(() => setCopiedMsgId(null), 1500)
    } catch {
      toast.error('Không thể copy')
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
          <RoomHeader
            setDrawerOpen={setDrawerOpen}
            activeRoom={activeRoom}
            user={user}
            isDmPeerOnline={isDmPeerOnline}
            onlineCount={onlineCount}
            wsStatus={wsStatus}
            fileInputRef={fileInputRef}
            stageFiles={stageFiles}
            canUploadFiles={canUploadFiles}
            quota={quota}
            hasMoreHistory={hasMoreHistory}
            messages={messages}
            loadingOlder={loadingOlder}
            handleLoadOlder={handleLoadOlder}
            isAdmin={isAdmin}
            setManageRoomOpen={setManageRoomOpen}
            roomActionBusy={roomActionBusy}
            handleRenameRoomById={handleRenameRoomById}
            handleDeleteRoomById={handleDeleteRoomById}
          />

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
                  <RoomMessage
                    key={msg.id}
                    msg={msg}
                    isMine={isMine}
                    activeRoom={activeRoom}
                    setMsgCtxMenu={setMsgCtxMenu}
                    setReplyTo={setReplyTo}
                    handleCopyMessage={handleCopyMessage}
                    copiedMsgId={copiedMsgId}
                    user={user}
                    setEditingMsgId={setEditingMsgId}
                    setEditingMsgText={setEditingMsgText}
                    handleDeleteMessage={handleDeleteMessage}
                    repliedMsg={repliedMsg}
                    editingMsgId={editingMsgId}
                    editingMsgText={editingMsgText}
                    savingMsgEdit={savingMsgEdit}
                    handleSaveMessageEdit={handleSaveMessageEdit}
                    downloadingIds={downloadingIds}
                    handlePreview={handlePreview}
                    handleDownload={handleDownload}
                  />
                )
              })
            )}
            <div ref={messageEndRef} />
          </div>

          {/* Composer & Staging Queue */}
          <RoomComposer
            typingUser={typingUser}
            replyTo={replyTo}
            setReplyTo={setReplyTo}
            uploadQueue={uploadQueue}
            setUploadQueue={setUploadQueue}
            activeRoom={activeRoom}
            sending={sending}
            canUploadFiles={canUploadFiles}
            fileInputRef={fileInputRef}
            draftText={draftText}
            setDraftText={setDraftText}
            lastTypingSentRef={lastTypingSentRef}
            socketRef={socketRef}
            handleSend={handleSend}
          />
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
      <RoomSettings
        isAdmin={isAdmin}
        manageRoomOpen={manageRoomOpen}
        activeRoom={activeRoom}
        roomActionBusy={roomActionBusy}
        setManageRoomOpen={setManageRoomOpen}
        handleRenameActiveRoom={handleRenameActiveRoom}
        manageRoomName={manageRoomName}
        setManageRoomName={setManageRoomName}
        handleRemoveMember={handleRemoveMember}
        selectedAddUids={selectedAddUids}
        handleAddSelectedMembers={handleAddSelectedMembers}
        approvedUsers={approvedUsers}
        setSelectedAddUids={setSelectedAddUids}
        handleDeleteActiveRoom={handleDeleteActiveRoom}
      />

      <AttachmentPreviewModal
        attachment={previewState.attachment}
        previewUrl={previewState.url}
        kind={previewState.kind}
        onClose={() => setPreviewState({ attachment: null, url: null, kind: null })}
        onDownload={(att) => void handleDownload(att)}
      />

      {/* Right-click context menu for chat rooms */}
      <RoomMenu
        roomCtxMenu={roomCtxMenu}
        setRoomCtxMenu={setRoomCtxMenu}
        unreadByRoom={unreadByRoom}
        markRoomRead={markRoomRead}
        user={user}
        isAdmin={isAdmin}
        setActiveRoomId={setActiveRoomId}
        setManageRoomOpen={setManageRoomOpen}
        roomActionBusy={roomActionBusy}
        handleRenameRoomById={handleRenameRoomById}
        handleDeleteRoomById={handleDeleteRoomById}
      />

      {/* Right-click context menu for message bubbles */}
      <RoomMessageMenu
        msgCtxMenu={msgCtxMenu}
        setMsgCtxMenu={setMsgCtxMenu}
        setReplyTo={setReplyTo}
        handleCopyMessage={handleCopyMessage}
        activeRoom={activeRoom}
        user={user}
        setEditingMsgId={setEditingMsgId}
        setEditingMsgText={setEditingMsgText}
        handleDeleteMessage={handleDeleteMessage}
      />
    </div>
  )
}
