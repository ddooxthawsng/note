import { normalizeKey } from './normalizeKey'
import { PersonalVariables } from './PersonalVariables'
import { CreateVariables } from './CreateVariables'
import { VariableReferences } from './VariableReferences'
import { EnvironmentStatus } from './EnvironmentStatus'
import { useVariableFilters } from './useVariableFilters'
import { useVariableCreation } from './useVariableCreation'
import { PodEnvToolbar } from './PodEnvToolbar'
import { PodEnvSources } from './PodEnvSources'
import { PodEnvTable } from './PodEnvTable'
import { SharedVariableMenu } from './SharedVariableMenu'
import { PersonalVariableMenu } from './PersonalVariableMenu'
import { memo, useMemo, useState } from 'react'
import {
  ArrowLeftRight, Check,
  Copy, Loader2, Save,
  Search,
  Server, X
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  Switch
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  deleteSharedEnv,
  upsertSharedEnv,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type CloudShellCommand,
} from '@/tools/build/buildApiClient'
import type { K8sEnvConfig } from '@/tools/build/buildProfiles'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import {
  type ActivePodEnv
} from './podEnvVariables'

export interface PodEnvManagerTabProps {
  activeEnv: ActivePodEnv
  onSelectActiveEnv: (next: ActivePodEnv) => void
  sharedEnv: CloudSharedEnvItem[]
  onSharedEnvChange: (next: CloudSharedEnvItem[]) => void
  personalEnvVars: Record<string, string>
  onPersonalEnvVarsChange: (next: Record<string, string>) => void
  commands: CloudShellCommand[]
  isAdmin: boolean
  activeTemplateId: string
  onSelectTemplateId: (id: string) => void
  templateOptions: Array<{ id: string; title: string }>
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  onOpenK8sSetup: () => void
  onOpenApiInCallTab: (commandId: string) => void
}

export type EnvViewMode = 'sit' | 'uat' | 'compare' | 'personal'
export type CreateTargetMode = 'both' | 'sit' | 'uat' | 'common'

export interface SharedCtxMenuState {
  item: CloudSharedEnvItem
  baseKey: string
  refCmds: CloudShellCommand[]
  x: number
  y: number
  align: 'start' | 'end'
}

export interface PersonalCtxMenuState {
  envKey: string
  value: string
  x: number
  y: number
  align: 'start' | 'end'
}


