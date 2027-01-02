import { ShellApiEditor } from './ShellApiEditor'
import { ShellMetadata } from './ShellMetadata'
import { ShellTextEditor } from './ShellTextEditor'
import { useShellDraft } from './useShellDraft'
import { useCommandLibrary } from './useCommandLibrary'
import { useShellVariables } from './useShellVariables'
import { useTokenCache } from './useTokenCache'
import { useShellTransport } from './useShellTransport'
import { useCommandEditor } from './useCommandEditor'
import { useShellCommands } from './useShellCommands'
import { useExternalCommand } from './useExternalCommand'
import { useShellExecution } from './useShellExecution'
import { ShellHeader } from './ShellHeader'
import { ShellName } from './ShellName'
import { ShellRequest } from './ShellRequest'
import { ShellVariables } from './ShellVariables'
import { ShellPreview } from './ShellPreview'
import { ShellActions } from './ShellActions'
import { useShellResult } from './useShellResult'
import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  AlertTriangle, Plus
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type CloudShellCommand,
  type OnlinePcAgent
} from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'
import { tryExtractJsonPayload } from './JsonResponseViewer'
import ShellResponsePanel from './ShellResponsePanel'
import ShellCommandSidebar from './ShellCommandSidebar'
import {
  parseCurlOutput
} from '../curlParser'
import { parseHistoryExitCode } from './shellTemplates'

interface BuildShellTabProps {
  commands: CloudShellCommand[]
  mode?: 'all' | 'shell-only' | 'api-only'
  hideExecutionBar?: boolean
  onOpenPodApiTool?: () => void
  totalApiCommandsCount?: number
  currentUserId: string
  isAdmin: boolean
  sharedEnv: CloudSharedEnvItem[]
  templateVars: Record<string, string>
  profileEnvVars: Record<string, string>
  pathEnvMap: Record<string, string>
  cwdOptions: Array<{ label: string; value: string }>
  defaultCwd: string
  activeProfileName: string
  localAgentShell: string | null
  onlineAgents: OnlinePcAgent[]
  selectedRemoteProfileId: string | null
  localAgentConnected: boolean
  localAgentUrl?: string
  localAgentToken?: string
  localAgentVersion?: string
  activeTemplateId?: string
  activeTemplateTitle?: string
  allTemplateOptions?: Array<{ id: string; title: string }>
  cloudK8sConfigs?: CloudK8sConfigMeta[]
  localK8sConfigs?: Record<string, K8sEnvConfig>
  tokenPresets?: CloudApiTokenPreset[]
  onTokenPresetsChange?: (next: CloudApiTokenPreset[]) => void
  onUpgradeAgent?: () => void
  onOpenK8sSetup?: () => void
  isMobileMode: boolean
  initialDraftCommand?: string | null
  onConsumeInitialDraft?: () => void
  externalSelectCommandId?: string | null
  onConsumeExternalSelectCommand?: () => void
  onOpenAuthConfigTab?: (opts?: {
    presetId?: string
    createNew?: boolean
    preferredEnv?: string
  }) => void
  controlledEnvFilter?: 'ALL' | 'sit' | 'uat'
  onControlledEnvFilterChange?: (next: 'ALL' | 'sit' | 'uat') => void
  onOpenPcPicker: () => void
  onConnectLocalAgent: () => void
  onGoToEnvTab: () => void
  onCommandsChange: (next: CloudShellCommand[]) => void
  onRunCommand: (opts: {
    command: string
    cwd: string
    parseHttpMeta: boolean
    maskedValues: string[]
    signal?: AbortSignal
    onOutputChunk?: (chunk: string) => void
    onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
  }) => Promise<void>
}

