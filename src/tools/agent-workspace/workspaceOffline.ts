import {
  enqueueOp,
  getSnapshot,
  isOfflineLikeError,
  notifyDataChanged,
  setSnapshot,
  type PendingOp,
} from '@/shared/lib/localCache'
import type {
  ApprovalItem,
  DefinitionRecord,
  Run,
  Snapshot,
} from './workspaceApi'

export const WORKSPACE_CHANNEL = 'workspace:remote'

export interface CachedWorkspaceSnapshot {
  snapshot: Snapshot
  cachedAt: number
}

function cacheKey(uid: string | null | undefined): string {
  return `workspace:snapshot:${(uid || 'anon').trim()}`
}

export async function loadCachedWorkspaceSnapshot(
  uid: string | null | undefined,
): Promise<CachedWorkspaceSnapshot | null> {
  const rec = await getSnapshot<CachedWorkspaceSnapshot>(cacheKey(uid))
  if (!rec || typeof rec !== 'object' || !rec.snapshot) return null
  return rec
}

export async function saveCachedWorkspaceSnapshot(
  uid: string | null | undefined,
  snapshot: Snapshot,
): Promise<void> {
  await setSnapshot<CachedWorkspaceSnapshot>(cacheKey(uid), {
    snapshot,
    cachedAt: Date.now(),
  })
}

export function nextDefinitionVersion(
  snapshot: Snapshot | undefined,
  kind: DefinitionRecord['kind'],
  id: string,
): number {
  let maxVersion = 0
  for (const def of snapshot?.definitions ?? []) {
    if (def.kind === kind && def.id === id && def.version > maxVersion) {
      maxVersion = def.version
    }
  }
  return maxVersion + 1
}

export function describePendingWorkspaceOp(op: PendingOp): string {
  const body = (op.body && typeof op.body === 'object' ? op.body : {}) as Record<string, unknown>
  if (op.path === '/api/workspace/runs') {
    const goal = typeof body.goal === 'string' ? body.goal.trim().slice(0, 48) : 'Phiên mới'
    return `Khởi chạy phiên: ${goal}`
  }
  const stopMatch = op.path.match(/^\/api\/workspace\/runs\/([^/]+)\/stop$/)
  if (stopMatch) {
    return `Dừng phiên ${decodeURIComponent(stopMatch[1]).slice(0, 8)}`
  }
  const cpMatch = op.path.match(/^\/api\/workspace\/runs\/([^/]+)\/checkpoint-requests$/)
  if (cpMatch) {
    return `Lưu mốc phiên ${decodeURIComponent(cpMatch[1]).slice(0, 8)}`
  }
  const delBindMatch = op.path.match(/^\/api\/workspace\/bindings\/([^/]+)\/delete$/)
  if (delBindMatch) {
    return `Gỡ dự án ${decodeURIComponent(delBindMatch[1]).slice(0, 8)}`
  }
  const apMatch = op.path.match(/^\/api\/workspace\/approvals\/([^/]+)\/decision$/)
  if (apMatch) {
    const decision = String(body.decision || '')
    const label =
      decision === 'approve'
        ? 'Duyệt'
        : decision === 'request_changes'
          ? 'Yêu cầu sửa'
          : 'Từ chối'
    return `Quyết định duyệt (${label})`
  }
  if (op.path === '/api/workspace/definitions') {
    const kind = String(body.kind || 'config')
    const name = String(body.name || body.id || '')
    return `Lưu ${kind}: ${name.slice(0, 36)}`
  }
  if (op.path === '/api/workspace/definitions/publish') {
    const kind = String(body.kind || 'config')
    const id = String(body.id || '')
    const ver = body.version ? ` v${String(body.version)}` : ''
    return `Xuất bản ${kind}: ${id}${ver}`
  }
  return `Thao tác: ${op.path}`
}

