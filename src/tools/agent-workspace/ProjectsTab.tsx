import { useCallback,useEffect,useState } from 'react'
import {
  ArrowUpCircle,
  CheckCircle2,
  Copy,
  Download,
  FlaskConical,
  FolderGit2,
  GitBranch,
  Laptop,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
  Unlink,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { useAuth } from '@/shared/hooks/useAuth'
import { getApiBaseUrl,getAuthToken } from '@/shared/lib/apiClient'
import { Badge,Button,Input,Switch } from '@/shared/ui'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import { confirmDialog } from '@/shared/utils/dialog'
import type { BuildMachineProfile } from '@/tools/build/localBuildAgentClient'
import { STATIC_SKILLS_MANIFEST } from '@/tools/skills/staticSkillsManifest.generated'
import agentSource from '../../../tools/workspace-agent/workspace-agent.mjs?raw'
import { BindProjectDialog,PresetConfigDialog,ProviderConfigDialog } from './LocalMachineModals'
import {
  bootstrapViaBuildAgent,
  browseLocalDirs,
  connectLocalWorkspace,
  downloadOneClickWorkspaceInstaller,
  EXPECTED_LOCAL_AGENT_VERSION,
  isMobileOrTauriAndroid,
  pairLocalToCloud,
  pickLocalDir,
  pingLocalWorkspace,
  probeExistingBuildAgent,
  removeLocalBinding,
  removeLocalPreset,
  removeLocalProvider,
  removeLocalWorktree,
  saveLocalBinding,
  saveLocalPreset,
  saveLocalProvider,
  selfUpdateLocalWorkspace,
  syncManifestSkillsToLocal,
  testLocalProvider,
  triggerLocalCloudSync,
  unpairLocalFromCloud,
  type LocalBindingStatus,
  type LocalProviderConfig,
  type LocalWorkspaceStatus,
} from './localWorkspaceClient'
import { workspaceApi,type Snapshot } from './workspaceApi'
import { resolveWorkspaceMode,WORKSPACE_MODE_MAP,WORKSPACE_MODES,type WorkspaceMode } from './workspaceModes'
import { runOrQueueWorkspaceMutation } from './workspaceOffline'

import { PairedMachines } from './PairedMachines'
const card = 'min-w-0 rounded-xl border border-line bg-panel'

export interface ProjectsPanelProps {
  data: Snapshot
  disabled: boolean
  submit: (fn: () => Promise<void>) => Promise<void>
}

export function Projects({ data, disabled, submit }: ProjectsPanelProps) {
  const { user } = useAuth()
  const isBrowser = typeof window !== 'undefined'
  const isMobile = isBrowser && isMobileOrTauriAndroid()
  const origin = isBrowser
    ? new URL(getApiBaseUrl() || window.location.origin).origin
    : 'https://api.example.invalid'

  const [checkingLocal, setCheckingLocal] = useState(false)
  const [localToken, setLocalToken] = useState('')
  const [localStatus, setLocalStatus] = useState<LocalWorkspaceStatus | null>(null)
  const [localError, setLocalError] = useState<string | null>(null)
  const [buildAgentProfile, setBuildAgentProfile] = useState<BuildMachineProfile | null>(null)
  const [bootstrapping, setBootstrapping] = useState(false)
  const [localBusy, setLocalBusy] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [pairAlias, setPairAlias] = useState('')

  const [providerModalOpen, setProviderModalOpen] = useState(false)
  const [editingProvider, setEditingProvider] = useState<LocalProviderConfig | null>(null)
  const [presetModalOpen, setPresetModalOpen] = useState(false)
  const [bindModalOpen, setBindModalOpen] = useState(false)
  const [editingBinding, setEditingBinding] = useState<LocalBindingStatus | null>(null)

  const probeLocal = useCallback(async () => {
    if (!isBrowser || isMobile) return
    setCheckingLocal(true)
    setLocalError(null)
    try {
      const ping = await pingLocalWorkspace()
      if (!ping) {
        setLocalStatus(null)
        setLocalToken('')
        const foundBuild = await probeExistingBuildAgent(user?.uid)
        setBuildAgentProfile(foundBuild?.profile ?? null)
        return
      }
      setBuildAgentProfile(null)
      const jwt = getAuthToken() || ''
      if (!jwt) {
        setLocalStatus(null)
        return
      }
      const conn = await connectLocalWorkspace(user?.uid, origin, jwt)
      setLocalToken(conn.localToken)
      setLocalStatus(conn.status)
      setPairAlias((prev) => prev || conn.status.hostname || 'My PC')
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : 'Không kết nối được Workspace Agent local.')
    } finally {
      setCheckingLocal(false)
    }
  }, [isBrowser, isMobile, origin, user?.uid])

  useEffect(() => {
    void probeLocal()
  }, [probeLocal])

  useEffect(() => {
    if (!isBrowser || isMobile || !localToken) return
    const onOnline = () => {
      void triggerLocalCloudSync(localToken).then(setLocalStatus).catch(() => undefined)
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [isBrowser, isMobile, localToken])

  const withLocal = async (fn: (token: string) => Promise<void>) => {
    if (!localToken || localBusy) return
    setLocalBusy(true)
    try {
      await fn(localToken)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Thao tác local thất bại.')
    } finally {
      setLocalBusy(false)
    }
  }

  const handleBootstrapBuildAgent = async () => {
    if (!buildAgentProfile || bootstrapping) return
    setBootstrapping(true)
    try {
      await bootstrapViaBuildAgent(buildAgentProfile, agentSource)
      toast.success('Đã cài đặt và bật Workspace Agent tự động!')
      await probeLocal()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Không thể bật tự động qua Build Agent.')
    } finally {
      setBootstrapping(false)
    }
  }

  const handlePairOneClick = async () => {
    const alias = pairAlias.trim()
    if (!alias) return
    await submit(async () => {
      if (!localToken) return
      const pairing = await workspaceApi.pair(alias)
      const next = await pairLocalToCloud(localToken, {
        cloudOrigin: origin,
        code: pairing.code,
        uid: user?.uid ?? null,
      })
      setLocalStatus(next)
      toast.success(`Đã ghép máy "${alias}" vào FARO!`)
    })
  }

  const handleSelfUpdate = async () => {
    await withLocal(async (tok) => {
      await selfUpdateLocalWorkspace(tok, agentSource)
      toast.success('Đang khởi động lại Workspace Agent phiên bản mới...')
      window.setTimeout(() => void probeLocal(), 1800)
    })
  }

  const needsUpdate = Boolean(localStatus && localStatus.agentVersion !== EXPECTED_LOCAL_AGENT_VERSION)

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(340px,0.95fr)]">
      {/* 1. Local PC 100% UI Control Panel */}
      <section className={card + ' p-5 space-y-4'}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Laptop size={18} className="text-accent-text" />
            <h2 className="font-semibold text-ink">Máy tính hiện tại (100% cấu hình trên UI)</h2>
            {localStatus ? (
              <Badge variant={localStatus.cloud.connected ? 'success' : localStatus.cloud.paired ? 'warning' : 'info'}>
                {localStatus.cloud.connected
                  ? `Đã kết nối · ${localStatus.hostname}`
                  : localStatus.cloud.paired
                    ? 'Đang nối Cloud'
                    : 'Chưa ghép Cloud'}
              </Badge>
            ) : (
              !isMobile && <Badge variant="default">Chưa bật local</Badge>
            )}
            {localStatus && <Badge variant="default">{localStatus.agentVersion}</Badge>}
            {localStatus && (
              <Badge variant={Object.keys(localStatus.cachedSkills ?? {}).length > 0 ? 'success' : 'default'}>
                Skills cache: {Object.keys(localStatus.cachedSkills ?? {}).length}
              </Badge>
            )}
            {localStatus && (localStatus.offlineQueue?.pendingCount ?? 0) > 0 && (
              <Badge variant="warning">
                Chờ đồng bộ: {localStatus.offlineQueue?.pendingCount}
              </Badge>
            )}
          </div>
          {!isMobile && (
            <div className="flex flex-wrap items-center gap-2">
              {localStatus && (localStatus.offlineQueue?.pendingCount ?? 0) > 0 && (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={localBusy}
                  onClick={() =>
                    void withLocal(async (tok) => {
                      const next = await triggerLocalCloudSync(tok)
                      setLocalStatus(next)
                      toast.success(
                        (next.offlineQueue?.pendingCount ?? 0) === 0
                          ? 'Đã đồng bộ toàn bộ hàng đợi local lên Cloud!'
                          : `Còn ${next.offlineQueue?.pendingCount} mục chờ có mạng.`,
                      )
                    })
                  }
                >
                  <RefreshCw size={14} /> Đồng bộ ngay
                </Button>
              )}
              {localStatus && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={localBusy}
                  onClick={() =>
                    void withLocal(async (tok) => {
                      const res = await syncManifestSkillsToLocal(tok, localStatus.cachedSkills, STATIC_SKILLS_MANIFEST)
                      setLocalStatus({ ...localStatus, cachedSkills: res.cachedSkills })
                      toast.success(
                        res.syncedCount > 0
                          ? `Đã đồng bộ ${res.syncedCount} kỹ năng (SKILL.md) vào máy local!`
                          : 'Tất cả kỹ năng đã đồng bộ mới nhất.',
                      )
                    })
                  }
                >
                  <Download size={14} /> Đồng bộ Skills
                </Button>
              )}
              {needsUpdate && (
                <Button size="sm" variant="primary" disabled={localBusy} onClick={() => void handleSelfUpdate()}>
                  <ArrowUpCircle size={14} /> Cập nhật ({EXPECTED_LOCAL_AGENT_VERSION})
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={checkingLocal || localBusy} onClick={() => void probeLocal()}>
                {checkingLocal ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                Kiểm tra lại
              </Button>
            </div>
          )}
        </div>

        {localError && (
          <p className="rounded-lg bg-status-err-soft p-3 text-xs text-status-err">{localError}</p>
        )}

        {isMobile ? (
          <p className="text-sm text-ink-muted">
            Mở FARO trên máy tính (PC/Mac/Linux) để cài đặt Agent, cắm CLI bất kỳ hoặc đăng ký dự án Git bằng giao diện trực quan. Trên điện thoại bạn có thể tạo Run và duyệt A1/A2 bình thường.
          </p>
        ) : !localStatus ? (
          /* State A: Workspace Agent not running on this PC */
          <div className="space-y-4 text-sm">
            <p className="text-ink-muted">
              Cần Node.js 20+ và Git trên máy tính này. Sau khi bật 1 lần duy nhất, mọi thao tác cắm CLI, thêm preset và chọn thư mục dự án đều làm trực tiếp trên web.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {buildAgentProfile && (
                <Button variant="primary" disabled={bootstrapping} onClick={() => void handleBootstrapBuildAgent()}>
                  {bootstrapping ? <Loader2 size={15} className="animate-spin" /> : <Zap size={15} />}
                  Bật tự động qua Local Build Agent (1-click)
                </Button>
              )}
              <Button
                variant={buildAgentProfile ? 'outline' : 'primary'}
                onClick={() =>
                  void downloadOneClickWorkspaceInstaller('win', agentSource).then(() =>
                    toast.success('Đã tải bộ cài Windows — click đúp để cài và tự chạy nền!'),
                  )
                }
              >
                <Download size={15} /> Bộ cài 1-click Windows (.bat)
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  void downloadOneClickWorkspaceInstaller('unix', agentSource).then(() =>
                    toast.success('Đã tải bộ cài macOS / Linux (.sh)!'),
                  )
                }
              >
                <Download size={15} /> macOS / Linux (.sh)
              </Button>
              <a
                href="faro-workspace://start"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line px-3 text-xs font-medium text-ink-body hover:bg-rail"
              >
                <Play size={13} /> Mở Agent đã cài
              </a>
            </div>
            {buildAgentProfile && (
              <p className="flex items-center gap-1.5 text-xs text-status-ok">
                <CheckCircle2 size={14} /> Đã phát hiện Local Build Agent đang chạy sẵn trên máy này ({buildAgentProfile.name}). Bấm nút màu cam để cài tự động không cần tải file!
              </p>
            )}
          </div>
        ) : !localStatus.cloud.paired ? (
          /* State B: Daemon running locally, not yet paired to Cloud */
          <form
            className="flex flex-wrap items-end gap-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              void handlePairOneClick()
            }}
          >
            <label className="min-w-[220px] flex-1 space-y-1 text-xs font-medium text-ink">
              Tên máy hiển thị trên FARO
              <Input
                value={pairAlias}
                maxLength={60}
                onChange={(e) => setPairAlias(e.target.value)}
                placeholder={localStatus.hostname || 'Office PC'}
              />
            </label>
            <Button type="submit" variant="primary" disabled={disabled || localBusy || !pairAlias.trim() || (typeof navigator !== 'undefined' && navigator.onLine === false)}>
              {disabled ? <Loader2 size={15} className="animate-spin" /> : <Zap size={15} />}
              Ghép máy này vào FARO (1-click)
            </Button>
          </form>
        ) : (
          /* State C: Full 100% UI Control Dashboard for this PC */
          <div className="space-y-5">
            {/* CLI Providers */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <Terminal size={15} className="text-accent-text" /> CLI Providers trên máy này
                </h3>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={localBusy}
                  onClick={() => {
                    setEditingProvider(null)
                    setProviderModalOpen(true)
                  }}
                >
                  <Plus size={14} /> Cắm CLI mới
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                {localStatus.providers.map((p) => (
                  <div key={p.id} className="flex flex-col justify-between gap-2 rounded-lg border border-line bg-ground p-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="font-mono text-sm text-ink">{p.id}</strong>
                        <Badge variant={p.ready ? 'success' : 'default'}>
                          {p.ready ? 'Sẵn sàng' : 'Chưa thấy'}
                        </Badge>
                        {!p.supportsWrite && <Badge variant="warning">Chỉ đọc</Badge>}
                      </div>
                      <p className="truncate font-mono text-[11px] text-ink-muted">
                        {p.kind}{p.cmd ? ` · ${p.cmd}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={localBusy || testingId === p.id}
                        onClick={() =>
                          void withLocal(async (tok) => {
                            setTestingId(p.id)
                            try {
                              const res = await testLocalProvider(tok, p.id)
                              if (res.ready) toast.success(`${p.id}: ${res.versionOutput}`)
                              else toast.error(`${p.id}: ${res.versionOutput}`)
                            } finally {
                              setTestingId(null)
                            }
                          })
                        }
                      >
                        {testingId === p.id ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                        Test thử
                      </Button>
                      {p.kind !== 'sim' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingProvider(p)
                            setProviderModalOpen(true)
                          }}
                        >
                          <Pencil size={12} /> Sửa
                        </Button>
                      )}
                      {!p.builtin && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={localBusy}
                          onClick={() =>
                            void withLocal(async (tok) => {
                              const next = await removeLocalProvider(tok, p.id)
                              setLocalStatus(next)
                              toast.success(`Đã xóa CLI ${p.id}`)
                            })
                          }
                        >
                          <Trash2 size={12} />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Test Presets */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <FlaskConical size={15} className="text-accent-text" /> Preset kiểm thử cục bộ
                </h3>
                <Button size="sm" variant="outline" disabled={localBusy} onClick={() => setPresetModalOpen(true)}>
                  <Plus size={14} /> Thêm Preset
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="default">unit (mặc định)</Badge>
                {localStatus.presets.map((pr) => (
                  <div key={pr.id} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-3 py-1">
                    <span className="font-mono font-medium text-ink">{pr.id}</span>
                    <span className="font-mono text-[11px] text-ink-muted">
                      {pr.cmd} {pr.args.join(' ')}
                    </span>
                    <button
                      type="button"
                      aria-label={`Xóa preset ${pr.id}`}
                      className="ml-1 text-ink-muted hover:text-status-err"
                      onClick={() =>
                        void withLocal(async (tok) => {
                          const next = await removeLocalPreset(tok, pr.id)
                          setLocalStatus(next)
                          toast.success(`Đã xóa preset ${pr.id}`)
                        })
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Local Git Bindings */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <FolderGit2 size={15} className="text-accent-text" /> Dự án Git trên máy này
                </h3>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={localBusy}
                  onClick={() => {
                    setEditingBinding(null)
                    setBindModalOpen(true)
                  }}
                >
                  <Plus size={14} /> Đăng ký dự án Git
                </Button>
              </div>
              {localStatus.bindings.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line p-4 text-xs text-ink-muted">
                  Chưa đăng ký dự án nào trên máy này. Bấm &quot;Đăng ký dự án Git&quot; để chọn thư mục trực quan.
                </p>
              ) : (
                <div className="divide-y divide-line rounded-lg border border-line bg-ground">
                  {localStatus.bindings.map((b) => (
                    <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-sm text-ink">{b.alias}</strong>
                          {b.branch && (
                            <Badge variant="info">
                              <GitBranch size={11} className="mr-1 inline" />{b.branch}
                            </Badge>
                          )}
                          {b.isSubmodule && <Badge variant="info">Submodule</Badge>}
                          {!b.isSubmodule && b.hasSubmodules && (
                            <Badge variant="info">
                              Submodules{b.submoduleCount ? `: ${b.submoduleCount}` : ''}
                            </Badge>
                          )}
                          <Badge variant={WORKSPACE_MODE_MAP[resolveWorkspaceMode(b.workspaceMode)].badgeVariant}>
                            {WORKSPACE_MODE_MAP[resolveWorkspaceMode(b.workspaceMode)].shortLabel}
                          </Badge>
                          <Badge variant={b.allowWrite ? 'warning' : 'default'}>
                            {b.allowWrite ? 'Ghi CLI: Bật' : 'Ghi CLI: Tắt'}
                          </Badge>
                          {b.pendingSync && <Badge variant="warning">Chờ đồng bộ Cloud</Badge>}
                          {!b.repoValid && <Badge variant="danger">Đường dẫn lỗi</Badge>}
                          {b.headStale && <Badge variant="warning">HEAD đã đổi</Badge>}
                          {b.dirtyCount > 0 && <Badge variant="warning">{b.dirtyCount} sửa dở</Badge>}
                        </div>
                        <p className="truncate font-mono text-[11px] text-ink-muted">{b.root}</p>
                        <p className="font-mono text-[11px] text-ink-muted">Presets: {b.presets.join(', ')}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <CustomSelect
                          ariaLabel={`Chế độ mặc định cho ${b.alias}`}
                          value={resolveWorkspaceMode(b.workspaceMode)}
                          disabled={localBusy || !b.repoValid}
                          options={WORKSPACE_MODES.map((m) => ({ value: m.id, label: m.shortLabel }))}
                          onChange={(nextMode) =>
                            void withLocal(async (tok) => {
                              const res = await saveLocalBinding(tok, {
                                alias: b.alias,
                                root: b.root,
                                presets: b.presets,
                                allowWrite: b.allowWrite,
                                workspaceMode: nextMode as WorkspaceMode,
                              })
                              setLocalStatus(res.status)
                              toast.success(`Đã đổi chế độ mặc định "${b.alias}" → ${WORKSPACE_MODE_MAP[nextMode as WorkspaceMode].shortLabel}`)
                            })
                          }
                          className="w-32"
                        />
                        <label className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
                          Quyền ghi
                          <Switch
                            checked={b.allowWrite}
                            disabled={localBusy || !b.repoValid}
                            aria-label={`Bật tắt quyền ghi CLI cho ${b.alias}`}
                            onCheckedChange={(checked) =>
                              void withLocal(async (tok) => {
                                const res = await saveLocalBinding(tok, {
                                  alias: b.alias,
                                  root: b.root,
                                  presets: b.presets,
                                  allowWrite: checked,
                                  workspaceMode: resolveWorkspaceMode(b.workspaceMode),
                                })
                                setLocalStatus(res.status)
                                toast.success(checked ? `Đã bật quyền ghi CLI cho ${b.alias}` : `Đã tắt quyền ghi CLI cho ${b.alias}`)
                              })
                            }
                          />
                        </label>
                        {b.headStale && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={localBusy}
                            onClick={() =>
                              void withLocal(async (tok) => {
                                const res = await saveLocalBinding(tok, {
                                  alias: b.alias,
                                  root: b.root,
                                  presets: b.presets,
                                  allowWrite: b.allowWrite,
                                  workspaceMode: resolveWorkspaceMode(b.workspaceMode),
                                })
                                setLocalStatus(res.status)
                                toast.success(`Đã cập nhật HEAD mới cho ${b.alias}`)
                              })
                            }
                          >
                            <RefreshCw size={12} /> Đồng bộ HEAD
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingBinding(b)
                            setBindModalOpen(true)
                          }}
                        >
                          <Pencil size={12} /> Sửa
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={localBusy || disabled}
                          onClick={() =>
                            void submit(async () => {
                              if (!(await confirmDialog(`Gỡ dự án "${b.alias}"?`, 'Xóa liên kết khỏi máy này và Cloud. Repo gốc không bị ảnh hưởng.', 'Gỡ dự án'))) return
                              if (!b.pendingSync) {
                                await runOrQueueWorkspaceMutation({
                                  online: typeof navigator === 'undefined' || navigator.onLine,
                                  action: () => workspaceApi.deleteBinding(b.id),
                                  fallbackOp: {
                                    method: 'POST',
                                    path: `/api/workspace/bindings/${encodeURIComponent(b.id)}/delete`,
                                    body: {},
                                  },
                                })
                              }
                              if (localToken) {
                                const next = await removeLocalBinding(localToken, b.id)
                                setLocalStatus(next)
                              }
                              toast.success(`Đã gỡ dự án ${b.alias}`)
                            })
                          }
                        >
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {(localStatus.worktrees ?? []).length > 0 && (
              <div className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <GitBranch size={15} className="text-accent-text" /> Git Worktrees đang mở trên máy ({localStatus.worktrees?.length})
                </h3>
                <div className="divide-y divide-line rounded-lg border border-line bg-ground">
                  {(localStatus.worktrees ?? []).map((wt) => (
                    <div key={wt.runId} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="font-mono text-ink">{wt.branch}</strong>
                          <Badge variant="default">{wt.alias}</Badge>
                          {!wt.exists && <Badge variant="warning">Đã xóa thư mục</Badge>}
                        </div>
                        <p className="truncate font-mono text-[11px] text-ink-muted">{wt.workDir}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            if (await copyTextToClipboard(`git merge ${wt.branch}`)) {
                              toast.success(`Đã sao chép: git merge ${wt.branch}`)
                            }
                          }}
                        >
                          <Copy size={12} /> Copy merge
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={localBusy}
                          onClick={() =>
                            void withLocal(async (tok) => {
                              if (!(await confirmDialog(`Dọn worktree ${wt.branch}?`, 'Thư mục worktree sẽ bị gỡ khỏi máy (nhánh Git vẫn được giữ để merge sau).', 'Dọn worktree'))) return
                              const next = await removeLocalWorktree(tok, { runId: wt.runId, deleteBranch: false })
                              setLocalStatus(next)
                              toast.success(`Đã dọn worktree ${wt.branch}`)
                            })
                          }
                        >
                          <Trash2 size={12} /> Dọn
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end border-t border-line pt-3">
              <Button
                size="sm"
                variant="outline"
                disabled={localBusy}
                onClick={() =>
                  void withLocal(async (tok) => {
                    if (!(await confirmDialog('Ngắt ghép nối máy local này?', 'Xóa token kết nối cục bộ. Bạn có thể ghép lại 1-click bất cứ lúc nào.', 'Ngắt ghép'))) return
                    const next = await unpairLocalFromCloud(tok)
                    setLocalStatus(next)
                    toast.success('Đã ngắt ghép nối máy local')
                  })
                }
              >
                <Unlink size={13} /> Ngắt ghép máy này
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* 2. Right column: All Paired Machines on Account + Headless CLI */}
      <PairedMachines data={data} disabled={disabled} submit={submit} origin={origin} />

      {/* Modals */}
      <ProviderConfigDialog
        open={providerModalOpen}
        onOpenChange={setProviderModalOpen}
        initial={editingProvider}
        busy={localBusy}
        onSave={async (cfg) => {
          await withLocal(async (tok) => {
            const next = await saveLocalProvider(tok, cfg)
            setLocalStatus(next)
            setProviderModalOpen(false)
            toast.success(`Đã lưu CLI provider "${cfg.id}"`)
          })
        }}
      />
      <PresetConfigDialog
        open={presetModalOpen}
        onOpenChange={setPresetModalOpen}
        busy={localBusy}
        onSave={async (cfg) => {
          await withLocal(async (tok) => {
            const next = await saveLocalPreset(tok, cfg)
            setLocalStatus(next)
            setPresetModalOpen(false)
            toast.success(`Đã lưu preset "${cfg.id}"`)
          })
        }}
      />
      <BindProjectDialog
        open={bindModalOpen}
        onOpenChange={setBindModalOpen}
        initial={editingBinding}
        availablePresets={(localStatus?.presets ?? []).map((p) => p.id)}
        busy={localBusy}
        onBrowse={async (dirPath) => {
          if (!localToken) throw new Error('Chưa kết nối Workspace Agent local.')
          return browseLocalDirs(localToken, dirPath)
        }}
        onPickDir={async (initPath) => {
          if (!localToken) throw new Error('Chưa kết nối Workspace Agent local.')
          return pickLocalDir(localToken, initPath)
        }}
        needsAgentUpdate={needsUpdate}
        onUpdateAgent={handleSelfUpdate}
        onSave={async (payload) => {
          await withLocal(async (tok) => {
            const res = await saveLocalBinding(tok, payload)
            setLocalStatus(res.status)
            setBindModalOpen(false)
            toast.success(
              res.queuedOffline
                ? `Đã lưu dự án "${payload.alias}" cục bộ (chờ đồng bộ Cloud)`
                : `Đã đăng ký dự án "${payload.alias}"`,
            )
          })
        }}
      />
    </div>
  )
}
