import { useMemo } from 'react'
import type { BuildSubTab } from './BuildToolPage'
import {
  Columns2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  resolveProjectConfigType,
  resolveProjectTabId
} from './buildTemplateSchema'
import { ENV_COLOR_STYLES } from './buildEnvColors'
import { resolveTargetCwd, type BuildMachineProfile } from './localBuildAgentClient'
import {
  type ActiveBuildPresence
} from './buildHubSocket'
import {
  type K8sDriftItem
} from './k8sVersionCheck'
import {
  type BuildCardColumns
} from './buildRunHelpers'
import BuildTargetCard from './components/BuildTargetCard'
import {
  type BuildLayoutMode
} from './components/BuildTopControlStrip'
import type { useBuildPreferences } from './useBuildPreferences'
import type { useBuildTemplate } from './useBuildTemplate'
import type { useBuildTerminal } from './useBuildTerminal'
import type { useBuildCloud } from './useBuildCloud'
import type { useBuildFilters } from './useBuildFilters'
import type { useBuildVars } from './useBuildVars'
import type { useBuildPaths } from './useBuildPaths'
import type { useBuildRuns } from './useBuildRuns'
import type { useTemplateActions } from './useTemplateActions'

const CARD_GRID_COLS_SPLIT_CLASS: Record<BuildCardColumns, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 xl:grid-cols-2',
  3: 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3',
  4: 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3',
  5: 'grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3',
}

const CARD_GRID_COLS_CLASS: Record<BuildCardColumns, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-1 sm:grid-cols-2',
  3: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  4: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
  5: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5',
}

interface Props {
  activeNoteId: string
  showRightTerminal: boolean
  setSubTab: React.Dispatch<React.SetStateAction<BuildSubTab>>
  effectiveProfile: BuildMachineProfile
  liveBuildersByProject: Record<string, ActiveBuildPresence[]>
  deployingK8sKeys: Set<string>
  handleDeployK8sImage: (item: K8sDriftItem) => Promise<void>
  handleViewPodLogs: (params: { envId: string; namespace?: string; workload?: string; }) => void
  preferences: Pick<ReturnType<typeof useBuildPreferences>,
    'setCardColumns' | 'persistUiPrefs' | 'layoutMode' | 'cardDensity' | 'cardColumns'
    | 'setLayoutMode' | 'isMobileMode'
    | 'autoDeployK8s'
  >
  template: Pick<ReturnType<typeof useBuildTemplate>,
    'schema' | 'setVarOverrides' | 'canEditNote'
    | 'isStructured'
  >
  terminal: Pick<ReturnType<typeof useBuildTerminal>,
    'runningTitles'
    | 'queuedTitles'
    | 'accountSessions'
    | 'activeLocalRuns'
    | 'runs'
  >
  cloud: Pick<ReturnType<typeof useBuildCloud>,
    'isTargetConnected'
    | 'onlineAgents'
  >
  filters: ReturnType<typeof useBuildFilters>
  variables: Pick<ReturnType<typeof useBuildVars>,
    'plannedVarsMap' | 'resolvedBuildVars'
    | 'k8sDriftByProject'
  >
  paths: Pick<ReturnType<typeof useBuildPaths>,
    'pathStatuses'
    | 'handleSavePathOverride'
  >
  execution: Pick<ReturnType<typeof useBuildRuns>,
    'preBuildCheckingProjectIds' | 'handleRevertPendingBuild' | 'handleRunProjectEnv'
    | 'handleRunProjectCombo'
  >
  config: Pick<ReturnType<typeof useTemplateActions>,
    'handleCopyText'
    | 'handleDeleteProject'
  >
}

