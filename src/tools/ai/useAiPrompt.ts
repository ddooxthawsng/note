import { useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  chatWithAi, type AiChatMessage,
  type AiModality, type AiProvider,
  type AiQuotaStatus
} from '@/shared/utils/ai'
import { rustCompressImage } from '@/shared/wasm/rustCore'
import { MAX_IMAGES_PER_MSG, FIRST_PASS_TARGET_BYTES, MAX_COMPRESSED_BYTES, fileToBase64 } from './aiConversation'
import type { StoredChatImage, PendingAiImage, StoredMessage, AiConversation } from './aiConversation'

interface Options {
  activeSession: AiConversation | null
  isFreeCfBlocked: boolean
  selectedModelMeta: { compositeKey: string; value: string; rawLabel: string; label: string; provider: AiProvider; free: boolean; modalities: AiModality[]; } | { compositeKey: string; value: string; label: string; provider: AiProvider; free: boolean; modalities: AiModality[]; }
  model: string
  searchWorkspace: boolean
  setQuota: React.Dispatch<React.SetStateAction<AiQuotaStatus | null>>
  setSessions: React.Dispatch<React.SetStateAction<AiConversation[]>>
  userMutatedModelRef: React.MutableRefObject<boolean>
  setProvider: React.Dispatch<React.SetStateAction<AiProvider>>
  setModel: React.Dispatch<React.SetStateAction<string>>
  setActiveId: React.Dispatch<React.SetStateAction<string>>
}

export function useAiPrompt({
  activeSession, isFreeCfBlocked, selectedModelMeta, model, searchWorkspace, setQuota,
  setSessions, userMutatedModelRef, setProvider, setModel, setActiveId,
}: Options) {
  const [prompt, setPrompt] = useState('')
  const [pendingImages, setPendingImages] = useState<PendingAiImage[]>([])
  const [compressingImg, setCompressingImg] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const [sending, setSending] = useState(false)
  const imgInputRef = useRef<HTMLInputElement>(null)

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

  return {
    handleSend, sending, setIsDragOver, attachImageFiles, isDragOver, pendingImages,
    setPendingImages, imgInputRef, compressingImg, prompt, setPrompt,
    canRegenerateAssistantMsg, handleRegenerate,
  }
}
