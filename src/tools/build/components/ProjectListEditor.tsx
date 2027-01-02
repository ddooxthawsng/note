import { ComboBuildEditor } from './ComboBuildEditor'
import {
  ArrowDown,
  ArrowUp, ChevronDown,
  ChevronUp, Eye,
  EyeOff, SlidersHorizontal, Trash2
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  isVisibleOnHome, resolveProjectConfigType,
  resolveProjectTabId, type BuildConfigType,
  type BuildTemplateSchema, type ProjectKind,
  type TemplateEnvironment,
  type TemplateProject,
  type TemplateTabConfig
} from '../buildTemplateSchema'
import {
  CONFIG_TYPE_META,
  CONFIG_TYPE_OPTIONS, ENV_COLOR_STYLES,
  PROJECT_KIND_BADGE,
  PROJECT_KIND_OPTIONS
} from '../buildEnvColors'
import {
  resolveTargetCwd,
  type BuildMachineProfile
} from '../localBuildAgentClient'


interface Props {
  filteredDraftProjects: TemplateProject[]
  expandedProjectId: string | null
  activeProjectSubTab: Record<string, string>
  draft: BuildTemplateSchema
  schemaTabs: TemplateTabConfig[]
  tabMap: Map<string, TemplateTabConfig>
  projectPathEnvMap: Map<string, import("src/tools/build/localBuildAgentClient").ProfilePathEnvEntry>
  activeProfile: BuildMachineProfile | undefined
  advancedProjectMeta: Record<string, boolean>
  setExpandedProjectId: React.Dispatch<React.SetStateAction<string | null>>
  envMap: Map<string, TemplateEnvironment>
  canEdit: boolean
  isProjectsFiltered: boolean
  moveProject: (projectId: string, delta: -1 | 1) => void
  updateProject: (projectId: string, updater: (p: TemplateProject) => TemplateProject) => void
  mutateSchema: (updater: (prev: BuildTemplateSchema) => BuildTemplateSchema) => void
  onSavePathOverride: ((projectId: string, nextPath: string) => void) | undefined
  setAdvancedProjectMeta: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  setActiveProjectSubTab: React.Dispatch<React.SetStateAction<Record<string, string>>>
}

