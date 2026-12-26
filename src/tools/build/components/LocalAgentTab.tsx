import { useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plus,
  Power,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  Wifi,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import type { Note } from '@/tools/notes/types/note'
import {
  downloadUnixOneClickInstaller,
  downloadWindowsOneClickInstaller,
  getEffectiveProfileForConfig,
  type AgentHealthResponse,
  type BuildMachineProfile,
} from '../localBuildAgentClient'

interface LocalAgentTabProps {
  profiles: BuildMachineProfile[]
  activeProfile: BuildMachineProfile
  agentHealth: AgentHealthResponse | null
  agentEnabled: boolean
  checkingAgent: boolean
  openingAgent: boolean
  agentError: string | null
  buildTemplates: Note[]
  activeNoteId: string
  activeNoteTitle?: string
  cloudPaired?: boolean
  cloudOnline?: boolean
  onCloudPair?: () => Promise<void>
  onCloudRevoke?: () => Promise<void>
  onOpenLocalAgent: () => void
  onDisconnectAgent: () => void
  onSelectProfile: (profileId: string) => void
  onCreateProfile: (name: string, cloneFromActive: boolean) => void
  onCloneProfile: (profile: BuildMachineProfile) => void
  onRenameProfile: (profileId: string, nextName: string) => void
  onDeleteProfile: (profile: BuildMachineProfile) => void
  onExportProfiles: () => void
  onImportProfilesFile: (file: File) => void
  onUpdateActiveProfile: (patch: Partial<Omit<BuildMachineProfile, 'id'>>) => void
  onSelectTemplate: (noteId: string) => void
  onProbeAgent: () => void
}

export default function LocalAgentTab({
  profiles,
  activeProfile,
  agentHealth,
  agentEnabled,
  checkingAgent,
  openingAgent,
  agentError,
  buildTemplates,
  activeNoteId,
  activeNoteTitle,
  cloudPaired = false,
  cloudOnline = false,
  onCloudPair,
  onCloudRevoke,
  onOpenLocalAgent,
  onDisconnectAgent,
  onSelectProfile,
  onCreateProfile,
  onCloneProfile,
  onRenameProfile,
  onDeleteProfile,
  onExportProfiles,
  onImportProfilesFile,
  onUpdateActiveProfile,
  onSelectTemplate,
  onProbeAgent,
}: LocalAgentTabProps) {
  const [creatingProfile, setCreatingProfile] = useState(false)
  const [newProfileName, setNewProfileName] = useState('')
  const [cloneCurrent, setCloneCurrent] = useState(true)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [showToken, setShowToken] = useState(false)
  const [installingOs, setInstallingOs] = useState<'win' | 'unix' | null>(null)
  const [cloudBusy, setCloudBusy] = useState(false)
  const importFileRef = useRef<HTMLInputElement | null>(null)

  const shellOptions = agentHealth?.detectedShells.length
    ? [
        { value: 'auto', label: 'Tự động (ưu tiên Git Bash / Bash)' },
        ...agentHealth.detectedShells.map((s) => ({ value: s.id, label: s.label })),
      ]
    : [
        { value: 'auto', label: 'Tự động (ưu tiên Git Bash / Bash)' },
        { value: 'git-bash', label: 'Git Bash (Windows)' },
        { value: 'powershell', label: 'PowerShell (Windows)' },
        { value: 'wsl', label: 'WSL (Windows)' },
        { value: 'bash', label: 'Bash (macOS/Linux)' },
        { value: 'zsh', label: 'Zsh (macOS/Linux)' },
      ]

  const templateOptions = [
    ...(!buildTemplates.some((t) => t.id === activeNoteId)
      ? [{ value: activeNoteId, label: activeNoteTitle || `Template (${activeNoteId.slice(0, 8)})` }]
      : []),
    ...buildTemplates.map((t) => ({ value: t.id, label: t.title || 'Untitled Template' })),
  ]

  async function handleDownloadInstaller(osType: 'win' | 'unix') {
    setInstallingOs(osType)
    try {
      if (osType === 'win') {
        await downloadWindowsOneClickInstaller()
        toast.success('Đã tải install-tool-build-agent.bat — chạy 1 lần duy nhất!')
      } else {
        await downloadUnixOneClickInstaller()
        toast.success('Đã tải install-tool-build-agent.sh — chạy 1 lần duy nhất!')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo bộ cài')
    } finally {
      setInstallingOs(null)
    }
  }

  function handleSubmitCreate(e: React.FormEvent) {
    e.preventDefault()
    const clean = newProfileName.trim()
    if (!clean) {
      toast.error('Nhập tên profile (vd: Máy công ty, PC nhà)')
      return
    }
    onCreateProfile(clean, cloneCurrent)
    setNewProfileName('')
    setCreatingProfile(false)
  }

  function handleCommitRename(profileId: string) {
    const clean = renameDraft.trim()
    setRenamingId(null)
    if (clean) onRenameProfile(profileId, clean)
  }

  return (
    <section className="space-y-5">
      {/* Hero: 1-Click Open & Auto-Connect */}
      <div className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/10 via-canvas-card to-canvas-card p-5 shadow-sm dark:from-primary/15 dark:via-dark-elevated dark:to-dark-elevated">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                <Zap size={12} /> Không cần copy-paste Token
              </span>
              {agentHealth && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 size={12} />
                  {agentHealth.hostname} ({agentHealth.platform}) · {agentHealth.defaultShell}
                </span>
              )}
            </div>
            <h2 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">
              Mở Terminal Local chỉ với 1 click
            </h2>
            <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">
              Cài file <code className="rounded bg-primary/10 px-1 text-primary">.bat</code> <strong>1 lần duy nhất</strong> (không cần quyền Admin) để đăng ký giao thức <code className="rounded bg-primary/10 px-1 text-primary">toolnote-agent://</code> và tự chạy ẩn cùng Windows. Khi PC đã kết nối, hệ thống <strong>tự động ghép nối Cloud</strong> để điện thoại đăng nhập cùng account thao tác ngay.
            </p>
            {agentHealth && !/^([2-9]|\d{2,})\./.test((agentHealth.version || '').trim()) && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                Agent hiện tại là <strong>v{agentHealth.version || '?'}</strong> (cũ). Hãy tải và chạy lại <strong>Cài 1-click Windows (.bat)</strong> / <strong>macOS-Linux (.sh)</strong> để lên <strong>v2.1.0</strong> và bật điều khiển từ điện thoại.
              </p>
            )}
            {agentHealth?.cloudError && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                Cloud Relay: {agentHealth.cloudError}
              </p>
            )}
            {agentError && !agentHealth && (
              <p className="text-xs font-medium text-error">{agentError}</p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={openingAgent || checkingAgent}
              onClick={onOpenLocalAgent}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-white shadow-md transition hover:bg-primary-hover active:scale-95 disabled:opacity-55"
            >
              {openingAgent || checkingAgent ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <TerminalIcon size={15} />
              )}
              <span>
                {agentHealth
                  ? 'Đã kết nối · Kiểm tra lại'
                  : agentEnabled
                    ? 'Mở & Kết nối Terminal'
                    : 'Bật lại kết nối Terminal'}
              </span>
            </button>
            {(agentHealth || agentEnabled) && (
              <button
                type="button"
                onClick={onDisconnectAgent}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs font-semibold text-red-600 transition hover:bg-red-600 hover:text-white dark:text-red-300"
                title="Ngắt kết nối Terminal Build & tắt tự động kết nối"
              >
                <Power size={14} />
                <span>Tắt kết nối</span>
              </button>
            )}
            {onCloudPair && (
              <button
                type="button"
                disabled={cloudBusy || !agentHealth}
                onClick={async () => {
                  setCloudBusy(true)
                  try {
                    await onCloudPair()
                  } finally {
                    setCloudBusy(false)
                  }
                }}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition disabled:opacity-50',
                  cloudOnline
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-sky-500/40 bg-sky-500/10 text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300',
                )}
                title="Ghép nối PC này lên Cloud Relay v2.0 để điều khiển Build từ Android"
              >
                {cloudBusy ? <Loader2 size={14} className="animate-spin" /> : <Wifi size={14} />}
                <span>{cloudOnline ? 'Cloud Online · Ghép lại' : 'Ghép nối Cloud (Android)'}</span>
              </button>
            )}
            {cloudPaired && onCloudRevoke && (
              <button
                type="button"
                disabled={cloudBusy}
                onClick={async () => {
                  setCloudBusy(true)
                  try {
                    await onCloudRevoke()
                  } finally {
                    setCloudBusy(false)
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-600 hover:text-white disabled:opacity-50 dark:text-amber-200"
                title="Thu hồi machine token & ngắt kết nối PC khỏi Cloud Relay"
              >
                <Power size={13} />
                <span>Thu hồi token</span>
              </button>
            )}
            <button
              type="button"
              disabled={installingOs !== null}
              onClick={() => void handleDownloadInstaller('win')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-canvas px-3.5 py-2.5 text-xs font-semibold text-primary transition hover:bg-primary/10 disabled:opacity-50 dark:bg-dark"
            >
              {installingOs === 'win' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>Cài 1-click Windows (.bat)</span>
            </button>
            <button
              type="button"
              disabled={installingOs !== null}
              onClick={() => void handleDownloadInstaller('unix')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-2.5 text-xs font-semibold text-ink-body transition hover:border-primary/40 hover:text-primary disabled:opacity-50 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              {installingOs === 'unix' ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              <span>macOS / Linux (.sh)</span>
            </button>
          </div>
        </div>
      </div>

      {/* Multi-Machine Profile Manager */}
      <div className="rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 dark:border-gray-800/80 dark:bg-dark-elevated/85">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-sans text-base font-semibold text-ink dark:text-gray-100">
              Profiles máy / Đường dẫn ({profiles.length})
            </h2>
            <p className="text-xs text-ink-muted">
              Mỗi máy/workspace giữ riêng <code className="rounded bg-primary/10 px-1 text-primary">workspaceRoot</code>, đường dẫn từng service và shell. Xuất JSON tự lược bỏ Token.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={importFileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) onImportProfilesFile(file)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <Upload size={13} /> Nhập JSON
            </button>
            <button
              type="button"
              onClick={onExportProfiles}
              className="inline-flex items-center gap-1 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <Download size={13} /> Xuất JSON
            </button>
            <button
              type="button"
              onClick={() => {
                setCreatingProfile(true)
                setNewProfileName('')
              }}
              className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover"
            >
              <Plus size={13} /> Thêm profile
            </button>
          </div>
        </div>

        {creatingProfile && (
          <form
            onSubmit={handleSubmitCreate}
            className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 dark:bg-primary/10"
          >
            <input
              type="text"
              autoFocus
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              placeholder="Tên profile mới (vd: Máy nhà, Linux Server)"
              className="min-w-[200px] flex-1 rounded-xl border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-body dark:text-gray-300">
              <input
                type="checkbox"
                checked={cloneCurrent}
                onChange={(e) => setCloneCurrent(e.target.checked)}
                className="rounded border-hairline text-primary focus:ring-primary"
              />
              Nhân bản từ &quot;{activeProfile.name}&quot;
            </label>
            <button
              type="submit"
              className="rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover"
            >
              Tạo
            </button>
            <button
              type="button"
              onClick={() => setCreatingProfile(false)}
              className="rounded-xl border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink-muted dark:border-gray-700 dark:bg-dark"
            >
              Huỷ
            </button>
          </form>
        )}

        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {profiles.map((p) => {
            const isActive = p.id === activeProfile.id
            const eff = getEffectiveProfileForConfig(p, activeNoteId)
            const overrideCount = Object.keys(eff.pathOverrides).length
            const boundConfigsCount = Object.keys(p.configBindings ?? {}).length
            return (
              <div
                key={p.id}
                className={cn(
                  'flex flex-col gap-2 rounded-xl border p-3.5 transition',
                  isActive
                    ? 'border-primary bg-primary/5 shadow-sm dark:bg-primary/10'
                    : 'border-hairline bg-canvas dark:border-gray-800 dark:bg-dark',
                )}
              >
                <div className="min-w-0">
                  {renamingId === p.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        handleCommitRename(p.id)
                      }}
                      className="flex items-center gap-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setRenamingId(null)
                        }}
                        className="min-w-0 flex-1 rounded-md border border-primary/50 bg-canvas px-1.5 py-0.5 text-xs font-semibold text-ink outline-none dark:bg-dark-elevated dark:text-gray-100"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-white"
                      >
                        OK
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-ink dark:text-gray-100">{p.name}</span>
                      {isActive && (
                        <span className="rounded-full bg-primary px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                          Đang dùng
                        </span>
                      )}
                    </div>
                  )}
                  {(p.hostname || p.platform) && (
                    <p className="mt-0.5 font-mono text-[10px] text-ink-muted">
                      {[p.hostname, p.platform].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>

                <div className="space-y-1 text-[11px] text-ink-muted">
                  <p className="truncate font-mono" title={eff.workspaceRoot}>
                    Root: <span className="text-ink dark:text-gray-200">{eff.workspaceRoot || '(chưa đặt)'}</span>
                  </p>
                  <p>
                    Shell: <code className="font-mono text-ink dark:text-gray-200">{p.shell}</code> · {overrideCount} override · Tối đa {p.maxConcurrentRuns} terminal
                    {boundConfigsCount > 0 && ` · ${boundConfigsCount} cấu hình`}
                  </p>
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-hairline/50 pt-2 dark:border-gray-800">
                  {!isActive && (
                    <button
                      type="button"
                      onClick={() => onSelectProfile(p.id)}
                      className="rounded-lg bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary hover:text-white"
                    >
                      Chọn
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onCloneProfile(p)}
                    className="rounded-lg border border-hairline px-2 py-1 text-[11px] text-ink-muted hover:text-primary dark:border-gray-700"
                    title="Nhân bản profile"
                  >
                    <Copy size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRenameDraft(p.name)
                      setRenamingId(p.id)
                    }}
                    className="rounded-lg border border-hairline px-2 py-1 text-[11px] text-ink-muted hover:text-primary dark:border-gray-700"
                    title="Đổi tên"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    type="button"
                    disabled={profiles.length <= 1}
                    onClick={() => onDeleteProfile(p)}
                    className="rounded-lg border border-hairline px-2 py-1 text-[11px] text-ink-muted hover:text-error disabled:opacity-35 dark:border-gray-700"
                    title="Xoá profile"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Shell & Quick Preferences */}
      <div className="grid gap-4 rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 sm:grid-cols-2 dark:border-gray-800/80 dark:bg-dark-elevated/85">
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Shell thực thi ({activeProfile.name})
          </label>
          <CustomSelect
            value={activeProfile.shell}
            options={shellOptions}
            onChange={(val) => onUpdateActiveProfile({ shell: val })}
            className="w-full"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Build Template mặc định
          </label>
          <CustomSelect
            value={activeNoteId}
            options={templateOptions}
            onChange={onSelectTemplate}
            className="w-full"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Số terminal tối đa chạy cùng lúc ({activeProfile.name})
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <CustomSelect
              value={String(activeProfile.maxConcurrentRuns)}
              options={[
                { value: '1', label: '1 terminal (chạy tuần tự hoàn toàn)' },
                { value: '2', label: '2 terminal (mặc định, cân bằng)' },
                { value: '3', label: '3 terminal' },
                { value: '4', label: '4 terminal' },
                { value: '5', label: '5 terminal' },
                { value: '6', label: '6 terminal' },
                { value: '8', label: '8 terminal' },
              ]}
              onChange={(val) =>
                onUpdateActiveProfile({ maxConcurrentRuns: Number.parseInt(val, 10) || 2 })
              }
              className="min-w-[240px]"
            />
            <span className="text-[11px] text-ink-muted">
              Click vượt giới hạn sẽ tự xếp hàng chờ tuần tự, không gây lag máy.
            </span>
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-body sm:col-span-2 dark:text-gray-300">
          <input
            type="checkbox"
            checked={activeProfile.buildkitPlain}
            onChange={(e) => onUpdateActiveProfile({ buildkitPlain: e.target.checked })}
            className="rounded border-hairline text-primary focus:ring-primary"
          />
          <span>
            Bật <code className="rounded bg-primary/10 px-1 text-primary">BUILDKIT_PROGRESS=plain</code> để log Docker BuildKit hiển thị rõ từng bước
          </span>
        </label>
      </div>

      {/* Collapsible Advanced Settings (Manual URL / Token / CLI) */}
      <div className="overflow-hidden rounded-2xl border border-hairline/80 bg-canvas-card/75 dark:border-gray-800/80 dark:bg-dark-elevated/75">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left transition hover:bg-canvas-soft/50 dark:hover:bg-dark/40"
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Cấu hình nâng cao (Port / Token thủ công / Chạy tay CLI)
          </span>
          {advancedOpen ? <ChevronUp size={15} className="text-ink-muted" /> : <ChevronDown size={15} className="text-ink-muted" />}
        </button>

        {advancedOpen && (
          <div className="space-y-4 border-t border-hairline p-5 dark:border-gray-800">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Agent URL
                </label>
                <input
                  type="text"
                  value={activeProfile.agentUrl}
                  onChange={(e) => onUpdateActiveProfile({ agentUrl: e.target.value })}
                  className="w-full rounded-xl border border-hairline bg-canvas px-3 py-2 font-mono text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Pairing Token (tự điền khi auto-pair)
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="flex min-w-0 flex-1 items-center rounded-xl border border-hairline bg-canvas px-2.5 focus-within:border-primary dark:border-gray-700 dark:bg-dark">
                    <input
                      type={showToken ? 'text' : 'password'}
                      value={activeProfile.token}
                      onChange={(e) => onUpdateActiveProfile({ token: e.target.value.trim() })}
                      placeholder="Tự động điền khi kết nối..."
                      className="min-w-0 flex-1 bg-transparent py-2 font-mono text-xs text-ink outline-none dark:text-gray-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowToken((v) => !v)}
                      className="p-1 text-ink-muted hover:text-ink dark:hover:text-gray-200"
                    >
                      {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const text = (await navigator.clipboard.readText()).trim()
                        if (text) {
                          onUpdateActiveProfile({ token: text })
                          toast.success('Đã dán Token!')
                        }
                      } catch {
                        toast.error('Không đọc được clipboard')
                      }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-hairline bg-canvas-soft px-3 py-2 text-xs font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    <ClipboardPaste size={13} /> Dán
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={checkingAgent}
                onClick={onProbeAgent}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {checkingAgent ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} />}
                <span>Kiểm tra kết nối</span>
              </button>
              <a
                href="/tool-build-agent.mjs"
                download="tool-build-agent.mjs"
                className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-2 text-xs font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <Download size={13} /> Tải file .mjs gốc
              </a>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText('npm.cmd run build-agent')
                    toast.success('Đã copy lệnh!')
                  } catch {
                    toast.error('Không copy được')
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-2 text-xs font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                <Copy size={13} /> Copy <code className="font-mono">npm.cmd run build-agent</code>
              </button>
            </div>
            <p className="text-[11px] text-ink-muted">
              Domain riêng ngoài Cloudflare Pages / Firebase: thêm cờ <code className="rounded bg-primary/10 px-1 text-primary">--origin https://domain</code>. Muốn tắt auto-pair: thêm <code className="rounded bg-primary/10 px-1 text-primary">--strict-pair</code>.
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
