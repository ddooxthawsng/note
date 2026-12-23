import { memo } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Copy,
  FileEdit,
  FolderSearch,
  Monitor,
  Pencil,
  Play,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import type { Note } from '@/tools/notes/types/note'
import { maskSecretCommand, type VersionBumpStrategy } from '../buildNoteParser'
import {
  interpolateCommandVars,
  isVisibleOnHome,
  type BuildTemplateSchema,
  type TemplateProject,
} from '../buildTemplateSchema'
import { resolveTargetCwd, type BuildMachineProfile } from '../localBuildAgentClient'

interface BuildDeploySidebarProps {
  note: Note
  schema: BuildTemplateSchema
  isStructured: boolean
  isReadOnlyPublic: boolean
  canEditNote: boolean
  profiles: BuildMachineProfile[]
  activeProfile: BuildMachineProfile
  profileSelectOptions: Array<{ value: string; label: string }>
  creatingProfile: boolean
  newProfileName: string
  cloneCurrentProfile: boolean
  renamingProfileId: string | null
  renameProfileDraft: string
  checkingPaths: boolean
  agentConnected: boolean
  pathStatuses: Record<string, { fullPath: string; exists: boolean }>
  versionStrategy: VersionBumpStrategy
  setupOpen: boolean
  selectedSetupProjectId: string
  feProjects: TemplateProject[]
  resolvedBuildVars: Record<string, string>
  onSelectProfile: (profileId: string) => void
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
  onChangeWorkspaceRoot: (nextRoot: string) => void
  onCheckPaths: () => void
  onChangeVersionStrategy: (strategy: VersionBumpStrategy) => void
  onChangeMaxConcurrentRuns: (nextMax: number) => void
  onToggleSetupOpen: () => void
  onChangeSelectedSetupProjectId: (projectId: string) => void
  onCopyText: (text: string, label: string) => void
  onRunSetup: (name: string, commands: string[], cwd: string, allowHomeFallback: boolean) => void
  onOpenTemplateEditor?: () => void
}

