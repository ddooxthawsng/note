import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  FileArchive,
  FileCode2,
  FileText,
  Filter,
  Flame,
  FolderOutput,
  FolderTree,
  GitFork,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { fetchGithubTrending } from '@/tools/trending/trendingService'
import type { TrendingRepo, TrendingSince } from '@/tools/trending/types'
import SkillModal from './SkillModal'
import {
  createSkill,
  deleteSkill,
  importTrendingRepoAsSkill,
  listSkills,
  normalizeRepoUrl,
  updateSkill,
} from './skillService'
import {
  downloadStackZip,
  exportStackToDirectory,
  generateStackFiles,
} from './stackExporter'
import {
  SKILL_CATEGORIES,
  type SkillItem,
  type SkillPayload,
  type StackExportOptions,
} from './types'

type SkillStatusFilter = 'all' | 'selected' | 'unselected' | 'cached' | 'metadata'
type SkillSortMode = 'default' | 'name' | 'updated'

const CATEGORY_TABS = ['All', ...SKILL_CATEGORIES] as const

const TRENDING_SINCE_OPTIONS: Array<{ value: TrendingSince; label: string }> = [
  { value: 'daily', label: 'Hôm nay' },
  { value: 'weekly', label: 'Tuần này' },
  { value: 'monthly', label: 'Tháng này' },
]

const TRENDING_LANGUAGES = ['', 'TypeScript', 'Python', 'Rust', 'Go', 'JavaScript']

