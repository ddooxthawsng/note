import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight, CheckCircle2,
  ChevronDown, KeyRound,
  Link2,
  Loader2,
  Monitor, RefreshCw, Settings2, Zap
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta, type CloudShellCommand
} from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'
import {
  formatShortTokenPresetLabel
} from '../podApiTokenLinks'
import PodApiTargetBar from './PodApiTargetBar'
import type { useShellDraft } from './useShellDraft'
import type { useCommandLibrary } from './useCommandLibrary'
import type { useTokenCache } from './useTokenCache'
import type { useShellTransport } from './useShellTransport'
import type { useShellExecution } from './useShellExecution'

interface Props {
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
  draft: Pick<ReturnType<typeof useShellDraft>,
    'targetMode' | 'podTarget' | 'setPodTarget' | 'setResolvedPodName' | 'draftCommand'
    | 'setDraftCommand' | 'setRequestTab' | 'selectedTokenPresetId' | 'envFilter'
    | 'selectedCmd'
  >
  library: Pick<ReturnType<typeof useCommandLibrary>,
    'returnToCommand' | 'setReturnToCmdId' | 'suggestedPresets'
    | 'linkedCommandsByPresetId' | 'handleFilterByPresetId'
    | 'matchedTokenEndpointCommand'
  >
  tokens: Pick<ReturnType<typeof useTokenCache>,
    'selectedTokenPreset' | 'cachedTokenInfo' | 'tokenCacheRef' | 'getTokenCacheKey'
    | 'setTokenCacheVersion'
  >
  transport: Pick<ReturnType<typeof useShellTransport>,
    'k8sTransport'
    | 'needsPodAgentUpgrade'
  >
  execution: Pick<ReturnType<typeof useShellExecution>,
    'testingToken'
    | 'handleTestGetToken'
  >
}

