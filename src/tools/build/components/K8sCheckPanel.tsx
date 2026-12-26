import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Copy,
  Download,
  FileSearch,
  FileText,
  HelpCircle,
  History,
  Loader2,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { ENV_COLOR_STYLES } from '../buildEnvColors'
import type { BuildTemplateSchema } from '../buildTemplateSchema'
import {
  downloadWindowsOneClickInstaller,
  type K8sEnvConfig,
  type K8sSourceType,
} from '../localBuildAgentClient'
import {
  isLikelyKubeconfigContent,
  type K8sDriftItem,
  type K8sDriftStatus,
  type K8sVersionLogEntry,
} from '../k8sVersionCheck'

export interface K8sEnvScanStatus {
  loading: boolean
  error?: string
  detectedSourceType?: 'kubeconfig' | 'manifest' | 'web-api' | 'web-file'
  transport?: string
  resolvedPath?: string
  imageCount?: number
  contexts?: string[]
  scannedAt?: number
}

interface K8sCheckPanelProps {
  schema: BuildTemplateSchema
  k8sConfigs: Record<string, K8sEnvConfig>
  scanStatuses: Record<string, K8sEnvScanStatus>
  driftItems: K8sDriftItem[]
  logs: K8sVersionLogEntry[]
  agentConnected: boolean
  agentVersion?: string
  canEdit: boolean
  isAdmin?: boolean
  cloudK8sConfigs?: Record<string, { sourceType: string; fileName?: string | null; hasContent: boolean; filePathHint?: string | null; namespace?: string | null; context?: string | null; updatedBy?: string | null }>
  onUploadCloudK8s?: (envId: string, files: FileList) => Promise<void>
  onDeleteCloudK8s?: (envId: string) => Promise<void>
  savingOverwrite: boolean
  deployingKeys: Set<string>
  activeProfileName: string
  modalOpen: boolean
  modalActiveTab: string
  onOpenModal: (tab: string) => void
  onCloseModal: () => void
  onSelectModalTab: (tab: string) => void
  onUpdateEnvConfig: (envId: string, patch: Partial<K8sEnvConfig>) => void
  onSaveEnvFiles: (envId: string, files: FileList) => Promise<void>
  onClearEnvFile: (envId: string) => void
  onScanAll: () => void
  onScanEnv: (envId: string) => void
  onOverwriteItems: (items: K8sDriftItem[]) => Promise<boolean>
  onDeployK8sImage: (item: K8sDriftItem) => Promise<void>
  onCopyKubectlCommand: (item: K8sDriftItem) => void
  onViewPodLogs?: (item: K8sDriftItem) => void
  onRestoreLog: (entry: K8sVersionLogEntry) => Promise<void>
  onClearLogs: () => void
}

type StatusFilter = 'all' | K8sDriftStatus

function makeItemKey(item: K8sDriftItem): string {
  return `${item.projectId}::${item.envId}::${item.varKey}`
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      hour12: false,
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return String(ts)
  }
}

function isVersionOlder(current: string, target: string): boolean {
  const pa = current.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = target.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na < nb) return true
    if (na > nb) return false
  }
  return false
}

function hasEnvSource(cfg?: K8sEnvConfig): boolean {
  if (!cfg) return false
  return Boolean((cfg.fileContent || '').trim() || (cfg.path || '').trim())
}

