import { AuthPlacement } from './AuthPlacement'
import { AuthHeaders } from './AuthHeaders'
import { AuthMethod } from './AuthMethod'
import { AuthRequestBody } from './AuthRequestBody'
import { AuthRequestPreview } from './AuthRequestPreview'
import { AuthTokenResult } from './AuthTokenResult'
import { LinkedApiList } from './LinkedApiList'
import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import {
  Check,
  Copy, KeyRound, Loader2,
  Monitor,
  MoreHorizontal, Plus,
  Save, Server, Trash2, Zap
} from 'lucide-react'
import { type SelectOption } from '@/shared/components/CustomSelect'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type {
  CloudApiTokenPreset,
  CloudK8sConfigMeta,
  CloudShellCommand,
  ShellCommandPodTarget
} from '@/tools/build/buildApiClient'
import type { K8sEnvConfig } from '@/tools/build/buildProfiles'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import PodApiTargetBar from '@/tools/build/components/PodApiTargetBar'
import {
  type KeyValueParamRow
} from '@/tools/build/httpParamsCodec'
import type { AgentTransport as K8sLogTransport } from '@/shared/agent/agentTransport'
import { type DecodedJwtResult } from '../jwtPreview'

const CALM_TAB_LIST_CLS =
  'w-full justify-start gap-4 rounded-none border-0 border-b border-line bg-transparent px-3.5 py-0 dark:bg-transparent'

const CALM_TAB_TRIGGER_CLS =
  'rounded-none border-b-2 border-transparent bg-transparent px-0.5 py-2.5 text-xs font-semibold text-ink-muted shadow-none transition hover:text-ink data-[state=active]:border-accent data-[state=active]:bg-transparent data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:text-gray-100'

import { PLACEMENT_TEMPLATES } from './authPlacements'
export { PLACEMENT_TEMPLATES }



export interface LiveTokenCommandsPreview {
  curlFull: string
  curlMasked: string
  wgetFull: string
  wgetMasked: string
  errorVi?: string | null
}

export interface AuthPresetEditorPanelProps {
  mobilePane: 'list' | 'editor' | 'result'
  setMobilePane: (pane: 'list' | 'editor' | 'result') => void
  creating: boolean
  selectedPreset: CloudApiTokenPreset | null
  canModifySelected: boolean
  isDirty: boolean
  testing: boolean
  saving: boolean
  copiedKey: string | null
  draft: TokenPresetDraft
  setDraft: Dispatch<SetStateAction<TokenPresetDraft>>
  showSecret: boolean
  setShowSecret: Dispatch<SetStateAction<boolean>>
  editorTab: 'credentials' | 'request' | 'token'
  setEditorTab: (tab: 'credentials' | 'request' | 'token') => void
  liveTokenCommands: LiveTokenCommandsPreview | null
  handleTestGetToken: (overridePreset?: CloudApiTokenPreset) => Promise<void>
  handleSave: (forceClonePersonal?: boolean) => Promise<void>
  handleCopy: (text: string, key: string, label: string) => Promise<void>
  handleDuplicatePreset: (sourcePreset?: CloudApiTokenPreset) => void
  startCreateNew: (preferredEnv?: 'SIT' | 'UAT') => void
  handleDeletePreset: (target: CloudApiTokenPreset) => Promise<void>
  handleApplyPlacement: (tpl: 'iam-basic' | 'form' | 'json' | 'headers') => void
  activeTemplateId: string
  activeTemplateTitle: string
  allTemplateOptions: Array<{ id: string; title: string }>
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  k8sTransport: K8sLogTransport | null
  needsPodAgentUpgrade: boolean
  onUpgradeAgent: () => void
  onOpenK8sSetup: () => void
  podTarget: ShellCommandPodTarget
  setPodTarget: Dispatch<SetStateAction<ShellCommandPodTarget>>
  setResolvedPodName: (name: string | null) => void
  bodyEditMode: 'kv' | 'raw'
  setBodyEditMode: (mode: 'kv' | 'raw') => void
  bodyKvRows: KeyValueParamRow[]
  setBodyKvRows: Dispatch<SetStateAction<KeyValueParamRow[]>>
  commitBodyKvRows: (rows: KeyValueParamRow[]) => void
  lastBodyTplEmittedRef: MutableRefObject<string | null>
  previewFormat: 'curl' | 'wget'
  setPreviewFormat: (fmt: 'curl' | 'wget') => void
  revealPreviewSecret: boolean
  setRevealPreviewSecret: Dispatch<SetStateAction<boolean>>
  extractedToken: string | null
  extractedPath: string | null
  revealToken: boolean
  decodedJwt: DecodedJwtResult
  jwtExpiryInfo: { text: string; expired: boolean } | null
  setResultTab: (tab: 'body' | 'jwt' | 'headers' | 'raw' | 'stderr') => void
  linkedSectionRef: RefObject<HTMLDivElement>
  linkedApisForSelected: CloudShellCommand[]
  linkedApiFilter: string
  setLinkedApiFilter: (val: string) => void
  attachableApiOptions: SelectOption[]
  attachApiId: string
  setAttachApiId: (id: string) => void
  linkingApi: boolean
  handleAttachApi: () => Promise<void>
  visibleLinkedApis: CloudShellCommand[]
  currentUserId: string
  isAdmin: boolean
  onOpenApiInCallTab: (commandId: string) => void
  handleDetachApi: (cmd: CloudShellCommand) => Promise<void>
}

