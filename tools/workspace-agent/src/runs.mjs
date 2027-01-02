import { codedError, localPath, nextEvent, openJournal, readState, writeRawAtomic } from './state.mjs'
import { captureCheckpoint, exportVerifiedPatch, reconcileOrphanCheckpoints, restoreCheckpointToWorkspace, runDir } from './checkpoints.mjs'
import { dirname, join } from 'node:path'
import { createGitWorktree, createIsolatedClone, head, inspectRepoState, listDirectChangedPaths, normalizeWorkspaceMode, scanWorkingTree, snapshotOriginRepo, verifyOriginUntouched } from './repository.mjs'
import { randomUUID } from 'node:crypto'
import { loadPresets, loadProviders } from './providers.mjs'
import { appendLiveChunk, beginLiveStep, finishLiveStep } from './live.mjs'
import { parseReviewVerdict, runProviderStep, runTestPreset } from './execution.mjs'
import { buildRolePrompt } from './prompts.mjs'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { isTransientCloudError } from './outbox.mjs'


const TERMINAL_PHASES = new Set(['succeeded', 'failed', 'cancelled', 'blocked'])

function isOfflineContinuablePhase(run) {
  if (!run || run.workflow === 'mock-review-v1') return false
  if (run.phase === 'preflight' || run.phase === 'running') return true
  return false
}

export async function flushRunRpcQueue(dir, api, runId, journal) {
  let saved = journal.get(runId)
  if (!saved || !Array.isArray(saved.v2RpcQueue) || saved.v2RpcQueue.length === 0) return { flushed: 0, conflict: false }
  let flushed = 0
  while (saved.v2RpcQueue.length > 0) {
    const headOp = saved.v2RpcQueue[0]
    try {
      const ack = await api(headOp.path, headOp.body)
      saved.v2RpcQueue.shift()
      if (headOp.kind === 'event' && typeof ack?.seq === 'number') {
        saved.seq = ack.seq
      }
      if (saved.v2RpcQueue.length === 0 && saved.cachedRun && TERMINAL_PHASES.has(saved.cachedRun.phase)) {
        saved.cachedRun = null
      }
      journal.save(runId, saved)
      flushed += 1
    } catch (err) {
      if (err?.status === 401 || err?.status === 403 || isTransientCloudError(err)) {
        throw err
      }
      // Permanent 4xx (e.g. 409/410/404 because run was stopped/changed remotely while offline):
      // drop stale local RPC queue and let next inbox poll reconcile authoritative Cloud state.
      saved.v2RpcQueue = []
      saved.cachedRun = null
      journal.save(runId, saved)
      return { flushed, conflict: true }
    }
  }
  return { flushed, conflict: false }
}

function listJournalRunIds(dir) {
  if (!existsSync(dir)) return []
  const ids = []
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('run-') || !name.endsWith('.json')) continue
    const id = name.slice('run-'.length, -'.json'.length)
    if (/^[a-zA-Z0-9-]+$/.test(id)) ids.push(id)
  }
  return ids
}

function findOfflineContinuableRun(dir, journal) {
  for (const id of listJournalRunIds(dir)) {
    try {
      const saved = journal.get(id)
      if (isOfflineContinuablePhase(saved?.cachedRun)) return saved.cachedRun
    } catch {
      /* ignore corrupt journal entry */
    }
  }
  return null
}

