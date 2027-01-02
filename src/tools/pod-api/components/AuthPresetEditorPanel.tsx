import { type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import {
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Monitor,
  MoreHorizontal,
  Play,
  Plus,
  Save,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
  Zap,
} from 'lucide-react'
import CustomSelect, { type SelectOption } from '@/shared/components/CustomSelect'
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
  ApiTokenRequestConfig,
  CloudApiTokenPreset,
  CloudK8sConfigMeta,
  CloudShellCommand,
  ShellCommandPodTarget,
} from '@/tools/build/buildApiClient'
import type { K8sEnvConfig } from '@/tools/build/buildProfiles'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import PodApiTargetBar from '@/tools/build/components/PodApiTargetBar'
import { extractCurlMethod } from '@/tools/build/curlParser'
import {
  detectHttpBodyMode,
  makeParamRowId,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  type KeyValueParamRow,
} from '@/tools/build/httpParamsCodec'
import { extractShortEndpointPath } from '@/tools/build/podApiTokenLinks'
import type { AgentTransport as K8sLogTransport } from '@/shared/agent/agentTransport'
import { maskTokenMiddle, type DecodedJwtResult } from '../jwtPreview'

const CALM_TAB_LIST_CLS =
  'w-full justify-start gap-4 rounded-none border-0 border-b border-line bg-transparent px-3.5 py-0 dark:bg-transparent'

const CALM_TAB_TRIGGER_CLS =
  'rounded-none border-b-2 border-transparent bg-transparent px-0.5 py-2.5 text-xs font-semibold text-ink-muted shadow-none transition hover:text-ink data-[state=active]:border-accent data-[state=active]:bg-transparent data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:text-gray-100'

export const PLACEMENT_TEMPLATES: Record<
  'iam-basic' | 'form' | 'json' | 'headers',
  { label: string; shortDesc: string; patch: Partial<ApiTokenRequestConfig> }
