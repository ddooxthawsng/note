import { memo, useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Globe,
  Link2,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Save,
  Search,
  Server,
  Settings2,
  Trash2,
  Variable,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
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
import { extractCurlMethod } from '@/tools/build/curlParser'
import { extractShortEndpointPath } from '@/tools/build/podApiTokenLinks'
import { copyTextToClipboard } from './clipboardCopy'
import {
  ENV_SOURCE_ORDER,
  buildLogicalEnvPairs,
  countEnvVarReferences,
  type ActivePodEnv,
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

type EnvViewMode = 'sit' | 'uat' | 'compare' | 'personal'
type CreateTargetMode = 'both' | 'sit' | 'uat' | 'common'

interface SharedCtxMenuState {
  item: CloudSharedEnvItem
  baseKey: string
  refCmds: CloudShellCommand[]
  x: number
  y: number
  align: 'start' | 'end'
}

interface PersonalCtxMenuState {
  envKey: string
  value: string
  x: number
  y: number
  align: 'start' | 'end'
}

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
}

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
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
  const [sourceFilter, setSourceFilter] = useState<string>('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'url' | 'secret'>('ALL')
  const [onlyDiff, setOnlyDiff] = useState(false)
  const [search, setSearch] = useState('')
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
  const [createOpen, setCreateOpen] = useState(false)
  const [createTarget, setCreateTarget] = useState<CreateTargetMode>('both')
  const [createBaseKey, setCreateBaseKey] = useState('')
  const [createSitValue, setCreateSitValue] = useState('')
  const [createUatValue, setCreateUatValue] = useState('')
  const [createDesc, setCreateDesc] = useState('')
  const [createIsSecret, setCreateIsSecret] = useState(false)
  const [creating, setCreating] = useState(false)

  // Personal Env editor state
  const [personalKeyDraft, setPersonalKeyDraft] = useState('')
  const [personalValDraft, setPersonalValDraft] = useState('')
  const [editingPersonalKey, setEditingPersonalKey] = useState<string | null>(null)
  const [editingPersonalVal, setEditingPersonalVal] = useState('')

  const pairs = useMemo(() => buildLogicalEnvPairs(sharedEnv), [sharedEnv])
  const varRefs = useMemo(() => countEnvVarReferences(commands), [commands])

  const sitVarsCount = useMemo(
    () => pairs.filter((p) => p.sitItem || p.commonItem).length,
    [pairs],
  )
  const uatVarsCount = useMemo(
    () => pairs.filter((p) => p.uatItem || p.commonItem).length,
    [pairs],
  )
  const diffCount = useMemo(() => pairs.filter((p) => p.hasDiff).length, [pairs])
  const personalEntries = useMemo(
    () =>
      Object.entries(personalEnvVars)
        .filter(([k]) => k.trim().length > 0)
        .sort(([a], [b]) => a.localeCompare(b)),
    [personalEnvVars],
  )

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

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const pair of pairs) {
      if (viewMode === 'sit' && !pair.sitItem && !pair.commonItem) continue
      if (viewMode === 'uat' && !pair.uatItem && !pair.commonItem) continue
      if (typeFilter === 'url' && pair.isSecret) continue
      if (typeFilter === 'secret' && !pair.isSecret) continue
      counts.set(pair.sourceId, (counts.get(pair.sourceId) ?? 0) + 1)
    }
    return counts
  }, [pairs, typeFilter, viewMode])

  const availableSources = useMemo(
    () => ENV_SOURCE_ORDER.filter((m) => (sourceCounts.get(m.id) ?? 0) > 0),
    [sourceCounts],
  )

  const visiblePairs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return pairs.filter((pair) => {
      if (viewMode === 'sit' && !pair.sitItem && !pair.commonItem) return false
      if (viewMode === 'uat' && !pair.uatItem && !pair.commonItem) return false
      if (viewMode === 'compare' && onlyDiff && !pair.hasDiff) return false
      if (sourceFilter !== 'ALL' && pair.sourceId !== sourceFilter) return false
      if (typeFilter === 'url' && pair.isSecret) return false
      if (typeFilter === 'secret' && !pair.isSecret) return false
      if (!q) return true
      const hay = [
        pair.baseKey,
        pair.friendlyTitle,
        pair.sourceLabel,
        pair.sitItem?.envKey || '',
        pair.uatItem?.envKey || '',
        pair.commonItem?.envKey || '',
        pair.sitItem && !pair.isSecret ? pair.sitItem.envValue : '',
        pair.uatItem && !pair.isSecret ? pair.uatItem.envValue : '',
        pair.commonItem && !pair.isSecret ? pair.commonItem.envValue : '',
        pair.sitItem?.description || '',
        pair.uatItem?.description || '',
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [onlyDiff, pairs, search, sourceFilter, typeFilter, viewMode])

  const visiblePersonalEntries = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return personalEntries
    return personalEntries.filter(
      ([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q),
    )
  }, [personalEntries, search])

  const getRefsForItem = (baseKey: string, envKey: string): CloudShellCommand[] => {
    const exactRefs = varRefs.get(envKey) ?? []
    const baseRefs = baseKey !== envKey ? varRefs.get(baseKey) ?? [] : []
    return Array.from(new Map([...exactRefs, ...baseRefs].map((c) => [c.id, c])).values())
  }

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

  const handleCreateVars = async () => {
    const cleanBase = normalizeKey(createBaseKey).replace(/_(SIT|UAT)$/, '')
    if (!cleanBase) {
      toast.error('Nhập tên biến (VD: PAYMENT_K8S_URL).')
      return
    }
    const jobs: Array<{ key: string; value: string; desc: string }> = []
    if (createTarget === 'both') {
      if (!createSitValue.trim() && !createUatValue.trim()) {
        toast.error('Nhập ít nhất giá trị SIT hoặc UAT.')
        return
      }
      if (createSitValue.trim()) {
        jobs.push({
          key: `${cleanBase}_SIT`,
          value: createSitValue.trim(),
          desc: createDesc.trim() || `SIT (${cleanBase})`,
        })
      }
      if (createUatValue.trim()) {
        jobs.push({
          key: `${cleanBase}_UAT`,
          value: createUatValue.trim(),
          desc: createDesc.trim() || `UAT (${cleanBase})`,
        })
      }
    } else if (createTarget === 'sit') {
      if (!createSitValue.trim()) {
        toast.error('Nhập giá trị SIT trước khi lưu.')
        return
      }
      jobs.push({
        key: `${cleanBase}_SIT`,
        value: createSitValue.trim(),
        desc: createDesc.trim() || `SIT (${cleanBase})`,
      })
    } else if (createTarget === 'uat') {
      if (!createUatValue.trim()) {
        toast.error('Nhập giá trị UAT trước khi lưu.')
        return
      }
      jobs.push({
        key: `${cleanBase}_UAT`,
        value: createUatValue.trim(),
        desc: createDesc.trim() || `UAT (${cleanBase})`,
      })
    } else {
      if (!createSitValue.trim()) {
        toast.error('Nhập giá trị biến Env trước khi lưu.')
        return
      }
      jobs.push({
        key: cleanBase,
        value: createSitValue.trim(),
        desc: createDesc.trim(),
      })
    }

    setCreating(true)
    try {
      const updatedMap = new Map(sharedEnv.map((i) => [i.envKey, i]))
      for (const job of jobs) {
        const saved = await upsertSharedEnv(job.key, {
          value: job.value,
          isSecret: createIsSecret,
          description: job.desc,
        })
        updatedMap.set(saved.envKey, saved)
      }
      const next = Array.from(updatedMap.values()).sort((a, b) => a.envKey.localeCompare(b.envKey))
      onSharedEnvChange(next)
      setCreateBaseKey('')
      setCreateSitValue('')
      setCreateUatValue('')
      setCreateDesc('')
      setCreateIsSecret(false)
      setCreateOpen(false)
      toast.success(`Đã lưu ${jobs.map((j) => j.key).join(' & ')}!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được biến mới')
    } finally {
      setCreating(false)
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
    <div className="space-y-2 rounded-lg border border-primary/50 bg-primary/5 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-xs font-bold text-primary">{`{{${item.envKey}}}`}</code>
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
        className="w-full rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="text"
          value={editDesc}
          onChange={(e) => setEditDesc(e.target.value)}
          placeholder="Mô tả ngắn (tuỳ chọn)"
          className="min-w-[180px] flex-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setEditingKey(null)}
            className="inline-flex h-7 items-center rounded-lg border border-hairline bg-canvas-card px-2.5 text-[11px] font-semibold text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark-elevated"
          >
            Huỷ
          </button>
          <button
            type="button"
            disabled={savingKey === item.envKey}
            onClick={() => void handleSaveInlineEdit(item.envKey)}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-3 text-[11px] font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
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
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-card/90 px-3 py-2 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* Calm neutral segmented control matching PodApiToolPage */}
          <div className="inline-flex h-8 items-center rounded-lg border border-hairline bg-canvas p-0.5 text-[11.5px] font-semibold dark:border-gray-700/80 dark:bg-dark">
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
                    ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink dark:hover:text-gray-200',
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
                ? 'border-primary/50 bg-primary/10 text-primary'
                : 'border-hairline bg-canvas text-ink-muted hover:border-hairline hover:text-ink dark:border-gray-700/80 dark:bg-dark dark:hover:text-gray-200',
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
              <Popover open={k8sPopoverOpen} onOpenChange={setK8sPopoverOpen} modal={false}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={cn(
                      'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition',
                      currentK8s.ready
                        ? 'border-hairline bg-canvas text-ink-body hover:border-primary/40 dark:border-gray-700/80 dark:bg-dark dark:text-gray-200'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200',
                    )}
                    title="Xem / đổi cấu hình cụm K8s"
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        currentK8s.ready ? 'bg-emerald-500' : 'bg-amber-500',
                      )}
                    />
                    <Server size={11} className="shrink-0 text-ink-muted" />
                    <span className="font-semibold">
                      K8s {viewMode.toUpperCase()}
                    </span>
                    <span className="hidden font-mono text-[10px] text-ink-muted md:inline">
                      {currentK8s.ready ? currentK8s.namespace : 'Chưa cấu hình'}
                    </span>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-72 space-y-2.5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      Cụm K8s {viewMode.toUpperCase()}
                    </span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 text-[10px] font-semibold',
                        currentK8s.ready
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-300',
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          currentK8s.ready ? 'bg-emerald-500' : 'bg-amber-500',
                        )}
                      />
                      {currentK8s.ready ? 'Sẵn sàng' : 'Chưa có'}
                    </span>
                  </div>
                  {templateOptions.length > 0 && (
                    <CustomSelect
                      size="sm"
                      ariaLabel="Chọn cấu hình K8s"
                      value={activeTemplateId}
                      onChange={onSelectTemplateId}
                      options={templateOptions.map((t) => ({ value: t.id, label: t.title }))}
                      className="w-full"
                    />
                  )}
                  <p className="text-[11px] text-ink-muted">
                    {currentK8s.ready ? (
                      <>
                        Namespace: <code className="font-mono text-ink dark:text-gray-200">{currentK8s.namespace}</code>
                        {activeTemplateTitle ? ` · ${activeTemplateTitle}` : ''}
                      </>
                    ) : (
                      `Chưa có kubeconfig ${viewMode.toUpperCase()} cho cấu hình này.`
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setK8sPopoverOpen(false)
                      onOpenK8sSetup()
                    }}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-hairline bg-canvas text-xs font-semibold text-ink hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  >
                    <Settings2 size={12} />
                    <span>Thiết lập K8s (Build Tool) →</span>
                  </button>
                </PopoverContent>
              </Popover>

              {currentIngress && (
                <button
                  type="button"
                  onClick={() => void handleCopy(currentIngress.envValue, 'ingress', 'URL Ingress')}
                  className="hidden h-7 max-w-[240px] items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 font-mono text-[10.5px] text-ink-muted transition hover:border-primary/40 hover:text-ink xl:inline-flex dark:border-gray-700/80 dark:bg-dark dark:text-gray-300"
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

        <div className="flex shrink-0 items-center gap-1.5">
          {(viewMode === 'sit' || viewMode === 'uat') &&
            (activeEnv === viewMode ? (
              <span className="hidden items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10.5px] font-medium text-ink-muted sm:inline-flex dark:border-gray-700 dark:bg-dark">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    viewMode === 'sit' ? 'bg-emerald-500' : 'bg-sky-500',
                  )}
                />
                Đang dùng
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onSelectActiveEnv(viewMode)
                  toast.success(`Đã chuyển toàn bộ Pod API sang môi trường ${viewMode.toUpperCase()}!`)
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-semibold text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700/80 dark:bg-dark dark:text-gray-200"
              >
                Kích hoạt {viewMode.toUpperCase()}
              </button>
            ))}

          {/* 1 solid primary CTA on shared views */}
          {isAdmin && viewMode !== 'personal' && (
            <button
              type="button"
              onClick={() => {
                setCreateOpen((v) => !v)
                if (viewMode === 'sit') setCreateTarget('sit')
                else if (viewMode === 'uat') setCreateTarget('uat')
                else setCreateTarget('both')
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-[11.5px] font-semibold text-white shadow-sm transition hover:bg-primary-hover"
            >
              <Plus size={13} /> Thêm biến
            </button>
          )}

          {/* Overflow DropdownMenu for secondary utilities */}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted transition hover:border-primary/40 hover:text-ink dark:border-gray-700/80 dark:bg-dark dark:hover:text-gray-100"
                title="Tiện ích biến Env"
                aria-label="Tiện ích biến Env"
              >
                <MoreHorizontal size={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem
                onSelect={() => {
                  onSelectActiveEnv('sit')
                  setViewMode('sit')
                  toast.success('Đã chuyển toàn bộ Pod API sang môi trường SIT!')
                }}
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Kích hoạt môi trường SIT</span>
                {activeEnv === 'sit' && <Check size={12} className="ml-auto text-emerald-500" />}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  onSelectActiveEnv('uat')
                  setViewMode('uat')
                  toast.success('Đã chuyển toàn bộ Pod API sang môi trường UAT!')
                }}
              >
                <span className="h-2 w-2 rounded-full bg-sky-500" />
                <span>Kích hoạt môi trường UAT</span>
                {activeEnv === 'uat' && <Check size={12} className="ml-auto text-sky-500" />}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setViewMode('compare')}>
                <ArrowLeftRight size={13} className="text-ink-muted" />
                <span>So sánh SIT ↔ UAT</span>
                {diffCount > 0 && (
                  <span className="ml-auto font-mono text-[10px] text-amber-600 dark:text-amber-300">
                    {diffCount}
                  </span>
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {currentIngress && (viewMode === 'sit' || viewMode === 'uat') && (
                <DropdownMenuItem
                  onSelect={() =>
                    void handleCopy(currentIngress.envValue, 'ingress-menu', `URL Ingress ${viewMode.toUpperCase()}`)
                  }
                >
                  <Copy size={13} className="text-ink-muted" />
                  <span>Copy URL Ingress {viewMode.toUpperCase()}</span>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => void handleCopyVisibleKeys()}>
                <Variable size={13} className="text-ink-muted" />
                <span>Copy danh sách {'{{TEN_BIEN}}'}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleCopyVisibleDotEnv()}>
                <FileText size={13} className="text-ink-muted" />
                <span>Copy dạng .env (ẩn Secret)</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onOpenK8sSetup}>
                <Settings2 size={13} className="text-ink-muted" />
                <span>Thiết lập K8s (Build Tool) →</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Main Content Area */}
      {viewMode === 'personal' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink dark:text-gray-100">
                Biến cá nhân (Lưu cục bộ trên trình duyệt)
              </h3>
              <p className="text-[11px] text-ink-muted">
                Ưu tiên cao hơn biến dùng chung. Chuột phải vào biến để sửa, copy hoặc xoá.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm biến cá nhân..."
                className="h-8 w-full rounded-lg border border-hairline bg-canvas pl-8 pr-7 text-xs outline-none focus:border-primary dark:border-gray-700/80 dark:bg-dark dark:text-gray-100"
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
          </div>

          <div className="grid shrink-0 grid-cols-1 gap-2 rounded-xl border border-hairline/80 bg-canvas/70 p-2.5 sm:grid-cols-12 dark:border-gray-800 dark:bg-dark/60">
            <input
              type="text"
              value={personalKeyDraft}
              onChange={(e) => setPersonalKeyDraft(e.target.value.toUpperCase())}
              placeholder="TEN_BIEN (VD: PROJECT_ID)"
              className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary sm:col-span-4 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            />
            <input
              type="text"
              value={personalValDraft}
              onChange={(e) => setPersonalValDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddPersonalVar()
              }}
              placeholder="Giá trị biến..."
              className="min-h-[34px] rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 font-mono text-xs outline-none focus:border-primary sm:col-span-6 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            />
            <button
              type="button"
              onClick={handleAddPersonalVar}
              className="inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-white hover:bg-primary-hover sm:col-span-2"
            >
              <Plus size={13} /> Lưu biến
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
            {visiblePersonalEntries.length === 0 ? (
              <div className="rounded-xl border border-dashed border-hairline p-8 text-center text-xs text-ink-muted dark:border-gray-700">
                Chưa có biến cá nhân nào. Thêm nhanh ở ô phía trên để chèn bằng{' '}
                <code className="font-mono">{'{{TEN_BIEN}}'}</code>.
              </div>
            ) : (
              visiblePersonalEntries.map(([k, v]) => (
                <div
                  key={k}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setPersonalCtxMenu({
                      envKey: k,
                      value: v,
                      x: e.clientX,
                      y: e.clientY,
                      align: 'start',
                    })
                  }}
                  className="group/row flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas p-2.5 text-xs transition hover:border-primary/40 dark:border-gray-800 dark:bg-dark"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-ink dark:text-gray-100">
                        {`{{${k}}}`}
                      </span>
                    </div>
                    {editingPersonalKey === k ? (
                      <div className="mt-1.5 flex items-center gap-1.5">
                        <input
                          type="text"
                          autoFocus
                          value={editingPersonalVal}
                          onChange={(e) => setEditingPersonalVal(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              onPersonalEnvVarsChange({ ...personalEnvVars, [k]: editingPersonalVal })
                              setEditingPersonalKey(null)
                              toast.success(`Đã cập nhật {{${k}}}`)
                            }
                            if (e.key === 'Escape') setEditingPersonalKey(null)
                          }}
                          className="min-w-0 flex-1 rounded-lg border border-primary bg-canvas-card px-2 py-1 font-mono text-xs outline-none dark:bg-dark-elevated dark:text-gray-100"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            onPersonalEnvVarsChange({ ...personalEnvVars, [k]: editingPersonalVal })
                            setEditingPersonalKey(null)
                            toast.success(`Đã cập nhật {{${k}}}`)
                          }}
                          className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPersonalKey(null)}
                          className="rounded-lg border border-hairline px-2 py-1 text-[11px] text-ink-muted dark:border-gray-700"
                        >
                          Huỷ
                        </button>
                      </div>
                    ) : (
                      <p className="mt-0.5 truncate font-mono text-[11.5px] text-ink-muted dark:text-gray-300">
                        {v || '(rỗng)'}
                      </p>
                    )}
                  </div>
                  {editingPersonalKey !== k && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleCopy(`{{${k}}}`, `pk-${k}`, `{{${k}}}`)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-hairline bg-canvas-card px-2 font-mono text-[10.5px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
                        title={`Copy {{${k}}}`}
                      >
                        {copiedKey === `pk-${k}` ? (
                          <Check size={11} className="text-emerald-500" />
                        ) : (
                          <Copy size={11} />
                        )}
                        <span>{`{{KEY}}`}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          const rect = e.currentTarget.getBoundingClientRect()
                          setPersonalCtxMenu({
                            envKey: k,
                            value: v,
                            x: rect.right,
                            y: rect.bottom + 4,
                            align: 'end',
                          })
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted opacity-100 transition hover:border-hairline hover:bg-canvas-card hover:text-ink lg:opacity-0 lg:group-hover/row:opacity-100 lg:focus-visible:opacity-100 dark:hover:border-gray-700 dark:hover:bg-dark-elevated"
                        title="Tuỳ chọn biến"
                        aria-label="Tuỳ chọn biến"
                      >
                        <MoreHorizontal size={13} />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row lg:overflow-hidden">
          {/* Left Source / Type Filter Sidebar */}
          <aside className="flex shrink-0 flex-col gap-2 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-2.5 shadow-sm lg:w-[225px] lg:overflow-hidden dark:border-gray-800 dark:bg-dark-elevated/90">
            <div className="grid grid-cols-3 gap-0.5 rounded-lg border border-hairline bg-canvas p-0.5 text-[10.5px] dark:border-gray-700/80 dark:bg-dark">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'url', label: 'URL' },
                  { id: 'secret', label: 'Secret' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTypeFilter(t.id)}
                  className={cn(
                    'rounded-md py-1 font-semibold transition',
                    typeFilter === t.id
                      ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/80 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              <button
                type="button"
                onClick={() => setSourceFilter('ALL')}
                className={cn(
                  'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-semibold transition',
                  sourceFilter === 'ALL'
                    ? 'bg-primary/10 text-primary'
                    : 'text-ink-body hover:bg-canvas dark:text-gray-300 dark:hover:bg-dark',
                )}
              >
                <span>Tất cả phân hệ</span>
                <span className="font-mono text-[10px] font-medium text-ink-muted">
                  {Array.from(sourceCounts.values()).reduce((a, b) => a + b, 0)}
                </span>
              </button>
              {availableSources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => setSourceFilter(src.id)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition',
                    sourceFilter === src.id
                      ? 'bg-primary/10 font-semibold text-primary'
                      : 'font-medium text-ink-body hover:bg-canvas dark:text-gray-300 dark:hover:bg-dark',
                  )}
                >
                  <span className="truncate font-mono">{src.label}</span>
                  <span className="font-mono text-[10px] text-ink-muted">
                    {sourceCounts.get(src.id) ?? 0}
                  </span>
                </button>
              ))}
            </div>
          </aside>

          {/* Right Variable Workspace */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5 overflow-hidden rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90">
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
                  className="h-8 w-full rounded-lg border border-hairline bg-canvas pl-8 pr-7 text-xs outline-none focus:border-primary dark:border-gray-700/80 dark:bg-dark dark:text-gray-100"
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
              <div className="shrink-0 space-y-2 rounded-xl border border-primary/40 bg-primary/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-primary">
                    <Variable size={13} /> Thêm biến Env dùng chung mới
                  </span>
                  <div className="inline-flex rounded-lg border border-hairline bg-canvas-card p-0.5 text-[10px] dark:border-gray-700 dark:bg-dark-elevated">
                    {(
                      [
                        { id: 'both', label: 'Cả SIT & UAT' },
                        { id: 'sit', label: 'Chỉ SIT' },
                        { id: 'uat', label: 'Chỉ UAT' },
                        { id: 'common', label: 'Chung' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCreateTarget(opt.id)}
                        className={cn(
                          'rounded-md px-2 py-0.5 font-semibold transition',
                          createTarget === opt.id
                            ? 'bg-canvas text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark dark:text-gray-100'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <label className="flex flex-col gap-0.5 sm:col-span-4">
                    <span className="text-[10px] font-semibold uppercase text-ink-muted">
                      Tên biến gốc
                    </span>
                    <input
                      type="text"
                      value={createBaseKey}
                      onChange={(e) => setCreateBaseKey(e.target.value.toUpperCase())}
                      placeholder="VD: PAYMENT_K8S_URL"
                      className="rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                  </label>
                  {(createTarget === 'both' || createTarget === 'sit' || createTarget === 'common') && (
                    <label
                      className={cn(
                        'flex flex-col gap-0.5',
                        createTarget === 'both' ? 'sm:col-span-4' : 'sm:col-span-8',
                      )}
                    >
                      <span className="text-[10px] font-semibold uppercase text-ink-muted">
                        {createTarget === 'common' ? 'Giá trị' : 'Giá trị SIT'}
                      </span>
                      <input
                        type={createIsSecret ? 'password' : 'text'}
                        value={createSitValue}
                        onChange={(e) => setCreateSitValue(e.target.value)}
                        placeholder={createTarget === 'common' ? 'Giá trị...' : 'http://... (SIT)'}
                        className="rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 font-mono text-xs outline-none focus:border-emerald-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      />
                    </label>
                  )}
                  {(createTarget === 'both' || createTarget === 'uat') && (
                    <label
                      className={cn(
                        'flex flex-col gap-0.5',
                        createTarget === 'both' ? 'sm:col-span-4' : 'sm:col-span-8',
                      )}
                    >
                      <span className="text-[10px] font-semibold uppercase text-ink-muted">
                        Giá trị UAT
                      </span>
                      <input
                        type={createIsSecret ? 'password' : 'text'}
                        value={createUatValue}
                        onChange={(e) => setCreateUatValue(e.target.value)}
                        placeholder="http://... (UAT)"
                        className="rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 font-mono text-xs outline-none focus:border-sky-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      />
                    </label>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={createDesc}
                    onChange={(e) => setCreateDesc(e.target.value)}
                    placeholder="Mô tả ngắn (tuỳ chọn)"
                    className="min-w-[180px] flex-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1 text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                  />
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                      <Switch
                        id="create-env-secret-switch"
                        checked={createIsSecret}
                        onCheckedChange={setCreateIsSecret}
                      />
                      <label htmlFor="create-env-secret-switch" className="cursor-pointer">
                        Mã hóa Secret
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCreateOpen(false)}
                      className="h-7 rounded-lg border border-hairline bg-canvas-card px-2.5 text-[11px] font-semibold text-ink-muted dark:border-gray-700 dark:bg-dark-elevated"
                    >
                      Huỷ
                    </button>
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => void handleCreateVars()}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-3 text-[11px] font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
                    >
                      {creating ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                      Lưu biến
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Variable List / Compare Matrix */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
              {visiblePairs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-hairline p-8 text-center text-xs text-ink-muted dark:border-gray-700">
                  Không tìm thấy biến Env phù hợp bộ lọc.
                </div>
              ) : viewMode === 'compare' ? (
                <div className="space-y-2">
                  <div className="hidden grid-cols-12 gap-2 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted lg:grid">
                    <span className="col-span-3">Biến logic</span>
                    <span className="col-span-4 inline-flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      SIT
                    </span>
                    <span className="col-span-4 inline-flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                      UAT
                    </span>
                    <span className="col-span-1 text-right">Trạng thái</span>
                  </div>
                  {visiblePairs.map((pair) => {
                    const renderCell = (item: CloudSharedEnvItem | null, envLabel: 'SIT' | 'UAT') => {
                      if (!item) {
                        return (
                          <span className="italic text-ink-muted/70">Chưa khai báo {envLabel}</span>
                        )
                      }
                      if (editingKey === item.envKey) return renderInlineEditor(item)
                      const isRev = Boolean(revealedKeys[item.envKey])
                      const refCmds = getRefsForItem(pair.baseKey, item.envKey)
                      return (
                        <div
                          onContextMenu={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            setSharedCtxMenu({
                              item,
                              baseKey: pair.baseKey,
                              refCmds,
                              x: e.clientX,
                              y: e.clientY,
                              align: 'start',
                            })
                          }}
                          className="group/cell flex min-w-0 items-start justify-between gap-1 rounded-lg border border-hairline/70 bg-canvas-card px-2 py-1.5 dark:border-gray-800 dark:bg-dark-elevated"
                        >
                          <span className="min-w-0 flex-1 break-all font-mono text-[10.5px] text-ink-body dark:text-gray-200">
                            {item.isSecret && !isRev ? '••••••••••••' : item.envValue}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const rect = e.currentTarget.getBoundingClientRect()
                              setSharedCtxMenu({
                                item,
                                baseKey: pair.baseKey,
                                refCmds,
                                x: rect.right,
                                y: rect.bottom + 4,
                                align: 'end',
                              })
                            }}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted opacity-100 transition hover:bg-canvas hover:text-ink lg:opacity-0 lg:group-hover/cell:opacity-100 lg:focus-visible:opacity-100 dark:hover:bg-dark"
                            title="Tuỳ chọn biến"
                            aria-label="Tuỳ chọn biến"
                          >
                            <MoreHorizontal size={12} />
                          </button>
                        </div>
                      )
                    }
                    return (
                      <div
                        key={pair.baseKey}
                        className="grid grid-cols-1 gap-2 rounded-xl border border-hairline/80 bg-canvas/70 p-2.5 text-xs lg:grid-cols-12 lg:items-start dark:border-gray-800 dark:bg-dark/60"
                      >
                        <div className="min-w-0 lg:col-span-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  `{{${pair.baseKey}}}`,
                                  `b-${pair.baseKey}`,
                                  `{{${pair.baseKey}}}`,
                                )
                              }
                              className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-primary hover:underline"
                              title="Copy biến tự đổi theo SIT/UAT"
                            >
                              <span>{`{{${pair.baseKey}}}`}</span>
                              {copiedKey === `b-${pair.baseKey}` && (
                                <Check size={10} className="text-emerald-500" />
                              )}
                            </button>
                            {pair.isSecret && <Lock size={10} className="text-amber-500" />}
                          </div>
                          <p className="truncate text-[10.5px] text-ink-muted">{pair.friendlyTitle}</p>
                        </div>
                        <div className="min-w-0 lg:col-span-4">
                          {renderCell(pair.sitItem || pair.commonItem, 'SIT')}
                        </div>
                        <div className="min-w-0 lg:col-span-4">
                          {renderCell(pair.uatItem || pair.commonItem, 'UAT')}
                        </div>
                        <div className="flex lg:col-span-1 lg:justify-end">
                          {pair.isSecret ? (
                            <span className="inline-flex items-center gap-1 rounded border border-hairline bg-canvas-card px-1.5 py-0.5 text-[9.5px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              Secret
                            </span>
                          ) : pair.hasDiff ? (
                            <span className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-800 dark:text-amber-200">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              Khác
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded border border-hairline bg-canvas-card px-1.5 py-0.5 text-[9.5px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              Giống
                            </span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                visiblePairs.map((pair) => {
                  const item =
                    viewMode === 'sit'
                      ? pair.sitItem || pair.commonItem
                      : pair.uatItem || pair.commonItem
                  if (!item) return null
                  if (editingKey === item.envKey) {
                    return <div key={item.envKey}>{renderInlineEditor(item)}</div>
                  }
                  const isRev = Boolean(revealedKeys[item.envKey])
                  const totalRefCmds = getRefsForItem(pair.baseKey, item.envKey)

                  return (
                    <div
                      key={item.envKey}
                      onContextMenu={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setSharedCtxMenu({
                          item,
                          baseKey: pair.baseKey,
                          refCmds: totalRefCmds,
                          x: e.clientX,
                          y: e.clientY,
                          align: 'start',
                        })
                      }}
                      className="group/row flex flex-col gap-1.5 rounded-xl border border-hairline/80 bg-canvas/80 p-2.5 transition hover:border-primary/40 dark:border-gray-800 dark:bg-dark/70"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {item.isSecret ? (
                            <Lock size={12} className="shrink-0 text-amber-500" />
                          ) : (
                            <Globe size={12} className="shrink-0 text-sky-500" />
                          )}
                          <span className="text-[12px] font-semibold text-ink dark:text-gray-100">
                            {pair.friendlyTitle}
                          </span>
                          <span className="rounded bg-canvas-card px-1.5 py-0 font-mono text-[9.5px] font-medium text-ink-muted dark:bg-dark-elevated">
                            {pair.sourceLabel}
                          </span>
                          <code className="font-mono text-[10px] text-ink-muted">
                            {`{{${pair.baseKey}}}`}
                          </code>
                          {totalRefCmds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setRefsDialog({
                                  varLabel: `{{${pair.baseKey}}}`,
                                  cmds: totalRefCmds,
                                })
                              }
                              className="inline-flex items-center gap-0.5 rounded border border-hairline bg-canvas-card px-1.5 py-0 text-[9.5px] font-medium text-ink-muted transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated"
                              title="Xem các API đang dùng biến này"
                            >
                              <Link2 size={9} /> {totalRefCmds.length} API
                            </button>
                          )}
                        </div>

                        {/* Decluttered inline buttons: 1-click Copy {{KEY}} + subtle hover "..." */}
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(
                                `{{${pair.baseKey}}}`,
                                `alias-${item.envKey}`,
                                `{{${pair.baseKey}}}`,
                              )
                            }
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-hairline bg-canvas-card px-2 font-mono text-[10px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
                            title={`Copy {{${pair.baseKey}}} (tự đổi theo SIT/UAT)`}
                          >
                            {copiedKey === `alias-${item.envKey}` ? (
                              <Check size={10} className="text-emerald-500" />
                            ) : (
                              <Copy size={10} />
                            )}
                            <span>{`{{KEY}}`}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const rect = e.currentTarget.getBoundingClientRect()
                              setSharedCtxMenu({
                                item,
                                baseKey: pair.baseKey,
                                refCmds: totalRefCmds,
                                x: rect.right,
                                y: rect.bottom + 4,
                                align: 'end',
                              })
                            }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted opacity-100 transition hover:border-hairline hover:bg-canvas-card hover:text-ink lg:opacity-0 lg:group-hover/row:opacity-100 lg:focus-visible:opacity-100 dark:hover:border-gray-700 dark:hover:bg-dark-elevated"
                            title="Tuỳ chọn biến"
                            aria-label="Tuỳ chọn biến"
                          >
                            <MoreHorizontal size={13} />
                          </button>
                        </div>
                      </div>

                      <div className="break-all rounded-lg bg-[#0d1117] px-2.5 py-1.5 font-mono text-[11px] text-emerald-200">
                        {item.isSecret && !isRev
                          ? '••••••••••••••••••••••••'
                          : item.envValue || '(rỗng)'}
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {!isAdmin && (
              <p className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-ink-muted">
                <Server size={11} /> Chỉ Admin mới chỉnh sửa biến dùng chung — dùng tab{' '}
                <button
                  type="button"
                  onClick={() => setViewMode('personal')}
                  className="font-semibold text-primary hover:underline"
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
      <FloatingPopover
        open={Boolean(sharedCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setSharedCtxMenu(null)
        }}
        point={sharedCtxMenu ? { x: sharedCtxMenu.x, y: sharedCtxMenu.y } : null}
        align={sharedCtxMenu?.align ?? 'start'}
        className="w-60 select-none p-1.5"
        modal={false}
      >
        {sharedCtxMenu && (() => {
          const { item, baseKey, refCmds } = sharedCtxMenu
          const isRev = Boolean(revealedKeys[item.envKey])
          return (
            <div className="flex flex-col gap-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setSharedCtxMenu(null)
                  void handleCopy(`{{${baseKey}}}`, `alias-${item.envKey}`, `{{${baseKey}}}`)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Copy size={13} className="text-primary" />
                <span className="truncate font-mono text-[11px]">{`Copy {{${baseKey}}}`}</span>
              </button>
              {baseKey !== item.envKey && (
                <button
                  type="button"
                  onClick={() => {
                    setSharedCtxMenu(null)
                    void handleCopy(
                      `{{${item.envKey}}}`,
                      `exact-${item.envKey}`,
                      `{{${item.envKey}}}`,
                    )
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <Copy size={13} className="text-ink-muted" />
                  <span className="truncate font-mono text-[11px]">{`Copy {{${item.envKey}}}`}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSharedCtxMenu(null)
                  void handleCopySharedValue(item)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Copy giá trị{item.isSecret ? ' (Secret)' : ''}</span>
              </button>
              {item.isSecret && (
                <button
                  type="button"
                  onClick={() => {
                    setSharedCtxMenu(null)
                    setRevealedKeys((prev) => ({ ...prev, [item.envKey]: !isRev }))
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  {isRev ? (
                    <EyeOff size={13} className="text-ink-muted" />
                  ) : (
                    <Eye size={13} className="text-ink-muted" />
                  )}
                  <span>{isRev ? 'Ẩn giá trị' : 'Hiện giá trị'}</span>
                </button>
              )}
              {refCmds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSharedCtxMenu(null)
                    setRefsDialog({ varLabel: `{{${baseKey}}}`, cmds: refCmds })
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <Link2 size={13} className="text-sky-500" />
                  <span>Xem API đang dùng biến ({refCmds.length})</span>
                </button>
              )}
              {isAdmin && (
                <>
                  <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
                  <button
                    type="button"
                    onClick={() => {
                      setSharedCtxMenu(null)
                      startInlineEdit(item)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                  >
                    <Pencil size={13} className="text-ink-muted" />
                    <span>Sửa giá trị</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const targetKey = item.envKey
                      setSharedCtxMenu(null)
                      void handleDeleteEnv(targetKey)
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                  >
                    <Trash2 size={13} />
                    <span>Xoá biến...</span>
                  </button>
                </>
              )}
            </div>
          )
        })()}
      </FloatingPopover>

      {/* Right-click & "..." Personal Variable Context Menu */}
      <FloatingPopover
        open={Boolean(personalCtxMenu)}
        onOpenChange={(open) => {
          if (!open) setPersonalCtxMenu(null)
        }}
        point={personalCtxMenu ? { x: personalCtxMenu.x, y: personalCtxMenu.y } : null}
        align={personalCtxMenu?.align ?? 'start'}
        className="w-56 select-none p-1.5"
        modal={false}
      >
        {personalCtxMenu && (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                const k = personalCtxMenu.envKey
                setPersonalCtxMenu(null)
                void handleCopy(`{{${k}}}`, `pk-${k}`, `{{${k}}}`)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-primary" />
              <span className="truncate font-mono text-[11px]">{`Copy {{${personalCtxMenu.envKey}}}`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const { envKey, value } = personalCtxMenu
                setPersonalCtxMenu(null)
                void handleCopy(value, `pv-${envKey}`, `giá trị ${envKey}`)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy giá trị</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const { envKey, value } = personalCtxMenu
                setPersonalCtxMenu(null)
                setEditingPersonalKey(envKey)
                setEditingPersonalVal(value)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Pencil size={13} className="text-ink-muted" />
              <span>Sửa giá trị</span>
            </button>
            <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
            <button
              type="button"
              onClick={() => {
                const k = personalCtxMenu.envKey
                setPersonalCtxMenu(null)
                void handleDeletePersonalVar(k)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
            >
              <Trash2 size={13} />
              <span>Xoá biến...</span>
            </button>
          </div>
        )}
      </FloatingPopover>

      {/* Referenced APIs Dialog */}
      <Dialog
        open={Boolean(refsDialog)}
        onOpenChange={(open) => {
          if (!open) setRefsDialog(null)
        }}
      >
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Link2 size={15} className="text-sky-500" />
              API đang dùng biến{' '}
              <code className="font-mono text-primary">{refsDialog?.varLabel}</code>
            </DialogTitle>
            <DialogDescription>
              {refsDialog?.cmds.length ?? 0} API tham chiếu trực tiếp biến này.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-1.5 overflow-y-auto pt-1">
            {refsDialog?.cmds.map((cmd) => {
              const method = extractCurlMethod(cmd.command)
              const endpointPath = extractShortEndpointPath(cmd.command)
              return (
                <div
                  key={cmd.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas p-2.5 dark:border-gray-800 dark:bg-dark"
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
                      <span className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                        {cmd.name}
                      </span>
                    </div>
                    {endpointPath && (
                      <p className="truncate pl-10 font-mono text-[10px] text-ink-muted">
                        {endpointPath}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const id = cmd.id
                      setRefsDialog(null)
                      onOpenApiInCallTab(id)
                    }}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas-card px-2 text-[10.5px] font-semibold text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
                  >
                    <Play size={10} />
                    <span>Gọi API</span>
                    <ArrowUpRight size={10} />
                  </button>
                </div>
              )
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

const PodEnvManagerTab = memo(PodEnvManagerTabInner)
export default PodEnvManagerTab
