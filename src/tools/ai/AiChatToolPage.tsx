import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { escapeHtml } from '@/shared/utils/format'
import {
  AlertTriangle,
  ArchiveRestore,
  Blocks,
  Bot,
  Check,
  Code2,
  Copy,
  Download,
  FilePlus2,
  HardDrive,
  ImagePlus,
  Loader2,
  Menu,
  MessageSquarePlus,
  MoreHorizontal,
  NotebookPen,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Trophy,
  X,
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
  DropdownMenuTrigger,
  FloatingPopover,
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  FREE_AI_MODELS,
  FREE_AI_MODEL_OPTIONS,
  chatWithAi,
  fetchAiRanking,
  fetchProviderModels,
  getAiConfig,
  listAiSessions,
  getAiSessionMessages,
  trashAiSession,
  restoreAiSession,
  deleteAiSessionPermanently,
  type AiChatImage,
  type AiChatMessage,
  type AiModality,
  type AiModelInfo,
  type AiProvider,
  type AiQuotaStatus,
  type AiRankingEntry,
  type AiRetentionConfig,
  type AiSearchSource,
  type AiSessionSummary,
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { rustCompressImage } from '@/shared/wasm/rustCore'
import { createNote } from '@/tools/notes/services/noteService'
import AiCodeEditorPanel from './components/AiCodeEditorPanel'

const MAX_IMAGES_PER_MSG = 3
const FIRST_PASS_TARGET_BYTES = 450 * 1024
const MAX_COMPRESSED_BYTES = 700 * 1024

type WorkspaceTab = 'chat' | 'ranking' | 'code' | 'trash'

const MODALITY_LABELS: Record<AiModality, string> = {
  chat: 'Chat',
  image: 'Ảnh',
  video: 'Video',
  audio: 'Audio',
}

interface StoredChatImage extends AiChatImage {
  compressedBytes?: number
}

interface PendingAiImage extends AiChatImage {
  id: string
  originalBytes: number
  compressedBytes: number
  savedPercent: number
}

interface StoredMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  images?: StoredChatImage[]
  hasImages?: boolean
  model?: string
  sources?: AiSearchSource[]
  createdAt: number
}

interface AiConversation {
  id: string
  title: string
  model?: string
  updatedAt: number
  isTrashed?: boolean
  trashedAt?: number | null
  telegramArchived?: boolean
  messagesLoaded?: boolean
  messages: StoredMessage[]
}

