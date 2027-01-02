import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  Check, ChevronDown,
  ChevronRight, Copy, FolderOpen, Monitor, Server, Sparkles
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta, type CloudShellCommand
} from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'
import ApiTokenPresetBar from './ApiTokenPresetBar'
import PodApiTargetBar from './PodApiTargetBar'
import StructuredHttpParamsEditor from './StructuredHttpParamsEditor'
import { METHOD_BADGE } from './shellTemplates'
import type { useShellDraft } from './useShellDraft'
import type { useCommandLibrary } from './useCommandLibrary'
import type { useTokenCache } from './useTokenCache'
import type { useShellTransport } from './useShellTransport'
import type { useExternalCommand } from './useExternalCommand'
import type { useShellExecution } from './useShellExecution'

interface Props {
  mode: "all" | "shell-only" | "api-only"
  curlSummary: { method: string; url: string | null; } | null
  activeTemplateId: string
  activeTemplateTitle: string
  allTemplateOptions: { id: string; title: string; }[]
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  onUpgradeAgent: (() => void) | undefined
  onOpenK8sSetup: (() => void) | undefined
  tokenPresets: CloudApiTokenPreset[]
  currentUserId: string
  isAdmin: boolean
  handleSelectAndPersistTokenPreset: (nextPresetId: string) => Promise<void>
  onTokenPresetsChange: ((next: CloudApiTokenPreset[]) => void) | undefined
  handleJumpToCommand: (target: CloudShellCommand, rememberCurrent?: boolean) => void
  onOpenAuthConfigTab: ((opts?: { presetId?: string; createNew?: boolean; preferredEnv?: string; }) => void) | undefined
  cwdOptions: { label: string; value: string; }[]
  draft: Pick<ReturnType<typeof useShellDraft>,
    'setTargetMode' | 'targetMode' | 'setCurlInputMode' | 'curlInputMode'
    | 'draftCommand' | 'podTarget' | 'setPodTarget' | 'setResolvedPodName'
    | 'setDraftCommand' | 'envFilter' | 'selectedTokenPresetId' | 'selectedCmd'
    | 'textareaRef' | 'handleRawCommandChange' | 'structuredInsertRef' | 'setShowApiCwd'
    | 'showApiCwd' | 'activeCwdLabel' | 'draftCwd'
    | 'setDraftCwd'
  >
  library: Pick<ReturnType<typeof useCommandLibrary>,
    'linkedCommandsByPresetId' | 'isCurrentTokenEndpoint'
    | 'matchedTokenEndpointCommand' | 'suggestedPresets' | 'returnToCommand'
    | 'setReturnToCmdId'
    | 'handleFilterByPresetId'
  >
  tokens: Pick<ReturnType<typeof useTokenCache>,
    'cachedTokenInfo' | 'selectedTokenPreset' | 'tokenCacheRef' | 'getTokenCacheKey'
    | 'setTokenCacheVersion'
  >
  transport: Pick<ReturnType<typeof useShellTransport>,
    'k8sTransport'
    | 'needsPodAgentUpgrade'
  >
  external: Pick<ReturnType<typeof useExternalCommand>,
    'copyingExternalFmt' | 'handleCopyExternalCommand'
    | 'copiedExternalFmt'
  >
  execution: Pick<ReturnType<typeof useShellExecution>,
    'testingToken'
    | 'handleTestGetToken'
  >
}

