import { useAiRanking } from './useAiRanking'
import { conversationActions } from './conversationActions'
import { useAiPrompt } from './useAiPrompt'
import { ConversationList } from './ConversationList'
import { useAiWorkspace } from './useAiWorkspace'
import { ModelRanking } from './ModelRanking'
import { AiMessages } from './AiMessages'
import { ConversationMenu } from './ConversationMenu'
import { AiMessageMenu } from './AiMessageMenu'
import { useAvailableModels } from './useAvailableModels'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { escapeHtml } from '@/shared/utils/format'
import {
  AlertTriangle,
  ArchiveRestore, Bot,
  Check,
  Code2,
  Copy,
  Download, ImagePlus,
  Loader2,
  Menu,
  MessageSquarePlus,
  MoreHorizontal, RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Trophy,
  X
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger, Sheet,
  SheetContent,
  SheetTitle
} from '@/shared/ui'
import {
  FREE_AI_MODELS, type AiModality, type AiProvider, type AiSearchSource
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { createNote } from '@/tools/notes/services/noteService'
import AiCodeEditorPanel from './components/AiCodeEditorPanel'
import { MAX_IMAGES_PER_MSG, MODALITY_LABELS, formatKb } from './aiConversation'
import type { WorkspaceTab, StoredMessage, AiConversation } from './aiConversation'

export default function AiChatToolPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)

  const canRanking = hasFeaturePermission(user, 'aiRanking')
  const canCodeEdit = hasFeaturePermission(user, 'aiCodeEditor')

  const [tab, setTab] = useState<WorkspaceTab>('chat')
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const remoteAiPrefs = useUserPrefsStore((s) => s.prefs.ai)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

  const [provider, setProvider] = useState<AiProvider>(() =>
    (remoteAiPrefs?.provider as AiProvider) || 'cloudflare',
  )
  const [model, setModel] = useState<string>(() => remoteAiPrefs?.model || FREE_AI_MODELS[0])

  const [searchWorkspace, setSearchWorkspace] = useState<boolean>(() =>
    typeof remoteAiPrefs?.searchWorkspace === 'boolean' ? remoteAiPrefs.searchWorkspace : true,
  )

  const aiPrefsHydratedRef = useRef<string | null>(null)
  const userMutatedSearchRef = useRef(false)
  const userMutatedModelRef = useRef(false)
  const {
    enabledModels, activeSession, providerModels, quota, setSessions, setActiveId,
    sessionsRef, activeIdRef, setTrashedSessions, retention, loadWorkspaceMeta, setQuota,
    loadingSessions, sessions, trashedSessions,
  } = useAiWorkspace({ userMutatedModelRef, setProvider, setModel })

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid || !remoteAiPrefs) return
    if (aiPrefsHydratedRef.current === user.uid) return
    aiPrefsHydratedRef.current = user.uid
    if (!userMutatedSearchRef.current && typeof remoteAiPrefs.searchWorkspace === 'boolean') {
      setSearchWorkspace(remoteAiPrefs.searchWorkspace)
    }
    if (!userMutatedModelRef.current && remoteAiPrefs.provider && remoteAiPrefs.model) {
      if (enabledModels.length === 0) {
        setProvider(remoteAiPrefs.provider as AiProvider)
        setModel(remoteAiPrefs.model)
      } else {
        const matched = enabledModels.find(
          (em) => em.provider === remoteAiPrefs.provider && em.id === remoteAiPrefs.model,
        )
        const fallback = matched ?? enabledModels[0]
        setProvider(fallback.provider)
        setModel(fallback.id)
      }
    }
  }, [enabledModels, prefsHydratedUid, remoteAiPrefs, user?.uid])
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null)
  const [sessionCtxMenu, setSessionCtxMenu] = useState<{
    session: AiConversation
    x: number
    y: number
  } | null>(null)
  const [msgCtxMenu, setMsgCtxMenu] = useState<{
    msg: StoredMessage
    x: number
    y: number
  } | null>(null)

  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (tab === 'chat') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [activeSession?.messages.length, tab])

  const { availableModelOptions } = useAvailableModels({
    enabledModels,
    providerModels,
    model,
    provider,
  })

  const selectedModelMeta = useMemo(
    () =>
      availableModelOptions.find((m) => m.provider === provider && m.value === model) ?? {
        compositeKey: `${provider}::${model}`,
        value: model,
        label: model,
        provider,
        free: true,
        modalities: ['chat'] as AiModality[],
      },
    [availableModelOptions, model, provider],
  )

  const isFreeCfBlocked =
    selectedModelMeta.provider === 'cloudflare' && quota?.status === 'blocked'

  const {
    createNewChat, confirmTrashSession, handleCopyConversationMarkdown,
    handleExportConversationMarkdown, handleRestoreSession, handleDeletePermanent,
  } = conversationActions({
    setSessions, setActiveId, setTab, setMobileSidebarOpen, sessionsRef, activeIdRef,
    setTrashedSessions, model, retention, loadWorkspaceMeta,
  })

  const {
    handleSend, sending, setIsDragOver, attachImageFiles, isDragOver, pendingImages,
    setPendingImages, imgInputRef, compressingImg, prompt, setPrompt,
    canRegenerateAssistantMsg, handleRegenerate,
  } = useAiPrompt({
    activeSession, isFreeCfBlocked, selectedModelMeta, model, searchWorkspace, setQuota,
    setSessions, userMutatedModelRef, setProvider, setModel, setActiveId,
  })

  async function handleCopy(msg: StoredMessage) {
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedId(msg.id)
      window.setTimeout(() => setCopiedId(null), 1500)
    } catch {
      toast.error('Không thể sao chép')
    }
  }

  async function handleSaveNote(msg: StoredMessage) {
    if (!user?.uid || savingNoteId) return
    setSavingNoteId(msg.id)
    try {
      const firstLine = msg.content.split(/\r?\n/).find((l) => l.trim())?.trim() || 'AI Chat Note'
      const title = firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine
      const html = `<p>${escapeHtml(msg.content).replace(/\r?\n/g, '<br>')}</p>`
      const noteId = await createNote(user.uid, { title, content: html, tags: ['ai-chat'] })
      toast.success(
        (t) => (
          <div className="flex items-center gap-2">
            <span>Đã lưu vào Note</span>
            <button
              type="button"
              onClick={() => {
                toast.dismiss(t.id)
                setEditingNoteId(noteId)
                navigate('/tools/notes')
              }}
              className="rounded-lg bg-accent px-2 py-1 text-xs font-medium text-white"
            >
              Mở Note
            </button>
          </div>
        ),
        { duration: 4500 },
      )
    } catch (err) {
      toast.error((err as Error).message || 'Không thể lưu Note')
    } finally {
      setSavingNoteId(null)
    }
  }

  function handleOpenSource(src: AiSearchSource) {
    if (src.kind === 'note') {
      setEditingNoteId(src.id)
      navigate('/tools/notes')
    } else if (src.kind === 'skill') {
      navigate('/tools/skills')
    } else if (src.kind === 'file') {
      navigate('/tools/storage')
    }
  }

  const {
    filteredRanking, activeRankingEntries, setRankingFreeOnly, rankingFreeOnly,
    setRankingModality, rankingModality, loadingRanking,
  } = useAiRanking({ tab, canRanking, availableModelOptions })

  const sidebarList = (
    <ConversationList
      createNewChat={createNewChat}
      loadingSessions={loadingSessions}
      sessions={sessions}
      activeSession={activeSession}
      tab={tab}
      setSessionCtxMenu={setSessionCtxMenu}
      setActiveId={setActiveId}
      setTab={setTab}
      setMobileSidebarOpen={setMobileSidebarOpen}
      confirmTrashSession={confirmTrashSession}
      retention={retention}
      trashedSessions={trashedSessions}
    />
  )

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden p-1.5 sm:p-2.5 animate-fade-in-up">
      <div className="flex min-h-0 w-full flex-1 overflow-hidden rounded-2xl border border-line bg-panel shadow-sm">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-ground md:flex">
          {sidebarList}
        </aside>

        {/* Mobile Drawer Sidebar */}
        <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <SheetContent side="left" hideCloseButton className="flex w-72 max-w-[85vw] flex-col p-0 md:hidden">
            <SheetTitle className="sr-only">Danh sách hội thoại AI</SheetTitle>
            <div className="flex items-center justify-end border-b border-line px-3 py-2">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                aria-label="Đóng"
                className="rounded-lg p-1 text-ink-muted hover:text-ink"
              >
                <X size={18} />
              </button>
            </div>
            {sidebarList}
          </SheetContent>
        </Sheet>

        {/* Main Workspace */}
        <section className="flex min-w-0 flex-1 flex-col">
          {/* Slim Single-Line Header */}
          <header className="flex min-h-[48px] shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-line bg-ground px-3 py-2 sm:px-4">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button
                type="button"
                aria-label="Mở danh sách chat"
                onClick={() => setMobileSidebarOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body md:hidden"
              >
                <Menu size={15} />
              </button>

              <span
                className={cn(
                  'hidden h-1.5 w-1.5 shrink-0 rounded-full sm:inline-block',
                  isFreeCfBlocked
                    ? 'bg-status-err'
                    : quota?.status === 'warn' && selectedModelMeta.provider === 'cloudflare'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500',
                )}
                title={
                  selectedModelMeta.provider === 'cloudflare' && quota
                    ? `Workers AI: ${quota.usedPercent}%`
                    : `${selectedModelMeta.provider.toUpperCase()}`
                }
              />

              <h1 className="truncate text-base font-normal text-ink sm:text-lg">
                {tab === 'ranking'
                  ? 'Bảng xếp hạng Model AI'
                  : tab === 'code'
                    ? 'Code Sync'
                    : tab === 'trash'
                      ? `Thùng rác AI (${trashedSessions.length})`
                      : activeSession?.title || 'Chat AI'}
              </h1>

              {tab === 'chat' && (
                <span className="hidden shrink-0 rounded-full border border-line bg-rail px-2 py-0.5 text-[10px] font-medium text-ink-muted lg:inline-flex">
                  {searchWorkspace ? 'Tìm kiếm AI' : 'Chat'}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <CustomSelect
                ariaLabel="Chọn model AI"
                size="sm"
                value={`${provider}::${model}`}
                onChange={(val) => {
                  const found = availableModelOptions.find((o) => o.compositeKey === val)
                  if (found) {
                    userMutatedModelRef.current = true
                    setProvider(found.provider)
                    setModel(found.value)
                    useUserPrefsStore.getState().patchPrefs('ai', {
                      provider: found.provider,
                      model: found.value,
                    })
                  }
                }}
                options={availableModelOptions.map((m) => ({
                  value: m.compositeKey,
                  label: `${m.label} · [${m.modalities.map((x) => MODALITY_LABELS[x]).join('/')}]`,
                }))}
                className="w-[138px] sm:w-[210px] min-w-0"
              />

              <button
                type="button"
                onClick={createNewChat}
                title="Cuộc trò chuyện mới"
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
              >
                <MessageSquarePlus size={13} />
                <span className="hidden sm:inline">Mới</span>
              </button>

              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Tùy chọn Chat AI"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body transition hover:border-accent/40 hover:text-accent-text"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[220px]">
                  <DropdownMenuLabel>Chế độ</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => setTab('chat')}>
                    <Bot size={14} className={tab === 'chat' ? 'text-accent-text' : 'text-ink-muted'} />
                    <span className="flex-1">Chat AI</span>
                    {tab === 'chat' && <Check size={13} className="text-accent-text" />}
                  </DropdownMenuItem>
                  {canRanking && (
                    <DropdownMenuItem onSelect={() => setTab('ranking')}>
                      <Trophy size={14} className={tab === 'ranking' ? 'text-accent-text' : 'text-ink-muted'} />
                      <span className="flex-1">Bảng xếp hạng model</span>
                      {tab === 'ranking' && <Check size={13} className="text-accent-text" />}
                    </DropdownMenuItem>
                  )}
                  {canCodeEdit && (
                    <DropdownMenuItem onSelect={() => setTab('code')}>
                      <Code2 size={14} className={tab === 'code' ? 'text-accent-text' : 'text-ink-muted'} />
                      <span className="flex-1">Code Sync</span>
                      {tab === 'code' && <Check size={13} className="text-accent-text" />}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setTab('trash')}>
                    <Trash2 size={14} className={tab === 'trash' ? 'text-status-err' : 'text-ink-muted'} />
                    <span className="flex-1">Thùng rác AI ({trashedSessions.length})</span>
                    {tab === 'trash' && <Check size={13} className="text-status-err" />}
                  </DropdownMenuItem>

                  <DropdownMenuSeparator />
                  <DropdownMenuCheckboxItem
                    checked={searchWorkspace}
                    onCheckedChange={(checked) => {
                      const next = Boolean(checked)
                      userMutatedSearchRef.current = true
                      setSearchWorkspace(next)
                      useUserPrefsStore.getState().patchPrefs('ai', { searchWorkspace: next })
                    }}
                  >
                    Tìm kiếm AI (Notes / Skills / Kho)
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuItem onSelect={createNewChat}>
                    <MessageSquarePlus size={14} className="text-ink-muted" />
                    <span>Cuộc trò chuyện mới</span>
                  </DropdownMenuItem>

                  {tab === 'chat' && activeSession && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        disabled={activeSession.messages.length === 0}
                        onSelect={() => void handleCopyConversationMarkdown(activeSession)}
                      >
                        <Copy size={14} className="text-ink-muted" />
                        <span>Sao chép Markdown</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={activeSession.messages.length === 0}
                        onSelect={() => handleExportConversationMarkdown(activeSession)}
                      >
                        <Download size={14} className="text-ink-muted" />
                        <span>Xuất file .md</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-status-err data-[highlighted]:bg-status-err/10 data-[highlighted]:text-status-err"
                        onSelect={() => void confirmTrashSession(activeSession)}
                      >
                        <Trash2 size={14} />
                        <span>Xóa cuộc trò chuyện...</span>
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {/* Quota Warning / Hard Block Banner (80% / 95%) */}
          {quota && quota.status !== 'ok' && selectedModelMeta.provider === 'cloudflare' && (
            <div
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-xs font-medium',
                quota.status === 'blocked'
                  ? 'border-status-err/40 bg-status-err/15 text-status-err'
                  : 'border-amber-400/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
              )}
            >
              <span className="flex items-center gap-1.5">
                <AlertTriangle size={14} />
                {quota.status === 'blocked'
                  ? `Đã đạt ${quota.usedPercent}% (>=95%) giới hạn Free Workers AI hôm nay. Đã khóa gửi miễn phí — vui lòng chuyển sang model BYOK (Gemini/Groq/Cerebras/OpenRouter).`
                  : `Cảnh báo: Workers AI miễn phí hôm nay đã dùng ${quota.usedPercent}% (${quota.usedNeurons.toLocaleString()}/${quota.limitNeurons.toLocaleString()} neurons).`}
              </span>
            </div>
          )}

          {/* TAB: MODEL RANKING */}
          {tab === 'ranking' ? (
            <ModelRanking
              filteredRanking={filteredRanking}
              activeRankingEntries={activeRankingEntries}
              setRankingFreeOnly={setRankingFreeOnly}
              rankingFreeOnly={rankingFreeOnly}
              setRankingModality={setRankingModality}
              rankingModality={rankingModality}
              loadingRanking={loadingRanking}
              provider={provider}
              model={model}
              userMutatedModelRef={userMutatedModelRef}
              setProvider={setProvider}
              setModel={setModel}
              setTab={setTab}
            />
          ) : tab === 'code' ? (
            <AiCodeEditorPanel provider={provider} model={model} />
          ) : tab === 'trash' ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mb-4">
                <h2 className="text-xl text-ink">
                  Thùng rác Chat AI (Chỉ giữ Text)
                </h2>
                <p className="text-xs text-ink-muted">
                  Tự động xóa vĩnh viễn sau {retention?.trashRetentionDays ?? 7} ngày (được Admin cấu hình 7–30 ngày). Ảnh đính kèm được loại bỏ để nhẹ kho D1 và tự động lưu bản text lên Telegram nếu bật.
                </p>
              </div>
              {trashedSessions.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-line text-xs text-ink-muted">
                  <Trash2 size={28} className="mb-2 opacity-40" />
                  Thùng rác Chat AI đang trống.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {trashedSessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-col justify-between rounded-xl border border-line bg-ground p-3.5"
                    >
                      <div>
                        <div className="line-clamp-2 text-sm font-semibold text-ink">
                          {s.title}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                          <span className="font-mono">{s.model || 'ai'}</span>
                          {s.telegramArchived && (
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-500">
                              Đã lưu Telegram
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-3 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void handleRestoreSession(s.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-body hover:border-accent hover:text-accent-text"
                        >
                          <ArchiveRestore size={12} /> Khôi phục
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePermanent(s.id, s.title)}
                          className="inline-flex items-center gap-1 rounded-lg bg-status-err/15 px-2.5 py-1 text-xs font-medium text-status-err hover:bg-status-err hover:text-white"
                        >
                          <RotateCcw size={12} /> Xóa hẳn
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Messages */}
              <AiMessages
                activeSession={activeSession}
                handleSend={handleSend}
                setMsgCtxMenu={setMsgCtxMenu}
                handleOpenSource={handleOpenSource}
                handleCopy={handleCopy}
                copiedId={copiedId}
                savingNoteId={savingNoteId}
                handleSaveNote={handleSaveNote}
                sending={sending}
                endRef={endRef}
              />

              {/* Composer */}
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setIsDragOver(true)
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setIsDragOver(false)
                  const dropped = Array.from(e.dataTransfer.files || [])
                  if (dropped.length > 0) void attachImageFiles(dropped)
                }}
                className={cn(
                  'shrink-0 border-t border-line bg-ground p-3 sm:px-5 transition',
                  isDragOver && 'ring-2 ring-inset ring-accent/60 bg-accent/5',
                )}
              >
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      userMutatedSearchRef.current = true
                      setSearchWorkspace(false)
                      useUserPrefsStore.getState().patchPrefs('ai', { searchWorkspace: false })
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition',
                      !searchWorkspace
                        ? 'border-accent/40 bg-accent/10 text-accent-text'
                        : 'border-line bg-ground text-ink-muted hover:text-ink',
                    )}
                  >
                    <Sparkles size={12} />
                    <span>Chat AI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      userMutatedSearchRef.current = true
                      setSearchWorkspace(true)
                      useUserPrefsStore.getState().patchPrefs('ai', { searchWorkspace: true })
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition',
                      searchWorkspace
                        ? 'border-status-ok/40 bg-status-ok/10 text-status-ok'
                        : 'border-line bg-ground text-ink-muted hover:text-ink',
                    )}
                  >
                    <Search size={12} />
                    <span>Tìm kiếm AI (Notes / Skills / Kho)</span>
                  </button>
                </div>

                {pendingImages.length > 0 && (
                  <div className="mb-2.5 flex flex-wrap gap-2">
                    {pendingImages.map((img) => (
                      <div
                        key={img.id}
                        className="group relative overflow-hidden rounded-xl border border-line bg-rail"
                      >
                        <img
                          src={`data:${img.mimeType};base64,${img.dataBase64}`}
                          alt="Ảnh chờ gửi"
                          className="h-16 w-20 object-cover"
                        />
                        <div className="bg-black/65 px-1.5 py-0.5 text-center text-[10px] font-mono text-white">
                          {formatKb(img.compressedBytes)}
                          {img.savedPercent > 0 ? ` (-${img.savedPercent}%)` : ''}
                        </div>
                        <button
                          type="button"
                          aria-label="Xóa ảnh"
                          onClick={() =>
                            setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                          }
                          className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white transition hover:bg-status-err"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-end gap-2">
                  <input
                    ref={imgInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const list = Array.from(e.target.files || [])
                      e.target.value = ''
                      if (list.length > 0) void attachImageFiles(list)
                    }}
                  />
                  <button
                    type="button"
                    disabled={compressingImg || pendingImages.length >= MAX_IMAGES_PER_MSG || isFreeCfBlocked}
                    onClick={() => imgInputRef.current?.click()}
                    title="Đính kèm ảnh (tự động nén bằng Rust WASM)"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-ground text-ink-muted transition hover:border-accent/50 hover:text-accent-text disabled:opacity-50"
                  >
                    {compressingImg ? (
                      <Loader2 size={16} className="animate-spin text-accent-text" />
                    ) : (
                      <ImagePlus size={17} />
                    )}
                  </button>
                  <textarea
                    rows={2}
                    value={prompt}
                    disabled={isFreeCfBlocked}
                    onChange={(e) => setPrompt(e.target.value)}
                    onPaste={(e) => {
                      const files: File[] = []
                      const items = Array.from(e.clipboardData?.items || [])
                      for (const item of items) {
                        if (item.kind === 'file' && item.type.startsWith('image/')) {
                          const f = item.getAsFile()
                          if (f) files.push(f)
                        }
                      }
                      if (files.length === 0) {
                        for (const f of Array.from(e.clipboardData?.files || [])) {
                          if (f.type.startsWith('image/')) files.push(f)
                        }
                      }
                      if (files.length > 0) {
                        e.preventDefault()
                        void attachImageFiles(files)
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void handleSend()
                      }
                    }}
                    placeholder={
                      isFreeCfBlocked
                        ? 'Workers AI đạt >=95% hôm nay — vui lòng chọn model từ Provider khác...'
                        : searchWorkspace
                          ? 'Hỏi hoặc tìm kiếm thông minh trong Notes, Skills, Kho lưu trữ (Ctrl+V dán ảnh)...'
                          : 'Nhập câu hỏi hoặc Ctrl+V để dán ảnh phân tích...'
                    }
                    className="max-h-36 min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-ground px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-accent disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={
                      sending ||
                      compressingImg ||
                      isFreeCfBlocked ||
                      (!prompt.trim() && pendingImages.length === 0)
                    }
                    onClick={() => void handleSend()}
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-medium text-white shadow-sm transition hover:bg-accent-hover active:scale-95 disabled:opacity-50"
                  >
                    {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                    <span className="hidden sm:inline">Gửi</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Right-click context menu for conversation history items */}
      <ConversationMenu
        sessionCtxMenu={sessionCtxMenu}
        setSessionCtxMenu={setSessionCtxMenu}
        setActiveId={setActiveId}
        setTab={setTab}
        setMobileSidebarOpen={setMobileSidebarOpen}
        handleCopyConversationMarkdown={handleCopyConversationMarkdown}
        confirmTrashSession={confirmTrashSession}
      />

      {/* Right-click context menu for AI assistant message bubbles */}
      <AiMessageMenu
        msgCtxMenu={msgCtxMenu}
        setMsgCtxMenu={setMsgCtxMenu}
        handleCopy={handleCopy}
        savingNoteId={savingNoteId}
        handleSaveNote={handleSaveNote}
        canRegenerateAssistantMsg={canRegenerateAssistantMsg}
        handleRegenerate={handleRegenerate}
      />
    </div>
  )
}