export function ShellAuth({
  handleJumpToCommand, activeTemplateId, activeTemplateTitle, allTemplateOptions,
  cloudK8sConfigs, localK8sConfigs, onUpgradeAgent, onOpenK8sSetup, authQuickPopoverOpen,
  setAuthQuickPopoverOpen, onOpenAuthConfigTab, handleSelectAndPersistTokenPreset,
  tokenPresets, resolvedPreview, onGoToEnvTab, draft, library, tokens, transport, execution,
}: Props) {
  const {
    targetMode, podTarget, setPodTarget, setResolvedPodName, draftCommand,
    setDraftCommand, setRequestTab, selectedTokenPresetId, envFilter, selectedCmd
  } = draft
  const {
    returnToCommand, setReturnToCmdId, suggestedPresets, linkedCommandsByPresetId,
    handleFilterByPresetId, matchedTokenEndpointCommand
  } = library
  const {
    selectedTokenPreset, cachedTokenInfo, tokenCacheRef, getTokenCacheKey,
    setTokenCacheVersion
  } = tokens
  const {
    k8sTransport, needsPodAgentUpgrade
  } = transport
  const {
    testingToken, handleTestGetToken
  } = execution

  return (
    <div className="space-y-1.5">
      {returnToCommand && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-800 dark:text-sky-200">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <Link2 size={12} className="shrink-0 text-sky-500" />
            <span className="truncate">
              Đang xem API Token từ: <strong>{returnToCommand.name}</strong>
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              handleJumpToCommand(returnToCommand, false)
              setReturnToCmdId(null)
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-sky-700"
          >
            <ArrowLeft size={10} /> Quay lại
          </button>
        </div>
      )}

      {/* Slim 1-line Pod + Auth Context Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        {targetMode === 'pod' ? (
          <PodApiTargetBar
            variant="pill"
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
        ) : (
          <button
            type="button"
            onClick={() => setRequestTab('curl')}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-ground px-2 text-[11px] font-medium text-ink-body transition hover:border-emerald-500/50"
            title="Đang chạy trực tiếp từ PC Agent — bấm để xem thư mục chạy"
          >
            <Monitor size={12} className="shrink-0 text-emerald-500" />
            <span>Đích: PC</span>
          </button>
        )}

        {/* Auth Quick Popover Pill */}
        <Popover
          open={authQuickPopoverOpen}
          onOpenChange={setAuthQuickPopoverOpen}
          modal={false}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(
                'inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition',
                selectedTokenPreset && !selectedTokenPreset.hasSecret
                  ? 'border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                  : 'border-line bg-ground text-ink-body hover:border-amber-500/50',
              )}
              title={
                selectedTokenPreset
                  ? `${selectedTokenPreset.name} (${selectedTokenPreset.senderApp} → ${selectedTokenPreset.receiverApp})`
                  : 'Chọn IAM Token liên kết cho API này'
              }
            >
              <KeyRound size={12} className="shrink-0 text-amber-500" />
              <span className="truncate font-mono text-[10.5px] font-semibold">
                {selectedTokenPreset
                  ? `${selectedTokenPreset.senderApp || '?'} → ${selectedTokenPreset.receiverApp || '?'}`
                  : suggestedPresets.length > 0
                    ? `Gợi ý ${suggestedPresets.length} Token`
                    : 'Không Token'}
              </span>
              {selectedTokenPreset && (
                <span
                  className={cn(
                    'h-1.5 w-1.5 shrink-0 rounded-full',
                    cachedTokenInfo
                      ? 'bg-emerald-500'
                      : selectedTokenPreset.hasSecret
                        ? 'bg-sky-400'
                        : 'bg-amber-500',
                  )}
                />
              )}
              <ChevronDown size={11} className="shrink-0 text-ink-muted" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 space-y-2.5 p-3">
            <div className="space-y-1.5">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Token liên kết
              </span>
              <CustomSelect
                size="sm"
                ariaLabel="Chọn cấu hình Get Token"
                value={selectedTokenPresetId}
                onChange={(val) => {
                  if (val === '__new__') {
                    setAuthQuickPopoverOpen(false)
                    onOpenAuthConfigTab?.({
                      createNew: true,
                      preferredEnv:
                        targetMode === 'pod'
                          ? podTarget.envId
                          : envFilter !== 'ALL'
                            ? envFilter
                            : '',
                    })
                    return
                  }
                  void handleSelectAndPersistTokenPreset(val)
                }}
                options={[
                  { value: '', label: 'Không dùng Auto Token' },
                  ...tokenPresets.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.senderApp || '?'} → ${p.receiverApp || '?'})`,
                  })),
                  { value: '__new__', label: '+ Tạo cấu hình Get Token mới' },
                ]}
                className="w-full"
              />
            </div>

            {selectedTokenPreset ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[10.5px]">
                  <span className="truncate font-mono text-ink-muted">
                    {cachedTokenInfo ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 size={11} /> {cachedTokenInfo.tokenPreview}
                      </span>
                    ) : selectedTokenPreset.hasSecret ? (
                      'Sẵn sàng tự lấy khi chạy'
                    ) : (
                      <span className="text-amber-600 dark:text-amber-300">
                        Thiếu Secret!
                      </span>
                    )}
                  </span>
                  {cachedTokenInfo && (
                    <button
                      type="button"
                      onClick={() => {
                        tokenCacheRef.current.delete(
                          getTokenCacheKey(selectedTokenPreset),
                        )
                        setTokenCacheVersion((n) => n + 1)
                        toast.success('Đã xoá cache token.')
                      }}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted hover:bg-ground hover:text-accent-text"
                      title="Xoá cache token"
                    >
                      <RefreshCw size={10} /> Làm mới
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={testingToken || !selectedTokenPreset.config?.url?.trim()}
                    onClick={() => {
                      setAuthQuickPopoverOpen(false)
                      void handleTestGetToken({
                        id: selectedTokenPreset.id,
                        scope: selectedTokenPreset.scope,
                        name: selectedTokenPreset.name,
                        senderApp: selectedTokenPreset.senderApp,
                        receiverApp: selectedTokenPreset.receiverApp,
                        secret: selectedTokenPreset.secret || '',
                        config: selectedTokenPreset.config,
                      })
                    }}
                    className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-line bg-ground text-[11px] font-semibold text-ink-body hover:border-sky-500/50 hover:text-sky-600 disabled:opacity-45"
                  >
                    {testingToken ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Zap size={11} />
                    )}
                    <span>Test Token</span>
                  </button>
                  {linkedCommandsByPresetId.get(selectedTokenPreset.id)?.length ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthQuickPopoverOpen(false)
                        handleFilterByPresetId(selectedTokenPreset.id)
                      }}
                      className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-line bg-ground text-[11px] font-semibold text-ink-body hover:border-accent/50 hover:text-accent-text"
                    >
                      <Link2 size={11} />
                      <span>
                        {linkedCommandsByPresetId.get(selectedTokenPreset.id)?.length} API
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthQuickPopoverOpen(false)
                        setRequestTab('auth')
                      }}
                      className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-line bg-ground text-[11px] font-semibold text-ink-body hover:border-accent/50 hover:text-accent-text"
                    >
                      <span>Mở tab Auth</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-[11px]">
                  {matchedTokenEndpointCommand &&
                    matchedTokenEndpointCommand.id !== selectedCmd?.id && (
                      <button
                        type="button"
                        onClick={() => {
                          setAuthQuickPopoverOpen(false)
                          handleJumpToCommand(matchedTokenEndpointCommand, true)
                        }}
                        className="inline-flex items-center gap-1 font-medium text-sky-600 hover:underline dark:text-sky-400"
                      >
                        <ArrowUpRight size={11} /> API Token gốc
                      </button>
                    )}
                  {onOpenAuthConfigTab && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthQuickPopoverOpen(false)
                        onOpenAuthConfigTab({
                          presetId: selectedTokenPreset.id,
                          preferredEnv:
                            targetMode === 'pod'
                              ? podTarget.envId
                              : envFilter !== 'ALL'
                                ? envFilter
                                : '',
                        })
                      }}
                      className="ml-auto inline-flex items-center gap-1 font-medium text-ink-muted hover:text-accent-text"
                    >
                      <Settings2 size={11} /> Cấu hình Authen →
                    </button>
                  )}
                </div>
              </>
            ) : suggestedPresets.length > 0 ? (
              <div className="space-y-1">
                <span className="text-[10px] font-semibold text-ink-muted">
                  Gợi ý nhanh:
                </span>
                <div className="flex flex-wrap gap-1">
                  {suggestedPresets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        void handleSelectAndPersistTokenPreset(p.id)
                        setAuthQuickPopoverOpen(false)
                      }}
                      className="rounded-md border border-line bg-ground px-2 py-0.5 text-[10px] font-semibold text-ink hover:border-amber-500/60 hover:text-amber-700"
                    >
                      + {formatShortTokenPresetLabel(p)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </PopoverContent>
        </Popover>
      </div>

      {resolvedPreview.missingVars.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle size={13} className="shrink-0" />
            <span className="break-words text-[11px]">
              Biến chưa khai báo:{' '}
              <code className="font-mono font-semibold">
                {resolvedPreview.missingVars.map((v) => `{{${v}}}`).join(', ')}
              </code>
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToEnvTab}
            className="shrink-0 rounded-md bg-amber-600 px-2 py-0.5 text-[10.5px] font-semibold text-white hover:bg-amber-700"
          >
            Mở Env
          </button>
        </div>
      )}
    </div>
  )
}
