import { useEffect,useMemo,useRef,useState } from 'react'
import {
  AlertTriangle,GitBranch,Laptop,Play,Workflow
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,Textarea
} from '@/shared/ui'
import { useAuth } from '@/shared/hooks/useAuth'
import { getApiBaseUrl,getAuthToken } from '@/shared/lib/apiClient'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { useTaskStore } from '@/tools/notes/tasks/store/taskStore'
import { STATIC_SKILLS_MANIFEST } from '@/tools/skills/staticSkillsManifest.generated'
import {
  connectLocalWorkspace,
  isMobileOrTauriAndroid,
  pingLocalWorkspace,
  syncManifestSkillsToLocal,
} from './localWorkspaceClient'
import { LocalRunReportDialog } from './LocalRunReportDialog'
import {
  active,workspaceApi,
  type AgentSpec,type CheckpointItem,
  type Run,
  type Snapshot,
  type TeamSpec,
  type WorkflowSpec
} from './workspaceApi'
import { checkTeamWorkflowCompatibility,isWorkflowReadOnly } from './workflowUtils'
import { resolveWorkspaceMode,WORKSPACE_MODE_MAP,WORKSPACE_MODES,type WorkspaceMode } from './workspaceModes'
import { runOrQueueWorkspaceMutation } from './workspaceOffline'

import { RunCard } from './RunCard'
const card = 'min-w-0 rounded-xl border border-line bg-panel'
const columns = 'grid items-start gap-4 lg:grid-cols-[minmax(360px,430px)_minmax(0,1fr)] xl:grid-cols-[440px_minmax(0,1fr)]'

interface PanelProps {
  data: Snapshot
  disabled: boolean
  submit: (fn: () => Promise<void>) => Promise<void>
  setup: () => void
  onOpenApproval?: (approvalId: string) => void
}

