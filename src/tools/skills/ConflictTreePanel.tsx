import { useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileText,
  GitBranch,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  Unlock,
  Zap,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type {
  AbstractArchLayerNode,
  ConflictForkNode,
  ConflictTreeAnalysis,
  StackPresetDefinition,
} from './vaultGenerator'
import type { SkillItem } from './types'

type TreeFilterMode = 'all' | 'forks-only' | 'conflicts-only'

interface ConflictTreePanelProps {
  projectName: string
  analysis: ConflictTreeAnalysis
  autoZeroConflict: boolean
  presets: StackPresetDefinition[]
  isPresetActive: (preset: StackPresetDefinition) => boolean
  onApplyPreset: (presetId: string) => void
  onToggleAutoZeroConflict: (next: boolean) => void
  onOptimizeNow: () => void
  onSelectForkMode: (fork: ConflictForkNode, targetSlugs: string[]) => void
  onToggleForkCoexist: (fork: ConflictForkNode) => void
  onToggleSkillLeaf: (skill: SkillItem, fork?: ConflictForkNode) => void
  onInspectSkill: (skill: SkillItem) => void
}

export default function ConflictTreePanel({
  projectName,
  analysis,
  autoZeroConflict,
  presets,
  isPresetActive,
  onApplyPreset,
  onToggleAutoZeroConflict,
  onOptimizeNow,
  onSelectForkMode,
  onToggleForkCoexist,
  onToggleSkillLeaf,
  onInspectSkill,
}: ConflictTreePanelProps) {
  const [filterMode, setFilterMode] = useState<TreeFilterMode>('all')
  const [expandedLayers, setExpandedLayers] = useState<Set<string>>(
    () => new Set(analysis.layers.map((l) => l.meta.id)),
  )
  const [expandedSafeGroups, setExpandedSafeGroups] = useState<Set<string>>(
    () => new Set(['layer-backend-cloud']),
  )

  const conflictCount = analysis.activeEdges.length
  const isZeroConflict = conflictCount === 0

  function toggleLayer(layerId: string) {
    setExpandedLayers((prev) => {
      const next = new Set(prev)
      if (next.has(layerId)) next.delete(layerId)
      else next.add(layerId)
      return next
    })
  }

  function toggleSafeGroup(layerId: string) {
    setExpandedSafeGroups((prev) => {
      const next = new Set(prev)
      if (next.has(layerId)) next.delete(layerId)
      else next.add(layerId)
      return next
    })
  }

  const visibleLayers = analysis.layers.filter((layer) => {
    if (filterMode === 'conflicts-only') return layer.activeConflictEdgeCount > 0
    if (filterMode === 'forks-only') return layer.forks.length > 0
    return layer.totalSkillCount > 0
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
      {/* Root Architecture Node & Conflict Command Deck */}
      <div
        className={cn(
          'rounded-2xl border p-3.5 transition',
          isZeroConflict
            ? 'border-emerald-500/35 bg-emerald-500/[0.06] dark:border-emerald-500/30 dark:bg-emerald-500/[0.08]'
            : 'border-amber-500/45 bg-amber-500/[0.07] dark:border-amber-500/35 dark:bg-amber-500/[0.09]',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold',
                  isZeroConflict
                    ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
                )}
              >
                {isZeroConflict ? <ShieldCheck size={13} /> : <AlertTriangle size={13} />}
                <span>
                  {isZeroConflict
                    ? '0 XUNG ĐỘT · TẬP ĐỘC LẬP TỐI ƯU'
                    : `${conflictCount} CẠNH XUNG ĐỘT (${analysis.conflictingSkillCount} SKILLS)`}
                </span>
              </span>

              <span className="rounded-full border border-hairline bg-canvas/80 px-2.5 py-0.5 font-mono text-[11px] text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-300">
                {analysis.activeSkillCount}/{analysis.totalSkillCount} active skills
              </span>

              <span className="rounded-full border border-hairline bg-canvas/80 px-2.5 py-0.5 font-mono text-[11px] text-ink-muted dark:border-gray-700 dark:bg-dark dark:text-gray-400">
                {analysis.resolvedForkCount}/{analysis.forks.length} nhánh đối kháng đã chốt ·{' '}
                {analysis.harmonyPercent}% hài hòa
              </span>
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <Layers size={15} className="shrink-0 text-primary" />
              <h2 className="font-sans text-sm font-semibold text-ink dark:text-gray-100">
                ROOT · Cây Kiến Trúc &amp; Phân Giải Xung Đột (
                <code className="font-mono text-xs text-primary">
                  {projectName.trim() || 'my-agent-project'}
                </code>
                )
              </h2>
            </div>
            <p className="text-xs text-ink-muted">
              Mỗi nhánh rẽ (<code className="font-mono">⚖️ Fork</code>) gom các skill đối kháng nhau
              trong đồ thị <code className="font-mono">conflicts_with</code>. Chọn 1 phương án trên
              mỗi nhánh hoặc bật <strong>Khoá 0 Conflict</strong> để xuất bộ kiến trúc sạch nhất cho
              LLM.
            </p>
          </div>

          {/* Zero-Conflict Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {!isZeroConflict && (
              <button
                type="button"
                onClick={onOptimizeNow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-95"
              >
                <Zap size={13} />
                <span>Tự động cắt tỉa về 0 Conflict</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onToggleAutoZeroConflict(!autoZeroConflict)}
              title="Khi bật, bộ lọc tự động giải Tập độc lập trọng số cực đại (MWIS) để giữ 0 xung đột"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                autoZeroConflict
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                  : 'border-hairline bg-canvas/90 text-ink-body hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-300',
              )}
            >
              {autoZeroConflict ? <Lock size={13} /> : <Unlock size={13} />}
              <span>Khoá 0 Conflict: {autoZeroConflict ? 'BẬT' : 'TẮT'}</span>
            </button>
          </div>
        </div>

        {/* 1-Click Architecture Blueprints + Tree View Filter */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hairline/60 pt-2.5 dark:border-gray-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-0.5 inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <Sparkles size={11} className="text-primary" />
              <span>Kiến trúc mẫu:</span>
            </span>
            {presets.map((preset) => {
              const active = isPresetActive(preset)
              const isCleanBlueprint = preset.zeroConflict !== false
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.hint}
                  onClick={() => onApplyPreset(preset.id)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition',
                    active
                      ? 'border-primary bg-primary text-white shadow-sm'
                      : 'border-hairline bg-canvas/85 text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                  )}
                >
                  {isCleanBlueprint && (
                    <CheckCircle2
                      size={11}
                      className={cn(
                        'shrink-0',
                        active ? 'text-white' : 'text-emerald-600 dark:text-emerald-400',
                      )}
                    />
                  )}
                  <span>{preset.label}</span>
                </button>
              )
            })}
          </div>

          {/* Filter Mode Segmented Switch */}
          <div className="inline-flex flex-wrap sm:flex-nowrap rounded-lg border border-hairline bg-canvas/85 p-0.5 dark:border-gray-700 dark:bg-dark">
            {(
              [
                { id: 'all', label: 'Toàn bộ cây (5 tầng)' },
                { id: 'forks-only', label: `Nhánh đối kháng (${analysis.forks.length})` },
                {
                  id: 'conflicts-only',
                  label: `Đang đụng độ (${analysis.conflictedForkCount})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[11px] font-medium transition',
                  filterMode === tab.id
                    ? 'bg-primary text-white'
                    : 'text-ink-muted hover:text-ink dark:text-gray-400',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Active Conflict Edges Summary Strip */}
        {!isZeroConflict && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200">
            <span className="font-semibold">Đang đụng độ trực tiếp:</span>
            {analysis.activeEdges.map((edge) => (
              <span
                key={`${edge.a}::${edge.b}`}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-canvas/85 px-1.5 py-0.5 font-mono text-[10px] text-ink dark:bg-dark dark:text-gray-200"
              >
                <span>{edge.a}</span>
                <Zap size={10} className="text-amber-600 dark:text-amber-400" />
                <span>{edge.b}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Abstract Hierarchical Tree Body */}
      {visibleLayers.length === 0 ? (
        <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-500/40 bg-emerald-500/5 p-4 text-center">
          <CheckCircle2 size={22} className="text-emerald-600 dark:text-emerald-400" />
          <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            Kiến trúc hiện tại không có nhánh nào bị xung đột (0 Conflict)!
          </p>
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className="rounded-lg border border-hairline bg-canvas px-3 py-1 text-xs font-medium text-ink hover:border-primary/40 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            Xem toàn bộ cây kiến trúc
          </button>
        </div>
      ) : (
        <div className="ml-2.5 border-l-2 border-primary/30 pl-4 space-y-3 dark:border-primary/35">
          {visibleLayers.map((layer) => (
            <ArchLayerBranch
              key={layer.meta.id}
              layer={layer}
              filterMode={filterMode}
              expanded={expandedLayers.has(layer.meta.id)}
              safeExpanded={expandedSafeGroups.has(layer.meta.id)}
              onToggleLayer={() => toggleLayer(layer.meta.id)}
              onToggleSafeGroup={() => toggleSafeGroup(layer.meta.id)}
              onSelectForkMode={onSelectForkMode}
              onToggleForkCoexist={onToggleForkCoexist}
              onToggleSkillLeaf={onToggleSkillLeaf}
              onInspectSkill={onInspectSkill}
            />
          ))}
        </div>
      )}
    </div>
  )
}

function ArchLayerBranch({
  layer,
  filterMode,
  expanded,
  safeExpanded,
  onToggleLayer,
  onToggleSafeGroup,
  onSelectForkMode,
  onToggleForkCoexist,
  onToggleSkillLeaf,
  onInspectSkill,
}: {
  layer: AbstractArchLayerNode
  filterMode: TreeFilterMode
  expanded: boolean
  safeExpanded: boolean
  onToggleLayer: () => void
  onToggleSafeGroup: () => void
  onSelectForkMode: (fork: ConflictForkNode, targetSlugs: string[]) => void
  onToggleForkCoexist: (fork: ConflictForkNode) => void
  onToggleSkillLeaf: (skill: SkillItem, fork?: ConflictForkNode) => void
  onInspectSkill: (skill: SkillItem) => void
}) {
  const hasConflict = layer.activeConflictEdgeCount > 0
  const visibleForks =
    filterMode === 'conflicts-only'
      ? layer.forks.filter((f) => f.activeEdges.length > 0)
      : layer.forks
  const activeSafeCount = layer.safeLeaves.filter((l) => l.isActive).length

  return (
    <div className="relative">
      {/* Horizontal Tree Connector from Root Trunk */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -left-4 top-5 w-4 border-t-2 border-primary/30 dark:border-primary/35"
      />
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute -left-[21px] top-[15px] h-2.5 w-2.5 rounded-full border-2 border-canvas dark:border-dark-elevated',
          hasConflict ? 'bg-amber-500' : 'bg-emerald-500',
        )}
      />

      {/* Level 1 Layer Node Header */}
      <div className="overflow-hidden rounded-xl border border-hairline/80 bg-canvas/75 shadow-sm dark:border-gray-800 dark:bg-dark/65">
        <button
          type="button"
          onClick={onToggleLayer}
          className="flex w-full flex-wrap items-center justify-between gap-2 bg-canvas-card/85 px-3.5 py-2.5 text-left transition hover:bg-canvas-card dark:bg-dark-elevated/85 dark:hover:bg-dark-elevated"
        >
          <div className="flex min-w-0 items-center gap-2">
            {expanded ? (
              <ChevronDown size={15} className="shrink-0 text-ink-muted" />
            ) : (
              <ChevronRight size={15} className="shrink-0 text-ink-muted" />
            )}
            <span className="shrink-0 rounded-md bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary">
              {layer.meta.badge}
            </span>
            <div className="min-w-0">
              <div className="truncate text-xs sm:text-sm font-semibold text-ink dark:text-gray-100">
                {layer.meta.title}
              </div>
              <div className="hidden sm:block truncate text-[11px] text-ink-muted">
                {layer.meta.subtitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasConflict ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                <AlertTriangle size={11} />
                <span>{layer.activeConflictEdgeCount} xung đột</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                <Check size={11} />
                <span>0 xung đột</span>
              </span>
            )}
            <span className="rounded-full border border-hairline bg-canvas px-2 py-0.5 font-mono text-[10px] text-ink-muted dark:border-gray-700 dark:bg-dark">
              {layer.activeSkillCount}/{layer.totalSkillCount} skills
            </span>
          </div>
        </button>

        {/* Level 2 Children: Decision Forks + Safe Independent Leaf Cluster */}
        {expanded && (
          <div className="p-3 pt-2.5">
            <div className="ml-2.5 border-l-2 border-dashed border-hairline pl-4 space-y-2.5 dark:border-gray-700">
              {visibleForks.map((fork) => (
                <ConflictForkCard
                  key={fork.id}
                  fork={fork}
                  onSelectMode={(slugs) => onSelectForkMode(fork, slugs)}
                  onToggleCoexist={() => onToggleForkCoexist(fork)}
                  onToggleLeaf={(skill) => onToggleSkillLeaf(skill, fork)}
                  onInspectSkill={onInspectSkill}
                />
              ))}

              {/* Safe Conflict-Free Subtree (hidden when filtering to forks/conflicts only) */}
              {filterMode === 'all' && layer.safeLeaves.length > 0 && (
                <div className="relative rounded-xl border border-hairline/75 bg-canvas-card/55 p-2.5 dark:border-gray-800 dark:bg-dark-elevated/45">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -left-4 top-4 w-4 border-t-2 border-dashed border-hairline dark:border-gray-700"
                  />
                  <button
                    type="button"
                    onClick={onToggleSafeGroup}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="flex items-center gap-1.5 text-xs font-medium text-ink-body dark:text-gray-200">
                      {safeExpanded ? (
                        <ChevronDown size={13} className="text-ink-muted" />
                      ) : (
                        <ChevronRight size={13} className="text-ink-muted" />
                      )}
                      <CheckCircle2
                        size={13}
                        className="shrink-0 text-emerald-600 dark:text-emerald-400"
                      />
                      <span>
                        Nhánh bổ trợ độc lập (0 xung đột):{' '}
                        <strong>
                          {activeSafeCount}/{layer.safeLeaves.length}
                        </strong>{' '}
                        skills đang bật
                      </span>
                    </span>
                    <span className="text-[10px] font-medium text-primary hover:underline">
                      {safeExpanded ? 'Thu gọn' : 'Mở danh sách lá'}
                    </span>
                  </button>

                  {safeExpanded && (
                    <div className="mt-2 flex flex-wrap gap-1.5 border-t border-hairline/60 pt-2 dark:border-gray-800">
                      {layer.safeLeaves.map(({ skill, isActive }) => (
                        <div
                          key={skill.slug}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition',
                            isActive
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-ink dark:text-gray-100'
                              : 'border-hairline bg-canvas/60 text-ink-muted opacity-75 dark:border-gray-700 dark:bg-dark',
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => onToggleSkillLeaf(skill)}
                            title={skill.summary || skill.description}
                            className="inline-flex items-center gap-1 font-mono text-[11px]"
                          >
                            {isActive ? (
                              <Check
                                size={11}
                                className="shrink-0 text-emerald-600 dark:text-emerald-400"
                              />
                            ) : (
                              <Circle size={10} className="shrink-0 text-ink-muted" />
                            )}
                            <span>{skill.slug}</span>
                            {skill.stack && (
                              <span className="rounded bg-sky-500/15 px-1 py-0.2 text-[9px] text-sky-700 dark:text-sky-300">
                                {skill.stack}
                              </span>
                            )}
                            {skill.source === 'custom' && (
                              <span className="rounded bg-amber-500/15 px-1 py-0.2 text-[9px] text-amber-700 dark:text-amber-300">
                                custom
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            title="Xem SKILL.md"
                            onClick={() => onInspectSkill(skill)}
                            className="ml-0.5 rounded p-0.5 text-ink-muted hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
                          >
                            <FileText size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function ConflictForkCard({
  fork,
  onSelectMode,
  onToggleCoexist,
  onToggleLeaf,
  onInspectSkill,
}: {
  fork: ConflictForkNode
  onSelectMode: (targetSlugs: string[]) => void
  onToggleCoexist: () => void
  onToggleLeaf: (skill: SkillItem) => void
  onInspectSkill: (skill: SkillItem) => void
}) {
  const isConflicted = fork.activeEdges.length > 0
  const activeCount = fork.leaves.filter((l) => l.isActive).length
  const isInactive = activeCount === 0

  return (
    <div
      className={cn(
        'relative rounded-xl border p-3 transition',
        isConflicted
          ? 'border-amber-500/50 bg-amber-500/[0.06] dark:border-amber-500/40 dark:bg-amber-500/[0.08]'
          : isInactive
            ? 'border-hairline/70 bg-canvas/50 opacity-80 dark:border-gray-800 dark:bg-dark/40'
            : 'border-emerald-500/30 bg-canvas-card/75 dark:border-emerald-500/25 dark:bg-dark-elevated/60',
      )}
    >
      {/* Horizontal Branch Arm from Layer Trunk */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -left-4 top-5 w-4 border-t-2 border-dashed border-hairline dark:border-gray-700"
      />
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute -left-[21px] top-[15px] h-2.5 w-2.5 rounded-full border-2 border-canvas dark:border-dark',
          isConflicted ? 'bg-amber-500' : isInactive ? 'bg-gray-400' : 'bg-emerald-500',
        )}
      />

      {/* Fork Title & Topology */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <GitBranch
              size={13}
              className={cn(
                'shrink-0',
                isConflicted
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-primary',
              )}
            />
            <span className="text-xs font-semibold text-ink dark:text-gray-100">
              {fork.title}
            </span>
            <span className="rounded-md border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-muted dark:border-gray-700 dark:bg-dark">
              {fork.topologyLabel}
            </span>
            {isConflicted ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                <Zap size={10} />
                <span>{fork.activeEdges.length} xung đột đang bật</span>
              </span>
            ) : isInactive ? (
              <span className="rounded-full bg-canvas-strong px-2 py-0.5 font-mono text-[10px] text-ink-muted dark:bg-dark">
                Đang tắt (ngoài stack chọn)
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                <Check size={10} />
                <span>Đã phân giải (0 conflict)</span>
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-ink-muted">{fork.question}</p>
        </div>

        {/* Quick Architectural Mode Selector Pills */}
        <div className="flex flex-wrap items-center gap-1">
          {fork.modes.map((mode) => (
            <button
              key={mode.id}
              type="button"
              title={mode.hint}
              onClick={() => onSelectMode(mode.slugs)}
              className={cn(
                'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition',
                mode.isActiveExact && !isConflicted
                  ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                  : 'border-hairline bg-canvas/90 text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300',
              )}
            >
              {mode.isActiveExact && !isConflicted && <Check size={11} className="shrink-0" />}
              <span className="font-mono">{mode.label}</span>
            </button>
          ))}

          {activeCount > 0 && (
            <button
              type="button"
              title="Tắt toàn bộ nhánh này khỏi bản xuất"
              onClick={() => onSelectMode([])}
              className="rounded-lg border border-hairline bg-canvas/70 px-2 py-1 text-[10px] font-medium text-ink-muted transition hover:border-red-400/50 hover:text-error dark:border-gray-700 dark:bg-dark"
            >
              Tắt nhánh
            </button>
          )}

          <button
            type="button"
            title="Cho phép xuất cả các skill đối kháng ở nhánh này để route-skill.mjs tự lọc lúc chạy"
            onClick={onToggleCoexist}
            className={cn(
              'rounded-lg border px-2 py-1 text-[10px] font-medium transition',
              fork.allowCoexist || isConflicted
                ? 'border-amber-500/50 bg-amber-500/20 text-amber-800 dark:text-amber-300'
                : 'border-hairline bg-canvas/70 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-400',
            )}
          >
            Giữ song song
          </button>
        </div>
      </div>

      {/* Level 3: Competing Skill Leaves inside the Fork */}
      <div className="mt-2.5 ml-2 border-l border-hairline/90 pl-3 space-y-1.5 dark:border-gray-700">
        {fork.leaves.map((leaf) => {
          const { skill, isActive, roleHint, activeConflictNeighbors, allConflictNeighbors } = leaf
          const hasActiveCollision = activeConflictNeighbors.length > 0

          return (
            <div
              key={skill.slug}
              className={cn(
                'relative flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition',
                hasActiveCollision
                  ? 'border-amber-500/45 bg-amber-500/10 dark:border-amber-500/40 dark:bg-amber-500/10'
                  : isActive
                    ? 'border-emerald-500/35 bg-emerald-500/[0.08] dark:border-emerald-500/30 dark:bg-emerald-500/[0.1]'
                    : 'border-hairline/60 bg-canvas/55 text-ink-muted dark:border-gray-800 dark:bg-dark/45',
              )}
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -left-3 top-1/2 w-3 border-t border-hairline/90 dark:border-gray-700"
              />

              <button
                type="button"
                onClick={() => onToggleLeaf(skill)}
                className="flex min-w-0 flex-1 items-start gap-2 text-left"
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                    hasActiveCollision
                      ? 'border-amber-600 bg-amber-500 text-white'
                      : isActive
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-gray-400/70 bg-transparent',
                  )}
                >
                  {hasActiveCollision ? (
                    <Zap size={9} />
                  ) : isActive ? (
                    <Check size={10} />
                  ) : null}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'font-semibold',
                        isActive ? 'text-ink dark:text-gray-100' : 'text-ink-muted',
                      )}
                    >
                      {skill.name}
                    </span>
                    <code className="rounded bg-canvas-strong px-1.5 py-0.2 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                      {skill.slug}
                    </code>
                    {skill.profile && (
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.2 font-mono text-[10px] font-medium',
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
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">{roleHint}</p>
                </div>
              </button>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {hasActiveCollision ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-900 dark:text-amber-200">
                    <Zap size={10} />
                    <span>vs {activeConflictNeighbors.join(', ')}</span>
                  </span>
                ) : (
                  <span className="hidden sm:inline-flex items-center rounded-md bg-canvas-strong/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted dark:bg-dark-elevated">
                    đối lập: {allConflictNeighbors.join(', ')}
                  </span>
                )}

                <button
                  type="button"
                  title="Đọc nội dung SKILL.md"
                  onClick={() => onInspectSkill(skill)}
                  className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[10px] font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                >
                  <FileText size={11} />
                  <span>SKILL.md</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
