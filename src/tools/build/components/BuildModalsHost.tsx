import toast from 'react-hot-toast'
import { Link2 } from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import ShareModal from '@/tools/notes/components/ShareModal'
import CollaboratorPicker, { type ShareSelectionChange } from '@/tools/notes/components/CollaboratorPicker'
import type { Note } from '@/tools/notes/types/note'
import type { CloudBuildProfile, OnlinePcAgent } from '../buildApiClient'
import type { BuildTemplateSchema, TemplateProject } from '../buildTemplateSchema'
import type { TerminalRunSession } from './AnsiTerminalPanel'
import {
  appendK8sVersionLog,
  buildPreOverwriteLogEntry,
  clearRecentBuild,
  loadRecentBuilds,
  type K8sDriftItem,
  type K8sVersionLogEntry,
  type RecentBuildRecord,
} from '../k8sVersionCheck'
import { revertNoteEnvVarSafely } from '../localBuildAgentClient'
import type { PathMatchSuggestion, ScannedWorkspaceDir } from '../workspacePathAi'
import BuildPendingGuardModal, { type PendingGuardState } from './BuildPendingGuardModal'
import AiPathDetectModal from './AiPathDetectModal'
import MobileLiveRunBar from './MobileLiveRunBar'
import OnlinePcPickerModal from './OnlinePcPickerModal'

export interface BuildModalsHostProps {
  pendingGuard: PendingGuardState | null
  setPendingGuard: (val: PendingGuardState | null) => void
  k8sDriftByProject: Record<string, Record<string, K8sDriftItem>>
  handleDeployK8sImage: (drift: K8sDriftItem) => Promise<void>
  executeRunProjectEnvDirect: (
    project: TemplateProject,
    envId: string,
    extraVars?: Record<string, string>,
    skipPendingCheckForVars?: Record<string, string>,
  ) => Promise<void>
  canEditNote: boolean
  schema: BuildTemplateSchema
  setK8sLogs: (next: K8sVersionLogEntry[]) => void
  effectiveProfile: { id: string; name: string; pathOverrides: Record<string, string> }
  activeNoteId: string
  templateCurrentVars: Record<string, string>
  user: { email?: string | null; displayName?: string | null } | null
  setRecentBuilds: (next: Record<string, RecentBuildRecord>) => void
  sendTemplateLiveMessage: (payload: Record<string, unknown>) => void
  loadNote: (targetId: string, silent?: boolean, bypassCache?: boolean) => Promise<void>
  aiPathModal: {
    open: boolean
    workspaceRoot: string
    usedAi: boolean
    aiError?: string
    suggestions: PathMatchSuggestion[]
    scannedDirs: ScannedWorkspaceDir[]
  } | null
  setAiPathModal: (val: BuildModalsHostProps['aiPathModal']) => void
  handleApplyAiDetectedPaths: (selected: Record<string, string>) => void
  subTab: string
  terminalOpen: boolean
  terminalCollapsed: boolean
  runs: TerminalRunSession[]
  activeRunId: string | null
  runningCount: number
  queuedCount: number
  setActiveRunId: (id: string | null) => void
  setTerminalOpen: (open: boolean) => void
  setTerminalCollapsed: (collapsed: boolean) => void
  handleStopRun: (run: TerminalRunSession) => Promise<void>
  pcPickerOpen: boolean
  setPcPickerOpen: (open: boolean) => void
  onlineAgents: OnlinePcAgent[]
  cloudProfiles: CloudBuildProfile[]
  refreshingAgents: boolean
  handleRefreshOnlineAgents: () => Promise<void>
  selectedRemoteProfileId: string | null
  agentHealthAvailable: boolean
  isMobileMode: boolean
  onSelectLocalAgent: () => void
  onSelectRemoteAgent: (agent: OnlinePcAgent) => void
  onClosePcPicker: () => void
  shareModalOpen: boolean
  setShareModalOpen: (open: boolean) => void
  note: Note | null
  isOwner: boolean
  handleTogglePublicShare: () => Promise<void>
  handleUpdateShare: (next: ShareSelectionChange) => Promise<void>
}

