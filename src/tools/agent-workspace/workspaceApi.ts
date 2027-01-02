import { apiRequest } from '@/shared/lib/apiClient'
import type { WorkspaceMode } from './workspaceModes'

export type { WorkspaceMode }

export const phases = {
  queued: 'Đợi máy nhận',
  preflight: 'Kiểm tra dự án',
  planning: 'Lập kế hoạch',
  reviewing: 'Rà soát',
  running: 'Đang thực thi',
  waiting_approval: 'Chờ duyệt',
  blocked: 'Cần xử lý',
  stopping: 'Đang dừng',
  succeeded: 'Hoàn tất',
  failed: 'Không thể chạy',
  cancelled: 'Đã dừng',
  expired: 'Hết hạn nhận',
} as const

export type RunPhase = keyof typeof phases

export interface TimelineEntry {
  ts: number
  stepId: string
  role: string
  attempt: number
  status: string
  summary: string
}

export interface Run {
  id: string
  machineId: string
  machine: string
  project: string
  bindingId: string
  goal: string
  workflow?: string
  phase: RunPhase
  stop: number
  seq: number
  createdAt: number
  updatedAt: number
  teamId?: string | null
  teamVersion?: number | null
  workflowId?: string | null
  workflowVersion?: number | null
  stepId?: string | null
  attempt?: number | null
  maxReworks?: number | null
  parentRunId?: string | null
  sourceCheckpointId?: string | null
  sourceTaskId?: string | null
  checkpointReqId?: string | null
  workspaceMode?: WorkspaceMode
  timeline?: TimelineEntry[]
  pendingOfflineOpId?: number
}

export interface Binding {
  id: string
  machineId: string
  alias: string
  revisionId: string
  dirtyCount?: number
  cliReady?: boolean
  presets?: string[]
  workspaceMode?: WorkspaceMode
  branch?: string
}

export interface AgentSpec {
  cli: string
  model?: string
  maxAccess: 'read' | 'workspace-write'
  promptSummary: string
  skills: string[]
  allowedAreas: string[]
}

export interface ProviderCapability {
  id: string
  kind: 'codex-stdio' | 'claude-cli' | 'gemini-cli' | 'generic-cli' | 'sim'
  ready: boolean
  supportsWrite: boolean
}

export interface MachineCapabilities {
  machineId: string
  agentVersion: string
  providers: ProviderCapability[]
  presets: string[]
  writeEnabledBindings: string[]
  updatedAt: number
}

export interface MetricsDay {
  day: string
  runsCreated: number
  runsSucceeded: number
  runsFailed: number
  runsBlocked: number
  approvalsDecided: number
  eventsProcessed: number
}

export interface WorkspaceMetrics {
  days: MetricsDay[]
  totals: {
    runsCreated: number
    runsSucceeded: number
    runsFailed: number
    runsBlocked: number
    approvalsDecided: number
    eventsProcessed: number
  }
  quotaBudget: {
    workerDailyTarget: number
    d1WritesDailyTarget: number
  }
}

export interface TeamMemberSpec {
  role: string
  agentId: string
  agentVersion: number
  maxAccess: 'read' | 'workspace-write'
}

export interface TeamSpec {
  lead: string
  members: TeamMemberSpec[]
}

export interface WorkflowStepSpec {
  id: string
  kind: 'agent' | 'approval' | 'test' | 'exportPatch'
  role?: string
  out?: string
  action?: 'edit_workspace' | 'export_patch'
  presetId?: string
  onFail?: string
  onReject?: string
  instruction?: string
}

export interface WorkflowSpec {
  description?: string
  maxReworks: number
  maxActiveMinutes: number
  steps: WorkflowStepSpec[]
}

export interface DefinitionRecord {
  kind: 'agent' | 'team' | 'workflow'
  id: string
  version: number
  name: string
  state: 'draft' | 'published' | 'archived'
  builtIn: boolean
  spec: AgentSpec | TeamSpec | WorkflowSpec | Record<string, unknown>
  updatedAt: number
}

export interface CheckpointItem {
  id: string
  runId: string
  machineId: string
  bindingId: string
  kind: 'C0' | 'C1' | 'C2' | 'manual'
  label: string
  stepId: string
  attempt: number
  changedFiles: number
  additions: number
  deletions: number
  testsPassed?: number | null
  testsTotal?: number | null
  reviewVerdict?: 'pass' | 'changes_requested' | null
  digest: string
  pinned: boolean
  availability: 'ready' | 'unavailable'
  createdAt: number
}