export function BuildProjectList({
  activeNoteId, showRightTerminal, setSubTab, effectiveProfile, liveBuildersByProject, deployingK8sKeys,
  handleDeployK8sImage, handleViewPodLogs, preferences, template, terminal, cloud, filters,
  variables, paths, execution, config,
}: Props) {
  const {
    setCardColumns, persistUiPrefs, layoutMode, cardDensity, cardColumns,
    setLayoutMode, isMobileMode, autoDeployK8s
  } = preferences
  const {
    schema, setVarOverrides, canEditNote, isStructured
  } = template
  const {
    runningTitles, queuedTitles, accountSessions, activeLocalRuns, runs
  } = terminal
  const {
    isTargetConnected, onlineAgents
  } = cloud
  const {
    setKindFilter, kindFilter, homeProjects, homeTabs, schemaTabs, moduleGroups,
    setGroupFilter, groupFilter, searchQuery, setSearchQuery, filteredProjects,
    hiddenHomeCount, tabMap
  } = filters
  const {
    plannedVarsMap, resolvedBuildVars, k8sDriftByProject
  } = variables
  const {
    pathStatuses, handleSavePathOverride
  } = paths
  const {
    preBuildCheckingProjectIds, handleRevertPendingBuild, handleRunProjectEnv,
    handleRunProjectCombo
  } = execution
  const {
    handleCopyText, handleDeleteProject
  } = config

  const activeByProject = useMemo(() => {
    const runningEnvMap = new Map<string, Set<string>>()
    const queuedEnvMap = new Map<string, Set<string>>()
    const busyEnvMap = new Map<string, Set<string>>()
    const runningIds = new Set<string>()
    const queuedIds = new Set<string>()
    const now = Date.now()
    const record = (
      noteId: string | undefined,
      projectId: string | undefined,
      envId: string | undefined,
      kind: 'running' | 'queued',
    ) => {
      if (!projectId) return
      if (noteId && activeNoteId && noteId !== activeNoteId) return
      if (kind === 'running') runningIds.add(projectId)
      else queuedIds.add(projectId)
      const targetEnvMap = kind === 'running' ? runningEnvMap : queuedEnvMap
      let envSet = targetEnvMap.get(projectId)
      if (!envSet) {
        envSet = new Set<string>()
        targetEnvMap.set(projectId, envSet)
      }
      let busySet = busyEnvMap.get(projectId)
      if (!busySet) {
        busySet = new Set<string>()
        busyEnvMap.set(projectId, busySet)
      }
      for (const seg of (envId || '').split('+')) {
        const clean = seg.trim().toLowerCase()
        if (clean) {
          envSet.add(clean)
          busySet.add(clean)
        }
      }
    }
    for (const s of accountSessions) {
      if (s.expiresAt > now) record(s.noteId, s.projectId, s.envId, 'running')
    }
    for (const l of activeLocalRuns) {
      record(l.noteId, l.projectId, l.envId, 'running')
    }
    for (const r of runs) {
      if (r.isExec || (r.status !== 'running' && r.status !== 'queued')) continue
      record(r.noteId, r.projectId, r.envId, r.status)
    }
    return { runningEnvMap, queuedEnvMap, busyEnvMap, runningIds, queuedIds }
  }, [accountSessions, activeLocalRuns, activeNoteId, runs])

  const legacyRunningTitles = useMemo(
    () => runs.filter((r) => !r.isExec && r.status === 'running' && !r.projectId).map((r) => r.title),
    [runs],
  )
  const legacyQueuedTitles = useMemo(
    () => runs.filter((r) => !r.isExec && r.status === 'queued' && !r.projectId).map((r) => r.title),
    [runs],
  )
  void runningTitles
  void queuedTitles

  return (
    <div
      className={cn(
        'min-w-0 space-y-2.5',
        showRightTerminal
          ? 'lg:col-span-7 lg:max-h-[calc(100vh-13.5rem)] lg:overflow-y-auto lg:pr-1'
          : '',
      )}
    >
      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setKindFilter('all')}
            className={cn(
              'rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
              kindFilter === 'all'
                ? 'border-accent/40 bg-panel text-ink shadow-sm'
                : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-ink',
            )}
          >
            Tất cả ({homeProjects.length})
          </button>
          {homeTabs.map((tab) => {
            const count = homeProjects.filter(
              (p) => resolveProjectTabId(p, schemaTabs) === tab.id,
            ).length
            const active = kindFilter === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setKindFilter(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
                  active
                    ? 'border-accent/40 bg-panel text-ink shadow-sm'
                    : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-ink',
                )}
                title={`Loại config: ${tab.configType}`}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    ENV_COLOR_STYLES[tab.color].dot,
                  )}
                />
                <span>{tab.label}</span>
                <span className="text-[10px] text-ink-muted">
                  {count}
                </span>
              </button>
            )
          })}

          {moduleGroups.length > 1 && (
            <>
              <div className="mx-0.5 h-3.5 w-px bg-line dark:bg-gray-700" />
              {['ALL', ...moduleGroups].map((group) => (
                <button
                  key={group}
                  type="button"
                  onClick={() => setGroupFilter(group)}
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] font-semibold transition',
                    groupFilter === group
                      ? 'bg-accent/15 text-accent-text'
                      : 'bg-rail text-ink-muted hover:text-ink',
                  )}
                >
                  {group === 'ALL' ? 'Mọi nhóm' : group}
                </button>
              ))}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] font-medium text-ink-muted">
          <div
            className="hidden items-center rounded-lg border border-line bg-ground p-0.5 sm:inline-flex"
            title="Số card trên 1 dòng"
          >
            {([1, 2, 3, 4, 5] as const).map((cols) => (
              <button
                key={cols}
                type="button"
                onClick={() => {
                  setCardColumns(cols)
                  persistUiPrefs(layoutMode, cardDensity, cols)
                }}
                className={cn(
                  'inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold transition',
                  cardColumns === cols
                    ? 'border border-line bg-panel text-ink shadow-sm'
                    : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                )}
              >
                {cols}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              const nextMode: BuildLayoutMode = layoutMode === 'horizontal' ? 'vertical' : 'horizontal'
              setLayoutMode(nextMode)
              persistUiPrefs(nextMode, cardDensity, cardColumns)
            }}
            title="Luôn hiện Terminal bên phải"
            aria-label="Luôn hiện Terminal bên phải"
            className={cn(
              'hidden h-6 items-center gap-1 rounded-lg border px-1.5 text-[10px] font-medium transition lg:inline-flex',
              layoutMode === 'horizontal'
                ? 'border-accent/45 bg-accent/15 text-accent-text'
                : 'border-line bg-ground text-ink-muted hover:border-accent/40 hover:text-ink',
            )}
          >
            <Columns2 size={12} />
          </button>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm nhanh service..."
            className="h-6 w-36 rounded-lg border border-line bg-ground px-2 text-[11px] text-ink outline-none focus:border-accent"
          />
          <span className="truncate">
            {filteredProjects.length}/{homeProjects.length}
          </span>
          {hiddenHomeCount > 0 && (
            <button
              type="button"
              onClick={() => setSubTab('editor')}
              className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
            >
              Ẩn {hiddenHomeCount}
            </button>
          )}
        </div>
      </div>

      {filteredProjects.length === 0 ? (
        <div className="rounded-xl border border-line bg-panel p-8 text-center text-sm text-ink-muted">
          Chưa có dự án nào khớp bộ lọc. Vào tab <strong>Cấu hình</strong> để thêm dự án.
        </div>
      ) : (
        <section
          className={cn(
            'grid gap-2.5',
            (showRightTerminal ? CARD_GRID_COLS_SPLIT_CLASS : CARD_GRID_COLS_CLASS)[cardColumns],
          )}
        >
          {filteredProjects.map((project) => {
            const effectiveRelPath = effectiveProfile.pathOverrides[project.id] || project.relativePath
            const resolvedCwd = resolveTargetCwd(
              effectiveProfile.workspaceRoot,
              project.relativePath,
              effectiveProfile.pathOverrides[project.id],
              effectiveProfile.envVars,
            )
            const projectTabId = resolveProjectTabId(project, schemaTabs)
            const projectTab = tabMap.get(projectTabId)
            const projectConfigType = resolveProjectConfigType(project, schemaTabs)
            return (
              <BuildTargetCard
                key={project.id}
                schema={schema}
                project={project}
                effectiveRelPath={effectiveRelPath}
                resolvedCwd={resolvedCwd}
                overrideValue={effectiveProfile.pathOverrides[project.id] || ''}
                pathCheck={effectiveRelPath ? pathStatuses[effectiveRelPath] : undefined}
                isRunning={
                  activeByProject.runningIds.has(project.id) ||
                  legacyRunningTitles.some((t) => t.startsWith(project.name))
                }
                isQueued={
                  activeByProject.queuedIds.has(project.id) ||
                  legacyQueuedTitles.some((t) => t.startsWith(project.name))
                }
                busyEnvIds={activeByProject.busyEnvMap.get(project.id)}
                isCheckingK8s={preBuildCheckingProjectIds.has(project.id)}
                agentConnected={isTargetConnected || isMobileMode || onlineAgents.length > 0}
                density={cardDensity}
                compactColumns={cardColumns >= 4 || (showRightTerminal && cardColumns >= 3)}
                autoDeployK8s={autoDeployK8s}
                liveBuilders={liveBuildersByProject[project.id]}
                plannedVarsMap={plannedVarsMap}
                resolvedBuildVars={resolvedBuildVars}
                configType={projectConfigType}
                tabLabel={projectTab?.label}
                k8sDriftByEnv={k8sDriftByProject[project.id]}
                deployingK8sKeys={deployingK8sKeys}
                onDeployK8sImage={(drift) => void handleDeployK8sImage(drift)}
                onViewPodLogs={handleViewPodLogs}
                onRevertPendingBuild={(p, envId, varKey) =>
                  void handleRevertPendingBuild(p, envId, varKey)
                }
                onChangeVarOverride={(key, val) =>
                  setVarOverrides((prev) => ({ ...prev, [key]: val }))
                }
                onSavePathOverride={handleSavePathOverride}
                onRunEnv={(p, envId) => void handleRunProjectEnv(p, envId)}
                onRunCombo={(p, combo) => void handleRunProjectCombo(p, combo)}
                onCopyText={(text, label) => void handleCopyText(text, label)}
                onEditProject={canEditNote ? () => setSubTab('editor') : undefined}
                onDeleteProject={
                  canEditNote && isStructured
                    ? (p) => void handleDeleteProject(p)
                    : undefined
                }
              />
            )
          })}
        </section>
      )}
    </div>
  )
}
