import type { useVaultSelection } from './useVaultSelection'
import type { RightTab } from './SkillsToolPage'
import {
  BookOpen, Copy, FileJson, FolderOutput,
  FolderTree, Loader2
} from 'lucide-react'
import {
  Button
} from '@/shared/ui'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import {
  EXPORT_STACK_PRESETS
} from './vaultGenerator'
import {
  type SkillItem, type StackExportLayout
} from './types'
import type { GeneratedStackFile } from '@/tools/skills/types'
import type { useCatalogFilters } from './useCatalogFilters'
import type { useVaultExport } from './useVaultExport'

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
    <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-line bg-ground p-2 transition hover:border-accent/40">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded accent-[#cc785c]"
      />
      <div className="min-w-0">
        <div className="truncate font-mono text-[11px] font-medium text-ink">
          {label}
        </div>
        <div className="text-[10px] text-ink-muted">{hint}</div>
      </div>
    </label>
  )
}

interface Props {
  selection: ReturnType<typeof useVaultSelection>
  setActiveTab: React.Dispatch<React.SetStateAction<RightTab>>
  activeTab: RightTab
  originPrefix: string
  skills: SkillItem[]
  customSkills: SkillItem[]
  handleSelectExportLayout: (layout: StackExportLayout) => void
  generatedFiles: GeneratedStackFile[]
  catalog: ReturnType<typeof useCatalogFilters>
  actions: ReturnType<typeof useVaultExport>
}