export default function BuildModalsHost({
  pendingGuard,
  setPendingGuard,
  k8sDriftByProject,
  handleDeployK8sImage,
  executeRunProjectEnvDirect,
  canEditNote,
  schema,
  setK8sLogs,
  effectiveProfile,
  activeNoteId,
  templateCurrentVars,
  user,
  setRecentBuilds,
  sendTemplateLiveMessage,
  loadNote,
  aiPathModal,
  setAiPathModal,
  handleApplyAiDetectedPaths,
  subTab,
  terminalOpen,
  terminalCollapsed,
  runs,
  activeRunId,
  runningCount,
  queuedCount,
  setActiveRunId,
  setTerminalOpen,
  setTerminalCollapsed,
  handleStopRun,
  pcPickerOpen,
  onlineAgents,
  cloudProfiles,
  refreshingAgents,
  handleRefreshOnlineAgents,
  selectedRemoteProfileId,
  agentHealthAvailable,
  isMobileMode,
  onSelectLocalAgent,
  onSelectRemoteAgent,
  onClosePcPicker,
  shareModalOpen,
  setShareModalOpen,
  note,
  isOwner,
  handleTogglePublicShare,
  handleUpdateShare,
}: BuildModalsHostProps) {
  return (
    <>
      <BuildPendingGuardModal
        pendingGuard={pendingGuard}
        drift={
          pendingGuard
            ? k8sDriftByProject[pendingGuard.project.id]?.[pendingGuard.envId]
            : undefined
        }
        onClose={() => setPendingGuard(null)}
        onDeployBuilt={(drift) => void handleDeployK8sImage(drift)}
        onBuildNext={(g) => void executeRunProjectEnvDirect(g.project, g.envId)}
        onRevertAndRebuild={async (g) => {
          if (!canEditNote) {
            toast.error('Bạn chỉ có quyền xem cấu hình này.')
            return
          }
          try {
            const envLabel = schema.environments.find((e) => e.id === g.envId)?.label || g.envId
            setK8sLogs(
              appendK8sVersionLog(
                buildPreOverwriteLogEntry({
                  action: 'build-cancel-revert',
                  profileId: effectiveProfile.id,
                  profileName: effectiveProfile.name,
                  noteId: activeNoteId,
                  sources: ['pending-guard-rebuild'],
                  changes: [
                    {
                      varKey: g.varKey,
                      projectName: g.project.name,
                      envId: g.envId,
                      envLabel,
                      previousValue: templateCurrentVars[g.varKey] ?? g.builtValue,
                      nextValue: g.previousValue!,
                      wasRevertRisk: false,
                    },
                  ],
                }),
              ),
            )
            await revertNoteEnvVarSafely(
              activeNoteId,
              g.varKey,
              g.previousValue!,
              user?.email ?? user?.displayName ?? null,
            )
            clearRecentBuild(activeNoteId, g.varKey)
            setRecentBuilds(loadRecentBuilds(activeNoteId))
            sendTemplateLiveMessage({
              type: 'template_version_updated',
              noteId: activeNoteId,
              reason: 'revert',
              varKey: g.varKey,
              previousValue: g.builtValue,
              nextValue: g.previousValue,
            })
            await loadNote(activeNoteId, true, true)
            await executeRunProjectEnvDirect(
              g.project,
              g.envId,
              { [g.varKey]: g.builtValue },
              { [g.varKey]: g.builtValue },
            )
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Lỗi hoàn tác & build lại')
          }
        }}
      />

      {aiPathModal && (
        <AiPathDetectModal
          open={aiPathModal.open}
          workspaceRoot={aiPathModal.workspaceRoot}
          usedAi={aiPathModal.usedAi}
          aiError={aiPathModal.aiError}
          projects={schema.projects.map((p) => ({
            id: p.id,
            name: p.name,
            kind: p.kind,
            group: p.group || '',
            currentPath: effectiveProfile.pathOverrides[p.id] || p.relativePath || '',
          }))}
          suggestions={aiPathModal.suggestions}
          scannedDirs={aiPathModal.scannedDirs}
          onApply={handleApplyAiDetectedPaths}
          onClose={() => setAiPathModal(null)}
        />
      )}

      <MobileLiveRunBar
        visible={subTab === 'deploy' && (!terminalOpen || terminalCollapsed)}
        runs={runs}
        activeRunId={activeRunId}
        runningCount={runningCount}
        queuedCount={queuedCount}
        onOpenRun={(runId) => {
          setActiveRunId(runId)
          setTerminalOpen(true)
          setTerminalCollapsed(false)
        }}
        onStopRun={(run) => void handleStopRun(run)}
      />

      <OnlinePcPickerModal
        open={pcPickerOpen}
        onlineAgents={onlineAgents}
        allProfiles={cloudProfiles}
        refreshing={refreshingAgents}
        onRefresh={() => void handleRefreshOnlineAgents()}
        selectedProfileId={selectedRemoteProfileId}
        localAgentAvailable={agentHealthAvailable && !isMobileMode}
        onSelectLocal={onSelectLocalAgent}
        onSelectRemote={onSelectRemoteAgent}
        onClose={onClosePcPicker}
      />

      <ShareModal
        open={shareModalOpen && Boolean(note)}
        title="Chia sẻ Build Template"
        subtitle={
          isOwner
            ? 'Chọn đồng nghiệp được xem hoặc cùng chỉnh sửa template build này.'
            : 'Danh sách thành viên đang dùng chung template build này.'
        }
        onClose={() => setShareModalOpen(false)}
        footer={
          isOwner && note ? (
            <button
              type="button"
              onClick={() => void handleTogglePublicShare()}
              className={cn(
                'flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                note.isShared
                  ? 'bg-status-ok/15 text-status-ok hover:bg-status-ok/20'
                  : 'border border-line bg-ground text-ink-body hover:border-accent hover:text-accent-text',
              )}
            >
              <Link2 size={14} />
              {note.isShared ? 'Đang bật Link công khai (Tắt)' : 'Tạo Link xem công khai'}
            </button>
          ) : null
        }
      >
        <CollaboratorPicker
          sharedWith={note?.sharedWith ?? []}
          sharedPermissions={note?.sharedPermissions ?? {}}
          canEdit={isOwner}
          onChange={(next) => void handleUpdateShare(next)}
          emptyText="Chưa chia sẻ với ai. Chọn tài khoản đã duyệt để cấp quyền xem hoặc sửa."
        />
      </ShareModal>
    </>
  )
}
