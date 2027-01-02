import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  fetchProviderModels,
  getAiConfig,
  listAiSessions,
  getAiSessionMessages, type AiModelInfo,
  type AiProvider,
  type AiQuotaStatus, type AiRetentionConfig, type AiSessionSummary
} from '@/shared/utils/ai'
import type { AiConversation } from './aiConversation'

interface Options {
  userMutatedModelRef: React.MutableRefObject<boolean>
  setProvider: React.Dispatch<React.SetStateAction<AiProvider>>
  setModel: React.Dispatch<React.SetStateAction<string>>
}

export function useAiWorkspace({ userMutatedModelRef, setProvider, setModel }: Options) {
  const [sessions, setSessions] = useState<AiConversation[]>([])
  const [trashedSessions, setTrashedSessions] = useState<AiSessionSummary[]>([])
  const [activeId, setActiveId] = useState<string>('')
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [enabledModels, setEnabledModels] = useState<AiModelInfo[]>([])
  const [providerModels, setProviderModels] = useState<AiModelInfo[]>([])
  const [quota, setQuota] = useState<AiQuotaStatus | null>(null)
  const [retention, setRetention] = useState<AiRetentionConfig | null>(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions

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

  return {
    enabledModels, activeSession, providerModels, quota, setSessions, setActiveId,
    sessionsRef, activeIdRef, setTrashedSessions, retention, loadWorkspaceMeta, setQuota,
    loadingSessions, sessions, trashedSessions,
  }
}
