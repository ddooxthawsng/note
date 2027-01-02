import { TokenPresetFields } from './TokenPresetFields'
import { memo, useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2, KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw, Settings2, Zap
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createTokenPreset,
  deleteTokenPreset,
  patchTokenPreset,
  type ApiTokenRequestConfig,
  type CloudApiTokenPreset,
  type CloudShellCommand,
} from '../buildApiClient'
import { extractCurlMethod } from '../curlParser'
import { detectPresetEnv, formatShortTokenPresetLabel } from '../podApiTokenLinks'

export interface TokenPresetDraft {
  id?: string
  scope: 'personal' | 'shared'
  name: string
  senderApp: string
  receiverApp: string
  secret: string
  config: ApiTokenRequestConfig
}

const DEFAULT_TOKEN_CONFIG: ApiTokenRequestConfig = {
  method: 'POST',
  url: 'http://iam-be.cdt-qtht.svc.cluster.local:3012/iam-be/oauth2/token',
  placement: 'iam-basic',
  headers: [
    { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
    { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
    { key: 'Accept', value: 'application/json' },
  ],
  bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
  tokenJsonPath: 'access_token',
  injectHeaderName: 'Authorization',
  injectPrefix: 'Bearer ',
  executeTarget: 'same',
  insecure: false,
}

const PLACEMENT_TEMPLATES: Record<'iam-basic' | 'json' | 'headers' | 'form', Partial<ApiTokenRequestConfig>> = {
  'iam-basic': {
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
  json: {
    placement: 'json',
    method: 'POST',
    headers: [{ key: 'Content-Type', value: 'application/json' }],
    bodyTemplate: '{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}',
  },
  headers: {
    placement: 'headers',
    method: 'POST',
    headers: [
      { key: 'X-Sender-App', value: '{{APP_SEND}}' },
      { key: 'X-Receiver-App', value: '{{APP_RECV}}' },
      { key: 'X-App-Secret', value: '{{APP_SECRET}}' },
    ],
    bodyTemplate: '',
  },
  form: {
    placement: 'form',
    method: 'POST',
    headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
    bodyTemplate:
      'client_id={{APP_SEND}}&client_secret={{APP_SECRET}}&audience={{APP_RECV}}&grant_type=client_credentials',
  },
}

interface ApiTokenPresetBarProps {
  presets: CloudApiTokenPreset[]
  preferredEnvId?: string
  currentUserId: string
  isAdmin: boolean
  selectedPresetId: string
  onSelectPresetId: (id: string) => void
  onPresetsChange: (next: CloudApiTokenPreset[]) => void
  cachedTokenInfo: { tokenPreview: string; fetchedAt: number; matchedPath?: string | null } | null
  testingToken: boolean
  onTestGetToken: (draft: TokenPresetDraft) => void
  onClearCachedToken: () => void
  isPodMode: boolean
  linkedCommandsByPresetId?: Map<string, CloudShellCommand[]>
  currentCommandId?: string | null
  isCurrentTokenEndpoint?: boolean
  tokenEndpointCommand?: CloudShellCommand | null
  suggestedPresets?: CloudApiTokenPreset[]
  returnToCommand?: CloudShellCommand | null
  onClearReturnToCommand?: () => void
  onJumpToCommand?: (cmd: CloudShellCommand, rememberCurrent?: boolean) => void
  onFilterByPresetId?: (presetId: string) => void
  onOpenAuthConfigTab?: (opts?: {
    presetId?: string
    createNew?: boolean
    preferredEnv?: string
  }) => void
  variant?: 'bar' | 'panel'
  hideReturnBanner?: boolean
}

function ApiTokenPresetBarInner({
  presets,
  preferredEnvId,
  currentUserId,
  isAdmin,
  selectedPresetId,
  onSelectPresetId,
  onPresetsChange,
  cachedTokenInfo,
  testingToken,
  onTestGetToken,
  onClearCachedToken,
  isPodMode,
  linkedCommandsByPresetId,
  currentCommandId,
  isCurrentTokenEndpoint = false,
  tokenEndpointCommand,
  suggestedPresets = [],
  returnToCommand,
  onClearReturnToCommand,
  onJumpToCommand,
  onFilterByPresetId,
  onOpenAuthConfigTab,
  variant = 'bar',
  hideReturnBanner = false,
}: ApiTokenPresetBarProps) {
  const [creating, setCreating] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [showLinkedApis, setShowLinkedApis] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [showEndpointCfg, setShowEndpointCfg] = useState(false)
  const [saving, setSaving] = useState(false)
  const [draft, setDraft] = useState<TokenPresetDraft>({
    scope: 'personal',
    name: '',
    senderApp: '',
    receiverApp: '',
    secret: '',
    config: { ...DEFAULT_TOKEN_CONFIG },
  })

  const selectedPreset = presets.find((p) => p.id === selectedPresetId) ?? null
  const canModifySelected =
    creating ||
    !selectedPreset ||
    (selectedPreset.scope === 'personal'
      ? selectedPreset.userId === currentUserId
      : selectedPreset.userId === currentUserId || isAdmin)

  useEffect(() => {
    setDetailsOpen(false)
    setShowEndpointCfg(false)
    setShowLinkedApis(false)
  }, [selectedPresetId])

  useEffect(() => {
    if (creating) return
    if (!selectedPreset) return
    setDraft({
      id: selectedPreset.id,
      scope: selectedPreset.scope,
      name: selectedPreset.name,
      senderApp: selectedPreset.senderApp,
      receiverApp: selectedPreset.receiverApp,
      secret: selectedPreset.secret || '',
      config: {
        ...DEFAULT_TOKEN_CONFIG,
        ...(selectedPreset.config || {}),
        headers: Array.isArray(selectedPreset.config?.headers)
          ? selectedPreset.config.headers
          : DEFAULT_TOKEN_CONFIG.headers,
      },
    })
    setShowSecret(false)
  }, [creating, selectedPreset])

  const isExternalAuthMode = Boolean(onOpenAuthConfigTab)
  const isExpanded =
    !isExternalAuthMode &&
    (creating || (selectedPreset !== null && (detailsOpen || !selectedPreset.hasSecret)))

  const handleStartCreate = () => {
    if (onOpenAuthConfigTab) {
      onOpenAuthConfigTab({ createNew: true, preferredEnv: preferredEnvId })
      return
    }
    setCreating(true)
    setShowEndpointCfg(true)
    setShowSecret(false)
    setDraft({
      scope: 'personal',
      name: '',
      senderApp: '',
      receiverApp: '',
      secret: '',
      config: { ...DEFAULT_TOKEN_CONFIG },
    })
  }

  const handleSelectChange = (val: string) => {
    if (val === '__new__') {
      if (onOpenAuthConfigTab) {
        onOpenAuthConfigTab({ createNew: true, preferredEnv: preferredEnvId })
        return
      }
      handleStartCreate()
      return
    }
    setCreating(false)
    setShowEndpointCfg(false)
    onSelectPresetId(val)
  }

  const handleApplyPlacementTemplate = (tpl: 'iam-basic' | 'json' | 'headers' | 'form') => {
    const patch = PLACEMENT_TEMPLATES[tpl]
    setDraft((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        ...patch,
      },
    }))
  }

  const handleSavePreset = async () => {
    const autoName =
      draft.senderApp.trim() && draft.receiverApp.trim()
        ? `${preferredEnvId ? `[${preferredEnvId.toUpperCase()}] ` : ''}${draft.senderApp.trim()} → ${draft.receiverApp.trim()}`
        : ''
    const finalName = draft.name.trim() || autoName
    if (!finalName) {
      toast.error('Nhập tên cấu hình Token (vd: KSG → DTXDCB SIT).')
      return
    }
    if (!draft.config.url.trim()) {
      toast.error('Nhập URL API Get Token.')
      return
    }
    setSaving(true)
    try {
      if (creating || !selectedPreset) {
        const created = await createTokenPreset({
          scope: draft.scope,
          name: finalName,
          senderApp: draft.senderApp.trim(),
          receiverApp: draft.receiverApp.trim(),
          secret: draft.secret,
          config: draft.config,
        })
        onPresetsChange([created, ...presets])
        setCreating(false)
        setShowEndpointCfg(false)
        onSelectPresetId(created.id)
        onClearCachedToken()
        toast.success('Đã lưu cấu hình Get Token (Secret được mã hóa AES-256-GCM)!')
      } else {
        const updated = await patchTokenPreset(selectedPreset.id, {
          scope: draft.scope,
          name: finalName,
          senderApp: draft.senderApp.trim(),
          receiverApp: draft.receiverApp.trim(),
          secret: draft.secret,
          config: draft.config,
        })
        onPresetsChange(presets.map((p) => (p.id === updated.id ? updated : p)))
        onClearCachedToken()
        toast.success('Đã cập nhật cấu hình Get Token!')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được cấu hình Token')
    } finally {
      setSaving(false)
    }
  }

  const handleDeletePreset = async () => {
    if (!selectedPreset) return
    const ok = await confirmDialog(
      'Xoá cấu hình Get Token?',
      `Xoá preset "${selectedPreset.name}" khỏi hệ thống?`,
      'Xoá',
    )
    if (!ok) return
    try {
      await deleteTokenPreset(selectedPreset.id)
      onPresetsChange(presets.filter((p) => p.id !== selectedPreset.id))
      onSelectPresetId('')
      onClearCachedToken()
      toast.success('Đã xoá cấu hình Get Token.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được preset')
    }
  }

  const sortedPresets = (() => {
    const env = (preferredEnvId || '').trim().toLowerCase()
    if (env !== 'sit' && env !== 'uat') return presets
    const tagRe = new RegExp(`^\\[${env}\\]`, 'i')
    return [...presets].sort((a, b) => {
      const aMatch = tagRe.test(a.name.trim()) ? 0 : 1
      const bMatch = tagRe.test(b.name.trim()) ? 0 : 1
      if (aMatch !== bMatch) return aMatch - bMatch
      return a.name.localeCompare(b.name)
    })
  })()

  const linkedForSelected =
    selectedPreset && linkedCommandsByPresetId
      ? linkedCommandsByPresetId.get(selectedPreset.id) ?? []
      : []

  const envFilteredPresets = (() => {
    const env = (preferredEnvId || '').trim().toLowerCase()
    if (env !== 'sit' && env !== 'uat') return presets
    return presets.filter((p) => detectPresetEnv(p) === env)
  })()

  const activeProviderPresetsWithLinks = envFilteredPresets
    .map((p) => ({
      preset: p,
      count: linkedCommandsByPresetId?.get(p.id)?.length ?? 0,
    }))
    .filter((item) => item.count > 0)
  const totalProviderLinkedApis = activeProviderPresetsWithLinks.reduce((acc, i) => acc + i.count, 0)

  const isPanel = variant === 'panel'

  return (
    <div
      className={cn(
        'space-y-2.5 rounded-xl border px-3 py-2.5',
        isPanel
          ? 'border-line bg-ground'
          : 'border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 dark:border-amber-500/25 dark:bg-amber-950/15',
      )}
    >
      {/* Return Breadcrumb when jumped here from a linked Business API */}
      {!hideReturnBanner && returnToCommand && onJumpToCommand && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-[11px] text-sky-800 dark:text-sky-200">
          <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
            <Link2 size={12} className="shrink-0 text-sky-500" />
            <span className="truncate">
              Đang xem API Token từ: <strong>{returnToCommand.name}</strong>
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              onJumpToCommand(returnToCommand, false)
              onClearReturnToCommand?.()
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-sky-700"
          >
            <ArrowLeft size={10} /> Quay lại API đó
          </button>
        </div>
      )}

      {/* Row 1: Preset selector & primary authen actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', isPanel && 'flex-1')}>
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold',
              isPanel ? 'text-ink-muted' : 'text-amber-800 dark:text-amber-200',
            )}
          >
            <KeyRound size={12} className={isPanel ? 'text-amber-500' : undefined} />{' '}
            {isPanel ? 'IAM Token' : selectedPreset ? 'Token liên kết' : 'Token'}
          </span>
          <CustomSelect
            size="sm"
            ariaLabel="Chọn cấu hình Get Token"
            value={creating ? '__new__' : selectedPresetId}
            onChange={handleSelectChange}
            options={[
              { value: '', label: 'Không dùng Auto Token' },
              ...sortedPresets.map((p) => {
                const count = linkedCommandsByPresetId?.get(p.id)?.length ?? 0
                return {
                  value: p.id,
                  label: `${p.name} (${p.senderApp || '?'} → ${p.receiverApp || '?'})${count > 0 ? ` · ${count} API` : ''}${p.scope === 'shared' ? ' · Chung' : ''}`,
                }
              }),
              { value: '__new__', label: '+ Tạo cấu hình Get Token mới' },
            ]}
            className={isPanel ? 'min-w-[200px] flex-1 max-w-[440px]' : 'min-w-[190px] max-w-[330px]'}
          />
          {!isPanel && selectedPreset && !creating && (
            <>
              <span className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/30 bg-panel px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                {selectedPreset.senderApp || '?'} → {selectedPreset.receiverApp || '?'}
                {selectedPreset.hasSecret ? (
                  <CheckCircle2 size={10} className="text-emerald-500" />
                ) : (
                  <span className="text-red-500" title="Thiếu Secret">
                    !
                  </span>
                )}
              </span>
              {isExternalAuthMode && (
                <span
                  className="hidden shrink-0 items-center rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink-muted sm:inline-flex"
                  title="Header tự động chèn vào request khi chạy"
                >
                  {selectedPreset.config?.injectHeaderName || 'Authorization'}:{' '}
                  {(selectedPreset.config?.injectPrefix ?? 'Bearer ').trim() || ''} &lt;token&gt;
                </span>
              )}
            </>
          )}
          {!creating && (
            <button
              type="button"
              onClick={handleStartCreate}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-semibold transition',
                isPanel
                  ? 'border-line bg-panel text-ink-body hover:border-accent/50 hover:text-accent-text'
                  : 'h-6 border-amber-500/35 bg-panel text-[10px] text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200',
              )}
            >
              <Plus size={11} /> {isExternalAuthMode ? 'Tạo mới' : 'Mới'}
            </button>
          )}
          {isPanel && isExternalAuthMode && onOpenAuthConfigTab && (
            <button
              type="button"
              onClick={() =>
                onOpenAuthConfigTab({
                  presetId: selectedPreset?.id,
                  preferredEnv: preferredEnvId,
                })
              }
              className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-panel px-2 text-[10.5px] font-semibold text-ink-muted transition hover:border-accent/50 hover:text-accent-text"
              title="Chỉnh sửa chi tiết, Secret và Endpoint tại tab Authen"
            >
              <Settings2 size={11} />
              <span>Cấu hình Authen →</span>
            </button>
          )}
        </div>

        {!isPanel && (
          <div className="flex flex-wrap items-center gap-1.5">
            {!selectedPreset && !creating && isExternalAuthMode && onOpenAuthConfigTab && (
              <button
                type="button"
                onClick={() => onOpenAuthConfigTab({ preferredEnv: preferredEnvId })}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/35 bg-panel px-2 text-[10px] font-semibold text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200"
                title="Mở tab Cấu hình Authen để quản lý, test token và xem JWT"
              >
                <Settings2 size={10} />
                <span>Quản lý Authen ({presets.length}) →</span>
              </button>
            )}
            {cachedTokenInfo && !creating && selectedPreset && (
              <>
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                  title={`Lấy lúc ${new Date(cachedTokenInfo.fetchedAt).toLocaleTimeString('vi-VN')}${cachedTokenInfo.matchedPath ? ` · path: ${cachedTokenInfo.matchedPath}` : ''}`}
                >
                  <CheckCircle2 size={10} /> {cachedTokenInfo.tokenPreview}
                </span>
                <button
                  type="button"
                  onClick={onClearCachedToken}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-panel px-1.5 text-[10px] font-medium text-ink-muted hover:text-accent-text"
                  title="Xoá cache token để lấy lại token mới ở lần chạy tiếp theo"
                >
                  <RefreshCw size={10} />
                </button>
              </>
            )}
            {selectedPreset && !creating && (
              <>
                {linkedForSelected.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowLinkedApis((v) => !v)}
                    className={cn(
                      'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10px] font-semibold transition',
                      showLinkedApis
                        ? 'border-accent bg-accent text-white'
                        : 'border-accent/35 bg-accent/10 text-accent-text hover:bg-accent-hover hover:text-white',
                    )}
                    title="Xem danh sách các API đang dùng chung Token này"
                  >
                    <Link2 size={10} />
                    <span>{linkedForSelected.length} API {showLinkedApis ? '▴' : '▾'}</span>
                  </button>
                )}
                {tokenEndpointCommand &&
                  tokenEndpointCommand.id !== currentCommandId &&
                  onJumpToCommand && (
                    <button
                      type="button"
                      onClick={() => onJumpToCommand(tokenEndpointCommand, true)}
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-sky-500/40 bg-panel px-2 text-[10px] font-semibold text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300"
                      title={`Mở lệnh API Lấy Token gốc: ${tokenEndpointCommand.name}`}
                    >
                      <ArrowUpRight size={10} />
                      <span>API Token gốc</span>
                    </button>
                  )}
                <button
                  type="button"
                  disabled={testingToken || !draft.config.url.trim()}
                  onClick={() => onTestGetToken(draft)}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2 text-[10px] font-semibold text-sky-700 hover:bg-sky-600 hover:text-white disabled:opacity-45 dark:text-sky-300"
                >
                  {testingToken ? <Loader2 size={10} className="animate-spin" /> : <Zap size={10} />}
                  <span>Test</span>
                </button>
                {isExternalAuthMode && onOpenAuthConfigTab ? (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAuthConfigTab({ presetId: selectedPreset.id, preferredEnv: preferredEnvId })
                    }
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/40 bg-panel px-2 text-[10px] font-semibold text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200"
                    title="Chỉnh sửa chi tiết, Secret và Endpoint tại tab Cấu hình Authen"
                  >
                    <Settings2 size={10} />
                    <span>Cấu hình Authen →</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDetailsOpen((v) => !v)}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/35 bg-panel px-2 text-[10px] font-semibold text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200"
                  >
                    <span>{isExpanded ? 'Thu gọn ▴' : 'Sửa / Chi tiết ▾'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Row 2 (panel mode only): clean metadata & token actions */}
      {isPanel && selectedPreset && !creating && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-0.5 font-mono font-semibold text-ink">
              {selectedPreset.senderApp || '?'} → {selectedPreset.receiverApp || '?'}
              {selectedPreset.hasSecret ? (
                <CheckCircle2 size={10} className="text-emerald-500" />
              ) : (
                <span className="text-red-500" title="Thiếu Secret">
                  !
                </span>
              )}
            </span>
            <span
              className="inline-flex items-center rounded-md border border-line bg-panel px-2 py-0.5 font-mono text-[10px] text-ink-muted"
              title="Header tự động chèn vào request khi chạy"
            >
              {selectedPreset.config?.injectHeaderName || 'Authorization'}:{' '}
              {(selectedPreset.config?.injectPrefix ?? 'Bearer ').trim() || ''} &lt;token&gt;
            </span>
            {cachedTokenInfo && (
              <>
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                  title={`Lấy lúc ${new Date(cachedTokenInfo.fetchedAt).toLocaleTimeString('vi-VN')}${cachedTokenInfo.matchedPath ? ` · path: ${cachedTokenInfo.matchedPath}` : ''}`}
                >
                  <CheckCircle2 size={10} /> {cachedTokenInfo.tokenPreview}
                </span>
                <button
                  type="button"
                  onClick={onClearCachedToken}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-panel text-ink-muted hover:text-accent-text"
                  title="Xoá cache token để lấy lại token mới"
                >
                  <RefreshCw size={10} />
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {linkedForSelected.length > 0 && (
              <button
                type="button"
                onClick={() => setShowLinkedApis((v) => !v)}
                className={cn(
                  'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[10px] font-semibold transition',
                  showLinkedApis
                    ? 'border-accent/60 bg-accent/10 text-accent-text'
                    : 'border-line bg-panel text-ink-body hover:border-accent/40 hover:text-accent-text',
                )}
              >
                <Link2 size={10} />
                <span>{linkedForSelected.length} API {showLinkedApis ? '▴' : '▾'}</span>
              </button>
            )}
            {tokenEndpointCommand &&
              tokenEndpointCommand.id !== currentCommandId &&
              onJumpToCommand && (
                <button
                  type="button"
                  onClick={() => onJumpToCommand(tokenEndpointCommand, true)}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-panel px-2 text-[10px] font-semibold text-ink-body hover:border-sky-500/50 hover:text-sky-600"
                >
                  <ArrowUpRight size={10} />
                  <span>API Token gốc</span>
                </button>
              )}
            <button
              type="button"
              disabled={testingToken || !draft.config.url.trim()}
              onClick={() => onTestGetToken(draft)}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-panel px-2 text-[10px] font-semibold text-ink-body hover:border-sky-500/50 hover:text-sky-600 disabled:opacity-45"
            >
              {testingToken ? <Loader2 size={10} className="animate-spin" /> : <Zap size={10} />}
              <span>Test Token</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Sibling APIs Explorer when [🔗 N API ▾] is open */}
      {selectedPreset && !creating && showLinkedApis && linkedForSelected.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-accent/25 bg-panel p-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <span className="font-semibold text-ink-muted">
              Các API liên kết chung Token <strong className="text-ink">{formatShortTokenPresetLabel(selectedPreset)}</strong> ({linkedForSelected.length})
            </span>
            {onFilterByPresetId && (
              <button
                type="button"
                onClick={() => onFilterByPresetId(selectedPreset.id)}
                className="rounded bg-accent/10 px-2 py-0.5 font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
              >
                Lọc {linkedForSelected.length} API ở cột trái
              </button>
            )}
          </div>
          <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
            {linkedForSelected.map((cmd) => {
              const method = extractCurlMethod(cmd.command)
              const isCurrent = cmd.id === currentCommandId
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={() => onJumpToCommand?.(cmd, false)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md border px-2 py-1 text-left text-[11px] transition',
                    isCurrent
                      ? 'border-accent/60 bg-accent/10 font-semibold text-accent-text'
                      : 'border-line bg-ground text-ink-body hover:border-accent/40',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="shrink-0 rounded bg-sky-500/15 px-1 py-0 font-mono text-[9px] font-bold text-sky-700 dark:text-sky-300">
                      {method}
                    </span>
                    <span className="truncate">{cmd.name.replace(/^\[(SIT|UAT)\]\s*/i, '')}</span>
                  </span>
                  {isCurrent ? (
                    <span className="shrink-0 text-[9px] font-semibold">Đang mở</span>
                  ) : (
                    <ArrowUpRight size={11} className="shrink-0 text-ink-muted" />
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Token Provider Dashboard when viewing /oauth2/token itself */}
      {isCurrentTokenEndpoint && !selectedPreset && !creating && (
        <div className="space-y-1.5 border-t border-amber-500/20 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-amber-900 dark:text-amber-200">
            <span className="inline-flex items-center gap-1 font-semibold">
              <KeyRound size={11} /> API Cấp Token Gốc — đang nuôi{' '}
              <strong>{activeProviderPresetsWithLinks.length}</strong> preset /{' '}
              <strong>{totalProviderLinkedApis}</strong> API nghiệp vụ
              {preferredEnvId ? ` (${preferredEnvId.toUpperCase()})` : ''}
            </span>
          </div>
          {activeProviderPresetsWithLinks.length > 0 && (
            <div className="flex max-h-24 flex-wrap items-center gap-1 overflow-y-auto pr-0.5">
              {activeProviderPresetsWithLinks.map(({ preset, count }) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onFilterByPresetId?.(preset.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-panel px-2 py-0.5 text-[10px] font-semibold text-amber-900 transition hover:bg-amber-500 hover:text-white dark:text-amber-200"
                  title={`${preset.name} (${preset.senderApp} → ${preset.receiverApp}) — Bấm để lọc ${count} API liên kết ở cột trái`}
                >
                  <span>🔑 {formatShortTokenPresetLabel(preset)}</span>
                  <span className="rounded bg-amber-500/15 px-1 font-mono text-[9px]">{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Smart 1-click Suggestion strip for unlinked APIs */}
      {!selectedPreset && !isCurrentTokenEndpoint && !creating && suggestedPresets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-amber-500/20 pt-1.5 text-[10px]">
          <span className="font-semibold text-amber-800 dark:text-amber-200">Gợi ý liên kết:</span>
          {suggestedPresets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectPresetId(p.id)}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-panel px-2 py-0.5 font-semibold text-amber-900 transition hover:bg-amber-500 hover:text-white dark:text-amber-200"
              title={`Gắn Token "${p.name}" vào API này`}
            >
              <span>+ 🔑 {formatShortTokenPresetLabel(p)}</span>
              <span className="font-mono text-[9px] opacity-80">
                ({p.senderApp}→{p.receiverApp})
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Expanded 3-Field Form (App gửi, App nhận, Secret) + Collapsible Endpoint Config */}
      {isExpanded && (
        <TokenPresetFields
          creating={creating}
          draft={draft}
          setDraft={setDraft}
          canModifySelected={canModifySelected}
          showSecret={showSecret}
          selectedPreset={selectedPreset}
          setShowSecret={setShowSecret}
          setShowEndpointCfg={setShowEndpointCfg}
          showEndpointCfg={showEndpointCfg}
          testingToken={testingToken}
          onTestGetToken={onTestGetToken}
          saving={saving}
          handleSavePreset={handleSavePreset}
          handleDeletePreset={handleDeletePreset}
          setCreating={setCreating}
          isPodMode={isPodMode}
          handleApplyPlacementTemplate={handleApplyPlacementTemplate}
        />
      )}
    </div>
  )
}

const ApiTokenPresetBar = memo(ApiTokenPresetBarInner)
export default ApiTokenPresetBar