function getBaseName(input: string): string {
  const cleaned = input.trim().replace(/[\\/]+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}

function K8sCheckPanelInner({
  schema,
  k8sConfigs,
  scanStatuses,
  driftItems,
  logs,
  agentConnected,
  agentVersion,
  canEdit,
  isAdmin = false,
  cloudK8sConfigs,
  onUploadCloudK8s,
  onDeleteCloudK8s,
  savingOverwrite,
  deployingKeys,
  activeProfileName,
  modalOpen,
  modalActiveTab,
  onOpenModal,
  onCloseModal,
  onSelectModalTab,
  onUpdateEnvConfig,
  onSaveEnvFiles,
  onClearEnvFile,
  onScanAll,
  onScanEnv,
  onOverwriteItems,
  onDeployK8sImage,
  onCopyKubectlCommand,
  onViewPodLogs,
  onRestoreLog,
  onClearLogs,
}: K8sCheckPanelProps) {
  const [expandedSettings, setExpandedSettings] = useState<Record<string, boolean>>({})
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set())
  const seenKeysRef = useRef<Set<string>>(new Set())
  const [updatingAgent, setUpdatingAgent] = useState(false)
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const cloudFileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const unconfiguredEnvs = useMemo(
    () =>
      schema.environments.filter(
        (e) => !hasEnvSource(k8sConfigs[e.id]) && !cloudK8sConfigs?.[e.id]?.hasContent,
      ),
    [cloudK8sConfigs, k8sConfigs, schema.environments],
  )
  const configuredCount = schema.environments.length - unconfiguredEnvs.length
  const anyScanning = Object.values(scanStatuses).some((s) => s.loading)

  const hasSavedKubeconfigWithoutPath = useMemo(
    () =>
      schema.environments.some((e) => {
        const cfg = k8sConfigs[e.id]
        return Boolean(cfg?.fileContent?.trim() && !cfg.path?.trim() && isLikelyKubeconfigContent(cfg.fileContent))
      }),
    [k8sConfigs, schema.environments],
  )
  const targetAgentVersion = hasSavedKubeconfigWithoutPath ? '1.4.0' : '1.3.1'
  const needsAgentUpgrade = Boolean(
    agentConnected && agentVersion && isVersionOlder(agentVersion, targetAgentVersion),
  )

  useEffect(() => {
    setStatusFilter('all')
  }, [modalActiveTab])

  useEffect(() => {
    if (!modalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen, onCloseModal])

  // Preserve manual selections across updates; auto-tick ONLY newly discovered `k8s-ahead` items
  useEffect(() => {
    const validKeys = new Set<string>()
    for (const item of driftItems) {
      validKeys.add(makeItemKey(item))
    }
    setSelectedKeys((prev) => {
      const next = new Set<string>()
      for (const k of prev) {
        if (validKeys.has(k)) next.add(k)
      }
      for (const item of driftItems) {
        const key = makeItemKey(item)
        if (!seenKeysRef.current.has(key) && item.status === 'k8s-ahead') {
          next.add(key)
        }
      }
      return next
    })
    seenKeysRef.current = validKeys
  }, [driftItems])

  const envStatsById = useMemo(() => {
    const stats: Record<
      string,
      { total: number; match: number; pending: number; ahead: number; revert: number; diffs: number }
    > = {}
    for (const item of driftItems) {
      if (!stats[item.envId]) {
        stats[item.envId] = { total: 0, match: 0, pending: 0, ahead: 0, revert: 0, diffs: 0 }
      }
      const s = stats[item.envId]
      s.total += 1
      if (item.status === 'match') s.match += 1
      else if (item.status === 'pending-deploy') {
        s.pending += 1
        s.diffs += 1
      } else if (item.status === 'k8s-ahead') {
        s.ahead += 1
        s.diffs += 1
      } else if (item.status === 'template-ahead') {
        s.revert += 1
        s.diffs += 1
      } else if (item.status === 'diff') {
        s.diffs += 1
      }
    }
    return stats
  }, [driftItems])

  const tabDriftItems = useMemo(() => {
    if (modalActiveTab === 'all' || modalActiveTab === 'logs') return driftItems
    return driftItems.filter((i) => i.envId === modalActiveTab)
  }, [driftItems, modalActiveTab])

  const counts = useMemo(() => {
    const c = { match: 0, 'k8s-ahead': 0, 'pending-deploy': 0, 'template-ahead': 0, diff: 0, 'not-found': 0 }
    for (const item of tabDriftItems) c[item.status] += 1
    return c
  }, [tabDriftItems])

  const filteredItems = useMemo(
    () => (statusFilter === 'all' ? tabDriftItems : tabDriftItems.filter((i) => i.status === statusFilter)),
    [statusFilter, tabDriftItems],
  )

  const selectedItems = useMemo(
    () =>
      tabDriftItems.filter(
        (i) =>
          selectedKeys.has(makeItemKey(i)) &&
          i.k8sExtractedValue &&
          i.status !== 'match' &&
          i.status !== 'not-found',
      ),
    [selectedKeys, tabDriftItems],
  )

  const activeEnvMeta = useMemo(
    () => schema.environments.find((e) => e.id === modalActiveTab) ?? null,
    [modalActiveTab, schema.environments],
  )

  async function handleDownloadAgentUpdate() {
    setUpdatingAgent(true)
    try {
      await downloadWindowsOneClickInstaller()
      toast.success('Đã tải install-tool-build-agent.bat (v1.4.0) — chạy file để tự cập nhật & chạy ẩn!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không tải được bộ cài')
    } finally {
      setUpdatingAgent(false)
    }
  }

  function toggleItemKey(item: K8sDriftItem) {
    const key = makeItemKey(item)
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  async function handleOverwriteBatch() {
    if (selectedItems.length === 0) return
    const ok = await onOverwriteItems(selectedItems)
    if (ok) {
      setSelectedKeys((prev) => {
        const next = new Set(prev)
        for (const item of selectedItems) next.delete(makeItemKey(item))
        return next
      })
    }
  }

  async function handleClearLogsClick() {
    const confirmed = await confirmDialog(
      'Xoá lịch sử log K8s?',
      `Xoá toàn bộ ${logs.length} bản ghi snapshot log version K8s lưu trên trình duyệt này?`,
      'Xoá log',
    )
    if (!confirmed) return
    onClearLogs()
  }

  return (
    <>
      {/* Compact Docked Card in Left 2/5 Column */}
      <section className="overflow-hidden rounded-xl border border-hairline/90 bg-canvas-card/90 shadow-sm backdrop-blur-xl dark:border-gray-800 dark:bg-dark-elevated/90">
        {/* Card Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/70 px-3 py-2 dark:border-gray-800">
          <div className="flex items-center gap-2 min-w-0">
            <ScanSearch size={14} className="shrink-0 text-primary" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink dark:text-gray-100">
              K8s / YAML
            </span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                configuredCount === schema.environments.length
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
              )}
            >
              {configuredCount}/{schema.environments.length} đã lưu
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenModal('logs')}
              className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas-soft px-2 py-1 text-[11px] font-semibold text-ink-body hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              title="Mở lịch sử log snapshot K8s"
            >
              <History size={11} />
              <span>Log ({logs.length})</span>
            </button>
            <button
              type="button"
              disabled={configuredCount === 0 || anyScanning}
              onClick={onScanAll}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-primary-hover disabled:opacity-45"
            >
              {anyScanning ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
              <span>Quét tất cả</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 p-2.5">
          {/* Outdated Local Agent banner */}
          {needsAgentUpgrade && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-800 dark:text-amber-200">
              <div className="flex min-w-0 items-start gap-1.5">
                <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber-500" />
                <span>
                  Agent đang ở <strong>v{agentVersion}</strong> — cập nhật lên <strong>v{targetAgentVersion}</strong> để đọc/cập nhật file kubeconfig đã lưu.
                </span>
              </div>
              <button
                type="button"
                disabled={updatingAgent}
                onClick={() => void handleDownloadAgentUpdate()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {updatingAgent ? <Loader2 size={10} className="animate-spin" /> : <Download size={10} />}
                <span>Cập nhật .bat</span>
              </button>
            </div>
          )}

          {/* Missing file warning */}
          {unconfiguredEnvs.length > 0 && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[10px] text-amber-800 dark:text-amber-200">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber-500" />
              <span>
                Chưa nhập file K8s/YAML cho: <strong>{unconfiguredEnvs.map((e) => e.label).join(', ')}</strong> (chỉ lưu local trên profile <strong>{activeProfileName}</strong>).
              </span>
            </div>
          )}

          {/* Per-Env Saved File Rows */}
          {schema.environments.map((env) => {
            const cfg: K8sEnvConfig = k8sConfigs[env.id] ?? { path: '', sourceType: 'auto' }
            const status = scanStatuses[env.id]
            const styles = ENV_COLOR_STYLES[env.color] ?? ENV_COLOR_STYLES.sky
            const hasFile = Boolean((cfg.fileContent || '').trim())
            const hasPath = Boolean((cfg.path || '').trim())
            const cloudMeta = cloudK8sConfigs?.[env.id]
            const hasCloud = Boolean(cloudMeta?.hasContent || cloudMeta?.filePathHint)
            const isKubeFile = hasFile && isLikelyKubeconfigContent(cfg.fileContent || '')
            const es = envStatsById[env.id]
            const envMatch = es?.match ?? 0
            const envPending = es?.pending ?? 0
            const envAhead = es?.ahead ?? 0
            const envRevert = es?.revert ?? 0
            const showSettings = Boolean(expandedSettings[env.id])
            const canScan = hasFile || hasPath || hasCloud

            return (
              <div
                key={env.id}
                className="flex flex-col gap-1.5 rounded-lg border border-hairline/70 bg-canvas/70 p-2 dark:border-gray-800 dark:bg-dark/50"
              >
                <input
                  ref={(el) => {
                    fileInputRefs.current[env.id] = el
                  }}
                  type="file"
                  accept=".kubeconfig,.yml,.yaml,.conf,.txt"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void onSaveEnvFiles(env.id, e.target.files)
                    }
                    e.target.value = ''
                  }}
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider', styles.badge)}>
                    {env.label}
                  </span>

                  {hasFile ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-800 dark:text-emerald-200">
                      <FileText size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="truncate font-mono font-semibold" title={cfg.fileName}>
                        {cfg.fileName || 'file-da-luu.yml'}
                      </span>
                      <span className="shrink-0 rounded bg-emerald-500/20 px-1 py-0 text-[9px] font-bold uppercase">
                        {isKubeFile ? 'Kubeconfig' : 'YAML'}
                      </span>
                      <button
                        type="button"
                        onClick={() => fileInputRefs.current[env.id]?.click()}
                        className="ml-auto shrink-0 rounded p-0.5 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                        title="Đổi file khác"
                      >
                        <Upload size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onClearEnvFile(env.id)}
                        className="shrink-0 rounded p-0.5 text-emerald-700/70 hover:text-error dark:text-emerald-300/70"
                        title="Xoá file đã lưu"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ) : hasPath ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 text-[11px] text-ink-body dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200">
                      <span className="truncate font-mono" title={cfg.path}>
                        {getBaseName(cfg.path)}
                      </span>
                      <button
                        type="button"
                        onClick={() => fileInputRefs.current[env.id]?.click()}
                        className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-semibold text-primary hover:bg-primary hover:text-white"
                        title="Nhập & lưu file trực tiếp"
                      >
                        <Upload size={9} /> Nhập file
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRefs.current[env.id]?.click()}
                      className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-2.5 py-1 text-[11px] font-semibold text-primary transition hover:bg-primary/15"
                    >
                      <Upload size={12} />
                      <span className="truncate">Nhập file (.kubeconfig / .yml)</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      setExpandedSettings((prev) => ({ ...prev, [env.id]: !prev[env.id] }))
                    }
                    className={cn(
                      'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition',
                      showSettings
                        ? 'border-primary/50 bg-primary/10 text-primary'
                        : 'border-hairline bg-canvas-soft text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark',
                    )}
                    title="Tuỳ chọn nâng cao (nguồn, đường dẫn/URL, namespace, context)"
                  >
                    <SlidersHorizontal size={11} />
                  </button>

                  <button
                    type="button"
                    disabled={!canScan || Boolean(status?.loading)}
                    onClick={() => onScanEnv(env.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-40"
                  >
                    {status?.loading ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                    <span>Quét</span>
                  </button>
                </div>

                {/* Optional Advanced Settings */}
                {showSettings && (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-hairline/50 pt-1.5 dark:border-gray-800">
                    <CustomSelect
                      size="sm"
                      ariaLabel={`Nguồn K8s cho ${env.label}`}
                      value={cfg.sourceType}
                      onChange={(v) => onUpdateEnvConfig(env.id, { sourceType: v as K8sSourceType })}
                      options={[
                        { value: 'auto', label: 'Tự nhận diện' },
                        { value: 'kubeconfig', label: 'Kubeconfig (Agent)' },
                        { value: 'manifest', label: 'Manifest YAML' },
                        { value: 'web-api', label: 'K8s API trực tiếp Web' },
                        { value: 'web-file', label: 'Chỉ file đã lưu' },
                      ]}
                      className="w-[155px] shrink-0"
                    />
                    <input
                      type="text"
                      value={cfg.path}
                      onChange={(e) => onUpdateEnvConfig(env.id, { path: e.target.value })}
                      placeholder={cfg.sourceType === 'web-api' ? 'https://k8s-api:6443' : 'Đường dẫn file/thư mục (tuỳ chọn)'}
                      className="min-w-[140px] flex-1 rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[10px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    <input
                      type="text"
                      value={cfg.namespace || ''}
                      onChange={(e) => onUpdateEnvConfig(env.id, { namespace: e.target.value })}
                      placeholder="Namespace"
                      className="w-[95px] rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[10px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    {cfg.sourceType === 'web-api' ? (
                      <input
                        type="password"
                        value={cfg.token || ''}
                        onChange={(e) => onUpdateEnvConfig(env.id, { token: e.target.value })}
                        placeholder="Bearer Token"
                        className="w-[115px] rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[10px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                      />
                    ) : status?.contexts && status.contexts.length > 0 ? (
                      <CustomSelect
                        size="sm"
                        ariaLabel={`Context kubeconfig cho ${env.label}`}
                        value={cfg.context || ''}
                        onChange={(v) => onUpdateEnvConfig(env.id, { context: v })}
                        options={[
                          { value: '', label: '(current-context)' },
                          ...status.contexts.map((ctx) => ({ value: ctx, label: ctx })),
                        ]}
                        className="w-[130px] shrink-0"
                      />
                    ) : (
                      <input
                        type="text"
                        value={cfg.context || ''}
                        onChange={(e) => onUpdateEnvConfig(env.id, { context: e.target.value })}
                        placeholder="Context"
                        className="w-[95px] rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[10px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                      />
                    )}
                  </div>
                )}

                {isAdmin && onUploadCloudK8s && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/5 px-2 py-1 text-[10px]">
                    <input
                      ref={(el) => {
                        cloudFileInputRefs.current[env.id] = el
                      }}
                      type="file"
                      accept=".kubeconfig,.yml,.yaml,.conf,.txt"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          void onUploadCloudK8s(env.id, e.target.files)
                        }
                        e.target.value = ''
                      }}
                    />
                    <span className="font-semibold text-sky-700 dark:text-sky-300">
                      Cloud Kubeconfig:
                    </span>
                    <span className="truncate font-mono text-ink-muted">
                      {cloudMeta?.hasContent
                        ? cloudMeta.fileName || 'đã upload (mã hoá)'
                        : 'Chưa upload'}
                    </span>
                    <button
                      type="button"
                      onClick={() => cloudFileInputRefs.current[env.id]?.click()}
                      className="ml-auto rounded bg-sky-600 px-1.5 py-0.5 font-semibold text-white hover:bg-sky-700"
                    >
                      {cloudMeta?.hasContent ? 'Cập nhật Cloud' : 'Upload Cloud'}
                    </button>
                    {cloudMeta?.hasContent && onDeleteCloudK8s && (
                      <button
                        type="button"
                        onClick={() => void onDeleteCloudK8s(env.id)}
                        className="rounded border border-red-500/40 px-1.5 py-0.5 font-semibold text-red-600 hover:bg-red-500 hover:text-white dark:text-red-300"
                      >
                        Xoá
                      </button>
                    )}
                  </div>
                )}
                {!isAdmin && cloudMeta?.hasContent && (
                  <div className="flex items-center gap-1 text-[10px] text-sky-700 dark:text-sky-300">
                    <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold">
                      Cloud
                    </span>
                    <span className="truncate font-mono">
                      {cloudMeta.fileName || 'kubeconfig dùng chung'} (Admin quản lý)
                    </span>
                  </div>
                )}

                {/* Compact Scan Status Summary */}
                {status?.error ? (
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <p className="truncate font-medium text-error" title={status.error}>
                      {status.error}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenModal(env.id)}
                      className="shrink-0 font-semibold text-primary hover:underline"
                    >
                      Chi tiết
                    </button>
                  </div>
                ) : status?.scannedAt ? (
                  <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                        {envMatch} khớp
                      </span>
                      {envPending > 0 && (
                        <span className="rounded bg-teal-500/20 px-1.5 py-0.5 font-semibold text-teal-800 dark:text-teal-200">
                          {envPending} chờ deploy
                        </span>
                      )}
                      {envAhead > 0 && (
                        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold text-sky-700 dark:text-sky-300">
                          {envAhead} K8s mới hơn
                        </span>
                      )}
                      {envRevert > 0 && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-800 dark:text-amber-200">
                          {envRevert} nghi revert
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenModal(env.id)}
                      className="shrink-0 font-semibold text-primary hover:underline"
                    >
                      Xem chi tiết →
                    </button>
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      </section>

      {/* Spacious Tabbed K8s Scan Results Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm"
          onClick={onCloseModal}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas-card shadow-2xl dark:border-gray-800 dark:bg-dark-elevated"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3 dark:border-gray-800">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <ScanSearch size={15} />
                </div>
                <h2 className="font-sans text-sm font-semibold text-ink dark:text-gray-100">
                  Đối chiếu K8s / YAML
                </h2>
                <span className="rounded-full bg-canvas-soft px-2 py-0.5 text-[10px] font-semibold text-ink-muted dark:bg-dark">
                  Profile: {activeProfileName}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {modalActiveTab !== 'logs' && (
                  <button
                    type="button"
                    disabled={
                      modalActiveTab === 'all'
                        ? configuredCount === 0 || anyScanning
                        : !hasEnvSource(k8sConfigs[modalActiveTab]) || Boolean(scanStatuses[modalActiveTab]?.loading)
                    }
                    onClick={() => {
                      if (modalActiveTab === 'all') onScanAll()
                      else onScanEnv(modalActiveTab)
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-primary-hover disabled:opacity-45"
                  >
                    {(modalActiveTab === 'all' ? anyScanning : Boolean(scanStatuses[modalActiveTab]?.loading)) ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <RefreshCw size={12} />
                    )}
                    <span>
                      {activeEnvMeta ? `Quét lại ${activeEnvMeta.label}` : 'Quét tất cả'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onCloseModal}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas-soft text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark"
                  title="Đóng (Esc)"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Modal Tab Bar (splits by environment when scanning all) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline/70 bg-canvas-soft/50 px-4 py-2 dark:border-gray-800 dark:bg-dark/40">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelectModalTab('all')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                    modalActiveTab === 'all'
                      ? 'bg-primary text-white shadow-sm'
                      : 'bg-canvas text-ink-body hover:text-primary dark:bg-dark-elevated dark:text-gray-300',
                  )}
                >
                  <span>Tất cả</span>
                  <span className={cn('text-[10px]', modalActiveTab === 'all' ? 'opacity-90' : 'text-ink-muted')}>
                    ({driftItems.length})
                  </span>
                </button>

                {schema.environments.map((env) => {
                  const active = modalActiveTab === env.id
                  const envStatus = scanStatuses[env.id]
                  const es = envStatsById[env.id]
                  const envItemCount = es?.total ?? 0
                  const envDiffs = es?.diffs ?? 0
                  const styles = ENV_COLOR_STYLES[env.color] ?? ENV_COLOR_STYLES.sky

                  return (
                    <button
                      key={env.id}
                      type="button"
                      onClick={() => onSelectModalTab(env.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                        active
                          ? 'bg-primary text-white shadow-sm'
                          : 'bg-canvas text-ink-body hover:text-primary dark:bg-dark-elevated dark:text-gray-300',
                      )}
                    >
                      {envStatus?.loading ? (
                        <Loader2 size={10} className="animate-spin" />
                      ) : (
                        <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-white' : styles.dot)} />
                      )}
                      <span>{env.label}</span>
                      {envStatus?.error ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-red-500" title={envStatus.error} />
                      ) : envDiffs > 0 ? (
                        <span
                          className={cn(
                            'rounded-full px-1.5 py-0 text-[9px] font-bold',
                            active ? 'bg-white/25 text-white' : 'bg-amber-500/20 text-amber-800 dark:text-amber-200',
                          )}
                        >
                          {envDiffs}
                        </span>
                      ) : envItemCount > 0 ? (
                        <span className={cn('text-[10px]', active ? 'opacity-90' : 'text-ink-muted')}>
                          ({envItemCount})
                        </span>
                      ) : null}
                    </button>
                  )
                })}
              </div>

              <button
                type="button"
                onClick={() => onSelectModalTab('logs')}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                  modalActiveTab === 'logs'
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-canvas text-ink-body hover:text-primary dark:bg-dark-elevated dark:text-gray-300',
                )}
              >
                <History size={11} />
                <span>Lịch sử Log ({logs.length})</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4">
              {modalActiveTab === 'logs' ? (
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-ink-muted">
                      Snapshot tự động lưu vào localStorage trước mọi thao tác ghi đè (tối đa 80 bản ghi).
                    </p>
                    {logs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleClearLogsClick()}
                        className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 text-[11px] font-semibold text-ink-muted hover:text-error dark:border-gray-700 dark:bg-dark"
                      >
                        <Trash2 size={12} /> Xoá log
                      </button>
                    )}
                  </div>

                  {logs.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-hairline px-4 py-10 text-center text-xs text-ink-muted dark:border-gray-700">
                      Chưa có bản ghi snapshot nào.
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {logs.map((entry) => {
                        const hasRevert = entry.changes.some((c) => c.wasRevertRisk)
                        return (
                          <div
                            key={entry.id}
                            className={cn(
                              'rounded-xl border bg-canvas/70 p-3 text-xs dark:bg-dark/60',
                              hasRevert ? 'border-amber-500/40' : 'border-hairline/70 dark:border-gray-800',
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={cn(
                                    'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                                    entry.action === 'rollback-restore'
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : entry.action === 'k8s-deploy'
                                        ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                                        : entry.action === 'build-cancel-revert'
                                          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                                  )}
                                >
                                  {entry.action === 'rollback-restore'
                                    ? 'Khôi phục'
                                    : entry.action === 'k8s-deploy'
                                      ? 'Deploy K8s'
                                      : entry.action === 'build-cancel-revert'
                                        ? 'Hoàn tác build'
                                        : 'Ghi đè K8s'}
                                </span>
                                <span className="font-mono text-[11px] text-ink-muted">
                                  {formatTime(entry.createdAt)}
                                </span>
                                <span className="text-[11px] text-ink-muted">· {entry.profileName}</span>
                                {hasRevert && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200">
                                    <AlertTriangle size={10} /> Revert risk
                                  </span>
                                )}
                              </div>
                              {entry.action !== 'k8s-deploy' && entry.action !== 'build-cancel-revert' && (
                                <button
                                  type="button"
                                  disabled={!canEdit || savingOverwrite}
                                  onClick={() => void onRestoreLog(entry)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-600 hover:text-white disabled:opacity-45 dark:text-emerald-300"
                                >
                                  <RotateCcw size={11} /> Khôi phục ver trước
                                </button>
                              )}
                            </div>

                            {entry.sources.length > 0 && (
                              <p className="mt-1 truncate font-mono text-[10px] text-ink-muted" title={entry.sources.join('\n')}>
                                Nguồn: {entry.sources.join(' | ')}
                              </p>
                            )}

                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {entry.changes.map((ch, idx) => (
                                <span
                                  key={`${entry.id}-${ch.varKey}-${idx}`}
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px]',
                                    ch.wasRevertRisk
                                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                                      : 'border-hairline bg-canvas-card text-ink-body dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200',
                                  )}
                                >
                                  <strong>{ch.varKey}</strong>: {ch.previousValue} → {ch.nextValue}
                                </span>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {/* Per-env metadata / loading / error */}
                  {activeEnvMeta && scanStatuses[activeEnvMeta.id]?.loading && tabDriftItems.length === 0 && (
                    <div className="flex items-center justify-center gap-2 rounded-xl border border-hairline bg-canvas-soft/50 py-10 text-xs text-ink-muted dark:border-gray-800 dark:bg-dark/40">
                      <Loader2 size={16} className="animate-spin text-primary" />
                      <span>Đang quét K8s cho môi trường <strong>{activeEnvMeta.label}</strong>...</span>
                    </div>
                  )}

                  {activeEnvMeta && scanStatuses[activeEnvMeta.id]?.loading && tabDriftItems.length > 0 && (
                    <div className="flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/5 px-3 py-1.5 text-[11px] text-primary">
                      <Loader2 size={12} className="animate-spin" />
                      <span>Đang làm mới dữ liệu K8s <strong>{activeEnvMeta.label}</strong>...</span>
                    </div>
                  )}

                  {activeEnvMeta && !scanStatuses[activeEnvMeta.id]?.loading && scanStatuses[activeEnvMeta.id]?.error && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                        <span className="break-words">{scanStatuses[activeEnvMeta.id].error}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onScanEnv(activeEnvMeta.id)}
                        className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                      >
                        Thử lại
                      </button>
                    </div>
                  )}

                  {activeEnvMeta && scanStatuses[activeEnvMeta.id]?.scannedAt && !scanStatuses[activeEnvMeta.id]?.loading && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-hairline/60 bg-canvas-soft/50 px-3 py-1.5 text-[11px] text-ink-muted dark:border-gray-800 dark:bg-dark/40">
                      <span>
                        Đã quét lúc <strong className="text-ink dark:text-gray-200">{formatTime(scanStatuses[activeEnvMeta.id].scannedAt!)}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        Nguồn: <code className="font-mono font-semibold text-ink dark:text-gray-200">{scanStatuses[activeEnvMeta.id].resolvedPath || activeEnvMeta.label}</code>
                      </span>
                      {scanStatuses[activeEnvMeta.id].transport && (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary">
                          {scanStatuses[activeEnvMeta.id].transport}
                        </span>
                      )}
                      <span>·</span>
                      <span>
                        Tìm thấy <strong>{scanStatuses[activeEnvMeta.id].imageCount ?? 0}</strong> image
                      </span>
                    </div>
                  )}

                  {tabDriftItems.length > 0 ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(
                            [
                              { id: 'all', label: `Tất cả (${tabDriftItems.length})`, cls: 'bg-canvas-soft text-ink-body dark:bg-dark dark:text-gray-200' },
                              { id: 'match', label: `Khớp (${counts.match})`, cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
                              { id: 'k8s-ahead', label: `K8s mới hơn (${counts['k8s-ahead']})`, cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
                              ...(counts['pending-deploy'] > 0
                                ? [{ id: 'pending-deploy', label: `Chờ deploy (${counts['pending-deploy']})`, cls: 'bg-teal-500/15 text-teal-700 dark:text-teal-300' }]
                                : []),
                              { id: 'template-ahead', label: `Nghi revert (${counts['template-ahead']})`, cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
                              ...(counts.diff > 0
                                ? [{ id: 'diff', label: `Khác (${counts.diff})`, cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300' }]
                                : []),
                              { id: 'not-found', label: `Không thấy (${counts['not-found']})`, cls: 'bg-canvas-soft text-ink-muted dark:bg-dark' },
                            ] as Array<{ id: StatusFilter; label: string; cls: string }>
                          ).map((pill) => (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setStatusFilter(pill.id)}
                              className={cn(
                                'rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition',
                                pill.cls,
                                statusFilter === pill.id ? 'ring-1 ring-primary' : 'opacity-80 hover:opacity-100',
                              )}
                            >
                              {pill.label}
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          disabled={!canEdit || savingOverwrite || selectedItems.length === 0}
                          onClick={() => void handleOverwriteBatch()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-primary-hover disabled:opacity-45"
                        >
                          {savingOverwrite ? <Loader2 size={12} className="animate-spin" /> : <History size={12} />}
                          <span>Ghi đè {selectedItems.length} mục đã chọn (tự lưu log ver trước)</span>
                        </button>
                      </div>

                      {counts['pending-deploy'] > 0 && (
                        <div className="flex items-start gap-2 rounded-lg border border-teal-500/35 bg-teal-500/10 px-3 py-2 text-[11px] text-teal-800 dark:text-teal-200">
                          <Rocket size={14} className="mt-0.5 shrink-0 text-teal-600 dark:text-teal-400" />
                          <span>
                            Có <strong>{counts['pending-deploy']}</strong> mục vừa build xong, chưa đẩy lên K8s — bấm <strong>Update K8s</strong> để triển khai ngay.
                          </span>
                        </div>
                      )}

                      {counts['template-ahead'] > 0 && (
                        <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                          <ShieldAlert size={14} className="mt-0.5 shrink-0 text-amber-500" />
                          <span>
                            Có <strong>{counts['template-ahead']}</strong> mục template cao hơn K8s (nghi bản cũ bị rollback/revert). Hệ thống <strong>không tự tick</strong> các mục này — kiểm tra kỹ trước khi ghi đè.
                          </span>
                        </div>
                      )}

                      <div className="overflow-x-auto rounded-xl border border-hairline/70 dark:border-gray-800">
                        <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                          <thead className="bg-canvas-soft/70 text-[10px] uppercase tracking-wider text-ink-muted dark:bg-dark/60">
                            <tr>
                              <th className="w-10 px-2.5 py-2 text-center">Chọn</th>
                              <th className="px-2.5 py-2">Dự án / Môi trường</th>
                              <th className="px-2.5 py-2">Biến</th>
                              <th className="px-2.5 py-2">Template → K8s</th>
                              <th className="px-2.5 py-2">Trạng thái</th>
                              <th className="px-2.5 py-2 text-right">Thao tác</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline/50 dark:divide-gray-800">
                            {filteredItems.map((item) => {
                              const key = makeItemKey(item)
                              const canOverwrite = Boolean(
                                item.k8sExtractedValue && item.status !== 'match' && item.status !== 'not-found',
                              )
                              const checked = selectedKeys.has(key)
                              const envMeta = schema.environments.find((e) => e.id === item.envId)
                              const styles = ENV_COLOR_STYLES[envMeta?.color ?? 'sky']
                              const tooltip = [
                                item.k8sImage ? `Image: ${item.k8sImage}` : '',
                                item.workload ? `Workload: ${item.workload}` : '',
                                item.namespace ? `NS: ${item.namespace}` : '',
                                item.sourceFile ? `File: ${item.sourceFile}` : '',
                              ]
                                .filter(Boolean)
                                .join('\n')

                              return (
                                <tr
                                  key={key}
                                  className={cn(
                                    'hover:bg-canvas-soft/40 dark:hover:bg-dark/40',
                                    item.isRevertRisk && 'bg-amber-500/5',
                                    item.status === 'pending-deploy' && 'bg-teal-500/5',
                                  )}
                                >
                                  <td className="px-2.5 py-2 text-center">
                                    <input
                                      type="checkbox"
                                      disabled={!canOverwrite || !canEdit}
                                      checked={checked}
                                      onChange={() => toggleItemKey(item)}
                                      className="rounded border-hairline text-primary disabled:opacity-30"
                                    />
                                  </td>
                                  <td className="px-2.5 py-2">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-semibold text-ink dark:text-gray-100">
                                        {item.projectName}
                                      </span>
                                      <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-bold uppercase', styles.badge)}>
                                        {item.envLabel}
                                      </span>
                                    </div>
                                    {(item.workload || item.sourceFile) && (
                                      <p className="truncate font-mono text-[10px] text-ink-muted" title={tooltip}>
                                        {item.workload || item.sourceFile}
                                        {item.namespace ? ` (${item.namespace})` : ''}
                                      </p>
                                    )}
                                  </td>
                                  <td className="px-2.5 py-2 font-mono text-[11px] text-ink-muted">
                                    {item.varKey}
                                  </td>
                                  <td className="px-2.5 py-2 font-mono text-xs whitespace-nowrap" title={tooltip}>
                                    <span
                                      className={cn(
                                        item.status === 'pending-deploy'
                                          ? 'font-semibold text-teal-700 dark:text-teal-300'
                                          : 'text-ink-muted',
                                      )}
                                    >
                                      {item.status === 'pending-deploy'
                                        ? item.pendingDeployTag || item.templateFullTag
                                        : item.templateFullTag}
                                    </span>
                                    {item.k8sTag ? (
                                      <>
                                        <span className="mx-1 text-ink-muted">→</span>
                                        <span
                                          className={cn(
                                            'font-semibold',
                                            item.status === 'match'
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : item.status === 'k8s-ahead'
                                                ? 'text-sky-600 dark:text-sky-400'
                                                : item.status === 'pending-deploy'
                                                  ? 'text-teal-600 dark:text-teal-300'
                                                  : item.isRevertRisk
                                                    ? 'text-amber-600 dark:text-amber-300'
                                                    : 'text-ink dark:text-gray-100',
                                          )}
                                        >
                                          {item.k8sTag}
                                        </span>
                                      </>
                                    ) : (
                                      <span className="ml-1 text-ink-muted">—</span>
                                    )}
                                  </td>
                                  <td className="px-2.5 py-2 whitespace-nowrap">
                                    {item.status === 'match' ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                        <CheckCircle2 size={11} /> Khớp
                                      </span>
                                    ) : item.status === 'k8s-ahead' ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                                        <ArrowUpRight size={11} /> K8s mới hơn
                                      </span>
                                    ) : item.status === 'pending-deploy' ? (
                                      <span
                                        className="inline-flex items-center gap-1 rounded-full bg-teal-500/20 px-2 py-0.5 text-[10px] font-semibold text-teal-800 dark:text-teal-200"
                                        title={`Vừa build ${item.pendingDeployTag || item.templateFullTag} — K8s đang chạy ${item.k8sTag || '?'}`}
                                      >
                                        <Rocket size={11} /> Chờ deploy
                                      </span>
                                    ) : item.status === 'template-ahead' ? (
                                      <span
                                        className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200"
                                        title="Template cao hơn K8s — có thể K8s bị rollback/revert hoặc chưa deploy từ máy khác"
                                      >
                                        <AlertTriangle size={11} /> Nghi revert
                                      </span>
                                    ) : item.status === 'diff' ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2 py-0.5 text-[10px] font-semibold text-purple-700 dark:text-purple-300">
                                        Khác định dạng
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-canvas-soft px-2 py-0.5 text-[10px] font-medium text-ink-muted dark:bg-dark">
                                        <HelpCircle size={11} /> Không thấy
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-2.5 py-2 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center justify-end gap-1.5">
                                      {item.workload && item.targetImage && item.status !== 'match' && (
                                        <>
                                          <button
                                            type="button"
                                            disabled={deployingKeys.has(key)}
                                            onClick={() => void onDeployK8sImage(item)}
                                            className={cn(
                                              'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-45',
                                              item.status === 'pending-deploy' || item.status === 'template-ahead'
                                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                                : 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300',
                                            )}
                                            title={`Cập nhật ${item.workload} → ${item.targetImage}`}
                                          >
                                            {deployingKeys.has(key) ? (
                                              <Loader2 size={10} className="animate-spin" />
                                            ) : (
                                              <Rocket size={10} />
                                            )}
                                            <span>{deployingKeys.has(key) ? 'Đang cập nhật...' : 'Update K8s'}</span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => onCopyKubectlCommand(item)}
                                            className="inline-flex h-6 w-6 items-center justify-center rounded border border-hairline bg-canvas-soft text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark"
                                            title="Copy lệnh kubectl set image"
                                          >
                                            <Copy size={11} />
                                          </button>
                                          {onViewPodLogs && (
                                            <button
                                              type="button"
                                              onClick={() => onViewPodLogs(item)}
                                              className="inline-flex h-6 items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-1.5 text-[10px] font-semibold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                                              title={`Xem live log pod & phân tích AI cho ${item.workload}`}
                                            >
                                              <FileSearch size={11} /> Log Pod
                                            </button>
                                          )}
                                        </>
                                      )}
                                      {canOverwrite && (
                                        <button
                                          type="button"
                                          disabled={!canEdit || savingOverwrite}
                                          onClick={() => void onOverwriteItems([item])}
                                          className={cn(
                                            'rounded-md border px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-45',
                                            item.isRevertRisk
                                              ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 hover:bg-amber-600 hover:text-white dark:text-amber-200'
                                              : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary hover:text-white',
                                          )}
                                        >
                                          Ghi đè
                                        </button>
                                      )}
                                      {!canOverwrite && !(item.workload && item.targetImage && item.status !== 'match') && (
                                        <span className="text-[10px] text-ink-muted">—</span>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    </>
                  ) : !activeEnvMeta || (!scanStatuses[activeEnvMeta.id]?.loading && !scanStatuses[activeEnvMeta.id]?.error) ? (
                    <div className="rounded-xl border border-dashed border-hairline px-4 py-10 text-center text-xs text-ink-muted dark:border-gray-700">
                      {anyScanning
                        ? 'Đang quét K8s...'
                        : 'Chưa có dữ liệu đối chiếu cho tab này. Nhập file .kubeconfig / .yml rồi bấm "Quét".'}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

const K8sCheckPanel = memo(K8sCheckPanelInner)
export default K8sCheckPanel
