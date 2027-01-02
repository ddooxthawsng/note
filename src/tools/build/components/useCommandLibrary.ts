import { useEffect, useMemo, useRef, useState } from 'react'
import {
  type CloudApiTokenPreset, type CloudShellCommand
} from '../buildApiClient'
import {
  detectPresetEnv,
  findMatchingTokenEndpointCommand,
  formatShortTokenPresetLabel,
  isTokenEndpointCommand,
  suggestTokenPresetsForCommand,
} from '../podApiTokenLinks'
import { buildPodApiSourceTree, type PodApiTreeMode } from '@/tools/pod-api/podApiSourceTree'
import { DEFAULT_GROUP_SUGGESTIONS, detectCommandEnv, QUICK_TEMPLATES } from './shellTemplates'
import type { useShellDraft } from './useShellDraft'

interface Options {
  mode: "all" | "shell-only" | "api-only"
  tokenPresets: CloudApiTokenPreset[]
  draft: Pick<ReturnType<typeof useShellDraft>,
    'visibleCommands' | 'setScopeFilter' | 'scopeFilter' | 'envFilter' | 'draftKind'
    | 'selectedCmd' | 'draftName' | 'draftCommand' | 'selectedTokenPresetId'
    | 'targetMode' | 'podTarget'
    | 'draftGroup'
  >
}

