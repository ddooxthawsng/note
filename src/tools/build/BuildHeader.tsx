import type { BuildSubTab } from './BuildToolPage'
import {
  ArrowUpCircle, FileEdit,
  Layers,
  Link2,
  Loader2,
  Plus,
  Power,
  RefreshCw, Share2,
  Terminal as TerminalIcon,
  Variable,
  Wifi,
  WifiOff,
  X
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  type TemplateProject
} from './buildTemplateSchema'
import type { NavigateFunction } from 'react-router-dom'
import type { AppUser } from '@/shared/types/user'
import type { useBuildStore } from './useBuildStore'
import type { useBuildTemplate } from './useBuildTemplate'
import type { useBuildAgent } from './useBuildAgent'
import type { useBuildTerminal } from './useBuildTerminal'
import type { useBuildCloud } from './useBuildCloud'
import type { useTemplateActions } from './useTemplateActions'

interface Props {
  isMobileMode: boolean
  setPcPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  navigate: NavigateFunction
  homeProjects: TemplateProject[]
  setSubTab: React.Dispatch<React.SetStateAction<BuildSubTab>>
  subTab: BuildSubTab
  user: AppUser | null
  profiles: Pick<ReturnType<typeof useBuildStore>,
    'activeProfile'
    | 'activeNoteId'
  >
  template: Pick<ReturnType<typeof useBuildTemplate>,
    'schema' | 'isReadOnlyPublic' | 'isStructured' | 'note' | 'loadNote'
    | 'loadingNote' | 'noteInput'
    | 'setNoteInput'
  >
  agent: Pick<ReturnType<typeof useBuildAgent>,
    'agentHealth' | 'hasAgentUpdate' | 'updatingAgent' | 'handleSelfUpdateAgent'
    | 'latestAgentVersion' | 'handleDisconnectAgent' | 'openingAgent' | 'checkingAgent'
    | 'handleOpenLocalAgent'
    | 'agentEnabled'
  >
  terminal: Pick<ReturnType<typeof useBuildTerminal>,
    'hubConnected' | 'runningCount' | 'queuedCount' | 'setTerminalOpen'
    | 'terminalOpen'
    | 'setTerminalCollapsed'
  >
  cloud: Pick<ReturnType<typeof useBuildCloud>,
    'hasRemoteTarget' | 'onlineAgents' | 'selectedRemoteProfileId' | 'refreshingAgents'
    | 'handleRefreshOnlineAgents'
    | 'cloudSharedEnv'
  >
  config: Pick<ReturnType<typeof useTemplateActions>,
    'templateSelectOptions' | 'handleSelectTemplate' | 'setNewTemplatePreset'
    | 'setCreatingTemplate' | 'setShareModalOpen' | 'setImportLinkOpen'
    | 'creatingTemplate' | 'handleCreateTemplate' | 'newTemplateTitle'
    | 'setNewTemplateTitle' | 'newTemplatePreset' | 'creatingTemplateBusy'
    | 'importLinkOpen'
    | 'handleLoadNoteByInput'
  >
}