export function applyPendingWorkspaceOps(snapshot: Snapshot, ops: PendingOp[]): Snapshot {
  if (ops.length === 0) return snapshot
  let bindings = [...snapshot.bindings]
  let runs = [...snapshot.runs]
  let definitions = [...(snapshot.definitions ?? [])]
  let approvals = [...(snapshot.approvals ?? [])]

  for (const op of ops) {
    if (op.channel !== WORKSPACE_CHANNEL) continue
    const body = (op.body && typeof op.body === 'object' ? op.body : {}) as Record<string, unknown>

    if (op.path === '/api/workspace/definitions' && op.method === 'POST') {
      const kind = body.kind as DefinitionRecord['kind'] | undefined
      const id = typeof body.id === 'string' ? body.id : ''
      const name = typeof body.name === 'string' ? body.name : id
      const version =
        typeof body.version === 'number' && body.version >= 1
          ? body.version
          : nextDefinitionVersion({ ...snapshot, definitions }, kind || 'agent', id)
      if (!kind || !id) continue
      const nextDef: DefinitionRecord = {
        kind,
        id,
        version,
        name,
        state: 'draft',
        builtIn: false,
        spec: (body.spec ?? {}) as DefinitionRecord['spec'],
        updatedAt: op.createdAt,
      }
      const existingIdx = definitions.findIndex(
        (d) => d.kind === kind && d.id === id && d.version === version,
      )
      if (existingIdx >= 0) {
        if (definitions[existingIdx].state === 'draft') definitions[existingIdx] = nextDef
      } else {
        definitions = [nextDef, ...definitions]
      }
      continue
    }

    if (op.path === '/api/workspace/definitions/publish' && op.method === 'POST') {
      const kind = body.kind as DefinitionRecord['kind'] | undefined
      const id = typeof body.id === 'string' ? body.id : ''
      const version = Number(body.version) || 0
      definitions = definitions.map((d) =>
        d.kind === kind && d.id === id && d.version === version
          ? { ...d, state: 'published', updatedAt: op.createdAt }
          : d,
      )
      continue
    }

    if (op.path === '/api/workspace/runs' && op.method === 'POST') {
      const bindingId = typeof body.bindingId === 'string' ? body.bindingId : ''
      const goal = typeof body.goal === 'string' ? body.goal.trim() : ''
      const reqId = typeof body.clientRequestId === 'string' ? body.clientRequestId : String(op.id ?? op.createdAt)
      if (!bindingId || !goal) continue
      const alreadyExists = runs.some(
        (r) => r.bindingId === bindingId && r.goal === goal && r.phase === 'queued',
      )
      if (alreadyExists) continue
      const binding = bindings.find((b) => b.id === bindingId)
      const machine = snapshot.machines.find((m) => m.id === binding?.machineId)
      const team = body.team as { id?: string; version?: number } | undefined
      const workflow = body.workflow as { id?: string; version?: number } | undefined
      const optimisticRun: Run = {
        id: `offline-${reqId.slice(0, 12)}`,
        machineId: binding?.machineId ?? '',
        machine: machine?.alias ?? 'Máy local',
        project: binding?.alias ?? 'Dự án',
        bindingId,
        goal,
        workflow: workflow?.id ? `${workflow.id}:v${workflow.version ?? 1}` : 'mock-review-v1',
        phase: 'queued',
        stop: 0,
        seq: 0,
        createdAt: op.createdAt,
        updatedAt: op.createdAt,
        teamId: team?.id ?? null,
        teamVersion: team?.version ?? null,
        workflowId: workflow?.id ?? null,
        workflowVersion: workflow?.version ?? null,
        workspaceMode: typeof body.workspaceMode === 'string' ? (body.workspaceMode as Run['workspaceMode']) : binding?.workspaceMode,
        pendingOfflineOpId: op.id,
      }
      runs = [optimisticRun, ...runs]
      continue
    }

    const stopMatch = op.path.match(/^\/api\/workspace\/runs\/([^/]+)\/stop$/)
    if (stopMatch) {
      const runId = decodeURIComponent(stopMatch[1])
      runs = runs.map((r) => {
        if (r.id !== runId) return r
        const cancelNow = r.phase === 'queued' || r.phase === 'waiting_approval'
        return { ...r, stop: 1, phase: cancelNow ? 'cancelled' : r.phase }
      })
      continue
    }

    const cpMatch = op.path.match(/^\/api\/workspace\/runs\/([^/]+)\/checkpoint-requests$/)
    if (cpMatch) {
      const runId = decodeURIComponent(cpMatch[1])
      const reqId = typeof body.clientRequestId === 'string' ? body.clientRequestId : 'offline-cp'
      runs = runs.map((r) => (r.id === runId ? { ...r, checkpointReqId: reqId } : r))
      continue
    }

    const delBindMatch = op.path.match(/^\/api\/workspace\/bindings\/([^/]+)\/delete$/)
    if (delBindMatch) {
      const bindId = decodeURIComponent(delBindMatch[1])
      bindings = bindings.filter((b) => b.id !== bindId)
      continue
    }

    const apMatch = op.path.match(/^\/api\/workspace\/approvals\/([^/]+)\/decision$/)
    if (apMatch) {
      const apId = decodeURIComponent(apMatch[1])
      const decision = body.decision as ApprovalItem['pendingOfflineDecision']
      if (!decision) continue
      const nextStatus: ApprovalItem['status'] =
        decision === 'approve'
          ? 'approved'
          : decision === 'request_changes'
            ? 'changes_requested'
            : 'rejected'
      approvals = approvals.map((a) =>
        a.id === apId
          ? { ...a, status: nextStatus, pendingOfflineDecision: decision, updatedAt: op.createdAt }
          : a,
      )
    }
  }

  return {
    ...snapshot,
    bindings,
    runs,
    definitions,
    approvals,
  }
}

export async function runOrQueueWorkspaceMutation<T>(options: {
  online: boolean
  action: () => Promise<T>
  fallbackOp: { method: PendingOp['method']; path: string; body?: unknown }
}): Promise<{ queued: true; opId: number } | { queued: false; result: T }> {
  const isBrowserOnline = typeof navigator === 'undefined' ? options.online : options.online && navigator.onLine
  if (isBrowserOnline) {
    try {
      const result = await options.action()
      return { queued: false, result }
    } catch (err) {
      if (!isOfflineLikeError(err)) throw err
    }
  }
  const opId = await enqueueOp({
    channel: WORKSPACE_CHANNEL,
    method: options.fallbackOp.method,
    path: options.fallbackOp.path,
    body: options.fallbackOp.body,
  })
  notifyDataChanged(WORKSPACE_CHANNEL)
  return { queued: true, opId }
}
