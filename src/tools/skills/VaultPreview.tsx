import type { useVaultSelection } from './useVaultSelection'
import { SkillCatalog } from './SkillCatalog'
import {
  BookOpen, Copy, FolderTree,
  GitBranch, Loader2,
  Lock, Search, X
} from 'lucide-react'
import {
  Tabs,
  TabsList,
  TabsTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import ConflictTreePanel from './ConflictTreePanel'
import {
  EXPORT_STACK_PRESETS
} from './vaultGenerator'
import {
  type SkillItem
} from './types'
import type { RightTab } from './SkillsToolPage'
import type { useCatalogFilters } from './useCatalogFilters'
import type { useVaultPreview } from './useVaultPreview'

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

interface Props {
  selection: ReturnType<typeof useVaultSelection>
  activeTab: RightTab
  setActiveTab: React.Dispatch<React.SetStateAction<RightTab>>
  handleCopyText: (text: string, label: string) => Promise<void>
  loading: boolean
  openSkillContextMenu: (e: React.MouseEvent, skill: SkillItem) => void
  setEditingSkill: React.Dispatch<React.SetStateAction<SkillItem | null>>
  setModalOpen: React.Dispatch<React.SetStateAction<boolean>>
  catalog: ReturnType<typeof useCatalogFilters>
  preview: ReturnType<typeof useVaultPreview>
}

export function VaultPreview({
  activeTab, setActiveTab, handleCopyText, loading, openSkillContextMenu,
  setEditingSkill, setModalOpen, catalog, preview, selection,
}: Props) {
  const {
    conflictAnalysis, exportedSkills, options, autoZeroConflict, isPresetActive,
    handleApplyStackPreset, setAutoZeroConflict, setAllowConflictForkIds,
    handleOptimizeZeroConflict, handleSelectForkMode, handleToggleForkCoexist,
    handleToggleSkillLeaf,
  } = selection
  const {
    search, setSearch, treeFilter, setTreeFilter, groupedFilteredSkills,
    setActiveDomain
  } = catalog
  const {
    generatedFiles, activePreviewFile, handleInspectSkillInFiles,
    generatedPathsSet, ensureSkillLoadedForPreview, filteredGeneratedFiles,
    renderTreeNode, fileTreeRoot, activePreviewMeta, loadingPreviewSlug,
    setExpandedFolders
  } = preview

  return (
    <section className="flex min-h-[460px] flex-col gap-3 rounded-2xl border border-line bg-panel p-3.5 lg:col-span-8 xl:col-span-9 lg:min-h-0">
      {/* Top Controls: Radix Tabs + Context Action */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line pb-3">
        <Tabs
          value={activeTab}
          onValueChange={(val) => setActiveTab(val as RightTab)}
          className="max-w-full"
        >
          <TabsList>
            <TabsTrigger
              value="conflict-tree"
              className="data-[state=active]:bg-active data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-subtle dark:data-[state=active]:text-gray-100"
            >
              <GitBranch size={14} />
              <span>Conflict Tree</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-ground px-1.5 font-mono text-[10px] text-ink-muted">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    conflictAnalysis.activeEdges.length === 0
                      ? 'bg-emerald-500'
                      : 'bg-amber-500',
                  )}
                />
                {conflictAnalysis.activeEdges.length}
              </span>
            </TabsTrigger>
            <TabsTrigger
              value="files"
              className="data-[state=active]:bg-active data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-subtle dark:data-[state=active]:text-gray-100"
            >
              <FolderTree size={14} />
              <span>Cấu trúc &amp; Config</span>
              <span className="rounded-full bg-ground px-1.5 font-mono text-[10px] text-ink-muted">
                {generatedFiles.length}
              </span>
            </TabsTrigger>
            <TabsTrigger
              value="wiki"
              className="data-[state=active]:bg-active data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-subtle dark:data-[state=active]:text-gray-100"
            >
              <BookOpen size={14} />
              <span>Wiki Router</span>
              <span className="rounded-full bg-ground px-1.5 font-mono text-[10px] text-ink-muted">
                {exportedSkills.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>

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
              className="w-full rounded-xl border border-line bg-ground py-1.5 pl-8 pr-8 text-xs text-ink outline-none transition focus:border-accent"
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
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-1.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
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
                    'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[11px] transition',
                    isActive
                      ? 'border-ink/25 bg-active font-semibold text-ink dark:border-gray-500'
                      : 'border-line bg-ground text-ink-body hover:border-ink/25',
                  )}
                >
                  {isActive && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                  <span>{q.label}</span>
                </button>
              )
            })}
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Collapsible Nested Folder Tree */}
            <div className="flex max-h-72 flex-col gap-2 rounded-xl border border-line bg-ground p-2.5 lg:col-span-5 lg:max-h-none lg:min-h-0">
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
                  className="w-full rounded-lg border border-line bg-ground py-1.5 pl-7 pr-7 font-mono text-[11px] text-ink outline-none transition focus:border-accent"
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
            <div className="flex min-h-[320px] flex-col overflow-hidden rounded-xl border border-line bg-gray-950 text-gray-100 lg:col-span-7 lg:min-h-0">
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
                    <span className="inline-flex items-center gap-1 text-accent-text">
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
        <SkillCatalog
          loading={loading}
          groupedFilteredSkills={groupedFilteredSkills}
          setSearch={setSearch}
          setActiveDomain={setActiveDomain}
          openSkillContextMenu={openSkillContextMenu}
          handleInspectSkillInFiles={handleInspectSkillInFiles}
          setActiveTab={setActiveTab}
          setExpandedFolders={setExpandedFolders}
          ensureSkillLoadedForPreview={ensureSkillLoadedForPreview}
          setEditingSkill={setEditingSkill}
          setModalOpen={setModalOpen}
        />
      )}
    </section>
  )
}
