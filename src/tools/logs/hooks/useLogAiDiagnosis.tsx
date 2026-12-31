import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useUiStore } from '@/shared/store/uiStore'
import {
  FREE_AI_MODEL_OPTIONS,
  getAiConfig,
  type AiModelInfo,
  type AiProvider,
} from '@/shared/utils/ai'
import { listRooms, sendMessage } from '@/tools/chat/chatService'
import type { ChatRoom } from '@/tools/chat/types'
import { createNote } from '@/tools/notes/services/noteService'
import {
  buildAiLogContextPayload,
  formatDiagnosisToJiraMarkdown,
  formatDiagnosisToNoteHtml,
} from '../logPromptBuilder'
import {
  analyzeLogsWithAi,
  askLogFollowUp,
  loadRecentLogAnalyses,
  saveRecentLogAnalysis,
  type FollowUpMessage,
} from '../logAiService'
import { makeModelKey } from '../components/AiDiagnosisDrawer'
import type {
  AiLogDiagnosis,
  ErrorCluster,
  LogEntry,
  LogSourceMeta,
} from '../types'

export interface UseLogAiDiagnosisParams {
  user: { uid: string } | null
  hasAiPerm: boolean
  entries: LogEntry[]
  clusters: ErrorCluster[]
  sourceMeta: LogSourceMeta
  appPrefixes: string[]
  userQuestion: string
  aiContext: ReturnType<typeof buildAiLogContextPayload>
  setAiPanelOpen: (open: boolean) => void
  setMobilePane: (pane: 'logs' | 'ai') => void
}

