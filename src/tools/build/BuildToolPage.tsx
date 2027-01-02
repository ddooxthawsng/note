import { ActiveBuildStatus } from './ActiveBuildStatus'
import { useRemoteBuildPreferences } from './useRemoteBuildPreferences'
import { AgentUpdateAlert } from './AgentUpdateAlert'
import { useBuildStore } from './useBuildStore'
import { useBuildPreferences } from './useBuildPreferences'
import { useBuildTemplate } from './useBuildTemplate'
import { useBuildAgent } from './useBuildAgent'
import { useBuildTerminal } from './useBuildTerminal'
import { useBuildCloud } from './useBuildCloud'
import { useBuildFilters } from './useBuildFilters'
import { useBuildVars } from './useBuildVars'
import { useBuildPaths } from './useBuildPaths'
import { useMachineProfiles } from './useMachineProfiles'
import { useBuildRuns } from './useBuildRuns'
import { useTemplateActions } from './useTemplateActions'
import { BuildHeader } from './BuildHeader'
import { BuildProjectList } from './BuildProjectList'
import { useBuildTemplateLive } from './useBuildTemplateLive'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2, ScanSearch, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useMediaQuery } from '@/shared/hooks/useMediaQuery'
import { Sheet, SheetContent, SheetTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { isStaffAdmin } from '@/shared/utils/permissions'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import {
  isBuildTemplateNote
} from './buildNoteParser'
import {
  sendTemplateLiveMessage,
  type ActiveBuildPresence
} from './buildHubSocket'
import { useBuildRuntimeStore } from './buildRuntimeStore'
import {
  loadK8sVersionLogs,
  loadRecentBuilds, type K8sDiscoveredImage, type K8sVersionLogEntry,
  type RecentBuildRecord
} from './k8sVersionCheck'
import AnsiTerminalPanel from './components/AnsiTerminalPanel'
import BuildSetupDrawer from './components/BuildSetupDrawer'
import BuildModalsHost from './components/BuildModalsHost'
import { useBuildK8sManager } from './hooks/useBuildK8sManager'
import BuildEnvTab from './components/BuildEnvTab'
import BuildTopControlStrip from './components/BuildTopControlStrip'
import K8sCheckPanel,{ type K8sEnvScanStatus } from './components/K8sCheckPanel'

const BuildStructuredEditor = lazy(() => import('./components/BuildStructuredEditor'))

export type BuildSubTab = 'deploy' | 'editor' | 'env'

export default function BuildToolPage() {
  const { user } = useAuth()
  const isLg = useMediaQuery('(min-width: 1024px)')
  const navigate = useNavigate()
  const isAdmin = isStaffAdmin(user)
  const [searchParams, setSearchParams] = useSearchParams()
  const buildTemplates = useNoteStore(
    useShallow((s) => s.notes.filter((n) => !n.isDeleted && isBuildTemplateNote(n))),
  )

  useEffect(() => {
    if (!user) return
    const state = useNoteStore.getState()
    if (!state.unsub) {
      state.subscribe(user.uid, user.email)
    }
  }, [user])

  const profiles = useBuildStore({ user, searchParams })
  const {
    activeNoteId, activeProfile, updateStore, userId, queryNoteId, cloudProfiles,
    storeState, effectiveProfile, updateActiveConfigBinding, updateActiveProfile,
  } = profiles

  const handleViewPodLogs = useCallback(
    (params: { envId: string; namespace?: string; workload?: string }) => {
      const qs = new URLSearchParams()
      if (activeNoteId) qs.set('configId', activeNoteId)
      if (params.envId) qs.set('envId', params.envId)
      if (params.namespace) qs.set('ns', params.namespace)
      if (params.workload) qs.set('workload', params.workload)
      navigate(`/tools/logs?${qs.toString()}`)
    },
    [activeNoteId, navigate],
  )

  const [subTab, setSubTab] = useState<BuildSubTab>('deploy')

  // Build Tool v2 Layout, Drawers, Cloud Relay & Shared State
  const preferences = useBuildPreferences({ activeNoteId, activeProfile })
  const {
    isMobileMode, setLayoutMode, setCardDensity, setCardColumns, autoDeployK8s,
    checkK8sBeforeBuild, setCheckK8sBeforeBuild, handleToggleCheckK8sBeforeBuild,
    layoutMode, cardDensity, cardColumns, handleToggleAutoDeployK8s,
    persistUiPrefs,
  } = preferences
  const [k8sDrawerOpen, setK8sDrawerOpen] = useState(false)
  const [setupDrawerOpen, setSetupDrawerOpen] = useState(false)
  const [pcPickerOpen, setPcPickerOpen] = useState(false)
  const terminal = useBuildTerminal()
  const {
    runningCount, queuedCount, setTerminalOpen, terminalOpen, setTerminalCollapsed,
    accountSessions, activeLocalRuns, runs, activeRunId, setActiveRunId, setRuns,
    terminalCollapsed,
  } = terminal
  const [activeBuilds, setActiveBuilds] = useState<ActiveBuildPresence[]>([])
  const k8sScanSeqRef = useRef<Record<string, number>>({})
  const handleScanK8sRef = useRef<
    (
      onlyEnvIds?: string | string[],
      opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean },
    ) => Promise<Record<string, K8sDiscoveredImage[]>>
  >(async () => ({}))

  const [k8sImagesByEnv, setK8sImagesByEnv] = useState<Record<string, K8sDiscoveredImage[]>>({})
  const [k8sScanStatuses, setK8sScanStatuses] = useState<Record<string, K8sEnvScanStatus>>({})
  const [k8sLogs, setK8sLogs] = useState<K8sVersionLogEntry[]>(() => loadK8sVersionLogs())
  const [recentBuilds, setRecentBuilds] = useState<Record<string, RecentBuildRecord>>(() =>
    loadRecentBuilds(activeNoteId),
  )
  const [savingK8sOverwrite, setSavingK8sOverwrite] = useState(false)
  const [deployingK8sKeys, setDeployingK8sKeys] = useState<Set<string>>(() => new Set())
  const [k8sModalOpen, setK8sModalOpen] = useState(false)
  const [k8sModalTab, setK8sModalTab] = useState<string>('all')

  useEffect(() => {
    setRecentBuilds(loadRecentBuilds(activeNoteId))
  }, [activeNoteId])

  const template = useBuildTemplate({ activeNoteId, user })
  const {
    versionsEtagRef, loadNote, buildFinishFallbackTimerRef, lastVersionEventAtRef,
    noteRef, setNote, reconcileIncomingTemplateVars, schema, canEditNote,
    setVarOverrides, setEnvDrafts, isStructured, note, isOwner, isReadOnlyPublic,
    loadingNote, noteError, envDrafts, savingEnv, handleSaveEnvUpdates,
    handleRenameEnvKey,
  } = template

  const agent = useBuildAgent({ activeProfile, updateStore, isMobileMode, navigate })
  const {
    agentHealth, handleOpenLocalAgent, hasAgentUpdate, updatingAgent,
    handleSelfUpdateAgent, latestAgentVersion, handleDisconnectAgent, agentEnabled,
    dismissedAgentUpdateVersion, setDismissedAgentUpdateVersion,
  } = agent

  const cloud = useBuildCloud({ profiles, preferences, agent })
  const {
    setCloudK8sConfigs, cloudSharedEnv, cloudK8sConfigs, selectedRemoteProfileId,
    lastPreferredRemoteProfileIdRef, selectedRemoteProfileIdRef,
    setSelectedRemoteProfileId, onlineAgents, refreshingAgents,
    handleRefreshOnlineAgents, isTargetConnected, handleMigrateLegacyEnv,
    handleUpsertSharedEnv, handleDeleteSharedEnv, handleUploadCloudK8s,
    handleDeleteCloudK8s, selectRemotePc,
  } = cloud

  // Build Tool v2: Template Live WS (`build-template:{noteId}`)
  useBuildTemplateLive({
    activeNoteId,
    userId,
    versionsEtagRef,
    setActiveBuilds,
    loadNote,
    buildFinishFallbackTimerRef,
    lastVersionEventAtRef,
    setCloudK8sConfigs,
    noteRef,
    setNote,
    reconcileIncomingTemplateVars,
    handleScanK8sRef,
  })

  const filters = useBuildFilters({ schema })
  const {
    homeProjects, visibleSetupItems, feProjects, selectedSetupProjectId,
    setSelectedSetupProjectId,
  } = filters

  const variables = useBuildVars({ cloudSharedEnv, k8sImagesByEnv, recentBuilds, cloudK8sConfigs, profiles, template })
  const {
    cloudK8sByEnv, templateCurrentVars, copyTextStable, k8sDriftByProject,
    resolvedBuildVars, k8sDiffCount, hasUnpinnedK8sEnv, profilePathEnvEntries,
    k8sDriftItems,
  } = variables

  const paths = useBuildPaths({
    selectedRemoteProfileId, agentHealth, effectiveProfile, schema, isMobileMode,
    onlineAgents, setPcPickerOpen, updateActiveConfigBinding,
  })
  const {
    setPathStatuses, pathStatuses, checkingPaths, aiDetectingPaths, handleCheckPaths,
    handleAiDetectPaths, handleSavePathOverride, cwdOptions, aiPathModal, setAiPathModal,
    handleApplyAiDetectedPaths,
  } = paths

  const {
    handleUpdateK8sEnvConfig,
    handleSaveK8sFiles,
    handleClearK8sFile,
    handleScanK8s,
    handleOverwriteFromK8s,
    handleRestoreK8sLog,
    handleClearK8sLogs,
    handleDeployK8sImage,
    handleCopyKubectlCommand,
  } = useBuildK8sManager({
    activeNoteId,
    activeProfile,
    effectiveProfile,
    schema,
    cloudK8sByEnv,
    agentHealth,
    selectedRemoteProfileId,
    isMobileMode,
    canEditNote,
    user,
    templateCurrentVars,
    k8sScanStatuses,
    k8sScanSeqRef,
    handleScanK8sRef,
    updateActiveConfigBinding,
    setK8sDrawerOpen,
    setK8sModalTab,
    setK8sModalOpen,
    setK8sScanStatuses,
    setK8sImagesByEnv,
    setK8sLogs,
    setSavingK8sOverwrite,
    setRecentBuilds,
    setVarOverrides,
    setDeployingK8sKeys,
    loadNote,
    handleCopyText: copyTextStable,
  })

  const machine = useMachineProfiles({
    setSearchParams, setPathStatuses, setK8sImagesByEnv, setK8sScanStatuses, profiles,
    preferences, template, agent, cloud, filters,
  })
  const {
    creatingProfile, newProfileName, cloneCurrentProfile, renamingProfileId,
    renameProfileDraft, handleSelectProfile, setCreatingProfile, setNewProfileName,
    setCloneCurrentProfile, handleCreateProfile, setRenameProfileDraft, setRenamingProfileId,
    handleRenameProfile, handleDeleteProfile,
  } = machine

  const execution = useBuildRuns({
    setPcPickerOpen, handleScanK8sRef, setRecentBuilds, setK8sImagesByEnv, user, recentBuilds,
    setK8sLogs, profiles, preferences, template, agent, cloud, variables,
  })
  const {
    handleStopRun, handleRetryRunStep, handleRunQuickCommand, handleRunSetup,
    pendingGuard, setPendingGuard, executeRunProjectEnvDirect,
    pendingBuildActionRef,
  } = execution

  const config = useTemplateActions({
    setSearchParams, buildTemplates, isAdmin, user, setPathStatuses, setK8sImagesByEnv,
    setK8sScanStatuses, setSubTab, profiles, template, filters,
  })
  const {
    handleSelectTemplate, setNewTemplatePreset, setCreatingTemplate,
    setShareModalOpen, handleCopyText, allConfigsList, handlePinConfigToHome,
    handleConvertToStructured, handleDeleteConfigById, legacyEnvVarsCount,
    shareModalOpen, handleTogglePublicShare, handleUpdateShare,
  } = config

  useRemoteBuildPreferences({
    user, setLayoutMode, setCardDensity, setCardColumns, setCheckK8sBeforeBuild,
    updateStore, queryNoteId, buildTemplates,
  })

  const liveBuildersByProject = useMemo(() => {
    const map: Record<string, ActiveBuildPresence[]> = {}
    for (const b of activeBuilds) {
      if (!map[b.projectId]) map[b.projectId] = []
      map[b.projectId].push(b)
    }
    return map
  }, [activeBuilds])
  const showRightTerminal = isLg && layoutMode === 'horizontal'

  return (
    <div className="w-full min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5 sm:px-3.5 animate-fade-in-up">
      <div className="flex w-full flex-col gap-3">
        {/* Compact Single-row Top Toolbar */}
        <BuildHeader
          isMobileMode={isMobileMode}
          setPcPickerOpen={setPcPickerOpen}
          navigate={navigate}
          homeProjects={homeProjects}
          setSubTab={setSubTab}
          subTab={subTab}
          user={user}
          profiles={profiles}
          template={template}
          agent={agent}
          terminal={terminal}
          cloud={cloud}
          config={config}
        />

        {/* Local Terminal Agent Update Alert */}
        {hasAgentUpdate && agentHealth && latestAgentVersion && dismissedAgentUpdateVersion !== latestAgentVersion && (
          <AgentUpdateAlert
            latestAgentVersion={latestAgentVersion}
            agentHealth={agentHealth}
            updatingAgent={updatingAgent}
            handleSelfUpdateAgent={handleSelfUpdateAgent}
            setDismissedAgentUpdateVersion={setDismissedAgentUpdateVersion}
          />
        )}

        {loadingNote && !note ? (
          <div className="flex items-center justify-center rounded-2xl border border-line bg-panel p-12 text-sm text-ink-muted">
            <Loader2 size={20} className="mr-2 animate-spin text-accent-text" />
            Đang tải Build Template...
          </div>
        ) : noteError && !note ? (
          <div className="rounded-2xl border border-status-err/30 bg-status-err/10 p-6 text-center text-sm text-status-err">
            {noteError}
          </div>
        ) : null}

        {/* SUB-TAB 1: BUILD & DEPLOY (Full-width compact strip + Vertical / Horizontal split) */}
        {subTab === 'deploy' && note && (
          <div className="flex flex-col gap-3">
            <BuildTopControlStrip
              profiles={storeState.profiles}
              activeProfile={effectiveProfile}
              onlineAgents={onlineAgents}
              selectedRemoteProfileId={selectedRemoteProfileId}
              localAgentConnected={Boolean(agentHealth)}
              isMobileMode={isMobileMode}
              workspaceRoot={effectiveProfile.workspaceRoot}
              pathStatuses={pathStatuses}
              checkingPaths={checkingPaths}
              aiDetectingPaths={aiDetectingPaths}
              autoDeployK8s={autoDeployK8s}
              checkK8sBeforeBuild={checkK8sBeforeBuild}
              k8sScanning={Object.values(k8sScanStatuses).some((s) => s.loading)}
              k8sDiffCount={k8sDiffCount}
              hasUnpinnedK8sEnv={hasUnpinnedK8sEnv}
              setupCount={visibleSetupItems.length}
              layoutMode={layoutMode}
              cardDensity={cardDensity}
              cardColumns={cardColumns}
              versionStrategy={storeState.versionStrategy}
              maxConcurrentRuns={activeProfile.maxConcurrentRuns}
              creatingProfile={creatingProfile}
              newProfileName={newProfileName}
              cloneCurrentProfile={cloneCurrentProfile}
              renamingProfileId={renamingProfileId}
              renameProfileDraft={renameProfileDraft}
              onSelectProfile={handleSelectProfile}
              onOpenPcPicker={() => setPcPickerOpen(true)}
              onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
              onCheckPaths={() => void handleCheckPaths()}
              onAiDetectPaths={() => void handleAiDetectPaths()}
              onToggleAutoDeployK8s={handleToggleAutoDeployK8s}
              onToggleCheckK8sBeforeBuild={handleToggleCheckK8sBeforeBuild}
              onOpenK8sDrawer={() => setK8sDrawerOpen(true)}
              onOpenSetupDrawer={() => setSetupDrawerOpen(true)}
              onChangeLayoutMode={(mode) => {
                setLayoutMode(mode)
                persistUiPrefs(mode, cardDensity, cardColumns)
              }}
              onChangeCardDensity={(density) => {
                setCardDensity(density)
                persistUiPrefs(layoutMode, density, cardColumns)
              }}
              onChangeCardColumns={(cols) => {
                setCardColumns(cols)
                persistUiPrefs(layoutMode, cardDensity, cols)
              }}
              onOpenAgentSettings={() => navigate('/settings?tab=agent')}
              onChangeVersionStrategy={(strategy) => {
                updateStore((prev) => ({ ...prev, versionStrategy: strategy }))
                useUserPrefsStore.getState().patchPrefs('build', { versionStrategy: strategy })
              }}
              onChangeMaxConcurrentRuns={(maxConcurrentRuns) =>
                updateActiveProfile({ maxConcurrentRuns })
              }
              onToggleCreatingProfile={() => {
                setCreatingProfile((v) => !v)
                setNewProfileName('')
              }}
              onChangeNewProfileName={setNewProfileName}
              onChangeCloneCurrentProfile={setCloneCurrentProfile}
              onSubmitCreateProfile={(e) => {
                e.preventDefault()
                const clean = newProfileName.trim()
                if (!clean) {
                  toast.error('Nhập tên profile')
                  return
                }
                handleCreateProfile(clean, cloneCurrentProfile)
                setNewProfileName('')
                setCreatingProfile(false)
              }}
              onCancelCreateProfile={() => setCreatingProfile(false)}
              onStartRenameProfile={(p) => {
                setRenameProfileDraft(p.name)
                setRenamingProfileId(p.id)
              }}
              onChangeRenameProfileDraft={setRenameProfileDraft}
              onSubmitRenameProfile={(e) => {
                e.preventDefault()
                const next = renameProfileDraft.trim()
                setRenamingProfileId(null)
                if (next) handleRenameProfile(activeProfile.id, next)
              }}
              onCancelRenameProfile={() => setRenamingProfileId(null)}
              onDeleteProfile={(p) => void handleDeleteProfile(p)}
            />

            {(accountSessions.length > 0 || activeLocalRuns.length > 0) && (
              <ActiveBuildStatus
                accountSessions={accountSessions}
                activeLocalRuns={activeLocalRuns}
                runs={runs}
                handleStopRun={handleStopRun}
                onlineAgents={onlineAgents}
                agentHealth={agentHealth}
              />
            )}

            {/* Main Split Region: Vertical (stacked) or Horizontal (always-visible right terminal on lg+) */}
            <div
              className={cn(
                'gap-3',
                showRightTerminal
                  ? 'grid grid-cols-1 lg:grid-cols-12 lg:items-start'
                  : 'flex flex-col',
              )}
            >
              {/* Service Cards Pane */}
              <BuildProjectList
                activeNoteId={activeNoteId}
                showRightTerminal={showRightTerminal}
                setSubTab={setSubTab}
                effectiveProfile={effectiveProfile}
                liveBuildersByProject={liveBuildersByProject}
                deployingK8sKeys={deployingK8sKeys}
                handleDeployK8sImage={handleDeployK8sImage}
                handleViewPodLogs={handleViewPodLogs}
                preferences={preferences}
                template={template}
                terminal={terminal}
                cloud={cloud}
                filters={filters}
                variables={variables}
                paths={paths}
                execution={execution}
                config={config}
              />

              {/* Terminal Pane (Desktop inline/docked right; Mobile Radix bottom Sheet) */}
              {(showRightTerminal || terminalOpen || runs.length > 0) && (() => {
                const terminalNode = (
                  <AnsiTerminalPanel
                    runs={runs}
                    activeRunId={activeRunId}
                    onSelectRun={(id) => {
                      setActiveRunId(id)
                      setTerminalCollapsed(false)
                    }}
                    onCloseRun={(id) => {
                      useBuildRuntimeStore.getState().removeRun(id)
                    }}
                    onStopRun={(run) => void handleStopRun(run)}
                    onRetryRunStep={(run, idx, mode) => void handleRetryRunStep(run, idx, mode)}
                    onClearRun={(id) =>
                      setRuns((prev) => prev.map((r) => (r.id === id ? { ...r, lines: [] } : r)))
                    }
                    cwdOptions={cwdOptions}
                    defaultCwd={effectiveProfile.workspaceRoot.trim()}
                    agentConnected={isTargetConnected}
                    agentEnabled={agentEnabled}
                    onConnectAgent={() =>
                      isMobileMode ? setPcPickerOpen(true) : void handleOpenLocalAgent()
                    }
                    onDisconnectAgent={handleDisconnectAgent}
                    onRunQuickCommand={(cmd, cwd) => void handleRunQuickCommand(cmd, cwd)}
                    collapsed={terminalCollapsed}
                    onToggleCollapsed={() => setTerminalCollapsed(!terminalCollapsed)}
                    maxConcurrentRuns={activeProfile.maxConcurrentRuns}
                    fillHeight={showRightTerminal && !terminalCollapsed}
                    className={
                      showRightTerminal
                        ? terminalCollapsed
                          ? undefined
                          : 'h-[calc(100vh-13.5rem)]'
                        : 'max-h-[80dvh] lg:max-h-none'
                    }
                  />
                )
                if (isLg) {
                  return (
                    <div
                      className={cn(
                        showRightTerminal
                          ? 'min-w-0 lg:col-span-5 lg:sticky lg:top-2'
                          : 'min-w-0',
                      )}
                    >
                      {terminalNode}
                    </div>
                  )
                }
                return (
                  <Sheet
                    open={terminalOpen && !terminalCollapsed}
                    onOpenChange={(open) => {
                      if (!open) setTerminalCollapsed(true)
                    }}
                  >
                    <SheetContent
                      side="bottom"
                      hideCloseButton
                      className="max-h-[85dvh] border-none bg-transparent px-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] shadow-none"
                    >
                      <SheetTitle className="sr-only">Terminal output</SheetTitle>
                      {terminalNode}
                    </SheetContent>
                  </Sheet>
                )
              })()}
            </div>
          </div>
        )}

        {/* SUB-TAB 2: STRUCTURED CONFIGURATION MANAGER */}
        {subTab === 'editor' && note && (
          <Suspense
            fallback={
              <div className="flex items-center justify-center p-10 text-xs text-ink-muted">
                <Loader2 size={18} className="mr-2 animate-spin text-accent-text" /> Đang tải trình cấu hình...
              </div>
            }
          >
            <BuildStructuredEditor
              note={note}
              schema={schema}
              isStructured={isStructured}
              canEdit={canEditNote}
              isOwner={isOwner}
              editorEmail={user?.email ?? user?.displayName ?? null}
              allConfigs={allConfigsList}
              activeHomeConfigId={activeProfile.defaultTemplateId || activeNoteId}
              profiles={storeState.profiles}
              activeProfile={effectiveProfile}
              onSelectProfile={handleSelectProfile}
              onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
              onSavePathOverride={handleSavePathOverride}
              onSelectConfig={handleSelectTemplate}
              onPinConfigToHome={handlePinConfigToHome}
              onOpenCreateConfig={
                user && !isReadOnlyPublic
                  ? () => {
                      setNewTemplatePreset(!isStructured && note ? 'convert-current' : 'dual-docker')
                      setCreatingTemplate(true)
                    }
                  : undefined
              }
              onSaved={(saved) => setNote(saved)}
              onConvertToStructured={handleConvertToStructured}
              onDelete={
                (isAdmin || isOwner) && note.type === 'build'
                  ? () => void handleDeleteConfigById(note.id, note.title || 'Cấu hình')
                  : undefined
              }
              onDeleteConfig={
                user && !isReadOnlyPublic
                  ? (id, title) => void handleDeleteConfigById(id, title)
                  : undefined
              }
            />
          </Suspense>
        )}

        {/* SUB-TAB 3: ENV / BIẾN (Split: Shared Global Env vs Profile-Scoped Paths) */}
        {subTab === 'env' && note && (
          <BuildEnvTab
            schema={schema}
            envDrafts={envDrafts}
            savingEnv={savingEnv}
            canEdit={canEditNote}
            isAdmin={isAdmin}
            sharedEnv={cloudSharedEnv}
            legacyEnvVarsCount={legacyEnvVarsCount}
            onMigrateLegacyEnv={isAdmin ? () => void handleMigrateLegacyEnv() : undefined}
            onUpsertSharedEnv={isAdmin ? handleUpsertSharedEnv : undefined}
            onDeleteSharedEnv={isAdmin ? handleDeleteSharedEnv : undefined}
            profiles={storeState.profiles}
            activeProfile={effectiveProfile}
            configTitle={note.title}
            pathEnvEntries={profilePathEnvEntries}
            onChangeDraft={(key, value) => setEnvDrafts((prev) => ({ ...prev, [key]: value }))}
            onSaveUpdates={(updates) => void handleSaveEnvUpdates(updates)}
            onRenameKey={(oldKey, newKey) => void handleRenameEnvKey(oldKey, newKey)}
            onSelectProfile={handleSelectProfile}
            onChangeWorkspaceRoot={(nextRoot) => updateActiveConfigBinding({ workspaceRoot: nextRoot })}
            onSavePathOverride={handleSavePathOverride}
            onRemovePathOverride={(projectId) => handleSavePathOverride(projectId, '')}
            onUpdateProfileEnvVars={(envVars) => updateActiveConfigBinding({ envVars })}
            canAiDetectPaths={isTargetConnected}
            aiDetectingPaths={aiDetectingPaths}
            onAiDetectPaths={() => void handleAiDetectPaths()}
          />
        )}
      </div>

      {/* Slide-over / Bottom-sheet K8s Drawer */}
      <Sheet open={k8sDrawerOpen} onOpenChange={setK8sDrawerOpen}>
        <SheetContent
          side="right"
          responsiveBottom
          hideCloseButton
          className="bg-panel sm:w-[440px]"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
            <SheetTitle className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              <ScanSearch size={16} className="text-accent-text" />
              K8s / YAML &amp; Cloud Kubeconfig
            </SheetTitle>
            <button
              type="button"
              onClick={() => setK8sDrawerOpen(false)}
              aria-label="Đóng"
              className="rounded-lg p-1 text-ink-muted hover:bg-rail hover:text-ink"
            >
              <X size={16} />
            </button>
          </div>
            <div className="flex-1 overflow-y-auto p-3">
              <K8sCheckPanel
                schema={schema}
                k8sConfigs={effectiveProfile.k8sConfigs ?? {}}
                scanStatuses={k8sScanStatuses}
                driftItems={k8sDriftItems}
                logs={k8sLogs}
                agentConnected={isTargetConnected}
                agentVersion={agentHealth?.version}
                canEdit={canEditNote}
                isAdmin={isAdmin}
                cloudK8sConfigs={cloudK8sByEnv}
                onUploadCloudK8s={handleUploadCloudK8s}
                onDeleteCloudK8s={handleDeleteCloudK8s}
                savingOverwrite={savingK8sOverwrite}
                deployingKeys={deployingK8sKeys}
                activeProfileName={effectiveProfile.name}
                modalOpen={k8sModalOpen}
                modalActiveTab={k8sModalTab}
                onOpenModal={(tab) => {
                  setK8sModalTab(tab)
                  setK8sModalOpen(true)
                }}
                onCloseModal={() => setK8sModalOpen(false)}
                onSelectModalTab={setK8sModalTab}
                onUpdateEnvConfig={handleUpdateK8sEnvConfig}
                onSaveEnvFiles={handleSaveK8sFiles}
                onClearEnvFile={handleClearK8sFile}
                onScanAll={() => void handleScanK8s()}
                onScanEnv={(envId) => void handleScanK8s(envId)}
                onOverwriteItems={handleOverwriteFromK8s}
                onDeployK8sImage={handleDeployK8sImage}
                onCopyKubectlCommand={handleCopyKubectlCommand}
                onViewPodLogs={(item) =>
                  handleViewPodLogs({
                    envId: item.envId,
                    namespace: item.namespace,
                    workload: item.workload,
                  })
                }
                onRestoreLog={handleRestoreK8sLog}
                onClearLogs={handleClearK8sLogs}
              />
            </div>
        </SheetContent>
      </Sheet>

      {/* Slide-over / Bottom-sheet Setup Drawer */}
      <BuildSetupDrawer
        open={setupDrawerOpen}
        onClose={() => setSetupDrawerOpen(false)}
        setupItems={visibleSetupItems}
        allProjects={schema.projects}
        feProjects={feProjects}
        selectedSetupProjectId={selectedSetupProjectId}
        onChangeSelectedSetupProjectId={setSelectedSetupProjectId}
        profile={effectiveProfile}
        resolvedBuildVars={resolvedBuildVars}
        onCopyText={(text, label) => void handleCopyText(text, label)}
        onRunSetup={(name, commands, cwd, allowHomeFallback) =>
          void handleRunSetup(name, commands, cwd, allowHomeFallback)
        }
      />

      {/* Modals, Mobile Live Run Bar & Share Sheet */}
      <BuildModalsHost
        pendingGuard={pendingGuard}
        setPendingGuard={setPendingGuard}
        k8sDriftByProject={k8sDriftByProject}
        handleDeployK8sImage={handleDeployK8sImage}
        executeRunProjectEnvDirect={executeRunProjectEnvDirect}
        canEditNote={canEditNote}
        schema={schema}
        setK8sLogs={setK8sLogs}
        effectiveProfile={effectiveProfile}
        activeNoteId={activeNoteId}
        templateCurrentVars={templateCurrentVars}
        user={user}
        setRecentBuilds={setRecentBuilds}
        sendTemplateLiveMessage={sendTemplateLiveMessage}
        loadNote={loadNote}
        aiPathModal={aiPathModal}
        setAiPathModal={setAiPathModal}
        handleApplyAiDetectedPaths={handleApplyAiDetectedPaths}
        subTab={subTab}
        terminalOpen={terminalOpen}
        terminalCollapsed={terminalCollapsed}
        runs={runs}
        activeRunId={activeRunId}
        runningCount={runningCount}
        queuedCount={queuedCount}
        setActiveRunId={setActiveRunId}
        setTerminalOpen={setTerminalOpen}
        setTerminalCollapsed={setTerminalCollapsed}
        handleStopRun={handleStopRun}
        pcPickerOpen={pcPickerOpen}
        setPcPickerOpen={setPcPickerOpen}
        onlineAgents={onlineAgents}
        cloudProfiles={cloudProfiles}
        refreshingAgents={refreshingAgents}
        handleRefreshOnlineAgents={handleRefreshOnlineAgents}
        selectedRemoteProfileId={selectedRemoteProfileId}
        agentHealthAvailable={Boolean(agentHealth)}
        isMobileMode={isMobileMode}
        onSelectLocalAgent={() => {
          lastPreferredRemoteProfileIdRef.current = null
          selectedRemoteProfileIdRef.current = null
          setSelectedRemoteProfileId(null)
          const pending = pendingBuildActionRef.current
          pendingBuildActionRef.current = null
          pending?.(null)
        }}
        onSelectRemoteAgent={(agent) => {
          selectRemotePc(agent)
          toast.success(`Đã chọn PC: ${agent.machineName}`)
          const pending = pendingBuildActionRef.current
          pendingBuildActionRef.current = null
          if (pending) {
            window.setTimeout(() => pending(agent.profileId), 50)
          }
        }}
        onClosePcPicker={() => {
          pendingBuildActionRef.current = null
          setPcPickerOpen(false)
        }}
        shareModalOpen={shareModalOpen}
        setShareModalOpen={setShareModalOpen}
        note={note}
        isOwner={isOwner}
        handleTogglePublicShare={handleTogglePublicShare}
        handleUpdateShare={handleUpdateShare}
      />
    </div>
  )
}