async function tickV2(dir, api, run, journal, binding, simHooks = {}, opts = {}) {
  const isOfflineFallback = Boolean(opts.isOfflineFallback)
  const route = 'runs/' + run.id + '/'
  const manifest = run.spec?.manifest
  if (!manifest || !Array.isArray(manifest.steps)) {
    throw codedError('BAD_MANIFEST', 'Thiếu manifest hợp lệ cho Run.')
  }
  const stopFlag = !!run.stop || journal.isStopped(run.id)
  const saved = journal.get(run.id) || { claimId: journal.claim(run.id), seq: 0, pending: null }
  const claimId = saved.claimId
  let currentSeq = Number(run.seq) || Number(saved.seq) || 0

  const enqueueAndFlushRpcs = async (rpcs, nextCachedPatch = {}, resultPhase = null) => {
    const cur = journal.get(run.id) || { claimId, seq: currentSeq, pending: null }
    const queue = Array.isArray(cur.v2RpcQueue) ? [...cur.v2RpcQueue] : []
    for (const r of rpcs) queue.push(r)
    const nextPhase = resultPhase ?? cur.cachedRun?.phase ?? run.phase
    const nextCached = {
      ...(cur.cachedRun || run),
      ...nextCachedPatch,
      seq: currentSeq,
      phase: nextPhase,
    }
    const clearCachedNow = TERMINAL_PHASES.has(nextPhase) && !isOfflineFallback
    journal.save(run.id, {
      ...cur,
      seq: currentSeq,
      pending: null,
      v2: state,
      v2RpcQueue: queue,
      cachedRun: nextCached,
    })
    if (!isOfflineFallback) {
      try {
        const res = await flushRunRpcQueue(dir, api, run.id, journal)
        if (clearCachedNow && !res.conflict) {
          const after = journal.get(run.id)
          if (after && (!after.v2RpcQueue || after.v2RpcQueue.length === 0)) {
            journal.save(run.id, { ...after, cachedRun: null })
          }
        }
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) throw err
        // Network dropped mid-send: RPCs + checkpoints remain durably queued in v2RpcQueue.
      }
    }
    return nextPhase
  }

  const postEvent = async (phase, extra = {}, preRpcs = []) => {
    currentSeq += 1
    const seq = currentSeq
    const payload = { claimId, seq, phase, ...extra }
    const nextSpec = extra.fulfilledCheckpointReqId && run.spec
      ? { ...run.spec, checkpointReqId: null }
      : run.spec
    const rpcs = [...preRpcs, { kind: 'event', path: route + 'events', body: payload }]
    return enqueueAndFlushRpcs(rpcs, { spec: nextSpec }, phase)
  }

  if (stopFlag) {
    if (run.phase === 'running' || run.phase === 'preflight') {
      await postEvent('stopping', { entry: { ts: Date.now(), stepId: 'stop', role: 'system', attempt: saved.v2?.attempt ?? 1, status: 'stopping', summary: 'Đang dừng phiên' } })
      return 'stopping'
    }
    await postEvent('cancelled', { entry: { ts: Date.now(), stepId: 'stop', role: 'system', attempt: saved.v2?.attempt ?? 1, status: 'cancelled', summary: 'Đã dừng an toàn' } })
    journal.clearStop(run.id)
    return 'cancelled'
  }

  const rDir = runDir(dir, run.id)
  const workDir = join(rDir, 'working')
  const workspaceMode = normalizeWorkspaceMode(
    run.spec.sourceCheckpointId ? 'isolated-clone' : (manifest.workspaceMode || binding?.workspaceMode || 'isolated-clone'),
  )
  const isDirect = workspaceMode === 'direct'
  const isWorktree = workspaceMode === 'worktree'
  const state = saved.v2 || {
    stepIdx: 0,
    attempt: 1,
    reworks: 0,
    activeMs: 0,
    c0Id: null,
    c1Id: null,
    c2Id: null,
    actionId: null,
    lastApprovalId: null,
    lastPlanFile: null,
    lastTestOutputFile: null,
    lastTestFailure: null,
    lastReviewFeedback: null,
    ownerFeedback: null,
    testPassed: null,
    testTotal: null,
    reviewVerdict: null,
    baseCommit: null,
    workingDir: null,
    branch: null,
    worktreeBranch: null,
    c0Paths: [],
  }
  const activeWorkDir = state.workingDir || workDir
  const persistV2 = () => journal.save(run.id, { ...journal.get(run.id), v2: state })

  // Preflight: prepare workspace according to mode (direct / worktree / isolated-clone) + C0 checkpoint.
  if (run.phase === 'preflight') {
    if (!binding) {
      await postEvent('failed', { entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'failed', summary: 'Không tìm thấy cấu hình dự án local' } })
      return 'failed'
    }
    try {
      reconcileOrphanCheckpoints(dir, run.id)
      const repoState = inspectRepoState(binding.root)
      if (!run.spec.sourceCheckpointId && !isDirect && repoState.commit !== binding.head) {
        await postEvent('failed', { entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'failed', summary: 'HEAD đã thay đổi, cần đăng ký lại' } })
        return 'failed'
      }
      state.baseCommit = repoState.commit
      state.branch = repoState.branch || ''
      state.bindingId = run.bindingId
      state.root = binding.root
      state.workspaceMode = workspaceMode
      let readyMsg = 'Đã tạo bản sao cô lập và mốc C0'
      if (run.spec.parentRunId && run.spec.sourceCheckpointId) {
        const src = restoreCheckpointToWorkspace(dir, binding.root, run.spec.parentRunId, run.spec.sourceCheckpointId, workDir)
        state.baseCommit = src.baseCommit
        state.workingDir = workDir
      } else if (isDirect) {
        state.workingDir = binding.root
        state.c0Paths = listDirectChangedPaths(binding.root)
        readyMsg = `Chế độ Trực tiếp trên nhánh ${state.branch} · đã lưu mốc đối chiếu C0`
      } else if (isWorktree) {
        const wtDest = join(rDir, 'worktree')
        const wt = createGitWorktree(binding.root, repoState.commit, wtDest, 'faro/' + run.id.slice(0, 12))
        state.workingDir = wt.workDir
        state.worktreeBranch = wt.branch
        writeRawAtomic(join(rDir, 'worktree-meta.json'), JSON.stringify({
          runId: run.id,
          alias: binding.alias || '',
          root: binding.root,
          workDir: wt.workDir,
          branch: wt.branch,
          createdAt: Date.now(),
        }))
        readyMsg = `Đã tạo Git Worktree nhánh ${wt.branch} và mốc C0`
      } else {
        createIsolatedClone(binding.root, binding.head, workDir)
        state.workingDir = workDir
      }
      const c0 = captureCheckpoint(dir, { runId: run.id, workingDir: state.workingDir, baseCommit: state.baseCommit }, {
        kind: 'C0',
        label: run.spec.sourceCheckpointId ? 'Khôi phục từ mốc cũ' : 'Bản gốc',
        stepId: 'preflight',
        attempt: 1,
        directMode: isDirect,
        preExistingPaths: isDirect ? state.c0Paths : [],
      })
      state.c0Id = c0.id
      state.c0Digest = c0.digest
      persistV2()
      await postEvent('running', {
        stepId: manifest.steps[0]?.id ?? 'plan',
        attempt: 1,
        checkpoint: c0,
        entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'ready', summary: readyMsg },
      })
      return 'running'
    } catch (error) {
      await postEvent('blocked', { entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'blocked', summary: (error.code || 'PREFLIGHT_ERROR') } })
      return 'blocked'
    }
  }

  // Handle manual checkpoint request at safe step boundary.
  if (run.spec.checkpointReqId && run.phase === 'running') {
    const manual = captureCheckpoint(dir, { runId: run.id, workingDir: activeWorkDir, baseCommit: state.baseCommit }, {
      kind: 'manual',
      label: 'Mốc thủ công',
      stepId: manifest.steps[state.stepIdx]?.id ?? 'manual',
      attempt: state.attempt,
      directMode: isDirect,
      preExistingPaths: isDirect ? state.c0Paths : [],
    })
    await postEvent('running', {
      checkpoint: manual,
      fulfilledCheckpointReqId: run.spec.checkpointReqId,
      entry: { ts: Date.now(), stepId: 'manual', role: 'system', attempt: state.attempt, status: 'saved', summary: 'Đã lưu mốc thủ công' },
    })
    return 'running'
  }

  const step = manifest.steps[state.stepIdx]
  if (!step) {
    await postEvent('succeeded', { entry: { ts: Date.now(), stepId: 'done', role: 'system', attempt: state.attempt, status: 'succeeded', summary: 'Hoàn tất workflow' } })
    return 'succeeded'
  }

  if (step.kind === 'approval') {
    const activeAp = run.activeApproval
    if (!state.actionId || activeAp?.actionId !== state.actionId) {
      const cpId = step.action === 'export_patch' ? state.c2Id : state.c0Id
      const cpDigest = step.action === 'export_patch' ? state.c2Digest : state.c0Digest
      const actionId = 'act-' + randomUUID()
      const scope = step.action === 'export_patch'
        ? {
            workspaceMode,
            branch: state.worktreeBranch || state.branch || '',
            changedFiles: state.changedFiles ?? 0,
            additions: state.additions ?? 0,
            deletions: state.deletions ?? 0,
            testsPassed: state.testPassed ?? 0,
            testsTotal: state.testTotal ?? 0,
            reviewVerdict: state.reviewVerdict ?? 'pass',
          }
        : {
            workspaceMode,
            branch: state.worktreeBranch || state.branch || '',
            allowedAreas: (manifest.roles.find(r => r.effectiveAccess === 'workspace-write')?.allowedAreas ?? ['src']).slice(0, 6),
            maxReworks: manifest.maxReworks,
            maxActiveMinutes: manifest.maxActiveMinutes,
            testPresets: manifest.testPresets,
          }
      state.actionId = actionId
      persistV2()
      currentSeq += 1
      await enqueueAndFlushRpcs(
        [{
          kind: 'approval',
          path: route + 'approvals',
          body: {
            claimId,
            seq: currentSeq,
            actionKind: step.action,
            actionId,
            stepId: step.id,
            attempt: state.attempt,
            checkpointId: cpId,
            checkpointDigest: cpDigest,
            scope,
          },
        }],
        { activeApproval: { id: 'pending-' + actionId, actionId, status: 'pending' } },
        'waiting_approval',
      )
      return 'waiting_approval'
    }

    if (activeAp.status === 'pending') return null
    if (activeAp.status === 'rejected' || activeAp.status === 'cancelled') {
      await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: activeAp.status, summary: 'Đã từ chối tại cổng duyệt' } })
      return 'cancelled'
    }
    if (activeAp.status === 'expired' || activeAp.status === 'superseded') {
      await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: activeAp.status, summary: 'Yêu cầu duyệt hết hạn hoặc mốc đổi' } })
      return 'blocked'
    }
    if (activeAp.status === 'changes_requested') {
      state.ownerFeedback = typeof activeAp.reasonCode === 'string' && activeAp.reasonCode.trim()
        ? activeAp.reasonCode.trim().slice(0, 240)
        : 'Chủ sở hữu yêu cầu điều chỉnh'
      state.actionId = null
      if (step.action === 'export_patch') {
        const writeIdx = manifest.steps.findIndex(s =>
          s.kind === 'agent' && manifest.roles.find(r => r.role === s.role)?.effectiveAccess === 'workspace-write',
        )
        state.stepIdx = writeIdx >= 0 ? writeIdx : 0
        state.c2Id = null
        state.c2Digest = null
        state.attempt += 1
        persistV2()
        await postEvent('running', {
          stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
          attempt: state.attempt,
          entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: 'changes_requested', summary: 'Chủ sở hữu yêu cầu sửa lại từ A2 — chuyển về Developer' },
        })
        return 'running'
      }
      state.stepIdx = 0
      state.attempt += 1
      persistV2()
      await postEvent('running', {
        stepId: manifest.steps[0].id,
        attempt: state.attempt,
        entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: 'changes_requested', summary: 'Yêu cầu lập lại kế hoạch' },
      })
      return 'running'
    }
    if (activeAp.status === 'approved') {
      await enqueueAndFlushRpcs(
        [{ kind: 'approval_claim', path: 'approvals/' + activeAp.id + '/claim', body: { claimId, actionId: state.actionId } }],
        { activeApproval: { ...activeAp, status: 'claimed' } },
        'waiting_approval',
      )
      return 'claimed'
    }
    if (activeAp.status === 'claimed') {
      if (step.action === 'export_patch') {
        if (isDirect || isWorktree) {
          const check = scanWorkingTree(activeWorkDir, state.baseCommit, {
            allowedAreas: manifest.roles.find(r => r.effectiveAccess === 'workspace-write')?.allowedAreas ?? [],
            directMode: isDirect,
            preExistingPaths: isDirect ? state.c0Paths : [],
          })
          if (state.c2Digest && check.treeDigest !== state.c2Digest) {
            await postEvent(
              'blocked',
              { entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'superseded', summary: 'Thư mục đã bị thay đổi sau review C2' } },
              [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: state.actionId, outcome: 'superseded' } }],
            )
            return 'blocked'
          }
          const claimedActionId = state.actionId
          state.actionId = null
          state.stepIdx += 1
          persistV2()
          const summary = isWorktree
            ? `Đã hoàn tất trên nhánh worktree ${state.worktreeBranch} — sẵn sàng merge/PR`
            : `Đã chốt thay đổi trực tiếp trên nhánh ${state.branch || 'HEAD'} — mở IDE xem diff & commit`
          await postEvent(
            'running',
            {
              stepId: manifest.steps[state.stepIdx]?.id ?? 'export',
              attempt: state.attempt,
              entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'exported', summary },
            },
            [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: claimedActionId, outcome: 'completed' } }],
          )
          return 'running'
        }
        const exported = exportVerifiedPatch(dir, binding.root, run.id, state.c2Id, state.actionId)
        if (exported.superseded) {
          await postEvent(
            'blocked',
            { entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'superseded', summary: 'Mốc C2 không còn khớp khi xuất patch' } },
            [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: state.actionId, outcome: 'superseded' } }],
          )
          return 'blocked'
        }
        const claimedActionId = state.actionId
        state.patchPath = exported.patchPath
        state.actionId = null
        state.stepIdx += 1
        persistV2()
        await postEvent(
          'running',
          {
            stepId: manifest.steps[state.stepIdx]?.id ?? 'export',
            attempt: state.attempt,
            entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'exported', summary: 'Đã xuất patch cục bộ đã kiểm chứng' },
          },
          [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: claimedActionId, outcome: 'completed' } }],
        )
        return 'running'
      }
      const claimedActionId = state.actionId
      state.actionId = null
      state.stepIdx += 1
      persistV2()
      const approvedSummary = isDirect
        ? `Đã cấp quyền sửa trực tiếp trên nhánh ${state.branch || 'HEAD'}`
        : isWorktree
          ? `Đã cấp quyền sửa trên nhánh worktree ${state.worktreeBranch}`
          : 'Đã cấp quyền sửa trong bản sao cô lập'
      await postEvent(
        'running',
        {
          stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
          attempt: state.attempt,
          entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: 'approved', summary: approvedSummary },
        },
        [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: claimedActionId, outcome: 'completed' } }],
      )
      return 'running'
    }
    return null
  }

  const activeBudgetMs = (Number(manifest.maxActiveMinutes) || 0) * 60_000
  if (activeBudgetMs > 0 && (step.kind === 'agent' || step.kind === 'test') && (state.activeMs || 0) >= activeBudgetMs) {
    await postEvent('blocked', {
      entry: {
        ts: Date.now(),
        stepId: step.id,
        role: 'system',
        attempt: state.attempt,
        status: 'blocked',
        summary: `TIMEOUT_BUDGET: Vượt giới hạn ${manifest.maxActiveMinutes} phút hoạt động`,
      },
    })
    return 'blocked'
  }

  if (step.kind === 'agent') {
    const roleMeta = manifest.roles.find(r => r.role === step.role)
    const isWriter = roleMeta?.effectiveAccess === 'workspace-write'
    const roleCli = roleMeta?.cli || 'sim'
    const providers = loadProviders(dir)
    const safeStep = String(step.id || 'step').replace(/[^a-zA-Z0-9_-]/g, '')
    const runRealCli = roleCli !== 'sim' && (
      isWriter
        ? !simHooks.edit
        : step.out === 'verdict'
          ? !simHooks.review
          : !simHooks.plan
    )

    if (!isWriter) {
      if (step.out === 'verdict') {
        let verdict = 'pass'
        let reviewSummary = ''
        if (runRealCli) {
          const provider = providers[roleCli]
          if (!provider) {
            await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_MISSING: ${roleCli}` } })
            return 'blocked'
          }
          const t0 = Date.now()
          try {
            const snap = snapshotOriginRepo(binding.root)
            beginLiveStep(run.id, { stepId: step.id, role: step.role, mode: 'read', provider: provider.id, attempt: state.attempt })
            const res = await runProviderStep({
              runDir: rDir,
              provider,
              workingDir: activeWorkDir,
              mode: 'read',
              role: step.role,
              stepId: step.id,
              attempt: state.attempt,
              model: roleMeta?.model,
              promptText: buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir: activeWorkDir, runDir: rDir }),
              signal: simHooks.signal,
              onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
            })
            finishLiveStep(run.id, `[done] ${step.id} (exit ${res.code})`)
            state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
            verifyOriginUntouched(binding.root, snap)
            const parsedVerdict = parseReviewVerdict(res.raw)
            verdict = parsedVerdict.verdict
            reviewSummary = parsedVerdict.summary || ''
          } catch (error) {
            finishLiveStep(run.id, `[error] ${error.code || error.message}`)
            state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
            persistV2()
            if (error.code === 'ABORTED') {
              await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình CLI theo yêu cầu' } })
              return 'cancelled'
            }
            await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: (error.code || 'CLI_ERROR') } })
            return 'blocked'
          }
        } else if (simHooks.review) {
          const simOut = await simHooks.review({ attempt: state.attempt, workingDir: activeWorkDir })
          if (simOut && typeof simOut === 'object') {
            verdict = simOut.verdict === 'changes_requested' ? 'changes_requested' : 'pass'
            reviewSummary = typeof simOut.summary === 'string' ? simOut.summary.slice(0, 200) : ''
          } else {
            verdict = simOut === 'changes_requested' ? 'changes_requested' : 'pass'
          }
        } else {
          writeRawAtomic(join(rDir, 'artifacts', `${safeStep}-${state.attempt}.json`), JSON.stringify({
            provider: 'sim',
            mode: 'read',
            role: step.role,
            stepId: safeStep,
            attempt: state.attempt,
            raw: JSON.stringify({ verdict: 'pass', summary: 'Rà soát mô phỏng đạt (sim).' }),
            finishedAt: Date.now(),
          }))
          reviewSummary = 'Rà soát mô phỏng đạt (sim)'
        }
        state.reviewVerdict = verdict

        // Read-only verdict workflow (no write step / no C1 checkpoint).
        if (!state.c1Id) {
          state.stepIdx += 1
          persistV2()
          const fallbackMsg = verdict === 'pass'
            ? 'Rà soát đạt (chỉ đọc)'
            : 'Phát hiện vấn đề cần lưu ý (chỉ đọc)'
          await postEvent('running', {
            stepId: manifest.steps[state.stepIdx]?.id ?? 'done',
            attempt: state.attempt,
            entry: {
              ts: Date.now(),
              stepId: step.id,
              role: step.role,
              attempt: state.attempt,
              status: verdict === 'pass' ? 'pass' : 'findings',
              summary: (reviewSummary || fallbackMsg).slice(0, 220),
            },
          })
          return 'running'
        }

        if (verdict === 'changes_requested') {
          state.lastReviewFeedback = (reviewSummary || 'Reviewer yêu cầu sửa lại').slice(0, 2000)
          if (state.reworks >= manifest.maxReworks) {
            persistV2()
            await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: 'Hết lượt sửa lại sau review' } })
            return 'blocked'
          }
          state.reworks += 1
          state.attempt += 1
          let targetIdx = manifest.steps.findIndex(s => s.id === step.onReject)
          if (targetIdx < 0) {
            targetIdx = manifest.steps.findIndex(s =>
              s.kind === 'agent' && manifest.roles.find(r => r.role === s.role)?.effectiveAccess === 'workspace-write',
            )
          }
          state.stepIdx = Math.max(0, targetIdx)
          persistV2()
          await postEvent('running', {
            stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
            attempt: state.attempt,
            entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt - 1, status: 'changes_requested', summary: (reviewSummary || 'Reviewer yêu cầu sửa lại').slice(0, 220) },
          })
          return 'running'
        }
        state.lastReviewFeedback = null
        const c2 = captureCheckpoint(dir, { runId: run.id, workingDir: activeWorkDir, baseCommit: state.baseCommit }, {
          kind: 'C2',
          label: 'Đã kiểm thử và review',
          stepId: step.id,
          attempt: state.attempt,
          allowedAreas: manifest.roles.find(r => r.effectiveAccess === 'workspace-write')?.allowedAreas ?? [],
          sourceC1Id: state.c1Id,
          testEvidence: { passed: state.testPassed ?? 1, total: state.testTotal ?? 1 },
          reviewEvidence: { verdict: 'pass' },
          directMode: isDirect,
          preExistingPaths: isDirect ? state.c0Paths : [],
        })
        state.c2Id = c2.id
        state.c2Digest = c2.digest
        state.stepIdx += 1
        persistV2()
        await postEvent('running', {
          stepId: manifest.steps[state.stepIdx]?.id ?? 'accept',
          attempt: state.attempt,
          checkpoint: c2,
          entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'pass', summary: 'Review đạt, đã gắn mốc C2' },
        })
        return 'running'
      }

      if (runRealCli) {
        const provider = providers[roleCli]
        if (!provider) {
          await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_MISSING: ${roleCli}` } })
          return 'blocked'
        }
        const t0 = Date.now()
        try {
          const snap = snapshotOriginRepo(binding.root)
          beginLiveStep(run.id, { stepId: step.id, role: step.role, mode: 'read', provider: provider.id, attempt: state.attempt })
          await runProviderStep({
            runDir: rDir,
            provider,
            workingDir: activeWorkDir,
            mode: 'read',
            role: step.role,
            stepId: step.id,
            attempt: state.attempt,
            model: roleMeta?.model,
            promptText: buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir: activeWorkDir, runDir: rDir }),
            signal: simHooks.signal,
            onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
          })
          finishLiveStep(run.id, `[done] ${step.id}`)
          state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
          verifyOriginUntouched(binding.root, snap)
        } catch (error) {
          finishLiveStep(run.id, `[error] ${error.code || error.message}`)
          state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
          persistV2()
          if (error.code === 'ABORTED') {
            await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình CLI theo yêu cầu' } })
            return 'cancelled'
          }
          await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: (error.code || 'CLI_ERROR') } })
          return 'blocked'
        }
      } else {
        let planPayload = { stepId: step.id, role: step.role, attempt: state.attempt, simulated: true, summary: `Kế hoạch mô phỏng cho bước ${step.id}`, finishedAt: Date.now() }
        if (simHooks.plan) {
          const res = await simHooks.plan({ workingDir: activeWorkDir, attempt: state.attempt, step })
          if (typeof res === 'string') planPayload.summary = res
          else if (res && typeof res === 'object') planPayload = { ...planPayload, ...res }
        }
        writeRawAtomic(join(rDir, 'artifacts', `${safeStep}-${state.attempt}.json`), JSON.stringify(planPayload))
      }
      state.lastPlanFile = `${safeStep}-${state.attempt}.json`
      state.stepIdx += 1
      persistV2()
      await postEvent('running', {
        stepId: manifest.steps[state.stepIdx]?.id ?? 'done',
        attempt: state.attempt,
        entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'done', summary: runRealCli ? `Hoàn tất lập kế hoạch (${roleCli})` : 'Đã hoàn tất lập kế hoạch mô phỏng' },
      })
      return 'running'
    }

    // Writer step: real CLI provider (requires local --allow-write) or deterministic simulation.
    const allowedAreas = roleMeta?.allowedAreas ?? []
    if (runRealCli) {
      if (binding.allowWrite !== true) {
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: 'WRITE_NOT_ENABLED: cần bind --allow-write' } })
        return 'blocked'
      }
      const provider = providers[roleCli]
      if (!provider) {
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_MISSING: ${roleCli}` } })
        return 'blocked'
      }
      if (provider.supportsWrite === false) {
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_READ_ONLY: ${roleCli}` } })
        return 'blocked'
      }
      const t0 = Date.now()
      try {
        const snap = isDirect ? null : snapshotOriginRepo(binding.root)
        beginLiveStep(run.id, { stepId: step.id, role: step.role, mode: 'write', provider: provider.id, attempt: state.attempt })
        await runProviderStep({
          runDir: rDir,
          provider,
          workingDir: activeWorkDir,
          mode: 'write',
          role: step.role,
          stepId: step.id,
          attempt: state.attempt,
          model: roleMeta?.model,
          promptText: buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir: activeWorkDir, runDir: rDir }),
          signal: simHooks.signal,
          onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
        })
        finishLiveStep(run.id, `[done] ${step.id}`)
        state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
        if (snap) verifyOriginUntouched(binding.root, snap)
      } catch (error) {
        finishLiveStep(run.id, `[error] ${error.code || error.message}`)
        state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
        persistV2()
        if (error.code === 'ABORTED') {
          await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình CLI theo yêu cầu' } })
          return 'cancelled'
        }
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: (error.code || 'CLI_ERROR') } })
        return 'blocked'
      }
    } else if (simHooks.edit) {
      await simHooks.edit({ workingDir: activeWorkDir, attempt: state.attempt, allowedAreas })
    } else {
      const area = allowedAreas[0] ? allowedAreas[0].replace(/\/+$/, '') : 'src'
      const target = join(activeWorkDir, ...area.split('/'), 'faro-sim-change.txt')
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, `Simulated workspace change\nattempt=${state.attempt}\n`, 'utf8')
    }
    const c1 = captureCheckpoint(dir, { runId: run.id, workingDir: activeWorkDir, baseCommit: state.baseCommit }, {
      kind: 'C1',
      label: 'Bản sửa lần ' + state.attempt,
      stepId: step.id,
      attempt: state.attempt,
      allowedAreas,
      directMode: isDirect,
      preExistingPaths: isDirect ? state.c0Paths : [],
    })
    state.c1Id = c1.id
    state.changedFiles = c1.changedFiles
    state.additions = c1.additions
    state.deletions = c1.deletions
    state.stepIdx += 1
    persistV2()
    await postEvent('running', {
      stepId: manifest.steps[state.stepIdx]?.id ?? 'test',
      attempt: state.attempt,
      checkpoint: c1,
      entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'done', summary: `Lưu C1 (${c1.changedFiles} tệp)` },
    })
    return 'running'
  }

  if (step.kind === 'test') {
    const useLiveDir = isDirect || isWorktree
    const scratchTest = useLiveDir ? activeWorkDir : join(rDir, '.test-copy-' + randomUUID())
    let result
    const t0 = Date.now()
    try {
      if (!useLiveDir) {
        restoreCheckpointToWorkspace(dir, binding.root, run.id, state.c1Id, scratchTest)
      }
      if (simHooks.test) {
        result = await simHooks.test({ workingDir: scratchTest, attempt: state.attempt, presetId: step.presetId })
      } else {
        const localPresets = loadPresets(dir)
        const preset = localPresets[step.presetId]
        const allSim = manifest.roles.every(r => (r.cli || 'sim') === 'sim')
        if (preset) {
          beginLiveStep(run.id, { stepId: step.id, role: 'test', mode: 'test', provider: preset.id, attempt: state.attempt })
          result = await runTestPreset({
            preset,
            workingDir: scratchTest,
            signal: simHooks.signal,
            onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
          })
          finishLiveStep(run.id, `[test] exit=${result.code}`)
        } else if (step.presetId === 'unit' && allSim) {
          result = { ok: true, passed: 1, total: 1, code: 0, stdout: 'Simulated unit test pass (sim mode)', stderr: '' }
        } else {
          throw codedError('PRESET_MISSING', `Chưa cấu hình lệnh test thật cho preset '${step.presetId}' (vào Máy & dự án -> Test Presets).`)
        }
      }
      state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
    } catch (error) {
      finishLiveStep(run.id, `[error] ${error.code || error.message}`)
      state.activeMs = (state.activeMs || 0) + (Date.now() - t0)
      persistV2()
      if (error.code === 'ABORTED') {
        await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình kiểm thử theo yêu cầu' } })
        return 'cancelled'
      }
      await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'blocked', summary: (error.code || 'TEST_ERROR') } })
      return 'blocked'
    } finally {
      if (!useLiveDir) rmSync(scratchTest, { recursive: true, force: true })
    }
    const testArtifactName = `test-${state.attempt}.json`
    writeRawAtomic(join(rDir, 'artifacts', testArtifactName), JSON.stringify({
      stepId: step.id,
      role: 'test',
      mode: 'test',
      attempt: state.attempt,
      presetId: step.presetId,
      ok: Boolean(result.ok),
      passed: result.passed ?? (result.ok ? 1 : 0),
      total: result.total ?? 1,
      exitCode: result.code ?? (result.ok ? 0 : 1),
      stdout: String(result.stdout || '').slice(-16384),
      stderr: String(result.stderr || '').slice(-16384),
      finishedAt: Date.now(),
    }))
    state.lastTestOutputFile = testArtifactName
    state.testPassed = result.passed ?? (result.ok ? 1 : 0)
    state.testTotal = result.total ?? 1
    if (!result.ok) {
      const failParts = [`Preset '${step.presetId}' exit=${result.code ?? 1}`]
      if (result.stderr) failParts.push('STDERR:\n' + String(result.stderr).slice(-2000))
      if (result.stdout) failParts.push('STDOUT:\n' + String(result.stdout).slice(-2000))
      state.lastTestFailure = failParts.join('\n').slice(0, 4000)
      if (state.reworks >= manifest.maxReworks) {
        persistV2()
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'blocked', summary: 'Hết lượt sửa lại sau kiểm thử lỗi' } })
        return 'blocked'
      }
      state.reworks += 1
      state.attempt += 1
      let targetIdx = manifest.steps.findIndex(s => s.id === step.onFail)
      if (targetIdx < 0) {
        targetIdx = manifest.steps.findIndex(s =>
          s.kind === 'agent' && manifest.roles.find(r => r.role === s.role)?.effectiveAccess === 'workspace-write',
        )
      }
      state.stepIdx = Math.max(0, targetIdx)
      persistV2()
      await postEvent('running', {
        stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
        attempt: state.attempt,
        entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt - 1, status: 'failed', summary: `Test lỗi (${state.testPassed}/${state.testTotal}), yêu cầu sửa lại` },
      })
      return 'running'
    }
    state.lastTestFailure = null
    state.stepIdx += 1
    persistV2()
    await postEvent('running', {
      stepId: manifest.steps[state.stepIdx]?.id ?? 'review',
      attempt: state.attempt,
      entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'pass', summary: `Test đạt (${state.testPassed}/${state.testTotal})` },
    })
    return 'running'
  }

  if (step.kind === 'exportPatch') {
    state.stepIdx += 1
    persistV2()
    const doneSummary = isWorktree
      ? `Hoàn tất trên nhánh worktree ${state.worktreeBranch}`
      : isDirect
        ? `Hoàn tất trực tiếp trên nhánh ${state.branch || 'HEAD'}`
        : 'Đã hoàn tất và lưu patch tại máy'
    await postEvent('succeeded', {
      entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'succeeded', summary: doneSummary },
    })
    return 'succeeded'
  }
  return null
}