function BuildDeploySidebarInner({
  note,
  schema,
  isStructured,
  isReadOnlyPublic,
  canEditNote,
  profiles,
  activeProfile,
  profileSelectOptions,
  creatingProfile,
  newProfileName,
  cloneCurrentProfile,
  renamingProfileId,
  renameProfileDraft,
  checkingPaths,
  agentConnected,
  pathStatuses,
  versionStrategy,
  setupOpen,
  selectedSetupProjectId,
  feProjects,
  resolvedBuildVars,
  onSelectProfile,
  onToggleCreatingProfile,
  onChangeNewProfileName,
  onChangeCloneCurrentProfile,
  onSubmitCreateProfile,
  onCancelCreateProfile,
  onStartRenameProfile,
  onChangeRenameProfileDraft,
  onSubmitRenameProfile,
  onCancelRenameProfile,
  onDeleteProfile,
  onChangeWorkspaceRoot,
  onCheckPaths,
  onChangeVersionStrategy,
  onChangeMaxConcurrentRuns,
  onToggleSetupOpen,
  onChangeSelectedSetupProjectId,
  onCopyText,
  onRunSetup,
  onOpenTemplateEditor,
}: BuildDeploySidebarProps) {
  const pathEntries = Object.values(pathStatuses)
  const pathOkCount = pathEntries.filter((r) => r.exists).length
  const visibleSetupItems = schema.setupItems.filter(isVisibleOnHome)

  return (
    <aside className="flex w-full min-w-0 flex-col gap-3">
      {/* Profile & Workspace Card */}
      <section className="flex flex-col gap-2.5 rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/85">
        <div className="flex items-center justify-between gap-2 border-b border-hairline/50 pb-2 dark:border-gray-800">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            <Monitor size={13} className="text-primary" />
            Profile máy
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleCreatingProfile}
              className="inline-flex h-6 items-center gap-0.5 rounded-lg border border-primary/30 bg-primary/10 px-1.5 text-[11px] font-semibold text-primary hover:bg-primary hover:text-white"
              title="Tạo profile máy mới"
            >
              <Plus size={11} />
              <span>Mới</span>
            </button>
            <button
              type="button"
              onClick={() => onStartRenameProfile(activeProfile)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-hairline bg-canvas-soft text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark"
              title="Đổi tên profile"
            >
              <Pencil size={11} />
            </button>
            <button
              type="button"
              disabled={profiles.length <= 1}
              onClick={() => onDeleteProfile(activeProfile)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-hairline bg-canvas-soft text-ink-muted hover:text-error disabled:opacity-40 dark:border-gray-700 dark:bg-dark"
              title="Xoá profile"
            >
              <Trash2 size={11} />
            </button>
          </div>
        </div>

        {renamingProfileId === activeProfile.id ? (
          <form onSubmit={onSubmitRenameProfile} className="flex items-center gap-1">
            <input
              type="text"
              autoFocus
              value={renameProfileDraft}
              onChange={(e) => onChangeRenameProfileDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') onCancelRenameProfile()
              }}
              className="min-w-0 flex-1 rounded-lg border border-primary/50 bg-canvas px-2 py-1 text-xs font-semibold outline-none dark:bg-dark dark:text-gray-100"
            />
            <button
              type="submit"
              className="rounded-lg bg-primary px-2 py-1 text-[11px] font-semibold text-white"
            >
              Lưu
            </button>
            <button
              type="button"
              onClick={onCancelRenameProfile}
              className="rounded p-1 text-ink-muted hover:text-ink"
            >
              <X size={13} />
            </button>
          </form>
        ) : (
          <CustomSelect
            size="sm"
            ariaLabel="Chọn profile máy"
            value={activeProfile.id}
            options={profileSelectOptions}
            onChange={onSelectProfile}
            className="w-full"
          />
        )}

        {creatingProfile && (
          <form
            onSubmit={onSubmitCreateProfile}
            className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 p-2 dark:bg-primary/10"
          >
            <input
              type="text"
              autoFocus
              value={newProfileName}
              onChange={(e) => onChangeNewProfileName(e.target.value)}
              placeholder="Tên profile (vd: Máy công ty, PC nhà)"
              className="w-full rounded-lg border border-hairline bg-canvas px-2 py-1 text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-body dark:text-gray-300">
              <input
                type="checkbox"
                checked={cloneCurrentProfile}
                onChange={(e) => onChangeCloneCurrentProfile(e.target.checked)}
                className="rounded border-hairline text-primary"
              />
              <span className="truncate">Nhân bản từ &quot;{activeProfile.name}&quot;</span>
            </label>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={onCancelCreateProfile}
                className="rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] text-ink-muted dark:border-gray-700 dark:bg-dark"
              >
                Huỷ
              </button>
              <button
                type="submit"
                className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white"
              >
                Tạo
              </button>
            </div>
          </form>
        )}

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="min-w-0">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Workspace Root
              </label>
              {pathEntries.length > 0 && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[10px] font-semibold',
                    pathOkCount === pathEntries.length
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                  )}
                >
                  {pathOkCount}/{pathEntries.length} OK
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={activeProfile.workspaceRoot}
                onChange={(e) => onChangeWorkspaceRoot(e.target.value)}
                placeholder="C:\Work\a1-factory"
                className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              <button
                type="button"
                onClick={onCheckPaths}
                disabled={checkingPaths || !agentConnected}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas-soft px-2 py-1.5 text-[11px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary disabled:opacity-45 dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                title="Kiểm tra thư mục dự án trên máy local"
              >
                <FolderSearch size={12} className={cn(checkingPaths && 'animate-pulse')} />
              </button>
            </div>
          </div>

          <div className="min-w-0">
            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Quy tắc nâng version
            </label>
            <CustomSelect
              size="sm"
              ariaLabel="Quy tắc nâng version"
              value={versionStrategy}
              onChange={(v) =>
                onChangeVersionStrategy(v === 'build-then-bump' ? 'build-then-bump' : 'bump-then-build')
              }
              options={[
                { value: 'bump-then-build', label: 'Nâng +1 rồi build (lưu ver vừa build)' },
                { value: 'build-then-bump', label: 'Build ver hiện tại rồi +1 lần sau' },
              ]}
              className="w-full"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline/40 pt-2 dark:border-gray-800/80">
          <label className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Terminal chạy cùng lúc (vượt sẽ tự queue)
          </label>
          <CustomSelect
            size="sm"
            ariaLabel="Số terminal tối đa chạy cùng lúc"
            value={String(activeProfile.maxConcurrentRuns)}
            onChange={(v) => onChangeMaxConcurrentRuns(Number.parseInt(v, 10) || 2)}
            options={[
              { value: '1', label: '1 (Tuần tự)' },
              { value: '2', label: '2 (Mặc định)' },
              { value: '3', label: '3 terminal' },
              { value: '4', label: '4 terminal' },
              { value: '5', label: '5 terminal' },
              { value: '6', label: '6 terminal' },
              { value: '8', label: '8 terminal' },
            ]}
            className="w-[140px]"
          />
        </div>
      </section>

      {/* Setup / One-time commands accordion */}
      {visibleSetupItems.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-hairline/80 bg-canvas-card/85 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/85">
          <button
            type="button"
            onClick={onToggleSetupOpen}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-canvas-soft/50 dark:hover:bg-dark/40"
          >
            <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink dark:text-gray-100">
              <ShieldCheck size={14} className="shrink-0 text-amber-500" />
              <span className="truncate">Chuẩn bị · {visibleSetupItems.length} lệnh</span>
            </span>
            {setupOpen ? (
              <ChevronUp size={14} className="shrink-0 text-ink-muted" />
            ) : (
              <ChevronDown size={14} className="shrink-0 text-ink-muted" />
            )}
          </button>

          {setupOpen && (
            <div className="flex flex-col gap-2 border-t border-hairline/70 p-2.5 dark:border-gray-800">
              {visibleSetupItems.map((item) => {
                const candidates = item.cwdMode === 'pick-fe' ? feProjects : schema.projects
                const selectedProj = candidates.find((p) => p.id === selectedSetupProjectId) ?? candidates[0]
                const cwd =
                  item.cwdMode !== 'root' && selectedProj
                    ? resolveTargetCwd(
                        activeProfile.workspaceRoot,
                        selectedProj.relativePath,
                        activeProfile.pathOverrides[selectedProj.id],
                        activeProfile.envVars,
                      )
                    : activeProfile.workspaceRoot.trim()
                const rawText = item.commands.map((c) => interpolateCommandVars(c, resolvedBuildVars)).join('\n')
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-1.5 rounded-lg border border-hairline bg-canvas p-2 dark:border-gray-800 dark:bg-dark"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <p className="truncate text-[11px] font-semibold text-ink dark:text-gray-100">
                        {item.name}
                      </p>
                      <button
                        type="button"
                        onClick={() => onCopyText(rawText, item.name)}
                        className="inline-flex shrink-0 items-center gap-0.5 rounded border border-hairline px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:text-primary dark:border-gray-700"
                      >
                        <Copy size={10} /> Copy
                      </button>
                    </div>
                    <pre className="max-h-28 overflow-auto rounded bg-canvas-soft p-1.5 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                      {item.maskSecrets ? maskSecretCommand(rawText) : rawText}
                    </pre>
                    {item.cwdMode !== 'root' && candidates.length > 0 && (
                      <CustomSelect
                        size="sm"
                        ariaLabel="Chọn project"
                        value={selectedSetupProjectId}
                        onChange={onChangeSelectedSetupProjectId}
                        options={candidates.map((p) => ({
                          value: p.id,
                          label: `${p.name} (${p.relativePath})`,
                        }))}
                        className="w-full"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => onRunSetup(item.name, item.commands, cwd, item.cwdMode === 'root')}
                      className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                    >
                      <Play size={11} /> Chạy lệnh
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* Home Config Info Card */}
      <section className="flex flex-col gap-2 rounded-xl border border-hairline/80 bg-canvas-card/75 p-3 text-[11px] backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/75">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Cấu hình trang chủ
            </p>
            <p className="mt-0.5 truncate text-xs font-semibold text-ink dark:text-gray-100" title={note.title}>
              {note.title}
            </p>
          </div>
          {onOpenTemplateEditor && (
            <button
              type="button"
              onClick={onOpenTemplateEditor}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas-soft px-2 py-1 text-[10px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              <FileEdit size={10} />
              Tuỳ chỉnh
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isStructured ? (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase text-primary">
              Schema v{schema.schemaVersion}
            </span>
          ) : (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:text-amber-300">
              Note cũ (cần chuẩn hoá)
            </span>
          )}
          {schema.linkedNoteId && schema.linkedNoteId !== note.id && (
            <span
              className="rounded-full bg-canvas-soft px-2 py-0.5 font-mono text-[10px] text-ink-muted dark:bg-dark"
              title={`Đồng bộ về Note gốc: ${schema.linkedNoteId}`}
            >
              Sync: {schema.linkedNoteId.slice(0, 8)}…
            </span>
          )}
          {(isReadOnlyPublic || !canEditNote) && (
            <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              {isReadOnlyPublic ? 'Chỉ xem (public)' : 'Chỉ xem'}
            </span>
          )}
        </div>

        {(activeProfile.platform || activeProfile.hostname) && (
          <div className="flex flex-wrap items-center justify-between gap-1 border-t border-hairline/50 pt-1.5 font-mono text-[10px] text-ink-muted dark:border-gray-800">
            <span>{activeProfile.hostname || 'local'}</span>
            {activeProfile.platform && (
              <span className="rounded bg-canvas-soft px-1.5 py-0.5 dark:bg-dark">
                {activeProfile.platform}
              </span>
            )}
          </div>
        )}
      </section>
    </aside>
  )
}

const BuildDeploySidebar = memo(BuildDeploySidebarInner)
export default BuildDeploySidebar