export default function AuthPresetEditorPanel({
  mobilePane,
  setMobilePane,
  creating,
  selectedPreset,
  canModifySelected,
  isDirty,
  testing,
  saving,
  copiedKey,
  draft,
  setDraft,
  showSecret,
  setShowSecret,
  editorTab,
  setEditorTab,
  liveTokenCommands,
  handleTestGetToken,
  handleSave,
  handleCopy,
  handleDuplicatePreset,
  startCreateNew,
  handleDeletePreset,
  handleApplyPlacement,
  activeTemplateId,
  activeTemplateTitle,
  allTemplateOptions,
  cloudK8sConfigs,
  localK8sConfigs,
  k8sTransport,
  needsPodAgentUpgrade,
  onUpgradeAgent,
  onOpenK8sSetup,
  podTarget,
  setPodTarget,
  setResolvedPodName,
  bodyEditMode,
  setBodyEditMode,
  bodyKvRows,
  setBodyKvRows,
  commitBodyKvRows,
  lastBodyTplEmittedRef,
  previewFormat,
  setPreviewFormat,
  revealPreviewSecret,
  setRevealPreviewSecret,
  extractedToken,
  extractedPath,
  revealToken,
  decodedJwt,
  jwtExpiryInfo,
  setResultTab,
  linkedSectionRef,
  linkedApisForSelected,
  linkedApiFilter,
  setLinkedApiFilter,
  attachableApiOptions,
  attachApiId,
  setAttachApiId,
  linkingApi,
  handleAttachApi,
  visibleLinkedApis,
  currentUserId,
  isAdmin,
  onOpenApiInCallTab,
  handleDetachApi,
}: AuthPresetEditorPanelProps) {
  return (
    <section
      className={cn(
        'min-h-0 min-w-0 flex-1 flex-col rounded-2xl border border-line bg-panel shadow-sm lg:flex lg:overflow-hidden',
        mobilePane === 'editor' ? 'flex' : 'hidden lg:flex',
      )}
    >
      {/* Calm Top Action Bar: 1 primary CTA + neutral Save + overflow DropdownMenu */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted">
            <KeyRound size={13} />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <h2 className="truncate text-sm font-semibold text-ink">
              {creating ? 'Tạo cấu hình Authen mới' : draft.name || 'Cấu hình Authen'}
            </h2>
            {!creating && selectedPreset && !canModifySelected && (
              <span className="rounded-full border border-line bg-ground px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                Chỉ xem
              </span>
            )}
            {isDirty && canModifySelected && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Chưa lưu
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* 1 solid primary CTA */}
          <button
            type="button"
            disabled={testing || !draft.config.url.trim()}
            onClick={() => void handleTestGetToken()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[11.5px] font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:opacity-45"
          >
            {testing ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
            <span>Test lấy Token</span>
          </button>

          {/* Neutral Save (subtly highlighted when dirty) */}
          {canModifySelected ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(false)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-semibold transition disabled:opacity-45',
                isDirty || creating
                  ? 'border-accent/50 bg-accent/10 text-accent-text hover:bg-accent/15'
                  : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-ink',
              )}
            >
              {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
              <span>Lưu</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-[11.5px] font-semibold text-ink-body transition hover:border-accent/40 hover:text-accent-text disabled:opacity-45"
            >
              <Copy size={12} /> <span>Lưu bản sao</span>
            </button>
          )}

          {/* Overflow DropdownMenu */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted transition hover:border-accent/40 hover:text-ink"
                title="Thao tác khác"
                aria-label="Thao tác khác"
              >
                <MoreHorizontal size={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem
                disabled={!liveTokenCommands?.curlFull}
                onSelect={() =>
                  void handleCopy(
                    liveTokenCommands?.curlFull || '',
                    'top-curl',
                    'cURL lấy Token (đủ URL, Secret & param)',
                  )
                }
              >
                {copiedKey === 'top-curl' ? (
                  <Check size={13} className="text-emerald-500" />
                ) : (
                  <Copy size={13} className="text-ink-muted" />
                )}
                <span>Copy cURL lấy Token</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!liveTokenCommands?.wgetFull}
                onSelect={() =>
                  void handleCopy(
                    liveTokenCommands?.wgetFull || '',
                    'top-wget',
                    'wget lấy Token (đủ URL, Secret & param)',
                  )
                }
              >
                {copiedKey === 'top-wget' ? (
                  <Check size={13} className="text-emerald-500" />
                ) : (
                  <Copy size={13} className="text-ink-muted" />
                )}
                <span>Copy wget lấy Token</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {!creating && selectedPreset && (
                <DropdownMenuItem onSelect={() => handleDuplicatePreset()}>
                  <Copy size={13} className="text-ink-muted" />
                  <span>Nhân bản vào Cá nhân</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => startCreateNew()}>
                <Plus size={13} className="text-ink-muted" />
                <span>Tạo Preset mới</span>
              </DropdownMenuItem>
              {!creating && selectedPreset && canModifySelected && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      void handleDeletePreset(selectedPreset)
                    }}
                    className="text-red-600 focus:bg-red-500/10 focus:text-red-600 data-[highlighted]:bg-red-500/10 data-[highlighted]:text-red-600 dark:text-red-400"
                  >
                    <Trash2 size={13} />
                    <span>Xoá Preset...</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* 3-Step Calm Bottom-Border Tabs */}
      <Tabs
        value={editorTab}
        onValueChange={(v) => setEditorTab(v as 'credentials' | 'request' | 'token')}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <TabsList className={CALM_TAB_LIST_CLS}>
          <TabsTrigger value="credentials" className={CALM_TAB_TRIGGER_CLS}>
            <span>1. Xác thực</span>
          </TabsTrigger>
          <TabsTrigger value="request" className={CALM_TAB_TRIGGER_CLS}>
            <span>2. Request &amp; Đích</span>
          </TabsTrigger>
          <TabsTrigger value="token" className={CALM_TAB_TRIGGER_CLS}>
            <span>3. Token &amp; API</span>
            {linkedApisForSelected.length > 0 && (
              <span className="font-mono text-[10px] font-medium text-ink-muted">
                {linkedApisForSelected.length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        {/* Step 1: Credentials / Identity */}
        <AuthPlacement
          canModifySelected={canModifySelected}
          draft={draft}
          setDraft={setDraft}
          handleApplyPlacement={handleApplyPlacement}
          showSecret={showSecret}
          selectedPreset={selectedPreset}
          setShowSecret={setShowSecret}
        />

        {/* Step 2: Endpoint, Target Pill, Headers, Body & Preview */}
        <TabsContent
          value="request"
          className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-line bg-ground p-0.5 text-[11px]">
              <button
                type="button"
                disabled={!canModifySelected}
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    config: { ...prev.config, executeTarget: 'same' },
                  }))
                }
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-semibold transition',
                  draft.config.executeTarget !== 'pc'
                    ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <Server size={12} className="text-sky-500" /> Trong Pod K8s
              </button>
              <button
                type="button"
                disabled={!canModifySelected}
                onClick={() =>
                  setDraft((prev) => ({
                    ...prev,
                    config: { ...prev.config, executeTarget: 'pc' },
                  }))
                }
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-semibold transition',
                  draft.config.executeTarget === 'pc'
                    ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <Monitor size={12} className="text-emerald-500" /> Từ PC Agent
              </button>
            </div>

            {draft.config.executeTarget !== 'pc' && (
              <PodApiTargetBar
                variant="pill"
                activeTemplateId={activeTemplateId}
                activeTemplateTitle={activeTemplateTitle}
                allTemplateOptions={allTemplateOptions}
                cloudK8sConfigs={cloudK8sConfigs}
                localK8sConfigs={localK8sConfigs}
                transport={k8sTransport}
                needsAgentUpgrade={needsPodAgentUpgrade}
                onUpgradeAgent={onUpgradeAgent}
                onOpenK8sSetup={onOpenK8sSetup}
                value={podTarget}
                onChange={setPodTarget}
                onResolvedPodChange={setResolvedPodName}
                onInsertUrlHint={(prefix) =>
                  setDraft((prev) => ({
                    ...prev,
                    config: { ...prev.config, url: `${prefix}oauth2/token` },
                  }))
                }
              />
            )}
          </div>

          <AuthHeaders
            canModifySelected={canModifySelected}
            draft={draft}
            setDraft={setDraft}
          />

          {/* Headers Editor */}
          <AuthMethod
            canModifySelected={canModifySelected}
            setDraft={setDraft}
            draft={draft}
          />

          {draft.config.method !== 'GET' && (
            <AuthRequestBody
              draft={draft}
              setBodyKvRows={setBodyKvRows}
              setBodyEditMode={setBodyEditMode}
              bodyEditMode={bodyEditMode}
              canModifySelected={canModifySelected}
              commitBodyKvRows={commitBodyKvRows}
              bodyKvRows={bodyKvRows}
              lastBodyTplEmittedRef={lastBodyTplEmittedRef}
              setDraft={setDraft}
            />
          )}

          <div className="flex items-center gap-2 text-[11px] text-ink-muted">
            <Switch
              id="auth-insecure-switch"
              disabled={!canModifySelected}
              checked={Boolean(draft.config.insecure)}
              onCheckedChange={(checked) =>
                setDraft((prev) => ({
                  ...prev,
                  config: { ...prev.config, insecure: checked },
                }))
              }
            />
            <label htmlFor="auth-insecure-switch" className="cursor-pointer">
              Bỏ qua lỗi SSL nội bộ (<code className="font-mono">-k</code>)
            </label>
          </div>

          {/* Live cURL / wget Preview */}
          {liveTokenCommands && (
            <AuthRequestPreview
              setPreviewFormat={setPreviewFormat}
              previewFormat={previewFormat}
              setRevealPreviewSecret={setRevealPreviewSecret}
              revealPreviewSecret={revealPreviewSecret}
              liveTokenCommands={liveTokenCommands}
              handleCopy={handleCopy}
              copiedKey={copiedKey}
            />
          )}
        </TabsContent>

        {/* Step 3: Token Extraction, JWT preview & Linked APIs */}
        <TabsContent
          value="token"
          className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
        >
          <AuthTokenResult
            canModifySelected={canModifySelected}
            draft={draft}
            setDraft={setDraft}
            extractedToken={extractedToken}
            extractedPath={extractedPath}
            setResultTab={setResultTab}
            decodedJwt={decodedJwt}
            setMobilePane={setMobilePane}
            revealToken={revealToken}
            jwtExpiryInfo={jwtExpiryInfo}
          />

          {/* Linked APIs Manager */}
          {!creating && selectedPreset ? (
            <LinkedApiList
              linkedSectionRef={linkedSectionRef}
              linkedApisForSelected={linkedApisForSelected}
              linkedApiFilter={linkedApiFilter}
              setLinkedApiFilter={setLinkedApiFilter}
              attachableApiOptions={attachableApiOptions}
              attachApiId={attachApiId}
              setAttachApiId={setAttachApiId}
              linkingApi={linkingApi}
              handleAttachApi={handleAttachApi}
              visibleLinkedApis={visibleLinkedApis}
              currentUserId={currentUserId}
              isAdmin={isAdmin}
              onOpenApiInCallTab={onOpenApiInCallTab}
              handleDetachApi={handleDetachApi}
            />
          ) : (
            <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-ink-muted">
              Lưu cấu hình Authen trước để gắn các API sử dụng chung.
            </p>
          )}
        </TabsContent>
      </Tabs>
    </section>
  )
}
