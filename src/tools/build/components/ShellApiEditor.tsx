import { useShellDraft } from './useShellDraft'
import { useCommandLibrary } from './useCommandLibrary'
import { useShellVariables } from './useShellVariables'
import { useTokenCache } from './useTokenCache'
import { useShellTransport } from './useShellTransport'
import { useExternalCommand } from './useExternalCommand'
import { useShellExecution } from './useShellExecution'
import { ShellAuth } from './ShellAuth'
import { ShellOptions } from './ShellOptions'
import { useShellResult } from './useShellResult'
import { ChevronDown, Play, RefreshCw, Square, Wifi } from 'lucide-react'
import toast from 'react-hot-toast'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta, type CloudShellCommand,
  type OnlinePcAgent
} from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'
import ApiTokenPresetBar from './ApiTokenPresetBar'
import StructuredHttpParamsEditor from './StructuredHttpParamsEditor'

interface Props {
  isMobileMode: boolean
  onlineAgents: OnlinePcAgent[]
  handleJumpToCommand: (target: CloudShellCommand, rememberCurrent?: boolean) => void
  activeTemplateId: string
  activeTemplateTitle: string
  allTemplateOptions: { id: string; title: string; }[]
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  onUpgradeAgent: (() => void) | undefined
  onOpenK8sSetup: (() => void) | undefined
  authQuickPopoverOpen: boolean
  setAuthQuickPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>
  onOpenAuthConfigTab: ((opts?: { presetId?: string; createNew?: boolean; preferredEnv?: string; }) => void) | undefined
  handleSelectAndPersistTokenPreset: (nextPresetId: string) => Promise<void>
  tokenPresets: CloudApiTokenPreset[]
  resolvedPreview: { execCommand: string; previewCommand: string; missingVars: string[]; }
  onGoToEnvTab: () => void
  draft: ReturnType<typeof useShellDraft>
  library: ReturnType<typeof useCommandLibrary>
  tokens: ReturnType<typeof useTokenCache>
  transport: ReturnType<typeof useShellTransport>
  execution: ReturnType<typeof useShellExecution>
  currentUserId: string
  isAdmin: boolean
  onTokenPresetsChange: ((next: CloudApiTokenPreset[]) => void) | undefined
  cwdOptions: { label: string; value: string; }[]
  variables: ReturnType<typeof useShellVariables>
  external: ReturnType<typeof useExternalCommand>
  result: Pick<ReturnType<typeof useShellResult>,
    'running'
    | 'handleStopRun'
  >
}