export function BuildHeader({
  isMobileMode, setPcPickerOpen, navigate, homeProjects, setSubTab, subTab, user, profiles,
  template, agent, terminal, cloud, config,
}: Props) {
  const {
    activeProfile, activeNoteId
  } = profiles
  const {
    schema, isReadOnlyPublic, isStructured, note, loadNote, loadingNote, noteInput,
    setNoteInput
  } = template
  const {
    agentHealth, hasAgentUpdate, updatingAgent, handleSelfUpdateAgent,
    latestAgentVersion, handleDisconnectAgent, openingAgent, checkingAgent,
    handleOpenLocalAgent, agentEnabled
  } = agent
  const {
    hubConnected, runningCount, queuedCount, setTerminalOpen, terminalOpen,
    setTerminalCollapsed
  } = terminal
  const {
    hasRemoteTarget, onlineAgents, selectedRemoteProfileId, refreshingAgents,
    handleRefreshOnlineAgents, cloudSharedEnv
  } = cloud
  const {
    templateSelectOptions, handleSelectTemplate, setNewTemplatePreset,
    setCreatingTemplate, setShareModalOpen, setImportLinkOpen, creatingTemplate,
    handleCreateTemplate, newTemplateTitle, setNewTemplateTitle, newTemplatePreset,
    creatingTemplateBusy, importLinkOpen, handleLoadNoteByInput
  } = config

  return (
    <section className="rounded-xl border border-line bg-panel px-3 py-2 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Icon + Title + Status + Sub-tabs */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent-text">
            <TerminalIcon size={16} />
          </div>
          <h1 className="font-sans text-base font-semibold text-ink whitespace-nowrap">
            Build Tool
          </h1>
          {isMobileMode ? (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPcPickerOpen(true)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold transition',
                  hasRemoteTarget
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : onlineAgents.length > 0
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200',
                )}
                title="Chọn PC đang Online để thao tác từ xa"
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    hasRemoteTarget
                      ? 'bg-emerald-500'
                      : onlineAgents.length > 0
                        ? 'bg-sky-500'
                        : 'bg-amber-500',
                  )}
                />
                <span className="max-w-[130px] truncate">
                  {hasRemoteTarget
                    ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId)?.machineName || 'PC Online'
                    : onlineAgents.length > 0
                      ? `Chọn PC (${onlineAgents.length} online)`
                      : '0 PC online'}
                </span>
              </button>
              <button
                type="button"
                disabled={refreshingAgents}
                onClick={() => void handleRefreshOnlineAgents()}
                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-rail text-ink-muted hover:text-accent-text disabled:opacity-50"
                title="Làm mới danh sách PC Online"
                aria-label="Làm mới danh sách PC Online"
              >
                <RefreshCw size={11} className={cn(refreshingAgents && 'animate-spin')} />
              </button>
            </div>
          ) : agentHealth ? (
            <div className="inline-flex items-center overflow-hidden rounded-full border border-emerald-500/35 bg-emerald-500/15">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                <Wifi size={11} />
                {agentHealth.defaultShell}
              </span>
              {(() => {
                const isCloudOnlineNow = hubConnected
                  ? onlineAgents.some((a) => a.profileId === activeProfile.id)
                  : Boolean(agentHealth.cloudConnected)
                if (isCloudOnlineNow) {
                  return (
                    <span
                      className="inline-flex items-center gap-1 border-l border-emerald-500/30 bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:text-emerald-200"
                      title="PC đang Online trên Cloud — điện thoại cùng account thao tác được ngay"
                    >
                      Cloud ✓
                    </span>
                  )
                }
                if (hasAgentUpdate) {
                  return (
                    <button
                      type="button"
                      disabled={updatingAgent}
                      onClick={() => void handleSelfUpdateAgent()}
                      className="inline-flex items-center gap-0.5 border-l border-amber-500/40 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 transition hover:bg-amber-500/30 disabled:opacity-60 dark:text-amber-200"
                      title={`Có bản mới v${latestAgentVersion} (đang dùng v${agentHealth.version}) — bấm để cập nhật`}
                    >
                      {updatingAgent ? (
                        <Loader2 size={10} className="animate-spin" />
                      ) : (
                        <ArrowUpCircle size={10} />
                      )}
                      <span>Cập nhật v{latestAgentVersion}</span>
                    </button>
                  )
                }
                return (
                  <button
                    type="button"
                    onClick={() => navigate('/settings?tab=agent')}
                    className="inline-flex items-center gap-0.5 border-l border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200"
                    title={agentHealth.cloudError || 'Chưa kết nối Cloud Relay'}
                  >
                    {agentHealth.cloudError ? 'Cloud lỗi' : 'Cloud...'}
                  </button>
                )
              })()}
              <button
                type="button"
                onClick={handleDisconnectAgent}
                className="inline-flex items-center gap-0.5 border-l border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 transition hover:bg-red-500 hover:text-white dark:text-emerald-300"
                title="Tắt kết nối Terminal Build"
                aria-label="Tắt kết nối Terminal Build"
              >
                <Power size={10} />
                <span className="hidden sm:inline">Tắt</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={openingAgent || checkingAgent}
              onClick={() => void handleOpenLocalAgent()}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition disabled:opacity-50',
                agentEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300'
                  : 'border-line bg-rail text-ink-muted hover:border-emerald-500/40 hover:bg-emerald-500/15 hover:text-emerald-700 dark:hover:text-emerald-300',
              )}
              title={agentEnabled ? 'Mở & tự kết nối Local Terminal Agent' : 'Terminal Build đang tắt — bấm để bật lại kết nối'}
            >
              {openingAgent || checkingAgent ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <WifiOff size={10} />
              )}
              <span>{agentEnabled ? 'Mở Terminal' : 'Bật Terminal'}</span>
            </button>
          )}
          {(runningCount > 0 || queuedCount > 0) && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent-text">
              {runningCount > 0 && <Loader2 size={10} className="animate-spin" />}
              {runningCount} đang chạy
              {queuedCount > 0 && (
                <span className="text-sky-600 dark:text-sky-300">· {queuedCount} chờ</span>
              )}
            </span>
          )}

          <div className="hidden h-4 w-px bg-line sm:block dark:bg-gray-700" />

          <div className="inline-flex max-w-full flex-nowrap overflow-x-auto rounded-lg border border-line bg-ground p-0.5 [scrollbar-width:none] sm:flex-wrap">
            {(
              [
                { id: 'deploy', label: `Build (${homeProjects.length})`, icon: Layers },
                { id: 'editor' as const, label: 'Cấu hình', icon: FileEdit },
                { id: 'env', label: `Env (${schema.variables.length + cloudSharedEnv.length})`, icon: Variable },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px] font-medium transition sm:py-1',
                  subTab === id
                    ? 'border border-line bg-panel text-ink shadow-sm'
                    : 'border border-transparent text-ink-muted hover:text-ink dark:hover:text-white',
                )}
              >
                <Icon size={12} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Right: Template picker + quick actions + Log & Sidebar toggles */}
        <div className="flex flex-wrap items-center gap-1.5">
          <CustomSelect
            size="sm"
            ariaLabel="Chọn Cấu hình Build"
            value={activeNoteId}
            options={templateSelectOptions}
            onChange={handleSelectTemplate}
            className="min-w-[160px] max-w-[240px]"
          />
          {Boolean(user && !isReadOnlyPublic) && (
            <button
              type="button"
              onClick={() => {
                setNewTemplatePreset(!isStructured && note ? 'convert-current' : 'dual-docker')
                setCreatingTemplate((v) => !v)
              }}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-ground text-ink-body transition hover:border-accent/50 hover:text-accent-text"
              title="Tạo Cấu hình mới"
            >
              <Plus size={14} />
            </button>
          )}
          {note && !isReadOnlyPublic && (
            <button
              type="button"
              onClick={() => setShareModalOpen(true)}
              className={cn(
                'inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition',
                note.isShared || (note.sharedWith?.length ?? 0) > 0
                  ? 'border-status-ok/40 bg-status-ok/15 text-status-ok hover:bg-status-ok/20'
                  : 'border-line bg-rail text-ink-body hover:border-accent/50 hover:text-accent-text',
              )}
              title="Chia sẻ template"
            >
              <Share2 size={12} />
              {(note.sharedWith?.length ?? 0) > 0 && <span>{note.sharedWith!.length}</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setImportLinkOpen((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-rail text-ink-muted hover:border-accent/50 hover:text-accent-text"
            title="Mở template từ link /share/..."
          >
            <Link2 size={13} />
          </button>
          <button
            type="button"
            onClick={() => void loadNote(activeNoteId, false, true)}
            disabled={loadingNote}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-rail text-ink-muted hover:border-accent/50 hover:text-accent-text"
            title="Làm mới template"
          >
            <RefreshCw size={13} className={cn(loadingNote && 'animate-spin')} />
          </button>
          {subTab === 'deploy' && (
            <>
              <button
                type="button"
                onClick={() => {
                  setTerminalOpen(!terminalOpen)
                  setTerminalCollapsed(false)
                }}
                className={cn(
                  'inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition',
                  terminalOpen
                    ? 'border-accent/50 bg-accent/15 text-accent-text'
                    : 'border-line bg-rail text-ink-body hover:border-accent/50 hover:text-accent-text',
                )}
                title={terminalOpen ? 'Ẩn khung Log' : 'Mở khung Log'}
              >
                <TerminalIcon size={12} />
                <span className="hidden xl:inline">Log</span>
              </button>
            </>
          )}
        </div>
      </div>

      {creatingTemplate && (
        <form
          onSubmit={(e) => void handleCreateTemplate(e)}
          className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-accent/5 p-2"
        >
          <input
            type="text"
            autoFocus
            value={newTemplateTitle}
            onChange={(e) => setNewTemplateTitle(e.target.value)}
            placeholder="Tên Build Template mới (vd: KSG Production, Mobile CI)..."
            className="min-w-[200px] flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 text-xs text-ink outline-none focus:border-accent"
          />
          <CustomSelect
            size="sm"
            ariaLabel="Chọn preset template"
            value={newTemplatePreset}
            onChange={(v) => setNewTemplatePreset(v as 'convert-current' | 'dual-docker' | 'blank')}
            options={[
              ...(note ? [{ value: 'convert-current', label: 'Chuyển từ template/note đang mở (cấu trúc chuẩn)' }] : []),
              { value: 'dual-docker', label: 'Mẫu Docker đa môi trường (SIT / UAT)' },
              { value: 'blank', label: 'Template trống (tự cấu hình động)' },
            ]}
            className="min-w-[240px]"
          />
          <button
            type="submit"
            disabled={creatingTemplateBusy}
            className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {creatingTemplateBusy ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
            <span>Tạo</span>
          </button>
          <button
            type="button"
            onClick={() => setCreatingTemplate(false)}
            className="rounded-lg border border-line bg-ground px-2 py-1 text-xs text-ink-muted"
          >
            Huỷ
          </button>
        </form>
      )}

      {importLinkOpen && (
        <form
          onSubmit={handleLoadNoteByInput}
          className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-rail p-2"
        >
          <input
            type="text"
            autoFocus
            value={noteInput}
            onChange={(e) => setNoteInput(e.target.value)}
            placeholder="Dán Template ID hoặc link /share/..."
            className="min-w-[220px] flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-accent"
          />
          <button type="submit" className="rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-white">
            Tải
          </button>
          <button type="button" onClick={() => setImportLinkOpen(false)} className="rounded p-1 text-ink-muted hover:text-ink">
            <X size={14} />
          </button>
        </form>
      )}
    </section>
  )
}