export function useCommandLibrary({ mode, tokenPresets, draft }: Options) {
  const {
    visibleCommands, setScopeFilter, scopeFilter, envFilter, draftKind,
    selectedCmd, draftName, draftCommand, selectedTokenPresetId, targetMode,
    podTarget, draftGroup
  } = draft
  const didAutoSelectScopeRef = useRef(false)
  const [groupFilter, setGroupFilter] = useState<string>('ALL')
  const [tokenFilter, setTokenFilter] = useState<string>('ALL')
  const [treeMode, setTreeMode] = useState<PodApiTreeMode>(() => {
    try {
      return window.localStorage.getItem('tool-note:pod-api-tree-mode') === 'caller'
        ? 'caller'
        : 'source'
    } catch {
      return 'source'
    }
  })
  const [treeExpandCtrl, setTreeExpandCtrl] = useState<{ epoch: number; open: boolean }>({
    epoch: 0,
    open: false,
  })
  const [returnToCmdId, setReturnToCmdId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false)

  const personalCount = useMemo(
    () => visibleCommands.filter((c) => c.scope === 'personal').length,
    [visibleCommands],
  )
  const sharedCount = useMemo(
    () => visibleCommands.filter((c) => c.scope === 'shared').length,
    [visibleCommands],
  )

  useEffect(() => {
    if (mode !== 'api-only' || didAutoSelectScopeRef.current) return
    if (visibleCommands.length === 0) return
    didAutoSelectScopeRef.current = true
    if (personalCount === 0 && sharedCount > 0) {
      setScopeFilter('shared')
    }
  }, [mode, personalCount, sharedCount, visibleCommands.length])

  const scopeCommands = useMemo(
    () => visibleCommands.filter((c) => c.scope === scopeFilter),
    [visibleCommands, scopeFilter],
  )

  const sitCount = useMemo(
    () => scopeCommands.filter((c) => detectCommandEnv(c) === 'sit').length,
    [scopeCommands],
  )
  const uatCount = useMemo(
    () => scopeCommands.filter((c) => detectCommandEnv(c) === 'uat').length,
    [scopeCommands],
  )
  const effectiveEnvFilter: 'ALL' | 'sit' | 'uat' =
    mode === 'api-only' && (sitCount > 0 || uatCount > 0) ? envFilter : 'ALL'

  const envFilteredCommands = useMemo(() => {
    if (effectiveEnvFilter === 'ALL') return scopeCommands
    return scopeCommands.filter((c) => detectCommandEnv(c) === effectiveEnvFilter)
  }, [effectiveEnvFilter, scopeCommands])

  const availableGroups = useMemo(() => {
    const set = new Set<string>()
    for (const c of envFilteredCommands) {
      if (c.groupTag.trim()) {
        set.add(c.groupTag.trim().toUpperCase())
      }
    }
    return Array.from(set).sort()
  }, [envFilteredCommands])

  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of envFilteredCommands) {
      const g = c.groupTag.trim().toUpperCase()
      if (g) counts.set(g, (counts.get(g) ?? 0) + 1)
    }
    return counts
  }, [envFilteredCommands])

  useEffect(() => {
    if (groupFilter !== 'ALL' && !availableGroups.includes(groupFilter)) {
      setGroupFilter('ALL')
    }
  }, [availableGroups, groupFilter])

  const groupSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_GROUP_SUGGESTIONS)
    for (const c of visibleCommands) {
      if (c.groupTag.trim()) set.add(c.groupTag.trim().toUpperCase())
    }
    return Array.from(set).sort()
  }, [visibleCommands])

  const visibleQuickTemplates = useMemo(() => {
    if (mode === 'api-only') return QUICK_TEMPLATES.filter((t) => t.kind === 'curl')
    if (mode === 'shell-only') return QUICK_TEMPLATES.filter((t) => t.kind === 'shell')
    return QUICK_TEMPLATES
  }, [mode])

  const tokenPresetMap = useMemo(
    () => new Map(tokenPresets.map((p) => [p.id, p])),
    [tokenPresets],
  )

  const linkedCommandsByPresetId = useMemo(() => {
    const map = new Map<string, CloudShellCommand[]>()
    for (const c of scopeCommands) {
      const pid = c.meta?.tokenPresetId
      if (!pid) continue
      const arr = map.get(pid)
      if (arr) arr.push(c)
      else map.set(pid, [c])
    }
    return map
  }, [scopeCommands])

  const tokenFilterOptions = useMemo(() => {
    const withTokenCount = scopeCommands.filter((c) => Boolean(c.meta?.tokenPresetId)).length
    const noTokenCount = scopeCommands.length - withTokenCount
    const presetItems = tokenPresets
      .filter((p) => {
        if (effectiveEnvFilter === 'ALL') return true
        return detectPresetEnv(p) === effectiveEnvFilter
      })
      .map((p) => ({
        preset: p,
        count: linkedCommandsByPresetId.get(p.id)?.length ?? 0,
      }))
      .sort((a, b) => b.count - a.count || a.preset.name.localeCompare(b.preset.name))
    return [
      { value: 'ALL', label: `Tất cả Token (${scopeCommands.length})` },
      { value: '__WITH_TOKEN__', label: `🔑 Có gắn Token (${withTokenCount})` },
      { value: '__NO_TOKEN__', label: `⚪ Không Token (${noTokenCount})` },
      ...presetItems.map(({ preset, count }) => ({
        value: preset.id,
        label: `🔑 ${formatShortTokenPresetLabel(preset)} (${count})`,
      })),
    ]
  }, [effectiveEnvFilter, linkedCommandsByPresetId, scopeCommands, tokenPresets])

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase()
    return envFilteredCommands.filter((c) => {
      if (groupFilter !== 'ALL' && c.groupTag.trim().toUpperCase() !== groupFilter) return false
      if (tokenFilter === '__WITH_TOKEN__' && !c.meta?.tokenPresetId) return false
      if (tokenFilter === '__NO_TOKEN__' && c.meta?.tokenPresetId) return false
      if (
        tokenFilter !== 'ALL' &&
        tokenFilter !== '__WITH_TOKEN__' &&
        tokenFilter !== '__NO_TOKEN__' &&
        c.meta?.tokenPresetId !== tokenFilter
      ) {
        return false
      }
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.groupTag.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q)
      )
    })
  }, [envFilteredCommands, groupFilter, search, tokenFilter])

  const treeNodes = useMemo(
    () =>
      mode === 'api-only'
        ? buildPodApiSourceTree(filteredList, treeMode, tokenPresetMap)
        : [],
    [filteredList, mode, tokenPresetMap, treeMode],
  )

  const returnToCommand = useMemo(
    () => (returnToCmdId ? visibleCommands.find((c) => c.id === returnToCmdId) ?? null : null),
    [returnToCmdId, visibleCommands],
  )

  const isCurrentTokenEndpoint = useMemo(
    () =>
      draftKind === 'curl' &&
      isTokenEndpointCommand({ id: selectedCmd?.id, name: draftName, command: draftCommand }),
    [draftCommand, draftKind, draftName, selectedCmd?.id],
  )

  const matchedTokenEndpointCommand = useMemo(
    () =>
      findMatchingTokenEndpointCommand({
        preset: selectedTokenPresetId ? tokenPresetMap.get(selectedTokenPresetId) ?? null : null,
        envId: targetMode === 'pod' ? podTarget.envId : effectiveEnvFilter !== 'ALL' ? effectiveEnvFilter : '',
        commands: visibleCommands,
      }),
    [effectiveEnvFilter, podTarget.envId, selectedTokenPresetId, targetMode, tokenPresetMap, visibleCommands],
  )

  const suggestedPresets = useMemo(
    () =>
      suggestTokenPresetsForCommand({
        command: draftCommand,
        groupTag: draftGroup,
        envId: targetMode === 'pod' ? podTarget.envId : effectiveEnvFilter !== 'ALL' ? effectiveEnvFilter : '',
        presets: tokenPresets,
      }),
    [draftCommand, draftGroup, effectiveEnvFilter, podTarget.envId, targetMode, tokenPresets],
  )

  function handleFilterByPresetId(presetId: string) {
    setTokenFilter((prev) => (prev === presetId ? 'ALL' : presetId))
    setGroupFilter('ALL')
  }

  return {
    filteredList, effectiveEnvFilter, setGroupFilter, setTokenFilter, tokenPresetMap,
    setReturnToCmdId, returnToCmdId, personalCount, sharedCount, sitCount, uatCount,
    scopeCommands, search, setSearch, filterPopoverOpen, setFilterPopoverOpen, tokenFilter,
    treeMode, setTreeMode, groupFilter, tokenFilterOptions, treeExpandCtrl, setTreeExpandCtrl,
    availableGroups, envFilteredCommands, groupCounts, visibleQuickTemplates, treeNodes,
    handleFilterByPresetId, groupSuggestions, returnToCommand, suggestedPresets,
    linkedCommandsByPresetId, matchedTokenEndpointCommand, isCurrentTokenEndpoint,
  }
}