// One transition per tick. The server snapshot doubles as acknowledgement after an interrupted POST.
export async function tick(dir, api, simHooks) {
  const journal = openJournal(dir)
  // 1. Flush any durably queued V2 RPCs from prior offline execution before polling inbox.
  for (const rId of listJournalRunIds(dir)) {
    try {
      await flushRunRpcQueue(dir, api, rId, journal)
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) throw err
      // Still offline: fall through to autonomous offline continuation check.
      break
    }
  }

  let run
  try {
    const inboxRes = await api('inbox')
    run = inboxRes?.run ?? null
  } catch (inboxErr) {
    if (!isTransientCloudError(inboxErr)) throw inboxErr
    const cachedRun = findOfflineContinuableRun(dir, journal)
    if (!cachedRun) throw inboxErr
    const binding = readState(localPath(dir, 'binding', cachedRun.bindingId))
    return tickV2(dir, api, cachedRun, journal, binding, simHooks, { isOfflineFallback: true })
  }

  if (!run) {
    for (const rId of listJournalRunIds(dir)) {
      const saved = journal.get(rId)
      if (saved?.cachedRun && (!saved.v2RpcQueue || saved.v2RpcQueue.length === 0)) {
        journal.save(rId, { ...saved, cachedRun: null })
      }
    }
    return null
  }
  if (run.schemaVersion !== 1 || !/^[a-zA-Z0-9-]+$/.test(run.id)) {
    throw new Error('Cần phiên bản Workspace Agent tương thích.')
  }
  const route = 'runs/' + run.id + '/'
  if (run.phase === 'queued') {
    const claimId = journal.claim(run.id)
    await api(route + 'claim', { claimId })
    return 'preflight'
  }
  const binding = readState(localPath(dir, 'binding', run.bindingId))
  if (run.workflow !== 'mock-review-v1') {
    const saved = journal.get(run.id) || { claimId: journal.claim(run.id), seq: run.seq || 0, pending: null }
    journal.save(run.id, { ...saved, cachedRun: run })
    return tickV2(dir, api, run, journal, binding, simHooks, { isOfflineFallback: false })
  }
  let phase = nextEvent(run)
  if (!phase) throw new Error('Trạng thái không hợp lệ.')
  if (!run.stop) {
    try {
      if (!binding || binding.revision !== run.revisionId || head(binding.root) !== binding.head) phase = 'failed'
    } catch {
      phase = 'failed'
    }
  }
  const event = journal.pending(run, phase)
  const ack = await api(route + 'events', event)
  if (ack.seq !== event.seq || ack.phase !== event.phase) throw new Error('Phản hồi không khớp.')
  journal.ack(run.id, event.seq)
  return event.phase
}
