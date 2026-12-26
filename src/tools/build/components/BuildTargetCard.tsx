import { memo, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Copy,
  FileSearch,
  FolderCheck,
  FolderX,
  Loader2,
  Minus,
  Pencil,
  Play,
  Plus,
  Rocket,
  Undo2,
  X,
} from 'lucide-react'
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
import { CONFIG_TYPE_META, ENV_COLOR_STYLES, PROJECT_KIND_BADGE } from '../buildEnvColors'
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
}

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
}: BuildTargetCardProps) {
  const [expanded, setExpanded] = useState(false)
  const [editingPath, setEditingPath] = useState(false)
  const [pathDraft, setPathDraft] = useState(overrideValue || project.relativePath)

  const envMap = useMemo(
    () => new Map(schema.environments.map((e) => [e.id, e])),
    [schema.environments],
  )
  const hasMultiTagCombo = project.combos.some((c) => c.mode === 'custom-steps' && c.steps.length > 0)

  function handleCommitPath() {
    onSavePathOverride(project.id, pathDraft)
    setEditingPath(false)
  }

  return (
    <article
      className={cn(
        'flex flex-col rounded-xl border border-hairline/80 bg-canvas-card/85 shadow-sm backdrop-blur-xl transition hover:border-primary/40 dark:border-gray-800/80 dark:bg-dark-elevated/85',
        density === 'compact' ? 'gap-1.5 p-2.5' : 'gap-2 p-3',
      )}
    >
      {/* Live concurrent builders banner */}
      {liveBuilders && liveBuilders.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-sky-500/10 px-2 py-1 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
          <Loader2 size={10} className="animate-spin shrink-0" />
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
              className={cn(
                'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                configType === 'docker-build'
                  ? PROJECT_KIND_BADGE[project.kind]
                  : CONFIG_TYPE_META[configType].badge,
              )}
              title={tabLabel ? `Tab: ${tabLabel} (${CONFIG_TYPE_META[configType].label})` : CONFIG_TYPE_META[configType].label}
            >
              {configType === 'docker-build' ? project.kind.toUpperCase() : CONFIG_TYPE_META[configType].shortLabel}
            </span>
            <h2 className="truncate font-sans text-sm font-semibold text-ink dark:text-gray-100">
              {project.name}
            </h2>
            {project.group && (
              <span className="shrink-0 rounded-full bg-canvas-soft px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted dark:bg-dark">
                {project.group}
              </span>
            )}
            {hasMultiTagCombo && (
              <span
                className="hidden shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-semibold text-primary xl:inline-flex"
                title="Combo build chạy lệnh gộp / multi-tag"
              >
                Multi-tag
              </span>
            )}
            {isRunning && (
              <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-700 dark:text-amber-300">
                Đang chạy
              </span>
            )}
            {!isRunning && isQueued && (
              <span className="shrink-0 rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-700 dark:text-sky-300">
                Chờ hàng đợi
              </span>
            )}
          </div>

          {!editingPath && (
            <div className="flex max-w-[44%] shrink-0 items-center gap-1 text-[10px] text-ink-muted">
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
              <button
                type="button"
                onClick={() => {
                  setPathDraft(overrideValue || project.relativePath)
                  setEditingPath(true)
                }}
                className="shrink-0 rounded p-0.5 text-ink-muted hover:text-primary"
                title="Ghi đè đường dẫn thư mục trên profile này"
              >
                <Pencil size={10} />
              </button>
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
              className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-white"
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

      {/* Dynamic Environment Version Pills (Single-line compact) */}
      {density === 'full' && project.envs.some((pe) => pe.versionVarKey && plannedVarsMap[pe.versionVarKey]) && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {onRevertPendingBuild &&
            project.envs.map((pe) => {
              const drift = k8sDriftByEnv?.[pe.envId]
              if (!drift || drift.status !== 'pending-deploy' || !pe.versionVarKey) return null
              return (
                <button
                  key={`revert-${pe.envId}`}
                  type="button"
                  onClick={() => onRevertPendingBuild(project, pe.envId, pe.versionVarKey!)}
                  className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
                  title={`Huỷ & hoàn tác version ${drift.envLabel} về bản trước đó`}
                >
                  <Undo2 size={9} />
                  <span>Hoàn tác {drift.envLabel}</span>
                </button>
              )
            })}
          {project.envs.map((pe) => {
            if (!pe.versionVarKey) return null
            const info = plannedVarsMap[pe.versionVarKey]
            if (!info) return null
            const envMeta = envMap.get(pe.envId)
            const styles = ENV_COLOR_STYLES[envMeta?.color ?? 'sky']
            return (
              <div
                key={pe.envId}
                className={cn('flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1', styles.pill)}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={cn(
                      'shrink-0 rounded px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider',
                      styles.badge,
                    )}
                  >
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
                    {(() => {
                      const drift = k8sDriftByEnv?.[pe.envId]
                      if (!drift) return null
                      if (drift.status === 'match') {
                        return (
                          <span
                            className="shrink-0 rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300"
                            title={`K8s khớp: ${drift.k8sImage || drift.k8sTag || ''}`}
                          >
                            K8s ✓
                          </span>
                        )
                      }
                      if (drift.status === 'k8s-ahead') {
                        return (
                          <span
                            className="shrink-0 rounded bg-sky-500/15 px-1 py-0.5 text-[9px] font-semibold text-sky-700 dark:text-sky-300"
                            title={`K8s mới hơn template: ${drift.k8sImage || drift.k8sTag || ''}`}
                          >
                            K8s :{drift.k8sTag} ↑
                          </span>
                        )
                      }
                      if (drift.status === 'pending-deploy') {
                        return (
                          <span
                            className="shrink-0 rounded bg-teal-500/20 px-1 py-0.5 text-[9px] font-semibold text-teal-800 dark:text-teal-200"
                            title={`Vừa build ${drift.pendingDeployTag || drift.templateFullTag} — K8s đang chạy ${drift.k8sTag || '?'}. Bấm "Update K8s" để triển khai!`}
                          >
                            Chờ deploy
                          </span>
                        )
                      }
                      if (drift.status === 'template-ahead') {
                        return (
                          <span
                            className="shrink-0 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold text-amber-800 dark:text-amber-200"
                            title={`Cảnh báo revert! Template cao hơn K8s: ${drift.k8sImage || drift.k8sTag || ''}`}
                          >
                            K8s :{drift.k8sTag} ⚠
                          </span>
                        )
                      }
                      if (drift.status === 'diff') {
                        return (
                          <span
                            className="shrink-0 rounded bg-purple-500/15 px-1 py-0.5 text-[9px] font-semibold text-purple-700 dark:text-purple-300"
                            title={`K8s khác định dạng: ${drift.k8sImage || drift.k8sTag || ''}`}
                          >
                            K8s :{drift.k8sTag || '?'}
                          </span>
                        )
                      }
                      return (
                        <span
                          className="shrink-0 rounded bg-canvas-soft px-1 py-0.5 text-[9px] font-medium text-ink-muted dark:bg-dark"
                          title="Không tìm thấy image khớp trên K8s/YAML đã quét"
                        >
                          K8s ?
                        </span>
                      )
                    })()}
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
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-hairline bg-canvas text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark"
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
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-hairline bg-canvas text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark"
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

      {/* Action Buttons (Dynamic Environments + Combos) */}
      <div className="flex flex-wrap gap-1.5">
        {project.envs.map((pe) => {
          const envMeta = envMap.get(pe.envId)
          const styles = ENV_COLOR_STYLES[envMeta?.color ?? 'sky']
          return (
            <button
              key={pe.envId}
              type="button"
              disabled={!agentConnected || isRunning || isQueued || pe.commands.length === 0}
              onClick={() => onRunEnv(project, pe.envId)}
              className={cn(
                'inline-flex min-h-[36px] flex-1 min-w-[92px] items-center justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-0',
                styles.button,
              )}
            >
              <Play size={11} />
              <span className="truncate">
                {configType === 'script-runner'
                  ? `Chạy ${envMeta?.label || pe.envId}`
                  : envMeta
                    ? `Build ${envMeta.label}`
                    : `Run ${pe.envId}`}
              </span>
            </button>
          )
        })}
        {project.combos.map((combo) => (
          <button
            key={combo.id}
            type="button"
            disabled={!agentConnected || isRunning || isQueued}
            onClick={() => onRunCombo(project, combo)}
            className="inline-flex min-h-[36px] flex-1 min-w-[108px] items-center justify-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-0"
          >
            <Play size={11} />
            <span className="truncate">{combo.label}</span>
          </button>
        ))}
      </div>

      {/* Footer: Preview & Copy */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-hairline/50 pt-1.5 dark:border-gray-800">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-muted hover:text-primary"
        >
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          <span>{expanded ? 'Ẩn lệnh' : 'Xem lệnh'}</span>
        </button>
        <div className="flex flex-wrap items-center gap-1">
          {onDeployK8sImage &&
            project.envs.map((pe) => {
              const drift = k8sDriftByEnv?.[pe.envId]
              if (!drift || (drift.status !== 'template-ahead' && drift.status !== 'pending-deploy') || !drift.workload || !drift.targetImage) {
                return null
              }
              const key = `${drift.projectId}::${drift.envId}::${drift.varKey}`
              const busy = Boolean(deployingK8sKeys?.has(key))
              return (
                <button
                  key={`deploy-${pe.envId}`}
                  type="button"
                  disabled={busy}
                  onClick={() => onDeployK8sImage(drift)}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 sm:min-h-0 sm:px-1.5 sm:py-0.5"
                  title={`Cập nhật ${drift.workload} → ${drift.targetImage}`}
                >
                  {busy ? <Loader2 size={9} className="animate-spin" /> : <Rocket size={9} />}
                  <span>Update K8s {drift.envLabel}</span>
                </button>
              )
            })}
          {onViewPodLogs &&
            project.envs.map((pe) => {
              const drift = k8sDriftByEnv?.[pe.envId]
              if (!drift || !drift.workload) return null
              return (
                <button
                  key={`logs-${pe.envId}`}
                  type="button"
                  onClick={() =>
                    onViewPodLogs({
                      envId: pe.envId,
                      namespace: drift.namespace,
                      workload: drift.workload,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                  title={`Xem live log pod của ${drift.workload}`}
                >
                  <FileSearch size={9} /> Log {drift.envLabel}
                </button>
              )
            })}
          {project.envs.map((pe) => {
            const envMeta = envMap.get(pe.envId)
            const steps = buildStepsForSchemaEnv(schema, project, pe.envId, resolvedBuildVars)
            return (
              <button
                key={pe.envId}
                type="button"
                onClick={() => onCopyText(steps.map((s) => s.command).join('\n'), `${project.name} ${envMeta?.label || pe.envId}`)}
                className="inline-flex items-center gap-1 rounded border border-hairline px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700"
              >
                <Copy size={9} /> {envMeta?.label || pe.envId}
              </button>
            )
          })}
          {project.combos.map((combo) => {
            const steps = buildStepsForSchemaCombo(schema, project, combo, resolvedBuildVars)
            return (
              <button
                key={combo.id}
                type="button"
                onClick={() => onCopyText(steps.map((s) => s.command).join('\n'), `${project.name} ${combo.label}`)}
                className="inline-flex items-center gap-1 rounded border border-hairline px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700"
              >
                <Copy size={9} /> {combo.label}
              </button>
            )
          })}
        </div>
      </div>

      {expanded && (
        <div className="space-y-2 rounded-xl border border-hairline bg-canvas p-2.5 text-[11px] dark:border-gray-800 dark:bg-dark">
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
  )
}

const BuildTargetCard = memo(BuildTargetCardInner)
export default BuildTargetCard