export function ProjectListEditor({
  filteredDraftProjects,
  expandedProjectId,
  activeProjectSubTab,
  draft,
  schemaTabs,
  tabMap,
  projectPathEnvMap,
  activeProfile,
  advancedProjectMeta,
  setExpandedProjectId,
  envMap,
  canEdit,
  isProjectsFiltered,
  moveProject,
  updateProject,
  mutateSchema,
  onSavePathOverride,
  setAdvancedProjectMeta,
  setActiveProjectSubTab,
}: Props) {
  return (
    <div className="space-y-2">
      {filteredDraftProjects.length === 0 ? (
        <div className="rounded-xl border border-line bg-ground p-5 text-center text-xs text-ink-muted">
          Không có dự án khớp bộ lọc.
        </div>
      ) : (
        filteredDraftProjects.map((project, pIdx) => {
          const expanded = expandedProjectId === project.id
          const currentTab =
            activeProjectSubTab[project.id] ||
            project.envs[0]?.envId ||
            'combos'
          const unattachedEnvs = draft.environments.filter(
            (e) => !project.envs.some((pe) => pe.envId === e.id),
          )
          const projectEnvVarKeys = new Set(
            project.envs.map((pe) => pe.versionVarKey).filter(Boolean),
          )
          const projectSpecificVars = draft.variables.filter(
            (v) =>
              v.projectId === project.id ||
              !v.projectId ||
              projectEnvVarKeys.has(v.key),
          )
          const quickInsertVars =
            projectSpecificVars.length > 0 ? projectSpecificVars : draft.variables.slice(0, 6)
          const projectVarKeySet = new Set(projectSpecificVars.map((v) => v.key))
          const availableVars = [
            ...draft.variables.filter((v) => projectVarKeySet.has(v.key)),
            ...draft.variables.filter((v) => !projectVarKeySet.has(v.key)),
          ].map((v) => ({
            value: v.key,
            label: `${v.key} (= ${v.value})`,
          }))
          const projectTabId = resolveProjectTabId(project, schemaTabs)
          const projectTabMeta = tabMap.get(projectTabId)
          const projectConfigType = resolveProjectConfigType(project, schemaTabs)
          const projectPathEnv = projectPathEnvMap.get(project.id)
          const profileOverride = activeProfile?.pathOverrides?.[project.id] || ''
          const resolvedCwd = activeProfile
            ? resolveTargetCwd(
                activeProfile.workspaceRoot,
                project.relativePath,
                profileOverride || undefined,
                activeProfile.envVars,
              )
            : ''
          const showAdvanced = Boolean(advancedProjectMeta[project.id])
          const fullIndex = draft.projects.findIndex((p) => p.id === project.id)

          return (
            <div
              key={project.id}
              className="overflow-hidden rounded-xl border border-line bg-ground"
            >
              {/* Project Accordion Header */}
              <div
                onClick={() => setExpandedProjectId(expanded ? null : project.id)}
                className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 transition hover:bg-rail"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', PROJECT_KIND_BADGE[project.kind])}>
                    {project.kind}
                  </span>
                  <span className="text-sm font-semibold text-ink">{project.name}</span>
                  {project.group && (
                    <span className="rounded-full bg-rail px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                      {project.group}
                    </span>
                  )}
                  {projectTabMeta && (
                    <span className={cn('rounded-full border px-1.5 py-0.5 text-[9px] font-semibold', ENV_COLOR_STYLES[projectTabMeta.color].pill)}>
                      {projectTabMeta.label}
                    </span>
                  )}
                  <code
                    className={cn(
                      'truncate font-mono text-[11px]',
                      profileOverride
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-ink-muted',
                    )}
                    title={profileOverride ? `Đường dẫn riêng trên ${activeProfile?.name}: ${profileOverride}` : undefined}
                  >
                    {profileOverride || project.relativePath || '(root)'}
                    {profileOverride ? ' *' : ''}
                  </code>
                </div>
                <div className="flex items-center gap-1">
                  {project.envs.map((pe) => {
                    const envMeta = envMap.get(pe.envId)
                    return (
                      <span
                        key={pe.envId}
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
                          envMeta ? ENV_COLOR_STYLES[envMeta.color].badge : 'bg-gray-500/15 text-gray-500',
                        )}
                      >
                        {envMeta?.label || pe.envId}
                      </span>
                    )
                  })}
                  {canEdit && !isProjectsFiltered && draft.projects.length > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={fullIndex <= 0}
                        onClick={(e) => {
                          e.stopPropagation()
                          moveProject(project.id, -1)
                        }}
                        className="rounded p-0.5 text-ink-muted hover:text-accent-text disabled:opacity-25"
                        title="Di chuyển lên"
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={pIdx === filteredDraftProjects.length - 1}
                        onClick={(e) => {
                          e.stopPropagation()
                          moveProject(project.id, 1)
                        }}
                        className="rounded p-0.5 text-ink-muted hover:text-accent-text disabled:opacity-25"
                        title="Di chuyển xuống"
                      >
                        <ArrowDown size={12} />
                      </button>
                    </>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        const shown = isVisibleOnHome(project)
                        updateProject(project.id, (p) => ({ ...p, showOnHome: !shown }))
                      }}
                      className={cn(
                        'rounded p-1 transition',
                        isVisibleOnHome(project)
                          ? 'text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400'
                          : 'text-ink-muted hover:text-accent-text',
                      )}
                      title={isVisibleOnHome(project) ? 'Đang hiện ở trang chủ (bấm để ẩn)' : 'Đang ẩn khỏi trang chủ (bấm để hiện)'}
                    >
                      {isVisibleOnHome(project) ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        mutateSchema((prev) => ({
                          ...prev,
                          projects: prev.projects.filter((p) => p.id !== project.id),
                        }))
                      }}
                      className="rounded p-1 text-ink-muted hover:text-status-err"
                      title="Xoá dự án"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                  {expanded ? <ChevronUp size={15} className="text-ink-muted" /> : <ChevronDown size={15} className="text-ink-muted" />}
                </div>
              </div>

              {/* Expanded Project Editor */}
              {expanded && (
                <div className="space-y-2.5 border-t border-line p-3">
                  {/* Row 1: Clean 4-column core fields */}
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Tên service</label>
                      <input
                        type="text"
                        readOnly={!canEdit}
                        value={project.name}
                        onChange={(e) => updateProject(project.id, (p) => ({ ...p, name: e.target.value }))}
                        className="w-full rounded-lg border border-line bg-rail px-2.5 py-1 text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Nhóm</label>
                      <input
                        type="text"
                        readOnly={!canEdit}
                        value={project.group}
                        onChange={(e) => updateProject(project.id, (p) => ({ ...p, group: e.target.value }))}
                        placeholder="vd: KSG, KHSK"
                        className="w-full rounded-lg border border-line bg-rail px-2.5 py-1 text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Thuộc Tab</label>
                      <CustomSelect
                        size="sm"
                        disabled={!canEdit}
                        value={projectTabId}
                        onChange={(v) => updateProject(project.id, (p) => ({ ...p, tabId: v }))}
                        options={schemaTabs.map((t) => ({
                          value: t.id,
                          label: `${t.label} (${CONFIG_TYPE_META[t.configType].shortLabel})`,
                        }))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Thư mục tương đối (chung)</label>
                      <input
                        type="text"
                        readOnly={!canEdit}
                        value={project.relativePath}
                        onChange={(e) => updateProject(project.id, (p) => ({ ...p, relativePath: e.target.value }))}
                        placeholder="vd: BE/qlksgtc"
                        className="w-full rounded-lg border border-line bg-rail px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                  </div>

                  {/* Row 2: Inline Profile Path Override + Resolved CWD + Optional Advanced Toggle */}
                  <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-line bg-rail px-2.5 py-2">
                    <div className="min-w-[220px] flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <label className="shrink-0 text-[10px] font-bold uppercase text-ink-muted">
                          Đường dẫn trên &quot;{activeProfile?.name || 'máy này'}&quot;:
                        </label>
                        {projectPathEnv && (
                          <code className="shrink-0 rounded bg-emerald-500/10 px-1 py-0 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                            {projectPathEnv.key}
                          </code>
                        )}
                        <input
                          type="text"
                          disabled={!activeProfile || !onSavePathOverride}
                          value={profileOverride}
                          onChange={(e) => onSavePathOverride?.(project.id, e.target.value)}
                          placeholder="Để trống = dùng Workspace Root + thư mục tương đối"
                          className="min-w-[180px] flex-1 rounded-md border border-line bg-ground px-2 py-0.5 font-mono text-[11px] text-ink outline-none focus:border-accent disabled:opacity-60"
                        />
                      </div>
                      <p className="truncate font-mono text-[10px] text-ink-muted" title={resolvedCwd || undefined}>
                        cwd: <span className={resolvedCwd ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                          {resolvedCwd || '(chưa đặt Workspace Root)'}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setAdvancedProjectMeta((prev) => ({
                          ...prev,
                          [project.id]: !prev[project.id],
                        }))
                      }
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition',
                        showAdvanced
                          ? 'border-accent/40 bg-accent/10 text-accent-text'
                          : 'border-line bg-ground text-ink-muted hover:text-accent-text',
                      )}
                    >
                      <SlidersHorizontal size={11} />
                      <span>
                        Kind: {project.kind.toUpperCase()} · {project.configType ? CONFIG_TYPE_META[project.configType].shortLabel : 'Theo Tab'}
                      </span>
                    </button>
                  </div>

                  {showAdvanced && (
                    <div className="grid gap-2 rounded-lg border border-accent/25 bg-accent/5 p-2.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Nhãn ngắn (Kind)</label>
                        <CustomSelect
                          size="sm"
                          disabled={!canEdit}
                          value={project.kind}
                          onChange={(v) => updateProject(project.id, (p) => ({ ...p, kind: v as ProjectKind }))}
                          options={PROJECT_KIND_OPTIONS}
                          className="w-full"
                        />
                      </div>
                      <div>
                        <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Ghi đè loại config</label>
                        <CustomSelect
                          size="sm"
                          disabled={!canEdit}
                          value={projectConfigType}
                          onChange={(v) => updateProject(project.id, (p) => ({ ...p, configType: v as BuildConfigType }))}
                          options={CONFIG_TYPE_OPTIONS}
                          className="w-full"
                        />
                      </div>
                    </div>
                  )}

                  {/* Env & Combo Sub-tabs inside project */}
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-2">
                    {project.envs.map((pe) => {
                      const envMeta = envMap.get(pe.envId)
                      const active = currentTab === pe.envId
                      return (
                        <button
                          key={pe.envId}
                          type="button"
                          onClick={() => setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: pe.envId }))}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                            active
                              ? 'bg-accent text-white'
                              : 'bg-rail text-ink-muted hover:text-ink',
                          )}
                        >
                          <span>{envMeta?.label || pe.envId}</span>
                        </button>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: 'combos' }))}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                        currentTab === 'combos'
                          ? 'bg-accent text-white'
                          : 'bg-rail text-ink-muted hover:text-ink',
                      )}
                    >
                      Build gộp ({project.combos.length})
                    </button>
                    {canEdit && unattachedEnvs.length > 0 && (
                      <CustomSelect
                        size="sm"
                        placeholder="+ Gắn môi trường"
                        value=""
                        onChange={(envId) => {
                          if (!envId) return
                          updateProject(project.id, (p) => ({
                            ...p,
                            envs: [...p.envs, { envId, commands: [] }],
                          }))
                          setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: envId }))
                        }}
                        options={unattachedEnvs.map((e) => ({ value: e.id, label: `+ ${e.label}` }))}
                        className="ml-auto min-w-[140px]"
                      />
                    )}
                  </div>

                  {/* Active Env Tab Content */}
                  {currentTab !== 'combos' ? (
                    (() => {
                      const envSpec = project.envs.find((pe) => pe.envId === currentTab)
                      if (!envSpec) return null
                      return (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex min-w-[220px] flex-1 items-center gap-2">
                              <span className="shrink-0 text-[11px] font-semibold text-ink-muted">Biến version:</span>
                              <CustomSelect
                                size="sm"
                                disabled={!canEdit}
                                value={envSpec.versionVarKey || ''}
                                onChange={(val) =>
                                  updateProject(project.id, (p) => ({
                                    ...p,
                                    envs: p.envs.map((pe) =>
                                      pe.envId === currentTab
                                        ? { ...pe, versionVarKey: val || undefined }
                                        : pe,
                                    ),
                                  }))
                                }
                                options={[
                                  { value: '', label: '(Không gắn)' },
                                  ...availableVars,
                                ]}
                                className="min-w-[180px] flex-1"
                              />
                            </div>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateProject(project.id, (p) => ({
                                    ...p,
                                    envs: p.envs.filter((pe) => pe.envId !== currentTab),
                                  }))
                                }
                                className="rounded-lg border border-line px-2 py-1 text-[11px] text-ink-muted hover:text-status-err"
                              >
                                Gỡ môi trường
                              </button>
                            )}
                          </div>

                          <div>
                            <div className="mb-1 flex flex-wrap items-center gap-1 text-[10px] text-ink-muted">
                              <span className="font-bold uppercase">Lệnh (1 lệnh / dòng):</span>
                              {canEdit &&
                                quickInsertVars.map((v) => (
                                  <button
                                    key={v.key}
                                    type="button"
                                    onClick={() =>
                                      updateProject(project.id, (p) => ({
                                        ...p,
                                        envs: p.envs.map((pe) =>
                                          pe.envId === currentTab
                                            ? {
                                                ...pe,
                                                commands: [
                                                  ...pe.commands.slice(0, -1),
                                                  `${pe.commands[pe.commands.length - 1] ?? ''}{{${v.key}}}`,
                                                ],
                                              }
                                            : pe,
                                        ),
                                      }))
                                    }
                                    className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-accent-text hover:bg-accent-hover hover:text-white"
                                    title={`Chèn {{${v.key}}} vào cuối dòng`}
                                  >
                                    {`{{${v.key}}}`}
                                  </button>
                                ))}
                              {canEdit && activeProfile && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateProject(project.id, (p) => ({
                                        ...p,
                                        envs: p.envs.map((pe) =>
                                          pe.envId === currentTab
                                            ? {
                                                ...pe,
                                                commands: [
                                                  ...pe.commands.slice(0, -1),
                                                  `${pe.commands[pe.commands.length - 1] ?? ''}{{WORKSPACE_ROOT}}`,
                                                ],
                                              }
                                            : pe,
                                        ),
                                      }))
                                    }
                                    className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
                                    title="Chèn {{WORKSPACE_ROOT}} vào cuối dòng"
                                  >
                                    {`{{WORKSPACE_ROOT}}`}
                                  </button>
                                  {projectPathEnv && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateProject(project.id, (p) => ({
                                          ...p,
                                          envs: p.envs.map((pe) =>
                                            pe.envId === currentTab
                                              ? {
                                                  ...pe,
                                                  commands: [
                                                    ...pe.commands.slice(0, -1),
                                                    `${pe.commands[pe.commands.length - 1] ?? ''}{{${projectPathEnv.key}}}`,
                                                  ],
                                                }
                                              : pe,
                                          ),
                                        }))
                                      }
                                      className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
                                      title={`Chèn {{${projectPathEnv.key}}} vào cuối dòng`}
                                    >
                                      {`{{${projectPathEnv.key}}}`}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          <textarea
                            rows={4}
                            readOnly={!canEdit}
                            value={envSpec.commands.join('\n')}
                            onChange={(e) =>
                              updateProject(project.id, (p) => ({
                                ...p,
                                envs: p.envs.map((pe) =>
                                  pe.envId === currentTab
                                    ? { ...pe, commands: e.target.value.split('\n') }
                                    : pe,
                                ),
                              }))
                            }
                            className="w-full rounded-xl border border-line bg-rail p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-accent"
                          />
                        </div>
                      </div>
                    )
                  })()
                ) : (
                  /* Combo Builds Tab */
                  <ComboBuildEditor
                    project={project}
                    canEdit={canEdit}
                    updateProject={updateProject}
                    envMap={envMap}
                    draft={draft}
                  />
                )}
              </div>
            )}
          </div>
        )
      })
      )}
    </div>
  )
}