export function useLogAiDiagnosis({
  user,
  hasAiPerm,
  entries,
  clusters,
  sourceMeta,
  appPrefixes,
  userQuestion,
  aiContext,
  setAiPanelOpen,
  setMobilePane,
}: UseLogAiDiagnosisParams) {
  const navigate = useNavigate()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)

  const [modelOptions, setModelOptions] = useState<AiModelInfo[]>(() =>
    FREE_AI_MODEL_OPTIONS.map((m) => ({
      id: m.value,
      label: m.label,
      provider: m.provider,
      free: m.free,
      modalities: m.modalities,
    })),
  )
  const [selectedModelKey, setSelectedModelKey] = useState(
    makeModelKey('cloudflare', FREE_AI_MODEL_OPTIONS[0].value),
  )
  const [analyzing, setAnalyzing] = useState(false)
  const [diagnosis, setDiagnosis] = useState<AiLogDiagnosis | null>(null)
  const [followUpHistory, setFollowUpHistory] = useState<FollowUpMessage[]>([])
  const [askingFollowUp, setAskingFollowUp] = useState(false)
  const [recentAnalyses, setRecentAnalyses] = useState<AiLogDiagnosis[]>(() =>
    loadRecentLogAnalyses(user?.uid),
  )
  const [savingNote, setSavingNote] = useState(false)
  const [chatRooms, setChatRooms] = useState<ChatRoom[]>([])
  const [sendingChat, setSendingChat] = useState(false)

  // Refresh recent analyses on user switch
  useEffect(() => {
    setRecentAnalyses(loadRecentLogAnalyses(user?.uid))
  }, [user?.uid])

  // Load AI config & enabled models
  useEffect(() => {
    if (!hasAiPerm) return
    let cancelled = false
    void getAiConfig()
      .then((cfg) => {
        if (cancelled) return
        const base: AiModelInfo[] = FREE_AI_MODEL_OPTIONS.map((m) => ({
          id: m.value,
          label: m.label,
          provider: m.provider,
          free: m.free,
          modalities: m.modalities,
        }))
        const merged = [...base]
        for (const m of cfg.enabledModels ?? []) {
          if (!merged.some((x) => x.provider === m.provider && x.id === m.id)) {
            merged.push(m)
          }
        }
        setModelOptions(merged)
        const savedKey = useUserPrefsStore.getState().prefs.logs?.selectedModelKey
        const savedValid =
          savedKey && merged.some((m) => makeModelKey(m.provider, m.id) === savedKey)
        if (!savedValid) {
          const preferred =
            merged.find((m) => m.id.includes('qwen2.5-coder')) ??
            merged.find((m) => m.provider === cfg.provider && m.id === cfg.model) ??
            merged[0]
          if (preferred) setSelectedModelKey(makeModelKey(preferred.provider, preferred.id))
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [hasAiPerm])

  async function handleRunAnalysis(overrideFocus?: { clusterFp?: string | null; entryId?: number | null }) {
    if (!hasAiPerm) {
      toast.error('Bạn chưa có quyền sử dụng Trợ lý AI.')
      return
    }
    const ctx = overrideFocus
      ? buildAiLogContextPayload({
          entries,
          clusters,
          focusClusterFingerprint: overrideFocus.clusterFp ?? null,
          focusEntryId: overrideFocus.entryId ?? null,
          sourceMeta,
          userQuestion,
          appPackagePrefixes: appPrefixes,
        })
      : aiContext

    if (!ctx.promptText.trim()) {
      toast.error('Hãy dán hoặc tải log trước khi phân tích.')
      return
    }

    const [provRaw, ...idParts] = selectedModelKey.split('::')
    const provider = (provRaw || 'cloudflare') as AiProvider
    const model = idParts.join('::')

    setAnalyzing(true)
    setAiPanelOpen(true)
    setMobilePane('ai')
    try {
      const result = await analyzeLogsWithAi({
        promptText: ctx.promptText,
        redactedCount: ctx.redaction.redactedCount,
        sourceLabel: sourceMeta.label,
        provider,
        model,
      })
      setDiagnosis(result)
      setFollowUpHistory([])
      setRecentAnalyses(saveRecentLogAnalysis(user?.uid, result))
      toast.success('Đã phân tích xong!')
    } catch (err) {
      toast.error(`Lỗi phân tích AI: ${(err as Error).message}`)
    } finally {
      setAnalyzing(false)
    }
  }

  async function handleAskFollowUp(question: string) {
    if (!diagnosis) return
    const [provRaw, ...idParts] = selectedModelKey.split('::')
    const provider = (provRaw || 'cloudflare') as AiProvider
    const model = idParts.join('::')

    setAskingFollowUp(true)
    setFollowUpHistory((prev) => [...prev, { role: 'user', content: question }])
    try {
      const reply = await askLogFollowUp({
        diagnosis,
        redactedContext: aiContext.promptText,
        history: followUpHistory,
        question,
        provider,
        model,
      })
      setFollowUpHistory((prev) => [...prev, { role: 'assistant', content: reply }])
    } catch (err) {
      toast.error(`Lỗi hỏi tiếp: ${(err as Error).message}`)
    } finally {
      setAskingFollowUp(false)
    }
  }

  async function handleSaveToNote() {
    if (!user || !diagnosis) return
    setSavingNote(true)
    try {
      const html = formatDiagnosisToNoteHtml(diagnosis, sourceMeta, aiContext.promptText)
      const noteId = await createNote(user.uid, {
        title: `[Incident] ${diagnosis.title}`,
        content: html,
        tags: ['incident', 'k8s-log', diagnosis.category.toLowerCase()],
      })
      toast.success(
        <span>
          Đã lưu Incident Report vào Notes.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              setEditingNoteId(noteId)
              navigate('/tools/notes')
            }}
          >
            Mở ngay
          </button>
        </span>,
        { duration: 5000 },
      )
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSavingNote(false)
    }
  }

  function handleLoadChatRooms() {
    void listRooms()
      .then((rooms) => setChatRooms(rooms))
      .catch((err) => toast.error((err as Error).message))
  }

  async function handleSendToChat(roomId: string) {
    if (!diagnosis) return
    setSendingChat(true)
    try {
      const md = formatDiagnosisToJiraMarkdown(diagnosis, sourceMeta)
      await sendMessage(roomId, { text: md })
      toast.success('Đã gửi cảnh báo vào phòng Chat!')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSendingChat(false)
    }
  }

  function handleCopyJiraMarkdown() {
    if (!diagnosis) return
    const md = formatDiagnosisToJiraMarkdown(diagnosis, sourceMeta, aiContext.promptText)
    void navigator.clipboard.writeText(md).then(
      () => toast.success('Đã copy Markdown chuẩn Jira!'),
      () => toast.error('Không thể copy'),
    )
  }

  return {
    modelOptions,
    selectedModelKey,
    setSelectedModelKey,
    analyzing,
    diagnosis,
    setDiagnosis,
    followUpHistory,
    setFollowUpHistory,
    askingFollowUp,
    recentAnalyses,
    savingNote,
    chatRooms,
    sendingChat,
    handleRunAnalysis,
    handleAskFollowUp,
    handleSaveToNote,
    handleLoadChatRooms,
    handleSendToChat,
    handleCopyJiraMarkdown,
  }
}
