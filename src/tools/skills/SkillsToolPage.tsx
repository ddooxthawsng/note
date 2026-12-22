import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileJson,
  FileText,
  Flame,
  Folder,
  FolderOpen,
  FolderOutput,
  FolderTree,
  GitBranch,
  GitFork,
  Loader2,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  fetchGithubTrending,
  TRENDING_LANGUAGE_OPTIONS,
  TRENDING_SINCE_OPTIONS,
  TRENDING_SORT_OPTIONS,
  TRENDING_TOPIC_PRESETS,
} from '@/tools/trending/trendingService'
import type { TrendingRepo, TrendingSince, TrendingSort } from '@/tools/trending/types'
import ConflictTreePanel from './ConflictTreePanel'
import SkillModal from './SkillModal'
import {
  createSkill,
  deleteSkill,
  fetchStaticReferenceMarkdown,
  fetchStaticScriptFile,
  fetchStaticSkillMarkdown,
  hasDeletedSeededCustomSkills,
  hydrateVaultSkills,
  importTrendingRepoAsSkill,
  loadStaticVaultSkills,
  normalizeRepoUrl,
  restoreSeededCustomSkills,
  updateSkill,
} from './skillService'
import {
  analyzeConflictTree,
  downloadStackZip,
  EXPORT_STACK_PRESETS,
  exportStackToDirectory,
  filterCoarseCandidateSkills,
  filterSkillsForExport,
  generateStackFiles,
  partitionSkillsForFeBe,
  STACK_DISPLAY_LABELS,
  STACK_GROUPS,
  type ConflictForkNode,
} from './stackExporter'
import type { StackPresetDefinition } from './vaultGenerator'
import {
  SKILL_CATEGORIES,
  type ExportStyleMode,
  type GeneratedStackFile,
  type SkillItem,
  type SkillPayload,
  type StackExportLayout,
  type StackExportOptions,
} from './types'

type RightTab = 'conflict-tree' | 'files' | 'wiki'

const QUICK_CONFIG_PATHS: Array<{ path: string; label: string }> = [
  { path: 'AGENTS.md', label: 'AGENTS.md' },
  { path: '.agents/agents/test-runner.md', label: 'agents/test-runner.md' },
  { path: 'docs/00-Index.md', label: '00-Index.md' },
  { path: 'docs/changes/README.md', label: 'changes/README.md' },
  { path: 'docs/plans/README.md', label: 'plans/README.md' },
  { path: 'docs/wiki/skills-index.md', label: 'skills-index.md' },
  { path: '.agents/skills/manifest.json', label: 'manifest.json (Root)' },
  { path: '.agents/skills/branches/superpowers.json', label: 'branches/superpowers.json' },
  { path: '.agents/skills/branches/frontend.json', label: 'branches/frontend.json' },
  { path: '.agents/skills/branches/backend-java.json', label: 'branches/backend-java.json' },
  { path: '.agents/skills/branches/arch-security.json', label: 'branches/arch-security.json' },
  { path: '.agents/skills/_scripts/route-skill.mjs', label: '_scripts/route-skill.mjs' },
]

const SPLIT_QUICK_CONFIG_PATHS: Array<{ path: string; label: string }> = [
  { path: 'frontend/AGENTS.md', label: 'FE: AGENTS.md' },
  { path: 'frontend/.agents/agents/test-runner.md', label: 'FE: test-runner.md' },
  { path: 'frontend/.agents/skills/manifest.json', label: 'FE: manifest.json' },
  { path: 'frontend/.agents/skills/branches/frontend.json', label: 'FE: branches/frontend.json' },
  { path: 'frontend/docs/00-Index.md', label: 'FE: 00-Index.md' },
  { path: 'backend/AGENTS.md', label: 'BE: AGENTS.md' },
  { path: 'backend/.agents/agents/test-runner.md', label: 'BE: test-runner.md' },
  { path: 'backend/.agents/skills/manifest.json', label: 'BE: manifest.json' },
  { path: 'backend/.agents/skills/branches/backend-java.json', label: 'BE: branches/backend-java.json' },
  { path: 'backend/docs/00-Index.md', label: 'BE: 00-Index.md' },
]

interface TreeFolderNode {
  name: string
  path: string
  children: Map<string, TreeFolderNode>
  files: Array<{ label: string; fullPath: string }>
}

function buildNestedTree(
  files: GeneratedStackFile[],
  rootName: string,
): TreeFolderNode {
  const root: TreeFolderNode = {
    name: rootName,
    path: '',
    children: new Map(),
    files: [],
  }

  for (const file of files) {
    const parts = file.path.split('/')
    const fileName = parts.pop()
    if (!fileName) continue
    let curr = root
    let currPath = ''
    for (const seg of parts) {
      currPath = currPath ? `${currPath}/${seg}` : seg
      curr = ensureFolder(curr, seg, currPath)
    }
    curr.files.push({ label: fileName, fullPath: file.path })
  }

  return root
}

function ensureFolder(
  parent: TreeFolderNode,
  name: string,
  fullPath: string,
): TreeFolderNode {
  let node = parent.children.get(name)
  if (!node) {
    node = {
      name,
      path: fullPath,
      children: new Map(),
      files: [],
    }
    parent.children.set(name, node)
  }
  return node
}

function countTreeFiles(node: TreeFolderNode): number {
  let total = node.files.length
  for (const child of node.children.values()) {
    total += countTreeFiles(child)
  }
  return total
}