export function VaultSidebar({
  setActiveTab, activeTab, originPrefix, skills, customSkills,
  handleSelectExportLayout, generatedFiles, catalog, actions, selection,
}: Props) {
  const {
    exportedSkills, conflictAnalysis, isPresetActive, handleApplyStackPreset,
    includedSlugs, excludedSlugs, includeCore, setIncludedSlugs, setExcludedSlugs,
    setIncludeCore, coreSkillsCount, includeCustom, setIncludeCustom,
    groupedAvailableStacks, activeStackSet, handleToggleStack,
    hasOptionalStyleSkills, setStyleMode, styleMode, options, setOptions,
    feBeSplit,
  } = selection
  const {
    setActiveDomain, activeDomain, visibleDomains, domainCounts
  } = catalog
  const {
    handleCopyText, exportingAction, handleExportFolder
  } = actions

  return (
    <aside className="flex flex-col gap-3.5 rounded-2xl border border-line bg-panel p-3.5 lg:col-span-4 xl:col-span-3 lg:overflow-y-auto">
      <div className="rounded-xl border border-accent/20 bg-accent/5 p-3">
        <p className="text-xs font-semibold text-ink">
          Menu cây 2 tầng (Root -&gt; Branch -&gt; Skill)
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
          Bước A đọc <code className="font-mono text-accent-text">AGENTS.md</code> + <code className="font-mono text-accent-text">manifest.json</code> (Root ≤2KB). Bước B mở các <code className="font-mono text-accent-text">branches/*.json</code> khớp tác vụ. Bước C tự chọn &amp; nạp các <code className="font-mono text-accent-text">SKILL.md</code> theo input (không giới hạn số lượng).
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
              'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition',
              activeDomain === 'All' && activeTab === 'wiki'
                ? 'border-ink/25 bg-active text-ink dark:border-gray-500'
                : 'border-line bg-ground text-ink-muted hover:text-ink',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                activeDomain === 'All' && activeTab === 'wiki'
                  ? 'bg-accent'
                  : 'bg-ink-muted/35',
              )}
            />
            <span>Tất cả</span>
            <span className="rounded-full bg-ground px-1.5 font-mono text-[10px] text-ink-muted">
              {exportedSkills.length}
            </span>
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
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition',
                  active
                    ? 'border-ink/25 bg-active text-ink dark:border-gray-500'
                    : 'border-line bg-ground text-ink-muted hover:text-ink',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    active ? 'bg-accent' : 'bg-ink-muted/35',
                  )}
                />
                <span>{cat}</span>
                <span className="rounded-full bg-ground px-1.5 font-mono text-[10px] text-ink-muted">
                  {count}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Static Endpoints Card */}
      <div className="space-y-1.5 border-t border-line pt-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Static Endpoints
        </p>
        {[
          { label: '/skills/manifest.json', title: 'Root Index ≤ 2 KB', path: '/skills/manifest.json', icon: FileJson },
          { label: '/skills/INDEX.md', title: 'Markdown Index', path: '/skills/INDEX.md', icon: BookOpen },
        ].map((ep) => {
          const Icon = ep.icon
          return (
            <div
              key={ep.path}
              className="flex items-center justify-between gap-2 rounded-xl border border-line bg-ground px-2.5 py-1.5"
            >
              <a
                href={ep.path}
                target="_blank"
                rel="noopener noreferrer"
                title={ep.title}
                className="flex min-w-0 items-center gap-1.5 font-mono text-xs text-ink hover:text-accent-text"
              >
                <Icon size={13} className="shrink-0 text-accent-text" />
                <span className="truncate">{ep.label}</span>
              </a>
              <button
                type="button"
                title="Copy URL"
                onClick={() =>
                  void handleCopyText(`${originPrefix}${ep.path}`, ep.label)
                }
                className="shrink-0 rounded-md p-1 text-ink-muted transition hover:bg-panel hover:text-accent-text"
              >
                <Copy size={12} />
              </button>
            </div>
          )
        })}
      </div>

      {/* Stack & Style Scoped Export Selector */}
      <div className="space-y-2.5 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Chọn Kiến Trúc ({exportedSkills.length}/{skills.length})
          </p>
          <button
            type="button"
            onClick={() => setActiveTab('conflict-tree')}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-2 py-0.5 font-mono text-[10px] font-medium text-ink-body transition hover:border-ink/25"
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                conflictAnalysis.activeEdges.length === 0 ? 'bg-emerald-500' : 'bg-amber-500',
              )}
            />
            <span>
              {conflictAnalysis.activeEdges.length === 0
                ? '0 xung đột'
                : `${conflictAnalysis.activeEdges.length} xung đột`}
            </span>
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
                  'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition',
                  isMatch
                    ? 'border-ink/25 bg-active text-ink dark:border-gray-500'
                    : 'border-line bg-ground text-ink-muted hover:text-ink',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    isMatch ? 'bg-accent' : 'bg-ink-muted/35',
                  )}
                />
                <span>{preset.label}</span>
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
                const nextInc = new Set(includedSlugs)
                const nextExc = new Set(excludedSlugs)
                for (const sl of coreSlugs) {
                  nextInc.delete(sl)
                  nextExc.delete(sl)
                }
                const nextIncludeCore = !includeCore
                setIncludedSlugs(nextInc)
                setExcludedSlugs(nextExc)
                setIncludeCore(nextIncludeCore)
                useUserPrefsStore.getState().patchPrefs('skills', {
                  includeCore: nextIncludeCore,
                  includedSlugs: Array.from(nextInc),
                  excludedSlugs: Array.from(nextExc),
                })
              }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                includeCore
                  ? 'border-ink/25 bg-active text-ink dark:border-gray-500'
                  : 'border-line bg-ground text-ink-muted hover:text-ink',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  includeCore ? 'bg-emerald-500' : 'bg-ink-muted/35',
                )}
              />
              <span>Core nền tảng</span>
              <span className="rounded bg-ground px-1 font-mono text-[10px] text-ink-muted">
                {coreSkillsCount}
              </span>
            </button>

            {customSkills.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const customSlugs = customSkills.map((s) => s.slug)
                  const nextInc = new Set(includedSlugs)
                  const nextExc = new Set(excludedSlugs)
                  for (const sl of customSlugs) {
                    nextInc.delete(sl)
                    nextExc.delete(sl)
                  }
                  const nextIncludeCustom = !includeCustom
                  setIncludedSlugs(nextInc)
                  setExcludedSlugs(nextExc)
                  setIncludeCustom(nextIncludeCustom)
                  useUserPrefsStore.getState().patchPrefs('skills', {
                    includeCustom: nextIncludeCustom,
                    includedSlugs: Array.from(nextInc),
                    excludedSlugs: Array.from(nextExc),
                  })
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                  includeCustom
                    ? 'border-ink/25 bg-active text-ink dark:border-gray-500'
                    : 'border-line bg-ground text-ink-muted hover:text-ink',
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    includeCustom ? 'bg-amber-500' : 'bg-ink-muted/35',
                  )}
                />
                <span>Bật Custom</span>
                <span className="rounded bg-ground px-1 font-mono text-[10px] text-ink-muted">
                  {customSkills.length}
                </span>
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
                        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition',
                        checked
                          ? 'border-ink/25 bg-active text-ink dark:border-gray-500'
                          : 'border-line bg-ground text-ink-muted hover:text-ink',
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          checked ? 'bg-sky-500' : 'bg-ink-muted/35',
                        )}
                      />
                      <span>{st.label}</span>
                      <span className="rounded bg-ground px-1 font-mono text-[10px] text-ink-muted">
                        {st.count}
                      </span>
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
            <div className="inline-flex rounded-lg border border-line bg-ground p-0.5">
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
                    const nextInc = new Set(includedSlugs)
                    const nextExc = new Set(excludedSlugs)
                    for (const sl of styleSlugs) {
                      nextInc.delete(sl)
                      nextExc.delete(sl)
                    }
                    setIncludedSlugs(nextInc)
                    setExcludedSlugs(nextExc)
                    setStyleMode(opt.id)
                    useUserPrefsStore.getState().patchPrefs('skills', {
                      styleMode: opt.id,
                      includedSlugs: Array.from(nextInc),
                      excludedSlugs: Array.from(nextExc),
                    })
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium transition',
                    styleMode === opt.id
                      ? 'bg-active text-ink'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {styleMode === opt.id && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  )}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Export Static Vault Controls */}
      <div className="space-y-2.5 border-t border-line pt-3">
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
            className="w-full rounded-xl border border-line bg-ground px-3 py-1.5 text-sm font-medium text-ink outline-none transition focus:border-accent"
          />
        </div>

        {/* Init vs Update Mode */}
        <div className="space-y-1">
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-ground p-0.5">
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
                    ? 'bg-active text-ink'
                    : 'text-ink-muted hover:text-ink',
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
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-ground p-0.5">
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
                    ? 'bg-active text-ink'
                    : 'text-ink-muted hover:text-ink',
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
          <span className="font-semibold text-ink">
            {generatedFiles.length} files ({exportedSkills.length}/{skills.length} skills)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={exportingAction !== null || generatedFiles.length === 0}
            onClick={() => void handleExportFolder()}
            className="w-full"
          >
            {exportingAction === 'dir' ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <FolderOutput size={14} />
            )}
            <span>Export Folder</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setActiveTab('files')}
            className="w-full"
          >
            <FolderTree size={14} />
            <span>Xem cấu trúc</span>
          </Button>
        </div>
      </div>
    </aside>
  )
}
