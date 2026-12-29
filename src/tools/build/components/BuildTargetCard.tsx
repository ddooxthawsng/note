import { memo, useMemo, useState } from 'react'
import {
  ChevronUp,
  Code2,
  Copy,
  FileSearch,
  FolderCheck,
  FolderX,
  Loader2,
  Minus,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Rocket,
  Settings2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import { FloatingPopover } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { incrementNumericString } from '../buildNoteParser'
import {
  buildStepsForSchemaCombo,
  buildStepsForSchemaEnv,
  type BuildConfigType,
  type BuildTemplateSchema,
  type TemplateComboBuild,
  type TemplateProject,
} from '../buildTemplateSchema'
import { CONFIG_TYPE_META, ENV_COLOR_STYLES } from '../buildEnvColors'
import type { K8sDriftItem } from '../k8sVersionCheck'

export interface PlannedVarInfo {
  key: string
  prefix: string
  currentValue: string
  buildValue: string
  savedValue: string
  isNumeric: boolean
}

interface BuildTargetCardProps {
  schema: BuildTemplateSchema
  project: TemplateProject
  effectiveRelPath: string
  resolvedCwd?: string
  overrideValue: string
  pathCheck?: { fullPath: string; exists: boolean }
  isRunning: boolean
  isQueued?: boolean
  agentConnected: boolean
  density?: 'compact' | 'full'
  compactColumns?: boolean
  liveBuilders?: Array<{ envId: string; machineName?: string; userName?: string; versionValue?: string }>
  plannedVarsMap: Record<string, PlannedVarInfo>
  resolvedBuildVars: Record<string, string>
  configType?: BuildConfigType
  tabLabel?: string
  k8sDriftByEnv?: Record<string, K8sDriftItem>
  deployingK8sKeys?: Set<string>
  onDeployK8sImage?: (item: K8sDriftItem) => void
  onViewPodLogs?: (params: { envId: string; namespace?: string; workload?: string }) => void
  onRevertPendingBuild?: (project: TemplateProject, envId: string, varKey: string) => void
  onChangeVarOverride: (key: string, nextValue: string) => void
  onSavePathOverride: (projectId: string, nextPath: string) => void
  onRunEnv: (project: TemplateProject, envId: string) => void
  onRunCombo: (project: TemplateProject, combo: TemplateComboBuild) => void
  onCopyText: (text: string, label: string) => void
  onEditProject?: (project: TemplateProject) => void
  onDeleteProject?: (project: TemplateProject) => void
}

const MENU_ITEM_CLS =
  'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:pointer-events-none disabled:opacity-45 dark:text-gray-200 dark:hover:bg-dark dark:hover:text-white'

function BuildTargetCardInner({
  schema,
  project,
  effectiveRelPath,
  resolvedCwd,
  overrideValue,
  pathCheck,
  isRunning,
  isQueued = false,
  agentConnected,
  density = 'full',
  compactColumns = false,
  liveBuilders,
  plannedVarsMap,
  resolvedBuildVars,
  configType = 'docker-build',
  tabLabel,
  k8sDriftByEnv,
  deployingK8sKeys,
  onDeployK8sImage,
  onViewPodLogs,
  onRevertPendingBuild,
  onChangeVarOverride,
  onSavePathOverride,
  onRunEnv,
  onRunCombo,
  onCopyText,
  onEditProject,
  onDeleteProject,
}: BuildTargetCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [editingPath, setEditingPath] = useState(false)
  const [pathDraft, setPathDraft] = useState(overrideValue || project.relativePath)
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; align: 'start' | 'end' } | null>(null)

  const envMap = useMemo(
    () => new Map(schema.environments.map((e) => [e.id, e])),
    [schema.environments],
  )
  const hasMultiTagCombo = project.combos.some((c) => c.mode === 'custom-steps' && c.steps.length > 0)

  const primaryCombo = project.combos[0] ?? null
  const primaryEnv = !primaryCombo ? (project.envs[0] ?? null) : null
  const primaryEnvMeta = primaryEnv ? envMap.get(primaryEnv.envId) : undefined
  const primaryDisabled =
    !agentConnected ||
    isRunning ||
    isQueued ||
    (!primaryCombo && (!primaryEnv || primaryEnv.commands.length === 0))

  const primaryLabel = primaryCombo
    ? primaryCombo.label
    : primaryEnv
      ? configType === 'script-runner'
        ? `Chạy ${primaryEnvMeta?.label || primaryEnv.envId}`
        : primaryEnvMeta
          ? `Build ${primaryEnvMeta.label}`
          : `Run ${primaryEnv.envId}`
      : 'Chưa có lệnh'

  const secondaryEnvs = primaryCombo ? project.envs : project.envs.slice(1)
  const secondaryCombos = primaryCombo ? project.combos.slice(1) : []

  const deployableDrifts = useMemo(() => {
    if (!onDeployK8sImage) return []
    return project.envs
      .map((pe) => k8sDriftByEnv?.[pe.envId])
      .filter(
        (d): d is K8sDriftItem =>
          Boolean(
            d &&
              (d.status === 'template-ahead' || d.status === 'pending-deploy') &&
              d.workload &&
              d.targetImage,
          ),
      )
  }, [k8sDriftByEnv, onDeployK8sImage, project.envs])

  const loggableDrifts = useMemo(() => {
    if (!onViewPodLogs) return []
    return project.envs
      .map((pe) => k8sDriftByEnv?.[pe.envId])
      .filter((d): d is K8sDriftItem => Boolean(d && d.workload))
  }, [k8sDriftByEnv, onViewPodLogs, project.envs])

  const revertableEnvs = useMemo(() => {
    if (!onRevertPendingBuild) return []
    return project.envs
      .map((pe) => ({ pe, drift: k8sDriftByEnv?.[pe.envId] }))
      .filter(
        (item): item is { pe: (typeof project.envs)[number]; drift: K8sDriftItem } =>
          Boolean(item.pe.versionVarKey && item.drift && item.drift.status === 'pending-deploy'),
      )
  }, [k8sDriftByEnv, onRevertPendingBuild, project.envs])

  const copyPathValue = resolvedCwd || effectiveRelPath

  function handleCommitPath() {
    onSavePathOverride(project.id, pathDraft)
    setEditingPath(false)
  }

  function handleRunPrimary() {
    if (primaryDisabled) return
    if (primaryCombo) onRunCombo(project, primaryCombo)
    else if (primaryEnv) onRunEnv(project, primaryEnv.envId)
  }

  function handleContextMenu(e: React.MouseEvent<HTMLElement>) {
    const target = e.target as HTMLElement | null
    if (target?.closest('input, textarea')) return
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY, align: 'start' })
  }

  function handleOpenMoreMenu(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    setCtxMenu({ x: rect.right, y: rect.bottom + 4, align: 'end' })
  }

  const hasSecondaryBuilds = secondaryEnvs.length > 0 || secondaryCombos.length > 0
  const hasK8sAttention = deployableDrifts.length > 0

  return (
    <>
      <article
        onContextMenu={handleContextMenu}
        className={cn(
          'flex flex-col rounded-xl border border-hairline/80 bg-canvas-card/85 shadow-sm backdrop-blur-xl transition hover:border-primary/40 dark:border-gray-800/80 dark:bg-dark-elevated/85',
          density === 'compact' ? 'gap-1.5 p-2.5' : 'gap-2 p-3',
        )}
      >
        {/* Live concurrent builders banner */}
        {liveBuilders && liveBuilders.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-sky-500/30 bg-canvas px-2 py-1 text-[10px] font-medium text-ink-body dark:bg-dark dark:text-gray-200">
            <Loader2 size={10} className="shrink-0 animate-spin text-sky-500" />
            {liveBuilders.map((b, i) => (
              <span key={`${b.envId}-${i}`}>
                {b.machineName || b.userName || 'Máy khác'} đang build {b.envId.toUpperCase()}
                {b.versionValue ? ` (${b.versionValue})` : ''}…
              </span>
            ))}
          </div>
        )}

        {/* Compact Single-row Header + Path */}
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-300"
                title={tabLabel ? `Tab: ${tabLabel} (${CONFIG_TYPE_META[configType].label})` : CONFIG_TYPE_META[configType].label}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    configType === 'docker-build'
                      ? project.kind === 'fe'
                        ? 'bg-sky-500'
                        : project.kind === 'be'
                          ? 'bg-purple-500'
                          : project.kind === 'mobile'
                            ? 'bg-rose-500'
                            : project.kind === 'infra'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                      : configType === 'script-runner'
                        ? 'bg-emerald-500'
                        : configType === 'one-time-setup'
                          ? 'bg-amber-500'
                          : 'bg-purple-500',
                  )}
                />
                {configType === 'docker-build' ? project.kind.toUpperCase() : CONFIG_TYPE_META[configType].shortLabel}
              </span>
              <h2 className="truncate font-sans text-sm font-semibold text-ink dark:text-gray-100">
                {project.name}
              </h2>
              {project.group && (
                <span className="shrink-0 rounded-full border border-hairline/70 bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark">
                  {project.group}
                </span>
              )}
              {hasMultiTagCombo && (
                <span
                  className="hidden shrink-0 rounded-full border border-hairline/70 bg-canvas px-1.5 py-0.5 text-[9px] font-medium text-ink-muted xl:inline-flex dark:border-gray-700 dark:bg-dark"
                  title="Combo build chạy lệnh gộp / multi-tag"
                >
                  Multi-tag
                </span>
              )}
              {isRunning && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-canvas px-1.5 py-0.5 text-[9px] font-semibold text-ink dark:bg-dark dark:text-gray-100">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  Đang chạy
                </span>
              )}
              {!isRunning && isQueued && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-500/35 bg-canvas px-1.5 py-0.5 text-[9px] font-semibold text-ink dark:bg-dark dark:text-gray-100">
                  <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                  Chờ hàng đợi
                </span>
              )}
            </div>

            {!editingPath && (
              <div className="flex max-w-[42%] shrink-0 items-center gap-1 text-[10px] text-ink-muted">
                {pathCheck ? (
                  pathCheck.exists ? (
                    <FolderCheck size={12} className="shrink-0 text-emerald-500" />
                  ) : (
                    <FolderX size={12} className="shrink-0 text-red-500" />
                  )
                ) : null}
                <code
                  className="truncate font-mono"
                  title={resolvedCwd ? `Thư mục terminal chạy lệnh (cwd): ${resolvedCwd}` : effectiveRelPath || '(Workspace Root)'}
                >
                  {effectiveRelPath || '(Root)'}
                </code>
              </div>
            )}
          </div>

          {editingPath && (
            <div className="mt-1.5 flex items-center gap-1">
              <input
                type="text"
                autoFocus
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCommitPath()
                  if (e.key === 'Escape') setEditingPath(false)
                }}
                placeholder={project.relativePath || 'Đường dẫn thư mục chạy'}
                className="min-w-0 flex-1 rounded-md border border-primary/50 bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink outline-none dark:bg-dark dark:text-gray-100"
              />
              <button
                type="button"
                onClick={handleCommitPath}
                className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-primary-hover"
              >
                Lưu
              </button>
              <button
                type="button"
                onClick={() => setEditingPath(false)}
                className="rounded p-0.5 text-ink-muted hover:text-ink"
              >
                <X size={12} />
              </button>
            </div>
          )}
        </div>

        {/* Dynamic Environment Version Pills (calm neutral + semantic dot) */}
        {density === 'full' && project.envs.some((pe) => pe.versionVarKey && plannedVarsMap[pe.versionVarKey]) && (
          <div className={cn('grid gap-1.5', compactColumns ? 'grid-cols-1' : 'sm:grid-cols-2')}>
            {project.envs.map((pe) => {
              if (!pe.versionVarKey) return null
              const info = plannedVarsMap[pe.versionVarKey]
              if (!info) return null
              const envMeta = envMap.get(pe.envId)
              const dotClass = ENV_COLOR_STYLES[envMeta?.color ?? 'sky'].dot
              const drift = k8sDriftByEnv?.[pe.envId]
              return (
                <div
                  key={pe.envId}
                  className="flex items-center justify-between gap-1.5 rounded-lg border border-hairline bg-canvas px-2 py-1 dark:border-gray-700/80 dark:bg-dark"
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="inline-flex shrink-0 items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-ink-muted">
                      <span className={cn('h-1.5 w-1.5 rounded-full', dotClass)} />
                      {envMeta?.label || pe.envId}
                    </span>
                    <div className="flex min-w-0 items-center gap-1 font-mono text-[11px]">
                      <span className="truncate text-ink-muted">
                        {info.prefix}
                        {info.currentValue}
                      </span>
                      {info.isNumeric && info.buildValue !== info.currentValue && (
                        <>
                          <span className="text-ink-muted">→</span>
                          <span className="shrink-0 font-bold text-ink dark:text-gray-100">
                            {info.prefix}
                            {info.buildValue}
                          </span>
                        </>
                      )}
                      {drift && (
                        <span
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-hairline/70 bg-canvas-soft px-1 py-0.5 text-[9px] font-medium text-ink-body dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-300"
                          title={
                            drift.status === 'match'
                              ? `K8s khớp: ${drift.k8sImage || drift.k8sTag || ''}`
                              : drift.status === 'k8s-ahead'
                                ? `K8s mới hơn template: ${drift.k8sImage || drift.k8sTag || ''}`
                                : drift.status === 'pending-deploy'
                                  ? `Vừa build ${drift.pendingDeployTag || drift.templateFullTag} — K8s đang chạy ${drift.k8sTag || '?'}. Mở menu ⋯ để Đẩy K8s.`
                                  : drift.status === 'template-ahead'
                                    ? `Cảnh báo revert! Template cao hơn K8s: ${drift.k8sImage || drift.k8sTag || ''}`
                                    : drift.status === 'diff'
                                      ? `K8s khác định dạng: ${drift.k8sImage || drift.k8sTag || ''}`
                                      : 'Không tìm thấy image khớp trên K8s/YAML đã quét'
                          }
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 rounded-full',
                              drift.status === 'match'
                                ? 'bg-emerald-500'
                                : drift.status === 'k8s-ahead'
                                  ? 'bg-sky-500'
                                  : drift.status === 'pending-deploy' || drift.status === 'template-ahead'
                                    ? 'bg-amber-500'
                                    : drift.status === 'diff'
                                      ? 'bg-purple-500'
                                      : 'bg-ink-muted/50',
                            )}
                          />
                          {drift.status === 'match'
                            ? 'K8s ✓'
                            : drift.status === 'k8s-ahead'
                              ? `:${drift.k8sTag} ↑`
                              : drift.status === 'pending-deploy'
                                ? 'Chờ deploy'
                                : drift.status === 'template-ahead'
                                  ? `:${drift.k8sTag} ⚠`
                                  : drift.status === 'diff'
                                    ? `:${drift.k8sTag || '?'}`
                                    : 'K8s ?'}
                        </span>
                      )}
                    </div>
                  </div>
                  {info.isNumeric && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          const next = incrementNumericString(info.buildValue, -1)
                          if (next !== null) onChangeVarOverride(info.key, next)
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-hairline bg-canvas-soft text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark-elevated dark:hover:text-gray-100"
                        title="Giảm tag build"
                      >
                        <Minus size={10} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = incrementNumericString(info.buildValue, 1)
                          if (next !== null) onChangeVarOverride(info.key, next)
                        }}
                        className="inline-flex h-5 w-5 items-center justify-center rounded border border-hairline bg-canvas-soft text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark-elevated dark:hover:text-gray-100"
                        title="Tăng tag build"
                      >
                        <Plus size={10} />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Single Primary Build CTA + Subtle "⋯" Trigger */}
        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            disabled={primaryDisabled}
            onClick={handleRunPrimary}
            className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[32px]"
          >
            <Play size={12} />
            <span className="truncate">{primaryLabel}</span>
          </button>

          <button
            type="button"
            onClick={handleOpenMoreMenu}
            aria-label={`Tác vụ cho ${project.name}`}
            title="Thêm tác vụ (chuột phải trên card để mở nhanh)"
            className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink sm:h-8 sm:w-8 dark:border-gray-700 dark:bg-dark dark:hover:text-gray-100"
          >
            <MoreHorizontal size={15} />
            {hasK8sAttention && (
              <span
                className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500"
                title="Có image sẵn sàng đẩy K8s"
              />
            )}
          </button>
        </div>

        {/* Individual Build Buttons (nút cài lẻ) */}
        {(secondaryEnvs.some((pe) => pe.commands.length > 0) || secondaryCombos.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {secondaryEnvs
              .filter((pe) => pe.commands.length > 0)
              .map((pe) => {
                const envMeta = envMap.get(pe.envId)
                const envLabel = envMeta?.label || pe.envId
                return (
                  <button
                    key={`quick-env-${pe.envId}`}
                    type="button"
                    disabled={!agentConnected || isRunning || isQueued}
                    onClick={() => onRunEnv(project, pe.envId)}
                    title={configType === 'script-runner' ? `Chạy ${envLabel}` : `Build ${envLabel}`}
                    className="inline-flex min-w-[68px] flex-1 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink-body transition hover:border-primary/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200 dark:hover:text-gray-100"
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        ENV_COLOR_STYLES[envMeta?.color ?? 'sky'].dot,
                      )}
                    />
                    <Play size={10} className="shrink-0 text-ink-muted" />
                    <span className="truncate">{envLabel}</span>
                  </button>
                )
              })}
            {secondaryCombos.map((combo) => (
              <button
                key={`quick-combo-${combo.id}`}
                type="button"
                disabled={!agentConnected || isRunning || isQueued}
                onClick={() => onRunCombo(project, combo)}
                title={combo.label}
                className="inline-flex min-w-[68px] flex-1 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] font-medium text-ink-body transition hover:border-primary/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200 dark:hover:text-gray-100"
              >
                <Play size={10} className="shrink-0 text-ink-muted" />
                <span className="truncate">{combo.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Expandable Command Preview (toggled from menu) */}
        {expanded && (
          <div className="space-y-2 rounded-xl border border-hairline bg-canvas p-2.5 text-[11px] dark:border-gray-800 dark:bg-dark">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Xem trước lệnh
              </span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="inline-flex items-center gap-0.5 text-[10px] font-medium text-ink-muted hover:text-ink dark:hover:text-gray-100"
              >
                <ChevronUp size={12} />
                <span>Ẩn lệnh</span>
              </button>
            </div>
            {resolvedCwd && (
              <div className="flex items-center gap-1.5 rounded-lg bg-canvas-soft/80 px-2 py-1 font-mono text-[10px] text-ink-muted dark:bg-dark-elevated">
                <span className="font-bold uppercase text-primary">cwd:</span>
                <span className="truncate text-ink dark:text-gray-200" title={resolvedCwd}>
                  {resolvedCwd}
                </span>
              </div>
            )}
            {project.envs.map((pe) => {
              const envMeta = envMap.get(pe.envId)
              const steps = buildStepsForSchemaEnv(schema, project, pe.envId, resolvedBuildVars)
              if (steps.length === 0) return null
              return (
                <div key={pe.envId}>
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    {envMeta?.label || pe.envId}
                  </p>
                  <pre className="overflow-x-auto rounded bg-canvas-soft p-2 font-mono text-[11px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                    {steps.map((s) => s.command).join('\n')}
                  </pre>
                </div>
              )
            })}
            {project.combos.map((combo) => {
              const steps = buildStepsForSchemaCombo(schema, project, combo, resolvedBuildVars)
              if (steps.length === 0) return null
              return (
                <div key={combo.id}>
                  <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    {combo.label}
                  </p>
                  <pre className="overflow-x-auto rounded bg-canvas-soft p-2 font-mono text-[11px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                    {steps.map((s) => s.command).join('\n')}
                  </pre>
                </div>
              )
            })}
          </div>
        )}
      </article>

      {/* Right-click & "⋯" Card Context Menu */}
      <FloatingPopover
        open={Boolean(ctxMenu)}
        onOpenChange={(open) => {
          if (!open) setCtxMenu(null)
        }}
        point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
        align={ctxMenu?.align ?? 'start'}
        className="w-60 select-none p-1.5"
        modal={false}
      >
        <div className="flex flex-col gap-0.5 text-xs">
          {/* Primary Build */}
          <button
            type="button"
            disabled={primaryDisabled}
            onClick={() => {
              setCtxMenu(null)
              handleRunPrimary()
            }}
            className={MENU_ITEM_CLS}
          >
            <Play size={13} className="shrink-0 text-primary" />
            <span className="truncate font-semibold">Build ngay ({primaryLabel})</span>
          </button>

          {/* Secondary Envs & Combos */}
          {hasSecondaryBuilds && (
            <>
              {secondaryEnvs.map((pe) => {
                const envMeta = envMap.get(pe.envId)
                const label =
                  configType === 'script-runner'
                    ? `Chạy ${envMeta?.label || pe.envId}`
                    : envMeta
                      ? `Build ${envMeta.label}`
                      : `Run ${pe.envId}`
                return (
                  <button
                    key={`run-env-${pe.envId}`}
                    type="button"
                    disabled={!agentConnected || isRunning || isQueued || pe.commands.length === 0}
                    onClick={() => {
                      setCtxMenu(null)
                      onRunEnv(project, pe.envId)
                    }}
                    className={MENU_ITEM_CLS}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        ENV_COLOR_STYLES[envMeta?.color ?? 'sky'].dot,
                      )}
                    />
                    <span className="truncate">{label}</span>
                  </button>
                )
              })}
              {secondaryCombos.map((combo) => (
                <button
                  key={`run-combo-${combo.id}`}
                  type="button"
                  disabled={!agentConnected || isRunning || isQueued}
                  onClick={() => {
                    setCtxMenu(null)
                    onRunCombo(project, combo)
                  }}
                  className={MENU_ITEM_CLS}
                >
                  <Play size={12} className="shrink-0 text-ink-muted" />
                  <span className="truncate">{combo.label}</span>
                </button>
              ))}
            </>
          )}

          {/* K8s Deploy / Revert / Pod Logs */}
          {(deployableDrifts.length > 0 || revertableEnvs.length > 0 || loggableDrifts.length > 0) && (
            <>
              <div className="my-1 h-px bg-hairline/70 dark:bg-gray-800" />
              {deployableDrifts.map((drift) => {
                const key = `${drift.projectId}::${drift.envId}::${drift.varKey}`
                const busy = Boolean(deployingK8sKeys?.has(key))
                return (
                  <button
                    key={`ctx-deploy-${drift.envId}`}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setCtxMenu(null)
                      onDeployK8sImage?.(drift)
                    }}
                    className={MENU_ITEM_CLS}
                  >
                    {busy ? (
                      <Loader2 size={13} className="shrink-0 animate-spin text-emerald-500" />
                    ) : (
                      <Rocket size={13} className="shrink-0 text-emerald-500" />
                    )}
                    <span className="truncate">Đẩy K8s {drift.envLabel}</span>
                  </button>
                )
              })}
              {revertableEnvs.map(({ pe, drift }) => (
                <button
                  key={`ctx-revert-${pe.envId}`}
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onRevertPendingBuild?.(project, pe.envId, pe.versionVarKey!)
                  }}
                  className={MENU_ITEM_CLS}
                >
                  <Undo2 size={13} className="shrink-0 text-amber-500" />
                  <span className="truncate">Hoàn tác {drift.envLabel}</span>
                </button>
              ))}
              {loggableDrifts.map((drift) => (
                <button
                  key={`ctx-logs-${drift.envId}`}
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onViewPodLogs?.({
                      envId: drift.envId,
                      namespace: drift.namespace,
                      workload: drift.workload,
                    })
                  }}
                  className={MENU_ITEM_CLS}
                >
                  <FileSearch size={13} className="shrink-0 text-sky-500" />
                  <span className="truncate">Xem Logs Pod ({drift.envLabel})</span>
                </button>
              ))}
            </>
          )}

          {/* Command Preview & Copy */}
          <div className="my-1 h-px bg-hairline/70 dark:bg-gray-800" />
          <button
            type="button"
            onClick={() => {
              setCtxMenu(null)
              setExpanded((v) => !v)
            }}
            className={MENU_ITEM_CLS}
          >
            <Code2 size={13} className="shrink-0 text-ink-muted" />
            <span>{expanded ? 'Ẩn lệnh' : 'Xem lệnh'}</span>
          </button>

          {project.envs.map((pe) => {
            const envMeta = envMap.get(pe.envId)
            const steps = buildStepsForSchemaEnv(schema, project, pe.envId, resolvedBuildVars)
            if (steps.length === 0) return null
            const label = envMeta?.label || pe.envId
            return (
              <button
                key={`ctx-copy-env-${pe.envId}`}
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  onCopyText(steps.map((s) => s.command).join('\n'), `${project.name} ${label}`)
                }}
                className={MENU_ITEM_CLS}
              >
                <Copy size={12} className="shrink-0 text-ink-muted" />
                <span className="truncate">Copy lệnh {label}</span>
              </button>
            )
          })}
          {project.combos.map((combo) => {
            const steps = buildStepsForSchemaCombo(schema, project, combo, resolvedBuildVars)
            if (steps.length === 0) return null
            return (
              <button
                key={`ctx-copy-combo-${combo.id}`}
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  onCopyText(steps.map((s) => s.command).join('\n'), `${project.name} ${combo.label}`)
                }}
                className={MENU_ITEM_CLS}
              >
                <Copy size={12} className="shrink-0 text-ink-muted" />
                <span className="truncate">Copy lệnh {combo.label}</span>
              </button>
            )
          })}

          {/* Path & Service Config Actions */}
          <div className="my-1 h-px bg-hairline/70 dark:bg-gray-800" />
          {copyPathValue && (
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                onCopyText(copyPathValue, 'đường dẫn thư mục')
              }}
              className={MENU_ITEM_CLS}
            >
              <Copy size={13} className="shrink-0 text-ink-muted" />
              <span className="truncate">Copy đường dẫn thư mục</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setCtxMenu(null)
              setPathDraft(overrideValue || project.relativePath)
              setEditingPath(true)
            }}
            className={MENU_ITEM_CLS}
          >
            <Pencil size={13} className="shrink-0 text-ink-muted" />
            <span>Ghi đè đường dẫn</span>
          </button>
          {onEditProject && (
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                onEditProject(project)
              }}
              className={MENU_ITEM_CLS}
            >
              <Settings2 size={13} className="shrink-0 text-ink-muted" />
              <span>Sửa cấu hình service</span>
            </button>
          )}
          {onDeleteProject && (
            <>
              <div className="my-1 h-px bg-hairline/70 dark:bg-gray-800" />
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  onDeleteProject(project)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-error transition hover:bg-error/10"
              >
                <Trash2 size={13} className="shrink-0" />
                <span>Xoá service</span>
              </button>
            </>
          )}
        </div>
      </FloatingPopover>
    </>
  )
}

const BuildTargetCard = memo(BuildTargetCardInner)
export default BuildTargetCard