export function RunsTab({ data, disabled, submit, setup, onOpenApproval }: PanelProps) {
  const { user } = useAuth()
  const tasks = useTaskStore((s) => s.tasks)
  const notes = useNoteStore((s) => s.notes)
  const [selected, setSelected] = useState('')
  const [goal, setGoal] = useState('')
  const [selectedTaskId, setSelectedTaskId] = useState('')
  const [selectedNoteId, setSelectedNoteId] = useState('')
  const [selectedTeamKey, setSelectedTeamKey] = useState('java-review@1')
  const [selectedWfKey, setSelectedWfKey] = useState('feature@1')
  const [runModeOverride, setRunModeOverride] = useState<WorkspaceMode | ''>('')
  const [testPresetOverride, setTestPresetOverride] = useState('')
  const [ackDirty, setAckDirty] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<{ run: Run; cp: CheckpointItem } | null>(null)
  const [restoreGoal, setRestoreGoal] = useState('')
  const [reportRun, setReportRun] = useState<Run | null>(null)
  const request = useRef({ key: '', id: '' })

  useEffect(() => {
    if (!user) return
    const nState = useNoteStore.getState()
    if (!nState.unsub) nState.subscribe(user.uid, user.email)
    const tState = useTaskStore.getState()
    if (!tState.unsub) tState.subscribe(user.uid)
  }, [user])

  const binding = data.bindings.find((b) => b.id === selected) ?? data.bindings[0]
  const effectiveMode: WorkspaceMode = runModeOverride || resolveWorkspaceMode(binding?.workspaceMode)
  const modeMeta = WORKSPACE_MODE_MAP[effectiveMode]
  const online = Boolean(binding && data.online.includes(binding.machineId))
  const occupied = Boolean(binding && data.runs.some((run) => run.machineId === binding.machineId && active(run)))
  const dirtyCount = binding?.dirtyCount ?? 0
  const needsDirtyAck = dirtyCount > 0 && effectiveMode !== 'worktree' && !ackDirty

  const definitions = data.definitions ?? []
  const publishedTeams = definitions.filter((d) => d.kind === 'team' && d.state === 'published')
  const publishedWorkflows = definitions.filter((d) => d.kind === 'workflow' && d.state === 'published')
  const hasV2Defs = publishedTeams.length > 0 && publishedWorkflows.length > 0

  const options = data.bindings.map((b) => ({
    value: b.id,
    label: b.alias + ' · ' + (data.machines.find((m) => m.id === b.machineId)?.alias ?? ''),
    badge: data.online.includes(b.machineId) ? 'Online' : 'Offline',
  }))

  const activeTasks = tasks.filter((t) => !t.isCompleted).slice(0, 30)
  const specNotes = useMemo(
    () => notes.filter((n) => !n.isDeleted && n.type !== 'build').slice(0, 40),
    [notes],
  )
  const selectedTaskObj = activeTasks.find((t) => t.id === selectedTaskId) ?? null
  const selectedNoteObj = specNotes.find((n) => n.id === selectedNoteId) ?? null
  const running = data.runs.filter(active).length

  const parseRef = (key: string) => {
    const [id, v] = key.split('@')
    return { id, version: Number(v) || 1 }
  }

  const selectedTeamDef = useMemo(() => {
    const ref = parseRef(selectedTeamKey)
    return publishedTeams.find((t) => t.id === ref.id && t.version === ref.version)
  }, [publishedTeams, selectedTeamKey])

  const selectedWfDef = useMemo(() => {
    const ref = parseRef(selectedWfKey)
    return publishedWorkflows.find((w) => w.id === ref.id && w.version === ref.version)
  }, [publishedWorkflows, selectedWfKey])

  const selectedTeamSpec = selectedTeamDef?.spec as TeamSpec | undefined
  const selectedWfSpec = selectedWfDef?.spec as WorkflowSpec | undefined

  const compatibility = useMemo(() => {
    if (!hasV2Defs || selectedWfKey === 'mock-review-v1') return null
    return checkTeamWorkflowCompatibility(selectedTeamSpec, selectedWfSpec, definitions)
  }, [definitions, hasV2Defs, selectedTeamSpec, selectedWfKey, selectedWfSpec])

  const hasTestStep = (compatibility?.testPresetIds.length ?? 0) > 0
  const machineCaps = useMemo(
    () => (data.capabilities ?? []).find((c) => c.machineId === binding?.machineId),
    [binding?.machineId, data.capabilities],
  )
  const availablePresets = useMemo(() => {
    const set = new Set<string>(['unit'])
    for (const p of binding?.presets ?? []) set.add(p)
    for (const p of machineCaps?.presets ?? []) set.add(p)
    for (const p of compatibility?.testPresetIds ?? []) set.add(p)
    return Array.from(set)
  }, [binding?.presets, compatibility?.testPresetIds, machineCaps?.presets])

  const defaultWfPreset = compatibility?.testPresetIds[0] ?? 'unit'
  const selectedTestPreset = testPresetOverride || defaultWfPreset

  const teamHasRealCli = useMemo(() => {
    for (const m of selectedTeamSpec?.members ?? []) {
      const aDef = definitions.find(
        (d) => d.kind === 'agent' && d.id === m.agentId && d.version === m.agentVersion,
      )
      const cli = (aDef?.spec as AgentSpec | undefined)?.cli || 'sim'
      if (cli !== 'sim') return true
    }
    return false
  }, [definitions, selectedTeamSpec])

  const missingRealUnitPreset =
    Boolean(hasV2Defs && selectedWfKey !== 'mock-review-v1' && hasTestStep && teamHasRealCli && selectedTestPreset === 'unit') &&
    availablePresets.every((p) => p === 'unit')

  const compatibleFallbackTeam = useMemo(() => {
    if (!selectedWfSpec) return null
    return publishedTeams.find((t) =>
      checkTeamWorkflowCompatibility(t.spec as TeamSpec, selectedWfSpec, definitions).compatible,
    ) ?? null
  }, [definitions, publishedTeams, selectedWfSpec])

  const providerWarnings = useMemo(() => {
    if (!binding || !hasV2Defs || selectedWfKey === 'mock-review-v1') return []
    const caps = machineCaps
    const warnings: string[] = []
    if (missingRealUnitPreset) {
      warnings.push(
        "Đội có CLI thật nhưng dự án chưa đăng ký test preset thật (khác 'unit'). Hãy thêm preset tại Máy & dự án → Test Presets để bước test không bị chặn.",
      )
    }
    if (!caps) return warnings
    const members = selectedTeamSpec?.members ?? []
    const wfSteps = selectedWfSpec?.steps ?? []
    let hasRealWriter = false
    for (const m of members) {
      const aDef = definitions.find(
        (d) => d.kind === 'agent' && d.id === m.agentId && d.version === m.agentVersion,
      )
      const aSpec = aDef?.spec as AgentSpec | undefined
      const cli = aSpec?.cli || 'sim'
      if (cli === 'sim') continue
      const prov = caps.providers.find((p) => p.id === cli)
      if (!prov || !prov.ready) {
        warnings.push(`CLI '${cli}' chưa sẵn sàng trên máy đích (chạy provider add ${cli}).`)
      } else if (m.maxAccess === 'workspace-write' && aSpec?.maxAccess === 'workspace-write') {
        if (!prov.supportsWrite) warnings.push(`CLI '${cli}' đang đặt chế độ chỉ đọc.`)
        hasRealWriter = true
      }
    }
    const wfWrites = wfSteps.some((s) => s.kind === 'approval' && s.action === 'edit_workspace')
    if (wfWrites && hasRealWriter && !caps.writeEnabledBindings.includes(binding.id)) {
      warnings.push('Dự án chưa bật --allow-write cục bộ cho CLI ghi thật.')
    }
    return warnings
  }, [binding, definitions, hasV2Defs, machineCaps, missingRealUnitPreset, selectedTeamSpec, selectedWfKey, selectedWfSpec])

  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false
  const incompatibleBlocked = Boolean(compatibility && !compatibility.compatible)
  const submitBlocked = disabled || (!online && !isBrowserOffline) || occupied || !goal.trim() || needsDirtyAck || incompatibleBlocked

  return (
    <div className={columns}>
      <form
        className={card + ' space-y-4 p-5 lg:sticky lg:top-4'}
        onSubmit={(event) => {
          event.preventDefault()
          if (!binding || submitBlocked) return
          const key = JSON.stringify([
            binding.id,
            binding.revisionId,
            goal.trim(),
            selectedTeamKey,
            selectedWfKey,
            selectedTaskId,
            selectedNoteId,
            effectiveMode,
            hasTestStep ? selectedTestPreset : '',
          ])
          if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() }
          void submit(async () => {
            if (hasV2Defs && selectedWfKey !== 'mock-review-v1') {
              // Best-effort sync of team SKILL.md files to local cache on desktop.
              if (typeof window !== 'undefined' && !isMobileOrTauriAndroid()) {
                const slugs = new Set<string>()
                for (const m of selectedTeamSpec?.members ?? []) {
                  const aDef = definitions.find(
                    (d) => d.kind === 'agent' && d.id === m.agentId && d.version === m.agentVersion,
                  )
                  for (const sk of ((aDef?.spec as AgentSpec | undefined)?.skills ?? [])) slugs.add(sk)
                }
                if (slugs.size > 0) {
                  void (async () => {
                    try {
                      const ping = await pingLocalWorkspace(800)
                      const jwt = getAuthToken() || ''
                      if (!ping || !jwt) return
                      const apiOrigin = new URL(getApiBaseUrl() || window.location.origin).origin
                      const { localToken, status } = await connectLocalWorkspace(user?.uid, apiOrigin, jwt)
                      await syncManifestSkillsToLocal(localToken, status.cachedSkills, STATIC_SKILLS_MANIFEST, Array.from(slugs))
                    } catch {
                      /* non-blocking: remote PC or offline local daemon */
                    }
                  })()
                }
              }
              const payload = {
                schemaVersion: 1,
                bindingId: binding.id,
                goal: goal.trim(),
                clientRequestId: request.current.id,
                ...(selectedTaskId ? { taskId: selectedTaskId } : {}),
                ...(selectedNoteId ? { noteId: selectedNoteId } : {}),
                team: parseRef(selectedTeamKey),
                workflow: parseRef(selectedWfKey),
                workspaceMode: effectiveMode,
                ...(hasTestStep ? { testPreset: selectedTestPreset } : {}),
                input: { kind: 'registeredRevision' as const, revisionId: binding.revisionId },
              }
              const outcome = await runOrQueueWorkspaceMutation({
                online: !isBrowserOffline,
                action: () => workspaceApi.startV2(payload),
                fallbackOp: { method: 'POST', path: '/api/workspace/runs', body: payload },
              })
              request.current.key = ''
              setGoal('')
              setSelectedTaskId('')
              setSelectedNoteId('')
              setAckDirty(false)
              toast.success(
                outcome.queued
                  ? 'Đã xếp hàng phiên chạy — sẽ tự gửi ngay khi có mạng'
                  : 'Đã gửi phiên chạy tới máy',
              )
              return
            } else {
              const payload = {
                schemaVersion: 1,
                bindingId: binding.id,
                revisionId: binding.revisionId,
                goal: goal.trim(),
                clientRequestId: request.current.id,
              }
              const outcome = await runOrQueueWorkspaceMutation({
                online: !isBrowserOffline,
                action: () => workspaceApi.start(binding, goal.trim(), request.current.id),
                fallbackOp: { method: 'POST', path: '/api/workspace/runs', body: payload },
              })
              request.current.key = ''
              setGoal('')
              setSelectedTaskId('')
              setSelectedNoteId('')
              setAckDirty(false)
              toast.success(
                outcome.queued
                  ? 'Đã xếp hàng phiên chạy — sẽ tự gửi ngay khi có mạng'
                  : 'Đã gửi phiên chạy tới máy',
              )
              return
            }
          })
        }}
      >
        <h2 className="flex items-center gap-2 font-semibold text-ink">
          <Workflow className="text-accent-text" size={18} /> Phiên mới
        </h2>

        {binding ? (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium">Dự án và máy</p>
                {binding.branch && (
                  <Badge variant="info">
                    <GitBranch size={11} className="mr-1 inline" />Nhánh: {binding.branch}
                  </Badge>
                )}
              </div>
              <CustomSelect
                ariaLabel="Dự án và máy"
                value={binding.id}
                options={options}
                onChange={(v) => {
                  setSelected(v)
                  setRunModeOverride('')
                  setAckDirty(false)
                }}
                disabled={disabled}
                className="w-full"
              />
            </div>

            {hasV2Defs && selectedWfKey !== 'mock-review-v1' && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-ink">Chế độ làm việc trên máy</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {WORKSPACE_MODES.map((m) => {
                    const activeMode = effectiveMode === m.id
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          setRunModeOverride(m.id)
                          setAckDirty(false)
                        }}
                        className={`rounded-lg border px-2 py-2 text-center text-xs font-medium transition ${activeMode ? 'border-accent bg-accent/15 text-accent-text' : 'border-line bg-ground text-ink-body hover:bg-rail'}`}
                      >
                        {m.shortLabel}
                      </button>
                    )
                  })}
                </div>
                <dl className="space-y-1 rounded-lg border border-line bg-ground p-3 text-[11px] leading-4">
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 font-semibold text-ink">Tóm tắt tác động:</dt>
                    <dd className="text-ink-body">{modeMeta.whereRuns}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 text-ink-muted">Repo gốc:</dt>
                    <dd className="text-ink-body">{modeMeta.originImpact}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 text-ink-muted">Kết quả:</dt>
                    <dd className="text-ink-body">{modeMeta.output}</dd>
                  </div>
                </dl>
              </div>
            )}

            {dirtyCount > 0 && (
              <div className="space-y-2 rounded-lg border border-status-warn/40 bg-status-warn-soft p-3 text-xs">
                <p className="flex items-center gap-1.5 font-medium text-status-warn">
                  <AlertTriangle size={14} /> Có {dirtyCount} tệp đang sửa dở / chưa commit
                </p>
                {effectiveMode === 'direct' ? (
                  <>
                    <p className="text-ink-body">Đang chọn chạy <strong>Trực tiếp</strong> — thay đổi mới có thể xen với code đang làm dở. Khuyên chuyển sang Git Worktree.</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setRunModeOverride('worktree')
                          setAckDirty(false)
                        }}
                      >
                        <GitBranch size={13} /> Chuyển sang Git Worktree
                      </Button>
                      <label className="flex items-center gap-1.5 font-medium text-ink">
                        Vẫn sửa trực tiếp
                        <Switch checked={ackDirty} onCheckedChange={setAckDirty} aria-label="Vẫn sửa trực tiếp" />
                      </label>
                    </div>
                  </>
                ) : effectiveMode === 'worktree' ? (
                  <p className="text-ink-body">Đang dùng <strong>Git Worktree</strong> — nhánh mới sẽ tách từ commit đã lưu, code đang sửa dở được giữ nguyên 100%.</p>
                ) : (
                  <>
                    <p className="text-ink-body">FARO không tự stash. Chỉ commit đã lưu mới được đưa vào bản sao cô lập.</p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="font-medium text-ink">Chỉ dùng commit đã lưu</span>
                      <Switch checked={ackDirty} onCheckedChange={setAckDirty} aria-label="Chỉ dùng commit đã lưu" />
                    </div>
                  </>
                )}
              </div>
            )}

            {hasV2Defs && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium">Đội Agent</p>
                    <CustomSelect
                      ariaLabel="Đội Agent"
                      value={selectedTeamKey}
                      onChange={setSelectedTeamKey}
                      options={publishedTeams.map((t) => ({ value: `${t.id}@${t.version}`, label: `${t.name} v${t.version}` }))}
                      className="w-full"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium">Workflow</p>
                    <CustomSelect
                      ariaLabel="Workflow"
                      value={selectedWfKey}
                      onChange={(val) => {
                        setSelectedWfKey(val)
                        setTestPresetOverride('')
                      }}
                      options={[
                        ...publishedWorkflows.map((w) => ({
                          value: `${w.id}@${w.version}`,
                          label: `${w.name} v${w.version}`,
                          badge: isWorkflowReadOnly(w.spec as WorkflowSpec) ? 'Đọc' : 'Ghi',
                        })),
                        { value: 'mock-review-v1', label: 'Mô phỏng nhanh M1', badge: 'Sim' },
                      ]}
                      className="w-full"
                    />
                  </div>
                </div>

                {selectedWfKey !== 'mock-review-v1' && selectedWfSpec && (
                  <div className="space-y-2 rounded-lg border border-line bg-ground p-3 text-[11px]">
                    {selectedWfSpec.description && (
                      <p className="leading-4 text-ink-body">{selectedWfSpec.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-1">
                      {(selectedWfSpec.steps ?? []).map((s, idx) => (
                        <span key={s.id} className="inline-flex items-center gap-1">
                          {idx > 0 && <span className="text-ink-muted">→</span>}
                          <Badge variant={s.kind === 'approval' ? 'warning' : 'default'}>
                            {s.kind === 'approval'
                              ? s.action === 'edit_workspace'
                                ? 'A1'
                                : 'A2'
                              : s.id}
                          </Badge>
                        </span>
                      ))}
                    </div>
                    <p className="text-ink-muted">
                      Tối đa {selectedWfSpec.maxReworks} lần sửa lại · {selectedWfSpec.maxActiveMinutes} phút hoạt động
                    </p>
                  </div>
                )}

                {selectedWfKey !== 'mock-review-v1' && hasTestStep && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium">Test Preset cho bước kiểm thử</p>
                    <CustomSelect
                      ariaLabel="Test Preset"
                      value={selectedTestPreset}
                      onChange={setTestPresetOverride}
                      options={availablePresets.map((p) => ({
                        value: p,
                        label: p === 'unit' ? 'unit (mặc định)' : p,
                      }))}
                      className="w-full"
                    />
                  </div>
                )}

                {incompatibleBlocked && compatibility && (
                  <div className="space-y-2 rounded-lg border border-status-err/40 bg-status-err-soft p-3 text-xs text-status-err">
                    {compatibility.issues.map((issue) => (
                      <p key={issue} className="flex items-start gap-1.5">
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                        <span>{issue}</span>
                      </p>
                    ))}
                    {compatibleFallbackTeam && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedTeamKey(`${compatibleFallbackTeam.id}@${compatibleFallbackTeam.version}`)}
                      >
                        Chuyển sang đội tương thích ({compatibleFallbackTeam.name})
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}

            {(activeTasks.length > 0 || specNotes.length > 0) && hasV2Defs && selectedWfKey !== 'mock-review-v1' && (
              <div className="space-y-2 rounded-lg border border-line bg-ground p-3">
                <p className="text-xs font-medium text-ink">Đính kèm đặc tả từ Tasks Pro & Notes (tùy chọn)</p>
                {activeTasks.length > 0 && (
                  <CustomSelect
                    ariaLabel="Chọn Task"
                    value={selectedTaskId}
                    onChange={(tid) => {
                      setSelectedTaskId(tid)
                      const task = activeTasks.find((t) => t.id === tid)
                      if (task) {
                        if (!goal.trim()) setGoal(task.title.slice(0, 500))
                        if (task.linkedNoteId && !selectedNoteId) setSelectedNoteId(task.linkedNoteId)
                      }
                    }}
                    options={[
                      { value: '', label: 'Không gắn Task' },
                      ...activeTasks.map((t) => ({ value: t.id, label: t.title.slice(0, 60) })),
                    ]}
                    className="w-full"
                  />
                )}
                {specNotes.length > 0 && (
                  <CustomSelect
                    ariaLabel="Chọn Note đặc tả"
                    value={selectedNoteId}
                    onChange={setSelectedNoteId}
                    options={[
                      { value: '', label: 'Không gắn Note đặc tả' },
                      ...specNotes.map((n) => ({
                        value: n.id,
                        label: (n.title || '(Không tiêu đề)').slice(0, 60),
                      })),
                    ]}
                    className="w-full"
                  />
                )}
                {(selectedTaskObj || selectedNoteObj) && (
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {selectedTaskObj && (
                      <Badge variant="info">
                        Task: {(selectedTaskObj.subtasks ?? []).filter((s) => s.done).length}/{(selectedTaskObj.subtasks ?? []).length} mục
                      </Badge>
                    )}
                    {selectedNoteObj && (
                      <Badge variant="success">
                        Note: {(selectedNoteObj.title || '(Không tiêu đề)').slice(0, 32)}
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs font-medium" htmlFor="aw-goal">Mục tiêu</label>
              <Textarea id="aw-goal" maxLength={500} rows={4} disabled={disabled} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Ví dụ, rà soát báo cáo quý" />
              <p className="text-xs leading-5 text-ink-muted">Mục tiêu được lưu trên FARO. Source, đường dẫn, diff và secret chỉ ở máy local.</p>
            </div>

            {providerWarnings.length > 0 && (
              <div className="space-y-1 rounded-lg border border-status-warn/40 bg-status-warn-soft p-3 text-xs text-status-warn">
                {providerWarnings.map((w) => (
                  <p key={w} className="flex items-start gap-1.5">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span>{w}</span>
                  </p>
                ))}
              </div>
            )}

            {!online && !isBrowserOffline && <p className="text-xs text-status-warn">Máy đang ngoại tuyến. Khởi động Workspace Agent để tiếp tục.</p>}
            {isBrowserOffline && <p className="text-xs text-status-warn">Đang offline — phiên sẽ được xếp hàng và tự gửi khi có mạng.</p>}
            {occupied && <p className="text-xs text-status-warn">Máy đã có một phiên đang hoạt động.</p>}

            <Button type="submit" variant="primary" className="h-11 w-full" disabled={submitBlocked}>
              <Play size={15} /> {isBrowserOffline ? 'Xếp hàng phiên (offline)' : hasV2Defs && selectedWfKey !== 'mock-review-v1' ? 'Khởi chạy phiên' : 'Chạy mô phỏng'}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm leading-6 text-ink-muted">Kết nối máy và đăng ký một dự án Git để chạy thử quy trình từ web.</p>
            <Button variant="primary" onClick={setup}>
              <Laptop size={15} /> Thiết lập máy
            </Button>
          </>
        )}
      </form>

      <section className={card}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 className="font-semibold text-ink">Phiên gần đây</h2>
          <Badge variant={running ? 'info' : 'default'}>{running} đang hoạt động</Badge>
        </div>
        {!data.runs.length && (
          <div className="p-6 text-sm leading-6 text-ink-muted">
            Chưa có phiên nào. Khi bắt đầu, bạn có thể theo dõi tiến trình, so sánh mốc C0/C1/C2 và duyệt từ điện thoại.
          </div>
        )}
        <ul>
          {data.runs.map((run) => (
            <RunCard
              key={run.id}
              run={run}
              data={data}
              online={data.online.includes(run.machineId)}
              disabled={disabled}
              submit={submit}
              onOpenApproval={onOpenApproval}
              onInspectLocal={() => setReportRun(run)}
              onRestore={(r, cp) => {
                setRestoreTarget({ run: r, cp })
                setRestoreGoal(`Tiếp tục từ ${cp.kind} lần ${cp.attempt}: ${r.goal}`.slice(0, 500))
              }}
            />
          ))}
        </ul>
      </section>

      <Dialog open={!!restoreTarget} onOpenChange={(open) => { if (!open) setRestoreTarget(null) }}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Tạo Run mới từ mốc {restoreTarget?.cp.kind}</DialogTitle>
            <DialogDescription>
              Run mới tạo bản sao độc lập từ mốc đã chọn, không kế thừa quyền duyệt cũ và giữ nguyên lịch sử Run trước.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-5 py-4 text-xs">
            <p className="text-ink-body">
              Nguồn: <strong className="font-mono">{restoreTarget?.run.id.slice(0, 8)} / {restoreTarget?.cp.kind} lần {restoreTarget?.cp.attempt}</strong>
            </p>
            <label className="block space-y-1 font-medium text-ink">
              Mục tiêu cho Run mới
              <Textarea rows={3} maxLength={500} value={restoreGoal} onChange={(e) => setRestoreGoal(e.target.value)} />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreTarget(null)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={disabled || !restoreTarget || !restoreGoal.trim()}
              onClick={() => {
                if (!restoreTarget) return
                const { run, cp } = restoreTarget
                void submit(async () => {
                  const payload = {
                    schemaVersion: 1,
                    bindingId: run.bindingId,
                    goal: restoreGoal.trim(),
                    clientRequestId: crypto.randomUUID(),
                    team: { id: run.teamId || 'java-review', version: run.teamVersion || 1 },
                    workflow: { id: run.workflowId || 'feature', version: run.workflowVersion || 1 },
                    input: { kind: 'checkpoint' as const, parentRunId: run.id, sourceCheckpointId: cp.id },
                  }
                  const outcome = await runOrQueueWorkspaceMutation({
                    online: !isBrowserOffline,
                    action: () => workspaceApi.startV2(payload),
                    fallbackOp: { method: 'POST', path: '/api/workspace/runs', body: payload },
                  })
                  toast.success(
                    outcome.queued
                      ? 'Đã xếp hàng Run khôi phục — sẽ tự gửi khi có mạng'
                      : 'Đã tạo Run mới từ checkpoint',
                  )
                  setRestoreTarget(null)
                })
              }}
            >
              Khởi chạy từ mốc
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LocalRunReportDialog
        runId={reportRun?.id ?? null}
        run={reportRun}
        onClose={() => setReportRun(null)}
      />
    </div>
  )
}