function BuildShellTabInner({
  commands,
  mode = 'all',
  hideExecutionBar = false,
  onOpenPodApiTool,
  totalApiCommandsCount,
  currentUserId,
  isAdmin,
  sharedEnv,
  templateVars,
  profileEnvVars,
  pathEnvMap,
  cwdOptions,
  defaultCwd,
  activeProfileName,
  localAgentShell,
  localAgentConnected,
  localAgentUrl = 'http://127.0.0.1:17420',
  localAgentToken = '',
  localAgentVersion,
  activeTemplateId = '',
  activeTemplateTitle = '',
  allTemplateOptions = [],
  cloudK8sConfigs = [],
  localK8sConfigs = {},
  tokenPresets = [],
  onTokenPresetsChange,
  onUpgradeAgent,
  onOpenK8sSetup,
  onlineAgents,
  selectedRemoteProfileId,
  isMobileMode,
  initialDraftCommand,
  onConsumeInitialDraft,
  externalSelectCommandId,
  onConsumeExternalSelectCommand,
  onOpenAuthConfigTab,
  controlledEnvFilter,
  onControlledEnvFilterChange,
  onOpenPcPicker,
  onConnectLocalAgent,
  onGoToEnvTab,
  onCommandsChange,
  onRunCommand,
}: BuildShellTabProps) {
  const commandsRef = useRef(commands)
  commandsRef.current = commands
  const resultPanelRef = useRef<HTMLDivElement | null>(null)
  const result = useShellResult()
  const {
    abortControllerRef, setSelectedHistoryIdx, lastKind, running, streamedRaw,
    lastRaw, lastParsed, lastExitCode, clearResult, setStreamedRaw, setLastKind,
    setLastParsed, setLastExitCode, setLastDurationMs, setLastMachineName,
    setLastRaw, setResponseTab, lastStderr, lastDurationMs, lastPodLabel,
    lastMachineName, responseTab, stepTimeline, wrapOutput, setWrapOutput,
    selectedHistoryIdx,
  } = result

  const draft = useShellDraft({
    controlledEnvFilter, mode, defaultCwd, activeTemplateId, initialDraftCommand,
    setSelectedHistoryIdx, onConsumeInitialDraft, commands, currentUserId, isAdmin,
    cwdOptions,
  })
  const {
    visibleCommands, setScopeFilter, scopeFilter, envFilter, draftKind,
    selectedCmd, draftCommand, targetMode, selectedId, isSideBySide, setMobilePane,
    setEnvFilter, canModifySelected, draftCwd, mobilePane, wideResponse,
    setWideResponse, toggleSplitLayout,
  } = draft
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number.parseInt(window.localStorage.getItem('tool-note:pod-api-sidebar-w') || '', 10)
      if (Number.isFinite(saved)) return Math.min(620, Math.max(320, saved))
    } catch {
      // ignore storage errors
    }
    return 380
  })
  const [metaPopoverOpen, setMetaPopoverOpen] = useState(false)
  const [authQuickPopoverOpen, setAuthQuickPopoverOpen] = useState(false)
  const [tracePopoverOpen, setTracePopoverOpen] = useState(false)
  const [cardCtxMenu, setCardCtxMenu] = useState<{
    cmd: CloudShellCommand
    x: number
    y: number
  } | null>(null)
  const [rawCtxMenu, setRawCtxMenu] = useState<{ x: number; y: number } | null>(null)

  // Result viewer

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort()
      abortControllerRef.current = null
    }
  }, [])

  const library = useCommandLibrary({ mode, tokenPresets, draft })
  const {
    filteredList, effectiveEnvFilter, setGroupFilter, setTokenFilter,
    tokenPresetMap, personalCount, sharedCount, sitCount, uatCount, scopeCommands,
    search, setSearch, filterPopoverOpen, setFilterPopoverOpen, tokenFilter,
    treeMode, setTreeMode, groupFilter, tokenFilterOptions, treeExpandCtrl,
    setTreeExpandCtrl, availableGroups, envFilteredCommands, groupCounts,
    visibleQuickTemplates, treeNodes, handleFilterByPresetId, groupSuggestions,
  } = library

  // Merge all 4 variable sources with exact precedence:
  // sharedEnv (lowest) < profileEnvVars < pathEnvMap < templateVars (highest)
  const variables = useShellVariables({
    sharedEnv, profileEnvVars, pathEnvMap, templateVars, mode, effectiveEnvFilter, draft,
  })
  const { varCounts, resolvedPreview, varMetaList, curlSummary } = variables
  const tokens = useTokenCache({ tokenPresets, draft })

  const transport = useShellTransport({
    selectedRemoteProfileId, onlineAgents, localAgentConnected, currentUserId, localAgentUrl,
    localAgentToken, localAgentVersion, activeProfileName, localAgentShell, activeTemplateId,
    cloudK8sConfigs, localK8sConfigs, onRunCommand, draftCwd, defaultCwd, isMobileMode,
    onOpenPcPicker, onConnectLocalAgent, result,
  })
  const { hasActiveTarget, targetLabel } = transport

  const activeResultKind = lastKind ?? draftKind
  const hasResultContent = Boolean(running ? streamedRaw : lastRaw)
  const headerCount = lastParsed ? Object.keys(lastParsed.headers).length : 0

  function scrollResultIntoViewIfNeeded() {
    if (!isSideBySide || window.innerWidth < 1024) {
      requestAnimationFrame(() => {
        resultPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }
  }
  const extractedJson = useMemo(() => {
    if (running) return { ok: false as const }
    if (activeResultKind === 'curl' && lastParsed?.isJson) {
      return tryExtractJsonPayload(lastParsed.body)
    }
    return tryExtractJsonPayload(lastRaw)
  }, [activeResultKind, lastParsed, lastRaw, running])
  const isCurlNetworkError =
    activeResultKind === 'curl' &&
    lastExitCode !== null &&
    lastExitCode !== 0 &&
    lastExitCode !== 130 &&
    (!lastParsed || lastParsed.statusCode === 0)

  const editor = useCommandEditor({
    mode, varCounts, defaultCwd, activeTemplateId, controlledEnvFilter,
    externalSelectCommandId, commands, onControlledEnvFilterChange,
    onConsumeExternalSelectCommand, result, draft, library,
  })
  const {
    handleNewDraft, switchEditorMode, handleApplyTemplate, loadCommandIntoEditor,
    handleDuplicateCommand, handleJumpToCommand,
  } = editor

  const actions = useShellCommands({ onCommandsChange, commandsRef, handleNewDraft, tokenPresetMap, draft })
  const {
    handleSave, handleTogglePin, handleDelete, handleRenameCommand,
    handleSelectAndPersistTokenPreset,
  } = actions

  const external = useExternalCommand({ tokenPresetMap, draft, variables, tokens, transport })
  const { handleCopyExternalCommand } = external

  const execution = useShellExecution({
    scrollResultIntoViewIfNeeded, isMobileMode, onlineAgents, onOpenPcPicker,
    onConnectLocalAgent, tokenPresets, activeProfileName, onCommandsChange, commandsRef,
    defaultCwd, onRunCommand, result, draft, variables, tokens, transport,
  })
  const { handleExecute, testingToken } = execution

  function handleEditorKeyDown(e: React.KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault()
      void handleExecute()
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void handleSave(Boolean(selectedCmd && !canModifySelected))
    }
  }

  function handleHistoryClick(entry: CloudShellCommand['history'][number], idx: number) {
    if (!selectedCmd) return
    const parsed = selectedCmd.kind === 'curl' ? parseCurlOutput(entry.snippet, entry.durationMs) : null
    setSelectedHistoryIdx(idx)
    setLastRaw(entry.snippet)
    setStreamedRaw(entry.snippet)
    setLastKind(selectedCmd.kind)
    setLastParsed(parsed)
    setLastExitCode(parseHistoryExitCode(entry.status))
    setLastDurationMs(entry.durationMs)
    setLastMachineName(entry.machineName || entry.ranBy)
    if (selectedCmd.kind === 'curl') {
      setResponseTab(parsed?.isJson ? 'body' : 'raw')
    } else {
      setResponseTab('raw')
    }
  }

  const renderActionButtons = (compact = false) => (
    <ShellActions
      compact={compact}
      isMobileMode={isMobileMode}
      onlineAgents={onlineAgents}
      handleExecute={handleExecute}
      result={result}
      draft={draft}
      transport={transport}
      actions={actions}
    />
  )

  function handleStartSidebarResize(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarWidth
    let latestW = startW
    const onMove = (ev: PointerEvent) => {
      latestW = Math.min(620, Math.max(320, startW + (ev.clientX - startX)))
      setSidebarWidth(latestW)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      try {
        window.localStorage.setItem('tool-note:pod-api-sidebar-w', String(latestW))
      } catch {
        // ignore storage errors
      }
      useUserPrefsStore.getState().patchPrefs('podApi', { sidebarWidth: latestW }, { debounceMs: 800 })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const getStatusClass = (status: string) => {
    const s = (status || '').trim()
    if (/^2\d\d$/.test(s)) return 'text-emerald-600 dark:text-emerald-400'
    if (/^[34]\d\d$/.test(s)) return 'text-amber-600 dark:text-amber-400'
    if (/^5\d\d$/.test(s) || /^exit\s+[1-9]/i.test(s)) return 'text-red-500 dark:text-red-400'
    return 'text-ink-muted'
  }

  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2',
        mode === 'api-only' && 'lg:h-full lg:min-h-0 lg:flex-1 lg:overflow-hidden',
      )}
      onKeyDown={handleEditorKeyDown}
    >
      {/* Execution Bar (Mode + Target PC + Env shortcut) */}
      {!hideExecutionBar && (
        <ShellHeader
          mode={mode}
          switchEditorMode={switchEditorMode}
          draftKind={draftKind}
          onOpenPodApiTool={onOpenPodApiTool}
          totalApiCommandsCount={totalApiCommandsCount}
          isMobileMode={isMobileMode}
          onlineAgents={onlineAgents}
          onGoToEnvTab={onGoToEnvTab}
          varCounts={varCounts}
          transport={transport}
        />
      )}

      {/* Mobile Pane Switcher (< lg) */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-panel p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('library')}
          className={cn(
            'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition',
            mobilePane === 'library'
              ? 'bg-accent text-white shadow-sm'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          <span>Kho lệnh ({visibleCommands.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('editor')}
          className={cn(
            'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition',
            mobilePane === 'editor'
              ? 'bg-accent text-white shadow-sm'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          <span>Soạn &amp; Chạy</span>
          {(running || lastRaw) && (
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                running ? 'animate-pulse bg-emerald-400' : 'bg-emerald-500',
              )}
            />
          )}
        </button>
      </div>

      {/* Main Workspace: 3-column IDE split in api-only mode, 2-column in shell/all mode */}
      <div
        className={cn(
          'min-w-0',
          mode === 'api-only'
            ? 'flex flex-col gap-2.5 lg:h-full lg:min-h-0 lg:flex-1 lg:flex-row lg:gap-0 lg:overflow-hidden'
            : 'grid grid-cols-1 gap-3 lg:grid-cols-12',
        )}
      >
        {/* Left Library Column */}
        <ShellCommandSidebar
          mode={mode}
          sidebarWidth={sidebarWidth}
          mobilePane={mobilePane}
          scopeFilter={scopeFilter}
          setScopeFilter={setScopeFilter}
          personalCount={personalCount}
          sharedCount={sharedCount}
          handleNewDraft={handleNewDraft}
          controlledEnvFilter={controlledEnvFilter}
          sitCount={sitCount}
          uatCount={uatCount}
          scopeCommands={scopeCommands}
          envFilter={envFilter}
          setEnvFilter={setEnvFilter}
          search={search}
          setSearch={setSearch}
          filterPopoverOpen={filterPopoverOpen}
          setFilterPopoverOpen={setFilterPopoverOpen}
          tokenFilter={tokenFilter}
          setTokenFilter={setTokenFilter}
          treeMode={treeMode}
          setTreeMode={setTreeMode}
          groupFilter={groupFilter}
          setGroupFilter={setGroupFilter}
          tokenFilterOptions={tokenFilterOptions}
          treeExpandCtrl={treeExpandCtrl}
          setTreeExpandCtrl={setTreeExpandCtrl}
          availableGroups={availableGroups}
          envFilteredCommands={envFilteredCommands}
          groupCounts={groupCounts}
          tokenPresetMap={tokenPresetMap}
          visibleQuickTemplates={visibleQuickTemplates}
          handleApplyTemplate={handleApplyTemplate}
          filteredList={filteredList}
          treeNodes={treeNodes}
          selectedId={selectedId}
          running={running}
          effectiveEnvFilter={effectiveEnvFilter}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          loadCommandIntoEditor={loadCommandIntoEditor}
          handleExecute={handleExecute}
          handleDuplicateCommand={handleDuplicateCommand}
          handleTogglePin={handleTogglePin}
          handleDelete={handleDelete}
          handleFilterByPresetId={handleFilterByPresetId}
          handleRenameCommand={handleRenameCommand}
          handleCopyExternalCommand={handleCopyExternalCommand}
          setCardCtxMenu={setCardCtxMenu}
          getStatusClass={getStatusClass}
          handleStartSidebarResize={handleStartSidebarResize}
        />

        {/* Center Request + Right Response Area */}
        <section
          className={cn(
            'min-w-0 gap-2.5',
            mode === 'api-only'
              ? isSideBySide
                ? 'flex-col lg:h-full lg:min-h-0 lg:flex-1 lg:flex-row lg:overflow-hidden'
                : 'flex-col lg:h-full lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:pr-0.5'
              : 'flex-col gap-3 lg:col-span-8 xl:col-span-9',
            mobilePane === 'editor' ? 'flex' : 'hidden lg:flex',
          )}
        >
          <div
            className={cn(
              'rounded-2xl border border-line bg-panel shadow-sm',
              isSideBySide
                ? 'flex min-w-0 flex-1 flex-col overflow-hidden lg:h-full lg:min-h-0'
                : 'space-y-3 p-3.5 sm:p-4',
            )}
          >
            {/* Top Bar: in api-only mode, clean Title + Metadata Popover + Save + More menu */}
            {mode === 'api-only' ? (
              <ShellName
                metaPopoverOpen={metaPopoverOpen}
                setMetaPopoverOpen={setMetaPopoverOpen}
                groupSuggestions={groupSuggestions}
                handleNewDraft={handleNewDraft}
                onGoToEnvTab={onGoToEnvTab}
                draft={draft}
                actions={actions}
                external={external}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-ink">
                    {selectedCmd ? `Đang sửa: ${selectedCmd.name}` : 'Tạo lệnh mới'}
                  </span>
                  {selectedCmd && !canModifySelected && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                      Chỉ xem · Lệnh dùng chung của {selectedCmd.ownerName || 'đồng nghiệp'}
                    </span>
                  )}
                </div>
                {selectedCmd && (
                  <button
                    type="button"
                    onClick={() => handleNewDraft()}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-ground px-2.5 py-1 text-[11px] font-semibold text-ink-muted hover:border-accent/40 hover:text-accent-text"
                  >
                    <Plus size={12} /> Lệnh mới
                  </button>
                )}
              </div>
            )}

            <div className={cn('space-y-2.5', isSideBySide && 'flex min-h-0 flex-1 flex-col overflow-y-auto p-3')}>

            {/* Labeled metadata inputs (only shown outside api-only mode; api-only uses inline header + Popover) */}
            {mode !== 'api-only' && (
              <ShellMetadata
                groupSuggestions={groupSuggestions}
                draft={draft}
              />
            )}

            {/* Adaptive Command Editor */}
            {mode === 'api-only' && draftKind === 'curl' ? (
              <ShellApiEditor
                isMobileMode={isMobileMode}
                onlineAgents={onlineAgents}
                handleJumpToCommand={handleJumpToCommand}
                activeTemplateId={activeTemplateId}
                activeTemplateTitle={activeTemplateTitle}
                allTemplateOptions={allTemplateOptions}
                cloudK8sConfigs={cloudK8sConfigs}
                localK8sConfigs={localK8sConfigs}
                onUpgradeAgent={onUpgradeAgent}
                onOpenK8sSetup={onOpenK8sSetup}
                authQuickPopoverOpen={authQuickPopoverOpen}
                setAuthQuickPopoverOpen={setAuthQuickPopoverOpen}
                onOpenAuthConfigTab={onOpenAuthConfigTab}
                handleSelectAndPersistTokenPreset={handleSelectAndPersistTokenPreset}
                tokenPresets={tokenPresets}
                resolvedPreview={resolvedPreview}
                onGoToEnvTab={onGoToEnvTab}
                draft={draft}
                library={library}
                tokens={tokens}
                transport={transport}
                execution={execution}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
                onTokenPresetsChange={onTokenPresetsChange}
                cwdOptions={cwdOptions}
                variables={variables}
                external={external}
                result={result}
              />
            ) : draftKind === 'curl' ? (
              <ShellRequest
                mode={mode}
                curlSummary={curlSummary}
                activeTemplateId={activeTemplateId}
                activeTemplateTitle={activeTemplateTitle}
                allTemplateOptions={allTemplateOptions}
                cloudK8sConfigs={cloudK8sConfigs}
                localK8sConfigs={localK8sConfigs}
                onUpgradeAgent={onUpgradeAgent}
                onOpenK8sSetup={onOpenK8sSetup}
                tokenPresets={tokenPresets}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
                handleSelectAndPersistTokenPreset={handleSelectAndPersistTokenPreset}
                onTokenPresetsChange={onTokenPresetsChange}
                handleJumpToCommand={handleJumpToCommand}
                onOpenAuthConfigTab={onOpenAuthConfigTab}
                cwdOptions={cwdOptions}
                draft={draft}
                library={library}
                tokens={tokens}
                transport={transport}
                external={external}
                execution={execution}
              />
            ) : (
              <ShellTextEditor
                cwdOptions={cwdOptions}
                draft={draft}
              />
            )}

            {/* Unified Variable Bar (outside api-only mode; in api-only it lives inside the cURL & Tuỳ chọn tab) */}
            {mode !== 'api-only' && varMetaList.length > 0 && (
              <ShellVariables
                onGoToEnvTab={onGoToEnvTab}
                draft={draft}
                variables={variables}
              />
            )}

            {/* Missing variable warning (outside api-only mode; in api-only it sits directly under the URL bar) */}
            {mode !== 'api-only' && resolvedPreview.missingVars.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span className="break-words">
                    Biến chưa khai báo:{' '}
                    <code className="font-mono font-semibold">
                      {resolvedPreview.missingVars.map((v) => `{{${v}}}`).join(', ')}
                    </code>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onGoToEnvTab}
                  className="shrink-0 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                >
                  Mở tab Env
                </button>
              </div>
            )}

            {/* Preview rendered command (outside api-only mode) */}
            {mode !== 'api-only' && draftCommand.trim() && (
              <ShellPreview
                resolvedPreview={resolvedPreview}
                draft={draft}
                external={external}
              />
            )}

            {/* Action buttons (kept at bottom in shell/all mode; already in header/URL bar for api-only) */}
            {mode !== 'api-only' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                <span className="hidden text-[10px] text-ink-muted sm:inline">
                  Phím tắt: <code className="rounded bg-ground px-1">Ctrl+Enter</code> chạy ·{' '}
                  <code className="rounded bg-ground px-1">Ctrl+S</code> lưu
                </span>
                {renderActionButtons(false)}
              </div>
            )}
            </div>
          </div>

          {/* Output / Response Viewer */}
          <ShellResponsePanel
            mode={mode}
            isSideBySide={isSideBySide}
            wideResponse={wideResponse}
            setWideResponse={setWideResponse}
            toggleSplitLayout={toggleSplitLayout}
            resultPanelRef={resultPanelRef}
            running={running}
            testingToken={testingToken}
            targetMode={targetMode}
            draftKind={draftKind}
            draftCommand={draftCommand}
            targetLabel={targetLabel}
            hasActiveTarget={hasActiveTarget}
            activeResultKind={activeResultKind}
            lastParsed={lastParsed}
            lastRaw={lastRaw}
            lastStderr={lastStderr}
            lastExitCode={lastExitCode}
            lastDurationMs={lastDurationMs}
            lastPodLabel={lastPodLabel}
            lastMachineName={lastMachineName}
            streamedRaw={streamedRaw}
            responseTab={responseTab}
            setResponseTab={setResponseTab}
            headerCount={headerCount}
            extractedJson={extractedJson}
            stepTimeline={stepTimeline}
            tracePopoverOpen={tracePopoverOpen}
            setTracePopoverOpen={setTracePopoverOpen}
            hasResultContent={hasResultContent}
            wrapOutput={wrapOutput}
            setWrapOutput={setWrapOutput}
            clearResult={clearResult}
            isCurlNetworkError={isCurlNetworkError}
            selectedCmd={selectedCmd}
            selectedHistoryIdx={selectedHistoryIdx}
            handleHistoryClick={handleHistoryClick}
            handleExecute={handleExecute}
            cardCtxMenu={cardCtxMenu}
            setCardCtxMenu={setCardCtxMenu}
            rawCtxMenu={rawCtxMenu}
            setRawCtxMenu={setRawCtxMenu}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            loadCommandIntoEditor={loadCommandIntoEditor}
            handleRenameCommand={handleRenameCommand}
            handleDuplicateCommand={handleDuplicateCommand}
            handleTogglePin={handleTogglePin}
            handleDelete={handleDelete}
          />
        </section>
      </div>
    </div>
  )
}

const BuildShellTab = memo(BuildShellTabInner)
export default BuildShellTab