> = {
  'iam-basic': {
    label: 'IAM Viettel (Basic)',
    shortDesc: '-u AppGửi:Secret + audience=AppNhận',
    patch: {
      placement: 'iam-basic',
      method: 'POST',
      headers: [
        { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
        { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
        { key: 'Accept', value: 'application/json' },
      ],
      bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
      tokenJsonPath: 'access_token',
    },
  },
  form: {
    label: 'OAuth2 Form',
    shortDesc: 'client_id & client_secret trong body',
    patch: {
      placement: 'form',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
      bodyTemplate:
        'client_id={{APP_SEND}}&client_secret={{APP_SECRET}}&audience={{APP_RECV}}&grant_type=client_credentials',
    },
  },
  json: {
    label: 'JSON Body',
    shortDesc: 'Gửi JSON senderApp / receiverApp / secret',
    patch: {
      placement: 'json',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/json' }],
      bodyTemplate: '{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}',
    },
  },
  headers: {
    label: 'Custom Headers',
    shortDesc: 'X-Sender-App / X-Receiver-App / X-App-Secret',
    patch: {
      placement: 'headers',
      method: 'POST',
      headers: [
        { key: 'X-Sender-App', value: '{{APP_SEND}}' },
        { key: 'X-Receiver-App', value: '{{APP_RECV}}' },
        { key: 'X-App-Secret', value: '{{APP_SECRET}}' },
      ],
      bodyTemplate: '',
    },
  },
}

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
}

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
        <TabsContent
          value="credentials"
          className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <label className="flex flex-col gap-1 sm:col-span-8">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Tên cấu hình Authen
              </span>
              <input
                type="text"
                disabled={!canModifySelected}
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="VD: [SIT] QLKSGTC → QLDTXDCB Đầu tư XDCB"
                className="min-h-[36px] rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-accent disabled:opacity-60"
              />
            </label>

            <div className="flex flex-col gap-1 sm:col-span-4">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Phạm vi lưu
              </span>
              <CustomSelect
                size="sm"
                disabled={!canModifySelected}
                value={draft.scope}
                onChange={(v) =>
                  setDraft((prev) => ({ ...prev, scope: v === 'shared' ? 'shared' : 'personal' }))
                }
                options={[
                  { value: 'personal', label: 'Cá nhân' },
                  { value: 'shared', label: 'Dùng chung team' },
                ]}
                className="w-full"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Mẫu truyền thông tin xác thực
            </span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {(['iam-basic', 'form', 'json', 'headers'] as const).map((tplId) => {
                const tpl = PLACEMENT_TEMPLATES[tplId]
                const active = draft.config.placement === tplId
                return (
                  <button
                    key={tplId}
                    type="button"
                    disabled={!canModifySelected}
                    onClick={() => handleApplyPlacement(tplId)}
                    className={cn(
                      'flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition disabled:opacity-60',
                      active
                        ? 'border-accent/55 bg-accent/10 text-ink'
                        : 'border-line bg-ground text-ink-body hover:border-line hover:bg-rail',
                    )}
                  >
                    <span className="text-[11px] font-semibold">{tpl.label}</span>
                    <span className="line-clamp-1 text-[9.5px] text-ink-muted">{tpl.shortDesc}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <label className="flex flex-col gap-1 sm:col-span-4">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                App gửi (Client ID)
              </span>
              <input
                type="text"
                disabled={!canModifySelected}
                value={draft.senderApp}
                onChange={(e) => setDraft((prev) => ({ ...prev, senderApp: e.target.value }))}
                placeholder="VD: APP_012"
                className="min-h-[36px] rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
              />
            </label>

            <label className="flex flex-col gap-1 sm:col-span-4">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                App nhận (Audience)
              </span>
              <input
                type="text"
                disabled={!canModifySelected}
                value={draft.receiverApp}
                onChange={(e) => setDraft((prev) => ({ ...prev, receiverApp: e.target.value }))}
                placeholder="VD: GSGDCK, APP_011"
                className="min-h-[36px] rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
              />
            </label>

            <label className="flex flex-col gap-1 sm:col-span-4">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Secret (AES-256-GCM)
              </span>
              <div className="flex items-center gap-1">
                <input
                  type={showSecret ? 'text' : 'password'}
                  disabled={!canModifySelected}
                  value={draft.secret}
                  onChange={(e) => setDraft((prev) => ({ ...prev, secret: e.target.value }))}
                  placeholder={selectedPreset?.hasSecret ? '•••••• (đã lưu)' : 'Nhập client secret'}
                  className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted hover:text-ink"
                  title={showSecret ? 'Ẩn Secret' : 'Hiện Secret'}
                  aria-label={showSecret ? 'Ẩn Secret' : 'Hiện Secret'}
                >
                  {showSecret ? <EyeOff size={13} /> : <Eye size={13} />}
                </button>
              </div>
            </label>
          </div>

          <div className="rounded-lg border border-line bg-ground px-3 py-2 text-[11px] text-ink-muted">
            Biến tự động trong Headers / Body:{' '}
            <code className="font-mono text-accent-text">{'{{APP_SEND}}'}</code>,{' '}
            <code className="font-mono text-accent-text">{'{{APP_RECV}}'}</code>,{' '}
            <code className="font-mono text-accent-text">{'{{APP_SECRET}}'}</code>,{' '}
            <code className="font-mono text-accent-text">{'{{BASIC_AUTH}}'}</code> (Base64 của{' '}
            <code className="font-mono">APP_SEND:APP_SECRET</code>).
          </div>
        </TabsContent>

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

          <div className="space-y-1.5">
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="w-full shrink-0 sm:w-24">
                <CustomSelect
                  size="sm"
                  disabled={!canModifySelected}
                  value={draft.config.method}
                  onChange={(v) =>
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, method: v === 'GET' ? 'GET' : 'POST' },
                    }))
                  }
                  options={[
                    { value: 'POST', label: 'POST' },
                    { value: 'GET', label: 'GET' },
                  ]}
                  className="w-full"
                />
              </div>
              <input
                type="text"
                disabled={!canModifySelected}
                value={draft.config.url}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    config: { ...prev.config, url: e.target.value },
                  }))
                }
                placeholder="http://iam-be.cdt-qtht.svc.cluster.local:3012/iam-be/oauth2/token"
                className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="font-medium text-ink-muted">Điền nhanh:</span>
              {['{{IAM_K8S_URL_SIT}}/oauth2/token', '{{IAM_K8S_URL_UAT}}/oauth2/token'].map(
                (urlTpl) => (
                  <button
                    key={urlTpl}
                    type="button"
                    disabled={!canModifySelected}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        config: { ...prev.config, url: urlTpl },
                      }))
                    }
                    className="rounded border border-line bg-ground px-1.5 py-0.5 font-mono text-ink-body hover:border-accent/50 hover:text-accent-text"
                  >
                    {urlTpl}
                  </button>
                ),
              )}
            </div>
          </div>

          {/* Headers Editor */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Headers
              </span>
              {canModifySelected && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      config: {
                        ...prev.config,
                        headers: [...(prev.config.headers || []), { key: '', value: '' }],
                      },
                    }))
                  }
                  className="text-[10.5px] font-semibold text-accent-text hover:underline"
                >
                  + Thêm Header
                </button>
              )}
            </div>
            {(draft.config.headers || []).map((h, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
                <input
                  type="text"
                  disabled={!canModifySelected}
                  value={h.key}
                  onChange={(e) => {
                    const next = [...(draft.config.headers || [])]
                    next[idx] = { ...next[idx], key: e.target.value }
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, headers: next },
                    }))
                  }}
                  placeholder="Authorization"
                  className="rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent sm:col-span-4"
                />
                <div className="flex items-center gap-1 sm:col-span-8">
                  <input
                    type="text"
                    disabled={!canModifySelected}
                    value={h.value}
                    onChange={(e) => {
                      const next = [...(draft.config.headers || [])]
                      next[idx] = { ...next[idx], value: e.target.value }
                      setDraft((prev) => ({
                        ...prev,
                        config: { ...prev.config, headers: next },
                      }))
                    }}
                    placeholder="Basic {{BASIC_AUTH}}"
                    className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent"
                  />
                  {canModifySelected && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = (draft.config.headers || []).filter((_, i) => i !== idx)
                        setDraft((prev) => ({
                          ...prev,
                          config: { ...prev.config, headers: next },
                        }))
                      }}
                      className="rounded p-1 text-ink-muted hover:text-status-err"
                      title="Xoá header"
                      aria-label="Xoá header"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {draft.config.method !== 'GET' && (
            <div className="space-y-1.5 rounded-lg border border-line bg-ground p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Body Params
                  </span>
                  <div className="inline-flex rounded-md border border-line bg-panel p-0.5 text-[9.5px]">
                    {(['kv', 'raw'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          if (m === 'kv') {
                            const raw = draft.config.bodyTemplate || ''
                            const detected = detectHttpBodyMode(raw, draft.config.headers)
                            if (detected === 'json-kv') {
                              const parsed = parseJsonObjectRows(raw)
                              if (parsed.ok) {
                                setBodyKvRows(
                                  parsed.rows.map((r) => ({
                                    id: r.id,
                                    key: r.key,
                                    value: r.value,
                                    enabled: r.enabled,
                                  })),
                                )
                              }
                            } else {
                              setBodyKvRows(parseFormUrlencodedRows(raw))
                            }
                          }
                          setBodyEditMode(m)
                        }}
                        className={cn(
                          'rounded px-1.5 py-0.5 font-semibold transition',
                          bodyEditMode === m
                            ? 'bg-ground text-ink shadow-sm ring-1 ring-line'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {m === 'kv' ? 'Key-Value' : 'Raw'}
                      </button>
                    ))}
                  </div>
                </div>
                {canModifySelected && bodyEditMode === 'kv' && (
                  <button
                    type="button"
                    onClick={() =>
                      commitBodyKvRows([
                        ...bodyKvRows,
                        { id: makeParamRowId(), key: '', value: '', enabled: true },
                      ])
                    }
                    className="text-[10.5px] font-semibold text-accent-text hover:underline"
                  >
                    + Thêm Param
                  </button>
                )}
              </div>

              {bodyEditMode === 'kv' ? (
                bodyKvRows.length === 0 ? (
                  <p className="text-[11px] text-ink-muted">
                    Chưa có body param — bấm <strong>+ Thêm Param</strong> (vd:{' '}
                    <code className="font-mono">grant_type=client_credentials</code>,{' '}
                    <code className="font-mono">audience={'{{APP_RECV}}'}</code>).
                  </p>
                ) : (
                  <div className="space-y-1">
                    {bodyKvRows.map((row) => (
                      <div key={row.id} className="grid grid-cols-12 items-center gap-1.5">
                        <div className="col-span-5 flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            disabled={!canModifySelected}
                            checked={row.enabled}
                            onChange={(e) =>
                              commitBodyKvRows(
                                bodyKvRows.map((r) =>
                                  r.id === row.id ? { ...r, enabled: e.target.checked } : r,
                                ),
                              )
                            }
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-accent"
                          />
                          <input
                            type="text"
                            disabled={!canModifySelected}
                            value={row.key}
                            onChange={(e) =>
                              commitBodyKvRows(
                                bodyKvRows.map((r) =>
                                  r.id === row.id ? { ...r, key: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="Key (vd: audience)"
                            className={cn(
                              'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11px] outline-none focus:border-accent disabled:opacity-60',
                              !row.enabled && 'opacity-50 line-through',
                            )}
                          />
                        </div>
                        <div className="col-span-7 flex items-center gap-1">
                          <input
                            type="text"
                            disabled={!canModifySelected}
                            value={row.value}
                            onChange={(e) =>
                              commitBodyKvRows(
                                bodyKvRows.map((r) =>
                                  r.id === row.id ? { ...r, value: e.target.value } : r,
                                ),
                              )
                            }
                            placeholder="Value (vd: {{APP_RECV}})"
                            className={cn(
                              'min-w-0 flex-1 rounded-lg border border-line bg-panel px-2 py-1 font-mono text-[11px] outline-none focus:border-accent disabled:opacity-60',
                              !row.enabled && 'opacity-50',
                            )}
                          />
                          {canModifySelected && (
                            <button
                              type="button"
                              onClick={() =>
                                commitBodyKvRows(bodyKvRows.filter((r) => r.id !== row.id))
                              }
                              className="rounded p-1 text-ink-muted hover:text-status-err"
                              title="Xoá param"
                              aria-label="Xoá param"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <textarea
                  rows={3}
                  disabled={!canModifySelected}
                  value={draft.config.bodyTemplate || ''}
                  onChange={(e) => {
                    const val = e.target.value
                    lastBodyTplEmittedRef.current = val
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, bodyTemplate: val, placement: 'custom' },
                    }))
                  }}
                  placeholder="grant_type=client_credentials&audience={{APP_RECV}}"
                  className="w-full rounded-lg border border-line bg-[#0d1117] p-2 font-mono text-[11px] text-gray-100 outline-none focus:border-accent"
                />
              )}
            </div>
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
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider">
                    <ShieldCheck size={11} className="text-emerald-500" />
                    Xem trước lệnh
                  </span>
                  <div className="inline-flex rounded-md border border-line bg-ground p-0.5">
                    {(['curl', 'wget'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setPreviewFormat(fmt)}
                        className={cn(
                          'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                          previewFormat === fmt
                            ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {fmt === 'curl' ? 'cURL' : 'wget'}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setRevealPreviewSecret((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-ground px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink"
                  >
                    {revealPreviewSecret ? <EyeOff size={10} /> : <Eye size={10} />}
                    <span>{revealPreviewSecret ? 'Ẩn Secret' : 'Hiện đủ'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  disabled={previewFormat === 'wget' ? !liveTokenCommands.wgetFull : !liveTokenCommands.curlFull}
                  onClick={() =>
                    void handleCopy(
                      previewFormat === 'wget'
                        ? liveTokenCommands.wgetFull
                        : liveTokenCommands.curlFull,
                      'preview-cmd',
                      `${previewFormat === 'wget' ? 'wget' : 'cURL'} lấy Token (đủ value)`,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded border border-line bg-ground px-2 py-0.5 font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text disabled:opacity-40"
                >
                  {copiedKey === 'preview-cmd' ? (
                    <Check size={10} className="text-emerald-500" />
                  ) : (
                    <Copy size={10} />
                  )}
                  <span>Copy {previewFormat === 'wget' ? 'wget' : 'cURL'}</span>
                </button>
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-gray-800 bg-[#0d1117] p-2.5 font-mono text-[10.5px] leading-relaxed text-emerald-200">
                {previewFormat === 'wget'
                  ? (revealPreviewSecret
                      ? liveTokenCommands.wgetFull
                      : liveTokenCommands.wgetMasked) ||
                    liveTokenCommands.errorVi ||
                    'Không tạo được lệnh wget.'
                  : revealPreviewSecret
                    ? liveTokenCommands.curlFull
                    : liveTokenCommands.curlMasked}
              </pre>
            </div>
          )}
        </TabsContent>

        {/* Step 3: Token Extraction, JWT preview & Linked APIs */}
        <TabsContent
          value="token"
          className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
        >
          <div className="space-y-2.5 rounded-xl border border-line bg-ground p-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <label className="flex flex-col gap-1 sm:col-span-5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  JSON Path lấy Token (trống = tự dò)
                </span>
                <input
                  type="text"
                  disabled={!canModifySelected}
                  value={draft.config.tokenJsonPath || ''}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, tokenJsonPath: e.target.value },
                    }))
                  }
                  placeholder="access_token"
                  className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-4">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Header gắn vào API
                </span>
                <input
                  type="text"
                  disabled={!canModifySelected}
                  value={draft.config.injectHeaderName || 'Authorization'}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, injectHeaderName: e.target.value },
                    }))
                  }
                  placeholder="Authorization"
                  className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-3">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Prefix
                </span>
                <input
                  type="text"
                  disabled={!canModifySelected}
                  value={draft.config.injectPrefix ?? 'Bearer '}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      config: { ...prev.config, injectPrefix: e.target.value },
                    }))
                  }
                  placeholder="Bearer "
                  className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
                />
              </label>
            </div>

            <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 font-mono text-[10.5px] text-emerald-800 dark:text-emerald-200">
              Tự chèn vào API: <strong>{draft.config.injectHeaderName || 'Authorization'}:</strong>{' '}
              {draft.config.injectPrefix ?? 'Bearer '}
              &lt;token&gt; <span className="text-ink-muted">· hoặc dùng biến {'{{AUTO_TOKEN}}'}</span>
            </div>

            {extractedToken && (
              <div className="space-y-1.5 rounded-lg border border-line bg-panel p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    Token mới nhất ({extractedPath || 'auto'})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setResultTab(decodedJwt.isJwt ? 'jwt' : 'body')
                      setMobilePane('result')
                    }}
                    className="text-[10.5px] font-semibold text-accent-text hover:underline"
                  >
                    Xem đầy đủ ở cột Kết quả →
                  </button>
                </div>
                <p className="break-all font-mono text-[10.5px] text-ink-muted">
                  {revealToken ? extractedToken : maskTokenMiddle(extractedToken)}
                </p>
                {decodedJwt.isJwt && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-ink-muted">
                    <span>
                      sub/client:{' '}
                      <strong className="text-ink">
                        {decodedJwt.summary.clientId || decodedJwt.summary.subject || '—'}
                      </strong>
                    </span>
                    <span>
                      aud:{' '}
                      <strong className="text-ink">
                        {decodedJwt.summary.audiences.join(', ') || '—'}
                      </strong>
                    </span>
                    {jwtExpiryInfo && (
                      <span className={jwtExpiryInfo.expired ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}>
                        {jwtExpiryInfo.text}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Linked APIs Manager */}
          {!creating && selectedPreset ? (
            <div
              ref={linkedSectionRef}
              className="space-y-2.5 rounded-xl border border-line bg-ground p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">
                  API đang dùng cấu hình này ({linkedApisForSelected.length})
                </span>
                {linkedApisForSelected.length > 3 && (
                  <div className="relative w-full sm:w-52">
                    <Search
                      size={11}
                      className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-muted"
                    />
                    <input
                      type="text"
                      value={linkedApiFilter}
                      onChange={(e) => setLinkedApiFilter(e.target.value)}
                      placeholder="Lọc API liên kết..."
                      className="h-7 w-full rounded-md border border-line bg-panel pl-6 pr-6 text-[11px] outline-none focus:border-accent"
                    />
                    {linkedApiFilter && (
                      <button
                        type="button"
                        onClick={() => setLinkedApiFilter('')}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {attachableApiOptions.length > 0 && (
                <div className="flex flex-col gap-1.5 sm:flex-row">
                  <div className="min-w-0 flex-1">
                    <CustomSelect
                      size="sm"
                      ariaLabel="Chọn API để gắn Authen"
                      value={attachApiId}
                      onChange={setAttachApiId}
                      options={[
                        { value: '', label: '+ Chọn API Pod để gắn vào preset này...' },
                        ...attachableApiOptions,
                      ]}
                      className="w-full"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!attachApiId || linkingApi}
                    onClick={() => void handleAttachApi()}
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-line bg-panel px-3 text-[11px] font-semibold text-ink hover:border-accent/50 hover:text-accent-text disabled:opacity-45"
                  >
                    {linkingApi ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />}
                    <span>Gắn API</span>
                  </button>
                </div>
              )}

              {linkedApisForSelected.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[11px] text-ink-muted">
                  Chưa có API nào gắn cấu hình Authen này.
                </p>
              ) : visibleLinkedApis.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[11px] text-ink-muted">
                  Không có API liên kết khớp từ khoá &ldquo;{linkedApiFilter}&rdquo;.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {visibleLinkedApis.map((cmd) => {
                    const method = extractCurlMethod(cmd.command)
                    const endpointPath = extractShortEndpointPath(cmd.command)
                    const canEditCmd =
                      cmd.scope === 'personal'
                        ? cmd.userId === currentUserId
                        : cmd.userId === currentUserId || isAdmin
                    return (
                      <div
                        key={cmd.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-panel px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'shrink-0 rounded px-1.5 py-0 font-mono text-[9.5px] font-bold',
                                METHOD_BADGE[method] || METHOD_BADGE.GET,
                              )}
                            >
                              {method}
                            </span>
                            <span className="truncate text-xs font-semibold text-ink">
                              {cmd.name}
                            </span>
                          </div>
                          {endpointPath && (
                            <p className="truncate pl-10 font-mono text-[10px] text-ink-muted">
                              {endpointPath}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenApiInCallTab(cmd.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text"
                            title="Mở API này bên tab Gọi API Pod"
                          >
                            <Play size={10} />
                            <span>Gọi API</span>
                            <ArrowUpRight size={10} />
                          </button>
                          {canEditCmd && (
                            <button
                              type="button"
                              disabled={linkingApi}
                              onClick={() => void handleDetachApi(cmd)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line text-ink-muted hover:border-status-err/50 hover:text-status-err"
                              title="Gỡ liên kết Authen khỏi API này"
                              aria-label="Gỡ liên kết Authen"
                            >
                              <Unlink size={11} />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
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
