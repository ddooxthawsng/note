import { useNoteDocument } from './useNoteDocument'
import { useNoteLiveRoom } from './useNoteLiveRoom'
import { useNoteAttachments } from './useNoteAttachments'
import { noteRevisionActions } from './noteRevisionActions'
import { NoteConflictPanel } from './NoteConflictPanel'
import { NoteStatusBar } from './NoteStatusBar'
import { useNoteSharing } from './useNoteSharing'
import { NoteHistoryDialog } from './NoteHistoryDialog'
import { useState } from 'react'
import { X, Trash2, Check, Loader2, Save, FolderOpen, Share2, ListChecks, History, Link2, Eye, Edit3, Paperclip } from 'lucide-react'
import toast from 'react-hot-toast'
import TiptapEditor from '@/tools/notes/components/Editor/TiptapEditor'
import NoteAttachments from '@/tools/notes/components/Editor/NoteAttachments'
import CollaboratorPicker from '@/tools/notes/components/CollaboratorPicker'
import ShareModal from '@/tools/notes/components/ShareModal'
import { getNote, softDeleteNote } from '@/tools/notes/services/noteService'
import { useUiStore } from '@/shared/store/uiStore'
import { cn } from '@/shared/utils/cn'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui'
import CustomSelect from '@/shared/components/CustomSelect'

export type SaveState = 'idle' | 'saving' | 'saved'

function peerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export default function EditorModal() {
  const editingNoteId = useUiStore((s) => s.editingNoteId)
  if (!editingNoteId) return null
  return <EditorModalSession key={editingNoteId} noteId={editingNoteId} />
}

