import { useMemo, useRef, useState } from 'react'
import {
  type CloudApiTokenPreset
} from '../buildApiClient'
import type { useShellDraft } from './useShellDraft'

interface Options {
  tokenPresets: CloudApiTokenPreset[]
  draft: Pick<ReturnType<typeof useShellDraft>,
    'selectedTokenPresetId' | 'targetMode'
    | 'podTarget'
  >
}

export function useTokenCache({ tokenPresets, draft }: Options) {
  const {
    selectedTokenPresetId, targetMode, podTarget
  } = draft
  const [tokenCacheVersion, setTokenCacheVersion] = useState(0)
  // RAM-only session token cache (never persisted to localStorage or IndexedDB)
  const tokenCacheRef = useRef<Map<string, { token: string; fetchedAt: number; matchedPath?: string | null }>>(
    new Map(),
  )
  const selectedTokenPreset = useMemo(
    () => tokenPresets.find((p) => p.id === selectedTokenPresetId) ?? null,
    [selectedTokenPresetId, tokenPresets],
  )
  const getTokenCacheKey = (preset: CloudApiTokenPreset) =>
    [
      preset.id,
      preset.updatedAt,
      preset.senderApp,
      preset.receiverApp,
      preset.config?.executeTarget === 'pc' ? 'pc' : targetMode,
      targetMode === 'pod' ? `${podTarget.configId || ''}:${podTarget.envId || ''}:${podTarget.namespace || ''}:${podTarget.workload || podTarget.podName || ''}` : 'pc',
    ].join('|')
  const cachedTokenInfo = useMemo(() => {
    void tokenCacheVersion
    if (!selectedTokenPreset) return null
    const hit = tokenCacheRef.current.get(getTokenCacheKey(selectedTokenPreset))
    if (!hit) return null
    const preview = hit.token.length > 12 ? `${hit.token.slice(0, 6)}…${hit.token.slice(-4)}` : '••••••'
    return { tokenPreview: preview, fetchedAt: hit.fetchedAt, matchedPath: hit.matchedPath }
  }, [podTarget.configId, podTarget.envId, podTarget.namespace, podTarget.podName, podTarget.workload, selectedTokenPreset, targetMode, tokenCacheVersion])

  const findCachedTokenForPreset = (preset: CloudApiTokenPreset): string => {
    const exact = tokenCacheRef.current.get(getTokenCacheKey(preset))
    if (exact?.token) return exact.token
    const prefix = `${preset.id}|${preset.updatedAt}|`
    for (const [k, v] of tokenCacheRef.current.entries()) {
      if (k.startsWith(prefix) && v.token) return v.token
    }
    return ''
  }

  return {
    tokenCacheVersion, selectedTokenPreset, findCachedTokenForPreset, tokenCacheRef,
    getTokenCacheKey, setTokenCacheVersion, cachedTokenInfo,
  }
}