export default function SkillsToolPage() {
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [treeFilter, setTreeFilter] = useState('')
  const [activeDomain, setActiveDomain] = useState<string>('All')
  const [activeTab, setActiveTab] = useState<RightTab>('conflict-tree')

  const [options, setOptions] = useState<StackExportOptions>({
    projectName: 'my-agent-project',
    exportMode: 'init',
    exportLayout: 'single',
    includeSystemPrompt: true,
    includeDocs: true,
    includeScripts: true,
    embedSkillFiles: true,
  })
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

  const [previewPath, setPreviewPath] = useState<string>('AGENTS.md')
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () =>
      new Set([
        '',
        'docs',
        'docs/architecture',
        'docs/changes',
        'docs/plans',
        'docs/wiki',
        '.agents',
        '.agents/agents',
        '.agents/skills',
        '.agents/skills/_scripts',
        '.agents/skills/branches',
      ]),
  )
  const [loadingPreviewSlug, setLoadingPreviewSlug] = useState<string | null>(null)
  const [exportingAction, setExportingAction] = useState<'zip' | 'dir' | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingSkill, setEditingSkill] = useState<SkillItem | null>(null)
  const [customModalOpen, setCustomModalOpen] = useState(false)

  // GitHub Trending importer modal state
  const [trendingOpen, setTrendingOpen] = useState(false)
  const [trendingSince, setTrendingSince] = useState<TrendingSince>('weekly')
  const [trendingSort, setTrendingSort] = useState<TrendingSort>('stars')
  const [trendingLanguage, setTrendingLanguage] = useState<string>('')
  const [trendingTopic, setTrendingTopic] = useState<string>('')
  const [trendingKeyword, setTrendingKeyword] = useState<string>('')
  const [trendingServerQ, setTrendingServerQ] = useState<string>('')
  const [trendingPage, setTrendingPage] = useState<number>(1)
  const [trendingHasMore, setTrendingHasMore] = useState<boolean>(false)
  const [trendingLoadingMore, setTrendingLoadingMore] = useState<boolean>(false)
  const [trendingRepos, setTrendingRepos] = useState<TrendingRepo[]>([])
  const [trendingLoading, setTrendingLoading] = useState(false)
  const [importingRepos, setImportingRepos] = useState<Set<string>>(new Set())

  async function refreshVault() {
    setLoading(true)
    try {
      const result = await loadStaticVaultSkills()
      setSkills(result.skills)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải static skills vault')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refreshVault()
  }, [])

  useEffect(() => {
    if (!trendingOpen) return
    let active = true
    setTrendingLoading(true)
    setTrendingPage(1)
    void fetchGithubTrending({
      language: trendingLanguage,
      since: trendingSince,
      sort: trendingSort,
      topic: trendingTopic,
      q: trendingServerQ,
      limit: 60,
      page: 1,
    })
      .then((res) => {
        if (!active) return
        setTrendingRepos(res.items)
        setTrendingHasMore(res.hasMore)
      })
      .catch((err) => {
        if (!active) return
        toast.error((err as Error).message || 'Không thể tải GitHub Trending')
      })
      .finally(() => {
        if (active) setTrendingLoading(false)
      })
    return () => {
      active = false
    }
  }, [trendingOpen, trendingLanguage, trendingSince, trendingSort, trendingTopic, trendingServerQ])

  async function handleLoadMoreModalTrending() {
    if (trendingLoadingMore || !trendingHasMore) return
    const nextPage = trendingPage + 1
    setTrendingLoadingMore(true)
    try {
      const res = await fetchGithubTrending({
        language: trendingLanguage,
        since: trendingSince,
        sort: trendingSort,
        topic: trendingTopic,
        q: trendingServerQ,
        limit: 60,
        page: nextPage,
      })
      setTrendingRepos((prev) => {
        const seen = new Set(prev.map((r) => r.fullName.toLowerCase()))
        const next = [...prev]
        for (const item of res.items) {
          if (!seen.has(item.fullName.toLowerCase())) {
            seen.add(item.fullName.toLowerCase())
            next.push({ ...item, rank: next.length + 1 })
          }
        }
        return next
      })
      setTrendingPage(nextPage)
      setTrendingHasMore(res.hasMore)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải thêm repository')
    } finally {
      setTrendingLoadingMore(false)
    }
  }

  const customSkills = useMemo(
    () => skills.filter((s) => s.source === 'custom'),
    [skills],
  )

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
  }

  function handleToggleStack(stackId: string) {
    const matchingSlugs = skills
      .filter((s) => (s.stack ?? '').toLowerCase() === stackId.toLowerCase())
      .map((s) => s.slug)
    if (matchingSlugs.length > 0) {
      setIncludedSlugs((prev) => {
        const next = new Set(prev)
        for (const sl of matchingSlugs) next.delete(sl)
        return next
      })
      setExcludedSlugs((prev) => {
        const next = new Set(prev)
        for (const sl of matchingSlugs) next.delete(sl)
        return next
      })
    }
    setSelectedStacks((prev) => {
      const base = prev !== null ? new Set(prev) : new Set(availableStacks.map((s) => s.id))
      if (base.has(stackId)) base.delete(stackId)
      else base.add(stackId)
      return base
    })
  }

  function handleOptimizeZeroConflict() {
    setAutoZeroConflict(true)
    setAllowConflictForkIds(new Set(['fork-plan-exec']))
    toast.success('Đã tối ưu kiến trúc (giữ Agent tự chọn Subagent/Inline lúc chạy)')
  }

  function handleSelectForkMode(fork: ConflictForkNode, targetSlugs: string[]) {
    const forkSlugs = fork.leaves.map((l) => l.skill.slug)
    const targetSet = new Set(targetSlugs)

    setAllowConflictForkIds((prev) => {
      if (!prev.has(fork.id)) return prev
      const next = new Set(prev)
      next.delete(fork.id)
      return next
    })
    setPreferredSlugs((prev) => {
      const next = new Set(prev)
      for (const sl of forkSlugs) next.delete(sl)
      for (const sl of targetSlugs) next.add(sl)
      return next
    })
    setIncludedSlugs((prev) => {
      const next = new Set(prev)
      for (const sl of forkSlugs) next.delete(sl)
      for (const sl of targetSlugs) next.add(sl)
      return next
    })
    setExcludedSlugs((prev) => {
      const next = new Set(prev)
      for (const sl of forkSlugs) {
        if (targetSet.has(sl)) next.delete(sl)
        else next.add(sl)
      }
      return next
    })
  }

  function handleToggleForkCoexist(fork: ConflictForkNode) {
    const forkSlugs = fork.leaves.map((l) => l.skill.slug)
    const currentlyAllowed = allowConflictForkIds.has(fork.id) || fork.activeEdges.length > 0

    if (!currentlyAllowed) {
      setAllowConflictForkIds((prev) => new Set(prev).add(fork.id))
      setExcludedSlugs((prev) => {
        const next = new Set(prev)
        for (const sl of forkSlugs) next.delete(sl)
        return next
      })
      setIncludedSlugs((prev) => {
        const next = new Set(prev)
        for (const sl of forkSlugs) next.add(sl)
        return next
      })
    } else {
      setAllowConflictForkIds((prev) => {
        const next = new Set(prev)
        next.delete(fork.id)
        return next
      })
      handleSelectForkMode(fork, fork.recommendedSlugs)
    }
  }

  function handleToggleSkillLeaf(skill: SkillItem, fork?: ConflictForkNode) {
    const isCurrentlyActive = exportedSkills.some((s) => s.slug === skill.slug)
    if (isCurrentlyActive) {
      setExcludedSlugs((prev) => new Set(prev).add(skill.slug))
      setIncludedSlugs((prev) => {
        const next = new Set(prev)
        next.delete(skill.slug)
        return next
      })
      setPreferredSlugs((prev) => {
        const next = new Set(prev)
        next.delete(skill.slug)
        return next
      })
      return
    }

    setExcludedSlugs((prev) => {
      const next = new Set(prev)
      next.delete(skill.slug)
      return next
    })
    setIncludedSlugs((prev) => new Set(prev).add(skill.slug))
    setPreferredSlugs((prev) => {
      const next = new Set(prev)
      if (fork && autoZeroConflict && !allowConflictForkIds.has(fork.id)) {
        const leafMeta = fork.leaves.find((l) => l.skill.slug === skill.slug)
        for (const nb of leafMeta?.allConflictNeighbors ?? []) {
          next.delete(nb)
        }
      }
      next.add(skill.slug)
      return next
    })
  }

  const domainCounts = useMemo(() => {
    const counts = new Map<string, number>()
    counts.set('All', exportedSkills.length)
    for (const cat of SKILL_CATEGORIES) counts.set(cat, 0)
    for (const s of exportedSkills) {
      counts.set(s.category, (counts.get(s.category) ?? 0) + 1)
    }
    return counts
  }, [exportedSkills])

  const visibleDomains = useMemo(
    () => SKILL_CATEGORIES.filter((cat) => (domainCounts.get(cat) ?? 0) > 0),
    [domainCounts],
  )

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase()
    return exportedSkills.filter((skill) => {
      if (activeDomain !== 'All' && skill.category !== activeDomain) {
        return false
      }
      if (!q) return true
      const triggerText = (skill.trigger || skill.description).toLowerCase()
      return (
        skill.name.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.category.toLowerCase().includes(q) ||
        (skill.stack?.toLowerCase().includes(q) ?? false) ||
        triggerText.includes(q) ||
        skill.repoUrl.toLowerCase().includes(q) ||
        skill.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [exportedSkills, search, activeDomain])

  const groupedFilteredSkills = useMemo(() => {
    const ordered: string[] = [...SKILL_CATEGORIES]
    for (const s of filteredSkills) {
      if (!ordered.includes(s.category)) ordered.push(s.category)
    }
    return ordered
      .map((category) => ({
        category,
        items: filteredSkills.filter((s) => s.category === category),
      }))
      .filter((g) => g.items.length > 0)
  }, [filteredSkills])

  const generatedFiles = useMemo(
    () => generateStackFiles(options, exportedSkills),
    [options, exportedSkills],
  )

  const generatedPathsSet = useMemo(
    () => new Set(generatedFiles.map((f) => f.path)),
    [generatedFiles],
  )

  const filteredGeneratedFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase()
    if (!q) return generatedFiles
    return generatedFiles.filter((f) => f.path.toLowerCase().includes(q))
  }, [generatedFiles, treeFilter])

  const fileTreeRoot = useMemo(
    () =>
      buildNestedTree(
        filteredGeneratedFiles,
        options.projectName.trim() || 'my-agent-project',
      ),
    [filteredGeneratedFiles, options.projectName],
  )

  const activePreviewFile = useMemo(
    () => generatedFiles.find((f) => f.path === previewPath) ?? generatedFiles[0] ?? null,
    [generatedFiles, previewPath],
  )

  const activePreviewMeta = useMemo(() => {
    if (!activePreviewFile) return null
    const match = activePreviewFile.path.match(
      /^(?:(?:frontend|backend)\/)?\.agents\/skills\/(?!branches\/|_scripts\/)([^/]+)\/(SKILL\.md|references\/upstream-full\.md|scripts\/(.+))$/,
    )
    if (!match) return null
    const skill = skills.find((s) => s.slug === match[1])
    if (!skill) return null
    return {
      isReference: match[2] === 'references/upstream-full.md',
      isScript: match[2].startsWith('scripts/'),
      isDistilledCore: match[2] === 'SKILL.md' && Boolean(skill.referenceStaticPath),
    }
  }, [activePreviewFile, skills])

  const existingRepoUrlSet = useMemo(() => {
    const set = new Set<string>()
    for (const skill of skills) {
      const norm = normalizeRepoUrl(skill.repoUrl)
      if (norm) set.add(norm)
    }
    return set
  }, [skills])

  const filteredTrendingRepos = useMemo(() => {
    const q = trendingKeyword.trim().toLowerCase()
    if (!q || q === trendingServerQ.trim().toLowerCase()) return trendingRepos
    return trendingRepos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        (r.language?.toLowerCase().includes(q) ?? false) ||
        r.topics.some((t) => t.toLowerCase().includes(q)),
    )
  }, [trendingRepos, trendingKeyword, trendingServerQ])

  function toggleFolder(folderPath: string) {
    setExpandedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(folderPath)) next.delete(folderPath)
      else next.add(folderPath)
      return next
    })
  }

  async function ensureSkillLoadedForPreview(targetPath: string) {
    setPreviewPath(targetPath)
    const match = targetPath.match(
      /^(?:(?:frontend|backend)\/)?\.agents\/skills\/(?!branches\/|_scripts\/)([^/]+)\/(SKILL\.md|references\/upstream-full\.md|scripts\/(.+))$/,
    )
    if (!match) return
    const slug = match[1]
    const kind = match[2]
    const scriptName = match[3]
    const skill = skills.find((s) => s.slug === slug)
    if (!skill) return

    if (kind.startsWith('scripts/') && scriptName) {
      if (skill.cachedScripts?.[scriptName] !== undefined) return
      const scMeta = skill.scripts?.find((sc) => sc.name === scriptName)
      if (!scMeta) return
      setLoadingPreviewSlug(slug)
      try {
        const body = await fetchStaticScriptFile(scMeta.staticPath)
        setSkills((prev) =>
          prev.map((s) =>
            s.slug === slug
              ? { ...s, cachedScripts: { ...(s.cachedScripts ?? {}), [scriptName]: body } }
              : s,
          ),
        )
      } finally {
        setLoadingPreviewSlug((curr) => (curr === slug ? null : curr))
      }
      return
    }

    if (kind === 'references/upstream-full.md') {
      if ((skill.cachedReferenceMd && skill.cachedReferenceMd.length > 0) || !skill.referenceStaticPath) {
        return
      }
      setLoadingPreviewSlug(slug)
      try {
        const refMd = await fetchStaticReferenceMarkdown(skill)
        if (refMd) {
          setSkills((prev) =>
            prev.map((s) => (s.slug === slug ? { ...s, cachedReferenceMd: refMd } : s)),
          )
        }
      } finally {
        setLoadingPreviewSlug((curr) => (curr === slug ? null : curr))
      }
      return
    }

    if (skill.cachedSkillMd.length > 0 || !skill.staticPath) return
    setLoadingPreviewSlug(slug)
    try {
      const md = await fetchStaticSkillMarkdown(skill)
      if (md) {
        setSkills((prev) =>
          prev.map((s) => (s.slug === slug ? { ...s, cachedSkillMd: md } : s)),
        )
      }
    } finally {
      setLoadingPreviewSlug((curr) => (curr === slug ? null : curr))
    }
  }

  function handleInspectSkillInFiles(skill: SkillItem, openReference = false) {
    const isSplit = (options.exportLayout ?? 'single') === 'split-fe-be'
    const inFe = feBeSplit.frontend.some((s) => s.slug === skill.slug)
    const inBe = feBeSplit.backend.some((s) => s.slug === skill.slug)
    const prefix = isSplit ? (inBe && !inFe ? 'backend/' : 'frontend/') : ''
    const targetPath = openReference
      ? `${prefix}.agents/skills/${skill.slug}/references/upstream-full.md`
      : `${prefix}.agents/skills/${skill.slug}/SKILL.md`
    setActiveTab('files')
    setExpandedFolders((prev) => {
      const next = new Set([
        ...prev,
        '',
        ...(prefix ? [prefix.slice(0, -1)] : []),
        `${prefix}.agents`,
        `${prefix}.agents/skills`,
        `${prefix}.agents/skills/${skill.slug}`,
      ])
      if (openReference) next.add(`${prefix}.agents/skills/${skill.slug}/references`)
      return next
    })
    void ensureSkillLoadedForPreview(targetPath)
  }

  async function handleSaveSkill(payload: SkillPayload, existingId?: string) {
    if (existingId) {
      const updated = await updateSkill(existingId, payload)
      setSkills((prev) => prev.map((s) => (s.id === existingId ? updated : s)))
      toast.success(`Đã cập nhật skill "${updated.name}"`)
    } else {
      const created = await createSkill(payload)
      setSkills((prev) => [...prev, created])
      toast.success(`Đã thêm skill "${created.name}" vào vault`)
    }
  }

  async function handleImportTrendingRepo(repo: TrendingRepo) {
    const normalized = normalizeRepoUrl(repo.htmlUrl)
    if (existingRepoUrlSet.has(normalized)) {
      toast('Repo này đã có trong Static Skills Vault')
      return
    }
    setImportingRepos((prev) => new Set(prev).add(repo.fullName))
    try {
      const created = await importTrendingRepoAsSkill(repo)
      setSkills((prev) => [...prev, created])
      toast.success(`Đã kéo "${created.name}" vào vault`)
    } catch (err) {
      toast.error((err as Error).message || `Không thể kéo ${repo.fullName}`)
    } finally {
      setImportingRepos((prev) => {
        const next = new Set(prev)
        next.delete(repo.fullName)
        return next
      })
    }
  }

  async function handleDeleteCustomSkill(skill: SkillItem) {
    const confirmed = await confirmDialog(
      `Xóa skill tùy chỉnh "${skill.name}"?`,
      'Skill sẽ bị gỡ khỏi danh sách custom của bạn.',
      'Delete',
    )
    if (!confirmed) return
    try {
      await deleteSkill(skill.id)
      setSkills((prev) => prev.filter((s) => s.id !== skill.id))
      toast.success('Đã xóa skill tùy chỉnh')
    } catch (err) {
      toast.error((err as Error).message || 'Xóa skill thất bại')
    }
  }

  function handleSelectExportLayout(layout: StackExportLayout) {
    setOptions((prev) => ({ ...prev, exportLayout: layout }))
    if (layout === 'split-fe-be') {
      setExpandedFolders((prev) =>
        new Set([
          ...prev,
          '',
          'frontend',
          'frontend/.agents',
          'frontend/.agents/skills',
          'frontend/.agents/skills/branches',
          'backend',
          'backend/.agents',
          'backend/.agents/skills',
          'backend/.agents/skills/branches',
        ]),
      )
      setPreviewPath('frontend/AGENTS.md')
    } else {
      setPreviewPath('AGENTS.md')
    }
  }

  async function handleDownloadZip() {
    setExportingAction('zip')
    try {
      const hydratedSubset = await hydrateVaultSkills(exportedSkills)
      const byId = new Map(hydratedSubset.map((s) => [s.id, s]))
      setSkills((prev) => prev.map((s) => byId.get(s.id) ?? s))
      const fullFiles = generateStackFiles(options, hydratedSubset)
      const isSplit = (options.exportLayout ?? 'single') === 'split-fe-be'
      const zipBase = isSplit ? `${options.projectName}-fe-be` : options.projectName
      const ok = await downloadStackZip(fullFiles, zipBase)
      if (ok) {
        toast.success(
          isSplit
            ? `Đã đóng gói ${fullFiles.length} file tách frontend/ (${feBeSplit.frontend.length}) + backend/ (${feBeSplit.backend.length}) (.zip)`
            : `Đã đóng gói ${fullFiles.length} file (${hydratedSubset.length} skills) (.zip)`,
        )
      }
    } finally {
      setExportingAction(null)
    }
  }

  async function handleExportFolder() {
    setExportingAction('dir')
    try {
      const hydratedSubset = await hydrateVaultSkills(exportedSkills)
      const byId = new Map(hydratedSubset.map((s) => [s.id, s]))
      setSkills((prev) => prev.map((s) => byId.get(s.id) ?? s))
      const fullFiles = generateStackFiles(options, hydratedSubset)
      const count = await exportStackToDirectory(fullFiles)
      if (count > 0) {
        const isSplit = (options.exportLayout ?? 'single') === 'split-fe-be'
        toast.success(
          isSplit
            ? `Đã ghi ${count} file vào 2 thư mục frontend/ & backend/`
            : `Đã ghi ${count} file (${hydratedSubset.length} skills) vào thư mục đã chọn`,
        )
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast.error((err as Error).message || 'Xuất thư mục thất bại')
      }
    } finally {
      setExportingAction(null)
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`Đã copy ${label}`)
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  const originPrefix = typeof window !== 'undefined' ? window.location.origin : ''

  function renderTreeNode(node: TreeFolderNode, depth = 0) {
    const isRoot = node.path === ''
    const isExpanded = treeFilter.trim().length > 0 || expandedFolders.has(node.path)
    const fileCount = countTreeFiles(node)
    const sortedChildren = Array.from(node.children.values()).sort((a, b) => {
      const rank = (name: string) => (name === '_scripts' ? 0 : name === 'branches' ? 1 : 2)
      const diff = rank(a.name) - rank(b.name)
      return diff !== 0 ? diff : a.name.localeCompare(b.name)
    })

    return (
      <div key={node.path || '__root__'}>
        <button
          type="button"
          onClick={() => toggleFolder(node.path)}
          style={{ paddingLeft: `${depth * 12 + 6}px` }}
          className="flex w-full items-center justify-between gap-1.5 rounded-lg py-1 pr-2 text-left text-xs font-medium text-ink transition hover:bg-canvas-card dark:text-gray-200 dark:hover:bg-dark-elevated"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {isExpanded ? (
              <ChevronDown size={13} className="shrink-0 text-ink-muted" />
            ) : (
              <ChevronRight size={13} className="shrink-0 text-ink-muted" />
            )}
            {isExpanded ? (
              <FolderOpen size={13} className="shrink-0 text-amber-500" />
            ) : (
              <Folder size={13} className="shrink-0 text-amber-500" />
            )}
            <span className={cn('truncate font-mono', isRoot && 'font-semibold')}>
              {node.name}/
            </span>
          </span>
          <span className="shrink-0 rounded bg-canvas-strong px-1.5 py-0.2 font-mono text-[10px] text-ink-muted dark:bg-dark-elevated">
            {fileCount}
          </span>
        </button>

        {isExpanded && (
          <div className="space-y-0.5">
            {sortedChildren.map((child) => renderTreeNode(child, depth + 1))}
            {node.files.map((file) => {
              const isActive = activePreviewFile?.path === file.fullPath
              const isScript =
                file.fullPath.includes('/_scripts/') || file.fullPath.includes('/scripts/')
              const isJson = file.fullPath.endsWith('.json') || file.fullPath.endsWith('.canvas')
              return (
                <button
                  key={file.fullPath}
                  type="button"
                  onClick={() => void ensureSkillLoadedForPreview(file.fullPath)}
                  style={{ paddingLeft: `${(depth + 1) * 12 + 20}px` }}
                  className={cn(
                    'flex w-full items-center gap-1.5 rounded-lg py-1 pr-2 text-left font-mono text-[11px] transition',
                    isActive
                      ? 'bg-primary text-white'
                      : 'text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                  )}
                >
                  {isScript ? (
                    <FileCode2 size={12} className="shrink-0" />
                  ) : isJson ? (
                    <FileJson size={12} className="shrink-0" />
                  ) : (
                    <FileText size={12} className="shrink-0" />
                  )}
                  <span className="truncate">{file.label}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden px-2 py-2 sm:px-3 sm:py-3 animate-fade-in-up">
      <div className="flex w-full min-h-0 flex-1 flex-col gap-3">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline/80 bg-canvas-card/75 px-4 py-3 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/75">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles size={15} className="text-primary" />
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                Static Coding Skills Vault
              </span>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                {skills.length} static skills · Verbatim gốc + Progressive Disclosure
              </span>
            </div>
            <h1 className="mt-0.5 font-serif text-xl sm:text-2xl font-normal text-ink dark:text-gray-100">
              Static Coding Skills Vault &amp; Config Tree
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/skills/INDEX.md"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas/80 px-3 py-2 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300"
            >
              <BookOpen size={14} />
              <span>INDEX.md tĩnh</span>
              <ExternalLink size={12} />
            </a>

            {(customSkills.length > 0 || hasDeletedSeededCustomSkills()) && (
              <button
                type="button"
                onClick={() => setCustomModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
              >
                <Wrench size={14} />
                <span>Skill tùy chỉnh ({customSkills.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setTrendingOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-accent-teal/40 bg-accent-teal/10 px-3.5 py-2 text-xs sm:text-sm font-medium text-accent-teal transition hover:bg-accent-teal/20"
            >
              <Flame size={15} />
              <span>Từ GitHub Trending</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingSkill(null)
                setModalOpen(true)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs sm:text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
            >
              <Plus size={16} />
              <span>Thêm / Kéo Skill</span>
            </button>
          </div>
        </div>

        {/* 2-Column Static Vault & Config Workbench */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
          {/* Left Panel: Domain Summary + Static Endpoints + Export Vault */}
          <aside className="flex flex-col gap-3.5 rounded-2xl border border-hairline/80 bg-canvas-card/75 p-3.5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/75 lg:col-span-4 xl:col-span-3 lg:overflow-y-auto">
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 dark:border-primary/25 dark:bg-primary/10">
              <p className="text-xs font-semibold text-ink dark:text-gray-100">
                Menu cây 2 tầng (Root -&gt; Branch -&gt; Skill)
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                Bước A đọc <code className="font-mono text-primary">AGENTS.md</code> + <code className="font-mono text-primary">manifest.json</code> (Root ≤2KB). Bước B mở các <code className="font-mono text-primary">branches/*.json</code> khớp tác vụ. Bước C tự chọn &amp; nạp các <code className="font-mono text-primary">SKILL.md</code> theo input (không giới hạn số lượng).
              </p>
            </div>

            {/* Domain Filter Pills (for Wiki Router tab) */}
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Nhóm Coding Skills
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveDomain('All')
                    setActiveTab('wiki')
                  }}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition',
                    activeDomain === 'All' && activeTab === 'wiki'
                      ? 'bg-primary text-white shadow-sm'
                      : 'border border-hairline bg-canvas/70 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-400',
                  )}
                >
                  <span>Tất cả</span>
                  <span className="font-mono text-[10px] opacity-80">{exportedSkills.length}</span>
                </button>
                {visibleDomains.map((cat) => {
                  const active = activeDomain === cat && activeTab === 'wiki'
                  const count = domainCounts.get(cat) ?? 0
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setActiveDomain(cat)
                        setActiveTab('wiki')
                      }}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition',
                        active
                          ? 'bg-primary text-white shadow-sm'
                          : 'border border-hairline bg-canvas/70 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-400',
                      )}
                    >
                      <span>{cat}</span>
                      <span className="font-mono text-[10px] opacity-80">{count}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Static Endpoints Card */}
            <div className="space-y-1.5 border-t border-hairline/70 pt-3 dark:border-gray-800">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Static Endpoints
              </p>
              {[
                { label: '/skills/manifest.json (Root ≤2KB)', path: '/skills/manifest.json', icon: FileJson },
                { label: '/skills/INDEX.md', path: '/skills/INDEX.md', icon: BookOpen },
              ].map((ep) => {
                const Icon = ep.icon
                return (
                  <div
                    key={ep.path}
                    className="flex items-center justify-between gap-2 rounded-xl border border-hairline/70 bg-canvas/70 px-2.5 py-1.5 dark:border-gray-800 dark:bg-dark/60"
                  >
                    <a
                      href={ep.path}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-ink hover:text-primary dark:text-gray-200"
                    >
                      <Icon size={13} className="shrink-0 text-primary" />
                      <span className="truncate">{ep.label}</span>
                    </a>
                    <button
                      type="button"
                      title="Copy URL"
                      onClick={() =>
                        void handleCopyText(`${originPrefix}${ep.path}`, ep.label)
                      }
                      className="shrink-0 rounded-md p-1 text-ink-muted transition hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
                    >
                      <Copy size={12} />
                    </button>
                  </div>
                )
              })}
            </div>

            {/* Stack & Style Scoped Export Selector */}
            <div className="space-y-2.5 border-t border-hairline/70 pt-3 dark:border-gray-800">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Chọn Kiến Trúc ({exportedSkills.length}/{skills.length})
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('conflict-tree')}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold transition',
                    conflictAnalysis.activeEdges.length === 0
                      ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                      : 'bg-amber-500/20 text-amber-800 hover:bg-amber-500/30 dark:text-amber-300',
                  )}
                >
                  {conflictAnalysis.activeEdges.length === 0 ? (
                    <>
                      <ShieldCheck size={11} />
                      <span>0 xung đột</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle size={11} />
                      <span>{conflictAnalysis.activeEdges.length} xung đột</span>
                    </>
                  )}
                </button>
              </div>

              {/* 1-Click Project Presets */}
              <div className="flex flex-wrap gap-1">
                {EXPORT_STACK_PRESETS.map((preset) => {
                  const isMatch = isPresetActive(preset)
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.hint}
                      onClick={() => handleApplyStackPreset(preset.id)}
                      className={cn(
                        'rounded-lg border px-2 py-1 text-[11px] font-medium transition',
                        isMatch
                          ? 'border-primary bg-primary text-white shadow-sm'
                          : 'border-hairline bg-canvas/80 text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                      )}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>

              {/* Core / Custom + Categorized Tech Stack Groups */}
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const coreSlugs = skills
                        .filter((s) => s.source !== 'custom' && (s.profile ?? 'core') === 'core')
                        .map((s) => s.slug)
                      setIncludedSlugs((prev) => {
                        const next = new Set(prev)
                        for (const sl of coreSlugs) next.delete(sl)
                        return next
                      })
                      setExcludedSlugs((prev) => {
                        const next = new Set(prev)
                        for (const sl of coreSlugs) next.delete(sl)
                        return next
                      })
                      setIncludeCore((prev) => !prev)
                    }}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                      includeCore
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                        : 'border-hairline bg-canvas/60 text-ink-muted dark:border-gray-700 dark:bg-dark',
                    )}
                  >
                    {includeCore && <Check size={10} className="shrink-0" />}
                    <span>Core nền tảng</span>
                    <span className="font-mono text-[10px] opacity-75">{coreSkillsCount}</span>
                  </button>

                  {customSkills.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const customSlugs = customSkills.map((s) => s.slug)
                        setIncludedSlugs((prev) => {
                          const next = new Set(prev)
                          for (const sl of customSlugs) next.delete(sl)
                          return next
                        })
                        setExcludedSlugs((prev) => {
                          const next = new Set(prev)
                          for (const sl of customSlugs) next.delete(sl)
                          return next
                        })
                        setIncludeCustom((prev) => !prev)
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                        includeCustom
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'border-hairline bg-canvas/60 text-ink-muted dark:border-gray-700 dark:bg-dark',
                      )}
                    >
                      {includeCustom && <Check size={10} className="shrink-0" />}
                      <span>Bật Custom</span>
                      <span className="font-mono text-[10px] opacity-75">{customSkills.length}</span>
                    </button>
                  )}
                </div>

                {groupedAvailableStacks.map((grp) => (
                  <div key={grp.id} className="space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted/80">
                      {grp.label}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {grp.items.map((st) => {
                        const checked = activeStackSet.has(st.id)
                        return (
                          <button
                            key={st.id}
                            type="button"
                            onClick={() => handleToggleStack(st.id)}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                              checked
                                ? 'border-sky-500/40 bg-sky-500/15 text-sky-800 dark:text-sky-300'
                                : 'border-hairline bg-canvas/60 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-400',
                            )}
                          >
                            {checked && <Check size={10} className="shrink-0" />}
                            <span>{st.label}</span>
                            <span className="font-mono text-[10px] opacity-75">{st.count}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Optional Style Selector */}
              {hasOptionalStyleSkills && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] font-medium text-ink-muted">Caveman mở rộng:</span>
                  <div className="inline-flex rounded-lg border border-hairline bg-canvas/80 p-0.5 dark:border-gray-700 dark:bg-dark">
                    {(
                      [
                        { id: 'none', label: 'Mặc định (Core)' },
                        { id: 'caveman', label: 'Full Caveman' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          const styleSlugs = skills
                            .filter((s) => s.profile === 'optional-style')
                            .map((s) => s.slug)
                          setIncludedSlugs((prev) => {
                            const next = new Set(prev)
                            for (const sl of styleSlugs) next.delete(sl)
                            return next
                          })
                          setExcludedSlugs((prev) => {
                            const next = new Set(prev)
                            for (const sl of styleSlugs) next.delete(sl)
                            return next
                          })
                          setStyleMode(opt.id)
                        }}
                        className={cn(
                          'rounded-md px-2 py-0.5 text-[10px] font-medium transition',
                          styleMode === opt.id
                            ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                            : 'text-ink-muted hover:text-ink dark:text-gray-400',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Export Static Vault Controls */}
            <div className="space-y-2.5 border-t border-hairline/70 pt-3 dark:border-gray-800">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Export Static Vault
                </label>
                <input
                  type="text"
                  value={options.projectName}
                  onChange={(e) =>
                    setOptions((prev) => ({ ...prev, projectName: e.target.value }))
                  }
                  placeholder="my-agent-project"
                  className="w-full rounded-xl border border-hairline bg-canvas/90 px-3 py-1.5 text-sm font-medium text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                />
              </div>

              {/* Init vs Update Mode */}
              <div className="space-y-1">
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-hairline bg-canvas/80 p-0.5 dark:border-gray-700 dark:bg-dark">
                  {(
                    [
                      { id: 'init', label: 'Init mới / Quy hoạch' },
                      { id: 'update', label: 'Update (giữ docs/)' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setOptions((prev) => ({ ...prev, exportMode: m.id }))}
                      className={cn(
                        'rounded-lg px-2 py-1 text-[11px] font-medium transition',
                        (options.exportMode ?? 'init') === m.id
                          ? 'bg-primary/15 text-primary'
                          : 'text-ink-muted hover:text-ink dark:text-gray-400',
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] leading-snug text-ink-muted">
                  {(options.exportMode ?? 'init') === 'update'
                    ? 'Chỉ xuất AGENTS.md, INIT.md, skills-index.md & .agents/skills/* — không ghi đè docs/00-Index.md, docs/wiki/*, docs/srs/*, docs/changes/*.'
                    : 'Xuất đủ AGENTS.md + khung docs/ chuẩn chỉ mục + .agents/skills/* cho dự án mới hoặc quy hoạch dự án cũ.'}
                </p>
              </div>

              {/* Single Repo vs Split FE/BE Layout */}
              <div className="space-y-1">
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-hairline bg-canvas/80 p-0.5 dark:border-gray-700 dark:bg-dark">
                  {(
                    [
                      { id: 'single', label: 'Gộp 1 repo' },
                      { id: 'split-fe-be', label: 'Tách FE / BE riêng' },
                    ] as const
                  ).map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => handleSelectExportLayout(l.id)}
                      className={cn(
                        'rounded-lg px-2 py-1 text-[11px] font-medium transition',
                        (options.exportLayout ?? 'single') === l.id
                          ? 'bg-accent-teal/15 text-accent-teal'
                          : 'text-ink-muted hover:text-ink dark:text-gray-400',
                      )}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] leading-snug text-ink-muted">
                  {(options.exportLayout ?? 'single') === 'split-fe-be'
                    ? `Tạo 2 thư mục độc lập: frontend/ (${feBeSplit.frontend.length} skills) & backend/ (${feBeSplit.backend.length} skills) — mỗi bên có AGENTS.md, docs/ và .agents/skills/ riêng.`
                    : 'Xuất 1 bộ cấu trúc dùng chung (AGENTS.md + docs/ + .agents/skills/) tại thư mục gốc.'}
                </p>
              </div>

              <div className="space-y-1.5">
                <CheckboxOption
                  checked={options.includeSystemPrompt}
                  onChange={(checked) =>
                    setOptions((prev) => ({ ...prev, includeSystemPrompt: checked }))
                  }
                  label="AGENTS.md + test-runner"
                  hint="Root config (System Prompt + Router + Test Policy) & .agents/agents/test-runner.md"
                />
                <CheckboxOption
                  checked={options.includeDocs}
                  onChange={(checked) =>
                    setOptions((prev) => ({ ...prev, includeDocs: checked }))
                  }
                  label="docs/00-Index + wiki/* + changes/* + plans/*"
                  hint="Agent-native Markdown Vault: Wiki Map, conventions, sharded changes & split plans"
                />
                <CheckboxOption
                  checked={options.includeScripts}
                  onChange={(checked) =>
                    setOptions((prev) => ({ ...prev, includeScripts: checked }))
                  }
                  label=".agents/skills/_scripts/*"
                  hint="CLI route/scaffold + script Init/Validate gom chung"
                />
                <CheckboxOption
                  checked={options.embedSkillFiles}
                  onChange={(checked) =>
                    setOptions((prev) => ({ ...prev, embedSkillFiles: checked }))
                  }
                  label=".agents/skills/<slug>/* + manifest"
                  hint="Gom chung SKILL.md + scripts/ + references/ gốc"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-ink-muted pt-1">
                <span>Tổng file tải về</span>
                <span className="font-semibold text-ink dark:text-gray-200">
                  {generatedFiles.length} files ({exportedSkills.length}/{skills.length} skills)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exportingAction !== null || generatedFiles.length === 0}
                  onClick={() => void handleExportFolder()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
                >
                  {exportingAction === 'dir' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <FolderOutput size={14} />
                  )}
                  <span>Export Folder</span>
                </button>
                <button
                  type="button"
                  disabled={exportingAction !== null || generatedFiles.length === 0}
                  onClick={() => void handleDownloadZip()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-3 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95 disabled:opacity-50"
                >
                  {exportingAction === 'zip' ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <FileArchive size={14} />
                  )}
                  <span>Download .zip</span>
                </button>
              </div>
            </div>
          </aside>

          {/* Right Panel: Tab 1 = Abstract Conflict Tree, Tab 2 = Folder Tree & Config Viewer, Tab 3 = Wiki Router */}
          <section className="flex min-h-[460px] flex-col gap-3 rounded-2xl border border-hairline/80 bg-canvas-card/75 p-3.5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/75 lg:col-span-8 xl:col-span-9 lg:min-h-0">
            {/* Top Controls: Tab Switcher + Context Action */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-hairline/70 pb-3 dark:border-gray-800">
              <div className="inline-flex flex-wrap rounded-xl border border-hairline bg-canvas/80 p-1 dark:border-gray-700 dark:bg-dark">
                <button
                  type="button"
                  onClick={() => setActiveTab('conflict-tree')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition',
                    activeTab === 'conflict-tree'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-ink-muted hover:text-ink dark:text-gray-300',
                  )}
                >
                  <GitBranch size={14} />
                  <span>Cây Kiến Trúc &amp; Conflict</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.2 font-mono text-[10px] font-semibold',
                      activeTab === 'conflict-tree'
                        ? 'bg-white/20 text-white'
                        : conflictAnalysis.activeEdges.length === 0
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
                    )}
                  >
                    {conflictAnalysis.activeEdges.length === 0
                      ? '0'
                      : `${conflictAnalysis.activeEdges.length}⚡`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('files')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition',
                    activeTab === 'files'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-ink-muted hover:text-ink dark:text-gray-300',
                  )}
                >
                  <FolderTree size={14} />
                  <span>Cấu trúc tải về &amp; Config ({generatedFiles.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('wiki')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition',
                    activeTab === 'wiki'
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-ink-muted hover:text-ink dark:text-gray-300',
                  )}
                >
                  <BookOpen size={14} />
                  <span>Wiki Router ({exportedSkills.length})</span>
                </button>
              </div>

              {activeTab === 'wiki' ? (
                <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm skill hoặc trigger (vd: bug, react, auth, tdd)..."
                    className="w-full rounded-xl border border-hairline bg-canvas/90 py-1.5 pl-8 pr-8 text-xs text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  {search && (
                    <button
                      type="button"
                      aria-label="Xóa tìm kiếm"
                      onClick={() => setSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-muted hover:text-ink"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              ) : activeTab === 'files' && activePreviewFile ? (
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(activePreviewFile.content, activePreviewFile.path)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas/80 px-3 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                >
                  <Copy size={13} />
                  <span>Copy file đang xem</span>
                </button>
              ) : null}
            </div>

            {activeTab === 'conflict-tree' ? (
              <ConflictTreePanel
                projectName={options.projectName}
                analysis={conflictAnalysis}
                autoZeroConflict={autoZeroConflict}
                presets={EXPORT_STACK_PRESETS}
                isPresetActive={isPresetActive}
                onApplyPreset={handleApplyStackPreset}
                onToggleAutoZeroConflict={(next) => {
                  setAutoZeroConflict(next)
                  if (next) setAllowConflictForkIds(new Set())
                }}
                onOptimizeNow={handleOptimizeZeroConflict}
                onSelectForkMode={handleSelectForkMode}
                onToggleForkCoexist={handleToggleForkCoexist}
                onToggleSkillLeaf={handleToggleSkillLeaf}
                onInspectSkill={(skill) => handleInspectSkillInFiles(skill, false)}
              />
            ) : activeTab === 'files' ? (
              /* Tab 1 (Default): Quick Config Pills + Nested Downloaded Folder Tree + Live Config/Verbatim Viewer */
              <div className="flex min-h-0 flex-1 flex-col gap-2.5">
                {/* Quick Config Pills Bar */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mr-1">
                    Config nhanh:
                  </span>
                  {((options.exportLayout ?? 'single') === 'split-fe-be'
                    ? SPLIT_QUICK_CONFIG_PATHS
                    : QUICK_CONFIG_PATHS
                  )
                    .filter((q) => generatedPathsSet.has(q.path))
                    .map((q) => {
                    const isActive = activePreviewFile?.path === q.path
                    return (
                      <button
                        key={q.path}
                        type="button"
                        onClick={() => void ensureSkillLoadedForPreview(q.path)}
                        className={cn(
                          'rounded-lg border px-2 py-1 font-mono text-[11px] transition',
                          isActive
                            ? 'border-primary bg-primary text-white shadow-sm'
                            : 'border-hairline bg-canvas/80 text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                        )}
                      >
                        {q.label}
                      </button>
                    )
                  })}
                </div>

                <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
                  {/* Collapsible Nested Folder Tree */}
                  <div className="flex max-h-72 flex-col gap-2 rounded-xl border border-hairline/70 bg-canvas/70 p-2.5 dark:border-gray-800 dark:bg-dark/70 lg:col-span-5 lg:max-h-none lg:min-h-0">
                    <div className="relative">
                      <Search
                        size={13}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
                      />
                      <input
                        type="text"
                        value={treeFilter}
                        onChange={(e) => setTreeFilter(e.target.value)}
                        placeholder="Lọc đường dẫn file (vd: AGENTS, INIT, rust)..."
                        className="w-full rounded-lg border border-hairline bg-canvas/90 py-1.5 pl-7 pr-7 font-mono text-[11px] text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      />
                      {treeFilter && (
                        <button
                          type="button"
                          aria-label="Xóa lọc cây thư mục"
                          onClick={() => setTreeFilter('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-muted hover:text-ink"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                      {filteredGeneratedFiles.length === 0 ? (
                        <p className="p-2 text-xs text-ink-muted">
                          {generatedFiles.length === 0
                            ? 'Bật ít nhất 1 layer ở panel bên trái để xem cấu trúc thư mục.'
                            : 'Không có file khớp bộ lọc.'}
                        </p>
                      ) : (
                        renderTreeNode(fileTreeRoot, 0)
                      )}
                    </div>
                  </div>

                  {/* Live Config / Verbatim SKILL.md Viewer */}
                  <div className="flex min-h-[320px] flex-col overflow-hidden rounded-xl border border-hairline/70 bg-gray-950 text-gray-100 dark:border-gray-800 lg:col-span-7 lg:min-h-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-gray-900/90 px-3 py-1.5 font-mono text-[11px] text-gray-400">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-gray-200">
                          {activePreviewFile?.path ?? 'No file selected'}
                        </span>
                        {activePreviewMeta && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-sans font-medium text-emerald-300">
                            <Lock size={10} />
                            <span>
                              {activePreviewMeta.isDistilledCore
                                ? 'Core Checklist ≤6KB'
                                : activePreviewMeta.isScript
                                  ? 'Upstream script (read-only)'
                                  : 'Verbatim gốc (read-only)'}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {loadingPreviewSlug && (
                          <span className="inline-flex items-center gap-1 text-primary">
                            <Loader2 size={11} className="animate-spin" />
                            <span>Đang nạp file gốc...</span>
                          </span>
                        )}
                        {activePreviewFile && (
                          <span>
                            {activePreviewFile.content.split(/\r?\n/).length} lines ·{' '}
                            {activePreviewFile.content.length} chars
                          </span>
                        )}
                      </div>
                    </div>
                    <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed text-gray-200 whitespace-pre-wrap break-words">
                      {activePreviewFile?.content ?? ''}
                    </pre>
                  </div>
                </div>
              </div>
            ) : (
              /* Tab 2: Wiki Router Table (skills-index.md) */
              <div className="min-h-0 flex-1 overflow-y-auto pr-1 space-y-4">
                {loading ? (
                  <div className="flex h-48 items-center justify-center gap-2 text-sm text-ink-muted">
                    <Loader2 size={18} className="animate-spin text-primary" />
                    <span>Đang tải Static Skills Vault...</span>
                  </div>
                ) : groupedFilteredSkills.length === 0 ? (
                  <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline p-4 text-sm text-ink-muted dark:border-gray-700">
                    <p>Không tìm thấy skill khớp từ khóa.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('')
                        setActiveDomain('All')
                      }}
                      className="rounded-lg border border-hairline px-3 py-1 text-xs font-medium text-ink hover:border-primary/40 dark:border-gray-700 dark:text-gray-200"
                    >
                      Xem tất cả
                    </button>
                  </div>
                ) : (
                  groupedFilteredSkills.map((group) => (
                    <div
                      key={group.category}
                      className="overflow-hidden rounded-xl border border-hairline/80 bg-canvas/60 dark:border-gray-800 dark:bg-dark/50"
                    >
                      <div className="flex items-center justify-between border-b border-hairline/70 bg-canvas-card/80 px-3.5 py-2 dark:border-gray-800 dark:bg-dark-elevated/80">
                        <h2 className="font-sans text-xs font-semibold uppercase tracking-wider text-ink dark:text-gray-100">
                          {group.category}
                        </h2>
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 font-mono text-[11px] font-medium text-primary">
                          {group.items.length} skills
                        </span>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead>
                            <tr className="border-b border-hairline/60 text-[11px] uppercase tracking-wider text-ink-muted dark:border-gray-800">
                              <th className="px-3.5 py-2 font-semibold">Skill</th>
                              <th className="px-3.5 py-2 font-semibold">
                                Trigger ngắn gọn (Khớp -&gt; gọi)
                              </th>
                              <th className="px-3.5 py-2 font-semibold">File tĩnh</th>
                              <th className="px-3.5 py-2 text-right font-semibold">Nguồn</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline/50 dark:divide-gray-800/70">
                            {group.items.map((skill) => (
                              <tr
                                key={skill.id}
                                className="transition hover:bg-primary/5 dark:hover:bg-primary/10"
                              >
                                <td className="px-3.5 py-2.5 align-top">
                                  <div className="font-semibold text-ink dark:text-gray-100">
                                    {skill.name}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                    <code className="rounded bg-canvas-strong px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                                      {skill.slug}
                                    </code>
                                    {skill.profile && (
                                      <span
                                        className={cn(
                                          'rounded px-1.5 py-0.5 font-mono text-[10px] font-medium',
                                          skill.profile === 'core'
                                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                            : skill.profile === 'optional-style'
                                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                              : 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                                        )}
                                      >
                                        {skill.profile}
                                        {skill.stack ? `:${skill.stack}` : ''}
                                      </span>
                                    )}
                                    {skill.source === 'custom' && (
                                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                        custom
                                      </span>
                                    )}
                                  </div>
                                </td>

                                <td className="px-3.5 py-2.5 align-top leading-relaxed text-ink-body dark:text-gray-300">
                                  <div>{skill.summary || skill.trigger || skill.description}</div>
                                  {skill.conflictsWith && skill.conflictsWith.length > 0 && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300">
                                      <span>Conflicts:</span>
                                      {skill.conflictsWith.map((c) => (
                                        <code
                                          key={c}
                                          className="rounded bg-amber-500/10 px-1 py-0.5 font-mono"
                                        >
                                          {c}
                                        </code>
                                      ))}
                                    </div>
                                  )}
                                </td>

                                <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                                  <div className="flex flex-wrap items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleInspectSkillInFiles(skill, false)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2 py-1 font-mono text-[11px] font-medium text-primary transition hover:bg-primary/20"
                                    >
                                      <FileText size={11} />
                                      <span>{skill.slug}/SKILL.md</span>
                                    </button>
                                    {skill.referenceStaticPath && (
                                      <button
                                        type="button"
                                        onClick={() => handleInspectSkillInFiles(skill, true)}
                                        className="rounded-lg border border-hairline bg-canvas px-1.5 py-1 font-mono text-[10px] font-medium text-ink-muted transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                                      >
                                        [ref]
                                      </button>
                                    )}
                                    {skill.scripts && skill.scripts.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const first = skill.scripts![0]
                                          setActiveTab('files')
                                          setExpandedFolders(
                                            (prev) =>
                                              new Set([
                                                ...prev,
                                                '',
                                                '.agents',
                                                '.agents/skills',
                                                `.agents/skills/${skill.slug}`,
                                                `.agents/skills/${skill.slug}/scripts`,
                                              ]),
                                          )
                                          void ensureSkillLoadedForPreview(
                                            `.agents/skills/${skill.slug}/scripts/${first.name}`,
                                          )
                                        }}
                                        className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-1 font-mono text-[10px] font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                                      >
                                        scripts ({skill.scripts.length})
                                      </button>
                                    )}
                                  </div>
                                </td>

                                <td className="px-3.5 py-2.5 align-top text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1">
                                    {skill.source === 'custom' && (
                                      <button
                                        type="button"
                                        title="Sửa Custom Skill"
                                        onClick={() => {
                                          setEditingSkill(skill)
                                          setModalOpen(true)
                                        }}
                                        className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
                                      >
                                        <Edit3 size={11} />
                                        <span>Sửa</span>
                                      </button>
                                    )}
                                    {skill.staticPath && (
                                      <a
                                        href={skill.staticPath}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title="Mở raw static SKILL.md"
                                        className="rounded-lg border border-hairline px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:text-gray-300"
                                      >
                                        Static
                                      </a>
                                    )}
                                    {skill.repoUrl && (
                                      <a
                                        href={skill.repoUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        title="Mở GitHub repo"
                                        className="inline-flex items-center gap-1 rounded-lg border border-hairline px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:text-gray-300"
                                      >
                                        <span>GitHub</span>
                                        <ExternalLink size={10} />
                                      </a>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      <SkillModal
        open={modalOpen}
        editingSkill={editingSkill}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveSkill}
      />

      {/* Manage Custom Skills Modal */}
      {customModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm animate-fade-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCustomModalOpen(false)
          }}
        >
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
            <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <Wrench size={17} className="text-primary" />
                <h2 className="font-serif text-xl font-normal text-ink dark:text-gray-100">
                  Quản lý Skill tùy chỉnh ({customSkills.length})
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {hasDeletedSeededCustomSkills() && (
                  <button
                    type="button"
                    onClick={() => {
                      setSkills(restoreSeededCustomSkills())
                      toast.success('Đã khôi phục bộ Custom Skills mặc định')
                    }}
                    className="rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition hover:bg-primary/20"
                  >
                    Khôi phục mẫu
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Đóng"
                  onClick={() => setCustomModalOpen(false)}
                  className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
              {customSkills.length === 0 ? (
                <p className="py-8 text-center text-sm text-ink-muted">
                  Chưa có skill tùy chỉnh nào.
                </p>
              ) : (
                customSkills.map((skill) => (
                  <div
                    key={skill.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-hairline/80 bg-canvas-soft/70 p-3 dark:border-gray-800 dark:bg-dark/60"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-ink dark:text-gray-100">
                          {skill.name}
                        </span>
                        <code className="rounded bg-canvas-strong px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                          {skill.slug}
                        </code>
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                          {skill.category}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-ink-muted">
                        {skill.trigger || skill.description}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        title="Sửa skill"
                        onClick={() => {
                          setCustomModalOpen(false)
                          setEditingSkill(skill)
                          setModalOpen(true)
                        }}
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated"
                      >
                        <Edit3 size={14} />
                      </button>
                      <button
                        type="button"
                        title="Xóa skill"
                        onClick={() => void handleDeleteCustomSkill(skill)}
                        className="rounded-lg p-1.5 text-ink-muted transition hover:bg-red-500/10 hover:text-error"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* GitHub Trending Importer Modal */}
      {trendingOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm animate-fade-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTrendingOpen(false)
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
            <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <Flame size={18} className="text-primary" />
                <h2 className="font-serif text-xl font-normal text-ink dark:text-gray-100">
                  Kéo Skill từ GitHub Trending
                </h2>
              </div>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setTrendingOpen(false)}
                className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-2 border-b border-hairline/70 px-5 py-3 dark:border-gray-800">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-xl border border-hairline bg-canvas-soft p-1 dark:border-gray-700 dark:bg-dark">
                  {TRENDING_SINCE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTrendingSince(opt.value)}
                      className={cn(
                        'rounded-lg px-2.5 py-1 text-xs font-medium transition',
                        trendingSince === opt.value
                          ? 'bg-primary text-white'
                          : 'text-ink-muted hover:text-ink dark:text-gray-300',
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <CustomSelect
                  ariaLabel="Ngôn ngữ Trending"
                  size="sm"
                  value={trendingLanguage}
                  onChange={(val) => setTrendingLanguage(val)}
                  options={TRENDING_LANGUAGE_OPTIONS.map((lang) => ({
                    value: lang.value,
                    label: lang.value ? lang.label : 'Tất cả ngôn ngữ',
                  }))}
                  className="min-w-[145px]"
                />

                <CustomSelect
                  ariaLabel="Sắp xếp Trending"
                  size="sm"
                  value={trendingSort}
                  onChange={(val) => setTrendingSort(val as TrendingSort)}
                  options={TRENDING_SORT_OPTIONS.map((s) => ({
                    value: s.value,
                    label: s.label,
                  }))}
                  className="min-w-[155px]"
                />

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    setTrendingServerQ(trendingKeyword.trim())
                  }}
                  className="flex min-w-[210px] flex-1 items-center gap-1.5"
                >
                  <div className="relative flex-1">
                    <Search
                      size={14}
                      className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                    />
                    <input
                      type="text"
                      value={trendingKeyword}
                      onChange={(e) => setTrendingKeyword(e.target.value)}
                      placeholder="Lọc nhanh hoặc Enter tìm trên GitHub..."
                      className="w-full rounded-xl border border-hairline bg-canvas-soft py-1.5 pl-8 pr-7 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    {(trendingKeyword || trendingServerQ) && (
                      <button
                        type="button"
                        onClick={() => {
                          setTrendingKeyword('')
                          setTrendingServerQ('')
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="shrink-0 rounded-xl border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
                  >
                    Tìm
                  </button>
                </form>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {TRENDING_TOPIC_PRESETS.map((tp) => (
                  <button
                    key={tp.label}
                    type="button"
                    onClick={() => setTrendingTopic(tp.value)}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                      trendingTopic === tp.value
                        ? 'border-accent-teal bg-accent-teal text-white'
                        : 'border-hairline bg-canvas-soft text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                    )}
                  >
                    {tp.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {trendingLoading ? (
                <div className="flex h-48 items-center justify-center gap-2 text-sm text-ink-muted">
                  <Loader2 size={18} className="animate-spin text-primary" />
                  <span>Đang tải GitHub Trending...</span>
                </div>
              ) : filteredTrendingRepos.length === 0 ? (
                <div className="flex h-40 items-center justify-center text-sm text-ink-muted">
                  Không có repository phù hợp.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {filteredTrendingRepos.map((repo) => {
                    const alreadyAdded = existingRepoUrlSet.has(normalizeRepoUrl(repo.htmlUrl))
                    const importing = importingRepos.has(repo.fullName)
                    return (
                      <div
                        key={repo.fullName}
                        className="flex flex-col justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-soft/70 p-3 dark:border-gray-800 dark:bg-dark/60"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <a
                              href={repo.htmlUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="truncate font-mono text-xs font-semibold text-ink hover:text-primary dark:text-gray-100"
                            >
                              {repo.fullName}
                            </a>
                            <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-muted">
                              <span className="inline-flex items-center gap-0.5">
                                <Star size={11} className="fill-accent-amber text-accent-amber" />
                                {repo.stargazersCount.toLocaleString('en-US')}
                              </span>
                              <span className="inline-flex items-center gap-0.5">
                                <GitFork size={11} className="text-accent-teal" />
                                {repo.forksCount.toLocaleString('en-US')}
                              </span>
                            </div>
                          </div>
                          <p className="mt-1 line-clamp-2 text-xs text-ink-muted">
                            {repo.description || 'Chưa có mô tả.'}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div className="flex flex-wrap items-center gap-1">
                            {repo.language && (
                              <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                                {repo.language}
                              </span>
                            )}
                            {repo.topics.slice(0, 2).map((t) => (
                              <span
                                key={t}
                                className="rounded-md border border-hairline/70 px-1.5 py-0.5 text-[10px] text-ink-muted dark:border-gray-700"
                              >
                                #{t}
                              </span>
                            ))}
                          </div>

                          <button
                            type="button"
                            disabled={alreadyAdded || importing}
                            onClick={() => void handleImportTrendingRepo(repo)}
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                              alreadyAdded
                                ? 'border border-success/40 bg-success/15 text-success'
                                : 'bg-primary text-white hover:bg-primary-hover disabled:opacity-60',
                            )}
                          >
                            {importing ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : alreadyAdded ? (
                              <Check size={12} />
                            ) : (
                              <Plus size={12} />
                            )}
                            <span>{alreadyAdded ? 'Đã có' : 'Kéo vào Vault'}</span>
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {!trendingLoading && trendingHasMore && trendingPage < 10 && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    disabled={trendingLoadingMore}
                    onClick={() => void handleLoadMoreModalTrending()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2 text-xs font-medium text-primary transition hover:bg-primary/20 disabled:opacity-60"
                  >
                    {trendingLoadingMore ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <ChevronDown size={14} />
                    )}
                    <span>
                      {trendingLoadingMore
                        ? 'Đang tải thêm...'
                        : `Tải thêm Top 60 Repos tiếp theo (Trang ${trendingPage + 1})`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function CheckboxOption({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  hint: string
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-hairline/60 bg-canvas/60 p-2 transition hover:border-primary/40 dark:border-gray-800 dark:bg-dark/50">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[#cc785c]"
      />
      <div className="min-w-0">
        <div className="truncate font-mono text-[11px] font-medium text-ink dark:text-gray-200">
          {label}
        </div>
        <div className="text-[10px] text-ink-muted">{hint}</div>
      </div>
    </label>
  )
}