function EditorModalSession({ noteId }: { noteId: string }) {
  const documentState = useNoteDocument({ noteId })
  const {
    loadingNote, setEditingNoteId, note, canEditNow, title, timerRef, wordTimerRef,
    setSaveState, color, isOwner, folderId, isShared, coordinatorRef, mountedRef,
    setNote, syncSavedNote, setConflictNote, setConflictKeepBothHtml,
    setConflictMergedTitle, setShowConflictPreview, setIsDirty, performSave,
    closingRef, metaRef, deletedRef, runCoordinatorSave, conflictNote,
    conflictKeepBothHtml, setTitle, setSharedWith, setSharedPermissions,
    setIsShared, canDelete, canEdit, canUploadFiles, attachments, setFolderId,
    setColor, remoteSyncLabel, markDirty, folders, isDirty, saveState,
    setShareOpen, sharedWith, shareOpen, sharedPermissions, showConflictPreview,
    applyServerNote, wordCount, externalContent, contentVersion,
    handleEditorDocChange, getHtmlRef,
  } = documentState
  const [historyOpen, setHistoryOpen] = useState(false)
  const [selectedHistoryIdx, setSelectedHistoryIdx] = useState(0)

  // Connect on-demand Live Room WS strictly for collaborative/shared notes
  const { livePeers, editingPeers } = useNoteLiveRoom({ noteId, documentState })

  const {
    handleConvertToTasks, handleRestoreHistory, handleResolveKeepBoth, handleResolveKeepMine,
  } = noteRevisionActions({ noteId, setHistoryOpen, documentState })

  const {
    attachmentBusy, attachmentProgress, attachmentInputRef, handleUploadFiles,
    handleDeleteAttachment,
  } = useNoteAttachments({ noteId, documentState })

  async function handleSaveImmediate() {
    await performSave(null, true)
  }

  async function handleClose() {
    if (closingRef.current) return
    const coordinator = coordinatorRef.current!
    if (attachmentBusy) {
      toast('Wait for the Telegram upload to finish.')
      return
    }
    if (coordinator.conflictNote) {
      toast.error('Hãy chọn giữ bản của bạn hoặc tải bản mới nhất trước khi đóng.')
      return
    }
    closingRef.current = true
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (wordTimerRef.current) {
      clearTimeout(wordTimerRef.current)
      wordTimerRef.current = null
    }
    const hadWork = coordinator.dirty || coordinator.saving
    if ((coordinator.dirty || coordinator.saving) && metaRef.current.canEdit && !deletedRef.current) {
      if (coordinator.dirty) setSaveState('saving')
      const flush = await coordinator.flushBeforeClose(runCoordinatorSave)
      if (!mountedRef.current) return
      if (!flush.canClose) {
        closingRef.current = false
        setIsDirty(coordinator.dirty)
        setSaveState('idle')
        if (flush.conflictNote) {
          setConflictNote(flush.conflictNote)
          setNote(flush.conflictNote)
          toast.error('Ghi chú vừa có thay đổi mới ở nơi khác — hãy chọn giữ bản nào trước khi đóng.')
        } else {
          toast.error('Failed to autosave: ' + ((flush.error as Error)?.message ?? 'Unknown error'))
        }
        return
      }
      setIsDirty(false)
      if (hadWork) toast.success('Autosaved before closing!')
    }
    setEditingNoteId(null)
  }

  const { handleToggleShare, handleUpdateCollaborators } = useNoteSharing({
    isOwner,
    coordinatorRef,
    noteId,
    mountedRef,
    setSharedWith,
    setSharedPermissions,
    setNote,
    syncSavedNote,
    isShared,
    metaRef,
    setIsShared,
  })

  async function handleDelete() {
    if (attachmentBusy || !canDelete) return
    deletedRef.current = true
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    if (wordTimerRef.current) {
      clearTimeout(wordTimerRef.current)
      wordTimerRef.current = null
    }
    try {
      await softDeleteNote(noteId)
      toast.success('Moved to trash')
      setEditingNoteId(null)
    } catch (e) {
      deletedRef.current = false
      toast.error((e as Error).message)
    }
  }

  const history = note?.history ?? []

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void handleClose()
      }}
    >
      <DialogContent
        size="5xl"
        hideCloseButton
        overlayClassName="bg-black/45 -[3px]"
        className={cn(
          'flex h-[100dvh] max-h-[100dvh] w-full max-w-none flex-col rounded-none border pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-all shadow-2xl sm:h-[88dvh] sm:max-h-[88dvh] sm:w-[calc(100%-2rem)] sm:max-w-5xl sm:rounded-2xl sm:pt-0 sm:pb-0',
          color === 'red' ? 'bg-[#fdf2f0] border-[#fad2cf] dark:bg-[#291615] dark:border-[#5f2e2a]' :
          color === 'amber' ? 'bg-[#fefaf0] border-[#feebb7] dark:bg-[#2a2015] dark:border-[#624a2f]' :
          color === 'teal' ? 'bg-[#f0faf2] border-[#ceead6] dark:bg-[#15291a] dark:border-[#2c4e38]' :
          color === 'blue' ? 'bg-[#f0f4fa] border-[#d2e3fc] dark:bg-[#151f29] dark:border-[#293d56]' :
          color === 'purple' ? 'bg-[#faf0ff] border-[#ebd4fc] dark:bg-[#211529] dark:border-[#422d56]' :
          'bg-ground border-line',
        )}
      >
        <DialogTitle className="sr-only">{title || 'Note editor'}</DialogTitle>

        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2">
            <button
              onClick={handleClose}
              className="rounded-md p-1.5 text-ink-muted hover:bg-panel hover:text-ink transition-colors"
              aria-label="Close modal"
            >
              <X size={18} />
            </button>
            {note && !isOwner && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
                  canEdit
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : 'bg-accent/10 text-accent-text',
                )}
              >
                {canEdit ? <Edit3 size={11} /> : <Eye size={11} />}
                {canEdit ? 'Có thể sửa' : 'Chỉ xem'}
              </span>
            )}
            {note?.lastEditedBy && (
              <span className="hidden md:inline-flex items-center rounded-full bg-rail px-2.5 py-0.5 text-[11px] text-ink-muted">
                Edited by {note.lastEditedBy}
              </span>
            )}
            {livePeers.length > 0 && (
              <div className="flex items-center gap-1" title={livePeers.map((p) => `${p.displayName}${p.email ? ` (${p.email})` : ''}`).join(', ')}>
                <span className="h-1.5 w-1.5 rounded-full bg-status-ok animate-pulse" />
                <div className="flex -space-x-1.5">
                  {livePeers.slice(0, 4).map((peer) => (
                    <span
                      key={peer.userId}
                      title={`${peer.displayName}${peer.email ? ` (${peer.email})` : ''}`}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-accent/15 text-[10px] font-semibold text-accent-text dark:border-dark"
                    >
                      {peerInitials(peer.displayName)}
                    </span>
                  ))}
                  {livePeers.length > 4 && (
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-panel text-[10px] font-semibold text-ink-muted dark:border-dark">
                      +{livePeers.length - 4}
                    </span>
                  )}
                </div>
              </div>
            )}
            {editingPeers.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 animate-pulse dark:text-amber-300">
                {editingPeers.length === 1
                  ? `${editingPeers[0].displayName} đang sửa...`
                  : `${editingPeers.length} người đang sửa...`}
              </span>
            )}
            {remoteSyncLabel && editingPeers.length === 0 && (
              <span className="hidden sm:inline-flex items-center rounded-full bg-status-ok/15 px-2.5 py-0.5 text-[11px] font-medium text-status-ok">
                {remoteSyncLabel}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
            {/* Folder selection dropdown (owner only) */}
            <div className="flex items-center gap-1.5 text-sm text-ink-muted">
              <FolderOpen size={16} />
              {isOwner ? (
                <CustomSelect
                  size="sm"
                  ariaLabel="Folder"
                  value={folderId || ''}
                  onChange={(val) => {
                    const nextFolder = val || null
                    metaRef.current.folderId = nextFolder
                    setFolderId(nextFolder)
                    markDirty()
                  }}
                  options={[
                    { value: '', label: 'No Folder' },
                    ...folders.map((f) => ({ value: f.id, label: f.name })),
                  ]}
                  className="min-w-[120px]"
                />
              ) : (
                <span className="rounded-md border border-line bg-rail px-2.5 py-1 text-xs font-medium text-ink-muted">
                  {folders.find((f) => f.id === folderId)?.name || 'Shared'}
                </span>
              )}
            </div>

            {/* Save Button */}
            {canEditNow && (
              <button
                onClick={handleSaveImmediate}
                disabled={!isDirty || saveState === 'saving'}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 select-none",
                  isDirty
                    ? "bg-accent text-white hover:bg-accent-hover shadow-sm"
                    : "bg-panel text-ink-muted/50 dark:text-gray-500 cursor-not-allowed"
                )}
              >
                {saveState === 'saving' ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : saveState === 'saved' && !isDirty ? (
                  <Check size={15} className="text-status-ok" />
                ) : (
                  <Save size={15} className={cn(isDirty && "animate-pulse")} />
                )}
                {saveState === 'saved' && !isDirty ? 'Saved' : 'Save'}
              </button>
            )}

            <button
              onClick={() => {
                setHistoryOpen((open) => {
                  const next = !open
                  if (next && noteId) {
                    void getNote(noteId, { bypassCache: true, includeHistory: true })
                      .then((full) => {
                        if (full && mountedRef.current) setNote(full)
                      })
                      .catch(() => undefined)
                  }
                  return next
                })
              }}
              title="Note history"
              className={cn(
                "rounded-md p-2 transition-colors",
                historyOpen
                  ? "bg-accent/10 text-accent-text"
                  : "text-ink-muted hover:bg-panel hover:text-accent-text",
              )}
            >
              <History size={18} />
            </button>

            {/* Convert to tasks Button */}
            {canEditNow && (
              <button
                onClick={handleConvertToTasks}
                title="Convert note to tasks"
                className="rounded-md p-2 text-ink-muted transition-colors hover:bg-panel hover:text-accent-text"
              >
                <ListChecks size={18} />
              </button>
            )}

            {/* Share & Collaborate Button */}
            <button
              onClick={() => {
                setShareOpen((open) => !open)
                setHistoryOpen(false)
              }}
              title="Share & collaborate"
              className={cn(
                "inline-flex items-center gap-1 rounded-md p-2 text-xs font-medium transition-colors animate-fade-in",
                isShared || sharedWith.length > 0
                  ? "text-status-ok bg-status-ok/15 hover:bg-status-ok/20"
                  : "text-ink-muted hover:bg-panel"
              )}
            >
              <Share2 size={18} />
              {sharedWith.length > 0 && <span className="hidden sm:inline">{sharedWith.length}</span>}
            </button>

            {/* Delete Button (Owner only) */}
            {canDelete && (
              <button
                onClick={handleDelete}
                aria-label="Delete note"
                className="rounded-md p-2 text-ink-muted hover:bg-panel hover:text-status-err transition-colors"
              >
                <Trash2 size={18} />
              </button>
            )}
          </div>
        </div>

        <ShareModal
          open={shareOpen}
          title="Chia sẻ & Cộng tác"
          subtitle={
            isOwner
              ? 'Chọn tài khoản và phân quyền Chỉ xem hoặc Chỉnh sửa (không ai có thể xoá bản ghi của bạn).'
              : 'Danh sách tài khoản được chia sẻ trên ghi chú này.'
          }
          onClose={() => setShareOpen(false)}
          footer={
            isOwner ? (
              <button
                type="button"
                onClick={handleToggleShare}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition",
                  isShared
                    ? "bg-status-ok/15 text-status-ok hover:bg-status-ok/20"
                    : "border border-line bg-ground text-ink-body hover:border-accent hover:text-accent-text"
                )}
              >
                <Link2 size={14} />
                {isShared ? 'Đang bật Link công khai (Tắt)' : 'Tạo Link xem công khai'}
              </button>
            ) : null
          }
        >
          <CollaboratorPicker
            sharedWith={sharedWith}
            sharedPermissions={sharedPermissions}
            canEdit={isOwner}
            onChange={handleUpdateCollaborators}
            emptyText="Chưa chia sẻ với tài khoản nào. Chọn tài khoản đã duyệt hoặc nhập email để phân quyền."
          />
        </ShareModal>

        <NoteHistoryDialog
          historyOpen={historyOpen}
          setHistoryOpen={setHistoryOpen}
          history={history}
          selectedHistoryIdx={selectedHistoryIdx}
          setSelectedHistoryIdx={setSelectedHistoryIdx}
          canEdit={canEdit}
          handleRestoreHistory={handleRestoreHistory}
        />

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-8 sm:py-6">
          {loadingNote ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="animate-spin text-accent-text" />
            </div>
          ) : (
            <div className="flex flex-col h-full">
              {conflictNote && (
                <NoteConflictPanel
                  conflictNote={conflictNote}
                  setShowConflictPreview={setShowConflictPreview}
                  showConflictPreview={showConflictPreview}
                  coordinatorRef={coordinatorRef}
                  applyServerNote={applyServerNote}
                  setIsDirty={setIsDirty}
                  setSaveState={setSaveState}
                  setConflictNote={setConflictNote}
                  setConflictKeepBothHtml={setConflictKeepBothHtml}
                  setConflictMergedTitle={setConflictMergedTitle}
                  conflictKeepBothHtml={conflictKeepBothHtml}
                  handleResolveKeepBoth={handleResolveKeepBoth}
                  handleResolveKeepMine={handleResolveKeepMine}
                />
              )}

              <input
                value={title}
                readOnly={!canEditNow}
                onChange={(e) => {
                  const nextTitle = e.target.value
                  metaRef.current.title = nextTitle
                  setTitle(nextTitle)
                  markDirty('title')
                }}
                placeholder="Untitled Note"
                className="mb-1 w-full bg-transparent text-3xl font-semibold tracking-tight text-ink outline-none placeholder:text-ink-faint"
              />

              <NoteStatusBar
                attachmentProgress={attachmentProgress}
                wordCount={wordCount}
                canEditNow={canEditNow}
                metaRef={metaRef}
                setColor={setColor}
                markDirty={markDirty}
                color={color}
              />

              <div className="flex-1">
                {canEditNow && (
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <input
                      ref={attachmentInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? [])
                        if (files.length) void handleUploadFiles(files)
                        e.target.value = ''
                      }}
                    />
                    <button
                      type="button"
                      disabled={!canUploadFiles || attachmentBusy}
                      onClick={() => attachmentInputRef.current?.click()}
                      title={
                        canUploadFiles
                          ? 'Đính kèm tài liệu lên Cloudflare'
                          : 'Bạn chưa được Admin cấp quyền upload tài liệu.'
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-rail px-2.5 py-1 text-xs font-medium text-ink-body transition hover:border-accent/50 hover:text-accent-text disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {attachmentBusy ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />}
                      <span>Đính kèm tài liệu</span>
                    </button>
                    {!canUploadFiles && (
                      <span className="text-xs text-amber-600 dark:text-amber-400">
                        Bạn chưa được Admin cấp quyền upload tài liệu.
                      </span>
                    )}
                  </div>
                )}
                <NoteAttachments
                  attachments={attachments}
                  busy={attachmentBusy}
                  canDelete={canEditNow}
                  onDelete={(attachment) => void handleDeleteAttachment(attachment)}
                />
                <TiptapEditor
                  content={externalContent}
                  contentVersion={contentVersion}
                  onDocChange={handleEditorDocChange}
                  getHtmlRef={getHtmlRef}
                  editable={canEditNow}
                  uploading={attachmentBusy}
                  onUploadFiles={canEditNow ? (files) => handleUploadFiles(files) : undefined}
                />
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
