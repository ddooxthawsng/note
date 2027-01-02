import { useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  analyzeConflictTree,
  EXPORT_STACK_PRESETS,
  filterCoarseCandidateSkills,
  filterSkillsForExport,
  partitionSkillsForFeBe,
  STACK_DISPLAY_LABELS,
  STACK_GROUPS,
  type ConflictForkNode,
  type StackPresetDefinition,
} from './vaultGenerator'
import {
  type ExportStyleMode,
  type SkillItem, type StackExportOptions
} from './types'

interface Options {
  skills: SkillItem[]
}

export function useVaultSelection({ skills }: Options) {
  const [options, setOptions] = useState<StackExportOptions>({
    projectName: 'my-agent-project',
    exportMode: 'init',
    exportLayout: 'single',
    includeSystemPrompt: true,
    includeDocs: true,
    includeScripts: true,
    embedSkillFiles: true,
  })
  const { user } = useAuth()
  const remoteSkillsPrefs = useUserPrefsStore((s) => s.prefs.skills)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

  const [includeCore, setIncludeCore] = useState(true)
  const [includeCustom, setIncludeCustom] = useState(true)
  const [selectedStacks, setSelectedStacks] = useState<Set<string> | null>(null)
  const [styleMode, setStyleMode] = useState<ExportStyleMode>('none')
  const [autoZeroConflict, setAutoZeroConflict] = useState(true)
  const [includedSlugs, setIncludedSlugs] = useState<Set<string>>(() => new Set())
  const [excludedSlugs, setExcludedSlugs] = useState<Set<string>>(() => new Set())
  const [preferredSlugs, setPreferredSlugs] = useState<Set<string>>(() => new Set())
  const [allowConflictForkIds, setAllowConflictForkIds] = useState<Set<string>>(
    () => new Set(['fork-plan-exec']),
  )

  const hydratedSkillsUidRef = useRef<string | null>(null)

  useEffect(() => {
    if (!user?.uid) {
      hydratedSkillsUidRef.current = null
      return
    }
    if (prefsHydratedUid !== user.uid) return
    if (hydratedSkillsUidRef.current === user.uid) return
    hydratedSkillsUidRef.current = user.uid
    if (!remoteSkillsPrefs) return
    if (typeof remoteSkillsPrefs.includeCore === 'boolean') setIncludeCore(remoteSkillsPrefs.includeCore)
    if (typeof remoteSkillsPrefs.includeCustom === 'boolean') setIncludeCustom(remoteSkillsPrefs.includeCustom)
    if (remoteSkillsPrefs.selectedStacks === null) setSelectedStacks(null)
    else if (Array.isArray(remoteSkillsPrefs.selectedStacks)) {
      setSelectedStacks(new Set(remoteSkillsPrefs.selectedStacks))
    }
    if (
      remoteSkillsPrefs.styleMode === 'none' ||
      remoteSkillsPrefs.styleMode === 'caveman' ||
      remoteSkillsPrefs.styleMode === 'all'
    ) {
      setStyleMode(remoteSkillsPrefs.styleMode)
    }
    if (typeof remoteSkillsPrefs.autoZeroConflict === 'boolean') {
      setAutoZeroConflict(remoteSkillsPrefs.autoZeroConflict)
    }
    if (Array.isArray(remoteSkillsPrefs.includedSlugs)) {
      setIncludedSlugs(new Set(remoteSkillsPrefs.includedSlugs))
    }
    if (Array.isArray(remoteSkillsPrefs.excludedSlugs)) {
      setExcludedSlugs(new Set(remoteSkillsPrefs.excludedSlugs))
    }
    if (Array.isArray(remoteSkillsPrefs.preferredSlugs)) {
      setPreferredSlugs(new Set(remoteSkillsPrefs.preferredSlugs))
    }
    if (Array.isArray(remoteSkillsPrefs.allowConflictForkIds)) {
      setAllowConflictForkIds(new Set(remoteSkillsPrefs.allowConflictForkIds))
    }
  }, [prefsHydratedUid, remoteSkillsPrefs, user?.uid])

  const coreSkillsCount = useMemo(
    () => skills.filter((s) => s.source !== 'custom' && (s.profile ?? 'core') === 'core').length,
    [skills],
  )

  const hasOptionalStyleSkills = useMemo(
    () => skills.some((s) => s.profile === 'optional-style'),
    [skills],
  )

  const availableStacks = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of skills) {
      if (s.source === 'custom' && !includeCustom) continue
      if (s.profile !== 'stack-specific' || !s.stack) continue
      const key = s.stack.toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const knownOrder = Object.keys(STACK_DISPLAY_LABELS)
    return Array.from(counts.entries())
      .map(([id, count]) => ({
        id,
        label: STACK_DISPLAY_LABELS[id] ?? id,
        count,
      }))
      .sort((a, b) => {
        const ia = knownOrder.indexOf(a.id)
        const ib = knownOrder.indexOf(b.id)
        if (ia !== -1 && ib !== -1) return ia - ib
        if (ia !== -1) return -1
        if (ib !== -1) return 1
        return a.label.localeCompare(b.label)
      })
  }, [skills, includeCustom])

  const groupedAvailableStacks = useMemo(() => {
    const byId = new Map(availableStacks.map((s) => [s.id, s]))
    const assigned = new Set<string>()
    const groups = STACK_GROUPS.map((grp) => {
      const items = grp.stacks
        .map((id) => {
          const found = byId.get(id)
          if (found) assigned.add(id)
          return found
        })
        .filter((x): x is { id: string; label: string; count: number } => Boolean(x))
      return { id: grp.id, label: grp.label, items }
    }).filter((g) => g.items.length > 0)

    const unassigned = availableStacks.filter((s) => !assigned.has(s.id))
    if (unassigned.length > 0) {
      groups.push({ id: 'other', label: 'Khác', items: unassigned })
    }
    return groups
  }, [availableStacks])

  const activeStackSet = useMemo(() => {
    if (selectedStacks !== null) return selectedStacks
    return new Set(availableStacks.map((s) => s.id))
  }, [selectedStacks, availableStacks])

  const exportFilter = useMemo(
    () => ({
      includeCore,
      includeCustom,
      selectedStacks: Array.from(activeStackSet),
      styleMode,
      includedSlugs: Array.from(includedSlugs),
      excludedSlugs: Array.from(excludedSlugs),
      autoZeroConflict,
      preferredSlugs: Array.from(preferredSlugs),
      allowConflictForkIds: Array.from(allowConflictForkIds),
    }),
    [
      includeCore,
      includeCustom,
      activeStackSet,
      styleMode,
      includedSlugs,
      excludedSlugs,
      autoZeroConflict,
      preferredSlugs,
      allowConflictForkIds,
    ],
  )

  const coarseCandidateSkills = useMemo(
    () => filterCoarseCandidateSkills(skills, exportFilter),
    [skills, exportFilter],
  )

  const exportedSkills = useMemo(
    () => filterSkillsForExport(skills, exportFilter),
    [skills, exportFilter],
  )

  const feBeSplit = useMemo(() => partitionSkillsForFeBe(exportedSkills), [exportedSkills])

  const conflictAnalysis = useMemo(
    () =>
      analyzeConflictTree(skills, coarseCandidateSkills, exportedSkills, {
        preferredSlugs,
        allowConflictForkIds,
        styleMode,
      }),
    [skills, coarseCandidateSkills, exportedSkills, preferredSlugs, allowConflictForkIds, styleMode],
  )

  function isPresetActive(preset: StackPresetDefinition): boolean {
    const wantExcluded = preset.excludedSlugs ?? []
    if (
      includedSlugs.size > 0 ||
      excludedSlugs.size !== wantExcluded.length ||
      !wantExcluded.every((sl) => excludedSlugs.has(sl)) ||
      !includeCore
    ) {
      return false
    }
    const wantAllow = preset.allowConflictForkIds ?? []
    if (
      allowConflictForkIds.size !== wantAllow.length ||
      !wantAllow.every((id) => allowConflictForkIds.has(id))
    ) {
      return false
    }
    const wantZero = preset.zeroConflict ?? true
    if (autoZeroConflict !== wantZero) return false
    const stacksMatch =
      preset.stacks === 'all'
        ? activeStackSet.size === availableStacks.length
        : activeStackSet.size === preset.stacks.length &&
          preset.stacks.every((st) => activeStackSet.has(st))
    if (!stacksMatch) return false
    return styleMode === (preset.styleMode ?? styleMode)
  }

  function handleApplyStackPreset(presetId: string) {
    const preset = EXPORT_STACK_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    setIncludeCore(true)
    setIncludeCustom(true)
    setIncludedSlugs(new Set())
    setExcludedSlugs(new Set(preset.excludedSlugs ?? []))
    setPreferredSlugs(new Set())
    setAllowConflictForkIds(new Set(preset.allowConflictForkIds ?? ['fork-plan-exec']))
    setAutoZeroConflict(preset.zeroConflict ?? true)
    if (preset.stacks === 'all') {
      setSelectedStacks(null)
    } else {
      setSelectedStacks(new Set(preset.stacks))
    }
    if (preset.styleMode) {
      setStyleMode(preset.styleMode)
    }
    useUserPrefsStore.getState().patchPrefs('skills', {
      includeCore: true,
      includeCustom: true,
      includedSlugs: [],
      excludedSlugs: preset.excludedSlugs ?? [],
      preferredSlugs: [],
      allowConflictForkIds: preset.allowConflictForkIds ?? ['fork-plan-exec'],
      autoZeroConflict: preset.zeroConflict ?? true,
      selectedStacks: preset.stacks === 'all' ? null : preset.stacks,
      ...(preset.styleMode ? { styleMode: preset.styleMode } : {}),
    })
  }

  function handleToggleStack(stackId: string) {
    const matchingSlugs = skills
      .filter((s) => (s.stack ?? '').toLowerCase() === stackId.toLowerCase())
      .map((s) => s.slug)
    const nextInc = new Set(includedSlugs)
    const nextExc = new Set(excludedSlugs)
    if (matchingSlugs.length > 0) {
      for (const sl of matchingSlugs) {
        nextInc.delete(sl)
        nextExc.delete(sl)
      }
      setIncludedSlugs(nextInc)
      setExcludedSlugs(nextExc)
    }
    const base = selectedStacks !== null ? new Set(selectedStacks) : new Set(availableStacks.map((s) => s.id))
    if (base.has(stackId)) base.delete(stackId)
    else base.add(stackId)
    setSelectedStacks(base)
    useUserPrefsStore.getState().patchPrefs('skills', {
      selectedStacks: Array.from(base),
      includedSlugs: Array.from(nextInc),
      excludedSlugs: Array.from(nextExc),
    })
  }

  function handleOptimizeZeroConflict() {
    setAutoZeroConflict(true)
    setAllowConflictForkIds(new Set(['fork-plan-exec']))
    useUserPrefsStore.getState().patchPrefs('skills', {
      autoZeroConflict: true,
      allowConflictForkIds: ['fork-plan-exec'],
    })
    toast.success('Đã tối ưu kiến trúc (giữ Agent tự chọn Subagent/Inline lúc chạy)')
  }

  function handleResetSkillsSelection() {
    setIncludeCore(true)
    setIncludeCustom(true)
    setSelectedStacks(null)
    setStyleMode('none')
    setAutoZeroConflict(true)
    setIncludedSlugs(new Set())
    setExcludedSlugs(new Set())
    setPreferredSlugs(new Set())
    setAllowConflictForkIds(new Set(['fork-plan-exec']))
    useUserPrefsStore.getState().patchPrefs('skills', {
      includeCore: true,
      includeCustom: true,
      selectedStacks: null,
      styleMode: 'none',
      autoZeroConflict: true,
      includedSlugs: [],
      excludedSlugs: [],
      preferredSlugs: [],
      allowConflictForkIds: ['fork-plan-exec'],
    })
    toast.success('Đã đặt lại lựa chọn export mặc định')
  }

  function handleSelectForkMode(fork: ConflictForkNode, targetSlugs: string[]) {
    const forkSlugs = fork.leaves.map((l) => l.skill.slug)
    const targetSet = new Set(targetSlugs)

    const nextForks = new Set(allowConflictForkIds)
    nextForks.delete(fork.id)
    const nextPref = new Set(preferredSlugs)
    const nextInc = new Set(includedSlugs)
    const nextExc = new Set(excludedSlugs)
    for (const sl of forkSlugs) {
      nextPref.delete(sl)
      nextInc.delete(sl)
      if (targetSet.has(sl)) nextExc.delete(sl)
      else nextExc.add(sl)
    }
    for (const sl of targetSlugs) nextPref.add(sl)
    setAllowConflictForkIds(nextForks)
    setPreferredSlugs(nextPref)
    setIncludedSlugs(nextInc)
    setExcludedSlugs(nextExc)
    useUserPrefsStore.getState().patchPrefs('skills', {
      allowConflictForkIds: Array.from(nextForks),
      preferredSlugs: Array.from(nextPref),
      includedSlugs: Array.from(nextInc),
      excludedSlugs: Array.from(nextExc),
    })
  }

  function handleToggleForkCoexist(fork: ConflictForkNode) {
    const forkSlugs = fork.leaves.map((l) => l.skill.slug)
    const currentlyAllowed = allowConflictForkIds.has(fork.id) || fork.activeEdges.length > 0

    if (!currentlyAllowed) {
      const nextForks = new Set(allowConflictForkIds).add(fork.id)
      const nextExc = new Set(excludedSlugs)
      const nextInc = new Set(includedSlugs)
      for (const sl of forkSlugs) {
        nextExc.delete(sl)
        nextInc.add(sl)
      }
      setAllowConflictForkIds(nextForks)
      setExcludedSlugs(nextExc)
      setIncludedSlugs(nextInc)
      useUserPrefsStore.getState().patchPrefs('skills', {
        allowConflictForkIds: Array.from(nextForks),
        excludedSlugs: Array.from(nextExc),
        includedSlugs: Array.from(nextInc),
      })
    } else {
      handleSelectForkMode(fork, fork.recommendedSlugs)
    }
  }

  function handleToggleSkillLeaf(skill: SkillItem, fork?: ConflictForkNode) {
    const isCurrentlyActive = exportedSkills.some((s) => s.slug === skill.slug)
    if (isCurrentlyActive) {
      const nextExc = new Set(excludedSlugs).add(skill.slug)
      const nextInc = new Set(includedSlugs)
      nextInc.delete(skill.slug)
      const nextPref = new Set(preferredSlugs)
      nextPref.delete(skill.slug)
      setExcludedSlugs(nextExc)
      setIncludedSlugs(nextInc)
      setPreferredSlugs(nextPref)
      useUserPrefsStore.getState().patchPrefs('skills', {
        excludedSlugs: Array.from(nextExc),
        includedSlugs: Array.from(nextInc),
        preferredSlugs: Array.from(nextPref),
      })
      return
    }

    const nextExc = new Set(excludedSlugs)
    nextExc.delete(skill.slug)
    const nextInc = new Set(includedSlugs).add(skill.slug)
    const nextPref = new Set(preferredSlugs)
    if (fork && autoZeroConflict && !allowConflictForkIds.has(fork.id)) {
      const leafMeta = fork.leaves.find((l) => l.skill.slug === skill.slug)
      for (const nb of leafMeta?.allConflictNeighbors ?? []) {
        nextPref.delete(nb)
      }
    }
    nextPref.add(skill.slug)
    setExcludedSlugs(nextExc)
    setIncludedSlugs(nextInc)
    setPreferredSlugs(nextPref)
    useUserPrefsStore.getState().patchPrefs('skills', {
      excludedSlugs: Array.from(nextExc),
      includedSlugs: Array.from(nextInc),
      preferredSlugs: Array.from(nextPref),
    })
  }

  return {
    exportedSkills, options, feBeSplit, setOptions, handleResetSkillsSelection,
    conflictAnalysis, isPresetActive, handleApplyStackPreset, includedSlugs, excludedSlugs,
    includeCore, setIncludedSlugs, setExcludedSlugs, setIncludeCore, coreSkillsCount,
    includeCustom, setIncludeCustom, groupedAvailableStacks, activeStackSet,
    handleToggleStack, hasOptionalStyleSkills, setStyleMode, styleMode, autoZeroConflict,
    setAutoZeroConflict, setAllowConflictForkIds, handleOptimizeZeroConflict,
    handleSelectForkMode, handleToggleForkCoexist, handleToggleSkillLeaf,
  }
}
