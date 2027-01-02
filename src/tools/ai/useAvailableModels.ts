import { useMemo } from 'react'
import {
  FREE_AI_MODEL_OPTIONS,type AiModality,
  type AiModelInfo,
  type AiProvider
} from '@/shared/utils/ai'

interface Options {
  enabledModels: AiModelInfo[]
  providerModels: AiModelInfo[]
  model: string
  provider: AiProvider
}

export function useAvailableModels({
  enabledModels,
  providerModels,
  model,
  provider,
}: Options) {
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

  return {
    availableModelOptions,
  }
}
