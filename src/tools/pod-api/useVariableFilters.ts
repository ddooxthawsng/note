import type { EnvViewMode } from './PodEnvManagerTab'
import { useMemo, useState } from 'react'
import {
  type CloudSharedEnvItem,
  type CloudShellCommand
} from '@/tools/build/buildApiClient'
import {
  ENV_SOURCE_ORDER,
  buildLogicalEnvPairs,
  countEnvVarReferences
} from './podEnvVariables'

interface Options {
  sharedEnv: CloudSharedEnvItem[]
  commands: CloudShellCommand[]
  personalEnvVars: Record<string, string>
  viewMode: EnvViewMode
}

export function useVariableFilters({ sharedEnv, commands, personalEnvVars, viewMode }: Options) {
  const [sourceFilter, setSourceFilter] = useState<string>('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'url' | 'secret'>('ALL')
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [search, setSearch] = useState('')

  const pairs = useMemo(() => buildLogicalEnvPairs(sharedEnv), [sharedEnv])
  const varRefs = useMemo(() => countEnvVarReferences(commands), [commands])

  const sitVarsCount = useMemo(
    () => pairs.filter((p) => p.sitItem || p.commonItem).length,
    [pairs],
  )
  const uatVarsCount = useMemo(
    () => pairs.filter((p) => p.uatItem || p.commonItem).length,
    [pairs],
  )
  const diffCount = useMemo(() => pairs.filter((p) => p.hasDiff).length, [pairs])
  const personalEntries = useMemo(
    () =>
      Object.entries(personalEnvVars)
        .filter(([k]) => k.trim().length > 0)
        .sort(([a], [b]) => a.localeCompare(b)),
    [personalEnvVars],
  )

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const pair of pairs) {
      if (viewMode === 'sit' && !pair.sitItem && !pair.commonItem) continue
      if (viewMode === 'uat' && !pair.uatItem && !pair.commonItem) continue
      if (typeFilter === 'url' && pair.isSecret) continue
      if (typeFilter === 'secret' && !pair.isSecret) continue
      counts.set(pair.sourceId, (counts.get(pair.sourceId) ?? 0) + 1)
    }
    return counts
  }, [pairs, typeFilter, viewMode])

  const availableSources = useMemo(
    () => ENV_SOURCE_ORDER.filter((m) => (sourceCounts.get(m.id) ?? 0) > 0),
    [sourceCounts],
  )

  const visiblePairs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return pairs.filter((pair) => {
      if (viewMode === 'sit' && !pair.sitItem && !pair.commonItem) return false
      if (viewMode === 'uat' && !pair.uatItem && !pair.commonItem) return false
      if (viewMode === 'compare' && onlyDiff && !pair.hasDiff) return false
      if (sourceFilter !== 'ALL' && pair.sourceId !== sourceFilter) return false
      if (typeFilter === 'url' && pair.isSecret) return false
      if (typeFilter === 'secret' && !pair.isSecret) return false
      if (!q) return true
      const hay = [
        pair.baseKey,
        pair.friendlyTitle,
        pair.sourceLabel,
        pair.sitItem?.envKey || '',
        pair.uatItem?.envKey || '',
        pair.commonItem?.envKey || '',
        pair.sitItem && !pair.isSecret ? pair.sitItem.envValue : '',
        pair.uatItem && !pair.isSecret ? pair.uatItem.envValue : '',
        pair.commonItem && !pair.isSecret ? pair.commonItem.envValue : '',
        pair.sitItem?.description || '',
        pair.uatItem?.description || '',
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [onlyDiff, pairs, search, sourceFilter, typeFilter, viewMode])

  const visiblePersonalEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return personalEntries
    return personalEntries.filter(
      ([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q),
    )
  }, [personalEntries, search])

  const getRefsForItem = (baseKey: string, envKey: string): CloudShellCommand[] => {
    const exactRefs = varRefs.get(envKey) ?? []
    const baseRefs = baseKey !== envKey ? varRefs.get(baseKey) ?? [] : []
    return Array.from(new Map([...exactRefs, ...baseRefs].map((c) => [c.id, c])).values())
  }

  return {
    visiblePersonalEntries, visiblePairs, sitVarsCount, uatVarsCount, personalEntries,
    diffCount, search, setSearch, setTypeFilter, typeFilter, setSourceFilter, sourceFilter,
    sourceCounts, availableSources, onlyDiff, setOnlyDiff, getRefsForItem,
  }
}
