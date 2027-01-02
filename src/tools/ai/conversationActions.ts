import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  trashAiSession,
  restoreAiSession,
  deleteAiSessionPermanently, type AiRetentionConfig, type AiSessionSummary
} from '@/shared/utils/ai'
import type { WorkspaceTab, AiConversation } from './aiConversation'

interface Options {
  setSessions: React.Dispatch<React.SetStateAction<AiConversation[]>>
  setActiveId: React.Dispatch<React.SetStateAction<string>>
  setTab: React.Dispatch<React.SetStateAction<WorkspaceTab>>
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>
  sessionsRef: React.MutableRefObject<AiConversation[]>
  activeIdRef: React.MutableRefObject<string>
  setTrashedSessions: React.Dispatch<React.SetStateAction<AiSessionSummary[]>>
  model: string
  retention: AiRetentionConfig | null
  loadWorkspaceMeta: () => Promise<void>
}

export function conversationActions({
  setSessions, setActiveId, setTab, setMobileSidebarOpen, sessionsRef, activeIdRef,
  setTrashedSessions, model, retention, loadWorkspaceMeta,
}: Options) {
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

  return {
    createNewChat, confirmTrashSession, handleCopyConversationMarkdown,
    handleExportConversationMarkdown, handleRestoreSession, handleDeletePermanent,
  }
}