export function ShellRequest({
  mode, curlSummary, activeTemplateId, activeTemplateTitle, allTemplateOptions,
  cloudK8sConfigs, localK8sConfigs, onUpgradeAgent, onOpenK8sSetup, tokenPresets,
  currentUserId, isAdmin, handleSelectAndPersistTokenPreset, onTokenPresetsChange,
  handleJumpToCommand, onOpenAuthConfigTab, cwdOptions, draft, library, tokens, transport,
  external, execution,
}: Props) {
  const {
    setTargetMode, targetMode, setCurlInputMode, curlInputMode, draftCommand,
    podTarget, setPodTarget, setResolvedPodName, setDraftCommand, envFilter,
    selectedTokenPresetId, selectedCmd, textareaRef, handleRawCommandChange,
    structuredInsertRef, setShowApiCwd, showApiCwd, activeCwdLabel, draftCwd,
    setDraftCwd
  } = draft
  const {
    linkedCommandsByPresetId, isCurrentTokenEndpoint, matchedTokenEndpointCommand,
    suggestedPresets, returnToCommand, setReturnToCmdId, handleFilterByPresetId
  } = library
  const {
    cachedTokenInfo, selectedTokenPreset, tokenCacheRef, getTokenCacheKey,
    setTokenCacheVersion
  } = tokens
  const {
    k8sTransport, needsPodAgentUpgrade
  } = transport
  const {
    copyingExternalFmt, handleCopyExternalCommand, copiedExternalFmt
  } = external
  const {
    testingToken, handleTestGetToken
  } = execution

  return (
    <div className="space-y-2.5">
      {mode !== 'api-only' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-line bg-ground p-0.5">
              <button
                type="button"
                onClick={() => setTargetMode('pc')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                  targetMode === 'pc' ? 'bg-emerald-600 text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                <Monitor size={12} /> Gọi từ PC
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('pod')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                  targetMode === 'pod' ? 'bg-sky-600 text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                <Server size={12} /> Trong Pod K8s
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-line bg-ground p-0.5">
              <button
                type="button"
                onClick={() => setCurlInputMode('form')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                  curlInputMode === 'form' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                Key-Value
              </button>
              <button
                type="button"
                onClick={() => setCurlInputMode('raw')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                  curlInputMode === 'raw' ? 'bg-accent text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                cURL gốc
              </button>
            </div>
          </div>

          {curlSummary && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
              <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-ground px-2.5 py-1">
                <span
                  className={cn(
                    'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold',
                    METHOD_BADGE[curlSummary.method] || METHOD_BADGE.GET,
                  )}
                >
                  {curlSummary.method}
                </span>
                <span className="truncate font-mono text-[11px] text-ink-muted">
                  {curlSummary.url || '(chưa có URL)'}
                </span>
              </div>
              <button
                type="button"
                disabled={!draftCommand.trim() || copyingExternalFmt !== null}
                onClick={() => void handleCopyExternalCommand('curl')}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-ground px-2 text-[10px] font-semibold text-ink-body hover:border-emerald-500/50 hover:text-emerald-700 disabled:opacity-45"
                title="Copy cURL đầy đủ (đã thay biến, param & Token)"
              >
                {copiedExternalFmt === 'curl' ? (
                  <Check size={11} className="text-emerald-500" />
                ) : (
                  <Copy size={11} />
                )}
                <span>Copy cURL</span>
              </button>
              <button
                type="button"
                disabled={!draftCommand.trim() || copyingExternalFmt !== null}
                onClick={() => void handleCopyExternalCommand('wget')}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-ground px-2 text-[10px] font-semibold text-ink-body hover:border-sky-500/50 hover:text-sky-700 disabled:opacity-45"
                title="Copy wget đầy đủ (đã thay biến, param & Token)"
              >
                {copiedExternalFmt === 'wget' ? (
                  <Check size={11} className="text-emerald-500" />
                ) : (
                  <Copy size={11} />
                )}
                <span>Copy wget</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        curlSummary && (
          <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 py-1">
            <span
              className={cn(
                'shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold',
                METHOD_BADGE[curlSummary.method] || METHOD_BADGE.GET,
              )}
            >
              {curlSummary.method}
            </span>
            <span className="truncate font-mono text-[11px] text-ink-muted" title={curlSummary.url || undefined}>
              {curlSummary.url || '(chưa có URL)'}
            </span>
          </div>
        )
      )}

      {targetMode === 'pod' && (
        <PodApiTargetBar
          activeTemplateId={activeTemplateId}
          activeTemplateTitle={activeTemplateTitle}
          allTemplateOptions={allTemplateOptions}
          cloudK8sConfigs={cloudK8sConfigs}
          localK8sConfigs={localK8sConfigs}
          transport={k8sTransport}
          needsAgentUpgrade={needsPodAgentUpgrade}
          onUpgradeAgent={() => onUpgradeAgent?.()}
          onOpenK8sSetup={onOpenK8sSetup}
          value={podTarget}
          onChange={setPodTarget}
          onResolvedPodChange={setResolvedPodName}
          onInsertUrlHint={(prefix) => {
            if (!draftCommand.trim()) {
              setDraftCommand(`curl -X GET "${prefix}actuator/health"`)
            } else {
              void navigator.clipboard
                .writeText(prefix)
                .then(() => toast.success(`Đã copy ${prefix}`))
            }
          }}
        />
      )}

      <ApiTokenPresetBar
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

      {curlInputMode === 'raw' ? (
        <div className="space-y-1.5">
          {draftCommand.trim() && (
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  setCurlInputMode('form')
                  useUserPrefsStore.getState().patchPrefs('podApi', { curlInputMode: 'form' })
                }}
                className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10.5px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
              >
                <Sparkles size={11} /> Mở dạng Bảng Key-Value (sửa nhanh Param) →
              </button>
            </div>
          )}
          <textarea
            ref={textareaRef}
            rows={mode === 'api-only' ? 8 : 6}
            value={draftCommand}
            onChange={(e) => handleRawCommandChange(e.target.value)}
            placeholder={
              'Ví dụ (hiện đang trống — dán cURL từ DevTools / Postman hoặc gõ vào đây):\ncurl -X POST "{{API_URL}}/auth/login" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"user":"demo"}\''
            }
            className="w-full rounded-xl border border-line bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-accent"
          />
        </div>
      ) : (
        <StructuredHttpParamsEditor
          command={draftCommand}
          onChangeCommand={setDraftCommand}
          onSwitchToRawMode={() => {
            setCurlInputMode('raw')
            useUserPrefsStore.getState().patchPrefs('podApi', { curlInputMode: 'raw' })
          }}
          onRegisterInsertTarget={(fn) => {
            structuredInsertRef.current = fn
          }}
        />
      )}

      {/* Collapsible optional CWD for API (hidden in Pod mode where PC CWD is irrelevant) */}
      {targetMode !== 'pod' && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setShowApiCwd((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink"
          >
            {showApiCwd ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <FolderOpen size={12} />
            <span>Thư mục chạy (tuỳ chọn): {activeCwdLabel}</span>
          </button>
          {showApiCwd && (
            <div className="flex flex-wrap items-center gap-2">
              <CustomSelect
                size="sm"
                ariaLabel="Thư mục chạy lệnh"
                value={draftCwd}
                onChange={setDraftCwd}
                options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
                className="min-w-[200px] max-w-full"
              />
              {draftCwd && (
                <code className="truncate font-mono text-[11px] text-ink-muted" title={draftCwd}>
                  {draftCwd}
                </code>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
