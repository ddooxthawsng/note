import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { notifyDataChanged } from '@/shared/lib/localCache'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  FREE_AI_MODELS, saveAiConfig, testAiModel,
  type AiModality,
  type AiModelInfo,
  type AiProvider, type TestAiModelResult
} from '@/shared/utils/ai'

interface Options {
  enabledModels: AiModelInfo[]
  loadedModels: AiModelInfo[]
  setEnabledModels: React.Dispatch<React.SetStateAction<AiModelInfo[]>>
  isAdmin: boolean
  aiProviderKeys: Partial<Record<AiProvider, string>>
  aiProvider: AiProvider
  aiModel: string
}

export function useModelTesting({
  enabledModels, loadedModels, setEnabledModels, isAdmin, aiProviderKeys, aiProvider,
  aiModel,
}: Options) {
  const [testingModelKey, setTestingModelKey] = useState<string | null>(null)
  const [modelTestResults, setModelTestResults] = useState<Record<string, TestAiModelResult>>({})
  const [quickPingRunning, setQuickPingRunning] = useState(false)
  const [quickPingTarget, setQuickPingTarget] = useState<'loaded' | 'enabled' | null>(null)
  const [quickPingLimit, setQuickPingLimit] = useState<number>(20)
  const [quickPingStats, setQuickPingStats] = useState<{
    done: number
    total: number
    ok: number
    added: number
    failed: number
  } | null>(null)
  const pingAbortRef = useRef(false)
  const [modelSearch, setModelSearch] = useState('')
  const [modelFreeOnly, setModelFreeOnly] = useState(false)

  useEffect(() => {
    return () => {
      pingAbortRef.current = true
    }
  }, [])

  function modelCompositeKey(provider: AiProvider, modelId: string): string {
    return `${provider}::${modelId.trim()}`
  }

  function isModelEnabled(provider: AiProvider, modelId: string): boolean {
    const clean = modelId.trim()
    return enabledModels.some((m) => m.provider === provider && m.id === clean)
  }

  function buildQuickModelInfo(provider: AiProvider, modelId: string): AiModelInfo {
    const clean = modelId.trim()
    const fromLoaded = loadedModels.find((m) => m.provider === provider && m.id === clean)
    if (fromLoaded) return fromLoaded
    const lower = clean.toLowerCase()
    const mods: AiModality[] = ['chat']
    if (
      provider === 'gemini' ||
      lower.includes('vision') ||
      lower.includes('gemma-3') ||
      lower.includes('pixtral') ||
      lower.includes('vl')
    ) {
      mods.push('image')
    }
    if (provider === 'gemini' && lower.startsWith('gemini-')) {
      mods.push('video', 'audio')
    }
    return {
      id: clean,
      label: clean,
      provider,
      free: provider !== 'openrouter' || lower.includes(':free') || lower === 'openrouter/free',
      modalities: mods,
    }
  }

  function toggleEnabledModel(item: AiModelInfo) {
    const cleanId = item.id.trim()
    if (!cleanId) return
    setEnabledModels((prev) => {
      const exists = prev.some((m) => m.provider === item.provider && m.id === cleanId)
      if (exists) {
        return prev.filter((m) => !(m.provider === item.provider && m.id === cleanId))
      }
      return [...prev, { ...item, id: cleanId, label: item.label || cleanId }]
    })
  }

  async function handleTestSingleModel(provider: AiProvider, modelId: string) {
    if (!isAdmin) return
    const cleanId = modelId.trim()
    if (!cleanId) {
      toast.error('Chưa nhập model cần test.')
      return
    }
    const key = modelCompositeKey(provider, cleanId)
    setTestingModelKey(key)
    try {
      const res = await testAiModel({
        provider,
        model: cleanId,
        apiKey: aiProviderKeys[provider]?.trim() || undefined,
      })
      setModelTestResults((prev) => ({ ...prev, [key]: res }))
      if (res.ok) {
        toast.success(`OK (${res.latencyMs}ms): ${cleanId}`)
      } else {
        toast.error(res.error || `Model ${cleanId} test thất bại`)
      }
    } catch (err) {
      const msg = (err as Error).message || 'Không thể test model.'
      setModelTestResults((prev) => ({
        ...prev,
        [key]: { ok: false, provider, model: cleanId, latencyMs: 0, error: msg },
      }))
      toast.error(msg)
    } finally {
      setTestingModelKey((curr) => (curr === key ? null : curr))
    }
  }

  async function runQuickPingPool(
    items: AiModelInfo[],
    options: { autoAdd: boolean; target: 'loaded' | 'enabled' },
  ) {
    if (!isAdmin || quickPingRunning || items.length === 0) return
    pingAbortRef.current = false
    setQuickPingRunning(true)
    setQuickPingTarget(options.target)

    const workingEnabled = [...enabledModels]
    const enabledKeySet = new Set(workingEnabled.map((m) => modelCompositeKey(m.provider, m.id)))
    let cursor = 0
    let doneCount = 0
    let okCount = 0
    let addedCount = 0
    let failedCount = 0
    setQuickPingStats({ done: 0, total: items.length, ok: 0, added: 0, failed: 0 })

    const workers = Array.from({ length: Math.min(3, items.length) }, async () => {
      while (!pingAbortRef.current) {
        const idx = cursor++
        if (idx >= items.length) break
        const item = items[idx]
        const key = modelCompositeKey(item.provider, item.id)
        let outcome: TestAiModelResult
        try {
          outcome = await testAiModel({
            provider: item.provider,
            model: item.id,
            apiKey: aiProviderKeys[item.provider]?.trim() || undefined,
          })
        } catch (err) {
          outcome = {
            ok: false,
            provider: item.provider,
            model: item.id,
            latencyMs: 0,
            error: (err as Error).message || 'Ping thất bại',
          }
        }
        setModelTestResults((prev) => ({ ...prev, [key]: outcome }))
        doneCount++
        if (outcome.ok) {
          okCount++
          if (options.autoAdd && !enabledKeySet.has(key)) {
            enabledKeySet.add(key)
            workingEnabled.push({
              ...item,
              id: item.id.trim(),
              label: item.label || item.id.trim(),
            })
            addedCount++
            setEnabledModels([...workingEnabled])
          }
        } else {
          failedCount++
        }
        setQuickPingStats({
          done: doneCount,
          total: items.length,
          ok: okCount,
          added: addedCount,
          failed: failedCount,
        })
      }
    })

    try {
      await Promise.all(workers)
      if (options.autoAdd && addedCount > 0) {
        const activeKey = aiProviderKeys[aiProvider]?.trim() || null
        const saved = await saveAiConfig({
          provider: aiProvider,
          model: aiModel.trim() || FREE_AI_MODELS[0],
          apiKey: aiProvider === 'cloudflare' ? null : activeKey,
          providerKeys: aiProviderKeys,
          enabledModels: workingEnabled,
        })
        if (saved.enabledModels) setEnabledModels(saved.enabledModels)
        notifyDataChanged('config:ai')
        toast.success(`Ping nhanh xong: +${addedCount} model sống đã tự thêm & lưu vào Chat (${failedCount} lỗi).`)
      } else if (pingAbortRef.current) {
        toast(`Đã dừng ping (${doneCount}/${items.length}): ${okCount} OK · ${failedCount} lỗi.`)
      } else if (options.autoAdd) {
        toast(`Ping xong ${doneCount} model: ${okCount} OK (đã có trong Chat) · ${failedCount} lỗi.`)
      } else {
        toast.success(`Đã ping ${doneCount}/${items.length} model: ${okCount} hoạt động · ${failedCount} lỗi.`)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Lỗi khi ping nhanh danh sách model.')
    } finally {
      setQuickPingRunning(false)
      setQuickPingTarget(null)
    }
  }

  async function handleQuickPingLoadedAndAdd() {
    const unadded = filteredLoadedModels.filter((m) => !isModelEnabled(m.provider, m.id))
    const basePool = unadded.length > 0 ? unadded : filteredLoadedModels
    if (basePool.length === 0) {
      toast.error('Không có model nào trong bộ lọc để ping.')
      return
    }
    const sliced = quickPingLimit > 0 ? basePool.slice(0, quickPingLimit) : basePool
    await runQuickPingPool(sliced, { autoAdd: true, target: 'loaded' })
  }

  async function handleQuickPingEnabled() {
    if (enabledModels.length === 0) {
      toast.error('Chưa có model nào được bật trong Chat.')
      return
    }
    await runQuickPingPool(enabledModels, { autoAdd: false, target: 'enabled' })
  }

  async function handleRemoveFailedEnabled() {
    if (!isAdmin || quickPingRunning) return
    const kept = enabledModels.filter(
      (em) => modelTestResults[modelCompositeKey(em.provider, em.id)]?.ok !== false,
    )
    const removedCount = enabledModels.length - kept.length
    if (removedCount === 0) return
    const confirmed = await confirmDialog(
      `Gỡ ${removedCount} model lỗi?`,
      'Các model kiểm tra thất bại sẽ bị gỡ khỏi danh sách Chat AI và lưu lại.',
      'Gỡ model lỗi',
    )
    if (!confirmed) return
    setEnabledModels(kept)
    try {
      const activeKey = aiProviderKeys[aiProvider]?.trim() || null
      await saveAiConfig({
        provider: aiProvider,
        model: aiModel.trim() || FREE_AI_MODELS[0],
        apiKey: aiProvider === 'cloudflare' ? null : activeKey,
        providerKeys: aiProviderKeys,
        enabledModels: kept,
      })
      notifyDataChanged('config:ai')
      toast.success(`Đã gỡ ${removedCount} model lỗi & lưu danh sách Chat!`)
    } catch (err) {
      toast.error((err as Error).message || 'Đã gỡ trên giao diện, hãy bấm Lưu cấu hình.')
    }
  }
  const filteredLoadedModels = loadedModels.filter((m) => {
    if (modelFreeOnly && !m.free) return false
    if (!modelSearch.trim()) return true
    const q = modelSearch.trim().toLowerCase()
    return m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q)
  })
  const failedEnabledCount = enabledModels.filter(
    (em) => modelTestResults[modelCompositeKey(em.provider, em.id)]?.ok === false,
  ).length

  return {
    toggleEnabledModel, modelCompositeKey, modelTestResults, testingModelKey, isModelEnabled,
    handleTestSingleModel, buildQuickModelInfo, filteredLoadedModels, modelSearch,
    setModelSearch, setModelFreeOnly, modelFreeOnly, quickPingLimit, quickPingRunning,
    setQuickPingLimit, quickPingTarget, pingAbortRef, handleQuickPingLoadedAndAdd,
    quickPingStats, handleQuickPingEnabled, failedEnabledCount, handleRemoveFailedEnabled,
  }
}