export function ShellApiEditor({
  isMobileMode, onlineAgents, handleJumpToCommand, activeTemplateId, activeTemplateTitle,
  allTemplateOptions, cloudK8sConfigs, localK8sConfigs, onUpgradeAgent, onOpenK8sSetup,
  authQuickPopoverOpen, setAuthQuickPopoverOpen, onOpenAuthConfigTab,
  handleSelectAndPersistTokenPreset, tokenPresets, resolvedPreview, onGoToEnvTab, draft,
  library, tokens, transport, execution, currentUserId, isAdmin, onTokenPresetsChange,
  cwdOptions, variables, external, result,
}: Props) {
  const {
    running, handleStopRun
  } = result
  const {
    requestTab, setRequestTab, draftCommand, setDraftCommand, structuredInsertRef,
    pasteCurlFnRef, targetMode, setTargetMode, podTarget, envFilter,
    selectedTokenPresetId, selectedCmd, textareaRef, handleRawCommandChange
  } = draft
  const {
    linkedCommandsByPresetId, isCurrentTokenEndpoint, matchedTokenEndpointCommand,
    suggestedPresets, returnToCommand, setReturnToCmdId, handleFilterByPresetId
  } = library
  const {
    selectedTokenPreset, cachedTokenInfo, tokenCacheRef, getTokenCacheKey,
    setTokenCacheVersion
  } = tokens
  const {
    hasActiveTarget, handleTargetClick
  } = transport
  const {
    handleExecute, testingToken, handleTestGetToken
  } = execution

  return (
    <StructuredHttpParamsEditor
      layout="tabbed"
      activeTab={requestTab}
      onActiveTabChange={setRequestTab}
      hidePasteButton
      command={draftCommand}
      onChangeCommand={setDraftCommand}
      onSwitchToRawMode={() => setRequestTab('curl')}
      onRegisterInsertTarget={(fn) => {
        structuredInsertRef.current = fn
      }}
      onParseClipboardCurlRef={(fn) => {
        pasteCurlFnRef.current = fn
      }}
      hasAuthConfigured={Boolean(selectedTokenPreset)}
      urlRightSlot={
        running ? (
          <button
            type="button"
            onClick={handleStopRun}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-red-700"
          >
            <Square size={11} className="fill-current" />
            <span>Dừng</span>
          </button>
        ) : !hasActiveTarget ? (
          <button
            type="button"
            onClick={handleTargetClick}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-xs font-semibold text-white shadow-sm hover:bg-amber-700"
          >
            <Wifi size={12} />
            <span>{isMobileMode || onlineAgents.length > 0 ? 'Chọn PC' : 'Kết nối'}</span>
          </button>
        ) : (
          <div className="inline-flex h-9 overflow-hidden rounded-xl shadow-sm">
            <button
              type="button"
              disabled={!draftCommand.trim()}
              onClick={() => void handleExecute()}
              title="Chạy (Ctrl+Enter)"
              className={cn(
                'inline-flex h-full items-center gap-1.5 px-3.5 text-xs font-semibold text-white transition disabled:opacity-45',
                targetMode === 'pod'
                  ? 'bg-sky-600 hover:bg-sky-700'
                  : 'bg-emerald-600 hover:bg-emerald-700',
              )}
            >
              <Play size={12} />
              <span>{targetMode === 'pod' ? 'Chạy Pod' : 'Chạy PC'}</span>
            </button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Chọn đích thực thi"
                  className={cn(
                    'inline-flex h-full w-6 items-center justify-center border-l border-white/25 text-white transition',
                    targetMode === 'pod'
                      ? 'bg-sky-600 hover:bg-sky-700'
                      : 'bg-emerald-600 hover:bg-emerald-700',
                  )}
                >
                  <ChevronDown size={12} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>Đích thực thi</DropdownMenuLabel>
                <DropdownMenuCheckboxItem
                  checked={targetMode === 'pod'}
                  onCheckedChange={() => setTargetMode('pod')}
                >
                  Chạy trong Pod K8s
                </DropdownMenuCheckboxItem>
                <DropdownMenuCheckboxItem
                  checked={targetMode === 'pc'}
                  onCheckedChange={() => setTargetMode('pc')}
                >
                  Chạy từ Máy PC Agent
                </DropdownMenuCheckboxItem>
                {selectedTokenPreset && cachedTokenInfo && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => {
                        tokenCacheRef.current.delete(getTokenCacheKey(selectedTokenPreset))
                        setTokenCacheVersion((n) => n + 1)
                        void handleExecute()
                      }}
                    >
                      <RefreshCw size={12} className="text-ink-muted" />
                      <span>Chạy lại (xoá cache Token)</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      }
      belowUrlSlot={
        <ShellAuth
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
        />
      }
      authTabSlot={
        <ApiTokenPresetBar
          variant="panel"
          hideReturnBanner
          presets={tokenPresets}
          preferredEnvId={targetMode === 'pod' ? podTarget.envId : envFilter !== 'ALL' ? envFilter : ''}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          selectedPresetId={selectedTokenPresetId}
          onSelectPresetId={(id) => void handleSelectAndPersistTokenPreset(id)}
          onPresetsChange={(next) => onTokenPresetsChange?.(next)}
          cachedTokenInfo={cachedTokenInfo}
          testingToken={testingToken}
          onTestGetToken={(draftPreset) => void handleTestGetToken(draftPreset)}
          onClearCachedToken={() => {
            if (selectedTokenPreset) {
              tokenCacheRef.current.delete(getTokenCacheKey(selectedTokenPreset))
              setTokenCacheVersion((n) => n + 1)
              toast.success('Đã xoá cache token — lần chạy tới sẽ gọi lại API Get Token.')
            }
          }}
          isPodMode={targetMode === 'pod'}
          linkedCommandsByPresetId={linkedCommandsByPresetId}
          currentCommandId={selectedCmd?.id ?? null}
          isCurrentTokenEndpoint={isCurrentTokenEndpoint}
          tokenEndpointCommand={matchedTokenEndpointCommand}
          suggestedPresets={suggestedPresets}
          returnToCommand={returnToCommand}
          onClearReturnToCommand={() => setReturnToCmdId(null)}
          onJumpToCommand={handleJumpToCommand}
          onFilterByPresetId={handleFilterByPresetId}
          onOpenAuthConfigTab={onOpenAuthConfigTab}
        />
      }
      rawCurlSlot={
        <textarea
          ref={textareaRef}
          rows={8}
          value={draftCommand}
          onChange={(e) => handleRawCommandChange(e.target.value)}
          placeholder={
            'Dán cURL từ DevTools / Postman hoặc gõ vào đây:\ncurl -X POST "{{API_URL}}/auth/login" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"user":"demo"}\''
          }
          className="w-full rounded-xl border border-line bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-accent"
        />
      }
      extraOptionsSlot={
        <ShellOptions
          cwdOptions={cwdOptions}
          onGoToEnvTab={onGoToEnvTab}
          draft={draft}
          variables={variables}
          external={external}
        />
      }
    />
  )
}
