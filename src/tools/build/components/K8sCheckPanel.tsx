import { K8sEnvironmentConfig } from './K8sEnvironmentConfig'
import { K8sScanTabs } from './K8sScanTabs'
import { K8sScanLogs } from './K8sScanLogs'
import { K8sScanResults } from './K8sScanResults'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Download, FileText, History,
  Loader2,
  RefreshCw, ScanSearch, SlidersHorizontal,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { ENV_COLOR_STYLES } from '../buildEnvColors'
import type { BuildTemplateSchema } from '../buildTemplateSchema'
import {
  downloadWindowsOneClickInstaller,
  type K8sEnvConfig
} from '../localBuildAgentClient'
import {
  isLikelyKubeconfigContent,
  type K8sDriftItem,
  type K8sDriftStatus,
  type K8sVersionLogEntry,
} from '../k8sVersionCheck'
import { makeItemKey, isVersionOlder, hasEnvSource, getBaseName } from './k8sCheckUtils'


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

export type StatusFilter = 'all' | K8sDriftStatus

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
      toast.success('Đã tải install-tool-build-agent.bat (v2.5.8) — chạy file để tự cập nhật & chạy ẩn!')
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
      <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-sm">
        {/* Card Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <ScanSearch size={14} className="shrink-0 text-accent-text" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink">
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
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-rail px-2 py-1 text-[11px] font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text"
              title="Mở lịch sử log snapshot K8s"
            >
              <History size={11} />
              <span>Log ({logs.length})</span>
            </button>
            <button
              type="button"
              disabled={configuredCount === 0 || anyScanning}
              onClick={onScanAll}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-45"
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
                className="flex flex-col gap-1.5 rounded-lg border border-line bg-ground p-2"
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
                        className="shrink-0 rounded p-0.5 text-emerald-700/70 hover:text-status-err dark:text-emerald-300/70"
                        title="Xoá file đã lưu"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ) : hasPath ? (
                    <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-line bg-panel px-2 py-1 text-[11px] text-ink-body">
                      <span className="truncate font-mono" title={cfg.path}>
                        {getBaseName(cfg.path)}
                      </span>
                      <button
                        type="button"
                        onClick={() => fileInputRefs.current[env.id]?.click()}
                        className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded bg-accent/10 px-1.5 py-0.5 text-[9px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
                        title="Nhập & lưu file trực tiếp"
                      >
                        <Upload size={9} /> Nhập file
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRefs.current[env.id]?.click()}
                      className="inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border border-dashed border-accent/50 bg-accent/5 px-2.5 py-1 text-[11px] font-semibold text-accent-text transition hover:bg-accent/15"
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
                        ? 'border-accent/50 bg-accent/10 text-accent-text'
                        : 'border-line bg-rail text-ink-muted hover:text-accent-text',
                    )}
                    title="Tuỳ chọn nâng cao (nguồn, đường dẫn/URL, namespace, context)"
                  >
                    <SlidersHorizontal size={11} />
                  </button>

                  <button
                    type="button"
                    disabled={!canScan || Boolean(status?.loading)}
                    onClick={() => onScanEnv(env.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white disabled:opacity-40"
                  >
                    {status?.loading ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                    <span>Quét</span>
                  </button>
                </div>

                {/* Optional Advanced Settings */}
                {showSettings && (
                  <K8sEnvironmentConfig
                    env={env}
                    cfg={cfg}
                    onUpdateEnvConfig={onUpdateEnvConfig}
                    status={status}
                  />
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
                    <p className="truncate font-medium text-status-err" title={status.error}>
                      {status.error}
                    </p>
                    <button
                      type="button"
                      onClick={() => onOpenModal(env.id)}
                      className="shrink-0 font-semibold text-accent-text hover:underline"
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
                      className="shrink-0 font-semibold text-accent-text hover:underline"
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
      <Dialog
        open={modalOpen}
        onOpenChange={(next) => {
          if (!next) onCloseModal()
        }}
      >
        <DialogContent
          size="5xl"
          hideCloseButton
          className="max-h-[90vh] bg-panel"
        >
          {/* Modal Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
                <ScanSearch size={15} />
              </div>
              <DialogTitle className="font-sans text-sm font-semibold text-ink">
                Đối chiếu K8s / YAML
              </DialogTitle>
                <span className="rounded-full bg-rail px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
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
                    className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-45"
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
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-rail text-ink-muted hover:text-ink"
                  title="Đóng (Esc)"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Modal Tab Bar (splits by environment when scanning all) */}
            <K8sScanTabs
              onSelectModalTab={onSelectModalTab}
              modalActiveTab={modalActiveTab}
              driftItems={driftItems}
              schema={schema}
              scanStatuses={scanStatuses}
              envStatsById={envStatsById}
              logs={logs}
            />

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-4">
              {modalActiveTab === 'logs' ? (
                <K8sScanLogs
                  logs={logs}
                  handleClearLogsClick={handleClearLogsClick}
                  canEdit={canEdit}
                  savingOverwrite={savingOverwrite}
                  onRestoreLog={onRestoreLog}
                />
              ) : (
                <K8sScanResults
                  activeEnvMeta={activeEnvMeta}
                  scanStatuses={scanStatuses}
                  tabDriftItems={tabDriftItems}
                  onScanEnv={onScanEnv}
                  counts={counts}
                  setStatusFilter={setStatusFilter}
                  statusFilter={statusFilter}
                  canEdit={canEdit}
                  savingOverwrite={savingOverwrite}
                  selectedItems={selectedItems}
                  handleOverwriteBatch={handleOverwriteBatch}
                  filteredItems={filteredItems}
                  selectedKeys={selectedKeys}
                  schema={schema}
                  toggleItemKey={toggleItemKey}
                  deployingKeys={deployingKeys}
                  onDeployK8sImage={onDeployK8sImage}
                  onCopyKubectlCommand={onCopyKubectlCommand}
                  onViewPodLogs={onViewPodLogs}
                  onOverwriteItems={onOverwriteItems}
                  anyScanning={anyScanning}
                />
              )}
            </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

const K8sCheckPanel = memo(K8sCheckPanelInner)
export default K8sCheckPanel