export interface ApprovalScope {
  workspaceMode?: WorkspaceMode
  branch?: string
  allowedAreas?: string[]
  maxReworks?: number
  maxActiveMinutes?: number
  testPresets?: string[]
  changedFiles?: number
  additions?: number
  deletions?: number
  testsPassed?: number
  testsTotal?: number
  reviewVerdict?: string
}

export interface ApprovalItem {
  id: string
  runId: string
  machineId: string
  bindingId: string
  machine: string
  project: string
  runGoal: string
  workflow?: string
  stepId: string
  attempt: number
  actionKind: 'edit_workspace' | 'export_patch'
  actionId: string
  checkpointId: string
  checkpointDigest: string
  scope: ApprovalScope
  status:
    | 'pending'
    | 'approved'
    | 'changes_requested'
    | 'rejected'
    | 'claimed'
    | 'completed'
    | 'expired'
    | 'superseded'
    | 'cancelled'
  reasonCode?: string | null
  version: number
  expiresAt: number
  decidedAt?: number | null
  claimedAt?: number | null
  completedAt?: number | null
  createdAt: number
  updatedAt: number
  requiresReauth?: boolean
  pendingOfflineDecision?: 'approve' | 'request_changes' | 'reject'
}

export interface Snapshot {
  machines: { id: string; alias: string; generation?: number }[]
  bindings: Binding[]
  online: string[]
  runs: Run[]
  definitions?: DefinitionRecord[]
  checkpoints?: CheckpointItem[]
  approvals?: ApprovalItem[]
  capabilities?: MachineCapabilities[]
  metrics?: WorkspaceMetrics
  serverNow?: number
}

export type Pairing = { code: string; expiresAt: number }

export function active(run: Run) {
  return [
    'queued',
    'preflight',
    'planning',
    'reviewing',
    'running',
    'waiting_approval',
    'blocked',
    'stopping',
  ].includes(run.phase)
}

const base = '/api/workspace/'
function post<T>(route: string, body: object = {}) {
  return apiRequest<T>(base + route, {
    method: 'POST',
    cache: 'no-store',
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
}

export const workspaceApi = {
  overview: (signal: AbortSignal) =>
    apiRequest<Snapshot>(base + 'overview', { cache: 'no-store', signal }),
  pair: (alias: string) => post<Pairing>('pairings', { alias }),
  revoke: (id: string) => post('machines/' + encodeURIComponent(id) + '/revoke'),
  start: (binding: Binding, goal: string, clientRequestId: string) =>
    post<{ id: string }>('runs', {
      schemaVersion: 1,
      bindingId: binding.id,
      revisionId: binding.revisionId,
      goal,
      clientRequestId,
    }),
  startV2: (params: {
    bindingId: string
    goal: string
    clientRequestId: string
    taskId?: string
    noteId?: string
    team: { id: string; version: number }
    workflow: { id: string; version: number }
    workspaceMode?: WorkspaceMode
    testPreset?: string
    input:
      | { kind: 'registeredRevision'; revisionId: string }
      | { kind: 'checkpoint'; parentRunId: string; sourceCheckpointId: string }
  }) =>
    post<{ id: string }>('runs', {
      schemaVersion: 1,
      ...params,
    }),
  stop: (id: string) => post('runs/' + encodeURIComponent(id) + '/stop'),
  deleteBinding: (id: string) => post<{ ok: boolean }>('bindings/' + encodeURIComponent(id) + '/delete'),
  emergencyStop: () => post<{ ok: boolean; cancelledRuns: number }>('emergency-stop'),
  metrics: (signal: AbortSignal) =>
    apiRequest<WorkspaceMetrics>(base + 'metrics', { cache: 'no-store', signal }),
  requestCheckpoint: (runId: string, clientRequestId: string) =>
    post<{ checkpointReqId: string }>('runs/' + encodeURIComponent(runId) + '/checkpoint-requests', {
      clientRequestId,
    }),
  saveDefinition: (body: {
    kind: 'agent' | 'team' | 'workflow'
    id: string
    version?: number
    name: string
    spec: AgentSpec | TeamSpec | WorkflowSpec
  }) => post<{ kind: string; id: string; version: number; state: string }>('definitions', body),
  publishDefinition: (body: { kind: 'agent' | 'team' | 'workflow'; id: string; version: number }) =>
    post<{ kind: string; id: string; version: number; state: string }>('definitions/publish', body),
  decideApproval: (
    id: string,
    body: {
      decision: 'approve' | 'request_changes' | 'reject'
      expectedVersion: number
      actionId: string
      clientRequestId: string
      reasonCode?: string
      password?: string
    },
  ) =>
    post<{ id: string; status: string; version: number }>(
      'approvals/' + encodeURIComponent(id) + '/decision',
      body,
    ),
}
