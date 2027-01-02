import { useMemo, useRef, useState } from 'react'
import { type CloudApiTokenPreset } from '@/tools/build/buildApiClient'
import {
  detectPresetEnv
} from '@/tools/build/podApiTokenLinks'
import { buildAuthPresetSourceTree } from './podApiSourceTree'

interface Options {
  controlledEnv: "ALL" | "SIT" | "UAT" | undefined
  presets: CloudApiTokenPreset[]
}

export function useAuthFilters({ controlledEnv, presets }: Options) {
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'shared' | 'personal'>('ALL')
  const [envFilter, setEnvFilter] = useState<'ALL' | 'SIT' | 'UAT'>(controlledEnv ?? 'ALL')
  const [secretFilter, setSecretFilter] = useState<'ALL' | 'has' | 'missing'>('ALL')
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false)
  const prevControlledEnvRef = useRef<'ALL' | 'SIT' | 'UAT' | undefined>(controlledEnv)
  const [search, setSearch] = useState('')

  const sharedCount = useMemo(
    () => presets.filter((p) => p.scope === 'shared').length,
    [presets],
  )
  const personalCount = useMemo(
    () => presets.filter((p) => p.scope === 'personal').length,
    [presets],
  )

  const scopedPresets = useMemo(
    () => (scopeFilter === 'ALL' ? presets : presets.filter((p) => p.scope === scopeFilter)),
    [presets, scopeFilter],
  )
  const sitCount = useMemo(
    () => scopedPresets.filter((p) => detectPresetEnv(p) === 'sit').length,
    [scopedPresets],
  )
  const uatCount = useMemo(
    () => scopedPresets.filter((p) => detectPresetEnv(p) === 'uat').length,
    [scopedPresets],
  )

  const activeFilterCount =
    (scopeFilter !== 'ALL' ? 1 : 0) +
    (secretFilter !== 'ALL' ? 1 : 0) +
    (controlledEnv === undefined && envFilter !== 'ALL' ? 1 : 0)

  const filteredPresets = useMemo(() => {
    const q = search.trim().toLowerCase()
    return scopedPresets
      .filter((p) => {
        if (envFilter !== 'ALL' && detectPresetEnv(p) !== envFilter.toLowerCase()) return false
        if (secretFilter === 'has' && !p.hasSecret) return false
        if (secretFilter === 'missing' && p.hasSecret) return false
        if (!q) return true
        return (
          p.name.toLowerCase().includes(q) ||
          p.senderApp.toLowerCase().includes(q) ||
          p.receiverApp.toLowerCase().includes(q) ||
          (p.config?.url || '').toLowerCase().includes(q)
        )
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [envFilter, scopedPresets, search, secretFilter])

  const authTreeNodes = useMemo(
    () => buildAuthPresetSourceTree(filteredPresets),
    [filteredPresets],
  )

  return {
    prevControlledEnvRef, setEnvFilter, authTreeNodes, envFilter, filteredPresets,
    personalCount, sharedCount, scopeFilter, setScopeFilter, search, setSearch,
    filterPopoverOpen, setFilterPopoverOpen, activeFilterCount, sitCount, uatCount,
    setSecretFilter, secretFilter,
  }
}