const STARTER_PROMPTS = [
  'Tóm tắt những ghi chú gần đây của tôi',
  'Tìm note có chứa token hoặc API key',
  'Gợi ý cấu trúc code sạch cho React + Rust',
  'Viết checklist deploy Cloudflare Workers an toàn',
]

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function formatKb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`
}

export default function AiChatToolPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)

  const canRanking = hasFeaturePermission(user, 'aiRanking')
  const canCodeEdit = hasFeaturePermission(user, 'aiCodeEditor')

  const [tab, setTab] = useState<WorkspaceTab>('chat')
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const [sessions, setSessions] = useState<AiConversation[]>([])
  const [trashedSessions, setTrashedSessions] = useState<AiSessionSummary[]>([])
  const [activeId, setActiveId] = useState<string>('')
  const [loadingSessions, setLoadingSessions] = useState(true)

  const remoteAiPrefs = useUserPrefsStore((s) => s.prefs.ai)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

  const [provider, setProvider] = useState<AiProvider>(() =>
    (remoteAiPrefs?.provider as AiProvider) || 'cloudflare',
  )
  const [model, setModel] = useState<string>(() => remoteAiPrefs?.model || FREE_AI_MODELS[0])
  const [enabledModels, setEnabledModels] = useState<AiModelInfo[]>([])
  const [providerModels, setProviderModels] = useState<AiModelInfo[]>([])
  const [quota, setQuota] = useState<AiQuotaStatus | null>(null)
  const [retention, setRetention] = useState<AiRetentionConfig | null>(null)

  const [ranking, setRanking] = useState<AiRankingEntry[]>([])
  const [loadingRanking, setLoadingRanking] = useState(false)
  const [rankingFreeOnly, setRankingFreeOnly] = useState(true)
  const [rankingModality, setRankingModality] = useState<'all' | AiModality>('all')

  const [searchWorkspace, setSearchWorkspace] = useState<boolean>(() =>
    typeof remoteAiPrefs?.searchWorkspace === 'boolean' ? remoteAiPrefs.searchWorkspace : true,
  )

  const aiPrefsHydratedRef = useRef<string | null>(null)
  const userMutatedSearchRef = useRef(false)
  const userMutatedModelRef = useRef(false)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions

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
  const [prompt, setPrompt] = useState('')
  const [pendingImages, setPendingImages] = useState<PendingAiImage[]>([])
  const [compressingImg, setCompressingImg] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const [sending, setSending] = useState(false)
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
  const imgInputRef = useRef<HTMLInputElement>(null)

  const loadWorkspaceMeta = useCallback(async () => {
    setLoadingSessions(true)
    try {
      const [sessRes, cfgRes] = await Promise.all([
        listAiSessions(),
        getAiConfig().catch(() => null),
      ])
      const mappedActive: AiConversation[] = (sessRes.active ?? []).map((s) => ({
        id: s.id,
        title: s.title,
        model: s.model,
        updatedAt: s.updatedAt,
        isTrashed: false,
        messagesLoaded: false,
        messages: [],
      }))
      setSessions(mappedActive)
      setTrashedSessions(sessRes.trashed ?? [])
      setRetention(sessRes.retention)
      setQuota(sessRes.quota)

      if (mappedActive.length > 0 && !activeIdRef.current) {
        setActiveId(mappedActive[0].id)
      }
      if (cfgRes) {
        const configuredList = cfgRes.enabledModels ?? []
        setEnabledModels(configuredList)
        const savedAi = useUserPrefsStore.getState().prefs.ai
        const savedMatchesConfigured =
          savedAi?.provider &&
          savedAi?.model &&
          (configuredList.length === 0 ||
            configuredList.some((em) => em.provider === savedAi.provider && em.id === savedAi.model))
        if (!userMutatedModelRef.current) {
          if (savedMatchesConfigured && savedAi.provider && savedAi.model) {
            setProvider(savedAi.provider as AiProvider)
            setModel(savedAi.model)
          } else if (configuredList.length > 0) {
            const matchedDefault = configuredList.find(
              (em) => em.provider === cfgRes.provider && em.id === cfgRes.model,
            )
            if (matchedDefault) {
              setProvider(matchedDefault.provider)
              setModel(matchedDefault.id)
            } else {
              setProvider(configuredList[0].provider)
              setModel(configuredList[0].id)
            }
          } else {
            setProvider(cfgRes.provider)
            setModel(cfgRes.model)
            if (cfgRes.provider !== 'cloudflare' && cfgRes.hasApiKey) {
              void fetchProviderModels(cfgRes.provider)
                .then((list) => setProviderModels(list))
                .catch(() => undefined)
            }
          }
        }
      }
    } catch {
      // Offline / uninitialized D1 table fallback
    } finally {
      setLoadingSessions(false)
    }
  }, [])

  useEffect(() => {
    void loadWorkspaceMeta()
  }, [loadWorkspaceMeta])

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) ?? null,
    [sessions, activeId],
  )

  // Lazy load messages when selecting a persisted session
  useEffect(() => {
    if (!activeSession || activeSession.messagesLoaded || activeSession.messages.length > 0) {
      return
    }
    let cancelled = false
    void getAiSessionMessages(activeSession.id)
      .then((res) => {
        if (cancelled) return
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSession.id
              ? {
                  ...s,
                  messagesLoaded: true,
                  messages: (res.messages ?? []).map((m) => ({
                    id: m.id,
                    role: m.role,
                    content: m.content,
                    model: m.model ?? undefined,
                    sources: m.sources,
                    hasImages: m.hasImages,
                    createdAt: m.createdAt,
                  })),
                }
              : s,
          ),
        )
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [activeSession])

  useEffect(() => {
    if (tab === 'chat') {
      endRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [activeSession?.messages.length, tab])

  useEffect(() => {
    if (tab !== 'ranking' || !canRanking || ranking.length > 0) return
    setLoadingRanking(true)
    void fetchAiRanking()
      .then((list) => setRanking(list))
      .catch((err) => toast.error((err as Error).message || 'Không tải được bảng xếp hạng'))
      .finally(() => setLoadingRanking(false))
  }, [tab, canRanking, ranking.length])

  const availableModelOptions = useMemo(() => {
    if (enabledModels.length > 0) {
      return enabledModels.map((em) => ({
        compositeKey: `${em.provider}::${em.id}`,
        value: em.id,
        rawLabel: em.label || em.id,
        label: `[${em.provider.toUpperCase()}] ${em.label || em.id}${em.free ? ' · Free' : ''}`,
        provider: em.provider,
        free: em.free,
        modalities: em.modalities,
      }))
    }

    const builtIn: Array<{
      compositeKey: string
      value: string
      rawLabel: string
      label: string
      provider: AiProvider
      free: boolean
      modalities: AiModality[]
    }> = FREE_AI_MODEL_OPTIONS.map((m) => ({
      compositeKey: `${m.provider}::${m.value}`,
      value: m.value,
      rawLabel: m.label,
      label: `[${m.provider.toUpperCase()}] ${m.label}${m.free ? ' · Free' : ''}`,
      provider: m.provider,
      free: m.free,
      modalities: m.modalities,
    }))

    for (const pm of providerModels) {
      if (!builtIn.some((b) => b.provider === pm.provider && b.value === pm.id)) {
        builtIn.push({
          compositeKey: `${pm.provider}::${pm.id}`,
          value: pm.id,
          rawLabel: pm.label || pm.id,
          label: `[${pm.provider.toUpperCase()}] ${pm.label}${pm.free ? ' · Free' : ''}`,
          provider: pm.provider,
          free: pm.free,
          modalities: pm.modalities,
        })
      }
    }
    if (model && !builtIn.some((b) => b.provider === provider && b.value === model)) {
      builtIn.unshift({
        compositeKey: `${provider}::${model}`,
        value: model,
        rawLabel: model,
        label: `[${provider.toUpperCase()}] ${model}`,
        provider,
        free: provider !== 'openrouter' || model.includes(':free'),
        modalities: provider === 'gemini' ? ['chat', 'image', 'video', 'audio'] : ['chat'],
      })
    }
    return builtIn
  }, [enabledModels, providerModels, model, provider])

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

  function createNewChat() {
    const created: AiConversation = {
      id: crypto.randomUUID(),
      title: 'Cuộc trò chuyện mới',
      updatedAt: Date.now(),
      messagesLoaded: true,
      messages: [],
    }
    setSessions((prev) => [created, ...prev])
    setActiveId(created.id)
    setTab('chat')
    setMobileSidebarOpen(false)
  }

  async function handleTrashSession(id: string) {
    try {
      await trashAiSession(id)
      const currentSessions = sessionsRef.current
      const removed = currentSessions.find((s) => s.id === id)
      const next = currentSessions.filter((s) => s.id !== id)
      sessionsRef.current = next
      setSessions((prev) => prev.filter((s) => s.id !== id))
      if (activeIdRef.current === id) {
        const nextActiveId = next[0]?.id ?? ''
        activeIdRef.current = nextActiveId
        setActiveId(nextActiveId)
      }
      if (removed) {
        setTrashedSessions((prev) => [
          {
            id: removed.id,
            title: removed.title,
            model: removed.model ?? model,
            isTrashed: true,
            trashedAt: Date.now(),
            telegramArchived: retention?.archiveToTelegram,
            createdAt: removed.updatedAt,
            updatedAt: removed.updatedAt,
          },
          ...prev,
        ])
      }
      toast.success('Đã chuyển vào Thùng rác (chỉ giữ text).')
    } catch {
      const next = sessionsRef.current.filter((s) => s.id !== id)
      sessionsRef.current = next
      setSessions((prev) => prev.filter((s) => s.id !== id))
      if (activeIdRef.current === id) {
        const nextActiveId = next[0]?.id ?? ''
        activeIdRef.current = nextActiveId
        setActiveId(nextActiveId)
      }
    }
  }

  async function handleRestoreSession(id: string) {
    try {
      await restoreAiSession(id)
      toast.success('Đã khôi phục hội thoại.')
      await loadWorkspaceMeta()
    } catch (err) {
      toast.error((err as Error).message || 'Không thể khôi phục.')
    }
  }

  async function confirmTrashSession(session: AiConversation) {
    const confirmed = await confirmDialog(
      'Xóa cuộc trò chuyện?',
      `Chuyển "${session.title}" vào Thùng rác AI (chỉ giữ nội dung văn bản).`,
      'Chuyển vào rác',
    )
    if (!confirmed) return
    await handleTrashSession(session.id)
  }

  async function handleDeletePermanent(id: string, title?: string) {
    const confirmed = await confirmDialog(
      'Xóa vĩnh viễn hội thoại?',
      title
        ? `Hội thoại "${title}" sẽ bị xóa vĩnh viễn khỏi Thùng rác AI.`
        : 'Hành động này không thể hoàn tác.',
      'Xóa hẳn',
    )
    if (!confirmed) return
    try {
      await deleteAiSessionPermanently(id)
      setTrashedSessions((prev) => prev.filter((s) => s.id !== id))
      toast.success('Đã xóa vĩnh viễn hội thoại.')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể xóa vĩnh viễn.')
    }
  }

  function buildConversationMarkdown(session: AiConversation): string {
    const lines: string[] = [`# ${session.title}`, '']
    for (const m of session.messages) {
      const heading = m.role === 'user' ? '### Bạn' : `### AI${m.model ? ` (${m.model})` : ''}`
      lines.push(heading)
      lines.push(m.content || (m.hasImages ? '[Tin nhắn có ảnh đính kèm]' : ''))
      if (m.sources && m.sources.length > 0) {
        lines.push('', '**Nguồn tham khảo:**')
        for (const src of m.sources) {
          lines.push(`- [${src.kind}] ${src.title}`)
        }
      }
      lines.push('')
    }
    return lines.join('\n').trim() + '\n'
  }

  async function handleCopyConversationMarkdown(session: AiConversation) {
    if (session.messages.length === 0) {
      toast.error('Cuộc trò chuyện chưa có nội dung để sao chép.')
      return
    }
    try {
      await navigator.clipboard.writeText(buildConversationMarkdown(session))
      toast.success('Đã sao chép Markdown cuộc trò chuyện')
    } catch {
      toast.error('Không thể sao chép')
    }
  }

  function handleExportConversationMarkdown(session: AiConversation) {
    if (session.messages.length === 0) {
      toast.error('Cuộc trò chuyện chưa có nội dung để xuất.')
      return
    }
    const md = buildConversationMarkdown(session)
    const slug =
      session.title
        .toLowerCase()
        .replace(/[^a-z0-9\u00c0-\u1ef9]+/gi, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'ai-chat'
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${slug}.md`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success(`Đã xuất ${slug}.md`)
  }

  function canRegenerateAssistantMsg(msgId: string): boolean {
    if (!activeSession || sending || isFreeCfBlocked) return false
    const idx = activeSession.messages.findIndex((m) => m.id === msgId)
    if (idx <= 0 || activeSession.messages[idx]?.role !== 'assistant') return false
    const hasLaterAssistant = activeSession.messages
      .slice(idx + 1)
      .some((m) => m.role === 'assistant')
    if (hasLaterAssistant) return false
    return activeSession.messages.slice(0, idx).some((m) => m.role === 'user')
  }

  async function handleRegenerate(assistantMsgId: string) {
    if (!canRegenerateAssistantMsg(assistantMsgId) || !activeSession) return
    const idx = activeSession.messages.findIndex((m) => m.id === assistantMsgId)
    const historyUpToUser = activeSession.messages.slice(0, idx)

    setSending(true)
    try {
      const apiMessages: AiChatMessage[] = historyUpToUser.map((m) => {
        const usableImages = (m.images ?? [])
          .filter((img) => Boolean(img.dataBase64))
          .map((img) => ({ mimeType: img.mimeType, dataBase64: img.dataBase64 }))
        return {
          role: m.role,
          content: m.content,
          ...(usableImages.length > 0 ? { images: usableImages } : {}),
        }
      })

      const hasImagesInPayload = apiMessages.some((m) => (m.images?.length ?? 0) > 0)
      const effectiveProvider = selectedModelMeta.provider
      const effectiveModel =
        hasImagesInPayload &&
        effectiveProvider === 'cloudflare' &&
        !selectedModelMeta.modalities.includes('image')
          ? '@cf/google/gemma-3-12b-it'
          : model

      const reply = await chatWithAi({
        messages: apiMessages,
        provider: effectiveProvider,
        model: effectiveModel,
        sessionId: activeSession.id,
        searchWorkspace,
      })
      if (reply.quota) setQuota(reply.quota)

      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                updatedAt: Date.now(),
                messages: s.messages.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: reply.text,
                        model: reply.model,
                        sources: reply.sources,
                        createdAt: Date.now(),
                      }
                    : m,
                ),
              }
            : s,
        ),
      )
      toast.success('Đã tạo lại câu trả lời')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tạo lại câu trả lời')
    } finally {
      setSending(false)
    }
  }

  async function attachImageFiles(files: File[]) {
    const imageFiles = files.filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(f.name),
    )
    if (imageFiles.length === 0) return

    const remaining = MAX_IMAGES_PER_MSG - pendingImages.length
    if (remaining <= 0) {
      toast.error(`Tối đa ${MAX_IMAGES_PER_MSG} ảnh mỗi tin nhắn.`)
      return
    }
    const batch = imageFiles.slice(0, remaining)
    setCompressingImg(true)
    try {
      const attached: PendingAiImage[] = []
      for (const rawFile of batch) {
        let compressed = await rustCompressImage(rawFile, {
          quality: 75,
          maxDimension: 1024,
          format: 'jpeg',
        })
        if (compressed.compressedBytes > FIRST_PASS_TARGET_BYTES) {
          compressed = await rustCompressImage(compressed.file, {
            quality: 58,
            maxDimension: 768,
            format: 'jpeg',
          })
        }
        if (compressed.compressedBytes > MAX_COMPRESSED_BYTES) {
          toast.error(`${rawFile.name}: Ảnh sau nén vẫn vượt 700KB, hãy chọn ảnh nhỏ hơn.`)
          continue
        }
        const mimeType = compressed.file.type || 'image/jpeg'
        const dataBase64 = await fileToBase64(compressed.file)
        attached.push({
          id: crypto.randomUUID(),
          mimeType,
          dataBase64,
          originalBytes: compressed.originalBytes,
          compressedBytes: compressed.compressedBytes,
          savedPercent: compressed.savedPercent,
        })
      }
      if (attached.length > 0) {
        setPendingImages((prev) => [...prev, ...attached].slice(0, MAX_IMAGES_PER_MSG))
        if (!selectedModelMeta.modalities.includes('image')) {
          userMutatedModelRef.current = true
          setProvider('cloudflare')
          setModel('@cf/google/gemma-3-12b-it')
        }
      }
    } catch {
      toast.error('Không thể nén ảnh đính kèm.')
    } finally {
      setCompressingImg(false)
    }
  }

  async function handleSend(overrideText?: string) {
    const text = (overrideText ?? prompt).trim()
    const imgsToSend = overrideText ? [] : pendingImages
    if ((!text && imgsToSend.length === 0) || sending || compressingImg) return
    if (isFreeCfBlocked) {
      toast.error('Cloudflare Workers AI đã chạm ngưỡng 95% trong ngày. Vui lòng chọn model từ Provider khác.')
      return
    }

    let targetSessionId = activeSession?.id
    let baseMessages = activeSession?.messages ?? []
    if (!targetSessionId) {
      const fresh: AiConversation = {
        id: crypto.randomUUID(),
        title: (text || 'Phân tích hình ảnh').slice(0, 48),
        updatedAt: Date.now(),
        messagesLoaded: true,
        messages: [],
      }
      targetSessionId = fresh.id
      baseMessages = []
      setSessions((prev) => [fresh, ...prev])
      setActiveId(fresh.id)
    }

    const msgImages: StoredChatImage[] = imgsToSend.map((img) => ({
      mimeType: img.mimeType,
      dataBase64: img.dataBase64,
      compressedBytes: img.compressedBytes,
    }))

    const userMsg: StoredMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      images: msgImages.length > 0 ? msgImages : undefined,
      hasImages: msgImages.length > 0,
      createdAt: Date.now(),
    }

    const updatedMsgs = [...baseMessages, userMsg]
    setSessions((prev) =>
      prev.map((s) =>
        s.id === targetSessionId
          ? {
              ...s,
              title: s.messages.length === 0 ? (text || 'Phân tích hình ảnh').slice(0, 48) : s.title,
              updatedAt: Date.now(),
              messagesLoaded: true,
              messages: updatedMsgs,
            }
          : s,
      ),
    )
    if (!overrideText) {
      setPrompt('')
      setPendingImages([])
    }
    setSending(true)

    try {
      const apiMessages: AiChatMessage[] = updatedMsgs.map((m) => {
        const usableImages = (m.images ?? [])
          .filter((img) => Boolean(img.dataBase64))
          .map((img) => ({ mimeType: img.mimeType, dataBase64: img.dataBase64 }))
        return {
          role: m.role,
          content: m.content,
          ...(usableImages.length > 0 ? { images: usableImages } : {}),
        }
      })

      const effectiveProvider = selectedModelMeta.provider
      const effectiveModel =
        imgsToSend.length > 0 && effectiveProvider === 'cloudflare' && !selectedModelMeta.modalities.includes('image')
          ? '@cf/google/gemma-3-12b-it'
          : model

      const reply = await chatWithAi({
        messages: apiMessages,
        provider: effectiveProvider,
        model: effectiveModel,
        sessionId: targetSessionId,
        searchWorkspace,
      })
      if (reply.quota) setQuota(reply.quota)

      const assistantMsg: StoredMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: reply.text,
        model: reply.model,
        sources: reply.sources,
        createdAt: Date.now(),
      }

      setSessions((prev) =>
        prev.map((s) =>
          s.id === targetSessionId
            ? {
                ...s,
                updatedAt: Date.now(),
                messages: [...s.messages, assistantMsg],
              }
            : s,
        ),
      )
    } catch (err) {
      toast.error((err as Error).message || 'Không thể kết nối AI')
    } finally {
      setSending(false)
    }
  }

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
              className="rounded-lg bg-primary px-2 py-1 text-xs font-medium text-white"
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

  const activeRankingEntries = useMemo<AiRankingEntry[]>(() => {
    const byKey = new Map<string, AiRankingEntry>()
    const byId = new Map<string, AiRankingEntry>()
    for (const r of ranking) {
      byKey.set(`${r.provider}::${r.id}`, r)
      byId.set(r.id, r)
    }
    const items = availableModelOptions.map((opt) => {
      const matched = byKey.get(`${opt.provider}::${opt.value}`) ?? byId.get(opt.value)
      if (matched) {
        return {
          ...matched,
          isFree: opt.free,
          modalities: opt.modalities,
        }
      }
      return {
        rank: 0,
        id: opt.value,
        name: opt.rawLabel,
        provider: opt.provider,
        isFree: opt.free,
        modalities: opt.modalities,
        contextWindow: '—',
        overallScore: 0,
        codingScore: 0,
        reasoningScore: 0,
        visionScore: 0,
        speedLabel: 'Đang kích hoạt',
        summary: 'Model đang được kích hoạt trong Chat AI (cấu hình tại Settings).',
      }
    })
    items.sort((a, b) => b.overallScore - a.overallScore || a.name.localeCompare(b.name))
    return items.map((item, idx) => ({ ...item, rank: idx + 1 }))
  }, [availableModelOptions, ranking])

  const filteredRanking = activeRankingEntries.filter((r) => {
    if (rankingFreeOnly && !r.isFree) return false
    if (rankingModality !== 'all' && !r.modalities.includes(rankingModality)) return false
    return true
  })

  const sidebarList = (
    <>
      <div className="flex items-center justify-between border-b border-hairline/80 px-3.5 py-2.5 dark:border-gray-800">
        <div className="flex items-center gap-2">
          <Sparkles size={15} className="text-primary" />
          <span className="font-serif text-base text-ink dark:text-gray-100">AI Workspace</span>
        </div>
        <button
          type="button"
          onClick={createNewChat}
          title="Cuộc trò chuyện mới"
          className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2 py-1 text-xs font-medium text-primary transition hover:bg-primary/15"
        >
          <MessageSquarePlus size={13} />
          <span>Mới</span>
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {loadingSessions ? (
          <div className="flex items-center justify-center py-6 text-xs text-ink-muted">
            <Loader2 size={14} className="mr-1.5 animate-spin" /> Đang tải...
          </div>
        ) : sessions.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-ink-muted">
            Chưa có lịch sử chat. Nhập câu hỏi để bắt đầu ngay.
          </p>
        ) : (
          sessions.map((s) => {
            const isActive = s.id === activeSession?.id && tab === 'chat'
            return (
              <div
                key={s.id}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setSessionCtxMenu({ session: s, x: e.clientX, y: e.clientY })
                }}
                className={cn(
                  'group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition',
                  isActive
                    ? 'bg-primary/10 font-semibold text-primary'
                    : 'text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(s.id)
                    setTab('chat')
                    setMobileSidebarOpen(false)
                  }}
                  className="min-w-0 flex-1 truncate text-left"
                >
                  {s.title}
                </button>
                <button
                  type="button"
                  aria-label="Chuyển vào thùng rác"
                  onClick={() => void confirmTrashSession(s)}
                  className={cn(
                    'rounded p-1 opacity-0 transition group-hover:opacity-70 focus:opacity-100 hover:!opacity-100',
                    isActive ? 'text-primary/80 hover:text-error' : 'text-ink-muted hover:text-error',
                    'max-md:opacity-70',
                  )}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )
          })
        )}
      </div>

      <div className="border-t border-hairline/80 p-2.5 text-[11px] text-ink-muted dark:border-gray-800">
        {retention && (
          <div className="mb-1.5 flex items-center justify-between">
            <span>Tự dọn chat:</span>
            <span className="font-medium text-ink dark:text-gray-300">
              {retention.autoDeleteHours > 0 ? `${retention.autoDeleteHours}h` : 'Tắt'} · Giữ rác{' '}
              {retention.trashRetentionDays}d
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setTab('trash')
            setMobileSidebarOpen(false)
          }}
          className={cn(
            'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 transition',
            tab === 'trash'
              ? 'bg-error/15 text-error font-semibold'
              : 'hover:bg-canvas-card dark:hover:bg-dark-elevated',
          )}
        >
          <span className="flex items-center gap-1.5">
            <Trash2 size={13} /> Thùng rác AI (Text)
          </span>
          <span className="rounded-full bg-canvas px-1.5 py-0.5 text-[10px] dark:bg-dark">
            {trashedSessions.length}
          </span>
        </button>
      </div>
    </>
  )

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden p-1.5 sm:p-2.5 animate-fade-in-up">
      <div className="flex min-h-0 w-full flex-1 overflow-hidden rounded-2xl border border-hairline/80 bg-canvas-card/75 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/75">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-hairline/80 bg-canvas/50 dark:border-gray-800 dark:bg-dark/40 md:flex">
          {sidebarList}
        </aside>

        {/* Mobile Drawer Sidebar */}
        <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <SheetContent side="left" hideCloseButton className="flex w-72 max-w-[85vw] flex-col p-0 md:hidden">
            <SheetTitle className="sr-only">Danh sách hội thoại AI</SheetTitle>
            <div className="flex items-center justify-end border-b border-hairline/60 px-3 py-2 dark:border-gray-800">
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
          <header className="flex min-h-[48px] shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-hairline/80 bg-canvas/50 px-3 py-2 sm:px-4 dark:border-gray-800 dark:bg-dark/40">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button
                type="button"
                aria-label="Mở danh sách chat"
                onClick={() => setMobileSidebarOpen(true)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-body md:hidden dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <Menu size={15} />
              </button>

              <span
                className={cn(
                  'hidden h-1.5 w-1.5 shrink-0 rounded-full sm:inline-block',
                  isFreeCfBlocked
                    ? 'bg-error'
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

              <h1 className="truncate font-serif text-base font-normal text-ink sm:text-lg dark:text-gray-100">
                {tab === 'ranking'
                  ? 'Bảng xếp hạng Model AI'
                  : tab === 'code'
                    ? 'Code Sync'
                    : tab === 'trash'
                      ? `Thùng rác AI (${trashedSessions.length})`
                      : activeSession?.title || 'Chat AI'}
              </h1>

              {tab === 'chat' && (
                <span className="hidden shrink-0 rounded-full border border-hairline bg-canvas-soft/80 px-2 py-0.5 text-[10px] font-medium text-ink-muted lg:inline-flex dark:border-gray-700 dark:bg-dark">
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
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <MessageSquarePlus size={13} />
                <span className="hidden sm:inline">Mới</span>
              </button>

              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Tùy chọn Chat AI"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    <MoreHorizontal size={15} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-[220px]">
                  <DropdownMenuLabel>Chế độ</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => setTab('chat')}>
                    <Bot size={14} className={tab === 'chat' ? 'text-primary' : 'text-ink-muted'} />
                    <span className="flex-1">Chat AI</span>
                    {tab === 'chat' && <Check size={13} className="text-primary" />}
                  </DropdownMenuItem>
                  {canRanking && (
                    <DropdownMenuItem onSelect={() => setTab('ranking')}>
                      <Trophy size={14} className={tab === 'ranking' ? 'text-primary' : 'text-ink-muted'} />
                      <span className="flex-1">Bảng xếp hạng model</span>
                      {tab === 'ranking' && <Check size={13} className="text-primary" />}
                    </DropdownMenuItem>
                  )}
                  {canCodeEdit && (
                    <DropdownMenuItem onSelect={() => setTab('code')}>
                      <Code2 size={14} className={tab === 'code' ? 'text-primary' : 'text-ink-muted'} />
                      <span className="flex-1">Code Sync</span>
                      {tab === 'code' && <Check size={13} className="text-primary" />}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setTab('trash')}>
                    <Trash2 size={14} className={tab === 'trash' ? 'text-error' : 'text-ink-muted'} />
                    <span className="flex-1">Thùng rác AI ({trashedSessions.length})</span>
                    {tab === 'trash' && <Check size={13} className="text-error" />}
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
                        className="text-error data-[highlighted]:bg-error/10 data-[highlighted]:text-error"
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
                  ? 'border-error/40 bg-error/15 text-error'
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
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl text-ink dark:text-gray-100">
                    Bảng xếp hạng Model AI
                  </h2>
                  <p className="text-xs text-ink-muted">
                    Chỉ hiển thị {filteredRanking.length}/{activeRankingEntries.length} model đang bật trong Chat AI (cấu hình tại Settings).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-xl border border-hairline bg-canvas p-1 text-xs dark:border-gray-800 dark:bg-dark">
                    <button
                      type="button"
                      onClick={() => setRankingFreeOnly(true)}
                      className={cn(
                        'rounded-lg px-3 py-1 font-medium transition',
                        rankingFreeOnly ? 'bg-emerald-600 text-white' : 'text-ink-muted',
                      )}
                    >
                      Model Free
                    </button>
                    <button
                      type="button"
                      onClick={() => setRankingFreeOnly(false)}
                      className={cn(
                        'rounded-lg px-3 py-1 font-medium transition',
                        !rankingFreeOnly ? 'bg-primary text-white' : 'text-ink-muted',
                      )}
                    >
                      Tất cả
                    </button>
                  </div>

                  <div className="flex flex-wrap rounded-xl border border-hairline bg-canvas p-1 text-xs dark:border-gray-800 dark:bg-dark">
                    {(['all', 'chat', 'image', 'video', 'audio'] as const).map((mod) => (
                      <button
                        key={mod}
                        type="button"
                        onClick={() => setRankingModality(mod)}
                        className={cn(
                          'rounded-lg px-2.5 py-1 font-medium transition',
                          rankingModality === mod
                            ? 'bg-accent-teal text-white'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {mod === 'all' ? 'Mọi loại' : MODALITY_LABELS[mod]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {loadingRanking ? (
                <div className="flex h-48 items-center justify-center text-xs text-ink-muted">
                  <Loader2 size={18} className="mr-2 animate-spin text-primary" /> Đang tải bảng xếp hạng...
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-hairline bg-canvas/80 dark:border-gray-800 dark:bg-dark/60">
                  <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-hairline bg-canvas-soft/60 text-[11px] font-semibold uppercase tracking-wider text-ink-muted dark:border-gray-800 dark:bg-dark-elevated/60">
                        <th className="px-3 py-3">#</th>
                        <th className="px-3 py-3">Model &amp; Provider</th>
                        <th className="px-3 py-3">Khả năng</th>
                        <th className="px-3 py-3 text-center">Tổng</th>
                        <th className="px-3 py-3 text-center">Code</th>
                        <th className="px-3 py-3 text-center">Ảnh</th>
                        <th className="px-3 py-3">Tốc độ / Context</th>
                        <th className="px-3 py-3 text-right">Chọn</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-hairline dark:divide-gray-800">
                      {filteredRanking.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-xs text-ink-muted">
                            Không có model đang dùng nào khớp bộ lọc hiện tại. Vào Settings → AI để thêm hoặc chọn &quot;Tất cả&quot; / &quot;Mọi loại&quot;.
                          </td>
                        </tr>
                      ) : (
                        filteredRanking.map((item) => {
                          const isCurrent = item.provider === provider && item.id === model
                          return (
                            <tr
                              key={`${item.provider}::${item.id}`}
                              className={cn(
                                'hover:bg-canvas-soft/30 dark:hover:bg-dark/30',
                                isCurrent && 'bg-primary/5',
                              )}
                            >
                              <td className="px-3 py-3 font-mono font-bold text-primary">#{item.rank}</td>
                              <td className="px-3 py-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-ink dark:text-gray-100">{item.name}</span>
                                  {item.isFree ? (
                                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-500">
                                      FREE
                                    </span>
                                  ) : (
                                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-500">
                                      PAID
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-ink-muted">
                                  {item.provider} · {item.id}
                                </div>
                                <p className="mt-1 text-[11px] text-ink-muted">{item.summary}</p>
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex flex-wrap gap-1">
                                  {item.modalities.map((mod) => (
                                    <span
                                      key={mod}
                                      className="rounded-md border border-hairline bg-canvas-soft px-1.5 py-0.5 text-[10px] font-medium text-ink-body dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
                                    >
                                      {MODALITY_LABELS[mod] ?? mod}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="px-3 py-3 text-center font-mono font-bold text-ink dark:text-gray-100">
                                {item.overallScore || '—'}
                              </td>
                              <td className="px-3 py-3 text-center font-mono text-ink-body dark:text-gray-300">
                                {item.codingScore || '—'}
                              </td>
                              <td className="px-3 py-3 text-center font-mono text-ink-body dark:text-gray-300">
                                {item.visionScore || '—'}
                              </td>
                              <td className="px-3 py-3 text-[11px] text-ink-muted">
                                <div>{item.speedLabel}</div>
                                <div className="font-mono">{item.contextWindow}</div>
                              </td>
                              <td className="px-3 py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    userMutatedModelRef.current = true
                                    setProvider(item.provider)
                                    setModel(item.id)
                                    useUserPrefsStore.getState().patchPrefs('ai', {
                                      provider: item.provider,
                                      model: item.id,
                                    })
                                    setTab('chat')
                                    toast.success(`Đã chọn ${item.name}`)
                                  }}
                                  className={cn(
                                    'rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition',
                                    isCurrent
                                      ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25'
                                      : 'bg-primary text-white hover:bg-primary-hover',
                                  )}
                                >
                                  {isCurrent ? 'Đang dùng' : 'Dùng'}
                                </button>
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : tab === 'code' ? (
            <AiCodeEditorPanel provider={provider} model={model} />
          ) : tab === 'trash' ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
              <div className="mb-4">
                <h2 className="font-serif text-xl text-ink dark:text-gray-100">
                  Thùng rác Chat AI (Chỉ giữ Text)
                </h2>
                <p className="text-xs text-ink-muted">
                  Tự động xóa vĩnh viễn sau {retention?.trashRetentionDays ?? 7} ngày (được Admin cấu hình 7–30 ngày). Ảnh đính kèm được loại bỏ để nhẹ kho D1 và tự động lưu bản text lên Telegram nếu bật.
                </p>
              </div>
              {trashedSessions.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-hairline text-xs text-ink-muted dark:border-gray-800">
                  <Trash2 size={28} className="mb-2 opacity-40" />
                  Thùng rác Chat AI đang trống.
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {trashedSessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-col justify-between rounded-xl border border-hairline bg-canvas/80 p-3.5 dark:border-gray-800 dark:bg-dark/60"
                    >
                      <div>
                        <div className="line-clamp-2 text-sm font-semibold text-ink dark:text-gray-100">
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
                          className="inline-flex items-center gap-1 rounded-lg border border-hairline px-2.5 py-1 text-xs font-medium text-ink-body hover:border-primary hover:text-primary dark:border-gray-700 dark:text-gray-300"
                        >
                          <ArchiveRestore size={12} /> Khôi phục
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePermanent(s.id, s.title)}
                          className="inline-flex items-center gap-1 rounded-lg bg-error/15 px-2.5 py-1 text-xs font-medium text-error hover:bg-error hover:text-white"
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
              <div className="min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-3 sm:p-5">
                {!activeSession || activeSession.messages.length === 0 ? (
                  <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
                    <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
                      <Sparkles size={26} />
                    </div>
                    <h2 className="font-serif text-2xl text-ink dark:text-gray-100">
                      Trợ lý AI &amp; Tìm kiếm thông minh
                    </h2>
                    <p className="mt-1.5 max-w-md text-xs sm:text-sm text-ink-muted">
                      Hỏi đáp đa nhà cung cấp, dán ảnh trực tiếp bằng{' '}
                      <kbd className="rounded border px-1">Ctrl+V</kbd> hoặc bật{' '}
                      <strong>Tìm kiếm AI</strong> để tra cứu Notes, Skills và File của bạn.
                    </p>

                    <div className="mt-5 grid w-full gap-2 sm:grid-cols-2">
                      {STARTER_PROMPTS.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => void handleSend(item)}
                          className="rounded-xl border border-hairline/80 bg-canvas/80 px-3.5 py-2.5 text-left text-xs font-medium text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-800 dark:bg-dark/70 dark:text-gray-300"
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  activeSession.messages.map((msg) => {
                    const isUser = msg.role === 'user'
                    return (
                      <div
                        key={msg.id}
                        className={cn('flex flex-col', isUser ? 'items-end' : 'items-start')}
                      >
                        <div className="mb-1 flex items-center gap-2 px-1 text-[11px] text-ink-muted">
                          <span className="font-medium text-ink-body dark:text-gray-300">
                            {isUser ? 'Bạn' : 'AI'}
                          </span>
                          {msg.model && <span className="font-mono text-[10px]">{msg.model}</span>}
                        </div>

                        <div
                          onContextMenu={
                            !isUser
                              ? (e) => {
                                  e.preventDefault()
                                  setMsgCtxMenu({ msg, x: e.clientX, y: e.clientY })
                                }
                              : undefined
                          }
                          className={cn(
                            'max-w-[92%] sm:max-w-[82%] rounded-2xl border px-4 py-3 shadow-sm',
                            isUser
                              ? 'border-primary/30 bg-primary/10 text-ink dark:bg-primary/20 dark:text-gray-100'
                              : 'border-hairline bg-canvas/90 text-ink dark:border-gray-800 dark:bg-dark/80 dark:text-gray-100',
                          )}
                        >
                          {msg.images && msg.images.length > 0 ? (
                            <div className="mb-2 flex flex-wrap gap-2">
                              {msg.images.map((img, idx) =>
                                img.dataBase64 ? (
                                  <img
                                    key={idx}
                                    src={`data:${img.mimeType};base64,${img.dataBase64}`}
                                    alt={`Ảnh đính kèm ${idx + 1}`}
                                    className="max-h-48 max-w-[240px] rounded-xl border border-hairline/70 object-cover shadow-xs dark:border-gray-700"
                                  />
                                ) : (
                                  <span
                                    key={idx}
                                    className="inline-flex items-center gap-1 rounded-lg border border-hairline/70 bg-canvas-soft px-2 py-1 text-[11px] text-ink-muted dark:border-gray-700 dark:bg-dark-elevated"
                                  >
                                    Ảnh đính kèm{img.compressedBytes ? ` (${formatKb(img.compressedBytes)})` : ''}
                                  </span>
                                ),
                              )}
                            </div>
                          ) : msg.hasImages ? (
                            <div className="mb-1.5 inline-flex items-center rounded-md bg-canvas-soft px-2 py-0.5 text-[10px] text-ink-muted dark:bg-dark-elevated">
                              [Tin nhắn có ảnh đính kèm — đã tối ưu bộ nhớ]
                            </div>
                          ) : null}

                          {msg.content && (
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                              {msg.content}
                            </p>
                          )}

                          {!isUser && msg.sources && msg.sources.length > 0 && (
                            <div className="mt-3 space-y-1.5 border-t border-hairline/60 pt-2.5 dark:border-gray-800">
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                                Nguồn tham khảo ({msg.sources.length})
                              </p>
                              <div className="grid gap-1.5 sm:grid-cols-2">
                                {msg.sources.map((src) => (
                                  <button
                                    key={`${src.kind}-${src.id}`}
                                    type="button"
                                    onClick={() => handleOpenSource(src)}
                                    className="flex items-start gap-2 rounded-xl border border-hairline/70 bg-canvas-soft/80 p-2 text-left transition hover:border-primary/50 dark:border-gray-800 dark:bg-dark-elevated/80"
                                  >
                                    <span className="mt-0.5 shrink-0 text-primary">
                                      {src.kind === 'note' ? (
                                        <NotebookPen size={13} />
                                      ) : src.kind === 'skill' ? (
                                        <Blocks size={13} />
                                      ) : (
                                        <HardDrive size={13} />
                                      )}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                                        {src.title}
                                      </div>
                                      {src.snippet && (
                                        <div className="line-clamp-1 text-[11px] text-ink-muted">
                                          {src.snippet}
                                        </div>
                                      )}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {!isUser && (
                            <div className="mt-2 flex items-center justify-end gap-1.5 border-t border-hairline/50 pt-1.5 dark:border-gray-800">
                              <button
                                type="button"
                                onClick={() => void handleCopy(msg)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
                              >
                                {copiedId === msg.id ? <Check size={12} className="text-success" /> : <Copy size={12} />}
                                <span>{copiedId === msg.id ? 'Đã chép' : 'Copy'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={savingNoteId === msg.id}
                                onClick={() => void handleSaveNote(msg)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                              >
                                {savingNoteId === msg.id ? (
                                  <Loader2 size={12} className="animate-spin" />
                                ) : (
                                  <FilePlus2 size={12} />
                                )}
                                <span>Lưu vào Note</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
                {sending && (
                  <div className="flex items-center gap-2 text-xs text-ink-muted">
                    <Loader2 size={14} className="animate-spin text-primary" />
                    <span>AI đang suy nghĩ...</span>
                  </div>
                )}
                <div ref={endRef} />
              </div>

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
                  'shrink-0 border-t border-hairline/80 bg-canvas/70 p-3 sm:px-5 transition dark:border-gray-800 dark:bg-dark/70',
                  isDragOver && 'ring-2 ring-inset ring-primary/60 bg-primary/5',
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
                        ? 'border-primary/40 bg-primary/10 text-primary'
                        : 'border-hairline bg-canvas text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300',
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
                        ? 'border-accent-teal/40 bg-accent-teal/10 text-accent-teal'
                        : 'border-hairline bg-canvas text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300',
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
                        className="group relative overflow-hidden rounded-xl border border-hairline bg-canvas-soft dark:border-gray-700 dark:bg-dark-elevated"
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
                          className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white transition hover:bg-error"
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
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-hairline bg-canvas/90 text-ink-muted transition hover:border-primary/50 hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                  >
                    {compressingImg ? (
                      <Loader2 size={16} className="animate-spin text-primary" />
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
                    className="max-h-36 min-h-[44px] flex-1 resize-none rounded-xl border border-hairline bg-canvas/90 px-3.5 py-2.5 text-sm text-ink outline-none transition focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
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
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-4 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95 disabled:opacity-50"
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
      <FloatingPopover
        open={Boolean(sessionCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setSessionCtxMenu(null)
        }}
        point={sessionCtxMenu ? { x: sessionCtxMenu.x, y: sessionCtxMenu.y } : null}
        modal={false}
        className="min-w-[196px] p-1"
      >
        {sessionCtxMenu && (
          <div className="flex flex-col text-xs">
            <button
              type="button"
              onClick={() => {
                const target = sessionCtxMenu.session
                setSessionCtxMenu(null)
                setActiveId(target.id)
                setTab('chat')
                setMobileSidebarOpen(false)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Bot size={13} className="text-ink-muted" />
              <span>Mở cuộc trò chuyện</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const title = sessionCtxMenu.session.title
                setSessionCtxMenu(null)
                void navigator.clipboard
                  .writeText(title)
                  .then(() => toast.success('Đã copy tiêu đề'))
                  .catch(() => toast.error('Không thể copy'))
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy tiêu đề</span>
            </button>
            {sessionCtxMenu.session.messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const target = sessionCtxMenu.session
                  setSessionCtxMenu(null)
                  void handleCopyConversationMarkdown(target)
                }}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Download size={13} className="text-ink-muted" />
                <span>Copy Markdown</span>
              </button>
            )}
            <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800/80" />
            <button
              type="button"
              onClick={() => {
                const target = sessionCtxMenu.session
                setSessionCtxMenu(null)
                void confirmTrashSession(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-error transition hover:bg-error/10"
            >
              <Trash2 size={13} />
              <span>Xóa cuộc trò chuyện...</span>
            </button>
          </div>
        )}
      </FloatingPopover>

      {/* Right-click context menu for AI assistant message bubbles */}
      <FloatingPopover
        open={Boolean(msgCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setMsgCtxMenu(null)
        }}
        point={msgCtxMenu ? { x: msgCtxMenu.x, y: msgCtxMenu.y } : null}
        modal={false}
        className="min-w-[196px] p-1"
      >
        {msgCtxMenu && (
          <div className="flex flex-col text-xs">
            <button
              type="button"
              onClick={() => {
                const target = msgCtxMenu.msg
                setMsgCtxMenu(null)
                void handleCopy(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy nội dung</span>
            </button>
            <button
              type="button"
              disabled={savingNoteId === msgCtxMenu.msg.id}
              onClick={() => {
                const target = msgCtxMenu.msg
                setMsgCtxMenu(null)
                void handleSaveNote(target)
              }}
              className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-50 dark:text-gray-200 dark:hover:bg-dark"
            >
              <FilePlus2 size={13} className="text-ink-muted" />
              <span>Lưu vào Note</span>
            </button>
            {canRegenerateAssistantMsg(msgCtxMenu.msg.id) && (
              <>
                <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    const targetId = msgCtxMenu.msg.id
                    setMsgCtxMenu(null)
                    void handleRegenerate(targetId)
                  }}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-primary dark:text-gray-200 dark:hover:bg-dark"
                >
                  <RotateCcw size={13} className="text-ink-muted" />
                  <span>Tạo lại câu trả lời</span>
                </button>
              </>
            )}
          </div>
        )}
      </FloatingPopover>
    </div>
  )
}