export default function SkillsToolPage() {
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [loading, setLoading] = useState(true)
  const [fromFallback, setFromFallback] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('All')
  const [tagFilter, setTagFilter] = useState<string>('')
  const [statusFilter, setStatusFilter] = useState<SkillStatusFilter>('all')
  const [sortBy, setSortBy] = useState<SkillSortMode>('default')

  const [options, setOptions] = useState<StackExportOptions>({
    projectName: 'my-agent-project',
    includeSystemPrompt: true,
    includeDocs: true,
    includeScripts: true,
    embedSkillFiles: true,
  })

  const [modalOpen, setModalOpen] = useState(false)
  const [editingSkill, setEditingSkill] = useState<SkillItem | null>(null)
  const [exportingDir, setExportingDir] = useState(false)
  const [previewPath, setPreviewPath] = useState<string>('SYSTEM_PROMPT.md')

  // GitHub Trending importer modal state
  const [trendingOpen, setTrendingOpen] = useState(false)
  const [trendingSince, setTrendingSince] = useState<TrendingSince>('daily')
  const [trendingLanguage, setTrendingLanguage] = useState<string>('')
  const [trendingKeyword, setTrendingKeyword] = useState<string>('')
  const [trendingRepos, setTrendingRepos] = useState<TrendingRepo[]>([])
  const [trendingLoading, setTrendingLoading] = useState(false)
  const [importingRepos, setImportingRepos] = useState<Set<string>>(new Set())

  async function loadCatalog(preserveSelection = false) {
    setLoading(true)
    try {
      const result = await listSkills()
      setSkills(result.skills)
      setFromFallback(result.fromFallback)
      if (!preserveSelection) {
        const defaults = new Set(
          result.skills.filter((s) => s.defaultSelected).map((s) => s.id),
        )
        setSelectedIds(defaults)
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải danh sách skills')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadCatalog(false)
  }, [])

  useEffect(() => {
    if (!trendingOpen) return
    let active = true
    setTrendingLoading(true)
    void fetchGithubTrending(trendingLanguage, trendingSince)
      .then((res) => {
        if (!active) return
        setTrendingRepos(res.items)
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
  }, [trendingOpen, trendingLanguage, trendingSince])

  const existingRepoUrlSet = useMemo(() => {
    const set = new Set<string>()
    for (const skill of skills) {
      const norm = normalizeRepoUrl(skill.repoUrl)
      if (norm) set.add(norm)
    }
    return set
  }, [skills])

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    counts.set('All', skills.length)
    for (const cat of SKILL_CATEGORIES) counts.set(cat, 0)
    for (const s of skills) {
      counts.set(s.category, (counts.get(s.category) ?? 0) + 1)
    }
    return counts
  }, [skills])

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const s of skills) {
      for (const tag of s.tags) {
        const trimmed = tag.trim()
        if (trimmed) set.add(trimmed)
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [skills])

  const hasActiveFilter =
    search.trim().length > 0 ||
    activeCategory !== 'All' ||
    tagFilter !== '' ||
    statusFilter !== 'all' ||
    sortBy !== 'default'

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = skills.filter((skill) => {
      if (activeCategory !== 'All' && skill.category !== activeCategory) {
        return false
      }
      if (tagFilter && !skill.tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase())) {
        return false
      }
      if (statusFilter === 'selected' && !selectedIds.has(skill.id)) {
        return false
      }
      if (statusFilter === 'unselected' && selectedIds.has(skill.id)) {
        return false
      }
      if (statusFilter === 'cached' && skill.cachedSkillMd.trim().length === 0) {
        return false
      }
      if (statusFilter === 'metadata' && skill.cachedSkillMd.trim().length > 0) {
        return false
      }
      if (!q) return true
      return (
        skill.name.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.category.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        skill.repoUrl.toLowerCase().includes(q) ||
        skill.tags.some((t) => t.toLowerCase().includes(q))
      )
    })

    if (sortBy === 'name') {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    }
    if (sortBy === 'updated') {
      return [...filtered].sort(
        (a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0),
      )
    }
    return filtered
  }, [skills, search, activeCategory, tagFilter, statusFilter, sortBy, selectedIds])

  const filteredTrendingRepos = useMemo(() => {
    const q = trendingKeyword.trim().toLowerCase()
    if (!q) return trendingRepos
    return trendingRepos.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        (r.language?.toLowerCase().includes(q) ?? false) ||
        r.topics.some((t) => t.toLowerCase().includes(q)),
    )
  }, [trendingRepos, trendingKeyword])

  const selectedSkills = useMemo(
    () => skills.filter((s) => selectedIds.has(s.id)),
    [skills, selectedIds],
  )

  const generatedFiles = useMemo(
    () => generateStackFiles(options, selectedSkills),
    [options, selectedSkills],
  )

  const activePreviewFile = useMemo(() => {
    return (
      generatedFiles.find((f) => f.path === previewPath) ??
      generatedFiles[0] ??
      null
    )
  }, [generatedFiles, previewPath])

  function toggleSkill(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function clearFilters() {
    setSearch('')
    setActiveCategory('All')
    setTagFilter('')
    setStatusFilter('all')
    setSortBy('default')
  }

  function handleSelectFiltered() {
    if (filteredSkills.length === 0) return
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const s of filteredSkills) next.add(s.id)
      return next
    })
    toast.success(`Đã chọn thêm ${filteredSkills.length} skills đang hiển thị`)
  }

  function handleSelectSuperpowers() {
    const superpowerIds = skills
      .filter((s) => s.category === 'Superpowers')
      .map((s) => s.id)
    setSelectedIds(new Set(superpowerIds))
    toast.success(`Đã chọn ${superpowerIds.length} Superpowers skills`)
  }

  function handleSelectAllToggle() {
    if (selectedIds.size === skills.length && skills.length > 0) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(skills.map((s) => s.id)))
    }
  }

  async function handleSaveSkill(payload: SkillPayload, existingId?: string) {
    if (existingId) {
      const updated = await updateSkill(existingId, payload)
      setSkills((prev) => prev.map((s) => (s.id === existingId ? updated : s)))
      toast.success(`Đã cập nhật skill "${updated.name}"`)
    } else {
      const created = await createSkill(payload)
      setSkills((prev) => [created, ...prev])
      setSelectedIds((prev) => new Set(prev).add(created.id))
      toast.success(`Đã thêm skill "${created.name}"`)
    }
  }

  async function handleImportTrendingRepo(repo: TrendingRepo) {
    const normalized = normalizeRepoUrl(repo.htmlUrl)
    if (existingRepoUrlSet.has(normalized)) {
      toast('Repo này đã có trong danh sách Skills')
      return
    }
    setImportingRepos((prev) => new Set(prev).add(repo.fullName))
    try {
      const created = await importTrendingRepoAsSkill(repo)
      setSkills((prev) => [created, ...prev])
      setSelectedIds((prev) => new Set(prev).add(created.id))
      toast.success(`Đã thêm "${created.name}" (${created.category})`)
    } catch (err) {
      toast.error((err as Error).message || `Không thể thêm ${repo.fullName}`)
    } finally {
      setImportingRepos((prev) => {
        const next = new Set(prev)
        next.delete(repo.fullName)
        return next
      })
    }
  }

  async function handleDeleteSkill(skill: SkillItem) {
    const confirmed = await confirmDialog(
      `Xóa skill "${skill.name}"?`,
      'Skill sẽ bị xóa khỏi catalog.',
      'Delete',
    )
    if (!confirmed) return
    try {
      await deleteSkill(skill.id)
      setSkills((prev) => prev.filter((s) => s.id !== skill.id))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        next.delete(skill.id)
        return next
      })
      toast.success('Đã xóa skill')
    } catch (err) {
      toast.error((err as Error).message || 'Xóa skill thất bại')
    }
  }

  function handleDownloadZip() {
    const ok = downloadStackZip(generatedFiles, options.projectName)
    if (ok) {
      toast.success(`Đã tạo gói ${generatedFiles.length} file (.zip)`)
    }
  }

  async function handleExportFolder() {
    setExportingDir(true)
    try {
      const count = await exportStackToDirectory(generatedFiles)
      if (count > 0) {
        toast.success(`Đã ghi ${count} file vào thư mục đã chọn`)
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast.error((err as Error).message || 'Xuất thư mục thất bại')
      }
    } finally {
      setExportingDir(false)
    }
  }

  async function handleCopyPreview() {
    if (!activePreviewFile) return
    try {
      await navigator.clipboard.writeText(activePreviewFile.content)
      toast.success(`Đã copy ${activePreviewFile.path}`)
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden px-2 py-2 sm:px-3 sm:py-3 animate-fade-in-up">
      <div className="flex w-full min-h-0 flex-1 flex-col gap-3">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline/80 bg-canvas-card/75 px-4 py-3 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/75">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-primary" />
              <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                Agent Stack & Skills Builder
              </span>
              {fromFallback && (
                <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  Local Fallback Seed
                </span>
              )}
            </div>
            <h1 className="mt-0.5 font-serif text-xl sm:text-2xl font-normal text-ink dark:text-gray-100">
              Global Stack &amp; GitHub Skills ({skills.length})
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadCatalog(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas/80 px-3 py-2 text-xs font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-300"
            >
              <RefreshCw size={14} className={cn(loading && 'animate-spin')} />
              <span>Refresh</span>
            </button>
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
              <span>Add GitHub Skill</span>
            </button>
          </div>
        </div>

        {/* Full-width 3-Column Workbench */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
          {/* Left Column: Export Config & Actions */}
          <aside className="flex flex-col gap-3.5 rounded-2xl border border-hairline/80 bg-canvas-card/75 p-3.5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/75 lg:col-span-3 xl:col-span-2 lg:overflow-y-auto">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Project Name
              </label>
              <input
                type="text"
                value={options.projectName}
                onChange={(e) => setOptions((prev) => ({ ...prev, projectName: e.target.value }))}
                placeholder="my-agent-project"
                className="w-full rounded-xl border border-hairline bg-canvas/90 px-3 py-2 text-sm font-medium text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
            </div>

            <div className="space-y-2 border-t border-hairline/70 pt-3 dark:border-gray-800">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Base Stack Layers
              </p>

              <CheckboxOption
                checked={options.includeSystemPrompt}
                onChange={(checked) =>
                  setOptions((prev) => ({ ...prev, includeSystemPrompt: checked }))
                }
                label="SYSTEM_PROMPT.md"
                hint="Agent operating rules + active skills list"
              />
              <CheckboxOption
                checked={options.includeDocs}
                onChange={(checked) => setOptions((prev) => ({ ...prev, includeDocs: checked }))}
                label="docs/00-Index.md + wiki/*"
                hint="Obsidian index, architecture, conventions, runbook, ADR"
              />
              <CheckboxOption
                checked={options.includeScripts}
                onChange={(checked) =>
                  setOptions((prev) => ({ ...prev, includeScripts: checked }))
                }
                label="scripts/ensure-global-stack.{ps1,sh}"
                hint="Bootstrap scripts for Windows & Unix"
              />
              <CheckboxOption
                checked={options.embedSkillFiles}
                onChange={(checked) =>
                  setOptions((prev) => ({ ...prev, embedSkillFiles: checked }))
                }
                label="Embed .agents/skills/<slug>/SKILL.md"
                hint="Include cached SKILL.md files directly"
              />
            </div>

            <div className="mt-auto space-y-2 border-t border-hairline/70 pt-3 dark:border-gray-800">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Selected skills</span>
                <span className="font-semibold text-ink dark:text-gray-200">
                  {selectedSkills.length} / {skills.length}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>Generated files</span>
                <span className="font-semibold text-ink dark:text-gray-200">
                  {generatedFiles.length}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 pt-1">
                <button
                  type="button"
                  disabled={exportingDir || generatedFiles.length === 0}
                  onClick={() => void handleExportFolder()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3 py-2 text-xs sm:text-sm font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
                >
                  {exportingDir ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <FolderOutput size={15} />
                  )}
                  <span>Export Folder</span>
                </button>
                <button
                  type="button"
                  disabled={generatedFiles.length === 0}
                  onClick={handleDownloadZip}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-2 text-xs sm:text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95 disabled:opacity-50"
                >
                  <FileArchive size={15} />
                  <span>Download .zip</span>
                </button>
              </div>
            </div>
          </aside>

          {/* Center Column: Skills Catalog */}
          <section className="flex min-h-[420px] flex-col gap-3 rounded-2xl border border-hairline/80 bg-canvas-card/75 p-3.5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/75 lg:col-span-5 xl:col-span-6 lg:min-h-0">
            <div className="flex flex-col gap-2.5">
              {/* Search + Tag + Status + Sort */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <div className="relative sm:col-span-5">
                  <Search
                    size={15}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                  />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Tìm tên, slug, repo, tag..."
                    className="w-full rounded-xl border border-hairline bg-canvas/90 py-2 pl-9 pr-8 text-xs sm:text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  {search && (
                    <button
                      type="button"
                      aria-label="Xóa tìm kiếm"
                      onClick={() => setSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-muted hover:text-ink dark:hover:text-gray-100"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <CustomSelect
                  ariaLabel="Lọc theo tag"
                  size="sm"
                  value={tagFilter}
                  onChange={(val) => setTagFilter(val)}
                  options={[
                    { value: '', label: `Tất cả tags (${allTags.length})` },
                    ...allTags.map((tag) => ({ value: tag, label: `#${tag}` })),
                  ]}
                  className="sm:col-span-3 w-full"
                />

                <CustomSelect
                  ariaLabel="Lọc theo trạng thái"
                  size="sm"
                  value={statusFilter}
                  onChange={(val) => setStatusFilter(val as SkillStatusFilter)}
                  options={[
                    { value: 'all', label: 'Mọi trạng thái' },
                    { value: 'selected', label: 'Đã chọn' },
                    { value: 'unselected', label: 'Chưa chọn' },
                    { value: 'cached', label: 'Có SKILL.md' },
                    { value: 'metadata', label: 'Chỉ metadata' },
                  ]}
                  className="sm:col-span-2 w-full"
                />

                <CustomSelect
                  ariaLabel="Sắp xếp skills"
                  size="sm"
                  value={sortBy}
                  onChange={(val) => setSortBy(val as SkillSortMode)}
                  options={[
                    { value: 'default', label: 'Mặc định' },
                    { value: 'name', label: 'Tên A-Z' },
                    { value: 'updated', label: 'Mới cập nhật' },
                  ]}
                  className="sm:col-span-2 w-full"
                />
              </div>

              {/* Category Pills with counts */}
              <div className="flex flex-wrap items-center gap-1.5">
                {CATEGORY_TABS.map((cat) => {
                  const count = categoryCounts.get(cat) ?? 0
                  const active = activeCategory === cat
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setActiveCategory(cat)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition',
                        active
                          ? 'bg-primary text-white shadow-sm'
                          : 'border border-hairline bg-canvas/70 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-400',
                      )}
                    >
                      <span>{cat}</span>
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.2 text-[10px] font-mono',
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-canvas-strong text-ink-muted dark:bg-dark-elevated',
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  )
                })}
              </div>

              {/* Filter Summary & Quick Selection Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline/60 pt-2 dark:border-gray-800">
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <Filter size={12} />
                    Hiển thị <strong className="text-ink dark:text-gray-200">{filteredSkills.length}</strong> / {skills.length}
                  </span>
                  {tagFilter && (
                    <button
                      type="button"
                      onClick={() => setTagFilter('')}
                      className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary"
                    >
                      #{tagFilter}
                      <X size={11} />
                    </button>
                  )}
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      Xóa lọc
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {hasActiveFilter && filteredSkills.length > 0 && (
                    <button
                      type="button"
                      onClick={handleSelectFiltered}
                      className="rounded-lg border border-accent-teal/35 bg-accent-teal/10 px-2.5 py-1 text-xs font-medium text-accent-teal transition hover:bg-accent-teal/20"
                    >
                      Chọn nhóm lọc ({filteredSkills.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSelectSuperpowers}
                    className="rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition hover:bg-primary/20"
                  >
                    Select Superpowers
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAllToggle}
                    className="rounded-lg border border-hairline bg-canvas/80 px-2.5 py-1 text-xs font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                  >
                    {selectedIds.size === skills.length && skills.length > 0
                      ? 'Clear All'
                      : 'Select All'}
                  </button>
                </div>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              {loading ? (
                <div className="flex h-40 items-center justify-center text-sm text-ink-muted">
                  <Loader2 size={18} className="mr-2 animate-spin text-primary" />
                  Đang tải catalog...
                </div>
              ) : filteredSkills.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-hairline p-4 text-center text-sm text-ink-muted dark:border-gray-700">
                  <p>Không tìm thấy skill phù hợp.</p>
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-medium text-ink hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                    >
                      Đặt lại bộ lọc
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 2xl:grid-cols-2">
                  {filteredSkills.map((skill) => {
                    const checked = selectedIds.has(skill.id)
                    const hasCachedMd = skill.cachedSkillMd.trim().length > 0
                    return (
                      <article
                        key={skill.id}
                        className={cn(
                          'group rounded-xl border p-3 transition',
                          checked
                            ? 'border-primary/60 bg-primary/5 dark:border-primary/50 dark:bg-primary/10'
                            : 'border-hairline/80 bg-canvas/70 hover:border-primary/30 dark:border-gray-800 dark:bg-dark/60',
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSkill(skill.id)}
                            aria-label={`Select ${skill.name}`}
                            className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded accent-[#cc785c]"
                          />

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => toggleSkill(skill.id)}
                                  className="text-left font-sans text-sm font-semibold text-ink dark:text-gray-100"
                                >
                                  {skill.name}
                                </button>
                                <span className="rounded-md bg-canvas-strong px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                                  {skill.slug}
                                </span>
                                <span className="rounded-full border border-primary/25 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                                  {skill.category}
                                </span>
                              </div>

                              <div className="flex shrink-0 items-center gap-0.5">
                                <a
                                  href={skill.repoUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Open on GitHub"
                                  className="rounded-lg p-1 text-ink-muted transition hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
                                >
                                  <ExternalLink size={13} />
                                </a>
                                <button
                                  type="button"
                                  title="Edit skill"
                                  onClick={() => {
                                    setEditingSkill(skill)
                                    setModalOpen(true)
                                  }}
                                  className="rounded-lg p-1 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated"
                                >
                                  <Edit3 size={13} />
                                </button>
                                <button
                                  type="button"
                                  title="Delete skill"
                                  onClick={() => void handleDeleteSkill(skill)}
                                  className="rounded-lg p-1 text-ink-muted transition hover:bg-red-500/10 hover:text-error"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>

                            {skill.description && (
                              <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-muted">
                                {skill.description}
                              </p>
                            )}

                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium',
                                  hasCachedMd
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
                                )}
                              >
                                <CheckCircle2 size={10} />
                                <span>{hasCachedMd ? 'SKILL.md cached' : 'Metadata only'}</span>
                              </span>
                              {skill.tags.slice(0, 4).map((tag) => {
                                const isTagActive =
                                  tagFilter.toLowerCase() === tag.toLowerCase()
                                return (
                                  <button
                                    key={tag}
                                    type="button"
                                    onClick={() => setTagFilter(isTagActive ? '' : tag)}
                                    className={cn(
                                      'rounded-md border px-1.5 py-0.5 text-[10px] transition',
                                      isTagActive
                                        ? 'border-primary bg-primary/15 text-primary'
                                        : 'border-hairline/80 text-ink-muted hover:border-primary/40 dark:border-gray-700',
                                    )}
                                  >
                                    #{tag}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Right Column: Live Export Preview */}
          <section className="flex min-h-[380px] flex-col gap-3 rounded-2xl border border-hairline/80 bg-canvas-card/75 p-3.5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/75 lg:col-span-4 lg:min-h-0">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderTree size={16} className="text-primary" />
                <h2 className="font-sans text-sm font-semibold text-ink dark:text-gray-100">
                  Live Export Preview
                </h2>
              </div>
              {activePreviewFile && (
                <button
                  type="button"
                  onClick={() => void handleCopyPreview()}
                  className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas/80 px-2.5 py-1 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                >
                  <Copy size={12} />
                  <span>Copy</span>
                </button>
              )}
            </div>

            {/* Virtual File Tree */}
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-hairline/70 bg-canvas/70 p-2 dark:border-gray-800 dark:bg-dark/70">
              {generatedFiles.length === 0 ? (
                <p className="p-2 text-xs text-ink-muted">
                  Chọn ít nhất 1 layer hoặc skill để xem cấu trúc xuất.
                </p>
              ) : (
                generatedFiles.map((file) => {
                  const isActive = activePreviewFile?.path === file.path
                  const isScript = file.path.startsWith('scripts/')
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setPreviewPath(file.path)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-xs transition',
                        isActive
                          ? 'bg-primary text-white'
                          : 'text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                      )}
                    >
                      {isScript ? (
                        <FileCode2 size={13} className="shrink-0" />
                      ) : (
                        <FileText size={13} className="shrink-0" />
                      )}
                      <span className="truncate">{file.path}</span>
                    </button>
                  )
                })
              )}
            </div>

            {/* File Content Preview */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-hairline/70 bg-gray-950 text-gray-100 dark:border-gray-800">
              <div className="flex items-center justify-between border-b border-gray-800 bg-gray-900/90 px-3 py-1.5 font-mono text-[11px] text-gray-400">
                <span className="truncate">{activePreviewFile?.path ?? 'No file selected'}</span>
                {activePreviewFile && (
                  <span className="shrink-0">{activePreviewFile.content.length} chars</span>
                )}
              </div>
              <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed text-gray-200">
                {activePreviewFile?.content ?? ''}
              </pre>
            </div>
          </section>
        </div>
      </div>

      <SkillModal
        open={modalOpen}
        editingSkill={editingSkill}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveSkill}
      />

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
                  Thêm Skill từ GitHub Trending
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

            <div className="flex flex-wrap items-center gap-2 border-b border-hairline/70 px-5 py-3 dark:border-gray-800">
              <div className="inline-flex rounded-xl border border-hairline bg-canvas-soft p-1 dark:border-gray-700 dark:bg-dark">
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
                options={TRENDING_LANGUAGES.map((lang) => ({
                  value: lang,
                  label: lang || 'Tất cả ngôn ngữ',
                }))}
                className="min-w-[150px]"
              />

              <div className="relative min-w-[200px] flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                />
                <input
                  type="text"
                  value={trendingKeyword}
                  onChange={(e) => setTrendingKeyword(e.target.value)}
                  placeholder="Lọc nhanh repository..."
                  className="w-full rounded-xl border border-hairline bg-canvas-soft py-1.5 pl-8 pr-3 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                />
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
                            <span>{alreadyAdded ? 'Đã có' : 'Thêm Skill'}</span>
                          </button>
                        </div>
                      </div>
                    )
                  })}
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
    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-hairline/60 bg-canvas/60 p-2.5 transition hover:border-primary/40 dark:border-gray-800 dark:bg-dark/50">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 rounded accent-[#cc785c]"
      />
      <div className="min-w-0">
        <div className="truncate font-mono text-xs font-medium text-ink dark:text-gray-200">
          {label}
        </div>
        <div className="mt-0.5 text-[11px] text-ink-muted">{hint}</div>
      </div>
    </label>
  )
}
