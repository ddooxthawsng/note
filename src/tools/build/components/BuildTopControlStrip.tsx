import { memo, useState } from 'react'
import {
  Columns2,
  FolderSearch,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  Pencil,
  Plus,
  Rocket,
  Rows2,
  ScanSearch,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { VersionBumpStrategy } from '../buildNoteParser'
import type { BuildMachineProfile } from '../localBuildAgentClient'
import type { OnlinePcAgent } from '../buildApiClient'
import type { BuildCardColumns } from '../buildRunHelpers'

export type { BuildCardColumns }
export type BuildLayoutMode = 'vertical' | 'horizontal'
export type BuildCardDensity = 'compact' | 'full'

interface BuildTopControlStripProps {
  profiles: BuildMachineProfile[]
  activeProfile: BuildMachineProfile
  onlineAgents: OnlinePcAgent[]
  selectedRemoteProfileId: string | null
  localAgentConnected: boolean
  isMobileMode: boolean
  workspaceRoot: string
  pathStatuses: Record<string, { fullPath: string; exists: boolean }>
  checkingPaths: boolean
  aiDetectingPaths?: boolean
  autoDeployK8s: boolean
  k8sScanning?: boolean
  k8sDiffCount: number
  hasUnpinnedK8sEnv: boolean
  setupCount: number
  layoutMode: BuildLayoutMode
  cardDensity: BuildCardDensity
  cardColumns: BuildCardColumns
  versionStrategy: VersionBumpStrategy
  maxConcurrentRuns: number
  creatingProfile: boolean
  newProfileName: string
  cloneCurrentProfile: boolean
  renamingProfileId: string | null
  renameProfileDraft: string
  onSelectProfile: (profileId: string) => void
  onOpenPcPicker: () => void
  onChangeWorkspaceRoot: (nextRoot: string) => void
  onCheckPaths: () => void
  onAiDetectPaths?: () => void
  onToggleAutoDeployK8s: (checked: boolean) => void
  onOpenK8sDrawer: () => void
  onOpenSetupDrawer: () => void
  onChangeLayoutMode: (mode: BuildLayoutMode) => void
  onChangeCardDensity: (density: BuildCardDensity) => void
  onChangeCardColumns: (cols: BuildCardColumns) => void
  onOpenAgentSettings?: () => void
  onChangeVersionStrategy: (strategy: VersionBumpStrategy) => void
  onChangeMaxConcurrentRuns: (nextMax: number) => void
  onToggleCreatingProfile: () => void
  onChangeNewProfileName: (value: string) => void
  onChangeCloneCurrentProfile: (checked: boolean) => void
  onSubmitCreateProfile: (e: React.FormEvent) => void
  onCancelCreateProfile: () => void
  onStartRenameProfile: (profile: BuildMachineProfile) => void
  onChangeRenameProfileDraft: (value: string) => void
  onSubmitRenameProfile: (e: React.FormEvent) => void
  onCancelRenameProfile: () => void
  onDeleteProfile: (profile: BuildMachineProfile) => void
}

function BuildTopControlStripInner(props: BuildTopControlStripProps) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const pathEntries = Object.values(props.pathStatuses)
  const pathOkCount = pathEntries.filter((r) => r.exists).length
  const onlineIds = new Set(props.onlineAgents.map((a) => a.profileId))
  const selectedRemote = props.selectedRemoteProfileId
    ? props.onlineAgents.find((a) => a.profileId === props.selectedRemoteProfileId) ?? null
    : null
  const isTargetOnline = Boolean(selectedRemote || props.localAgentConnected)

  const profileOptions = props.profiles.map((p) => {
    const online = onlineIds.has(p.id)
    const suffix = online ? ' ● Online' : p.hostname ? ` (${p.hostname})` : ''
    return { value: p.id, label: `${p.name}${suffix}` }
  })

  return (
    <section className="relative rounded-xl border border-hairline/80 bg-canvas-card/90 px-2.5 py-2 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/90">
      <div className="flex flex-wrap items-center gap-2">
        {/* PC / Profile Selector (neutral + emerald/amber semantic dot) */}
        <div className="flex min-w-0 items-center gap-1.5">
          {props.isMobileMode ? (
            <button
              type="button"
              onClick={props.onOpenPcPicker}
              className={cn(
                'inline-flex h-9 items-center gap-1.5 rounded-lg border bg-canvas px-2.5 text-xs font-medium text-ink transition hover:border-primary/40 dark:bg-dark dark:text-gray-100',
                isTargetOnline ? 'border-emerald-500/40' : 'border-hairline dark:border-gray-700',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 shrink-0 rounded-full',
                  isTargetOnline ? 'bg-emerald-500' : 'bg-amber-500',
                )}
              />
              <Monitor size={13} className="shrink-0 text-ink-muted" />
              <span className="max-w-[140px] truncate">
                {selectedRemote
                  ? selectedRemote.machineName
                  : props.onlineAgents.length > 0
                    ? `Chọn PC (${props.onlineAgents.length} online)`
                    : 'Chưa có PC online'}
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <div className="relative flex items-center">
                <span
                  className={cn(
                    'pointer-events-none ml-2 mr-1 h-1.5 w-1.5 shrink-0 rounded-full',
                    isTargetOnline ? 'bg-emerald-500' : 'bg-amber-500',
                  )}
                  title={isTargetOnline ? 'Agent đang sẵn sàng' : 'Chưa kết nối Agent'}
                />
                <CustomSelect
                  size="sm"
                  ariaLabel="Chọn profile máy"
                  value={props.activeProfile.id}
                  options={profileOptions}
                  onChange={props.onSelectProfile}
                  className="min-w-[155px] max-w-[220px]"
                />
              </div>
              {props.onlineAgents.length > 0 && (
                <button
                  type="button"
                  onClick={props.onOpenPcPicker}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-lg border bg-canvas px-2 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:bg-dark dark:text-gray-200',
                    selectedRemote ? 'border-emerald-500/40' : 'border-hairline dark:border-gray-700',
                  )}
                  title="Chọn PC đang online để build từ xa"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <Wifi size={11} className="text-ink-muted" />
                  <span className="hidden xl:inline">
                    {selectedRemote ? selectedRemote.machineName : `${props.onlineAgents.length} online`}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Inline Workspace Root (hidden on narrow mobile, editable in Settings popover) */}
        <div className="hidden min-w-[180px] flex-1 items-center gap-1 md:flex">
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Root:
          </span>
          <input
            type="text"
            value={props.workspaceRoot}
            onChange={(e) => props.onChangeWorkspaceRoot(e.target.value)}
            placeholder="C:\Work\a1-factory"
            className="h-8 min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2 font-mono text-[11px] text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />
          <button
            type="button"
            onClick={props.onCheckPaths}
            disabled={props.checkingPaths || !isTargetOnline}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            title="Kiểm tra thư mục dự án"
          >
            <FolderSearch size={12} className={cn(props.checkingPaths && 'animate-pulse')} />
            {pathEntries.length > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink-body dark:text-gray-200">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    pathOkCount === pathEntries.length ? 'bg-emerald-500' : 'bg-amber-500',
                  )}
                />
                {pathOkCount}/{pathEntries.length}
              </span>
            )}
          </button>
          {props.onAiDetectPaths && (
            <button
              type="button"
              onClick={props.onAiDetectPaths}
              disabled={props.aiDetectingPaths || !isTargetOnline || !props.workspaceRoot.trim()}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              title="Dùng AI quét Workspace Root và tự xác định đường dẫn từng service"
            >
              {props.aiDetectingPaths ? (
                <Loader2 size={12} className="animate-spin text-ink-muted" />
              ) : (
                <Sparkles size={12} className="text-ink-muted" />
              )}
              <span className="hidden lg:inline">AI Path</span>
            </button>
          )}
        </div>

        {/* Auto-Deploy K8s calm neutral pill */}
        <label
          className={cn(
            'inline-flex h-8 cursor-pointer select-none items-center gap-1.5 rounded-lg border bg-canvas px-2.5 text-[11px] font-medium transition focus-within:ring-2 focus-within:ring-primary/40 dark:bg-dark',
            props.autoDeployK8s
              ? 'border-emerald-500/45 text-ink dark:text-gray-100'
              : 'border-hairline text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:text-gray-200',
          )}
          title="Tự động đẩy image lên K8s ngay sau khi build & push thành công (bỏ qua nếu ver đã đồng bộ)"
        >
          <input
            type="checkbox"
            checked={props.autoDeployK8s}
            onChange={(e) => props.onToggleAutoDeployK8s(e.target.checked)}
            className="sr-only"
          />
          <span
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full transition',
              props.autoDeployK8s ? 'bg-emerald-500' : 'bg-ink-muted/40',
            )}
          />
          <Rocket size={12} className={props.autoDeployK8s ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink-muted'} />
          <span className="whitespace-nowrap">Tự đẩy K8s</span>
        </label>

        {/* Drawer Buttons: K8s & Setup */}
        <button
          type="button"
          onClick={props.onOpenK8sDrawer}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          title={props.k8sScanning ? 'Đang tự động quét lại K8s...' : 'Mở Drawer cấu hình & đối chiếu K8s / YAML'}
        >
          {props.k8sScanning ? (
            <Loader2 size={12} className="animate-spin text-ink-muted" />
          ) : (
            <ScanSearch size={12} className="text-ink-muted" />
          )}
          <span>K8s</span>
          {props.k8sDiffCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-ink dark:text-gray-100">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              {props.k8sDiffCount}
            </span>
          ) : props.hasUnpinnedK8sEnv ? (
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          ) : null}
        </button>

        {props.setupCount > 0 && (
          <button
            type="button"
            onClick={props.onOpenSetupDrawer}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            title="Mở danh sách lệnh chuẩn bị / setup"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
            <ShieldCheck size={12} className="text-ink-muted" />
            <span className="hidden sm:inline">Chuẩn bị ({props.setupCount})</span>
          </button>
        )}

        {/* Settings & Display Popover */}
        <div className="ml-auto flex items-center">
          <Popover open={settingsOpen} onOpenChange={setSettingsOpen} modal={false}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Cài đặt & hiển thị"
                title="Cài đặt & hiển thị"
                className={cn(
                  'inline-flex h-8 w-8 items-center justify-center rounded-lg border bg-canvas transition dark:bg-dark',
                  settingsOpen
                    ? 'border-primary/50 text-ink dark:text-gray-100'
                    : 'border-hairline text-ink-muted hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:hover:text-gray-100',
                )}
              >
                <Settings size={14} />
              </button>
            </PopoverTrigger>

            <PopoverContent
              align="end"
              sideOffset={6}
              className="w-[min(92vw,340px)] space-y-3.5 p-3.5"
            >
              <div className="flex items-center justify-between border-b border-hairline/70 pb-2 dark:border-gray-800">
                <span className="text-xs font-semibold text-ink dark:text-gray-100">
                  Cài đặt &amp; hiển thị
                </span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Đóng cài đặt"
                  className="rounded p-0.5 text-ink-muted hover:text-ink dark:hover:text-gray-100"
                >
                  <X size={13} />
                </button>
              </div>

              {/* Display toggles: Card Density, Columns & Split Layout */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-ink-body dark:text-gray-300">
                    Số card / dòng
                  </span>
                  <div
                    className="inline-flex h-8 items-center rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark"
                    title="Số card service hiển thị trên 1 dòng"
                  >
                    {([1, 2, 3, 4, 5] as const).map((cols) => (
                      <button
                        key={cols}
                        type="button"
                        onClick={() => props.onChangeCardColumns(cols)}
                        className={cn(
                          'inline-flex h-7 w-7 items-center justify-center rounded-md text-[11px] font-semibold transition',
                          props.cardColumns === cols
                            ? 'border border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100'
                            : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                        )}
                      >
                        {cols}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-ink-body dark:text-gray-300">
                    Mật độ card
                  </span>
                  <div
                    className="inline-flex h-8 items-center rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark"
                    title="Chế độ hiển thị Service Card"
                  >
                    <button
                      type="button"
                      onClick={() => props.onChangeCardDensity('compact')}
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition',
                        props.cardDensity === 'compact'
                          ? 'border border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100'
                          : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                      )}
                    >
                      <List size={12} />
                      <span>Gọn</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onChangeCardDensity('full')}
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition',
                        props.cardDensity === 'full'
                          ? 'border border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100'
                          : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                      )}
                    >
                      <LayoutGrid size={12} />
                      <span>Đầy đủ</span>
                    </button>
                  </div>
                </div>

                <div className="hidden items-center justify-between gap-2 lg:flex">
                  <span className="text-[11px] font-medium text-ink-body dark:text-gray-300">
                    Bố cục terminal
                  </span>
                  <div
                    className="inline-flex h-8 items-center rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark"
                    title="Bố cục Service Cards & Terminal"
                  >
                    <button
                      type="button"
                      onClick={() => props.onChangeLayoutMode('vertical')}
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition',
                        props.layoutMode === 'vertical'
                          ? 'border border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100'
                          : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                      )}
                    >
                      <Rows2 size={12} />
                      <span>Dọc</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onChangeLayoutMode('horizontal')}
                      className={cn(
                        'inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] font-medium transition',
                        props.layoutMode === 'horizontal'
                          ? 'border border-hairline/80 bg-canvas-card text-ink shadow-sm dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100'
                          : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                      )}
                    >
                      <Columns2 size={12} />
                      <span>Luôn hiện bên phải</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Mobile Workspace Root & AI Path */}
              <div className="space-y-1.5 border-t border-hairline/70 pt-3 md:hidden dark:border-gray-800">
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Workspace Root
                </label>
                <input
                  type="text"
                  value={props.workspaceRoot}
                  onChange={(e) => props.onChangeWorkspaceRoot(e.target.value)}
                  placeholder="C:\Work\a1-factory"
                  className="w-full rounded-lg border border-hairline bg-canvas px-2 py-1.5 font-mono text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                />
                {props.onAiDetectPaths && (
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false)
                      props.onAiDetectPaths?.()
                    }}
                    disabled={props.aiDetectingPaths || !isTargetOnline || !props.workspaceRoot.trim()}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-ink disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    {props.aiDetectingPaths ? (
                      <Loader2 size={12} className="animate-spin text-ink-muted" />
                    ) : (
                      <Sparkles size={12} className="text-ink-muted" />
                    )}
                    <span>AI tự tìm Path</span>
                  </button>
                )}
              </div>

              {/* Profile CRUD */}
              <div className="space-y-2 border-t border-hairline/70 pt-3 dark:border-gray-800">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Quản lý Profile máy
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={props.onToggleCreatingProfile}
                      className="inline-flex h-6 items-center gap-0.5 rounded-md border border-hairline bg-canvas px-1.5 text-[10px] font-medium text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                    >
                      <Plus size={10} /> Mới
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onStartRenameProfile(props.activeProfile)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-hairline bg-canvas text-ink-muted hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark"
                      title="Đổi tên profile"
                    >
                      <Pencil size={10} />
                    </button>
                    <button
                      type="button"
                      disabled={props.profiles.length <= 1}
                      onClick={() => {
                        setSettingsOpen(false)
                        props.onDeleteProfile(props.activeProfile)
                      }}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-hairline bg-canvas text-ink-muted hover:border-error/50 hover:text-error disabled:opacity-40 dark:border-gray-700 dark:bg-dark"
                      title="Xoá profile"
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                </div>

                {props.renamingProfileId === props.activeProfile.id && (
                  <form onSubmit={props.onSubmitRenameProfile} className="flex items-center gap-1">
                    <input
                      type="text"
                      autoFocus
                      value={props.renameProfileDraft}
                      onChange={(e) => props.onChangeRenameProfileDraft(e.target.value)}
                      className="h-7 min-w-0 flex-1 rounded-lg border border-primary/50 bg-canvas px-2 text-xs outline-none dark:bg-dark dark:text-gray-100"
                    />
                    <button type="submit" className="rounded-md bg-primary px-2 py-1 text-[10px] font-semibold text-white hover:bg-primary-hover">
                      Lưu
                    </button>
                    <button
                      type="button"
                      onClick={props.onCancelRenameProfile}
                      className="rounded p-1 text-ink-muted hover:text-ink"
                    >
                      <X size={12} />
                    </button>
                  </form>
                )}

                {props.creatingProfile && (
                  <form onSubmit={props.onSubmitCreateProfile} className="space-y-1.5 rounded-lg border border-hairline bg-canvas p-2 dark:border-gray-700 dark:bg-dark">
                    <input
                      type="text"
                      autoFocus
                      value={props.newProfileName}
                      onChange={(e) => props.onChangeNewProfileName(e.target.value)}
                      placeholder="Tên profile (vd: PC Nhà)"
                      className="w-full rounded border border-hairline bg-canvas-card px-2 py-1 text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                    <label className="flex items-center gap-1.5 text-[10px] text-ink-body dark:text-gray-300">
                      <input
                        type="checkbox"
                        checked={props.cloneCurrentProfile}
                        onChange={(e) => props.onChangeCloneCurrentProfile(e.target.checked)}
                      />
                      Nhân bản từ &quot;{props.activeProfile.name}&quot;
                    </label>
                    <div className="flex justify-end gap-1">
                      <button
                        type="button"
                        onClick={props.onCancelCreateProfile}
                        className="rounded border border-hairline px-2 py-0.5 text-[10px] text-ink-muted hover:text-ink dark:border-gray-700"
                      >
                        Huỷ
                      </button>
                      <button type="submit" className="rounded bg-primary px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-primary-hover">
                        Tạo
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Strategy & Concurrency Selects */}
              <div className="space-y-2.5 border-t border-hairline/70 pt-3 dark:border-gray-800">
                <div className="space-y-1">
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Quy tắc nâng version
                  </label>
                  <CustomSelect
                    size="sm"
                    ariaLabel="Quy tắc nâng version"
                    value={props.versionStrategy}
                    onChange={(v) =>
                      props.onChangeVersionStrategy(
                        v === 'build-then-bump' ? 'build-then-bump' : 'bump-then-build',
                      )
                    }
                    options={[
                      { value: 'bump-then-build', label: 'Nâng +1 rồi build (lưu ver vừa build)' },
                      { value: 'build-then-bump', label: 'Build ver hiện tại rồi +1 lần sau' },
                    ]}
                    className="w-full"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Terminal chạy cùng lúc
                  </label>
                  <CustomSelect
                    size="sm"
                    ariaLabel="Số terminal tối đa chạy cùng lúc"
                    value={String(props.maxConcurrentRuns)}
                    onChange={(v) => props.onChangeMaxConcurrentRuns(Number.parseInt(v, 10) || 2)}
                    options={[
                      { value: '1', label: '1 (Tuần tự)' },
                      { value: '2', label: '2 (Mặc định)' },
                      { value: '3', label: '3 terminal' },
                      { value: '4', label: '4 terminal' },
                      { value: '5', label: '5 terminal' },
                      { value: '6', label: '6 terminal' },
                      { value: '8', label: '8 terminal' },
                    ]}
                    className="w-full"
                  />
                </div>
              </div>

              {props.onOpenAgentSettings && (
                <div className="border-t border-hairline/70 pt-2.5 dark:border-gray-800">
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsOpen(false)
                      props.onOpenAgentSettings?.()
                    }}
                    className="inline-flex w-full items-center justify-center rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-[11px] font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    Cài đặt Local Agent &amp; Profiles →
                  </button>
                </div>
              )}
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </section>
  )
}

const BuildTopControlStrip = memo(BuildTopControlStripInner)
export default BuildTopControlStrip