function PodEnvManagerTabInner({
  activeEnv,
  onSelectActiveEnv,
  sharedEnv,
  onSharedEnvChange,
  personalEnvVars,
  onPersonalEnvVarsChange,
  commands,
  isAdmin,
  activeTemplateId,
  onSelectTemplateId,
  templateOptions,
  cloudK8sConfigs,
  localK8sConfigs,
  onOpenK8sSetup,
  onOpenApiInCallTab,
}: PodEnvManagerTabProps) {
  const [viewMode, setViewMode] = useState<EnvViewMode>(() =>
    activeEnv === 'uat' ? 'uat' : 'sit',
  )
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({})
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [k8sPopoverOpen, setK8sPopoverOpen] = useState(false)

  // Context menus & linked-API dialog
  const [sharedCtxMenu, setSharedCtxMenu] = useState<SharedCtxMenuState | null>(null)
  const [personalCtxMenu, setPersonalCtxMenu] = useState<PersonalCtxMenuState | null>(null)
  const [refsDialog, setRefsDialog] = useState<{
    varLabel: string
    cmds: CloudShellCommand[]
  } | null>(null)

  // Inline row edit state (shared env)
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editSecret, setEditSecret] = useState(false)
  const [savingKey, setSavingKey] = useState<string | null>(null)

  // Inline Create Panel state
  const {
    setCreateOpen, setCreateTarget, createOpen, createTarget, createBaseKey, setCreateBaseKey,
    createIsSecret, createSitValue, setCreateSitValue, createUatValue, setCreateUatValue,
    createDesc, setCreateDesc, setCreateIsSecret, creating, handleCreateVars,
  } = useVariableCreation({ sharedEnv, onSharedEnvChange })

  // Personal Env editor state
  const [personalKeyDraft, setPersonalKeyDraft] = useState('')
  const [personalValDraft, setPersonalValDraft] = useState('')
  const [editingPersonalKey, setEditingPersonalKey] = useState<string | null>(null)
  const [editingPersonalVal, setEditingPersonalVal] = useState('')

  const {
    visiblePersonalEntries, visiblePairs, sitVarsCount, uatVarsCount, personalEntries,
    diffCount, search, setSearch, setTypeFilter, typeFilter, setSourceFilter, sourceFilter,
    sourceCounts, availableSources, onlyDiff, setOnlyDiff, getRefsForItem,
  } = useVariableFilters({ sharedEnv, commands, personalEnvVars, viewMode })

  const sitK8sMeta = useMemo(() => {
    const cloud = cloudK8sConfigs.find(
      (c) => c.configId === activeTemplateId && c.envId.toLowerCase() === 'sit',
    )
    const local = localK8sConfigs?.sit
    return cloud || local
      ? { namespace: cloud?.namespace || local?.namespace || 'spec-finance-asset', ready: true }
      : { namespace: '', ready: false }
  }, [activeTemplateId, cloudK8sConfigs, localK8sConfigs])

  const uatK8sMeta = useMemo(() => {
    const cloud = cloudK8sConfigs.find(
      (c) => c.configId === activeTemplateId && c.envId.toLowerCase() === 'uat',
    )
    const local = localK8sConfigs?.uat
    return cloud || local
      ? { namespace: cloud?.namespace || local?.namespace || 'spec-finance-asset', ready: true }
      : { namespace: '', ready: false }
  }, [activeTemplateId, cloudK8sConfigs, localK8sConfigs])

  const sitIngressItem = useMemo(
    () => sharedEnv.find((i) => i.envKey === 'CDT_INGRESS_SIT') ?? null,
    [sharedEnv],
  )
  const uatIngressItem = useMemo(
    () => sharedEnv.find((i) => i.envKey === 'CDT_INGRESS_UAT') ?? null,
    [sharedEnv],
  )

  const activeTemplateTitle = useMemo(
    () => templateOptions.find((t) => t.id === activeTemplateId)?.title || '',
    [activeTemplateId, templateOptions],
  )

  const handleCopy = async (text: string, id: string, label: string) => {
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedKey(id)
      toast.success(`Đã copy ${label}`)
      window.setTimeout(() => setCopiedKey((prev) => (prev === id ? null : prev)), 1500)
    } else {
      toast.error('Không copy được vào clipboard')
    }
  }

  const handleCopySharedValue = async (item: CloudSharedEnvItem) => {
    if (item.isSecret) {
      const ok = await confirmDialog(
        'Copy giá trị Secret?',
        `Biến "${item.envKey}" là Secret đã mã hóa. Bạn có chắc muốn copy giá trị thật vào clipboard?`,
        'Copy',
      )
      if (!ok) return
    }
    await handleCopy(item.envValue, `val-${item.envKey}`, `giá trị ${item.envKey}`)
  }

  const handleCopyVisibleKeys = async () => {
    const keys =
      viewMode === 'personal'
        ? visiblePersonalEntries.map(([k]) => `{{${k}}}`)
        : visiblePairs.map((p) => `{{${p.baseKey}}}`)
    if (keys.length === 0) {
      toast.error('Không có biến nào để copy.')
      return
    }
    await handleCopy(keys.join('\n'), 'export-keys', `${keys.length} tên biến`)
  }

  const handleCopyVisibleDotEnv = async () => {
    const lines: string[] = []
    if (viewMode === 'personal') {
      for (const [k, v] of visiblePersonalEntries) {
        lines.push(`${k}=${v}`)
      }
    } else {
      for (const pair of visiblePairs) {
        const item =
          viewMode === 'uat'
            ? pair.uatItem || pair.commonItem
            : pair.sitItem || pair.commonItem
        if (!item) continue
        lines.push(`${item.envKey}=${item.isSecret ? '***' : item.envValue}`)
      }
    }
    if (lines.length === 0) {
      toast.error('Không có biến nào để xuất.')
      return
    }
    await handleCopy(lines.join('\n'), 'export-dotenv', `${lines.length} dòng .env (ẩn Secret)`)
  }

  const startInlineEdit = (item: CloudSharedEnvItem) => {
    setEditingKey(item.envKey)
    setEditValue(item.isSecret ? '' : item.envValue)
    setEditDesc(item.description || '')
    setEditSecret(item.isSecret)
  }

  const handleSaveInlineEdit = async (targetKey: string) => {
    if (!editValue.trim() && !editSecret) {
      toast.error('Nhập giá trị biến Env trước khi lưu.')
      return
    }
    setSavingKey(targetKey)
    try {
      const saved = await upsertSharedEnv(targetKey, {
        value: editValue,
        isSecret: editSecret,
        description: editDesc.trim(),
      })
      const idx = sharedEnv.findIndex((i) => i.envKey === saved.envKey)
      const next =
        idx >= 0
          ? sharedEnv.map((i) => (i.envKey === saved.envKey ? saved : i))
          : [...sharedEnv, saved].sort((a, b) => a.envKey.localeCompare(b.envKey))
      onSharedEnvChange(next)
      setEditingKey(null)
      toast.success(`Đã cập nhật ${saved.envKey}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không cập nhật được biến Env')
    } finally {
      setSavingKey(null)
    }
  }

  const handleDeleteEnv = async (envKey: string) => {
    const ok = await confirmDialog(
      'Xoá biến Env dùng chung?',
      `Xoá biến "${envKey}" khỏi hệ thống?`,
      'Xoá',
    )
    if (!ok) return
    try {
      await deleteSharedEnv(envKey)
      onSharedEnvChange(sharedEnv.filter((i) => i.envKey !== envKey))
      if (editingKey === envKey) setEditingKey(null)
      toast.success(`Đã xoá ${envKey}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được biến Env')
    }
  }

  const handleAddPersonalVar = () => {
    const k = normalizeKey(personalKeyDraft)
    if (!k) {
      toast.error('Nhập tên biến cá nhân (VD: PROJECT_ID).')
      return
    }
    onPersonalEnvVarsChange({ ...personalEnvVars, [k]: personalValDraft })
    setPersonalKeyDraft('')
    setPersonalValDraft('')
    toast.success(`Đã lưu biến cá nhân {{${k}}}`)
  }

  const handleDeletePersonalVar = async (key: string) => {
    const ok = await confirmDialog(
      'Xoá biến cá nhân?',
      `Xoá biến "${key}" khỏi trình duyệt này?`,
      'Xoá',
    )
    if (!ok) return
    const next = { ...personalEnvVars }
    delete next[key]
    onPersonalEnvVarsChange(next)
    toast.success(`Đã xoá {{${key}}}`)
  }

  const renderInlineEditor = (item: CloudSharedEnvItem) => (
    <div className="space-y-2 rounded-lg border border-accent/50 bg-accent/5 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-xs font-bold text-accent-text">{`{{${item.envKey}}}`}</code>
        <div className="ml-auto flex items-center gap-1.5 text-[11px] text-ink-muted">
          <Switch
            id={`edit-sec-${item.envKey}`}
            checked={editSecret}
            onCheckedChange={setEditSecret}
          />
          <label htmlFor={`edit-sec-${item.envKey}`} className="cursor-pointer">
            Secret (mã hóa AES-256-GCM)
          </label>
        </div>
      </div>
      <input
        type={editSecret ? 'password' : 'text'}
        autoFocus
        value={editValue}
        onChange={(e) => setEditValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void handleSaveInlineEdit(item.envKey)
          if (e.key === 'Escape') setEditingKey(null)
        }}
        placeholder={
          item.isSecret ? 'Nhập giá trị Secret mới (để trống nếu không đổi)...' : 'Nhập giá trị URL / key'
        }
        className="w-full rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="text"
          value={editDesc}
          onChange={(e) => setEditDesc(e.target.value)}
          placeholder="Mô tả ngắn (tuỳ chọn)"
          className="min-w-[180px] flex-1 rounded-lg border border-line bg-panel px-2.5 py-1 text-[11px] outline-none focus:border-accent"
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditingKey(null)}
            className="inline-flex h-7 items-center rounded-lg border border-line bg-panel px-2.5 text-[11px] font-semibold text-ink-muted hover:text-ink"
          >
            Huỷ
          </button>
          <button
            type="button"
            disabled={savingKey === item.envKey}
            onClick={() => void handleSaveInlineEdit(item.envKey)}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-3 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {savingKey === item.envKey ? (
              <Loader2 size={11} className="animate-spin" />
            ) : (
              <Save size={11} />
            )}
            Lưu
          </button>
        </div>
      </div>
    </div>
  )

  const currentK8s = viewMode === 'uat' ? uatK8sMeta : sitK8sMeta
  const currentIngress = viewMode === 'uat' ? uatIngressItem : sitIngressItem

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 lg:h-full lg:overflow-hidden">
      {/* Compact Calm Top Bar: Segmented View (SIT | UAT | Cá nhân) + Compare toggle + K8s / Ingress strip + overflow menu */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-2 shadow-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* Calm neutral segmented control matching PodApiToolPage */}
          <div className="inline-flex h-8 items-center rounded-lg border border-line bg-ground p-0.5 text-[11.5px] font-semibold">
            {(
              [
                { id: 'sit', label: 'SIT', dot: 'bg-emerald-500', count: sitVarsCount },
                { id: 'uat', label: 'UAT', dot: 'bg-sky-500', count: uatVarsCount },
                { id: 'personal', label: 'Cá nhân', dot: 'bg-purple-500', count: personalEntries.length },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setViewMode(opt.id)}
                className={cn(
                  'inline-flex h-full items-center gap-1.5 rounded-md px-2.5 transition',
                  viewMode === opt.id
                    ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', opt.dot)} />
                <span>{opt.label}</span>
                <span className="font-mono text-[10px] font-medium text-ink-muted">{opt.count}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'compare' ? (activeEnv === 'uat' ? 'uat' : 'sit') : 'compare'))}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition',
              viewMode === 'compare'
                ? 'border-accent/50 bg-accent/10 text-accent-text'
                : 'border-line bg-ground text-ink-muted hover:border-line hover:text-ink',
            )}
            title="So sánh song song SIT ↔ UAT"
          >
            <ArrowLeftRight size={12} />
            <span className="hidden sm:inline">So sánh</span>
            {diffCount > 0 && (
              <span className="rounded-full bg-amber-500/15 px-1.5 py-0 font-mono text-[10px] font-bold text-amber-800 dark:text-amber-200">
                {diffCount}
              </span>
            )}
          </button>

          {/* Compact K8s status / Ingress info strip */}
          {(viewMode === 'sit' || viewMode === 'uat') && (
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
              <EnvironmentStatus
                k8sPopoverOpen={k8sPopoverOpen}
                setK8sPopoverOpen={setK8sPopoverOpen}
                currentK8s={currentK8s}
                viewMode={viewMode}
                templateOptions={templateOptions}
                activeTemplateId={activeTemplateId}
                onSelectTemplateId={onSelectTemplateId}
                activeTemplateTitle={activeTemplateTitle}
                onOpenK8sSetup={onOpenK8sSetup}
              />

              {currentIngress && (
                <button
                  type="button"
                  onClick={() => void handleCopy(currentIngress.envValue, 'ingress', 'URL Ingress')}
                  className="hidden h-7 max-w-[240px] items-center gap-1 rounded-lg border border-line bg-ground px-2 font-mono text-[10.5px] text-ink-muted transition hover:border-accent/40 hover:text-ink xl:inline-flex"
                  title={`Click để copy Ingress: ${currentIngress.envValue}`}
                >
                  <span className="truncate">
                    {currentIngress.envValue.replace(/^https?:\/\//, '')}
                  </span>
                  {copiedKey === 'ingress' ? (
                    <Check size={10} className="shrink-0 text-emerald-500" />
                  ) : (
                    <Copy size={10} className="shrink-0" />
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        <PodEnvToolbar
          viewMode={viewMode}
          activeEnv={activeEnv}
          onSelectActiveEnv={onSelectActiveEnv}
          isAdmin={isAdmin}
          setCreateOpen={setCreateOpen}
          setCreateTarget={setCreateTarget}
          setViewMode={setViewMode}
          diffCount={diffCount}
          currentIngress={currentIngress}
          handleCopy={handleCopy}
          handleCopyVisibleKeys={handleCopyVisibleKeys}
          handleCopyVisibleDotEnv={handleCopyVisibleDotEnv}
          onOpenK8sSetup={onOpenK8sSetup}
        />
      </div>

      {/* Main Content Area */}
      {viewMode === 'personal' ? (
        <PersonalVariables
          search={search}
          setSearch={setSearch}
          personalKeyDraft={personalKeyDraft}
          setPersonalKeyDraft={setPersonalKeyDraft}
          personalValDraft={personalValDraft}
          setPersonalValDraft={setPersonalValDraft}
          handleAddPersonalVar={handleAddPersonalVar}
          visiblePersonalEntries={visiblePersonalEntries}
          setPersonalCtxMenu={setPersonalCtxMenu}
          editingPersonalKey={editingPersonalKey}
          editingPersonalVal={editingPersonalVal}
          setEditingPersonalVal={setEditingPersonalVal}
          onPersonalEnvVarsChange={onPersonalEnvVarsChange}
          personalEnvVars={personalEnvVars}
          setEditingPersonalKey={setEditingPersonalKey}
          handleCopy={handleCopy}
          copiedKey={copiedKey}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row lg:overflow-hidden">
          {/* Left Source / Type Filter Sidebar */}
          <PodEnvSources
            setTypeFilter={setTypeFilter}
            typeFilter={typeFilter}
            setSourceFilter={setSourceFilter}
            sourceFilter={sourceFilter}
            sourceCounts={sourceCounts}
            availableSources={availableSources}
          />

          {/* Right Variable Workspace */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-2xl border border-line bg-panel p-3 shadow-sm">
            {/* Search & Compare Filter Toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
              <div className="relative min-w-[200px] flex-1 sm:max-w-sm">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên biến, URL, port, mô tả..."
                  className="h-8 w-full rounded-lg border border-line bg-ground pl-8 pr-7 text-xs outline-none focus:border-accent"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                    aria-label="Xoá tìm kiếm"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
                {viewMode === 'compare' && (
                  <div className="flex items-center gap-1.5">
                    <Switch
                      id="env-only-diff-switch"
                      checked={onlyDiff}
                      onCheckedChange={setOnlyDiff}
                    />
                    <label htmlFor="env-only-diff-switch" className="cursor-pointer font-semibold">
                      Chỉ biến khác nhau ({diffCount})
                    </label>
                  </div>
                )}
                <span className="hidden text-[10.5px] sm:inline">
                  Chuột phải vào biến để sửa, xem API hoặc xoá
                </span>
              </div>
            </div>

            {/* Inline Create Panel */}
            {isAdmin && createOpen && (
              <CreateVariables
                setCreateTarget={setCreateTarget}
                createTarget={createTarget}
                createBaseKey={createBaseKey}
                setCreateBaseKey={setCreateBaseKey}
                createIsSecret={createIsSecret}
                createSitValue={createSitValue}
                setCreateSitValue={setCreateSitValue}
                createUatValue={createUatValue}
                setCreateUatValue={setCreateUatValue}
                createDesc={createDesc}
                setCreateDesc={setCreateDesc}
                setCreateIsSecret={setCreateIsSecret}
                setCreateOpen={setCreateOpen}
                creating={creating}
                handleCreateVars={handleCreateVars}
              />
            )}

            {/* Variable List / Compare Matrix */}
            <PodEnvTable
              visiblePairs={visiblePairs}
              viewMode={viewMode}
              editingKey={editingKey}
              renderInlineEditor={renderInlineEditor}
              revealedKeys={revealedKeys}
              getRefsForItem={getRefsForItem}
              setSharedCtxMenu={setSharedCtxMenu}
              handleCopy={handleCopy}
              copiedKey={copiedKey}
              setRefsDialog={setRefsDialog}
            />

            {!isAdmin && (
              <p className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-ink-muted">
                <Server size={11} /> Chỉ Admin mới chỉnh sửa biến dùng chung — dùng tab{' '}
                <button
                  type="button"
                  onClick={() => setViewMode('personal')}
                  className="font-semibold text-accent-text hover:underline"
                >
                  Cá nhân
                </button>{' '}
                để đặt biến override cục bộ.
              </p>
            )}
          </section>
        </div>
      )}

      {/* Right-click & "..." Shared Variable Context Menu */}
      <SharedVariableMenu
        sharedCtxMenu={sharedCtxMenu}
        setSharedCtxMenu={setSharedCtxMenu}
        revealedKeys={revealedKeys}
        handleCopy={handleCopy}
        handleCopySharedValue={handleCopySharedValue}
        setRevealedKeys={setRevealedKeys}
        setRefsDialog={setRefsDialog}
        isAdmin={isAdmin}
        startInlineEdit={startInlineEdit}
        handleDeleteEnv={handleDeleteEnv}
      />

      {/* Right-click & "..." Personal Variable Context Menu */}
      <PersonalVariableMenu
        personalCtxMenu={personalCtxMenu}
        setPersonalCtxMenu={setPersonalCtxMenu}
        handleCopy={handleCopy}
        setEditingPersonalKey={setEditingPersonalKey}
        setEditingPersonalVal={setEditingPersonalVal}
        handleDeletePersonalVar={handleDeletePersonalVar}
      />

      {/* Referenced APIs Dialog */}
      <VariableReferences
        refsDialog={refsDialog}
        setRefsDialog={setRefsDialog}
        onOpenApiInCallTab={onOpenApiInCallTab}
      />
    </div>
  )
}

const PodEnvManagerTab = memo(PodEnvManagerTabInner)
export default PodEnvManagerTab
